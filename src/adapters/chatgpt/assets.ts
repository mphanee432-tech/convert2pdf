import { assetReferenceSchema } from "../../document";
import type { AssetKind, AssetReference, Block } from "../../document";
import { sha256HexFromBlob } from "../../infrastructure/storage/invariants";
import { safeHttpUrl } from "../../poc-01/udm";

// Bounded visual asset capture limits (ADR 087):
// - 1,000 unique assets / 100 MiB aggregate support representative 1,000-page
//   image-heavy and diagram-heavy conversations (e.g. ~589+ SVGs or mixed
//   raster + SVG workloads) with SHA-256 deduplication and immediate blob release.
// - Individual asset size (5 MiB), SVG node/depth/char caps, canvas/image
//   dimension/pixel caps, and 10 s fetch timeout remain unchanged.
export const ASSET_LIMITS = {
  maxAssets: 1_000,
  maxAssetBytes: 5 * 1024 * 1024,
  maxTotalBytes: 100 * 1024 * 1024,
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

const ACTIVE_OR_EXTERNAL_SVG_TAGS = new Set([
  "script",
  "iframe",
  "object",
  "embed",
  "image",
  "feimage",
  "handler",
  "audio",
  "video",
]);

const UNSUPPORTED_SVG_FEATURE_TAGS = new Set(["style", "foreignobject", "a"]);

const SVG_ANIMATION_TAGS = new Set([
  "animate",
  "animatemotion",
  "animatetransform",
  "set",
]);

const STATIC_SVG_CONTENT_TAGS = new Set([
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
  "use",
]);

type SvgSanitizeResult =
  | { ok: true; xml: string; animationStripped: boolean }
  | {
      ok: false;
      code:
        | "asset-svg-active-or-external"
        | "asset-svg-unsupported-feature"
        | "asset-svg-over-budget";
      reason: string;
    };

const LOCAL_FRAGMENT_REF = /^#[a-zA-Z0-9_-]+$/u;
const LOCAL_URL_FUNC = /^url\(\s*['"]?#[a-zA-Z0-9_-]+['"]?\s*\)$/u;
const SAFE_COMPUTED_COLOR_RE =
  /^(?:rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)|rgba\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*(?:0|1|0?\.\d+)\s*\)|rgba?\(\s*\d{1,3}\s+\d{1,3}\s+\d{1,3}(?:\s*\/\s*(?:0|1|0?\.\d+|\d{1,3}%))?\s*\)|#[0-9a-f]{3,8}|none|transparent)$/iu;

function parseRgbColor(
  value: string,
  doc?: Document | null,
): { r: number; g: number; b: number; a: number } | null {
  const trimmed = value.trim();
  const rgbMatch =
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([0-9.]+))?\s*\)$/iu.exec(
      trimmed,
    );
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    const a = rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 1;
    if (
      r <= 255 &&
      g <= 255 &&
      b <= 255 &&
      Number.isFinite(a) &&
      a >= 0 &&
      a <= 1
    ) {
      return { r, g, b, a };
    }
    return null;
  }
  const spaceRgbMatch =
    /^rgba?\(\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})(?:\s*\/\s*([0-9.]+%?))?\s*\)$/iu.exec(
      trimmed,
    );
  if (spaceRgbMatch) {
    const r = Number(spaceRgbMatch[1]);
    const g = Number(spaceRgbMatch[2]);
    const b = Number(spaceRgbMatch[3]);
    let a = 1;
    if (spaceRgbMatch[4] !== undefined) {
      a = spaceRgbMatch[4].endsWith("%")
        ? Number.parseFloat(spaceRgbMatch[4]) / 100
        : Number(spaceRgbMatch[4]);
    }
    if (
      r <= 255 &&
      g <= 255 &&
      b <= 255 &&
      Number.isFinite(a) &&
      a >= 0 &&
      a <= 1
    ) {
      return { r, g, b, a };
    }
    return null;
  }
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/iu.exec(trimmed);
  if (hexMatch) {
    const h = hexMatch[1]!;
    if (h.length === 3) {
      return {
        r: Number.parseInt(h[0]! + h[0]!, 16),
        g: Number.parseInt(h[1]! + h[1]!, 16),
        b: Number.parseInt(h[2]! + h[2]!, 16),
        a: 1,
      };
    }
    return {
      r: Number.parseInt(h.slice(0, 2), 16),
      g: Number.parseInt(h.slice(2, 4), 16),
      b: Number.parseInt(h.slice(4, 6), 16),
      a: 1,
    };
  }
  // CSS Color 4 (oklch, oklab, color(srgb ...), hsl, etc.): resolve safely via 1x1 offscreen canvas.
  if (
    doc &&
    /^(?:oklch|oklab|lab|lch|color|hsla?)\s*\([^;{}<>]+\)$/iu.test(trimmed)
  ) {
    try {
      const canvas = doc.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = trimmed;
        ctx.fillRect(0, 0, 1, 1);
        const px = ctx.getImageData(0, 0, 1, 1).data;
        if (px[3]! > 0) {
          return { r: px[0]!, g: px[1]!, b: px[2]!, a: px[3]! / 255 };
        }
      }
    } catch {
      return null;
    }
  }
  return null;
}

function toSafeCssColor(value: string, doc?: Document | null): string | null {
  const trimmed = value.trim();
  if (SAFE_COMPUTED_COLOR_RE.test(trimmed)) {
    const parsed = parseRgbColor(trimmed, doc);
    if (parsed) {
      return parsed.a >= 0.995
        ? `rgb(${parsed.r}, ${parsed.g}, ${parsed.b})`
        : `rgba(${parsed.r}, ${parsed.g}, ${parsed.b}, ${Number(parsed.a.toFixed(3))})`;
    }
    return trimmed;
  }
  const parsed = parseRgbColor(trimmed, doc);
  if (!parsed) return null;
  return parsed.a >= 0.995
    ? `rgb(${parsed.r}, ${parsed.g}, ${parsed.b})`
    : `rgba(${parsed.r}, ${parsed.g}, ${parsed.b}, ${Number(parsed.a.toFixed(3))})`;
}

function relativeLuminance(rgb: { r: number; g: number; b: number }): number {
  const chan = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * chan(rgb.r) + 0.7152 * chan(rgb.g) + 0.0722 * chan(rgb.b);
}

