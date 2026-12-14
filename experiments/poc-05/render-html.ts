import katex from "katex";
import { parsePdfDocument, printOptionsSchema } from "./pdf-udm.ts";
import type {
  PdfBlock,
  PdfDocument,
  PdfInline,
  PrintOptions,
} from "./pdf-udm.ts";

const katexOptions = {
  maxExpand: 1000,
  maxSize: 10,
  throwOnError: true,
  output: "mathml" as const,
};

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function unwrapDisplayDelimiters(source: string, displayMode: boolean) {
  if (source.startsWith("\\[") && source.endsWith("\\]")) {
    return { tex: source.slice(2, -2), displayMode: true };
  }
  return { tex: source, displayMode };
}

const mathOperands = new Map([
  ["mfrac", 2],
  ["mroot", 2],
  ["msup", 2],
  ["msub", 2],
  ["msubsup", 3],
]);

// Validate the restricted presentation tree without interpreting its text.
function validateSimpleMathML(markup: string) {
  const root = '<math xmlns="http://www.w3.org/1998/Math/MathML">';
  if (
    markup.length > 4_000 ||
    !markup.startsWith(root) ||
    !markup.endsWith("</math>")
  ) {
    return "unsafe-mathml-rejected";
  }
  const body = markup.slice(root.length, -"</math>".length);
  const stack = [{ name: "math", children: 0 }];
  for (const token of body.match(/<[^<>]*>|[^<>]+|[<>]/gu) ?? []) {
    const tag =
      /^<(\/?)(mrow|mfrac|mi|mn|mo|msqrt|mroot|msup|msub|msubsup|mtable|mtr|mtd)>$/u.exec(
        token,
      );
    const frame = stack[stack.length - 1];
    if (!frame) return "malformed-mathml-rejected";
    const isTextNode = /^(mi|mn|mo)$/u.test(frame.name);
    if (tag?.[1] === "/") {
      const arity = mathOperands.get(frame.name);
      if (
        frame.name !== tag[2] ||
        (arity !== undefined && arity !== frame.children)
      ) {
        return "malformed-mathml-rejected";
      }
      stack.pop();
    } else if (tag?.[2]) {
      const name = tag[2];
      if (
        isTextNode ||
        (frame.name === "mtable") !== (name === "mtr") ||
        (frame.name === "mtr") !== (name === "mtd")
      ) {
        return "malformed-mathml-rejected";
      }
      frame.children++;
      stack.push({ name, children: 0 });
    } else if (/[<>&]/u.test(token)) {
      return "unsafe-mathml-rejected";
    } else if (!isTextNode && token.trim()) {
      return "malformed-mathml-rejected";
    }
  }
  return stack.length === 1 && stack[0]?.children
    ? null
    : "malformed-mathml-rejected";
}

function renderLatex(
  source: string,
  displayMode: boolean,
  renderDiagnostics: string[],
  blockId: string,
): string {
  const unwrapped = unwrapDisplayDelimiters(source, displayMode);
  let diagnostic = "katex-parse-error";
  try {
    const options = {
      ...katexOptions,
      displayMode: unwrapped.displayMode,
      trust: () => {
        diagnostic = "unsafe-tex-rejected";
        return false;
      },
    };
    const rendered = katex.renderToString(unwrapped.tex, options);
    if (diagnostic !== "unsafe-tex-rejected") {
      // Probe at a nearby bound. KaTeX exposes no clamp notification; never emit the probe.
      const probe = katex.renderToString(unwrapped.tex, {
        ...options,
        maxSize: 10.1,
      });
      if (rendered !== probe) {
        diagnostic = "math-size-clamped";
      } else {
        const tag = unwrapped.displayMode ? "div" : "span";
        return `<${tag} class="pdf-math ${unwrapped.displayMode ? "pdf-math-display" : "pdf-math-inline"}" data-math-kind="katex" data-math-source="${escapeHtml(source)}">${rendered}</${tag}>`;
      }
    }
  } catch {
    // Retain the literal source in the fallback.
  }
  renderDiagnostics.push(`${blockId}: ${diagnostic}`);
  return `<span class="pdf-math-fallback" data-math-diagnostic="${diagnostic}" data-math-source="${escapeHtml(source)}">[Generated math fallback (${diagnostic}): ${escapeHtml(source)}]</span>`;
}

