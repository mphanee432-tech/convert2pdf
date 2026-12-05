import {
  parseDocumentChunk,
  parseDocumentSnapshot,
  UDM_SCHEMA_VERSION,
} from "../../document";
import type {
  Block,
  BlockBase,
  Direction,
  DocumentSnapshot,
  Inline,
  Mark,
  TableCell,
} from "../../document";
import { observeChatGPT } from "./static";
import { mathRoot, readMath } from "./math";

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
    onRegion: (main: Element, turns: readonly Element[]) => void;
    beforeMessage: (
      message: Element,
      walk: (parent: Node, visit: (node: Node) => boolean) => void,
    ) => void;
  },
) {
  const blocks: Block[] = [];
  const documentId = crypto.randomUUID();
  const capturedAt = new Date().toISOString();
  let order = 0;
  const mathBudget = { nodes: 16_384, units: 262_144 };
  const observed = observeChatGPT(
    source,
    signal,
    (message, metadata, context) => {
      const { walk, count, issue, isControl, isTurnAction } = context;
      traversal?.beforeMessage(message, walk);

      function attributes(element: Element) {
        const lang = count(
          element.closest("[lang]")?.getAttribute("lang") ?? null,
        );
        const dir = count(
          element.closest("[dir]")?.getAttribute("dir") ?? null,
        )?.toLowerCase();
        const validLang =
          lang && /^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/iu.test(lang);
        const validDir = dir === "ltr" || dir === "rtl" || dir === "auto";
        if ((lang && !validLang) || (dir && !validDir))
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

      function direct(parent: Element, visit: (node: Node) => void) {
        walk(parent, (node) => {
          if (node.nodeType === Node.COMMENT_NODE) return false;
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
        if (opaque(node)) {
          issue(
            "unsupported-content",
            "An embedded item inside text was omitted.",
          );
          return [];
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
          issue(
            "unsupported-content",
            "An unsupported structure inside text was reduced to its supported text.",
          );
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
              (traversal && node.matches("details, summary")) ||
              node.matches(
                "p, pre, ol, ul, table, blockquote, hr, div, section, article",
              ))
          ) {
            flush();
            if (
              !opaque(node) &&
              (node.matches("div, section, article") ||
                (traversal && node.matches("details[open], summary")))
            )
              children.push(...body(node));
            else if (traversal && node.matches("details"))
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
  );

  function failed(code?: string, message?: string) {
    if (code && message)
      observed.diagnostics.push({ code, message, severity: "warning" });
    return {
      snapshot: null,
      detection: observed.detection,
      diagnostics: observed.diagnostics,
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
  let snapshot: DocumentSnapshot;
  try {
    snapshot = parseDocumentSnapshot({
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
    } satisfies DocumentSnapshot);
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
  };
}
