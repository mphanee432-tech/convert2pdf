import type {
  AssetReference,
  Block,
  CoverageStatus,
  Diagnostic,
  DocumentReader,
  Inline,
  Mark,
  MathContent,
  TableCell,
} from "../../document";
import { safeHttpUrl } from "../../poc-01/udm";

export type PdfPaperSize = "A4" | "Letter";
export type PdfOrientation = "portrait" | "landscape";

export type PdfPrintOptions = {
  paperSize: PdfPaperSize;
  orientation: PdfOrientation;
  marginMm: number;
  includeMetadataHeader: boolean;
};

export type PdfReconstructOptions = Partial<PdfPrintOptions> & {
  signal?: AbortSignal;
  resolveAssetSrc?: (
    assetId: string,
    ref: Readonly<AssetReference>,
  ) => string | undefined;
};

export type PdfReconstructionResult = {
  html: string;
  bodyHtml: string;
  css: string;
  options: PdfPrintOptions;
  diagnostics: Diagnostic[];
  coverage: CoverageStatus;
  hasWarnings: boolean;
  referencedAssetIds: string[];
};

const ALLOWED_ASSET_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/avif",
  "image/bmp",
  "image/svg+xml",
]);

const MARK_TAGS: Readonly<Record<Mark, string>> = {
  bold: "strong",
  italic: "em",
  underline: "u",
  strike: "del",
  sup: "sup",
  sub: "sub",
};

const ROLE_LABELS: Readonly<Record<"user" | "assistant" | "other", string>> = {
  user: "User",
  assistant: "Assistant",
  other: "Other",
};

const SAFE_LANG_RE = /^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/iu;
const SAFE_DIRS = new Set(["ltr", "rtl", "auto"]);

const SAFE_MATHML_TAGS = new Set([
  "math",
  "semantics",
  "mrow",
  "mfrac",
  "mi",
  "mn",
  "mo",
  "mtext",
  "mspace",
  "msqrt",
  "mroot",
  "msup",
  "msub",
  "msubsup",
  "mover",
  "munder",
  "munderover",
  "mtable",
  "mtr",
  "mtd",
  "mfenced",
  "mstyle",
  "mpadded",
  "menclose",
  "mmultiscripts",
  "mprescripts",
  "none",
]);

const SAFE_MATHML_ATTRS = new Set([
  "xmlns",
  "display",
  "mathvariant",
  "fence",
  "stretchy",
  "separator",
  "lspace",
  "rspace",
  "columnalign",
  "rowalign",
  "columnspan",
  "rowspan",
  "accent",
  "accentunder",
  "displaystyle",
  "scriptlevel",
  "linethickness",
  "width",
  "height",
  "depth",
  "notation",
  "open",
  "close",
  "separators",
]);

