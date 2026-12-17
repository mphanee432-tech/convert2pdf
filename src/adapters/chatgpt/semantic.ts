import {
  createBoundedDiagnosticCollector,
  MAX_STATUS_DIAGNOSTICS,
  parseDocumentChunk,
  parseDocumentSnapshot,
  UDM_SCHEMA_VERSION,
  type BoundedDiagnosticCollector,
} from "../../document";
import type {
  Block,
  BlockBase,
  Diagnostic,
  Direction,
  DocumentSnapshot,
  Inline,
  Mark,
  TableCell,
} from "../../document";
import { observeChatGPT, type ExtractionBatch } from "./static";
import { mathRoot, readMath } from "./math";
import { AssetCollector, rewriteBlockAssetIds } from "./assets";
import {
  extractCodeMirrorSnapshot,
  type CodeMirrorSnapshotBudget,
} from "./codemirror";
import type { AssetReference } from "../../document";

export type PendingVirtualizedCode = {
  blockId: string;
  messageId?: string;
  cmContent: Element;
  partialValue: string;
  extractLineText: (
    lineEl: Element,
    budget: CodeMirrorSnapshotBudget,
  ) => {
    value: string;
    hadUnsupported: boolean;
  };
};

export type VisualOccurrenceDescriptor = {
  kind: "image" | "svg" | "canvas";
  alt?: string;
  sourceKey: string;
  structuralKey: string;
  tempId?: string;
  resolvedSha256?: string;
  element?: Element;
};

const SVG_GEOMETRY_ATTRS = [
  "viewBox",
  "d",
  "points",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "x",
  "y",
  "x1",
  "y1",
  "x2",
  "y2",
  "width",
  "height",
  "transform",
] as const;

function describeSvgStructure(root: Element): string {
  const parts: string[] = [];
  let nodes = 0;
  function walkSvg(el: Element, depth: number) {
    if (++nodes > 512 || depth > 24) {
      parts.push("!");
      return;
    }
    const tag = el.localName.toLowerCase();
    parts.push(tag);
    for (const attr of SVG_GEOMETRY_ATTRS) {
      const val = el.getAttribute(attr);
      if (val !== null) parts.push(`${attr}=${val.trim().slice(0, 256)}`);
    }
    if (tag === "text" || tag === "tspan") {
      const txt = el.textContent?.trim();
      if (txt) parts.push(`t=${txt.slice(0, 128)}`);
    }
    for (const child of el.children) walkSvg(child, depth + 1);
  }
  walkSvg(root, 0);
  return `svg:${parts.join("|")}`;
}

function describeImageSource(element: Element): string {
  const img =
    element instanceof HTMLImageElement
      ? element
      : element.querySelector("img");
  if (element.matches("picture")) {
    const sources = [...element.querySelectorAll("source")]
      .map(
        (s) =>
          `${s.getAttribute("media") ?? ""}:${s.getAttribute("srcset") ?? ""}`,
      )
      .filter(Boolean);
    const imgSrcset = img?.getAttribute("srcset")?.trim() ?? "";
    if (sources.length > 0 || imgSrcset) {
      return `picture:${sources.join(";")}|${imgSrcset}|${img?.getAttribute("src")?.trim() ?? ""}`;
    }
  }
  const srcset = img?.getAttribute("srcset")?.trim();
  if (srcset) {
    return `srcset:${srcset}|${img?.getAttribute("src")?.trim() ?? ""}`;
  }
  const raw = (img?.currentSrc || img?.getAttribute("src") || "").trim();
  if (raw.startsWith("data:")) {
    return `data:${raw.length}:${raw.slice(0, 64)}:${raw.slice(-32)}`;
  }
  return `src:${raw.slice(0, 2048)}`;
}

const marks: ReadonlyMap<string, Mark> = new Map([
  ["b", "bold"],
  ["strong", "bold"],
  ["i", "italic"],
  ["em", "italic"],
  ["u", "underline"],
  ["s", "strike"],
  ["strike", "strike"],
  ["del", "strike"],
  ["sup", "sup"],
  ["sub", "sub"],
]);

const headings: ReadonlyMap<string, 1 | 2 | 3 | 4 | 5 | 6> = new Map([
  ["h1", 1],
  ["h2", 2],
  ["h3", 3],
  ["h4", 4],
  ["h5", 5],
  ["h6", 6],
]);

export type OrderedListNumberingResolution =
  | { kind: "native"; start: number }
  | { kind: "explicit-fallback"; itemNumbers: number[] }
  | { kind: "unsupported" };

export function resolveOrderedListNumbering(input: {
  ordered: boolean;
  reversed: boolean;
  startAttr: string | null;
  domStart?: number;
  itemValueAttrs: readonly (string | null)[];
}): OrderedListNumberingResolution {
  if (!input.ordered) return { kind: "native", start: 1 };
  if (input.reversed) return { kind: "unsupported" };

  const trimmedStart = input.startAttr?.trim() ?? "";
  let baseStart = 1;
  if (trimmedStart !== "") {
    if (!/^[+-]?\d+$/u.test(trimmedStart)) return { kind: "unsupported" };
    baseStart = Number.parseInt(trimmedStart, 10);
  } else if (
    typeof input.domStart === "number" &&
    Number.isInteger(input.domStart)
  ) {
    baseStart = input.domStart;
  }

  if (
    !Number.isInteger(baseStart) ||
    baseStart < -999_999_999 ||
    baseStart > 999_999_999
  ) {
    return { kind: "unsupported" };
  }

  const resolvedNumbers: number[] = [];
  let nextExpected = baseStart;
  for (const rawVal of input.itemValueAttrs) {
    const trimmed = rawVal?.trim() ?? "";
    if (trimmed !== "") {
      if (!/^[+-]?\d+$/u.test(trimmed)) return { kind: "unsupported" };
      const parsed = Number.parseInt(trimmed, 10);
      if (
        !Number.isInteger(parsed) ||
        parsed < -999_999_999 ||
        parsed > 999_999_999
      ) {
        return { kind: "unsupported" };
      }
      resolvedNumbers.push(parsed);
      nextExpected = parsed + 1;
    } else {
      resolvedNumbers.push(nextExpected);
      nextExpected++;
    }
  }

  if (resolvedNumbers.length === 0) return { kind: "unsupported" };
  const first = resolvedNumbers[0]!;
  const isContiguous = resolvedNumbers.every((n, idx) => n === first + idx);
  if (isContiguous && first >= 1 && first <= 999_999_999) {
    return { kind: "native", start: first };
  }
  return { kind: "explicit-fallback", itemNumbers: resolvedNumbers };
}

