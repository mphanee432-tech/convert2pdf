import { assetReferenceSchema } from "../../document";
import type { AssetKind, AssetReference, Block } from "../../document";
import { sha256HexFromBlob } from "../../infrastructure/storage/invariants";
import { safeHttpUrl } from "../../poc-01/udm";

// Provisional asset capture bounds (not permanent production capacity promises).
export const ASSET_LIMITS = {
  maxAssets: 64,
  maxAssetBytes: 5 * 1024 * 1024,
  maxTotalBytes: 25 * 1024 * 1024,
  maxSvgNodes: 2_048,
  maxSvgDepth: 32,
  maxSvgChars: 262_144,
  maxCanvasDimension: 4_096,
  maxCanvasPixels: 16_777_216,
  maxImageDimension: 16_384,
  maxImagePixels: 67_108_864,
  fetchTimeoutMs: 10_000,
} as const;

const ALLOWED_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/avif",
  "image/bmp",
  "image/svg+xml",
]);

const UNSAFE_SVG_TAGS = new Set([
  "script",
  "style",
  "foreignobject",
  "iframe",
  "object",
  "embed",
  "image",
  "feimage",
  "animate",
  "animatemotion",
  "animatetransform",
  "set",
  "handler",
  "audio",
  "video",
  "a",
]);