const SAFE_MATHML_ATTR_VAL = /^[a-zA-Z0-9._%+: /\-(),[\]{}|]+$/u;
const SAFE_ENTITY_RE =
  /&(?:lt|gt|amp|quot|apos|#[0-9]{1,7}|#x[0-9a-fA-F]{1,6});/gu;

export function normalizePdfPrintOptions(
  raw: Partial<PdfPrintOptions> = {},
): PdfPrintOptions {
  const paperSize: PdfPaperSize = raw.paperSize === "Letter" ? "Letter" : "A4";
  const orientation: PdfOrientation =
    raw.orientation === "landscape" ? "landscape" : "portrait";
  const parsedMargin =
    typeof raw.marginMm === "number" && Number.isFinite(raw.marginMm)
      ? Math.round(raw.marginMm)
      : 15;
  const marginMm = Math.min(40, Math.max(5, parsedMargin));
  const includeMetadataHeader = raw.includeMetadataHeader ?? true;
  return { paperSize, orientation, marginMm, includeMetadataHeader };
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function isSafeLocalAssetSrc(src: string): boolean {
  const trimmed = src.trim();
  if (!trimmed || /[\x00-\x1f\s]/u.test(trimmed)) return false;
  if (trimmed.startsWith("blob:")) {
    // Allow only browser-generated blob: URLs (never remote http(s) or active schemes).
    try {
      const inner = new URL(trimmed.slice("blob:".length));
      return (
        inner.protocol === "chrome-extension:" ||
        inner.protocol === "https:" ||
        inner.protocol === "http:" ||
        trimmed.startsWith("blob:null/")
      );
    } catch {
      return false;
    }
  }
  if (
    trimmed.includes(":") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/") ||
    trimmed.includes("..") ||
    trimmed.includes("\\")
  ) {
    return false;
  }
  return /^[a-zA-Z0-9._/-]+$/u.test(trimmed);
}

const SAFE_ANNOTATION_ENCODING_RE = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/iu;

/**
 * Strict allowlisted presentation MathML validator and normalizer.
 * Rejects scripts, handlers, external URLs, styles, entities, annotation-xml, and malformed nesting.
 * Safely strips plain-text <annotation> siblings inside <semantics> so valid presentation MathML renders natively.
 */
export function sanitizePresentationMathML(markup: string): string | null {
  const trimmed = markup.trim();
  if (
    !trimmed ||
    trimmed.length > 16_384 ||
    !/^<math(?:\s[^<>]*)?>/iu.test(trimmed) ||
    !/<\/math>$/iu.test(trimmed)
  ) {
    return null;
  }
  if (
    /<!--|<!DOCTYPE|<!\[CDATA\[|<\?/iu.test(trimmed) ||
    /\bon[a-z]+\s*=/iu.test(trimmed) ||
    /javascript:|vbscript:|data\s*:/iu.test(trimmed)
  ) {
    return null;
  }

  const tokens = trimmed.match(/<[^<>]*>|[^<>]+|[<>]/gu);
  if (!tokens) return null;

  const stack: string[] = [];
  const semanticsHasPresentation: boolean[] = [];
  let mathHasPresentation = false;
  let inAnnotation = false;
  const out: string[] = [];
  let tagCount = 0;

  for (const token of tokens) {
    if (token === "<" || token === ">") return null;
    if (token.startsWith("<")) {
      if (++tagCount > 1_024) return null;
      const closeMatch = /^<\/([a-zA-Z][a-zA-Z0-9-]*)\s*>$/u.exec(token);
      if (closeMatch) {
        const name = closeMatch[1]!.toLowerCase();
        if (inAnnotation) {
          if (name !== "annotation") return null;
          inAnnotation = false;
          continue;
        }
        const top = stack.pop();
        if (top !== name) return null;
        if (name === "semantics") {
          const hadPres = semanticsHasPresentation.pop();
          if (!hadPres) return null;
        }
        out.push(`</${name}>`);
        continue;
      }

      if (inAnnotation) {
        // Nested elements inside <annotation> (including nested <annotation> or HTML) are forbidden.
        return null;
      }

      const openMatch =
        /^<([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*)?)(\/?)>$/u.exec(token);
      if (!openMatch) return null;
      const name = openMatch[1]!.toLowerCase();
      const rawAttrs = openMatch[2] ?? "";
      const selfClosing = openMatch[3] === "/";

      if (name === "annotation") {
        // Only permitted as a direct child of <semantics>; stripped from rendered output.
        if (stack[stack.length - 1] !== "semantics") return null;
        let cursor = rawAttrs.trim();
        while (cursor.length > 0) {
          const attrMatch =
            /^([a-zA-Z][a-zA-Z0-9:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')\s*/u.exec(
              cursor,
            );
          if (!attrMatch) return null;
          const attrName = attrMatch[1]!.toLowerCase();
          const attrVal = (attrMatch[2] ?? attrMatch[3] ?? "").trim();
          if (
            attrName !== "encoding" ||
            !SAFE_ANNOTATION_ENCODING_RE.test(attrVal)
          ) {
            return null;
          }
          cursor = cursor.slice(attrMatch[0].length);
        }
        if (!selfClosing) {
          inAnnotation = true;
        }
        continue;
      }

      if (!SAFE_MATHML_TAGS.has(name)) return null;
      if (stack.length === 0 && name !== "math") return null;
      if (stack.length > 32) return null;

      if (stack[stack.length - 1] === "semantics") {
        semanticsHasPresentation[semanticsHasPresentation.length - 1] = true;
      }
      if (name !== "math" && name !== "semantics") {
        mathHasPresentation = true;
      }

      const attrParts: string[] = [];
      let cursor = rawAttrs.trim();
      while (cursor.length > 0) {
        const attrMatch =
          /^([a-zA-Z][a-zA-Z0-9:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')\s*/u.exec(
            cursor,
          );
        if (!attrMatch) return null;
        const attrName = attrMatch[1]!.toLowerCase();
        const attrVal = (attrMatch[2] ?? attrMatch[3] ?? "").trim();
        if (!SAFE_MATHML_ATTRS.has(attrName)) return null;
        if (attrName === "xmlns") {
          if (attrVal !== "http://www.w3.org/1998/Math/MathML") return null;
        } else if (attrName === "display") {
          if (attrVal !== "block" && attrVal !== "inline") return null;
        } else if (!attrVal || !SAFE_MATHML_ATTR_VAL.test(attrVal)) {
          return null;
        }
        attrParts.push(`${attrName}="${escapeHtml(attrVal)}"`);
        cursor = cursor.slice(attrMatch[0].length);
      }

      const attrString = attrParts.length ? ` ${attrParts.join(" ")}` : "";
      if (selfClosing) {
        out.push(`<${name}${attrString} />`);
      } else {
        stack.push(name);
        if (name === "semantics") {
          semanticsHasPresentation.push(false);
        }
        out.push(`<${name}${attrString}>`);
      }
    } else {
      if (inAnnotation) {
        const withoutSafeEntities = token.replace(SAFE_ENTITY_RE, "");
        if (/[<>]/u.test(withoutSafeEntities)) return null;
        continue;
      }
      if (stack.length === 0 && token.trim()) return null;
      // Validate any entity references in text nodes; escape bare ampersands safely.
      const withoutSafeEntities = token.replace(SAFE_ENTITY_RE, "");
      if (/[<>]/u.test(withoutSafeEntities)) return null;
      // Re-escape only bare '&' not part of an allowed XML entity.
      const safeText = token
        .replace(
          /&(?!(?:lt|gt|amp|quot|apos|#[0-9]{1,7}|#x[0-9a-fA-F]{1,6});)/gu,
          "&amp;",
        )
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;");
      out.push(safeText);
    }
  }

  if (
    inAnnotation ||
    stack.length !== 0 ||
    !mathHasPresentation ||
    out.length === 0
  )
    return null;
  return out.join("");
}

function langDirAttrs(lang?: string, dir?: string): string {
  const parts: string[] = [];
  if (lang && SAFE_LANG_RE.test(lang)) {
    parts.push(`lang="${escapeHtml(lang)}"`);
  }
  if (dir && SAFE_DIRS.has(dir)) {
    parts.push(`dir="${dir}"`);
  }
  return parts.length ? ` ${parts.join(" ")}` : "";
}

function wrapMarks(content: string, marks?: readonly Mark[]): string {
  if (!marks?.length || !content) return content;
  let wrapped = content;
  for (let i = marks.length - 1; i >= 0; i--) {
    const tag = MARK_TAGS[marks[i]!];
    wrapped = `<${tag}>${wrapped}</${tag}>`;
  }
  return wrapped;
}

export function buildPdfPrintCss(options: PdfPrintOptions): string {
  const pageSize =
    options.orientation === "landscape"
      ? `${options.paperSize} landscape`
      : options.paperSize;
  const dims =
    options.paperSize === "Letter"
      ? ([215.9, 279.4] as const)
      : ([210, 297] as const);
  const contentWidthMm =
    (options.orientation === "portrait" ? dims[0] : dims[1]) -
    2 * options.marginMm;

  return `@page {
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
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  font-size: 10.5pt;
  line-height: 1.55;
}
.pdf-document {
  max-width: ${contentWidthMm}mm;
  margin: 0 auto;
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
  margin: 0 0 6pt 0;
  font-size: 16pt;
  line-height: 1.25;
  color: #0f172a;
}
.pdf-generated-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6pt 12pt;
}
.pdf-message {
  margin: 0 0 14pt 0;
  padding: 0 0 10pt 0;
  border-bottom: 1px solid #e2e8f0;
}
.pdf-message:last-child {
  border-bottom: none;
}
.pdf-speaker-label {
  display: inline-block;
  font-size: 9pt;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  padding: 2pt 6pt;
  margin: 0 0 6pt 0;
  border-radius: 3pt;
  break-after: avoid;
  page-break-after: avoid;
}
.pdf-role-user > .pdf-speaker-label {
  background: #e0f2fe;
  color: #0369a1;
}
.pdf-role-assistant > .pdf-speaker-label {
  background: #f1f5f9;
  color: #1e293b;
}
.pdf-role-other > .pdf-speaker-label {
  background: #f3f4f6;
  color: #374151;
}
.pdf-timestamp {
  font-weight: 400;
  text-transform: none;
  letter-spacing: 0;
  margin-left: 6pt;
  color: #64748b;
}
.pdf-heading {
  margin: 12pt 0 6pt 0;
  line-height: 1.3;
  color: #0f172a;
  break-after: avoid;
  page-break-after: avoid;
}
.pdf-paragraph {
  margin: 0 0 8pt 0;
  overflow-wrap: break-word;
}
.pdf-blockquote {
  margin: 8pt 0;
  padding: 4pt 0 4pt 10pt;
  border-left: 3px solid #94a3b8;
  color: #334155;
}
.pdf-hr {
  border: 0;
  border-top: 1px solid #cbd5e1;
  margin: 12pt 0;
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
  tab-size: 4;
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
.pdf-table thead {
  display: table-header-group;
}
.pdf-table tr {
  break-inside: avoid;
  page-break-inside: avoid;
}
.pdf-figure {
  margin: 10pt 0;
}
.pdf-image {
  display: block;
  max-width: 100%;
  height: auto;
  object-fit: contain;
}
.pdf-svg-diagram {
  width: 100%;
  max-width: 100%;
  max-height: 220mm;
  height: auto;
  object-fit: contain;
}
.pdf-inline-image {
  display: inline-block;
  max-width: 100%;
  height: auto;
  vertical-align: middle;
}
.pdf-figure figcaption {
  font-size: 9pt;
  color: #475569;
  margin-top: 4pt;
}
.pdf-equation {
  margin: 10pt 0;
  padding: 4pt 0;
  text-align: center;
  overflow-wrap: anywhere;
}
.pdf-math-native {
  font-size: 12pt;
  line-height: 1.7;
}
.pdf-math-inline {
  display: inline-block;
  vertical-align: baseline;
}
.pdf-math-fallback {
  font-family: Consolas, "Courier New", monospace;
  font-size: 9.5pt;
  background: #fffbeb;
  border: 1px dashed #b45309;
  color: #78350f;
  padding: 2pt 5pt;
  border-radius: 2pt;
}
.pdf-equation.pdf-math-fallback {
  display: block;
  text-align: left;
  padding: 6pt 8pt;
  white-space: pre-wrap;
}
.pdf-placeholder {
  margin: 8pt 0;
  padding: 6pt 8pt;
  border: 1px dashed #b45309;
  background: #fffbeb;
  color: #78350f;
  font-size: 9.5pt;
  overflow-wrap: anywhere;
}
.pdf-citation {
  font-size: 0.9em;
}
a {
  color: #1d4ed8;
  text-decoration: underline;
  overflow-wrap: anywhere;
}
@media print {
  .pdf-no-print {
    display: none !important;
  }
  .pdf-document {
    max-width: 100%;
  }
}`;
}

export async function reconstructDocumentToPrintHtml(
  reader: DocumentReader,
  rawOptions: PdfReconstructOptions = {},
): Promise<PdfReconstructionResult> {
  const options = normalizePdfPrintOptions(rawOptions);
  const signal = rawOptions.signal;
  const resolveAssetSrc = rawOptions.resolveAssetSrc;

  const diagnostics: Diagnostic[] = reader.diagnostics.map((d) => ({ ...d }));
  const seenDiag = new Set(
    diagnostics.map((d) => `${d.code}:${d.blockId ?? ""}:${d.message}`),
  );
  function warn(code: string, message: string, blockId?: string) {
    const key = `${code}:${blockId ?? ""}:${message}`;
    if (seenDiag.has(key)) return;
    seenDiag.add(key);
    diagnostics.push({
      code,
      severity: "warning",
      ...(blockId ? { blockId } : {}),
      message,
    });
  }

  const assetRefsById = new Map(reader.assets.map((ref) => [ref.id, ref]));
  const referencedAssetIds = new Set<string>();

  function renderAssetImage(
    assetId: string,
    alt: string | undefined,
    blockId: string,
    inline: boolean,
  ): string {
    const ref = assetRefsById.get(assetId);
    if (!ref || !ALLOWED_ASSET_MIMES.has(ref.mime)) {
      warn(
        "pdf-asset-unavailable",
        "Referenced image asset is unavailable or has an unsupported MIME type for PDF print.",
        blockId,
      );
      const label = alt ? `Unavailable image: ${alt}` : "Unavailable image";
      return inline
        ? `<span class="pdf-placeholder" data-generated="true">[${escapeHtml(label)}]</span>`
        : `<div class="pdf-placeholder" data-generated="true">${escapeHtml(label)}</div>`;
    }

    const src = resolveAssetSrc?.(assetId, ref);
    if (!src || !isSafeLocalAssetSrc(src)) {
      warn(
        "pdf-asset-unavailable",
        "Local image resource could not be resolved safely for PDF print; placeholder emitted.",
        blockId,
      );
      const label = alt ? `Unavailable image: ${alt}` : "Unavailable image";
      return inline
        ? `<span class="pdf-placeholder" data-generated="true">[${escapeHtml(label)}]</span>`
        : `<div class="pdf-placeholder" data-generated="true">${escapeHtml(label)}</div>`;
    }

    referencedAssetIds.add(assetId);
    const isBlockDiagram =
      !inline &&
      ref.kind === "svg" &&
      ((ref.width ?? 0) >= 120 ||
        (ref.height ?? 0) >= 80 ||
        (ref.width === undefined && ref.height === undefined));
    const cls = inline
      ? "pdf-inline-image"
      : isBlockDiagram
        ? "pdf-image pdf-svg-diagram"
        : "pdf-image";
    const dims =
      ref.width && ref.height
        ? ` width="${ref.width}" height="${ref.height}"`
        : "";
    return `<img class="${cls}" src="${escapeHtml(src)}" alt="${escapeHtml(alt ?? "")}"${dims} />`;
  }

  function renderMath(
    math: Readonly<MathContent>,
    blockId: string,
    display: boolean,
  ): string {
    const tag = display ? "div" : "span";
    const baseCls = display ? "pdf-equation" : "pdf-math-inline";

    if (math.sourceKind === "mathml" && math.originalMathml) {
      const safe = sanitizePresentationMathML(math.originalMathml);
      if (safe) {
        return `<${tag} class="${baseCls} pdf-math-native" data-math-kind="mathml">${safe}</${tag}>`;
      }
      warn(
        "pdf-unsafe-mathml",
        "Unsafe or malformed MathML was rejected during PDF reconstruction; inert source text preserved.",
        blockId,
      );
      return `<${tag} class="${baseCls} pdf-math-fallback" data-generated="true">${escapeHtml(math.originalMathml)}</${tag}>`;
    }

    if (math.sourceKind === "latex" && math.originalLatex) {
      if (math.derivedMathml) {
        const safeDerived = sanitizePresentationMathML(math.derivedMathml);
        if (safeDerived) {
          return `<${tag} class="${baseCls} pdf-math-native" data-math-kind="latex-mathml" data-math-source="${escapeHtml(math.originalLatex)}">${safeDerived}</${tag}>`;
        }
      }
      warn(
        "pdf-latex-fallback",
        "LaTeX equation without safely renderable MathML rendered as verbatim LaTeX source fallback in M4-01.",
        blockId,
      );
      return `<${tag} class="${baseCls} pdf-math-fallback" data-math-kind="latex-fallback">${escapeHtml(math.originalLatex)}</${tag}>`;
    }

    if (math.fallbackAssetId) {
      warn(
        "pdf-math-visual-fallback",
        "Original mathematical source was unavailable; visual fallback used.",
        blockId,
      );
      return renderAssetImage(
        math.fallbackAssetId,
        "Mathematical equation",
        blockId,
        !display,
      );
    }

    if (math.derivedMathml) {
      const safeDerived = sanitizePresentationMathML(math.derivedMathml);
      if (safeDerived) {
        warn(
          "pdf-math-unavailable",
          "Original mathematical source was unavailable; validated derived MathML rendered.",
          blockId,
        );
        return `<${tag} class="${baseCls} pdf-math-native" data-math-kind="derived-mathml">${safeDerived}</${tag}>`;
      }
    }

    warn(
      "pdf-math-unavailable",
      "Original mathematical source was unavailable for PDF export.",
      blockId,
    );
    return `<${tag} class="${baseCls} pdf-math-fallback" data-generated="true">[Unavailable equation]</${tag}>`;
  }

  function renderInlines(items: readonly Inline[], blockId: string): string {
    return items
      .map((item): string => {
        switch (item.type) {
          case "text": {
            const escaped = escapeHtml(item.value);
            const marked = wrapMarks(escaped, item.marks);
            const attrs = langDirAttrs(item.lang, item.dir);
            return attrs ? `<span${attrs}>${marked}</span>` : marked;
          }
          case "inline-code":
            return wrapMarks(
              `<code class="pdf-inline-code">${escapeHtml(item.value)}</code>`,
              item.marks,
            );
          case "break":
            return "<br />";
          case "link": {
            const label = renderInlines(item.children, blockId);
            if (!safeHttpUrl(item.href)) {
              warn(
                "pdf-unsafe-link",
                "Unsafe hyperlink destination omitted during PDF reconstruction; label preserved.",
                blockId,
              );
              return wrapMarks(label, item.marks);
            }
            return wrapMarks(
              `<a href="${escapeHtml(item.href)}" rel="noopener noreferrer">${label}</a>`,
              item.marks,
            );
          }
          case "citation": {
            const label = escapeHtml(item.label);
            if (item.href && safeHttpUrl(item.href)) {
              return `<a class="pdf-citation" href="${escapeHtml(item.href)}" rel="noopener noreferrer">${label}</a>`;
            }
            if (item.href) {
              warn(
                "pdf-unsafe-link",
                "Unsafe citation destination omitted during PDF reconstruction; label preserved.",
                blockId,
              );
            }
            return `<span class="pdf-citation">${label}</span>`;
          }
          case "inline-math":
            return wrapMarks(renderMath(item.math, blockId, false), item.marks);
          case "inline-image":
            return renderAssetImage(item.assetId, item.alt, blockId, true);
        }
      })
      .join("");
  }

  function renderTableCell(cell: Readonly<TableCell>): string {
    const tag = cell.header ? "th" : "td";
    const colSpan =
      cell.colSpan && cell.colSpan > 1 ? ` colspan="${cell.colSpan}"` : "";
    const rowSpan =
      cell.rowSpan && cell.rowSpan > 1 ? ` rowspan="${cell.rowSpan}"` : "";
    const body = cell.children.map((child) => renderBlock(child)).join("\n");
    return `<${tag}${colSpan}${rowSpan}>${body}</${tag}>`;
  }

  function renderBlock(block: Readonly<Block>): string {
    signal?.throwIfAborted();
    const attrs = `data-block-id="${escapeHtml(block.id)}" data-source-order="${block.provenance.sourceOrder}"${langDirAttrs(block.lang, block.dir)}`;

    switch (block.type) {
      case "heading": {
        const tag = `h${block.level}`;
        return `<${tag} class="pdf-heading" ${attrs}>${renderInlines(block.children, block.id)}</${tag}>`;
      }
      case "paragraph":
        return `<p class="pdf-paragraph" ${attrs}>${renderInlines(block.children, block.id)}</p>`;
      case "code": {
        const langAttr = block.language
          ? ` data-language="${escapeHtml(block.language)}"`
          : "";
        return `<pre class="pdf-code" ${attrs}${langAttr}><code>${escapeHtml(block.value).replaceAll("\r", "&#13;")}</code></pre>`;
      }
      case "equation":
        return renderMath(block.math, block.id, true);
      case "image": {
        const imgHtml = renderAssetImage(
          block.assetId,
          block.alt,
          block.id,
          false,
        );
        if (block.caption?.length) {
          return `<figure class="pdf-figure" ${attrs}>${imgHtml}<figcaption>${renderInlines(block.caption, block.id)}</figcaption></figure>`;
        }
        return `<figure class="pdf-figure" ${attrs}>${imgHtml}</figure>`;
      }
      case "figure": {
        const inner = block.children.map((c) => renderBlock(c)).join("\n");
        const cap = block.caption?.length
          ? `<figcaption>${renderInlines(block.caption, block.id)}</figcaption>`
          : "";
        return `<figure class="pdf-figure" ${attrs}>${inner}${cap}</figure>`;
      }
      case "blockquote":
        return `<blockquote class="pdf-blockquote" ${attrs}>${block.children.map((c) => renderBlock(c)).join("\n")}</blockquote>`;
      case "list": {
        const tag = block.ordered ? "ol" : "ul";
        const start =
          block.ordered && block.start !== undefined && block.start !== 1
            ? ` start="${block.start}"`
            : "";
        const items = block.items
          .map(
            (children) =>
              `<li>${children.map((c) => renderBlock(c)).join("\n")}</li>`,
          )
          .join("\n");
        return `<${tag} class="pdf-list" ${attrs}${start}>\n${items}\n</${tag}>`;
      }
      case "table": {
        const caption = block.caption?.length
          ? `<caption>${renderInlines(block.caption, block.id)}</caption>`
          : "";
        let headerRowCount = 0;
        while (
          headerRowCount < block.rows.length &&
          block.rows[headerRowCount]!.length > 0 &&
          block.rows[headerRowCount]!.every((cell) => cell.header === true)
        ) {
          headerRowCount++;
        }
        const canSplitThead =
          headerRowCount > 0 &&
          headerRowCount < block.rows.length &&
          block.rows
            .slice(0, headerRowCount)
            .every((row, rowIdx) =>
              row.every(
                (cell) => rowIdx + (cell.rowSpan ?? 1) <= headerRowCount,
              ),
            );
        const renderRow = (row: readonly TableCell[]) =>
          `<tr>${row.map((cell) => renderTableCell(cell)).join("")}</tr>`;
        if (canSplitThead) {
          const headRows = block.rows
            .slice(0, headerRowCount)
            .map(renderRow)
            .join("\n");
          const bodyRows = block.rows
            .slice(headerRowCount)
            .map(renderRow)
            .join("\n");
          return `<div class="pdf-table-wrap" ${attrs}><table class="pdf-table">${caption}<thead>\n${headRows}\n</thead>\n<tbody>\n${bodyRows}\n</tbody></table></div>`;
        }
        const rows = block.rows.map(renderRow).join("\n");
        return `<div class="pdf-table-wrap" ${attrs}><table class="pdf-table">${caption}<tbody>\n${rows}\n</tbody></table></div>`;
      }
      case "horizontal-rule":
        return `<hr class="pdf-hr" ${attrs} />`;
      case "conversation-message": {
        const roleLabel = ROLE_LABELS[block.role];
        const ts = block.sourceTimestamp
          ? `<span class="pdf-timestamp">${escapeHtml(block.sourceTimestamp)}</span>`
          : "";
        const inner = block.children.map((c) => renderBlock(c)).join("\n");
        return `<section class="pdf-message pdf-role-${block.role}" ${attrs}><div class="pdf-speaker-label" data-generated="true">${roleLabel}${ts}</div>\n${inner}\n</section>`;
      }
      case "widget": {
        warn(
          "pdf-widget-fallback",
          "Interactive widget rendered using accessible text fallback in PDF.",
          block.id,
        );
        const inner = block.children.map((c) => renderBlock(c)).join("\n");
        return (
          inner ||
          `<div class="pdf-placeholder" data-generated="true" ${attrs}>Unsupported interactive widget</div>`
        );
      }
      case "unsupported": {
        warn(
          "pdf-unsupported-block",
          "Unsupported block represented as an explicit placeholder in PDF.",
          block.id,
        );
        const inert = block.inertText
          ? `<pre class="pdf-code"><code>${escapeHtml(block.inertText)}</code></pre>`
          : "";
        return `<div class="pdf-placeholder" data-generated="true" ${attrs}><strong>Unsupported content:</strong> ${escapeHtml(block.reason)}${inert}</div>`;
      }
    }
  }

  const renderedBlocks: string[] = [];
  for await (const block of reader.blocks()) {
    signal?.throwIfAborted();
    renderedBlocks.push(renderBlock(block));
  }

  const metaHeader = options.includeMetadataHeader
    ? (() => {
        const items: string[] = [
          `<span>Generated metadata (not part of source content)</span>`,
          `<span>Captured: ${escapeHtml(reader.header.metadata.capturedAt)}</span>`,
          `<span>Coverage: ${escapeHtml(reader.header.coverage)}</span>`,
        ];
        if (
          reader.header.source.safeUrl &&
          safeHttpUrl(reader.header.source.safeUrl)
        ) {
          items.push(
            `<span>Source: <a href="${escapeHtml(reader.header.source.safeUrl)}" rel="noopener noreferrer">${escapeHtml(reader.header.source.safeUrl)}</a></span>`,
          );
        }
        if (reader.header.coverage !== "known-complete") {
          items.push(
            `<span>Notice: Capture coverage is ${escapeHtml(reader.header.coverage)} (${escapeHtml(reader.header.stopReason)})</span>`,
          );
        }
        return `<header class="pdf-generated-header" data-generated="true"><h1>${escapeHtml(reader.header.metadata.title)}</h1><div class="pdf-generated-meta">${items.join("")}</div></header>`;
      })()
    : "";

  const docLangDir = langDirAttrs(
    reader.header.metadata.lang,
    reader.header.metadata.dir,
  );
  const bodyHtml = `<article class="pdf-document" data-schema-version="${escapeHtml(reader.header.schemaVersion)}" data-document-id="${escapeHtml(reader.header.id)}"${docLangDir}>\n${metaHeader}\n<main data-source-content="true">\n${renderedBlocks.join("\n")}\n</main>\n</article>`;
  const css = buildPdfPrintCss(options);
  const html = `<!doctype html>\n<html${docLangDir || ' lang="en"'}>\n<head>\n<meta charset="utf-8" />\n<meta name="viewport" content="width=device-width, initial-scale=1" />\n<title>${escapeHtml(reader.header.metadata.title)}</title>\n<style>\n${css}\n</style>\n</head>\n<body>\n${bodyHtml}\n</body>\n</html>\n`;

  return {
    html,
    bodyHtml,
    css,
    options,
    diagnostics,
    coverage: reader.header.coverage,
    hasWarnings: diagnostics.some(
      (d) => d.severity === "warning" || d.severity === "error",
    ),
    referencedAssetIds: [...referencedAssetIds],
  };
}