function renderInlines(
  items: PdfInline[],
  renderDiagnostics: string[],
  blockId: string,
): string {
  return items
    .map((item) => {
      switch (item.type) {
        case "text":
          return escapeHtml(item.value);
        case "inline-code":
          return `<code class="pdf-inline-code">${escapeHtml(item.value)}</code>`;
        case "mark": {
          const tag = { bold: "strong", italic: "em", strike: "del" }[
            item.mark
          ];
          return `<${tag}>${renderInlines(item.children, renderDiagnostics, blockId)}</${tag}>`;
        }
        case "link":
          return `<a href="${escapeHtml(item.href)}" rel="noopener noreferrer">${renderInlines(item.children, renderDiagnostics, blockId)}</a>`;
        case "inline-math":
          return renderLatex(item.latex, false, renderDiagnostics, blockId);
      }
    })
    .join("");
}

function dirAttr(block: PdfBlock): string {
  return block.dir ? ` dir="${block.dir}"` : "";
}

function renderBlock(block: PdfBlock, renderDiagnostics: string[]): string {
  const attrs = `id="${escapeHtml(block.id)}" data-source-block="true" data-source-order="${block.provenance.sourceOrder}"${dirAttr(block)}`;
  switch (block.type) {
    case "heading": {
      const tag = `h${block.level}`;
      return `<${tag} ${attrs} class="pdf-heading">${renderInlines(block.children, renderDiagnostics, block.id)}</${tag}>`;
    }
    case "paragraph":
      return `<p ${attrs} class="pdf-paragraph">${renderInlines(block.children, renderDiagnostics, block.id)}</p>`;
    case "code":
      return `<pre ${attrs} class="pdf-code"${block.language ? ` data-language="${escapeHtml(block.language)}"` : ""}><code>${escapeHtml(block.value).replaceAll("\r", "&#13;")}</code></pre>`;
    case "list": {
      const tag = block.ordered ? "ol" : "ul";
      const start =
        block.ordered && block.start !== 1 ? ` start="${block.start}"` : "";
      const items = block.items
        .map(
          (children) =>
            `<li>${children.map((child) => renderBlock(child, renderDiagnostics)).join("\n")}</li>`,
        )
        .join("\n");
      return `<${tag} ${attrs}${start} class="pdf-list">\n${items}\n</${tag}>`;
    }
    case "table": {
      const caption = block.caption
        ? `<caption>${escapeHtml(block.caption)}</caption>`
        : "";
      const rowsHtml = block.rows.map((row) => {
        const cells = row
          .map((cell) => {
            const tag = cell.header ? "th" : "td";
            const cs =
              cell.colSpan && cell.colSpan > 1
                ? ` colspan="${cell.colSpan}"`
                : "";
            const rs =
              cell.rowSpan && cell.rowSpan > 1
                ? ` rowspan="${cell.rowSpan}"`
                : "";
            const body = cell.children
              .map((child) => renderBlock(child, renderDiagnostics))
              .join("\n");
            return `<${tag}${cs}${rs}>${body}</${tag}>`;
          })
          .join("");
        return `<tr>${cells}</tr>`;
      });
      const firstBody = block.rows.findIndex((row) =>
        row.some((cell) => !cell.header),
      );
      let headerCount = firstBody < 0 ? block.rows.length : firstBody;
      if (
        firstBody >= 0 &&
        block.rows
          .slice(0, headerCount)
          .some((row, index) =>
            row.some((cell) => index + (cell.rowSpan ?? 1) > headerCount),
          )
      ) {
        renderDiagnostics.push(
          `${block.id}: table-header-rowspan-crosses-body`,
        );
        headerCount = 0;
      }
      const head = headerCount
        ? `<thead>${rowsHtml.slice(0, headerCount).join("\n")}</thead>`
        : "";
      const body = rowsHtml.slice(headerCount).join("\n");
      return `<div ${attrs} class="pdf-table-wrap"><table class="pdf-table">${caption}${head}<tbody>\n${body}\n</tbody></table></div>`;
    }
    case "image":
      return `<figure ${attrs} class="pdf-figure"><img src="${escapeHtml(block.assetPath)}" alt="${escapeHtml(block.alt)}" width="${block.width}" height="${block.height}" /><figcaption>${escapeHtml(block.alt)}</figcaption></figure>`;
    case "equation": {
      if (block.sourceKind === "latex") {
        return `<div ${attrs} class="pdf-equation-block">${renderLatex(block.source, block.displayMode, renderDiagnostics, block.id)}</div>`;
      }
      const diagnostic = validateSimpleMathML(block.source);
      if (!diagnostic) {
        return `<div ${attrs} class="pdf-equation-block"><div class="pdf-math pdf-math-native" data-math-kind="native-mathml" data-math-source="${escapeHtml(block.source)}">${block.source}</div></div>`;
      }
      renderDiagnostics.push(`${block.id}: ${diagnostic}`);
      return `<div ${attrs} class="pdf-math-fallback" data-math-diagnostic="${diagnostic}">[Generated MathML fallback (${diagnostic}): ${escapeHtml(block.source)}]</div>`;
    }
    case "unsupported": {
      const inert = block.inertText
        ? `<code>${escapeHtml(block.inertText)}</code>`
        : "<em>Original source unavailable; no equation reconstructed.</em>";
      return `<div ${attrs} class="pdf-diagnostic-block" data-math-diagnostic="${escapeHtml(block.diagnostic)}"><strong>${escapeHtml(block.reason)}</strong> (${escapeHtml(block.diagnostic)}): ${inert}</div>`;
    }
  }
}