const LOCAL_FRAGMENT_REF = /^#[a-zA-Z0-9_-]+$/u;
const LOCAL_URL_FUNC = /^url\(\s*['"]?#[a-zA-Z0-9_-]+['"]?\s*\)$/u;

export function verifyRasterMagicBytes(
  bytes: Uint8Array,
  declaredMime: string,
): boolean {
  switch (declaredMime) {
    case "image/png":
      return (
        bytes.length >= 8 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47 &&
        bytes[4] === 0x0d &&
        bytes[5] === 0x0a &&
        bytes[6] === 0x1a &&
        bytes[7] === 0x0a
      );
    case "image/jpeg":
      return (
        bytes.length >= 3 &&
        bytes[0] === 0xff &&
        bytes[1] === 0xd8 &&
        bytes[2] === 0xff
      );
    case "image/webp":
      return (
        bytes.length >= 12 &&
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
      );
    case "image/bmp":
      return bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d;
    case "image/avif": {
      if (
        bytes.length < 12 ||
        bytes[4] !== 0x66 ||
        bytes[5] !== 0x74 ||
        bytes[6] !== 0x79 ||
        bytes[7] !== 0x70
      ) {
        return false;
      }
      const brand = String.fromCharCode(
        bytes[8]!,
        bytes[9]!,
        bytes[10]!,
        bytes[11]!,
      );
      return brand === "avif" || brand === "avis" || brand === "mif1";
    }
    default:
      return false;
  }
}

async function readResponseBytesBounded(
  resp: Response,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<Uint8Array | "too-large"> {
  const declaredLen = Number(resp.headers.get("content-length"));
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    await resp.body?.cancel().catch(() => undefined);
    return "too-large";
  }
  if (!resp.body) {
    const buf = new Uint8Array(await resp.arrayBuffer());
    return buf.byteLength > maxBytes ? "too-large" : buf;
  }
  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return "too-large";
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function fetchWithBoundedTimeout(
  url: string,
  signal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(
    () => controller.abort(),
    ASSET_LIMITS.fetchTimeoutMs,
  );
  try {
    return await fetch(url, {
      credentials: "omit",
      redirect: "error",
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export type PendingVisual = {
  tempId: string;
  element: Element;
  kind: "image" | "svg" | "canvas";
  alt?: string;
  provenanceNote?: string;
};

export type ResolvedAssetResult = {
  assets: AssetReference[];
  blobs: Map<string, Blob>;
  idMap: Map<string, string>;
  failedTempIds: Map<string, { code: string; reason: string }>;
};

function sanitizeSvgTree(root: Element, signal?: AbortSignal): string | null {
  let nodes = 0;

  function check(el: Element, depth: number): boolean {
    signal?.throwIfAborted();
    if (
      ++nodes > ASSET_LIMITS.maxSvgNodes ||
      depth > ASSET_LIMITS.maxSvgDepth
    ) {
      return false;
    }
    const tag = el.localName.toLowerCase();
    if (UNSAFE_SVG_TAGS.has(tag)) return false;
    if (el.namespaceURI && el.namespaceURI !== "http://www.w3.org/2000/svg") {
      return false;
    }

    for (const attr of el.attributes) {
      const name = attr.localName.toLowerCase();
      const val = attr.value.trim();
      if (name.startsWith("on")) return false;
      if (
        name === "href" ||
        name === "xlink:href" ||
        name === "src" ||
        name === "data" ||
        name === "poster" ||
        name === "action" ||
        name === "formaction"
      ) {
        // Only local fragment IDs (#id) permitted; reject relative and external URLs.
        if (!LOCAL_FRAGMENT_REF.test(val)) return false;
      }
      if (name === "style") {
        // Conservative rejection of unsafe CSS functions/imports/external URLs in inline styles.
        if (
          /@import|expression\s*\(|behavior\s*:|-moz-binding|javascript:|vbscript:|data\s*:/iu.test(
            val,
          )
        ) {
          return false;
        }
        for (const match of val.matchAll(/url\s*\([^)]*\)/giu)) {
          if (!LOCAL_URL_FUNC.test(match[0].trim())) return false;
        }
      } else if (/url\s*\(/iu.test(val)) {
        if (!LOCAL_URL_FUNC.test(val)) return false;
      }
      if (/javascript:|vbscript:|data\s*:\s*text\/html/iu.test(val)) {
        return false;
      }
    }

    for (const child of el.children) {
      if (!check(child, depth + 1)) return false;
    }
    return true;
  }

  if (!check(root, 0)) return null;
  const serialized = new XMLSerializer().serializeToString(root);
  if (serialized.length > ASSET_LIMITS.maxSvgChars) return null;
  return serialized;
}

function decodeDataUrl(
  url: string,
  signal?: AbortSignal,
): { blob: Blob; mime: string } | { error: string; code: string } {
  const match =
    /^data:(image\/(?:png|jpeg|webp|avif|bmp|svg\+xml))(?:;charset=[^;,]+)?(;base64)?,([\s\S]*)$/iu.exec(
      url,
    );
  if (!match) {
    return {
      code: "asset-unsafe-source",
      error: "Unsupported or unsafe data URL image source.",
    };
  }
  const mime = match[1]!.toLowerCase();
  const isBase64 = Boolean(match[2]);
  const payload = match[3] ?? "";

  if (isBase64) {
    const estimatedBytes = Math.ceil((payload.length * 3) / 4);
    if (estimatedBytes > ASSET_LIMITS.maxAssetBytes) {
      return {
        code: "asset-size-limit",
        error: "Data URL image exceeds maximum asset byte limit.",
      };
    }
    try {
      const binary = atob(payload.replace(/\s+/gu, ""));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      if (mime === "image/svg+xml") {
        const text = new TextDecoder().decode(bytes);
        const doc = new DOMParser().parseFromString(text, "image/svg+xml");
        if (
          doc.querySelector("parsererror") ||
          !doc.documentElement ||
          doc.documentElement.localName.toLowerCase() !== "svg"
        ) {
          return {
            code: "asset-unsafe-svg",
            error: "Malformed SVG data URL omitted.",
          };
        }
        const safeXml = sanitizeSvgTree(doc.documentElement, signal);
        if (!safeXml) {
          return {
            code: "asset-unsafe-svg",
            error: "Unsafe SVG data URL omitted.",
          };
        }
        return {
          blob: new Blob([safeXml], { type: "image/svg+xml" }),
          mime: "image/svg+xml",
        };
      }
      if (!verifyRasterMagicBytes(bytes, mime)) {
        return {
          code: "asset-invalid-binary",
          error: "Data URL binary bytes do not match declared image MIME type.",
        };
      }
      return { blob: new Blob([bytes], { type: mime }), mime };
    } catch {
      return {
        code: "asset-invalid-data",
        error: "Malformed base64 image data URL.",
      };
    }
  }

  if (mime === "image/svg+xml") {
    if (payload.length > ASSET_LIMITS.maxSvgChars * 3) {
      return {
        code: "asset-size-limit",
        error: "SVG data URL exceeds size limit.",
      };
    }
    try {
      const decoded = decodeURIComponent(payload);
      const doc = new DOMParser().parseFromString(decoded, "image/svg+xml");
      if (
        doc.querySelector("parsererror") ||
        !doc.documentElement ||
        doc.documentElement.localName.toLowerCase() !== "svg"
      ) {
        return {
          code: "asset-unsafe-svg",
          error: "Malformed SVG data URL omitted.",
        };
      }
      const safeXml = sanitizeSvgTree(doc.documentElement, signal);
      if (!safeXml) {
        return {
          code: "asset-unsafe-svg",
          error: "Unsafe SVG data URL omitted.",
        };
      }
      return {
        blob: new Blob([safeXml], { type: "image/svg+xml" }),
        mime: "image/svg+xml",
      };
    } catch {
      return {
        code: "asset-invalid-data",
        error: "Malformed URL-encoded SVG data URL.",
      };
    }
  }

  return {
    code: "asset-unsafe-source",
    error: "Non-base64 raster data URLs are not supported.",
  };
}

function readDimensions(el: Element): { width?: number; height?: number } {
  if (el instanceof HTMLImageElement) {
    const w = el.naturalWidth;
    const h = el.naturalHeight;
    if (w > 0 && w <= 32_768 && h > 0 && h <= 32_768) {
      return { width: Math.round(w), height: Math.round(h) };
    }
  } else if (el instanceof HTMLCanvasElement) {
    if (
      el.width > 0 &&
      el.width <= 32_768 &&
      el.height > 0 &&
      el.height <= 32_768
    ) {
      return { width: el.width, height: el.height };
    }
  } else {
    const wAttr = Number(el.getAttribute("width"));
    const hAttr = Number(el.getAttribute("height"));
    if (
      Number.isFinite(wAttr) &&
      wAttr > 0 &&
      wAttr <= 32_768 &&
      Number.isFinite(hAttr) &&
      hAttr > 0 &&
      hAttr <= 32_768
    ) {
      return { width: Math.round(wAttr), height: Math.round(hAttr) };
    }
  }
  return {};
}

export class AssetCollector {
  private readonly pending: PendingVisual[] = [];
  private readonly bySha256 = new Map<string, AssetReference>();
  private readonly assets: AssetReference[] = [];
  private readonly blobs = new Map<string, Blob>();
  private readonly idMap = new Map<string, string>();
  private readonly failed = new Map<string, { code: string; reason: string }>();
  private totalBytes = 0;
  private tempCounter = 0;
  private assetCounter = 0;

  clearPending(): void {
    this.pending.length = 0;
  }

  registerVisual(
    element: Element,
    kind: PendingVisual["kind"],
    alt?: string,
    provenanceNote?: string,
  ): string {
    const tempId = `tmp-asset-${++this.tempCounter}`;
    this.pending.push({
      tempId,
      element,
      kind,
      ...(alt ? { alt: alt.slice(0, 512) } : {}),
      ...(provenanceNote ? { provenanceNote } : {}),
    });
    return tempId;
  }

  async resolvePending(options: {
    sourceOrigin: string;
    signal?: AbortSignal;
    issue: (code: string, message: string) => void;
    persistAsset?: (ref: AssetReference, blob: Blob) => Promise<void>;
    isStillValid?: () => boolean;
  }): Promise<ResolvedAssetResult> {
    const { sourceOrigin, signal, issue, persistAsset, isStillValid } = options;

    while (this.pending.length > 0) {
      signal?.throwIfAborted();
      if (isStillValid && !isStillValid()) {
        this.pending.length = 0;
        break;
      }
      const item = this.pending.shift()!;
      if (!item.element.isConnected) {
        const msg = "Visual element detached before asset resolution.";
        issue("asset-detached", msg);
        this.failed.set(item.tempId, { code: "asset-detached", reason: msg });
        continue;
      }

      if (this.assets.length >= ASSET_LIMITS.maxAssets) {
        const msg = "Document asset count exceeded provisional limit.";
        issue("asset-count-limit", msg);
        this.failed.set(item.tempId, {
          code: "asset-count-limit",
          reason: msg,
        });
        continue;
      }

      let blob: Blob | null = null;
      let mime = "";
      let assetKind: AssetKind = "raster";
      let safeSourceUrl: string | undefined;
      let provenanceNote = item.provenanceNote;

      if (item.kind === "svg") {
        assetKind = "svg";
        const safeXml = sanitizeSvgTree(item.element, signal);
        if (!safeXml) {
          const msg =
            "Inline SVG with unsafe or over-budget markup was omitted.";
          issue("asset-unsafe-svg", msg);
          this.failed.set(item.tempId, {
            code: "asset-unsafe-svg",
            reason: msg,
          });
          continue;
        }
        mime = "image/svg+xml";
        blob = new Blob([safeXml], { type: mime });
        provenanceNote ??= "inline-svg";
      } else if (item.kind === "canvas") {
        assetKind = "canvas-snapshot";
        if (!(item.element instanceof HTMLCanvasElement)) {
          const msg = "Canvas element could not be snapshotted.";
          issue("asset-canvas-inaccessible", msg);
          this.failed.set(item.tempId, {
            code: "asset-canvas-inaccessible",
            reason: msg,
          });
          continue;
        }
        try {
          const canvasEl = item.element;
          if (canvasEl.width === 0 || canvasEl.height === 0) {
            throw new Error("empty-canvas");
          }
          if (
            canvasEl.width > ASSET_LIMITS.maxCanvasDimension ||
            canvasEl.height > ASSET_LIMITS.maxCanvasDimension ||
            canvasEl.width * canvasEl.height > ASSET_LIMITS.maxCanvasPixels
          ) {
            const msg = "Canvas dimensions exceed provisional snapshot limits.";
            issue("asset-size-limit", msg);
            this.failed.set(item.tempId, {
              code: "asset-size-limit",
              reason: msg,
            });
            continue;
          }
          blob = await new Promise<Blob | null>((resolve) =>
            canvasEl.toBlob((b) => resolve(b), "image/png"),
          );
          if (!blob) throw new Error("null-canvas-blob");
          mime = "image/png";
          provenanceNote ??= "canvas-snapshot";
        } catch {
          const msg =
            "Canvas snapshot unavailable or tainted by cross-origin content.";
          issue("asset-canvas-inaccessible", msg);
          this.failed.set(item.tempId, {
            code: "asset-canvas-inaccessible",
            reason: msg,
          });
          continue;
        }
      } else {
        // <img> or <picture> -> <img>
        const img =
          item.element instanceof HTMLImageElement
            ? item.element
            : item.element.querySelector("img");
        if (
          img &&
          (img.naturalWidth > ASSET_LIMITS.maxImageDimension ||
            img.naturalHeight > ASSET_LIMITS.maxImageDimension ||
            img.naturalWidth * img.naturalHeight > ASSET_LIMITS.maxImagePixels)
        ) {
          const msg =
            "Image decoded dimensions exceed provisional pixel limit.";
          issue("asset-size-limit", msg);
          this.failed.set(item.tempId, {
            code: "asset-size-limit",
            reason: msg,
          });
          continue;
        }
        const rawSrc = img?.currentSrc || img?.getAttribute("src") || "";
        if (!rawSrc.trim()) {
          const msg = "Image has no accessible source URL.";
          issue("asset-source-missing", msg);
          this.failed.set(item.tempId, {
            code: "asset-source-missing",
            reason: msg,
          });
          continue;
        }

        if (rawSrc.startsWith("data:")) {
          const decoded = decodeDataUrl(rawSrc, signal);
          if ("error" in decoded) {
            issue(decoded.code, decoded.error);
            this.failed.set(item.tempId, {
              code: decoded.code,
              reason: decoded.error,
            });
            continue;
          }
          blob = decoded.blob;
          mime = decoded.mime;
          assetKind = mime === "image/svg+xml" ? "svg" : "raster";
          provenanceNote ??= "data-url";
        } else if (rawSrc.startsWith("blob:")) {
          const parsedBlob = URL.parse(rawSrc);
          if (!parsedBlob || parsedBlob.origin !== sourceOrigin) {
            const msg = "Blob image origin does not match source document.";
            issue("asset-cross-origin-inaccessible", msg);
            this.failed.set(item.tempId, {
              code: "asset-cross-origin-inaccessible",
              reason: msg,
            });
            continue;
          }
          try {
            const resp = await fetchWithBoundedTimeout(rawSrc, signal);
            if (!resp.ok) throw new Error("blob-fetch-failed");
            const bytes = await readResponseBytesBounded(
              resp,
              ASSET_LIMITS.maxAssetBytes,
              signal,
            );
            if (bytes === "too-large") {
              const msg = "Blob image exceeds maximum per-asset byte limit.";
              issue("asset-size-limit", msg);
              this.failed.set(item.tempId, {
                code: "asset-size-limit",
                reason: msg,
              });
              continue;
            }
            mime = (resp.headers.get("content-type") || "")
              .split(";")[0]!
              .trim()
              .toLowerCase();
            if (!ALLOWED_IMAGE_MIMES.has(mime)) {
              const msg = "Blob image has unsupported MIME type.";
              issue("asset-unsupported-mime", msg);
              this.failed.set(item.tempId, {
                code: "asset-unsupported-mime",
                reason: msg,
              });
              continue;
            }
            if (mime === "image/svg+xml") {
              const svgText = new TextDecoder().decode(bytes);
              const doc = new DOMParser().parseFromString(
                svgText,
                "image/svg+xml",
              );
              const safeXml =
                !doc.querySelector("parsererror") &&
                doc.documentElement?.localName.toLowerCase() === "svg"
                  ? sanitizeSvgTree(doc.documentElement, signal)
                  : null;
              if (!safeXml) {
                const msg = "Unsafe SVG blob image omitted.";
                issue("asset-unsafe-svg", msg);
                this.failed.set(item.tempId, {
                  code: "asset-unsafe-svg",
                  reason: msg,
                });
                continue;
              }
              blob = new Blob([safeXml], { type: "image/svg+xml" });
              assetKind = "svg";
            } else {
              if (!verifyRasterMagicBytes(bytes, mime)) {
                const msg =
                  "Blob image binary bytes do not match declared MIME type.";
                issue("asset-invalid-binary", msg);
                this.failed.set(item.tempId, {
                  code: "asset-invalid-binary",
                  reason: msg,
                });
                continue;
              }
              blob = new Blob([new Uint8Array(bytes)], { type: mime });
            }
            provenanceNote ??= "blob-url";
          } catch {
            const msg = "Blob image could not be read locally.";
            issue("asset-inaccessible", msg);
            this.failed.set(item.tempId, {
              code: "asset-inaccessible",
              reason: msg,
            });
            continue;
          }
        } else {
          const resolved = URL.parse(rawSrc, sourceOrigin + "/");
          if (!resolved || !safeHttpUrl(resolved.href)) {
            const msg = "Image uses an unsafe or invalid URL scheme.";
            issue("asset-unsafe-source", msg);
            this.failed.set(item.tempId, {
              code: "asset-unsafe-source",
              reason: msg,
            });
            continue;
          }
          safeSourceUrl = resolved.href;
          if (resolved.origin !== sourceOrigin) {
            const msg =
              "Cross-origin image cannot be fetched without authorized origin access.";
            issue("asset-cross-origin-inaccessible", msg);
            this.failed.set(item.tempId, {
              code: "asset-cross-origin-inaccessible",
              reason: msg,
            });
            continue;
          }
          try {
            const resp = await fetchWithBoundedTimeout(resolved.href, signal);
            if (!resp.ok) throw new Error("http-status");
            mime = (resp.headers.get("content-type") || "")
              .split(";")[0]!
              .trim()
              .toLowerCase();
            if (!ALLOWED_IMAGE_MIMES.has(mime)) {
              await resp.body?.cancel().catch(() => undefined);
              const msg = "Image response has unsupported MIME type.";
              issue("asset-unsupported-mime", msg);
              this.failed.set(item.tempId, {
                code: "asset-unsupported-mime",
                reason: msg,
              });
              continue;
            }
            const bytes = await readResponseBytesBounded(
              resp,
              ASSET_LIMITS.maxAssetBytes,
              signal,
            );
            if (bytes === "too-large") {
              const msg = "Image exceeds maximum per-asset byte limit.";
              issue("asset-size-limit", msg);
              this.failed.set(item.tempId, {
                code: "asset-size-limit",
                reason: msg,
              });
              continue;
            }
            if (mime === "image/svg+xml") {
              const svgText = new TextDecoder().decode(bytes);
              const doc = new DOMParser().parseFromString(
                svgText,
                "image/svg+xml",
              );
              const safeXml =
                !doc.querySelector("parsererror") &&
                doc.documentElement?.localName.toLowerCase() === "svg"
                  ? sanitizeSvgTree(doc.documentElement, signal)
                  : null;
              if (!safeXml) {
                const msg = "Unsafe external SVG image omitted.";
                issue("asset-unsafe-svg", msg);
                this.failed.set(item.tempId, {
                  code: "asset-unsafe-svg",
                  reason: msg,
                });
                continue;
              }
              blob = new Blob([safeXml], { type: "image/svg+xml" });
              assetKind = "svg";
            } else {
              if (!verifyRasterMagicBytes(bytes, mime)) {
                const msg =
                  "Image binary bytes do not match declared MIME type.";
                issue("asset-invalid-binary", msg);
                this.failed.set(item.tempId, {
                  code: "asset-invalid-binary",
                  reason: msg,
                });
                continue;
              }
              blob = new Blob([new Uint8Array(bytes)], { type: mime });
            }
          } catch {
            const msg = "Same-origin image could not be retrieved safely.";
            issue("asset-inaccessible", msg);
            this.failed.set(item.tempId, {
              code: "asset-inaccessible",
              reason: msg,
            });
            continue;
          }
        }
      }

      if (!blob || blob.size === 0) {
        const msg = "Captured asset payload is empty.";
        issue("asset-inaccessible", msg);
        this.failed.set(item.tempId, {
          code: "asset-inaccessible",
          reason: msg,
        });
        continue;
      }
      if (blob.size > ASSET_LIMITS.maxAssetBytes) {
        const msg = "Captured asset exceeds maximum per-asset byte limit.";
        issue("asset-size-limit", msg);
        this.failed.set(item.tempId, { code: "asset-size-limit", reason: msg });
        continue;
      }

      const sha256 = await sha256HexFromBlob(blob);
      signal?.throwIfAborted();

      // Deduplicate identical binaries while preserving every image occurrence in blocks.
      const dedupeKey = `${sha256}:${mime}:${blob.size}`;
      const existing = this.bySha256.get(dedupeKey);
      if (existing) {
        this.idMap.set(item.tempId, existing.id);
        continue;
      }

      if (this.totalBytes + blob.size > ASSET_LIMITS.maxTotalBytes) {
        const msg =
          "Total captured asset bytes exceeded provisional document limit.";
        issue("asset-total-limit", msg);
        this.failed.set(item.tempId, {
          code: "asset-total-limit",
          reason: msg,
        });
        continue;
      }

      const assetId = `asset-${++this.assetCounter}`;
      const dims = readDimensions(item.element);
      const candidate: AssetReference = {
        id: assetId,
        kind: assetKind,
        mime,
        bytes: blob.size,
        sha256,
        ...dims,
        ...(item.alt ? { alt: item.alt } : {}),
        ...(safeSourceUrl ? { safeSourceUrl } : {}),
        ...(provenanceNote ? { provenanceNote } : {}),
      };
      const parsed = assetReferenceSchema.safeParse(candidate);
      if (!parsed.success) {
        const msg = "Asset metadata failed strict UDM validation.";
        issue("asset-validation-failed", msg);
        this.failed.set(item.tempId, {
          code: "asset-validation-failed",
          reason: msg,
        });
        continue;
      }

      this.totalBytes += blob.size;
      this.bySha256.set(dedupeKey, parsed.data);
      this.assets.push(parsed.data);
      this.blobs.set(assetId, blob);
      this.idMap.set(item.tempId, assetId);
      if (persistAsset) {
        await persistAsset(parsed.data, blob);
      }
    }

    return {
      assets: [...this.assets],
      blobs: new Map(this.blobs),
      idMap: new Map(this.idMap),
      failedTempIds: new Map(this.failed),
    };
  }

  getAssetRef(assetId: string): AssetReference | undefined {
    return this.assets.find((asset) => asset.id === assetId);
  }

  getBlob(assetId: string): Blob | undefined {
    return this.blobs.get(assetId);
  }

  releaseBlob(assetId: string): void {
    this.blobs.delete(assetId);
  }

  retainedBlobCount(): number {
    return this.blobs.size;
  }
}

export function rewriteBlockAssetIds(
  blocks: Block[],
  idMap: ReadonlyMap<string, string>,
  failed: ReadonlyMap<string, { code: string; reason: string }>,
): Block[] {
  function rewriteInlineList(
    items: Extract<Block, { type: "paragraph" }>["children"],
  ) {
    const out: Extract<Block, { type: "paragraph" }>["children"] = [];
    for (const item of items) {
      if (item.type === "inline-image") {
        const resolved = idMap.get(item.assetId);
        if (resolved) {
          out.push({ ...item, assetId: resolved });
        }
        // Failed inline images are already diagnosed by AssetCollector.
      } else if (item.type === "link") {
        out.push({ ...item, children: rewriteInlineList(item.children) });
      } else {
        out.push(item);
      }
    }
    return out;
  }

  return blocks.map((block): Block => {
    switch (block.type) {
      case "image": {
        const resolved = idMap.get(block.assetId);
        if (resolved) {
          return {
            ...block,
            assetId: resolved,
            ...(block.caption
              ? { caption: rewriteInlineList(block.caption) }
              : {}),
          };
        }
        const fail = failed.get(block.assetId);
        return {
          id: block.id,
          provenance: { ...block.provenance, generated: true },
          ...(block.lang ? { lang: block.lang } : {}),
          ...(block.dir ? { dir: block.dir } : {}),
          type: "unsupported",
          reason: fail?.reason ?? "Image asset could not be captured.",
          ...(fail?.code ? { diagnostic: fail.code } : {}),
        };
      }
      case "paragraph":
        return { ...block, children: rewriteInlineList(block.children) };
      case "heading":
        return { ...block, children: rewriteInlineList(block.children) };
      case "blockquote":
        return {
          ...block,
          children: rewriteBlockAssetIds(block.children, idMap, failed),
        };
      case "conversation-message":
        return {
          ...block,
          children: rewriteBlockAssetIds(block.children, idMap, failed),
        };
      case "figure":
        return {
          ...block,
          children: rewriteBlockAssetIds(block.children, idMap, failed),
          ...(block.caption
            ? { caption: rewriteInlineList(block.caption) }
            : {}),
        };
      case "widget":
        return {
          ...block,
          children: rewriteBlockAssetIds(block.children, idMap, failed),
        };
      case "list":
        return {
          ...block,
          items: block.items.map((item) =>
            rewriteBlockAssetIds(item, idMap, failed),
          ),
        };
      case "table":
        return {
          ...block,
          ...(block.caption
            ? { caption: rewriteInlineList(block.caption) }
            : {}),
          rows: block.rows.map((row) =>
            row.map((cell) => ({
              ...cell,
              children: rewriteBlockAssetIds(cell.children, idMap, failed),
            })),
          ),
        };
      default:
        return block;
    }
  });
}