function parseSvgViewBox(
  el: Element,
): { minX: number; minY: number; width: number; height: number } | null {
  const raw = el.getAttribute("viewBox")?.trim();
  if (!raw) return null;
  const parts = raw
    .split(/[\s,]+/u)
    .map((p) => Number(p))
    .filter((n) => Number.isFinite(n));
  if (parts.length !== 4) return null;
  const [minX, minY, width, height] = parts as [number, number, number, number];
  if (width <= 0 || height <= 0 || width > 32_768 || height > 32_768) {
    return null;
  }
  return { minX, minY, width, height };
}

function findOpaqueAncestorBackground(
  el: Element,
  view: Window,
): { css: string; luminance: number } | null {
  let cur: Element | null = el;
  const doc = el.ownerDocument;
  for (let hops = 0; hops < 64 && cur; hops++) {
    const bg = view.getComputedStyle(cur).backgroundColor?.trim();
    if (bg) {
      const parsed = parseRgbColor(bg, doc);
      if (parsed && parsed.a >= 0.8) {
        return {
          css: `rgb(${parsed.r}, ${parsed.g}, ${parsed.b})`,
          luminance: relativeLuminance(parsed),
        };
      }
    }
    cur = cur.parentElement;
  }
  return null;
}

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

export type BoundedFetchResult =
  | { ok: true; mime: string; bytes: Uint8Array }
  | {
      ok: false;
      reason:
        | "auth"
        | "http-error"
        | "unsupported-mime"
        | "too-large"
        | "timeout"
        | "fetch-error";
      httpStatus?: number;
      mime?: string;
    };

export async function fetchResponseBytesBounded(
  url: string,
  options: {
    signal?: AbortSignal;
    maxBytes?: number;
    timeoutMs?: number;
    allowedMimes?: ReadonlySet<string>;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<BoundedFetchResult> {
  const {
    signal,
    maxBytes = ASSET_LIMITS.maxAssetBytes,
    timeoutMs = ASSET_LIMITS.fetchTimeoutMs,
    allowedMimes,
    fetchImpl = fetch,
  } = options;
  if (signal?.aborted) {
    throw (
      signal.reason ?? new DOMException("Asset fetch cancelled", "AbortError")
    );
  }
  const controller = new AbortController();
  let timedOut = false;
  const onCallerAbort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", onCallerAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException("Asset fetch timed out", "TimeoutError"));
  }, timeoutMs);

  let resp: Response | undefined;
  try {
    resp = await fetchImpl(url, {
      credentials: "omit",
      redirect: "error",
      signal: controller.signal,
    });
    controller.signal.throwIfAborted();

    if (resp.status === 401 || resp.status === 403) {
      await resp.body?.cancel().catch(() => undefined);
      return { ok: false, reason: "auth", httpStatus: resp.status };
    }
    if (!resp.ok) {
      await resp.body?.cancel().catch(() => undefined);
      return { ok: false, reason: "http-error", httpStatus: resp.status };
    }

    const mime = (resp.headers.get("content-type") || "")
      .split(";")[0]!
      .trim()
      .toLowerCase();
    if (allowedMimes && !allowedMimes.has(mime)) {
      await resp.body?.cancel().catch(() => undefined);
      return { ok: false, reason: "unsupported-mime", mime };
    }

    const declaredLen = Number(resp.headers.get("content-length"));
    if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
      await resp.body?.cancel().catch(() => undefined);
      return { ok: false, reason: "too-large" };
    }

    if (!resp.body) {
      const buf = new Uint8Array(await resp.arrayBuffer());
      controller.signal.throwIfAborted();
      if (buf.byteLength > maxBytes) {
        return { ok: false, reason: "too-large" };
      }
      return { ok: true, mime, bytes: buf };
    }

    const reader = resp.body.getReader();
    const cancelReader = () => {
      void reader.cancel().catch(() => undefined);
    };
    if (controller.signal.aborted) {
      cancelReader();
      reader.releaseLock();
      controller.signal.throwIfAborted();
    }
    controller.signal.addEventListener("abort", cancelReader, { once: true });

    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        controller.signal.throwIfAborted();
        const { done, value } = await reader.read();
        // Re-check abort immediately after read(): cancelling a reader can resolve { done: true }.
        controller.signal.throwIfAborted();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => undefined);
            return { ok: false, reason: "too-large" };
          }
          chunks.push(value);
        }
      }
    } finally {
      controller.signal.removeEventListener("abort", cancelReader);
      reader.releaseLock();
    }

    controller.signal.throwIfAborted();
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { ok: true, mime, bytes: out };
  } catch (err) {
    if (resp?.body && !resp.body.locked) {
      await resp.body.cancel().catch(() => undefined);
    }
    if (signal?.aborted) throw err;
    if (
      timedOut ||
      (err instanceof Error &&
        (err.name === "AbortError" || err.name === "TimeoutError"))
    ) {
      return { ok: false, reason: "timeout" };
    }
    return { ok: false, reason: "fetch-error" };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onCallerAbort);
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

const SVG_CHART_PAINT = new Set([
  "color",
  "fill",
  "fill-opacity",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-dasharray",
  "stroke-miterlimit",
  "opacity",
  "font-size",
  "font-weight",
  "font-style",
  "font-family",
  "letter-spacing",
  "text-anchor",
  "dominant-baseline",
  "alignment-baseline",
  "rx",
  "ry",
]);