export function buildPrintCss(options: PrintOptions): string {
  const pageSize =
    options.orientation === "landscape"
      ? `${options.paperSize} landscape`
      : options.paperSize;
  const dimensions = {
    A4: [210, 297],
    A3: [297, 420],
    Letter: [215.9, 279.4],
  } as const;
  const width =
    dimensions[options.paperSize][options.orientation === "portrait" ? 0 : 1];
  return `html {
  max-inline-size: ${width - 2 * options.marginMm}mm;
}
@page {
  size: ${pageSize};
  margin: ${options.marginMm}mm;
}
*, *::before, *::after {
  box-sizing: border-box;
}
html, body {
  margin: 0;
  padding: 0;
  background: #ffffff;
  color: #111827;
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
  font-size: 11pt;
  line-height: 1.55;
}
.pdf-document {
  max-width: 100%;
  padding: 0;
}
.pdf-generated-header {
  border-bottom: 1.5px solid #cbd5e1;
  padding-bottom: 8pt;
  margin-bottom: 14pt;
  font-size: 9pt;
  color: #475569;
}
.pdf-generated-header h1 {
  margin: 0 0 4pt 0;
  font-size: 15pt;
  color: #0f172a;
}
.pdf-generated-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8pt;
}
.pdf-heading {
  margin: 14pt 0 6pt 0;
  line-height: 1.3;
  break-after: avoid;
  page-break-after: avoid;
}
.pdf-paragraph {
  margin: 0 0 8pt 0;
  overflow-wrap: break-word;
}
.pdf-inline-code {
  white-space: break-spaces;
  overflow-wrap: anywhere;
  font-family: Consolas, "Courier New", monospace;
  font-size: 0.92em;
  background: #f1f5f9;
  padding: 1pt 3pt;
  border-radius: 2pt;
}
.pdf-code {
  font-family: Consolas, "Courier New", monospace;
  font-size: 9pt;
  line-height: 1.45;
  background: #f8fafc;
  border: 1px solid #cbd5e1;
  border-radius: 3pt;
  padding: 8pt;
  margin: 8pt 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.pdf-list {
  margin: 6pt 0 10pt 0;
  padding-left: 18pt;
}
.pdf-list li {
  margin-bottom: 4pt;
}
.pdf-table-wrap {
  margin: 10pt 0;
  max-width: 100%;
  overflow: visible;
}
.pdf-table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: 9.5pt;
}
.pdf-table caption {
  text-align: left;
  font-weight: 600;
  margin-bottom: 4pt;
  color: #334155;
}
.pdf-table th, .pdf-table td {
  border: 1px solid #94a3b8;
  padding: 4pt 6pt;
  text-align: left;
  vertical-align: top;
  overflow-wrap: anywhere;
}
.pdf-table th {
  background: #f1f5f9;
  font-weight: 600;
}
.pdf-table tr {
  break-inside: avoid;
  page-break-inside: avoid;
}
.pdf-figure {
  margin: 10pt 0;
  break-inside: avoid;
  page-break-inside: avoid;
}
.pdf-figure img {
  display: block;
  max-width: 100%;
  height: auto;
  max-height: 100mm;
  object-fit: contain;
  border: 1px solid #cbd5e1;
}
.pdf-figure figcaption {
  font-size: 9pt;
  color: #475569;
  margin-top: 4pt;
}
.pdf-equation-block {
  margin: 10pt 0;
  padding: 4pt 0;
  overflow: visible;
  break-inside: avoid;
  page-break-inside: avoid;
}
.pdf-math-inline {
  display: inline-block;
  vertical-align: baseline;
  line-height: 1.6;
  padding: 1pt 0;
}
.pdf-math-display {
  display: block;
  text-align: center;
  line-height: 1.7;
  padding: 4pt 0;
}
.pdf-math-native {
  font-size: 13pt;
  line-height: 1.8;
  padding: 4pt 0;
  overflow: visible;
}
.pdf-math-fallback, .pdf-diagnostic-block {
  margin: 8pt 0;
  padding: 6pt 8pt;
  border: 1px dashed #b45309;
  background: #fffbeb;
  color: #78350f;
  font-size: 9.5pt;
  overflow-wrap: anywhere;
}
@media print {
  .pdf-no-print {
    display: none !important;
  }
  a {
    color: #1d4ed8;
    text-decoration: underline;
  }
}`;
}