export function captureChatGPTDocument(
  source: Document = document,
  signal?: AbortSignal,
  traversal?: {
    onRegion?: (main: Element, turns: readonly Element[]) => void;
    beforeMessage?: (
      message: Element,
      walk: (parent: Node, visit: (node: Node) => boolean) => void,
      sourceId?: string,
    ) => void;
    assets?: AssetCollector;
    batch?: ExtractionBatch;
    acknowledgedIds?: ReadonlySet<string>;
    deferVirtualizedCodeRecovery?: boolean;
  },
) {
  const blocks: Block[] = [];
  const visualsByMessageId = new Map<string, VisualOccurrenceDescriptor[]>();
  const diagnosticCollectorsByMessageId = new Map<
    string,
    BoundedDiagnosticCollector
  >();
  const scopedDiagKeys = new Set<string>();
  const emptyMessageIds = new Set<string>();
  const pendingVirtualizedCode: PendingVirtualizedCode[] = [];
  const documentId = crypto.randomUUID();
  const capturedAt = new Date().toISOString();
  let order = 0;
  const observed = observeChatGPT(
    source,
    signal,
    (message, metadata, context) => {
      const { walk, count, isControl, isTurnAction } = context;
      // Per-message math inspection budget (ADR 086): scaled 4x to support dense
      // equation-heavy messages while remaining strictly bounded within ADR 083.
      const mathBudget = { nodes: 65_536, units: 1_048_576 };
      const msgCollector = metadata.sourceId
        ? createBoundedDiagnosticCollector(MAX_STATUS_DIAGNOSTICS)
        : undefined;
      const issue = (code: string, msg: string) => {
        const key = `${code}:${msg}`;
        if (metadata.sourceId && msgCollector) {
          scopedDiagKeys.add(key);
          msgCollector.add({ code, message: msg, severity: "warning" });
        }
        context.issue(code, msg);
      };
      if (metadata.sourceId && msgCollector) {
        diagnosticCollectorsByMessageId.set(metadata.sourceId, msgCollector);
      }
      traversal?.beforeMessage?.(message, walk, metadata.sourceId);
      const isAcknowledged = Boolean(
        metadata.sourceId && traversal?.acknowledgedIds?.has(metadata.sourceId),
      );
      const messageVisuals: VisualOccurrenceDescriptor[] = [];
      if (metadata.sourceId)
        visualsByMessageId.set(metadata.sourceId, messageVisuals);

      function attributes(element: Element) {
        const lang = count(
          element.closest("[lang]")?.getAttribute("lang") ?? null,
        );
        const rawDir = count(
          element.closest("[dir]")?.getAttribute("dir") ?? null,
        )?.toLowerCase();
        const dir = rawDir ?? (element.closest("bdi") ? "auto" : undefined);
        const validLang =
          lang && /^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/iu.test(lang);
        const validDir = dir === "ltr" || dir === "rtl" || dir === "auto";
        if ((lang && !validLang) || (rawDir && !validDir))
          issue(
            "unsupported-metadata",
            "A language or direction attribute could not be represented.",
          );
        return {
          ...(validLang ? { lang } : {}),
          ...(validDir ? { dir } : {}),
        } satisfies { lang?: string; dir?: Direction };
      }

      function base(element: Element, generated = false): BlockBase {
        const sourceOrder = order++;
        return {
          id: `b-${documentId}-${sourceOrder}`,
          provenance: {
            sourceOrder,
            ...(generated ? { generated: true } : {}),
          },
          ...attributes(element),
        };
      }

      function unsupported(
        element: Element,
        reason: string,
        inertText?: string,
      ): Block {
        issue("unsupported-content", reason);
        return {
          ...base(element, true),
          type: "unsupported",
          reason,
          ...(inertText ? { inertText: inertText.slice(0, 100_000) } : {}),
        };
      }

      const citationSelector = [
        'a[data-testid*="citation"]',
        "a[data-citation]",
        "[data-citation]",
        "[data-citation-id]",
        'button[data-testid*="citation"]',
        '[role="button"][data-testid*="citation"]',
        '[data-testid*="footnote"]',
      ].join(", ");

      const entitySelector = [
        "[data-entity]",
        "[data-entity-id]",
        "[data-entity-name]",
        '[data-testid*="entity"]',
      ].join(", ");

      function isSensitiveInputElement(element: Element): boolean {
        if (element.matches("textarea")) return true;
        if (element instanceof HTMLInputElement) {
          const t = element.type.toLowerCase();
          return (
            t !== "checkbox" && t !== "radio" && t !== "number" && t !== "range"
          );
        }
        return false;
      }

      function isEntityLabelElement(element: Element): boolean {
        if (!element.matches(entitySelector)) return false;
        if (isTurnAction(element) || element.matches(citationSelector))
          return false;
        if (element.closest('[role="toolbar"]')) return false;
        if (element.matches("input, select, textarea, form")) return false;
        if (element.querySelector("input, select, textarea, form"))
          return false;
        return true;
      }

      function joinElementTextParts(element: Element): string {
        const parts: string[] = [];
        walk(element, (node) => {
          if (node.nodeType === Node.TEXT_NODE) {
            const raw = count(node.nodeValue);
            if (!raw) return false;
            const trimmed = raw.trim();
            if (!trimmed) return false;
            if (parts.length > 0) {
              const prev = parts[parts.length - 1]!;
              if (!/\s$/u.test(prev) && !/^\s/u.test(raw)) {
                parts.push(" ");
              }
            }
            parts.push(trimmed);
            return false;
          }
          if (!(node instanceof Element)) return false;
          if (
            isTurnAction(node) ||
            isSensitiveInputElement(node) ||
            node.matches("select, textarea, input")
          ) {
            return false;
          }
          return true;
        });
        return parts.join("").trim();
      }

      function readSafeAccessibleLabel(element: Element): string | undefined {
        const directLabel = count(element.getAttribute("aria-label"))?.trim();
        if (directLabel && directLabel.length <= 128) return directLabel;
        const labelledBy = count(
          element.getAttribute("aria-labelledby"),
        )?.trim();
        if (!labelledBy) return undefined;
        const ids = labelledBy.split(/\s+/u).filter(Boolean).slice(0, 4);
        const texts: string[] = [];
        for (const id of ids) {
          const ref = source.getElementById(id);
          if (
            !ref ||
            !message.contains(ref) ||
            isSensitiveInputElement(ref) ||
            ref.querySelector("input, textarea")
          ) {
            continue;
          }
          const txt = joinElementTextParts(ref);
          if (txt) texts.push(txt);
        }
        const combined = texts.join(" ").trim();
        return combined && combined.length <= 128 ? combined : undefined;
      }

      function isSupportedWidgetControl(element: Element): boolean {
        if (element.matches("form, fieldset")) return true;
        if (element.matches("output, progress, meter, select")) return true;
        if (element instanceof HTMLInputElement) {
          const t = element.type.toLowerCase();
          return (
            t === "checkbox" || t === "radio" || t === "number" || t === "range"
          );
        }
        const role = element.getAttribute("role")?.toLowerCase();
        if (
          (role === "checkbox" || role === "radio" || role === "switch") &&
          element.hasAttribute("aria-checked")
        ) {
          return true;
        }
        if (
          (role === "slider" ||
            role === "progressbar" ||
            role === "meter" ||
            role === "spinbutton") &&
          (element.hasAttribute("aria-valuenow") ||
            element.hasAttribute("aria-valuetext"))
        ) {
          return true;
        }
        return false;
      }

      function readAccessibleWidgetState(element: Element): string | null {
        const hostLabel = element.closest("label");
        const insideLabelWithText = Boolean(
          hostLabel && joinElementTextParts(hostLabel).length > 0,
        );
        const accessibleLabel = !insideLabelWithText
          ? readSafeAccessibleLabel(element)
          : undefined;
        const suffix = accessibleLabel ? ` ${accessibleLabel}` : "";
        const prefix = accessibleLabel ? `${accessibleLabel}: ` : "";

        if (element instanceof HTMLInputElement) {
          const t = element.type.toLowerCase();
          if (t === "checkbox") {
            const marker = element.indeterminate
              ? "[-]"
              : element.checked
                ? "[x]"
                : "[ ]";
            return `${marker}${suffix}`;
          }
          if (t === "radio") {
            return `${element.checked ? "(x)" : "( )"}${suffix}`;
          }
          if (t === "number") {
            const raw = count(element.value)?.trim() ?? "";
            if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/iu.test(raw)) {
              return `${prefix}${raw}`;
            }
            return null;
          }
          if (t === "range") {
            const valueText = count(
              element.getAttribute("aria-valuetext"),
            )?.trim();
            if (valueText && valueText.length <= 128) {
              return `${prefix}${valueText}`;
            }
            const raw = count(element.value)?.trim() ?? "";
            if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/u.test(raw)) return null;
            const min = count(element.min)?.trim() ?? "";
            const max = count(element.max)?.trim() ?? "";
            if (
              /^[+-]?(?:\d+\.?\d*|\.\d+)$/u.test(min) &&
              /^[+-]?(?:\d+\.?\d*|\.\d+)$/u.test(max)
            ) {
              return `${prefix}${raw} (${min}–${max})`;
            }
            return `${prefix}${raw}`;
          }
          return null;
        }

        if (element instanceof HTMLSelectElement) {
          const labels = [...element.selectedOptions]
            .map(
              (opt) =>
                count(opt.textContent)?.trim() ||
                count(opt.getAttribute("label"))?.trim() ||
                "",
            )
            .filter((txt) => txt.length > 0 && txt.length <= 256);
          return labels.length > 0 ? `${prefix}${labels.join(", ")}` : null;
        }

        if (
          element instanceof HTMLProgressElement ||
          element instanceof HTMLMeterElement
        ) {
          const valueText = count(
            element.getAttribute("aria-valuetext"),
          )?.trim();
          if (valueText && valueText.length <= 128) {
            return `${prefix}${valueText}`;
          }
          const hasVal = element.hasAttribute("value");
          const val = element.value;
          const max = element.max;
          if (hasVal && Number.isFinite(val)) {
            if (Number.isFinite(max) && max > 0) {
              return `${prefix}${val}/${max}`;
            }
            return `${prefix}${val}`;
          }
          const fallback = joinElementTextParts(element);
          return fallback && fallback.length <= 128
            ? `${prefix}${fallback}`
            : null;
        }

        const role = element.getAttribute("role")?.toLowerCase();
        if (role === "checkbox" || role === "radio" || role === "switch") {
          const ariaChecked = element
            .getAttribute("aria-checked")
            ?.toLowerCase();
          const marker =
            role === "radio"
              ? ariaChecked === "true"
                ? "(x)"
                : "( )"
              : ariaChecked === "mixed"
                ? "[-]"
                : ariaChecked === "true"
                  ? "[x]"
                  : "[ ]";
          const ownText = joinElementTextParts(element);
          const labelPart =
            ownText && ownText.length <= 128 ? ` ${ownText}` : suffix;
          return `${marker}${labelPart}`;
        }
        if (
          role === "slider" ||
          role === "progressbar" ||
          role === "meter" ||
          role === "spinbutton"
        ) {
          const valueText = count(
            element.getAttribute("aria-valuetext"),
          )?.trim();
          if (valueText && valueText.length <= 128) {
            return `${prefix}${valueText}`;
          }
          const raw =
            count(element.getAttribute("aria-valuenow"))?.trim() ?? "";
          if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/u.test(raw)) return null;
          const min =
            count(element.getAttribute("aria-valuemin"))?.trim() ?? "";
          const max =
            count(element.getAttribute("aria-valuemax"))?.trim() ?? "";
          if (
            (role === "progressbar" || role === "meter") &&
            /^[+-]?(?:\d+\.?\d*|\.\d+)$/u.test(max) &&
            Number(max) > 0
          ) {
            return `${prefix}${raw}/${max}`;
          }
          if (
            role === "slider" &&
            /^[+-]?(?:\d+\.?\d*|\.\d+)$/u.test(min) &&
            /^[+-]?(?:\d+\.?\d*|\.\d+)$/u.test(max)
          ) {
            return `${prefix}${raw} (${min}–${max})`;
          }
          return `${prefix}${raw}`;
        }

        return null;
      }

      function isMeaningfulWrappedVisual(el: Element): boolean {
        if (el.matches("canvas")) return true;
        if (el.matches("picture")) {
          const innerImg = el.querySelector("img");
          return innerImg ? isMeaningfulWrappedVisual(innerImg) : false;
        }
        if (el instanceof HTMLImageElement) {
          const role = el.getAttribute("role")?.toLowerCase();
          if (
            role === "presentation" ||
            role === "none" ||
            el.getAttribute("aria-hidden") === "true"
          ) {
            return false;
          }
          const hasAlt = Boolean(el.getAttribute("alt")?.trim());
          const rect = el.getBoundingClientRect();
          const attrW = Number(el.getAttribute("width")) || 0;
          const attrH = Number(el.getAttribute("height")) || 0;
          const effW = rect.width || attrW || el.naturalWidth || 0;
          const effH = rect.height || attrH || el.naturalHeight || 0;
          // Exclude tiny decorative UI icons (<= 24x24 rendered/declared) with no alt text.
          if (!hasAlt && effW > 0 && effH > 0 && effW <= 24 && effH <= 24) {
            return false;
          }
          return true;
        }
        return false;
      }

      function isVisualWrapperControl(element: Element): boolean {
        if (!traversal?.assets) return false;
        if (!element.matches("button, [role=button]")) return false;
        if (isTurnAction(element) || element.matches(citationSelector))
          return false;
        if (element.querySelector("input, select, textarea, form"))
          return false;
        const visuals = [...element.querySelectorAll("img, picture, canvas")];
        if (visuals.length === 0) return false;
        return visuals.some(isMeaningfulWrappedVisual);
      }

      function direct(parent: Element, visit: (node: Node) => void) {
        walk(parent, (node) => {
          if (node.nodeType === Node.COMMENT_NODE) return false;
          if (
            node instanceof Element &&
            (node.matches(citationSelector) || isEntityLabelElement(node))
          ) {
            visit(node);
            return false;
          }
          if (
            node instanceof Element &&
            !isTurnAction(node) &&
            (isSupportedWidgetControl(node) || isVisualWrapperControl(node))
          ) {
            visit(node);
            return false;
          }
          if (node instanceof Element && isControl(node)) {
            if (!isTurnAction(node))
              issue(
                "unsupported-content",
                "An embedded message control was omitted.",
              );
          } else visit(node);
          return false;
        });
      }

      function isVisualElement(element: Element): boolean {
        return (
          element.matches("img, picture, canvas") ||
          (element.namespaceURI === "http://www.w3.org/2000/svg" &&
            element.localName.toLowerCase() === "svg")
        );
      }

      function registerVisualElement(element: Element): {
        assetId: string;
        alt?: string;
      } | null {
        const collector = traversal?.assets;
        if (!collector) return null;
        if (
          element.namespaceURI === "http://www.w3.org/2000/svg" &&
          element.localName.toLowerCase() === "svg"
        ) {
          const alt =
            count(element.getAttribute("aria-label"))?.trim() || undefined;
          const desc: VisualOccurrenceDescriptor = {
            kind: "svg",
            ...(alt ? { alt } : {}),
            sourceKey: "inline-svg",
            structuralKey: describeSvgStructure(element),
            element,
          };
          if (isAcknowledged) {
            const idx = messageVisuals.length;
            messageVisuals.push(desc);
            return { assetId: `ack-visual:${idx}`, ...(alt ? { alt } : {}) };
          }
          const tempId = collector.registerVisual(
            element,
            "svg",
            alt,
            "inline-svg",
          );
          desc.tempId = tempId;
          messageVisuals.push(desc);
          return { assetId: tempId, ...(alt ? { alt } : {}) };
        }
        if (element.matches("canvas")) {
          const alt =
            count(element.getAttribute("aria-label"))?.trim() || undefined;
          const dims =
            element instanceof HTMLCanvasElement
              ? `${element.width}x${element.height}`
              : "0x0";
          const desc: VisualOccurrenceDescriptor = {
            kind: "canvas",
            ...(alt ? { alt } : {}),
            sourceKey: "canvas-snapshot",
            structuralKey: `canvas:${dims}`,
            element,
          };
          if (isAcknowledged) {
            const idx = messageVisuals.length;
            messageVisuals.push(desc);
            return { assetId: `ack-visual:${idx}`, ...(alt ? { alt } : {}) };
          }
          const tempId = collector.registerVisual(
            element,
            "canvas",
            alt,
            "canvas-snapshot",
          );
          desc.tempId = tempId;
          messageVisuals.push(desc);
          return { assetId: tempId, ...(alt ? { alt } : {}) };
        }
        const img =
          element instanceof HTMLImageElement
            ? element
            : element.querySelector("img");
        const alt =
          count(img?.getAttribute("alt") ?? null)?.trim() || undefined;
        const provenanceNote = element.matches("picture")
          ? "responsive-picture"
          : img?.hasAttribute("srcset")
            ? "responsive-srcset"
            : undefined;
        const desc: VisualOccurrenceDescriptor = {
          kind: "image",
          ...(alt ? { alt } : {}),
          sourceKey: describeImageSource(element),
          structuralKey: `img:${provenanceNote ?? "plain"}`,
          element,
        };
        if (isAcknowledged) {
          const idx = messageVisuals.length;
          messageVisuals.push(desc);
          return { assetId: `ack-visual:${idx}`, ...(alt ? { alt } : {}) };
        }
        const tempId = collector.registerVisual(
          element,
          "image",
          alt,
          provenanceNote,
        );
        desc.tempId = tempId;
        messageVisuals.push(desc);
        return { assetId: tempId, ...(alt ? { alt } : {}) };
      }

      function opaque(element: Element) {
        return (
          element.namespaceURI !== "http://www.w3.org/1999/xhtml" ||
          element.matches(
            ".katex, mjx-container, [data-math], img, iframe, object, embed, canvas, audio, video, picture",
          )
        );
      }

      function extractCodeLanguage(
        ...elements: readonly (Element | null | undefined)[]
      ): string | undefined {
        const languages = new Set<string>();
        for (const el of elements) {
          if (!el) continue;
          const value = count(el.getAttribute("data-language"));
          if (value) languages.add(value);
          const classes = count(el.getAttribute("class"));
          for (const match of classes?.matchAll(
            /(?:^|\s)language-([^\s]+)/gu,
          ) ?? [])
            if (match[1]) languages.add(match[1]);
        }
        const [declared] = languages;
        const supported =
          languages.size === 1 &&
          Boolean(declared) &&
          /^[a-z0-9+#._-]{1,32}$/iu.test(declared!);
        if (languages.size && !supported)
          issue(
            "unsupported-metadata",
            "Code language metadata was ambiguous or invalid.",
          );
        return supported ? declared : undefined;
      }

      function codeText(
        element: Element,
        recoveryBudget?: CodeMirrorSnapshotBudget,
      ): { value: string; hadUnsupported: boolean } {
        const parts: string[] = [];
        let length = 0;
        let hadUnsupported = false;
        function append(value: string) {
          if (recoveryBudget) {
            length += value.length;
            recoveryBudget.checkCharacters(length);
          }
          parts.push(value);
        }
        walk(
          element,
          (node) => {
            if (node.nodeType === Node.TEXT_NODE)
              append(
                (recoveryBudget ? node.nodeValue : count(node.nodeValue)) ?? "",
              );
            if (!(node instanceof Element)) return false;
            if (isTurnAction(node)) return false;
            if (node.matches("br")) append("\n");
            if (!opaque(node) && node.matches("br, code, span, time"))
              return true;
            hadUnsupported = true;
            issue(
              "unsupported-content",
              "Structured content inside code was omitted.",
            );
            return false;
          },
          recoveryBudget,
        );
        return { value: parts.join(""), hadUnsupported };
      }

      function findWrappedCodeElement(pre: Element): Element | null {
        const codes = [...pre.querySelectorAll("code")].filter(
          (c) => !c.parentElement?.closest("code"),
        );
        if (codes.length !== 1) return null;
        const codeEl = codes[0]!;
        if (codeEl.parentElement === pre) return null;
        // Verify every ancestor between pre and codeEl is a benign container (div/span)
        let cur: Element | null = codeEl.parentElement;
        while (cur && cur !== pre) {
          if (opaque(cur) || !cur.matches("div, span")) return null;
          cur = cur.parentElement;
        }
        if (cur !== pre) return null;
        // Verify siblings outside the codeEl chain are only whitespace, copy controls, or a short language/header bar
        let valid = true;
        const ancestors = new Set<Element>();
        for (
          let a: Element | null = codeEl;
          a && a !== pre;
          a = a.parentElement
        ) {
          ancestors.add(a);
        }
        function checkSiblings(container: Element) {
          for (const child of container.childNodes) {
            if (child === codeEl) continue;
            if (child instanceof Element && ancestors.has(child)) {
              checkSiblings(child);
              continue;
            }
            if (child.nodeType === Node.TEXT_NODE) {
              if (/[^\t\r\n\f ]/u.test(child.nodeValue ?? "")) {
                valid = false;
                return;
              }
              continue;
            }
            if (!(child instanceof Element)) continue;
            if (isTurnAction(child)) continue;
            if (opaque(child)) {
              valid = false;
              return;
            }
            // Allow benign code header bars (short language label + copy button/toolbar)
            const hasCopyControl = Boolean(
              child.matches("button, [role=button], [role=toolbar]") ||
              child.querySelector("button, [role=button], [role=toolbar]"),
            );
            const strippedText = (child.textContent ?? "")
              .replace(/copy(?:\s+code)?/giu, "")
              .trim();
            if (hasCopyControl && strippedText.length <= 32) continue;
            if (
              strippedText.length <= 32 &&
              /^[a-z0-9+#._ -]*$/iu.test(strippedText)
            ) {
              continue;
            }
            valid = false;
            return;
          }
        }
        checkSiblings(pre);
        return valid ? codeEl : null;
      }

      function findCodeMirrorContent(element: Element): Element | null {
        if (element.matches(".cm-content")) {
          return element.querySelector(":scope > .cm-line") ? element : null;
        }
        if (element.matches(".cm-editor")) {
          const contents = [...element.querySelectorAll(".cm-content")];
          if (
            contents.length === 1 &&
            contents[0]!.querySelector(":scope > .cm-line")
          ) {
            return contents[0]!;
          }
        }
        if (element.matches("pre")) {
          const editors = [...element.querySelectorAll(".cm-editor")];
          if (editors.length === 1) {
            const contents = [...editors[0]!.querySelectorAll(".cm-content")];
            if (
              contents.length === 1 &&
              contents[0]!.querySelector(":scope > .cm-line")
            ) {
              return contents[0]!;
            }
          }
        }
        return null;
      }

      function extractCodeMirrorText(cmContent: Element): {
        value: string;
        hadUnsupported: boolean;
        hasAnyGap: boolean;
      } {
        const snap = extractCodeMirrorSnapshot(cmContent, codeText);
        return {
          value: snap.lines.join("\n"),
          hadUnsupported: snap.hadUnsupported,
          hasAnyGap: snap.hasAnyGap,
        };
      }

      function isStandaloneBlockCode(
        codeEl: Element,
        parent: Element,
      ): boolean {
        if (!codeEl.matches("code")) return false;
        if (!parent.matches("div, section, article")) return false;
        // Must be the sole meaningful child of its block container
        for (const sibling of parent.childNodes) {
          if (sibling === codeEl) continue;
          if (sibling.nodeType === Node.COMMENT_NODE) continue;
          if (sibling.nodeType === Node.TEXT_NODE) {
            if (/[^\t\r\n\f ]/u.test(sibling.nodeValue ?? "")) return false;
            continue;
          }
          if (sibling instanceof Element && isTurnAction(sibling)) continue;
          return false;
        }
        const hasLang = Boolean(
          codeEl.getAttribute("data-language") ||
          /(?:^|\s)language-[^\s]+/u.test(codeEl.getAttribute("class") ?? ""),
        );
        const hasNewline =
          (codeEl.textContent ?? "").includes("\n") ||
          Boolean(codeEl.querySelector("br"));
        return hasLang || hasNewline;
      }

      function isWidgetBoundaryNode(node: Node): boolean {
        return (
          node instanceof Element &&
          (node.matches("label, output") || isSupportedWidgetControl(node))
        );
      }

      function inlineEndsWithNonSpace(items: readonly Inline[]): boolean {
        const last = items[items.length - 1];
        if (!last) return false;
        if (last.type === "break") return false;
        if (last.type === "text") {
          return last.value.length > 0 && !/\s$/u.test(last.value);
        }
        return true;
      }

      function inlineStartsWithNonSpace(items: readonly Inline[]): boolean {
        const first = items[0];
        if (!first) return false;
        if (first.type === "break") return false;
        if (first.type === "text") {
          return first.value.length > 0 && !/^\s/u.test(first.value);
        }
        return true;
      }

      function appendInlineItems(
        target: Inline[],
        next: readonly Inline[],
        separateBoundary: boolean,
      ) {
        if (!next.length) return;
        if (
          separateBoundary &&
          inlineEndsWithNonSpace(target) &&
          inlineStartsWithNonSpace(next)
        ) {
          target.push({ type: "text", value: " " });
        }
        target.push(...next);
      }

      function resolveSafeHttpUrl(
        rawHref: string | undefined,
      ): { href: string } | { unsafe: true } | null {
        const trimmed = rawHref?.trim();
        if (!trimmed) return null;
        const url = URL.parse(trimmed, source.baseURI);
        if (
          url &&
          (url.protocol === "http:" || url.protocol === "https:") &&
          !url.username &&
          !url.password &&
          url.href.length <= 2048
        ) {
          return { href: url.href };
        }
        return { unsafe: true };
      }

      function inline(
        node: Node,
        parent: Element,
        inherited: Mark[],
      ): Inline[] {
        if (node.nodeType === Node.TEXT_NODE) {
          const value = count(node.nodeValue);
          if (!value) return [];
          return [
            {
              type: "text",
              value,
              ...(inherited.length ? { marks: inherited } : {}),
              ...attributes(parent),
            },
          ];
        }
        if (!(node instanceof Element)) return [];
        if (node.matches(mathRoot)) {
          const math = readMath(node, mathBudget, issue, signal);
          count(math.originalLatex ?? null);
          count(math.originalMathml ?? null);
          count(math.derivedMathml ?? null);
          return [
            {
              type: "inline-math",
              math,
              ...(inherited.length ? { marks: inherited } : {}),
            },
          ];
        }
        if (traversal?.assets && isVisualElement(node)) {
          const visual = registerVisualElement(node);
          if (visual) {
            return [
              {
                type: "inline-image",
                assetId: visual.assetId,
                ...(visual.alt ? { alt: visual.alt } : {}),
              },
            ];
          }
        }
        if (opaque(node)) {
          issue(
            "unsupported-content",
            "An embedded item inside text was omitted.",
          );
          return [];
        }
        if (node.matches(citationSelector)) {
          const label =
            joinElementTextParts(node) ||
            count(node.getAttribute("aria-label"))?.trim() ||
            count(node.getAttribute("title"))?.trim();
          if (label && label.length <= 256) {
            const rawHref = count(
              node.getAttribute("href") ??
                node.getAttribute("data-href") ??
                node.getAttribute("data-url") ??
                node.querySelector("a[href]")?.getAttribute("href") ??
                null,
            );
            const resolved = resolveSafeHttpUrl(rawHref);
            if (resolved && "href" in resolved) {
              return [{ type: "citation", label, href: resolved.href }];
            }
            if (resolved && "unsafe" in resolved) {
              issue(
                "unsafe-link",
                "An unsafe or invalid citation destination was omitted. Its label was kept.",
              );
            }
            return [{ type: "citation", label }];
          }
        }
        if (isEntityLabelElement(node)) {
          const label =
            joinElementTextParts(node) ||
            count(node.getAttribute("data-entity-name"))?.trim() ||
            count(node.getAttribute("aria-label"))?.trim() ||
            count(node.getAttribute("title"))?.trim();
          if (label && label.length <= 256) {
            const rawHref = count(
              node.getAttribute("href") ??
                node.getAttribute("data-href") ??
                node.getAttribute("data-url") ??
                node.querySelector("a[href]")?.getAttribute("href") ??
                null,
            );
            const textNode: Inline = {
              type: "text",
              value: label,
              ...(inherited.length ? { marks: inherited } : {}),
              ...attributes(node),
            };
            const resolved = resolveSafeHttpUrl(rawHref);
            if (resolved && "href" in resolved) {
              return [
                {
                  type: "link",
                  href: resolved.href,
                  children: [textNode],
                },
              ];
            }
            if (resolved && "unsafe" in resolved) {
              issue(
                "unsafe-link",
                "An unsafe or invalid link destination was omitted. Its label was kept.",
              );
            }
            return [textNode];
          }
        }
        if (node.matches("br")) return [{ type: "break" }];
        if (node.matches("code")) {
          const { value } = codeText(node);
          if (node.hasAttribute("lang") || node.hasAttribute("dir"))
            issue(
              "unsupported-metadata",
              "Inline code language or direction could not be represented.",
            );
          return value
            ? [
                {
                  type: "inline-code",
                  value,
                  ...(inherited.length ? { marks: inherited } : {}),
                },
              ]
            : [];
        }
        if (
          isSupportedWidgetControl(node) &&
          !node.matches("form, fieldset, output")
        ) {
          const stateText = readAccessibleWidgetState(node);
          if (stateText) {
            return [
              {
                type: "text",
                value: stateText,
                ...(inherited.length ? { marks: inherited } : {}),
                ...attributes(parent),
              },
            ];
          }
          issue(
            "unsupported-content",
            "An embedded message control was omitted.",
          );
          return [];
        }

        const mark = marks.get(node.localName);
        const active =
          mark && !inherited.includes(mark) ? [...inherited, mark] : inherited;
        const children: Inline[] = [];
        const inLabel = node.matches("label");
        let prevChildWasWidget = false;
        direct(node, (child) => {
          const next = inline(child, node, active);
          const childIsWidget = isWidgetBoundaryNode(child);
          const separate = inLabel || prevChildWasWidget || childIsWidget;
          appendInlineItems(children, next, separate);
          if (next.length > 0) {
            prevChildWasWidget = childIsWidget;
          }
        });
        if (node.matches("a")) {
          if (children.some(isDisplayMath))
            issue(
              "math-display-context",
              "Display math inside a link was retained in its inline context.",
            );
          const href = count(node.getAttribute("href"));
          const url = href?.trim() && URL.parse(href, source.baseURI);
          if (
            url &&
            (url.protocol === "http:" || url.protocol === "https:") &&
            !url.username &&
            !url.password &&
            url.href.length <= 2048
          )
            return [{ type: "link", href: url.href, children }];
          issue(
            "unsafe-link",
            "An unsafe or invalid link destination was omitted. Its label was kept.",
          );
        } else if (
          !mark &&
          !node.matches("span, time, label, output, legend") &&
          !isVisualWrapperControl(node)
        ) {
          const tag = node.localName.toLowerCase();
          const losslessWrapper =
            tag === "kbd" ||
            tag === "mark" ||
            tag === "small" ||
            tag === "samp" ||
            tag === "var" ||
            tag === "dfn" ||
            tag === "cite" ||
            tag === "bdi" ||
            (tag === "abbr" && !node.getAttribute("title")?.trim());
          if (losslessWrapper) {
            issue(
              "inline-wrapper-reduced",
              "An unsupported structure inside text was reduced to its supported text.",
            );
          } else {
            issue(
              "unsupported-content",
              "An unsupported inline or structural element could not be faithfully represented.",
            );
          }
        }
        return children;
      }

      function inlines(element: Element) {
        const children: Inline[] = [];
        const inLabel = element.matches("label");
        let prevChildWasWidget = false;
        direct(element, (child) => {
          const next = inline(child, element, []);
          const childIsWidget = isWidgetBoundaryNode(child);
          appendInlineItems(
            children,
            next,
            inLabel || prevChildWasWidget || childIsWidget,
          );
          if (next.length > 0) {
            prevChildWasWidget = childIsWidget;
          }
        });
        if (!element.matches("p") && children.some(isDisplayMath))
          issue(
            "math-display-context",
            "Display math was retained in an inline-only structure.",
          );
        return children;
      }

      function isDisplayMath(
        item: Inline,
      ): item is Extract<Inline, { type: "inline-math" }> {
        return item.type === "inline-math" && item.math.displayMode;
      }

      function appendParagraph(
        blocks: Block[],
        element: Element,
        content: Inline[],
        generated: boolean,
      ) {
        if (!content.some(isDisplayMath)) {
          blocks.push({
            ...base(element, generated),
            type: "paragraph",
            children: content,
          });
          return;
        }
        let segment: Inline[] = [];
        function flushSegment() {
          if (
            segment.some(
              (item) =>
                item.type !== "text" || /[^\t\r\n\f ]/u.test(item.value),
            )
          )
            blocks.push({
              ...base(element, true),
              type: "paragraph",
              children: segment,
            });
          segment = [];
        }
        for (const item of content) {
          if (isDisplayMath(item) && !item.marks?.length) {
            flushSegment();
            blocks.push({
              ...base(element),
              type: "equation",
              math: item.math,
            });
          } else {
            if (isDisplayMath(item))
              issue(
                "math-display-context",
                "Display math with text marks was retained in its inline context.",
              );
            segment.push(item);
          }
        }
        flushSegment();
      }

      function body(parent: Element) {
        const children: Block[] = [];
        let pending: Inline[] = [];
        let prevPendingWasWidget = false;
        function flush() {
          if (
            pending.some(
              (item) =>
                item.type !== "text" || /[^\t\r\n\f ]/u.test(item.value),
            )
          )
            appendParagraph(children, parent, pending, true);
          pending = [];
          prevPendingWasWidget = false;
        }
        direct(parent, (node) => {
          if (node instanceof Element && node.matches(mathRoot)) {
            appendInlineItems(
              pending,
              inline(node, parent, []),
              prevPendingWasWidget,
            );
            prevPendingWasWidget = false;
          } else if (
            node instanceof Element &&
            !opaque(node) &&
            (node.matches(citationSelector) ||
              isEntityLabelElement(node) ||
              (isSupportedWidgetControl(node) &&
                !node.matches("form, fieldset, output")))
          ) {
            const next = inline(node, parent, []);
            const isWidget = isWidgetBoundaryNode(node);
            appendInlineItems(pending, next, prevPendingWasWidget || isWidget);
            if (next.length > 0) prevPendingWasWidget = isWidget;
          } else if (
            node instanceof Element &&
            !opaque(node) &&
            node.matches("label") &&
            parent.matches("form, fieldset, div, section, article") &&
            [...node.querySelectorAll("*")].some((el) =>
              isSupportedWidgetControl(el),
            )
          ) {
            flush();
            const labelInlines = inlines(node);
            if (
              labelInlines.some(
                (item) =>
                  item.type !== "text" || /[^\t\r\n\f ]/u.test(item.value),
              )
            ) {
              appendParagraph(children, node, labelInlines, false);
            }
          } else if (
            node instanceof Element &&
            !opaque(node) &&
            findCodeMirrorContent(node)
          ) {
            flush();
            const cmContent = findCodeMirrorContent(node)!;
            const origin = base(node);
            const language = extractCodeLanguage(
              node,
              cmContent,
              node.parentElement,
            );
            const { value, hadUnsupported, hasAnyGap } =
              extractCodeMirrorText(cmContent);
            if (!value && hadUnsupported) {
              children.push(
                unsupported(
                  node,
                  "Structured content inside code was omitted.",
                ),
              );
            } else {
              if (hasAnyGap) {
                pendingVirtualizedCode.push({
                  blockId: origin.id,
                  ...(metadata.sourceId
                    ? { messageId: metadata.sourceId }
                    : {}),
                  cmContent,
                  partialValue: value,
                  extractLineText: codeText,
                });
                if (!traversal?.deferVirtualizedCodeRecovery) {
                  issue(
                    "code-virtualized-incomplete",
                    "A virtualized code block had unmaterialized lines that could not be recovered.",
                  );
                }
              }
              children.push({
                ...origin,
                type: "code",
                value,
                ...(language ? { language } : {}),
              });
            }
          } else if (
            node instanceof Element &&
            !opaque(node) &&
            isStandaloneBlockCode(node, parent)
          ) {
            flush();
            const origin = base(node);
            const language = extractCodeLanguage(node, parent);
            const { value, hadUnsupported } = codeText(node);
            if (!value && hadUnsupported) {
              children.push(
                unsupported(
                  node,
                  "Structured content inside code was omitted.",
                ),
              );
            } else {
              children.push({
                ...origin,
                type: "code",
                value,
                ...(language ? { language } : {}),
              });
            }
          } else if (
            node instanceof Element &&
            !opaque(node) &&
            isVisualWrapperControl(node)
          ) {
            flush();
            children.push(...body(node));
          } else if (
            node instanceof Element &&
            (opaque(node) ||
              headings.has(node.localName) ||
              (traversal?.assets && node.matches("figure")) ||
              (traversal?.onRegion && node.matches("details, summary")) ||
              node.matches(
                "p, pre, ol, ul, dl, table, blockquote, hr, div, section, article, form, fieldset, legend",
              ))
          ) {
            flush();
            if (
              !opaque(node) &&
              (node.matches("div, section, article, form, fieldset") ||
                (traversal?.onRegion && node.matches("details[open], summary")))
            )
              children.push(...body(node));
            else if (traversal?.onRegion && node.matches("details"))
              children.push(
                unsupported(
                  node,
                  "Collapsed details could not be safely expanded.",
                ),
              );
            else if (node.matches("p, legend"))
              appendParagraph(children, node, inlines(node), false);
            else children.push(block(node));
          } else {
            const next = inline(node, parent, []);
            const isWidget = isWidgetBoundaryNode(node);
            appendInlineItems(pending, next, prevPendingWasWidget || isWidget);
            if (next.length > 0) prevPendingWasWidget = isWidget;
          }
        });
        flush();
        return children;
      }

      function nonempty(element: Element) {
        const children = body(element);
        return children.length
          ? children
          : [
              {
                ...base(element, true),
                type: "paragraph",
                children: [],
              } satisfies Block,
            ];
      }

      function table(element: Element, origin: BlockBase): Block | undefined {
        const rows: TableCell[][] = [];
        let caption: Inline[] | undefined;
        let area = 0;
        let invalid = false;

        function row(rowEl: Element, remainingGroupRows?: number) {
          const cells: TableCell[] = [];
          direct(rowEl, (node) => {
            if (node.nodeType === Node.COMMENT_NODE) return;
            if (
              node.nodeType === Node.TEXT_NODE &&
              !/[^\t\r\n\f ]/u.test(node.nodeValue ?? "")
            )
              return;
            if (!(node instanceof HTMLTableCellElement)) {
              invalid = true;
              return;
            }
            const rawRowSpanAttr = node.getAttribute("rowspan");
            let rowSpan = Number(rawRowSpanAttr ?? 1);
            // M6-02 D04: HTML5 rowspan="0" spans all remaining rows in the current row group.
            if (
              rawRowSpanAttr !== null &&
              rawRowSpanAttr.trim() === "0" &&
              remainingGroupRows !== undefined &&
              remainingGroupRows >= 1
            ) {
              rowSpan = remainingGroupRows;
            } else if (rowSpan !== node.rowSpan) {
              invalid = true;
              return;
            }
            const colSpan = Number(node.getAttribute("colspan") ?? 1);
            if (
              !Number.isInteger(rowSpan) ||
              rowSpan < 1 ||
              rowSpan > 256 ||
              colSpan !== node.colSpan ||
              colSpan < 1 ||
              colSpan > 64
            ) {
              invalid = true;
              return;
            }
            area += rowSpan * colSpan;
            if (area > 16_384) {
              invalid = true;
              return;
            }
            cells.push({
              ...(node.matches("th") ? { header: true } : {}),
              ...(rowSpan > 1 ? { rowSpan } : {}),
              ...(colSpan > 1 ? { colSpan } : {}),
              children: nonempty(node),
            });
          });
          rows.push(cells);
        }

        // Count direct <tr> children on <table> for D04 rowspan="0" outside explicit row groups.
        const directTableRows: Element[] = [];
        direct(element, (node) => {
          if (node instanceof Element && node.matches("tr")) {
            directTableRows.push(node);
          }
        });
        let directRowIdx = 0;

        direct(element, (node) => {
          if (node.nodeType === Node.COMMENT_NODE) return;
          if (
            node.nodeType === Node.TEXT_NODE &&
            !/[^\t\r\n\f ]/u.test(node.nodeValue ?? "")
          )
            return;
          if (!(node instanceof Element)) {
            invalid = true;
            return;
          }
          // M6-02 D05: Ignore <colgroup> / <col> column metadata elements cleanly.
          if (node.matches("colgroup, col")) return;
          if (node.matches("tr")) {
            const remaining = Math.max(
              1,
              directTableRows.length - directRowIdx,
            );
            directRowIdx++;
            row(node, remaining);
          } else if (node.matches("thead, tbody, tfoot")) {
            const firstRow = rows.length;
            const groupTrs: Element[] = [];
            direct(node, (child) => {
              if (child.nodeType === Node.COMMENT_NODE) return;
              if (child instanceof Element && child.matches("tr")) {
                groupTrs.push(child);
              } else if (
                child instanceof Element ||
                (child.nodeType === Node.TEXT_NODE &&
                  /[^\t\r\n\f ]/u.test(child.nodeValue ?? ""))
              ) {
                invalid = true;
              }
            });
            for (let i = 0; i < groupTrs.length; i++) {
              row(groupTrs[i]!, groupTrs.length - i);
            }
            if (
              rows
                .slice(firstRow)
                .some((cells, index) =>
                  cells.some(
                    (cell) =>
                      firstRow + index + (cell.rowSpan ?? 1) > rows.length,
                  ),
                )
            )
              invalid = true;
          } else if (node.matches("caption") && !caption)
            caption = inlines(node);
          else invalid = true;
        });

        if (invalid) return undefined;
        const candidate: Block = {
          ...origin,
          type: "table",
          rows,
          ...(caption ? { caption } : {}),
        };
        try {
          parseDocumentChunk({ chunkIndex: 0, blocks: [candidate] });
          return candidate;
        } catch {
          return undefined;
        }
      }

      function block(element: Element): Block {
        if (traversal?.assets && isVisualElement(element)) {
          const visual = registerVisualElement(element);
          if (visual) {
            return {
              ...base(element),
              type: "image",
              assetId: visual.assetId,
              ...(visual.alt ? { alt: visual.alt } : {}),
            };
          }
        }
        if (traversal?.assets && element.matches("figure")) {
          const origin = base(element);
          const figureChildren: Block[] = [];
          let caption: Inline[] | undefined;
          direct(element, (child) => {
            if (child instanceof Element && child.matches("figcaption")) {
              if (!caption) caption = inlines(child);
              return;
            }
            if (child instanceof Element && isVisualElement(child)) {
              figureChildren.push(block(child));
            } else if (child instanceof Element) {
              figureChildren.push(...body(child));
            }
          });
          if (figureChildren.length) {
            return {
              ...origin,
              type: "figure",
              children: figureChildren,
              ...(caption?.length ? { caption } : {}),
            };
          }
          return unsupported(
            element,
            "A figure had no supported accessible visual content.",
          );
        }
        if (opaque(element))
          return unsupported(
            element,
            "An embedded item could not be represented.",
          );
        const origin = base(element);
        const level = headings.get(element.localName);
        if (level)
          return {
            ...origin,
            type: "heading",
            level,
            children: inlines(element),
          };
        if (element.matches("hr"))
          return { ...origin, type: "horizontal-rule" };
        if (element.matches("blockquote"))
          return { ...origin, type: "blockquote", children: nonempty(element) };
        if (element.matches("pre")) {
          const preCmContent = findCodeMirrorContent(element);
          if (preCmContent) {
            const language = extractCodeLanguage(
              element,
              preCmContent,
              preCmContent.closest(".cm-editor"),
            );
            const { value, hadUnsupported, hasAnyGap } =
              extractCodeMirrorText(preCmContent);
            if (!value && hadUnsupported) {
              return unsupported(
                element,
                "Structured content inside code was omitted.",
              );
            }
            if (hasAnyGap) {
              pendingVirtualizedCode.push({
                blockId: origin.id,
                ...(metadata.sourceId ? { messageId: metadata.sourceId } : {}),
                cmContent: preCmContent,
                partialValue: value,
                extractLineText: codeText,
              });
              if (!traversal?.deferVirtualizedCodeRecovery) {
                issue(
                  "code-virtualized-incomplete",
                  "A virtualized code block had unmaterialized lines that could not be recovered.",
                );
              }
            }
            return {
              ...origin,
              type: "code",
              value,
              ...(language ? { language } : {}),
            };
          }
          const wrappedCode = findWrappedCodeElement(element);
          const directCodes: Element[] = [];
          if (!wrappedCode) {
            direct(element, (node) => {
              if (node instanceof Element && node.matches("code"))
                directCodes.push(node);
            });
          }
          const language = extractCodeLanguage(
            element,
            wrappedCode,
            ...directCodes,
          );
          const { value, hadUnsupported } = codeText(wrappedCode ?? element);
          if (!value && hadUnsupported) {
            return unsupported(
              element,
              "Structured content inside code was omitted.",
            );
          }
          return {
            ...origin,
            type: "code",
            value,
            ...(language ? { language } : {}),
          };
        }
        if (element.matches("ol, ul")) {
          const ordered = element.matches("ol");
          const items: Block[][] = [];
          const itemValueAttrs: (string | null)[] = [];
          let structureInvalid = false;

          const collectListChildren = (container: Element) => {
            direct(container, (node) => {
              if (node.nodeType === Node.COMMENT_NODE) return;
              if (
                node.nodeType === Node.TEXT_NODE &&
                !/[^\t\r\n\f ]/u.test(node.nodeValue ?? "")
              )
                return;
              if (!(node instanceof Element)) {
                structureInvalid = true;
                return;
              }
              if (node.matches("li")) {
                items.push(nonempty(node));
                itemValueAttrs.push(
                  ordered ? (count(node.getAttribute("value")) ?? null) : null,
                );
                return;
              }
              if (node.matches("div")) {
                collectListChildren(node);
                return;
              }
              if (node.matches("ol, ul")) {
                const nested = block(node);
                const prev = items.at(-1);
                if (prev) prev.push(nested);
                else {
                  items.push([nested]);
                  itemValueAttrs.push(null);
                }
                return;
              }
              structureInvalid = true;
            });
          };
          collectListChildren(element);

          if (structureInvalid || !items.length) {
            const rawFallback = count(element.textContent)?.trim();
            return unsupported(
              element,
              "List structure or numbering could not be represented.",
              rawFallback || undefined,
            );
          }

          const numbering = resolveOrderedListNumbering({
            ordered,
            reversed: element.hasAttribute("reversed"),
            startAttr: ordered
              ? (count(element.getAttribute("start")) ?? null)
              : null,
            domStart:
              typeof HTMLOListElement !== "undefined" &&
              element instanceof HTMLOListElement
                ? element.start
                : undefined,
            itemValueAttrs,
          });

          if (numbering.kind === "unsupported") {
            const rawFallback = count(element.textContent)?.trim();
            return unsupported(
              element,
              "List structure or numbering could not be represented.",
              rawFallback || undefined,
            );
          }

          if (numbering.kind === "explicit-fallback") {
            issue(
              "unsupported-content",
              "List numbering could not be represented natively; explicit item numbers were preserved.",
            );
            const prefixedItems = items.map((itemBlocks, idx) => {
              const prefixText = `${numbering.itemNumbers[idx]}. `;
              const first = itemBlocks[0];
              if (first && first.type === "paragraph") {
                return [
                  {
                    ...first,
                    children: [
                      { type: "text" as const, value: prefixText },
                      ...first.children,
                    ],
                  },
                  ...itemBlocks.slice(1),
                ];
              }
              return [
                {
                  ...base(element),
                  type: "paragraph" as const,
                  children: [
                    { type: "text" as const, value: prefixText.trim() },
                  ],
                },
                ...itemBlocks,
              ];
            });
            return {
              ...origin,
              type: "list",
              ordered: false,
              start: 1,
              items: prefixedItems,
            };
          }

          return {
            ...origin,
            type: "list",
            ordered,
            start: numbering.start,
            items,
          };
        }
        if (element.matches("dl")) {
          const items: Block[][] = [];
          let current: Block[] | null = null;
          let invalid = false;
          const collectDlEntries = (container: Element) => {
            direct(container, (node) => {
              if (
                node.nodeType === Node.TEXT_NODE &&
                !/[^\t\r\n\f ]/u.test(node.nodeValue ?? "")
              )
                return;
              if (!(node instanceof Element)) {
                invalid = true;
                return;
              }
              if (node.matches("div")) {
                collectDlEntries(node);
                return;
              }
              if (node.matches("dt")) {
                const termBlocks = nonempty(node);
                if (!current || current.length > 0) {
                  current = [...termBlocks];
                  items.push(current);
                } else {
                  current.push(...termBlocks);
                }
                return;
              }
              if (node.matches("dd")) {
                const defBlocks = nonempty(node);
                if (!current) {
                  current = [...defBlocks];
                  items.push(current);
                } else {
                  current.push(...defBlocks);
                }
                return;
              }
              invalid = true;
            });
          };
          collectDlEntries(element);
          if (invalid || !items.length)
            return unsupported(
              element,
              "Definition list structure could not be represented.",
            );
          return { ...origin, type: "list", ordered: false, start: 1, items };
        }
        return (
          table(element, origin) ??
          unsupported(
            element,
            "Table structure or spans could not be represented.",
          )
        );
      }

      const origin = base(message);
      const sourceId = metadata.sourceId;
      const sourceTimestamp = metadata.sourceTimestamp;
      if (
        (sourceId && sourceId.length > 128) ||
        (sourceTimestamp && sourceTimestamp.length > 128)
      )
        issue(
          "unsupported-metadata",
          "A source identifier or timestamp exceeds the UDM limit.",
        );
      const children = body(message);
      if (!children.length) {
        if (sourceId && sourceId.length <= 128) emptyMessageIds.add(sourceId);
        children.push(
          unsupported(
            message,
            "A message has no supported accessible content.",
          ),
        );
      }
      blocks.push({
        ...origin,
        type: "conversation-message",
        role: metadata.role,
        provenance: {
          ...origin.provenance,
          ...(sourceId && sourceId.length <= 128 ? { sourceId } : {}),
        },
        ...(sourceTimestamp && sourceTimestamp.length <= 128
          ? { sourceTimestamp }
          : {}),
        children,
      });
    },
    traversal?.onRegion,
    traversal?.batch,
  );

  function failed(code?: string, message?: string) {
    if (code && message)
      observed.diagnostics.push({ code, message, severity: "warning" });
    return {
      snapshot: null,
      detection: observed.detection,
      diagnostics: observed.diagnostics,
      totalVisibleMessages: observed.totalVisibleMessages,
      visibleMessageIds: observed.visibleMessageIds,
      ...(observed.hydrating ? { hydrating: true } : {}),
      ...(observed.ambiguousDiagnostic
        ? { ambiguousDiagnostic: observed.ambiguousDiagnostic }
        : {}),
    };
  }

  if (observed.detection !== "conversation" || !observed.messages.length)
    return failed();
  if (!observed.title?.trim() || observed.title.length > 1024)
    return failed(
      "document-title-required",
      "The UDM requires an accessible title within its length limit.",
    );

  const root = source.documentElement;
  const lang = root.lang;
  const dir = root.dir.toLowerCase();
  const rawSnapshot: DocumentSnapshot = {
    header: {
      schemaVersion: UDM_SCHEMA_VERSION,
      id: documentId,
      metadata: {
        title: observed.title,
        capturedAt,
        ...(/^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/iu.test(lang) ? { lang } : {}),
        ...(dir === "ltr" || dir === "rtl" || dir === "auto" ? { dir } : {}),
      },
      source: { adapterId: "chatgpt", scope: "messages" },
      coverage: observed.coverage,
      stopReason: "static-observation",
    },
    blocks,
    assets: [],
    diagnostics: observed.diagnostics,
  };
  const diagnosticsByMessageId = new Map<string, Diagnostic[]>();
  for (const [id, collector] of diagnosticCollectorsByMessageId) {
    diagnosticsByMessageId.set(id, collector.snapshot().diagnostics);
  }
  const unscopedDiagnostics = observed.diagnostics.filter(
    (d) => !scopedDiagKeys.has(`${d.code}:${d.message}`),
  );
  // When an AssetCollector is attached, caller resolves pending assets before snapshot validation.
  if (traversal?.assets) {
    return {
      snapshot: rawSnapshot,
      detection: observed.detection,
      diagnostics: observed.diagnostics,
      diagnosticsByMessageId,
      diagnosticCollectorsByMessageId,
      unscopedDiagnostics,
      emptyMessageIds,
      pendingVirtualizedCode,
      totalVisibleMessages: observed.totalVisibleMessages,
      visibleMessageIds: observed.visibleMessageIds,
      visualsByMessageId,
      ...(observed.hydrating ? { hydrating: true } : {}),
      ...(observed.ambiguousDiagnostic
        ? { ambiguousDiagnostic: observed.ambiguousDiagnostic }
        : {}),
    };
  }
  let snapshot: DocumentSnapshot;
  try {
    snapshot = parseDocumentSnapshot(rawSnapshot);
  } catch {
    return failed(
      "document-validation",
      "The observed document exceeds the UDM constraints.",
    );
  }
  return {
    snapshot,
    detection: observed.detection,
    diagnostics: snapshot.diagnostics,
    diagnosticsByMessageId,
    diagnosticCollectorsByMessageId,
    unscopedDiagnostics,
    emptyMessageIds,
    pendingVirtualizedCode,
    totalVisibleMessages: observed.totalVisibleMessages,
    visibleMessageIds: observed.visibleMessageIds,
    ...(observed.hydrating ? { hydrating: true } : {}),
    ...(observed.ambiguousDiagnostic
      ? { ambiguousDiagnostic: observed.ambiguousDiagnostic }
      : {}),
  };
}

