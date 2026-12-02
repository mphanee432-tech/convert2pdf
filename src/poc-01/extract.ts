import type { Block, CaptureResult, DraftDocument, Inline } from "./udm";

// Chrome serializes this function. Keep runtime dependencies inside its body.
export function extractFixture(expectedUrl: string): CaptureResult {
  const root = document.body?.firstElementChild;
  const url = new URL(location.href);
  if (
    self !== top ||
    location.href !== expectedUrl ||
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    !url.port ||
    url.pathname !== "/poc-01/fixture.html" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    location.href !== url.origin + url.pathname ||
    !(root instanceof HTMLElement) ||
    !root.matches('main[data-gpt-to-pdf-fixture="poc-01-v1"]')
  ) {
    return {
      ok: false,
      diagnostic: {
        code: "fixture-required",
        severity: "error",
        message: "Open the POC-01 localhost fixture first.",
      },
    };
  }

  let nodes = 0;
  let characters = 0;
  const limit = new Error("Capture limit reached. No Markdown was generated.");
  function bound(parent: Node, depth: number) {
    if (depth > 24) throw limit;
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      if (++nodes > 2_000) throw limit;
      characters += child.nodeValue?.length ?? 0;
      if (child instanceof Element) {
        characters +=
          (child.getAttribute("href")?.length ?? 0) +
          (child.getAttribute("alt")?.length ?? 0);
      }
      if (characters > 100_000) throw limit;
      bound(child, depth + 1);
    }
  }

  const diagnostics: DraftDocument["diagnostics"] = [];
  function warn(
    code: "unsupported-content" | "unsafe-link" | "code-line-ending",
    message: string,
  ) {
    if (diagnostics.length === 2_000) throw limit;
    diagnostics.push({ code, severity: "warning", message });
  }
  function skip(node: Element) {
    return (
      node.hasAttribute("hidden") ||
      node.matches("script,style,template,noscript")
    );
  }
  const layoutWhitespace = /[ \t\n\r\f]+/gu;

  function inline(parent: { childNodes: Iterable<Node> }): Inline[] {
    const output: Inline[] = [];
    for (const child of parent.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        output.push({
          type: "text",
          value: (child.nodeValue ?? "").replace(layoutWhitespace, " "),
        });
      } else if (child instanceof Element && !skip(child)) {
        if (child.matches("code")) {
          const value = child.textContent ?? "";
          if (
            value &&
            !/[\r\n]/u.test(value) &&
            !child.children.length &&
            /[^ ]/u.test(value)
          ) {
            output.push({ type: "inline-code", value });
          } else {
            warn(
              "unsupported-content",
              "Inline code shape is unsupported. Its visible text was kept.",
            );
            output.push(...inline(child));
          }
          continue;
        }
        if (
          child.matches(
            "img,svg,iframe,video,audio,object,canvas,input,select,textarea",
          )
        ) {
          warn("unsupported-content", "An embedded item was omitted.");
          const alt =
            child.localName === "img" ? child.getAttribute("alt") : null;
          if (alt && alt.length <= 1024)
            output.push({
              type: "text",
              value: alt.replace(layoutWhitespace, " "),
            });
          continue;
        }
        const children = inline(child);
        if (child.matches("a")) {
          const href = child.getAttribute("href");
          let safe: URL | undefined;
          if (href && href.length <= 2048) {
            try {
              const link = new URL(href, url);
              if (
                (link.protocol === "http:" || link.protocol === "https:") &&
                !link.username &&
                !link.password &&
                link.href.length <= 2048
              )
                safe = link;
            } catch {
              // Keep the label for an invalid destination.
            }
          }
          if (safe) output.push({ type: "link", href: safe.href, children });
          else {
            warn(
              "unsafe-link",
              "An unsafe or invalid link destination was omitted. Its label was kept.",
            );
            output.push(...children);
          }
        } else if (child.matches("b,strong,i,em,s,strike,del")) {
          const mark = child.matches("b,strong")
            ? "bold"
            : child.matches("i,em")
              ? "italic"
              : "strike";
          output.push({ type: "mark", mark, children });
        } else {
          if (child.matches("br")) output.push({ type: "text", value: " " });
          if (!child.matches("span"))
            warn(
              "unsupported-content",
              "An unsupported inline element was reduced to text or omitted.",
            );
          output.push(...children);
        }
      }
    }
    return output;
  }

  let order = 0;
  function origin() {
    if (order >= 2_000) throw limit;
    const sourceOrder = order++;
    return { id: "b" + sourceOrder, provenance: { sourceOrder } };
  }
  function body(parent: Element): Block[] {
    const output: Block[] = [];
    let pending: Block | undefined;
    for (const child of parent.childNodes) {
      if (child instanceof Element && skip(child)) continue;
      if (
        child instanceof HTMLElement &&
        child.matches(
          "h1,h2,h3,h4,h5,h6,p,pre,ol,ul,table,div,article,section,aside,figure,figcaption",
        )
      ) {
        pending = undefined;
        if (child.matches("h1,h2,h3,h4,h5,h6")) {
          output.push({
            ...origin(),
            type: "heading",
            level: Number(child.localName[1]),
            children: inline(child),
          });
        } else if (child.matches("p")) {
          output.push({
            ...origin(),
            type: "paragraph",
            children: inline(child),
          });
        } else if (child.matches("pre")) {
          const code = child.firstElementChild;
          if (
            child.children.length &&
            !(
              child.children.length === 1 &&
              code?.matches("code") &&
              !code.children.length
            )
          ) {
            warn(
              "unsupported-content",
              "Marked-up preformatted content was omitted.",
            );
            continue;
          }
          const value = child.textContent ?? "";
          if (value && !value.endsWith("\n"))
            warn(
              "code-line-ending",
              "A fenced code block needs a closing line break. Source code in the document model is exact.",
            );
          output.push({ ...origin(), type: "code", value });
        } else if (child.matches("ol,ul")) {
          const ordered = child instanceof HTMLOListElement;
          const start = ordered ? child.start : 1;
          const items = Array.from(child.children).filter(
            (item) => !skip(item),
          );
          if (
            !items.length ||
            start < 1 ||
            start > 999_997_999 ||
            child.hasAttribute("reversed") ||
            items.some(
              (item) => !item.matches("li") || item.hasAttribute("value"),
            )
          ) {
            warn(
              "unsupported-content",
              "Unsupported list numbering or structure was reduced to paragraphs.",
            );
            for (const item of items) output.push(...body(item));
            continue;
          }
          output.push({
            ...origin(),
            type: "list",
            ordered,
            start,
            items: items.map(body),
          });
        } else if (child instanceof HTMLTableElement) {
          const rows = Array.from(child.rows).filter(
            (row) =>
              !skip(row) && !(row.parentElement && skip(row.parentElement)),
          );
          const first = rows[0];
          if (
            !first ||
            !first.cells.length ||
            first.cells.length > 64 ||
            child.caption ||
            rows.some(
              (row, index) =>
                row.cells.length !== first.cells.length ||
                Array.from(row.cells).some(
                  (cell) =>
                    skip(cell) ||
                    cell.colSpan !== 1 ||
                    cell.rowSpan !== 1 ||
                    cell.localName !== (index === 0 ? "th" : "td") ||
                    !!cell.querySelector("p,div,ul,ol,pre,table"),
                ),
            )
          ) {
            warn(
              "unsupported-content",
              "A table outside the simple GFM subset was omitted.",
            );
            continue;
          }
          output.push({
            ...origin(),
            type: "table",
            rows: rows.map((row) => Array.from(row.cells, inline)),
          });
        } else {
          if (!child.matches("div,article,section"))
            warn(
              "unsupported-content",
              "An unsupported block container was flattened.",
            );
          output.push(...body(child));
        }
      } else {
        // Retain DOM references only. No copied markup is inserted into the page.
        if (child.nodeType === Node.TEXT_NODE || child instanceof Element) {
          const children = inline({ childNodes: [child] });
          const previous = output.at(-1);
          if (previous?.type === "paragraph" && previous === pending)
            previous.children.push(...children);
          else if (
            children.some(
              (item) => item.type !== "text" || /[^ ]/u.test(item.value),
            )
          ) {
            pending = { ...origin(), type: "paragraph", children };
            output.push(pending);
          }
        }
      }
    }
    return output;
  }

  try {
    bound(root, 0);
    const title = document.title;
    if (title.length > 1024 || location.href.length > 2048) throw limit;
    const blocks = body(root);
    if (!blocks.length)
      return {
        ok: false,
        diagnostic: {
          code: "unsupported-content",
          severity: "error",
          message: "No supported fixture content was found.",
        },
      };
    return {
      ok: true,
      document: {
        header: {
          schemaVersion: "poc-01/1",
          id: crypto.randomUUID(),
          metadata: { title, capturedAt: new Date().toISOString() },
          source: {
            adapterId: "poc-01-fixture",
            safeUrl: location.href,
            scope: "main",
          },
          coverage: diagnostics.length ? "incomplete" : "unknown",
          stopReason: "static-fixture",
        },
        blocks,
        diagnostics,
      },
    };
  } catch (error) {
    if (error !== limit) throw error;
    return {
      ok: false,
      diagnostic: {
        code: "capture-limit",
        severity: "error",
        message: limit.message,
      },
    };
  }
}