// Only numeric values and paint/font keywords can be copied. No CSS functions
// besides the separately checked color grammar reach the serialized SVG.
function safeChartValue(value: string, propName?: string): boolean {
  if (
    SAFE_COMPUTED_COLOR_RE.test(value) ||
    /^[-a-z0-9.%+]+(?:[ ,]+[-a-z0-9.%+]+)*$/iu.test(value)
  ) {
    return true;
  }
  if (
    propName === "font-family" &&
    value.length <= 160 &&
    /^[a-z0-9\s,"'-]+$/iu.test(value) &&
    !/url\s*\(|expression\s*\(|javascript:/iu.test(value)
  ) {
    return true;
  }
  return false;
}

function sanitizeSvgTree(
  root: Element,
  signal?: AbortSignal,
): SvgSanitizeResult {
  const MATERIAL_ANIMATION_ATTRS = new Set([
    "display",
    "visibility",
    "opacity",
    "fill-opacity",
    "stroke-opacity",
    "d",
    "points",
    "width",
    "height",
    "r",
    "rx",
    "ry",
    "x",
    "y",
    "x1",
    "y1",
    "x2",
    "y2",
    "cx",
    "cy",
  ]);

  function isElementStaticallyHidden(el: Element): boolean {
    const display = el.getAttribute("display")?.trim().toLowerCase();
    if (display === "none") return true;
    const visibility = el.getAttribute("visibility")?.trim().toLowerCase();
    if (visibility === "hidden" || visibility === "collapse") return true;
    const opacity = el.getAttribute("opacity")?.trim();
    if (opacity !== undefined && opacity !== "") {
      const parsed = Number.parseFloat(opacity);
      if (Number.isFinite(parsed) && parsed <= 0) return true;
    }
    const style = el.getAttribute("style");
    if (style) {
      if (
        /(?:^|;)\s*display\s*:\s*none(?:\s*!important)?\s*(?:;|$)/iu.test(style)
      ) {
        return true;
      }
      if (
        /(?:^|;)\s*visibility\s*:\s*(?:hidden|collapse)(?:\s*!important)?\s*(?:;|$)/iu.test(
          style,
        )
      ) {
        return true;
      }
      const styleOpacity =
        /(?:^|;)\s*opacity\s*:\s*([0-9.+-]+)(?:\s*!important)?\s*(?:;|$)/iu.exec(
          style,
        );
      if (styleOpacity) {
        const parsed = Number.parseFloat(styleOpacity[1]!);
        if (Number.isFinite(parsed) && parsed <= 0) return true;
      }
    }
    return false;
  }

  function isZeroSizeStaticShape(el: Element, tag: string): boolean {
    const isZero = (attr: string) => {
      const raw = el.getAttribute(attr)?.trim();
      if (!raw) return false;
      const parsed = Number.parseFloat(raw);
      return Number.isFinite(parsed) && parsed <= 0;
    };
    if (tag === "rect") return isZero("width") || isZero("height");
    if (tag === "circle") return isZero("r");
    if (tag === "ellipse") return isZero("rx") || isZero("ry");
    return false;
  }

  const chartStyles = new Map<Element, CSSStyleRule[]>();

  function readChartRules(element: Element): CSSStyleRule[] | undefined {
    if (
      !root.isConnected ||
      !root.ownerDocument.defaultView ||
      !(element instanceof SVGStyleElement) ||
      element.parentElement !== root ||
      !element.sheet
    )
      return;
    for (const attr of element.attributes) {
      const n = attr.localName.toLowerCase();
      if (n !== "type" || attr.value.trim().toLowerCase() !== "text/css") {
        return;
      }
    }
    const css = element.textContent ?? "";
    if (
      css.length > 16_384 ||
      /[@\\]|url\s*\(|expression\s*\(|javascript:|vbscript:|data\s*:/iu.test(
        css,
      )
    )
      return;
    const SAFE_SELECTOR_RE = /^[a-z0-9_.\-#\s,>+~[\]="':-]+$/iu;
    const rules: CSSStyleRule[] = [];
    for (const rule of element.sheet.cssRules) {
      if (
        !(rule instanceof CSSStyleRule) ||
        !SAFE_SELECTOR_RE.test(rule.selectorText.trim()) ||
        rule.cssRules.length ||
        rules.length >= 64 ||
        !rule.style.length
      )
        return;
      for (const name of rule.style) {
        const val = rule.style.getPropertyValue(name).trim();
        if (
          !SVG_CHART_PAINT.has(name) ||
          (!safeChartValue(val, name) &&
            !toSafeCssColor(val, root.ownerDocument))
        )
          return;
      }
      rules.push(rule);
    }
    if (rules.length) return rules;
  }

  function inspectTree(
    target: Element,
    allowAnimationTags: boolean,
  ):
    | {
        ok: true;
        hasAnimation: boolean;
        hasStaticContent: boolean;
        hasMaterialAnimation: boolean;
      }
    | {
        ok: false;
        code:
          | "asset-svg-active-or-external"
          | "asset-svg-unsupported-feature"
          | "asset-svg-over-budget";
        reason: string;
      } {
    let nodes = 0;
    let hasAnimation = false;
    let hasStaticContent = false;
    let hasMaterialAnimation = false;
    let unsupportedFeature = false;

    function walkCheck(
      el: Element,
      depth: number,
      hiddenAncestor: boolean,
    ): {
      code: "asset-svg-active-or-external" | "asset-svg-over-budget";
      reason: string;
    } | null {
      signal?.throwIfAborted();
      if (
        ++nodes > ASSET_LIMITS.maxSvgNodes ||
        depth > ASSET_LIMITS.maxSvgDepth
      ) {
        return {
          code: "asset-svg-over-budget",
          reason:
            "Inline SVG exceeded provisional size or node budget and was omitted.",
        };
      }
      const tag = el.localName.toLowerCase();
      const hidden = hiddenAncestor || isElementStaticallyHidden(el);
      if (ACTIVE_OR_EXTERNAL_SVG_TAGS.has(tag)) {
        return {
          code: "asset-svg-active-or-external",
          reason:
            "Inline SVG with active script or external reference was omitted.",
        };
      }
      if (el.namespaceURI && el.namespaceURI !== "http://www.w3.org/2000/svg") {
        unsupportedFeature = true;
      } else if (tag === "style" && target === root && chartStyles.size === 0) {
        const rules = readChartRules(el);
        if (rules) chartStyles.set(el, rules);
        else unsupportedFeature = true;
      } else if (UNSUPPORTED_SVG_FEATURE_TAGS.has(tag)) {
        unsupportedFeature = true;
      } else if (SVG_ANIMATION_TAGS.has(tag)) {
        if (!allowAnimationTags) {
          unsupportedFeature = true;
        } else {
          hasAnimation = true;
          const attrName = el
            .getAttribute("attributeName")
            ?.trim()
            .toLowerCase();
          const parentTag = el.parentElement?.localName.toLowerCase();
          if (
            hidden ||
            (attrName && MATERIAL_ANIMATION_ATTRS.has(attrName)) ||
            parentTag === "text" ||
            parentTag === "tspan"
          ) {
            hasMaterialAnimation = true;
          }
        }
      } else if (
        STATIC_SVG_CONTENT_TAGS.has(tag) &&
        !hidden &&
        !isZeroSizeStaticShape(el, tag)
      ) {
        hasStaticContent = true;
      }

      // Inspect ALL attributes (including on animation elements) for active/external threats first.
      for (const attr of el.attributes) {
        const name = attr.localName.toLowerCase();
        const val = attr.value.trim();
        if (name.startsWith("on")) {
          return {
            code: "asset-svg-active-or-external",
            reason:
              "Inline SVG with active script or event handler was omitted.",
          };
        }
        if (
          name === "href" ||
          name === "xlink:href" ||
          name === "src" ||
          name === "data" ||
          name === "poster" ||
          name === "action" ||
          name === "formaction"
        ) {
          if (!LOCAL_FRAGMENT_REF.test(val)) {
            return {
              code: "asset-svg-active-or-external",
              reason:
                "Inline SVG with external or relative reference was omitted.",
            };
          }
        }
        if (name === "style") {
          if (
            /@import|expression\s*\(|behavior\s*:|-moz-binding|javascript:|vbscript:|data\s*:/iu.test(
              val,
            )
          ) {
            return {
              code: "asset-svg-active-or-external",
              reason: "Inline SVG with unsafe inline style was omitted.",
            };
          }
          for (const match of val.matchAll(/url\s*\([^)]*\)/giu)) {
            if (!LOCAL_URL_FUNC.test(match[0].trim())) {
              return {
                code: "asset-svg-active-or-external",
                reason: "Inline SVG with external style reference was omitted.",
              };
            }
          }
        } else if (/url\s*\(/iu.test(val)) {
          if (!LOCAL_URL_FUNC.test(val)) {
            return {
              code: "asset-svg-active-or-external",
              reason: "Inline SVG with external URL reference was omitted.",
            };
          }
        }
        if (/javascript:|vbscript:|data\s*:\s*text\/html/iu.test(val)) {
          return {
            code: "asset-svg-active-or-external",
            reason: "Inline SVG with active URL scheme was omitted.",
          };
        }
      }

      for (const child of el.children) {
        const err = walkCheck(child, depth + 1, hidden);
        if (err) return err;
      }
      return null;
    }

    const fatal = walkCheck(target, 0, false);
    if (fatal) return { ok: false, ...fatal };
    if (unsupportedFeature) {
      return {
        ok: false,
        code: "asset-svg-unsupported-feature",
        reason:
          "Inline SVG uses unsupported markup (such as style or foreignObject) and was omitted.",
      };
    }
    return { ok: true, hasAnimation, hasStaticContent, hasMaterialAnimation };
  }

  const first = inspectTree(root, true);
  if (!first.ok) return first;

  const originalSerialized = new XMLSerializer().serializeToString(root);
  if (originalSerialized.length > ASSET_LIMITS.maxSvgChars) {
    return {
      ok: false,
      code: "asset-svg-over-budget",
      reason:
        "Inline SVG exceeded provisional size or node budget and was omitted.",
    };
  }

  const clone = root.cloneNode(true) as Element;
  let animationStripped = false;
  let normalizedClone = false;

  // C04: Safely resolve inherited presentation values (currentColor, var(), viewBox dims, dark-theme background)
  // on the inert clone without mutating the live page DOM.
  const view = root.ownerDocument?.defaultView;
  if (view && root.isConnected) {
    const doc = root.ownerDocument;
    const vb = parseSvgViewBox(root);
    if (vb) {
      const wAttr = Number(clone.getAttribute("width"));
      const hAttr = Number(clone.getAttribute("height"));
      const hasInlineCssSize =
        root instanceof SVGSVGElement &&
        Boolean(root.style.width || root.style.height);
      const rect = hasInlineCssSize ? root.getBoundingClientRect() : null;
      const targetW =
        rect &&
        Number.isFinite(rect.width) &&
        rect.width >= 64 &&
        rect.width <= 32_768
          ? Math.round(rect.width)
          : Math.round(vb.width);
      const targetH =
        rect &&
        Number.isFinite(rect.height) &&
        rect.height >= 48 &&
        rect.height <= 32_768
          ? Math.round(rect.height)
          : Math.round(vb.height);
      if (!Number.isFinite(wAttr) || wAttr <= 0 || wAttr < targetW * 0.9) {
        clone.setAttribute("width", String(targetW));
        normalizedClone = true;
      }
      if (!Number.isFinite(hAttr) || hAttr <= 0 || hAttr < targetH * 0.9) {
        clone.setAttribute("height", String(targetH));
        normalizedClone = true;
      }
    }

    const rootColor = toSafeCssColor(
      view.getComputedStyle(root).color ?? "",
      doc,
    );
    if (!clone.hasAttribute("color") && rootColor) {
      clone.setAttribute("color", rootColor);
      normalizedClone = true;
    }

    const rules = [...chartStyles.values()].flat();
    const matchedRules = new Set<CSSStyleRule>();
    let unresolvedPaint = false;
    let hasLightText = false;
    let hasExplicitOpaqueBgRect = false;
    const walkResolve = (srcEl: Element, dstEl: Element) => {
      const tag = srcEl.localName.toLowerCase();
      const computed = view.getComputedStyle(srcEl);

      for (const rule of rules) {
        let matched = false;
        try {
          matched = srcEl.matches(rule.selectorText);
        } catch {
          matched = false;
        }
        if (!matched) continue;
        matchedRules.add(rule);
        for (const name of rule.style) {
          const rawResolved = computed.getPropertyValue(name).trim();
          const resolved = toSafeCssColor(rawResolved, doc) ?? rawResolved;
          if (!safeChartValue(resolved, name)) {
            unresolvedPaint = true;
            continue;
          }
          dstEl.setAttribute(name, resolved);
          normalizedClone = true;
        }
      }

      for (const name of ["fill", "stroke", "color"] as const) {
        const raw = dstEl.getAttribute(name)?.trim();
        const resolved = toSafeCssColor(computed[name] ?? "", doc);
        if (
          resolved &&
          ((raw &&
            (/^currentcolor$/iu.test(raw) || /\bvar\s*\(/iu.test(raw))) ||
            (!raw &&
              (tag === "text" || tag === "tspan") &&
              name === "fill" &&
              resolved !== "rgb(0, 0, 0)"))
        ) {
          dstEl.setAttribute(name, resolved);
          normalizedClone = true;
        }
      }

      if (tag === "text" || tag === "tspan") {
        const attrFill = dstEl.getAttribute("fill")?.trim();
        const fill =
          (attrFill ? parseRgbColor(attrFill, doc) : null) ??
          parseRgbColor(computed.fill, doc);
        if (fill && fill.a >= 0.5 && relativeLuminance(fill) > 0.65)
          hasLightText = true;
      }

      if (
        vb &&
        srcEl instanceof SVGRectElement &&
        srcEl.parentElement === root &&
        !hasExplicitOpaqueBgRect &&
        computed.transform === "none" &&
        computed.clipPath === "none" &&
        computed.maskImage === "none" &&
        computed.display !== "none" &&
        computed.visibility === "visible" &&
        srcEl.rx.baseVal.value === 0 &&
        srcEl.ry.baseVal.value === 0
      ) {
        const fill = parseRgbColor(computed.fill, doc);
        const { x, y, width, height } = srcEl.getBBox();
        hasExplicitOpaqueBgRect =
          !!fill &&
          fill.a * Number(computed.fillOpacity) * Number(computed.opacity) >=
            0.99 &&
          x <= vb.minX &&
          y <= vb.minY &&
          x + width >= vb.minX + vb.width &&
          y + height >= vb.minY + vb.height;
      }

      const len = Math.min(srcEl.children.length, dstEl.children.length);
      for (let i = 0; i < len; i++) {
        walkResolve(srcEl.children[i]!, dstEl.children[i]!);
      }
    };
    walkResolve(root, clone);
    if (rules.length) {
      if (unresolvedPaint || first.hasAnimation || matchedRules.size === 0) {
        return {
          ok: false,
          code: "asset-svg-unsupported-feature",
          reason:
            "Inline SVG uses unsupported markup (such as style or foreignObject) and was omitted.",
        };
      }
      clone.querySelector("style")?.remove();
      normalizedClone = true;
    }

    // If light-colored text exists on a transparent SVG:
    // 1. Prefer preserving the original dark ancestor background (<rect>) when reliably recoverable.
    // 2. If transparent with no opaque ancestor, insert safe dark slate canvas (#1e293b).
    // 3. If on a genuinely light ancestor background where near-white neutral labels/connectors
    //    would be unreadable on white PDF, safely darken only low-chroma near-white neutral labels/arrows
    //    on the inert clone without altering meaningful chromatic chart colors.
    if (hasLightText && !hasExplicitOpaqueBgRect) {
      const ancestorBg = findOpaqueAncestorBackground(root, view);
      const darkBgCss =
        ancestorBg && ancestorBg.luminance < 0.25
          ? ancestorBg.css
          : !ancestorBg
            ? "rgb(30, 41, 59)"
            : null;
      if (darkBgCss) {
        const bgRect = root.ownerDocument.createElementNS(
          "http://www.w3.org/2000/svg",
          "rect",
        );
        if (vb) {
          bgRect.setAttribute("x", String(vb.minX));
          bgRect.setAttribute("y", String(vb.minY));
          bgRect.setAttribute("width", String(vb.width));
          bgRect.setAttribute("height", String(vb.height));
        } else {
          bgRect.setAttribute("x", "0");
          bgRect.setAttribute("y", "0");
          bgRect.setAttribute("width", "100%");
          bgRect.setAttribute("height", "100%");
        }
        bgRect.setAttribute("fill", darkBgCss);
        clone.insertBefore(bgRect, clone.firstChild);
        normalizedClone = true;
      } else if (ancestorBg && ancestorBg.luminance >= 0.5) {
        const isNearWhiteNeutral = (c: {
          r: number;
          g: number;
          b: number;
          a: number;
        }) =>
          c.a >= 0.5 &&
          relativeLuminance(c) > 0.72 &&
          Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b) <= 24;
        const darkenNeutralWalk = (srcEl: Element, dstEl: Element) => {
          const t = srcEl.localName.toLowerCase();
          const comp = view.getComputedStyle(srcEl);
          if (t === "text" || t === "tspan") {
            const attrFill = dstEl.getAttribute("fill")?.trim();
            const fill =
              (attrFill ? parseRgbColor(attrFill, doc) : null) ??
              parseRgbColor(comp.fill, doc);
            if (fill && isNearWhiteNeutral(fill)) {
              dstEl.setAttribute("fill", "rgb(30, 41, 59)");
              normalizedClone = true;
            }
          } else if (
            t === "line" ||
            t === "path" ||
            t === "polyline" ||
            t === "polygon"
          ) {
            const attrStroke = dstEl.getAttribute("stroke")?.trim();
            const stroke =
              (attrStroke ? parseRgbColor(attrStroke, doc) : null) ??
              parseRgbColor(comp.stroke, doc);
            if (stroke && isNearWhiteNeutral(stroke)) {
              dstEl.setAttribute("stroke", "rgb(51, 65, 85)");
              normalizedClone = true;
            }
          }
          const len = Math.min(srcEl.children.length, dstEl.children.length);
          for (let i = 0; i < len; i++) {
            darkenNeutralWalk(srcEl.children[i]!, dstEl.children[i]!);
          }
        };
        darkenNeutralWalk(root, clone);
      }
    }
  }

  let serialized = originalSerialized;
  if (first.hasAnimation) {
    if (!first.hasStaticContent || first.hasMaterialAnimation) {
      return {
        ok: false,
        code: "asset-svg-unsupported-feature",
        reason:
          "Animated inline SVG depends on animation for meaningful static content and was omitted.",
      };
    }
    // IMG-13 safe static animation fallback: strip animation tags on inert clone and re-verify.
    for (const anim of [
      ...clone.querySelectorAll(
        "animate, animateMotion, animateTransform, set",
      ),
    ]) {
      anim.remove();
    }
    const recheck = inspectTree(clone, false);
    if (!recheck.ok || !recheck.hasStaticContent) {
      return recheck.ok
        ? {
            ok: false,
            code: "asset-svg-unsupported-feature",
            reason:
              "Animated inline SVG has no meaningful static representation and was omitted.",
          }
        : recheck;
    }
    serialized = new XMLSerializer().serializeToString(clone);
    if (serialized.length > ASSET_LIMITS.maxSvgChars) {
      return {
        ok: false,
        code: "asset-svg-over-budget",
        reason:
          "Inline SVG exceeded provisional size or node budget and was omitted.",
      };
    }
    animationStripped = true;
  } else if (normalizedClone) {
    const recheck = inspectTree(clone, false);
    if (!recheck.ok) return recheck;
    serialized = new XMLSerializer().serializeToString(clone);
    if (serialized.length > ASSET_LIMITS.maxSvgChars) {
      return {
        ok: false,
        code: "asset-svg-over-budget",
        reason:
          "Inline SVG exceeded provisional size or node budget and was omitted.",
      };
    }
  }

  return { ok: true, xml: serialized, animationStripped };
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
        const safeSvg = sanitizeSvgTree(doc.documentElement, signal);
        if (!safeSvg.ok) {
          return {
            code: safeSvg.code,
            error: safeSvg.reason,
          };
        }
        return {
          blob: new Blob([safeSvg.xml], { type: "image/svg+xml" }),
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
      const safeSvg = sanitizeSvgTree(doc.documentElement, signal);
      if (!safeSvg.ok) {
        return {
          code: safeSvg.code,
          error: safeSvg.reason,
        };
      }
      return {
        blob: new Blob([safeSvg.xml], { type: "image/svg+xml" }),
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
      // An explicit SVG viewport can be scaled by the source layout. Without
      // explicit dimensions the browser's automatic viewport is not intrinsic.
      const view = el.ownerDocument.defaultView;
      if (view && el instanceof SVGSVGElement && el.isConnected) {
        const style = view.getComputedStyle(el);
        const width = Number.parseFloat(style.width);
        const height = Number.parseFloat(style.height);
        if (width >= 1 && width <= 32_768 && height >= 1 && height <= 32_768)
          return { width: Math.round(width), height: Math.round(height) };
      }
      return { width: Math.round(wAttr), height: Math.round(hAttr) };
    }
    const vb = parseSvgViewBox(el);
    const hasInlineCssSize =
      el instanceof SVGSVGElement &&
      el.isConnected &&
      Boolean(el.style.width || el.style.height);
    if (hasInlineCssSize) {
      const rect = el.getBoundingClientRect();
      if (
        Number.isFinite(rect.width) &&
        rect.width >= 64 &&
        rect.width <= 32_768 &&
        Number.isFinite(rect.height) &&
        rect.height >= 48 &&
        rect.height <= 32_768
      ) {
        return {
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        };
      }
    }
    if (vb) {
      return { width: Math.round(vb.width), height: Math.round(vb.height) };
    }
    if (el instanceof SVGSVGElement && el.isConnected) {
      const rect = el.getBoundingClientRect();
      if (
        Number.isFinite(rect.width) &&
        rect.width >= 64 &&
        rect.width <= 32_768 &&
        Number.isFinite(rect.height) &&
        rect.height >= 48 &&
        rect.height <= 32_768
      ) {
        return {
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        };
      }
    }
  }
  return {};
}

function pendingImage(element: Element): HTMLImageElement | null {
  return element instanceof HTMLImageElement
    ? element
    : element.querySelector("img");
}

function firstSrcsetCandidate(raw: string | null | undefined): string {
  if (!raw) return "";
  for (const part of raw.split(",")) {
    const token = part.trim().split(/\s+/u)[0]?.trim() ?? "";
    if (token) return token;
  }
  return "";
}

function imageSource(
  img: HTMLImageElement | null,
  container?: Element,
): string {
  const direct = img?.currentSrc || img?.getAttribute("src") || "";
  if (direct.trim()) return direct;
  const imgSrcset = firstSrcsetCandidate(img?.getAttribute("srcset"));
  if (imgSrcset) return imgSrcset;
  if (container?.matches("picture")) {
    for (const sourceEl of container.querySelectorAll("source[srcset]")) {
      const candidate = firstSrcsetCandidate(sourceEl.getAttribute("srcset"));
      if (candidate) return candidate;
    }
  }
  return "";
}

export class AssetCollector {
  private readonly pending: PendingVisual[] = [];
  private readonly bySha256 = new Map<string, AssetReference>();
  private readonly assets: AssetReference[] = [];
  private readonly blobs = new Map<string, Blob>();
  private totalBytes = 0;
  private tempCounter = 0;
  private assetCounter = 0;

  clearPending(): void {
    this.pending.length = 0;
  }

  hasPendingImageWithoutSource(): boolean {
    return this.pending.some(({ kind, element }) => {
      if (kind !== "image") return false;
      const img = pendingImage(element);
      const src = imageSource(img, element).trim();
      return !src || Boolean(img && !img.complete);
    });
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
    persistedAssetIds?: ReadonlySet<string>;
    omitOccurrenceMetadata?: boolean;
  }): Promise<ResolvedAssetResult> {
    const { sourceOrigin, signal, issue, persistAsset, isStillValid } = options;

    const idMap = new Map<string, string>();
    const failed = new Map<string, { code: string; reason: string }>();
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
        failed.set(item.tempId, { code: "asset-detached", reason: msg });
        continue;
      }

      let blob: Blob | null = null;
      let mime = "";
      let assetKind: AssetKind = "raster";
      let safeSourceUrl: string | undefined;
      let provenanceNote = item.provenanceNote;

      if (item.kind === "svg") {
        assetKind = "svg";
        const safeSvg = sanitizeSvgTree(item.element, signal);
        if (!safeSvg.ok) {
          issue(safeSvg.code, safeSvg.reason);
          failed.set(item.tempId, {
            code: safeSvg.code,
            reason: safeSvg.reason,
          });
          continue;
        }
        if (safeSvg.animationStripped) {
          issue(
            "asset-svg-animation-stripped",
            "Inline SVG animation elements were removed to preserve a static representation.",
          );
        }
        mime = "image/svg+xml";
        blob = new Blob([safeSvg.xml], { type: mime });
        provenanceNote ??= "inline-svg";
      } else if (item.kind === "canvas") {
        assetKind = "canvas-snapshot";
        if (!(item.element instanceof HTMLCanvasElement)) {
          const msg = "Canvas element could not be snapshotted.";
          issue("asset-canvas-inaccessible", msg);
          failed.set(item.tempId, {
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
            failed.set(item.tempId, {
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
          failed.set(item.tempId, {
            code: "asset-canvas-inaccessible",
            reason: msg,
          });
          continue;
        }
      } else {
        // <img> or <picture> -> <img>
        const img = pendingImage(item.element);
        if (
          img &&
          (img.naturalWidth > ASSET_LIMITS.maxImageDimension ||
            img.naturalHeight > ASSET_LIMITS.maxImageDimension ||
            img.naturalWidth * img.naturalHeight > ASSET_LIMITS.maxImagePixels)
        ) {
          const msg =
            "Image decoded dimensions exceed provisional pixel limit.";
          issue("asset-size-limit", msg);
          failed.set(item.tempId, {
            code: "asset-size-limit",
            reason: msg,
          });
          continue;
        }
        const rawSrc = imageSource(img, item.element);
        if (!rawSrc.trim()) {
          const msg = "Image has no accessible source URL.";
          issue("asset-source-missing", msg);
          failed.set(item.tempId, {
            code: "asset-source-missing",
            reason: msg,
          });
          continue;
        }

        if (rawSrc.startsWith("data:")) {
          const decoded = decodeDataUrl(rawSrc, signal);
          if ("error" in decoded) {
            issue(decoded.code, decoded.error);
            failed.set(item.tempId, {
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
            failed.set(item.tempId, {
              code: "asset-cross-origin-inaccessible",
              reason: msg,
            });
            continue;
          }
          try {
            const fetched = await fetchResponseBytesBounded(rawSrc, {
              signal,
              maxBytes: ASSET_LIMITS.maxAssetBytes,
              timeoutMs: ASSET_LIMITS.fetchTimeoutMs,
              allowedMimes: ALLOWED_IMAGE_MIMES,
            });
            if (!fetched.ok) {
              if (fetched.reason === "too-large") {
                const msg = "Blob image exceeds maximum per-asset byte limit.";
                issue("asset-size-limit", msg);
                failed.set(item.tempId, {
                  code: "asset-size-limit",
                  reason: msg,
                });
                continue;
              }
              if (fetched.reason === "unsupported-mime") {
                const msg = "Blob image has unsupported MIME type.";
                issue("asset-unsupported-mime", msg);
                failed.set(item.tempId, {
                  code: "asset-unsupported-mime",
                  reason: msg,
                });
                continue;
              }
              if (fetched.reason === "timeout") {
                const msg = "Blob image request timed out.";
                issue("asset-fetch-timeout", msg);
                failed.set(item.tempId, {
                  code: "asset-fetch-timeout",
                  reason: msg,
                });
                continue;
              }
              const msg = "Blob image could not be read locally.";
              issue("asset-inaccessible", msg);
              failed.set(item.tempId, {
                code: "asset-inaccessible",
                reason: msg,
              });
              continue;
            }
            const { bytes } = fetched;
            mime = fetched.mime;
            if (mime === "image/svg+xml") {
              const svgText = new TextDecoder().decode(bytes);
              const doc = new DOMParser().parseFromString(
                svgText,
                "image/svg+xml",
              );
              const safeSvg =
                !doc.querySelector("parsererror") &&
                doc.documentElement?.localName.toLowerCase() === "svg"
                  ? sanitizeSvgTree(doc.documentElement, signal)
                  : null;
              if (!safeSvg || !safeSvg.ok) {
                const code = safeSvg
                  ? safeSvg.code
                  : "asset-svg-unsupported-feature";
                const msg = safeSvg
                  ? safeSvg.reason
                  : "Malformed SVG blob image omitted.";
                issue(code, msg);
                failed.set(item.tempId, {
                  code,
                  reason: msg,
                });
                continue;
              }
              if (safeSvg.animationStripped) {
                issue(
                  "asset-svg-animation-stripped",
                  "Inline SVG animation elements were removed to preserve a static representation.",
                );
              }
              blob = new Blob([safeSvg.xml], { type: "image/svg+xml" });
              assetKind = "svg";
            } else {
              if (!verifyRasterMagicBytes(bytes, mime)) {
                const msg =
                  "Blob image binary bytes do not match declared MIME type.";
                issue("asset-invalid-binary", msg);
                failed.set(item.tempId, {
                  code: "asset-invalid-binary",
                  reason: msg,
                });
                continue;
              }
              blob = new Blob([new Uint8Array(bytes)], { type: mime });
            }
            provenanceNote ??= "blob-url";
          } catch (err) {
            if (signal?.aborted) throw err;
            const msg = "Blob image could not be read locally.";
            issue("asset-inaccessible", msg);
            failed.set(item.tempId, {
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
            failed.set(item.tempId, {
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
            failed.set(item.tempId, {
              code: "asset-cross-origin-inaccessible",
              reason: msg,
            });
            continue;
          }
          try {
            const fetched = await fetchResponseBytesBounded(resolved.href, {
              signal,
              maxBytes: ASSET_LIMITS.maxAssetBytes,
              timeoutMs: ASSET_LIMITS.fetchTimeoutMs,
              allowedMimes: ALLOWED_IMAGE_MIMES,
            });
            if (!fetched.ok) {
              if (fetched.reason === "auth") {
                const msg =
                  "Same-origin image requires authentication unavailable under current privacy policy.";
                issue("asset-auth-unavailable", msg);
                failed.set(item.tempId, {
                  code: "asset-auth-unavailable",
                  reason: msg,
                });
                continue;
              }
              if (fetched.reason === "unsupported-mime") {
                const msg = "Image response has unsupported MIME type.";
                issue("asset-unsupported-mime", msg);
                failed.set(item.tempId, {
                  code: "asset-unsupported-mime",
                  reason: msg,
                });
                continue;
              }
              if (fetched.reason === "too-large") {
                const msg = "Image exceeds maximum per-asset byte limit.";
                issue("asset-size-limit", msg);
                failed.set(item.tempId, {
                  code: "asset-size-limit",
                  reason: msg,
                });
                continue;
              }
              if (fetched.reason === "timeout") {
                const msg = "Same-origin image request timed out.";
                issue("asset-fetch-timeout", msg);
                failed.set(item.tempId, {
                  code: "asset-fetch-timeout",
                  reason: msg,
                });
                continue;
              }
              const msg = "Same-origin image could not be retrieved safely.";
              issue("asset-inaccessible", msg);
              failed.set(item.tempId, {
                code: "asset-inaccessible",
                reason: msg,
              });
              continue;
            }
            const { bytes } = fetched;
            mime = fetched.mime;
            if (mime === "image/svg+xml") {
              const svgText = new TextDecoder().decode(bytes);
              const doc = new DOMParser().parseFromString(
                svgText,
                "image/svg+xml",
              );
              const safeSvg =
                !doc.querySelector("parsererror") &&
                doc.documentElement?.localName.toLowerCase() === "svg"
                  ? sanitizeSvgTree(doc.documentElement, signal)
                  : null;
              if (!safeSvg || !safeSvg.ok) {
                const code = safeSvg
                  ? safeSvg.code
                  : "asset-svg-unsupported-feature";
                const msg = safeSvg
                  ? safeSvg.reason
                  : "Malformed external SVG image omitted.";
                issue(code, msg);
                failed.set(item.tempId, {
                  code,
                  reason: msg,
                });
                continue;
              }
              if (safeSvg.animationStripped) {
                issue(
                  "asset-svg-animation-stripped",
                  "Inline SVG animation elements were removed to preserve a static representation.",
                );
              }
              blob = new Blob([safeSvg.xml], { type: "image/svg+xml" });
              assetKind = "svg";
            } else {
              if (!verifyRasterMagicBytes(bytes, mime)) {
                const msg =
                  "Image binary bytes do not match declared MIME type.";
                issue("asset-invalid-binary", msg);
                failed.set(item.tempId, {
                  code: "asset-invalid-binary",
                  reason: msg,
                });
                continue;
              }
              blob = new Blob([new Uint8Array(bytes)], { type: mime });
            }
          } catch (err) {
            if (signal?.aborted) throw err;
            const isTimeout =
              err instanceof Error &&
              (err.name === "AbortError" || err.name === "TimeoutError");
            const code = isTimeout
              ? "asset-fetch-timeout"
              : "asset-inaccessible";
            const msg = isTimeout
              ? "Same-origin image request timed out."
              : "Same-origin image could not be retrieved safely.";
            issue(code, msg);
            failed.set(item.tempId, {
              code,
              reason: msg,
            });
            continue;
          }
        }
      }

      if (!blob || blob.size === 0) {
        const msg = "Captured asset payload is empty.";
        issue("asset-inaccessible", msg);
        failed.set(item.tempId, {
          code: "asset-inaccessible",
          reason: msg,
        });
        continue;
      }
      if (blob.size > ASSET_LIMITS.maxAssetBytes) {
        const msg = "Captured asset exceeds maximum per-asset byte limit.";
        issue("asset-size-limit", msg);
        failed.set(item.tempId, { code: "asset-size-limit", reason: msg });
        continue;
      }

      const sha256 = await sha256HexFromBlob(blob);
      signal?.throwIfAborted();

      // Deduplicate identical binaries while preserving every image occurrence in blocks.
      const dedupeKey = `${sha256}:${mime}:${blob.size}`;
      const existing = this.bySha256.get(dedupeKey);
      if (existing) {
        idMap.set(item.tempId, existing.id);
        if (
          options.persistedAssetIds &&
          !options.persistedAssetIds.has(existing.id) &&
          !this.blobs.has(existing.id)
        )
          this.blobs.set(existing.id, blob);
        continue;
      }

      if (this.assets.length >= ASSET_LIMITS.maxAssets) {
        const msg = "Document asset count exceeded provisional limit.";
        issue("asset-count-limit", msg);
        failed.set(item.tempId, {
          code: "asset-count-limit",
          reason: msg,
        });
        continue;
      }

      if (this.totalBytes + blob.size > ASSET_LIMITS.maxTotalBytes) {
        const msg =
          "Total captured asset bytes exceeded provisional document limit.";
        issue("asset-total-limit", msg);
        failed.set(item.tempId, {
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
        // Selected images carry their own alt text in their blocks. A shared
        // binary may have been first encountered in an unselected message.
        ...(!options.omitOccurrenceMetadata && item.alt
          ? { alt: item.alt }
          : {}),
        ...(!options.omitOccurrenceMetadata && safeSourceUrl
          ? { safeSourceUrl }
          : {}),
        ...(provenanceNote ? { provenanceNote } : {}),
      };
      const parsed = assetReferenceSchema.safeParse(candidate);
      if (!parsed.success) {
        const msg = "Asset metadata failed strict UDM validation.";
        issue("asset-validation-failed", msg);
        failed.set(item.tempId, {
          code: "asset-validation-failed",
          reason: msg,
        });
        continue;
      }

      this.totalBytes += blob.size;
      this.bySha256.set(dedupeKey, parsed.data);
      this.assets.push(parsed.data);
      this.blobs.set(assetId, blob);
      idMap.set(item.tempId, assetId);
      if (persistAsset) {
        await persistAsset(parsed.data, blob);
      }
    }

    return {
      assets: [...this.assets],
      blobs: new Map(this.blobs),
      idMap,
      failedTempIds: failed,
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
        } else {
          const fail = failed.get(item.assetId);
          const altText = item.alt?.trim();
          const reasonText =
            fail?.reason ?? "Image asset could not be captured.";
          out.push({
            type: "text",
            value: altText
              ? `[Unavailable image: ${altText} (${reasonText})]`
              : `[Unavailable image (${reasonText})]`,
          });
        }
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
        const inertParts: string[] = [];
        if (block.alt?.trim()) inertParts.push(`Alt: ${block.alt.trim()}`);
        if (block.caption?.length) {
          const captionText = block.caption
            .map((c) => ("value" in c ? c.value : "label" in c ? c.label : ""))
            .join("")
            .trim();
          if (captionText) inertParts.push(`Caption: ${captionText}`);
        }
        return {
          id: block.id,
          provenance: { ...block.provenance, generated: true },
          ...(block.lang ? { lang: block.lang } : {}),
          ...(block.dir ? { dir: block.dir } : {}),
          type: "unsupported",
          reason: fail?.reason ?? "Image asset could not be captured.",
          ...(fail?.code ? { diagnostic: fail.code } : {}),
          ...(inertParts.length ? { inertText: inertParts.join("\n") } : {}),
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
