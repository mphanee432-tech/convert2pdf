import {
  parseDocumentChunk,
  parseDocumentSnapshot,
  UDM_SCHEMA_VERSION,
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
import type { AssetReference } from "../../document";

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

export function captureChatGPTDocument(
  source: Document = document,
  signal?: AbortSignal,
  traversal?: {
    onRegion?: (main: Element, turns: readonly Element[]) => void;
    beforeMessage?: (
      message: Element,
      walk: (parent: Node, visit: (node: Node) => boolean) => void,
    ) => void;
    assets?: AssetCollector;
    batch?: ExtractionBatch;
    acknowledgedIds?: ReadonlySet<string>;
  },
) {
  const blocks: Block[] = [];
  const visualsByMessageId = new Map<string, VisualOccurrenceDescriptor[]>();
  const diagnosticsByMessageId = new Map<string, Diagnostic[]>();
  const scopedDiagKeys = new Set<string>();
  const documentId = crypto.randomUUID();
  const capturedAt = new Date().toISOString();
  let order = 0;
  const mathBudget = { nodes: 16_384, units: 262_144 };
  const observed = observeChatGPT(
    source,
    signal,
    (message, metadata, context) => {
      const { walk, count, isControl, isTurnAction } = context;
      const msgDiags: Diagnostic[] = [];
      const msgDiagKeys = new Set<string>();
      const issue = (code: string, msg: string) => {
        const key = `${code}:${msg}`;
        if (metadata.sourceId) {
          scopedDiagKeys.add(key);
          if (!msgDiagKeys.has(key) && msgDiags.length < 32) {
            msgDiagKeys.add(key);
            msgDiags.push({ code, message: msg, severity: "warning" });
          }
        }
        context.issue(code, msg);
      };
      if (metadata.sourceId) {
        diagnosticsByMessageId.set(metadata.sourceId, msgDiags);
      }
      traversal?.beforeMessage?.(message, walk);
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

      function unsupported(element: Element, reason: string): Block {
        issue("unsupported-content", reason);
        return { ...base(element, true), type: "unsupported", reason };
      }

      const citationSelector =
        'a[data-testid*="citation"], a[data-citation], [data-citation], button[data-testid*="citation"]';

      function direct(parent: Element, visit: (node: Node) => void) {
        walk(parent, (node) => {
          if (node.nodeType === Node.COMMENT_NODE) return false;
          if (node instanceof Element && node.matches(citationSelector)) {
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

      function codeText(element: Element) {
        const parts: string[] = [];
        walk(element, (node) => {
          if (node.nodeType === Node.TEXT_NODE)
            parts.push(count(node.nodeValue) ?? "");
          if (!(node instanceof Element)) return false;
          if (isTurnAction(node)) return false;
          if (node.matches("br")) parts.push("\n");
          if (!opaque(node) && node.matches("br, code, span, time"))
            return true;
          issue(
            "unsupported-content",
            "Structured content inside code was omitted.",
          );
          return false;
        });
        return parts.join("");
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
          const label = count(node.textContent)?.trim();
          if (label && label.length <= 256) {
            const rawHref = count(
              node.getAttribute("href") ?? node.getAttribute("data-href"),
            );
            const url = rawHref?.trim() && URL.parse(rawHref, source.baseURI);
            if (
              url &&
              (url.protocol === "http:" || url.protocol === "https:") &&
              !url.username &&
              !url.password &&
              url.href.length <= 2048
            ) {
              return [{ type: "citation", label, href: url.href }];
            }
            if (rawHref?.trim()) {
              issue(
                "unsafe-link",
                "An unsafe or invalid citation destination was omitted. Its label was kept.",
              );
            }
            return [{ type: "citation", label }];
          }
        }
        if (node.matches("br")) return [{ type: "break" }];
        if (node.matches("code")) {
          const value = codeText(node);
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

        const mark = marks.get(node.localName);
        const active =
          mark && !inherited.includes(mark) ? [...inherited, mark] : inherited;
        const children: Inline[] = [];
        direct(node, (child) => children.push(...inline(child, node, active)));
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
        } else if (!mark && !node.matches("span, time")) {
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
        direct(element, (child) =>
          children.push(...inline(child, element, [])),
        );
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
        function flush() {
          if (
            pending.some(
              (item) =>
                item.type !== "text" || /[^\t\r\n\f ]/u.test(item.value),
            )
          )
            appendParagraph(children, parent, pending, true);
          pending = [];
        }
        direct(parent, (node) => {
          if (node instanceof Element && node.matches(mathRoot)) {
            pending.push(...inline(node, parent, []));
          } else if (
            node instanceof Element &&
            (opaque(node) ||
              headings.has(node.localName) ||
              (traversal?.assets && node.matches("figure")) ||
              (traversal?.onRegion && node.matches("details, summary")) ||
              node.matches(
                "p, pre, ol, ul, dl, table, blockquote, hr, div, section, article",
              ))
          ) {
            flush();
            if (
              !opaque(node) &&
              (node.matches("div, section, article") ||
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
            else if (node.matches("p"))
              appendParagraph(children, node, inlines(node), false);
            else children.push(block(node));
          } else pending.push(...inline(node, parent, []));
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

        function row(element: Element) {
          const cells: TableCell[] = [];
          direct(element, (node) => {
            if (
              node.nodeType === Node.TEXT_NODE &&
              !/[^\t\r\n\f ]/u.test(node.nodeValue ?? "")
            )
              return;
            if (!(node instanceof HTMLTableCellElement)) {
              invalid = true;
              return;
            }
            const rowSpan = Number(node.getAttribute("rowspan") ?? 1);
            const colSpan = Number(node.getAttribute("colspan") ?? 1);
            if (
              rowSpan !== node.rowSpan ||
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

        direct(element, (node) => {
          if (
            node.nodeType === Node.TEXT_NODE &&
            !/[^\t\r\n\f ]/u.test(node.nodeValue ?? "")
          )
            return;
          if (!(node instanceof Element)) {
            invalid = true;
            return;
          }
          if (node.matches("tr")) row(node);
          else if (node.matches("thead, tbody, tfoot")) {
            const firstRow = rows.length;
            direct(node, (child) => {
              if (child instanceof Element && child.matches("tr")) row(child);
              else if (
                child instanceof Element ||
                (child.nodeType === Node.TEXT_NODE &&
                  /[^\t\r\n\f ]/u.test(child.nodeValue ?? ""))
              )
                invalid = true;
            });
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
          const languages = new Set<string>();
          function language(node: Element) {
            const value = count(node.getAttribute("data-language"));
            if (value) languages.add(value);
            const classes = count(node.getAttribute("class"));
            for (const match of classes?.matchAll(
              /(?:^|\s)language-([^\s]+)/gu,
            ) ?? [])
              if (match[1]) languages.add(match[1]);
          }
          language(element);
          direct(element, (node) => {
            if (node instanceof Element && node.matches("code")) language(node);
          });
          const [declared] = languages;
          const supported =
            languages.size === 1 &&
            declared &&
            /^[a-z0-9+#._-]{1,32}$/iu.test(declared);
          if (languages.size && !supported)
            issue(
              "unsupported-metadata",
              "Code language metadata was ambiguous or invalid.",
            );
          return {
            ...origin,
            type: "code",
            value: codeText(element),
            ...(supported ? { language: declared } : {}),
          };
        }
        if (element.matches("ol, ul")) {
          const ordered = element.matches("ol");
          const start = ordered
            ? Number(element.getAttribute("start") ?? 1)
            : 1;
          const items: Block[][] = [];
          let invalid =
            element.hasAttribute("reversed") ||
            (element instanceof HTMLOListElement && start !== element.start) ||
            !Number.isInteger(start) ||
            start < 1 ||
            start > 999_999_999;
          direct(element, (node) => {
            if (
              node.nodeType === Node.TEXT_NODE &&
              !/[^\t\r\n\f ]/u.test(node.nodeValue ?? "")
            )
              return;
            if (
              !(node instanceof Element) ||
              !node.matches("li") ||
              node.hasAttribute("value")
            )
              invalid = true;
            else items.push(nonempty(node));
          });
          if (invalid || !items.length)
            return unsupported(
              element,
              "List structure or numbering could not be represented.",
            );
          return { ...origin, type: "list", ordered, start, items };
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
      if (!children.length)
        children.push(
          unsupported(
            message,
            "A message has no supported accessible content.",
          ),
        );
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
      unscopedDiagnostics,
      totalVisibleMessages: observed.totalVisibleMessages,
      visibleMessageIds: observed.visibleMessageIds,
      visualsByMessageId,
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
    unscopedDiagnostics,
    totalVisibleMessages: observed.totalVisibleMessages,
    visibleMessageIds: observed.visibleMessageIds,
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