export async function captureChatGPTDocumentWithAssets(
  source: Document = document,
  options: {
    signal?: AbortSignal;
    persistAsset?: (ref: AssetReference, blob: Blob) => Promise<void>;
  } = {},
) {
  const collector = new AssetCollector();
  const captured = captureChatGPTDocument(source, options.signal, {
    assets: collector,
  });
  if (!captured.snapshot) {
    return {
      snapshot: null,
      blobs: new Map<string, Blob>(),
      detection: captured.detection,
      diagnostics: captured.diagnostics,
    };
  }
  const diagnostics = [...captured.diagnostics];
  let coverage = captured.snapshot.header.coverage;
  const issue = (code: string, message: string) => {
    coverage = "incomplete";
    diagnostics.push({ code, message, severity: "warning" });
  };

  const sourceUrl = URL.parse(source.URL);
  const resolved = await collector.resolvePending({
    sourceOrigin: sourceUrl?.origin ?? "https://chatgpt.com",
    signal: options.signal,
    issue,
    persistAsset: options.persistAsset,
  });
  const rewrittenBlocks = rewriteBlockAssetIds(
    captured.snapshot.blocks,
    resolved.idMap,
    resolved.failedTempIds,
  );
  try {
    const validated = parseDocumentSnapshot({
      header: { ...captured.snapshot.header, coverage },
      blocks: rewrittenBlocks,
      assets: resolved.assets,
      diagnostics,
    });
    return {
      snapshot: validated,
      blobs: resolved.blobs,
      detection: captured.detection,
      diagnostics: validated.diagnostics,
    };
  } catch {
    issue(
      "document-validation",
      "The observed document with assets exceeds UDM constraints.",
    );
    return {
      snapshot: null,
      blobs: new Map<string, Blob>(),
      detection: captured.detection,
      diagnostics,
    };
  }
}