export function renderPdfHtml(
  rawDocument: unknown,
  rawOptions: Partial<PrintOptions> = {},
) {
  const doc: PdfDocument = parsePdfDocument(rawDocument);
  const options = printOptionsSchema.parse(rawOptions);
  const renderDiagnostics: string[] = [];

  const bodyBlocks = doc.blocks
    .map((block) => renderBlock(block, renderDiagnostics))
    .join("\n      ");

  const warningsHtml = doc.diagnostics.length
    ? `<aside data-generated="true" class="pdf-diagnostic-block"><strong>Generated document diagnostics (${doc.diagnostics.length}):</strong><ul>${doc.diagnostics
        .map(
          (d) =>
            `<li>[${escapeHtml(d.severity)}/${escapeHtml(d.code)}] ${escapeHtml(d.message)}</li>`,
        )
        .join("")}</ul></aside>`
    : "";

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(doc.header.metadata.title)}</title>
    <link rel="stylesheet" href="/print-${options.paperSize}-${options.orientation}-${options.marginMm}.css" />
  </head>
  <body>
    <article class="pdf-document" data-schema-version="${escapeHtml(doc.header.schemaVersion)}" data-document-id="${escapeHtml(doc.header.id)}">
      <header class="pdf-generated-header" data-generated="true">
        <h1>${escapeHtml(doc.header.metadata.title)}</h1>
        <div class="pdf-generated-meta">
          <span>Generated metadata (not source content)</span>
          <span>Schema: ${escapeHtml(doc.header.schemaVersion)}</span>
          <span>Coverage: ${escapeHtml(doc.header.coverage)}</span>
          <span>Page: ${options.paperSize} ${options.orientation} (${options.marginMm}mm margin)</span>
          <span>Captured: ${escapeHtml(doc.header.metadata.capturedAt)}</span>
        </div>
      </header>
      ${warningsHtml}
      <main data-source-content="true">
      ${bodyBlocks}
      </main>
    </article>
  </body>
</html>`;

  return {
    html,
    css: buildPrintCss(options),
    options,
    renderDiagnostics: [...new Set(renderDiagnostics)],
    blockCount: doc.blocks.length,
  };
}
