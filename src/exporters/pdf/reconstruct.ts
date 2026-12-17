import {
  assertStrictModeAllowed,
  createStatisticsAccumulator,
  summarizeWarnings,
  type AssetReference,
  type Block,
  type CoverageStatus,
  type Diagnostic,
  type DocumentReader,
  type DocumentStatistics,
  type Inline,
  type Mark,
  type MathContent,
  type TableCell,
  type WarningSummary,
} from "../../document";
import { safeHttpUrl } from "../../poc-01/udm";
import {
  createKatexRenderBudget,
  renderLatexToSafeMathML,
} from "./math-render";
import { adaptSvgForPdfTheme } from "./svg-theme";

export type PdfPaperSize = "A4" | "A3" | "Letter";
export type PdfOrientation = "portrait" | "landscape";
export type PdfTheme = "light" | "dark";
export type PdfFontFamily = "system" | "sans" | "serif" | "mono";

export const PDF_FONT_SIZE_OPTIONS = [9, 10.5, 12, 14] as const;

const PDF_FONT_STACKS: Readonly<Record<PdfFontFamily, string>> = {
  system: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  sans: '"Segoe UI", Arial, "Helvetica Neue", Helvetica, sans-serif',
  serif: 'Georgia, Cambria, "Times New Roman", Times, serif',
  mono: 'Consolas, "Cascadia Mono", "Courier New", ui-monospace, monospace',
};

const WINDOWS_RESERVED_FILENAMES = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  "com1",
  "com2",
  "com3",
  "com4",
  "com5",
  "com6",
  "com7",
  "com8",
  "com9",
  "lpt1",
  "lpt2",
  "lpt3",
  "lpt4",
  "lpt5",
  "lpt6",
  "lpt7",
  "lpt8",
  "lpt9",
]);

export type PdfPrintOptions = {
  paperSize: PdfPaperSize;
  orientation: PdfOrientation;
  marginMm: number;
  includeMetadataHeader: boolean;
  theme: PdfTheme;
  fontFamily: PdfFontFamily;
  fontSizePt: number;
};

export type PdfReconstructOptions = Partial<PdfPrintOptions> & {
  signal?: AbortSignal;
  strictMode?: boolean;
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
  warningSummary: WarningSummary;
  statistics: DocumentStatistics;
  coverage: CoverageStatus;
  hasWarnings: boolean;
  referencedAssetIds: string[];
  adaptedSvgs: Readonly<Record<string, string>>;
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
  "mphantom",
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
  "rowspacing",
  "columnspacing",
  "rowlines",
  "columnlines",
  "equalrows",
  "equalcolumns",
  "frame",
  "framespacing",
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
  "symmetric",
  "maxsize",
  "minsize",
  "movablelimits",
  "form",
  "largeop",
]);

const SAFE_MATHML_ATTR_VAL = /^[a-zA-Z0-9._%+: /\-(),[\]{}|]+$/u;
const SAFE_ENTITY_RE =
  /&(?:lt|gt|amp|quot|apos|#[0-9]{1,7}|#x[0-9a-fA-F]{1,6});/gu;

export function normalizePdfPrintOptions(
  raw: Partial<PdfPrintOptions> = {},
): PdfPrintOptions {
  const paperSize: PdfPaperSize =
    raw.paperSize === "A3"
      ? "A3"
      : raw.paperSize === "Letter"
        ? "Letter"
        : "A4";
  const orientation: PdfOrientation =
    raw.orientation === "landscape" ? "landscape" : "portrait";
  const parsedMargin =
    typeof raw.marginMm === "number" && Number.isFinite(raw.marginMm)
      ? Math.round(raw.marginMm)
      : 15;
  const marginMm = Math.min(40, Math.max(5, parsedMargin));
  const includeMetadataHeader = raw.includeMetadataHeader ?? true;
  const theme: PdfTheme = raw.theme === "dark" ? "dark" : "light";
  const fontFamily: PdfFontFamily =
    raw.fontFamily === "sans" ||
    raw.fontFamily === "serif" ||
    raw.fontFamily === "mono"
      ? raw.fontFamily
      : "system";
  const parsedFontSize =
    typeof raw.fontSizePt === "number" && Number.isFinite(raw.fontSizePt)
      ? Math.round(raw.fontSizePt * 2) / 2
      : 10.5;
  const fontSizePt = Math.min(16, Math.max(8, parsedFontSize));
  return {
    paperSize,
    orientation,
    marginMm,
    includeMetadataHeader,
    theme,
    fontFamily,
    fontSizePt,
  };
}

export function buildSafePdfDocumentTitle(rawTitle: string): string {
  const withoutControls = rawTitle
    .replace(/[\x00-\x1f\x7f]/gu, " ")
    .replace(/[<>:"/\\|?*]/gu, " ")
    .replace(/\.{2,}/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/\.pdf$/iu, "")
    .replace(/^[.\s]+|[.\s]+$/gu, "")
    .slice(0, 120)
    .trim();
  if (!withoutControls) return "chatgpt-export";
  const baseLower = withoutControls.split(".")[0]?.toLowerCase() ?? "";
  if (WINDOWS_RESERVED_FILENAMES.has(baseLower)) {
    return `${withoutControls}-export`;
  }
  return withoutControls;
}

const TABLE_FONT_PT = 9.5;
const TABLE_INLINE_PADDING_PT = 6;

export function pdfContentDimensions({
  paperSize,
  orientation,
  marginMm,
}: PdfPrintOptions) {
  const [width, height] =
    paperSize === "A3"
      ? [297, 420]
      : paperSize === "Letter"
        ? [215.9, 279.4]
        : [210, 297];
  const landscape = orientation === "landscape";
  return {
    widthMm: (landscape ? height : width) - 2 * marginMm,
    heightMm: (landscape ? width : height) - 2 * marginMm,
  };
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

// Presentation MathML sanitizer bounds (ADR 086):
// - maxChars (100,000) aligns directly with UDM mathContentSchema.max(100_000).
// - maxTags (10,000) accommodates large valid matrices/derivations (e.g. 20x20
//   matrix = 60,282 chars / 6,462 tags) while rejecting tag-bomb payloads.
// - maxDepth (32) preserves existing nesting protection aligned with math.ts.
export const MATHML_SANITIZER_LIMITS = {
  maxChars: 100_000,
  maxTags: 10_000,
  maxDepth: 32,
} as const;

/**
 * Strict allowlisted presentation MathML validator and normalizer.
 * Rejects scripts, handlers, external URLs, styles, entities, annotation-xml, and malformed nesting.
 * Safely strips plain-text <annotation> siblings inside <semantics> so valid presentation MathML renders natively.
 */
export function sanitizePresentationMathML(markup: string): string | null {
  const trimmed = markup.trim();
  if (
    !trimmed ||
    trimmed.length > MATHML_SANITIZER_LIMITS.maxChars ||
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
      if (++tagCount > MATHML_SANITIZER_LIMITS.maxTags) return null;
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
        /^<([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*?)?)(\/?)>$/u.exec(token);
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
      if (stack.length > MATHML_SANITIZER_LIMITS.maxDepth) return null;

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
  // Chromium needs explicit stretching for vertical fences emitted around a matrix.
  return out
    .join("")
    .replace(
      /<mo fence="true">[∣|]<\/mo>(?=<mtable[\s>])|(?<=<\/mtable>)<mo fence="true">[∣|]<\/mo>/gu,
      (fence) =>
        fence.replace('<mo fence="true">', '<mo fence="true" stretchy="true">'),
    );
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
  const isDark = options.theme === "dark";
  const pageSize =
    options.orientation === "landscape"
      ? `${options.paperSize} landscape`
      : options.paperSize;
  const { widthMm: contentWidthMm, heightMm: contentHeightMm } =
    pdfContentDimensions(options);
  const figureMaxHeightMm = Math.min(
    220,
    Math.max(80, Math.floor(contentHeightMm - 18)),
  );

  const vars = isDark
    ? `:root {
  color-scheme: dark;
  --pdf-bg: #0f172a;
  --pdf-fg: #f1f5f9;
  --pdf-heading: #f8fafc;
  --pdf-muted: #94a3b8;
  --pdf-border: #334155;
  --pdf-border-strong: #475569;
  --pdf-role-user-bg: #0c4a6e;
  --pdf-role-user-fg: #bae6fd;
  --pdf-role-assistant-bg: #1e293b;
  --pdf-role-assistant-fg: #e2e8f0;
  --pdf-role-other-bg: #1f2937;
  --pdf-role-other-fg: #d1d5db;
  --pdf-quote-border: #64748b;
  --pdf-quote-fg: #cbd5e1;
  --pdf-inline-code-bg: #1e293b;
  --pdf-code-bg: #1e293b;
  --pdf-code-border: #334155;
  --pdf-table-border: #475569;
  --pdf-table-head-bg: #1e293b;
  --pdf-table-caption: #cbd5e1;
  --pdf-warn-bg: #422006;
  --pdf-warn-border: #f59e0b;
  --pdf-warn-fg: #fef3c7;
  --pdf-link: #60a5fa;
  --pdf-svg-surface-bg: #f8fafc;
  --pdf-svg-surface-border: #334155;
}`
    : `:root {
  color-scheme: light;
  --pdf-bg: #ffffff;
  --pdf-fg: #111827;
  --pdf-heading: #0f172a;
  --pdf-muted: #475569;
  --pdf-border: #e2e8f0;
  --pdf-border-strong: #cbd5e1;
  --pdf-role-user-bg: #e0f2fe;
  --pdf-role-user-fg: #0369a1;
  --pdf-role-assistant-bg: #f1f5f9;
  --pdf-role-assistant-fg: #1e293b;
  --pdf-role-other-bg: #f3f4f6;
  --pdf-role-other-fg: #374151;
  --pdf-quote-border: #94a3b8;
  --pdf-quote-fg: #334155;
  --pdf-inline-code-bg: #f1f5f9;
  --pdf-code-bg: #f8fafc;
  --pdf-code-border: #cbd5e1;
  --pdf-table-border: #94a3b8;
  --pdf-table-head-bg: #f1f5f9;
  --pdf-table-caption: #334155;
  --pdf-warn-bg: #fffbeb;
  --pdf-warn-border: #b45309;
  --pdf-warn-fg: #78350f;
  --pdf-link: #1d4ed8;
  --pdf-svg-surface-bg: transparent;
  --pdf-svg-surface-border: transparent;
}`;

  return `@page {
  size: ${pageSize};
  margin: ${options.marginMm}mm;
  background: ${isDark ? "#0f172a" : "#ffffff"};
}
${vars}
*, *::before, *::after {
  box-sizing: border-box;
}
html, body {
  margin: 0;
  padding: 0;
  background: var(--pdf-bg);
  color: var(--pdf-fg);
  font-family: ${PDF_FONT_STACKS[options.fontFamily]};
  font-size: ${options.fontSizePt}pt;
  line-height: 1.55;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.pdf-document {
  max-width: ${contentWidthMm}mm;
  margin: 0 auto;
  padding: 0;
  background: var(--pdf-bg);
  color: var(--pdf-fg);
}
.pdf-generated-header {
  border-bottom: 1.5px solid var(--pdf-border-strong);
  padding-bottom: 8pt;
  margin-bottom: 14pt;
  font-size: 9pt;
  color: var(--pdf-muted);
}
.pdf-generated-header h1 {
  margin: 0 0 6pt 0;
  font-size: 16pt;
  line-height: 1.25;
  color: var(--pdf-heading);
}
.pdf-generated-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6pt 12pt;
}
.pdf-message {
  margin: 0 0 12pt 0;
  padding: 0 0 8pt 0;
  border-bottom: 1px solid var(--pdf-border);
  break-inside: auto;
  page-break-inside: auto;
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
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.pdf-role-user > .pdf-speaker-label {
  background: var(--pdf-role-user-bg);
  color: var(--pdf-role-user-fg);
}
.pdf-role-assistant > .pdf-speaker-label {
  background: var(--pdf-role-assistant-bg);
  color: var(--pdf-role-assistant-fg);
}
.pdf-role-other > .pdf-speaker-label {
  background: var(--pdf-role-other-bg);
  color: var(--pdf-role-other-fg);
}
.pdf-timestamp {
  font-weight: 400;
  text-transform: none;
  letter-spacing: 0;
  margin-left: 6pt;
  color: var(--pdf-muted);
}
.pdf-heading {
  margin: 12pt 0 6pt 0;
  line-height: 1.3;
  color: var(--pdf-heading);
  break-after: avoid;
  page-break-after: avoid;
}
.pdf-paragraph {
  margin: 0 0 8pt 0;
  overflow-wrap: break-word;
  orphans: 2;
  widows: 2;
}
.pdf-list li > .pdf-paragraph:last-child,
.pdf-blockquote > .pdf-paragraph:last-child,
.pdf-table :is(th, td) > .pdf-paragraph:last-child {
  margin-bottom: 0;
}
.pdf-blockquote {
  margin: 8pt 0;
  padding: 4pt 0 4pt 10pt;
  border-left: 3px solid var(--pdf-quote-border);
  color: var(--pdf-quote-fg);
  break-inside: auto;
  page-break-inside: auto;
  orphans: 2;
  widows: 2;
}
.pdf-hr {
  border: 0;
  border-top: 1px solid var(--pdf-border-strong);
  margin: 12pt 0;
}
.pdf-inline-code {
  white-space: break-spaces;
  overflow-wrap: anywhere;
  font-family: Consolas, "Courier New", monospace;
  font-size: 0.92em;
  background: var(--pdf-inline-code-bg);
  color: var(--pdf-fg);
  padding: 1pt 3pt;
  border-radius: 2pt;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.pdf-code {
  font-family: Consolas, "Courier New", monospace;
  font-size: 9pt;
  line-height: 1.45;
  background: var(--pdf-code-bg);
  color: var(--pdf-fg);
  border: 1px solid var(--pdf-code-border);
  border-radius: 3pt;
  padding: 8pt;
  margin: 8pt 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  tab-size: 4;
  break-inside: auto;
  page-break-inside: auto;
  orphans: 2;
  widows: 2;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.pdf-list {
  margin: 6pt 0 10pt 0;
  padding-left: 18pt;
  break-inside: auto;
  page-break-inside: auto;
}
.pdf-list li {
  margin-bottom: 4pt;
  orphans: 2;
  widows: 2;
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
  font-size: ${TABLE_FONT_PT}pt;
}
.pdf-table caption {
  text-align: left;
  font-weight: 600;
  margin-bottom: 4pt;
  color: var(--pdf-table-caption);
  break-after: avoid;
  page-break-after: avoid;
}
.pdf-table th, .pdf-table td {
  border: 1px solid var(--pdf-table-border);
  padding: 4pt ${TABLE_INLINE_PADDING_PT}pt;
  text-align: left;
  vertical-align: top;
  overflow-wrap: anywhere;
}
.pdf-table[data-pdf-compact] > :is(thead, tbody) > tr > :is(th, td) {
  padding-inline: 2pt;
}
.pdf-table th {
  background: var(--pdf-table-head-bg);
  color: var(--pdf-heading);
  font-weight: 600;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.pdf-table thead {
  display: table-header-group;
}
.pdf-table tr {
  break-inside: avoid;
  page-break-inside: avoid;
}
@media print {
  .pdf-table > tbody > tr[data-pdf-oversized-row] {
    break-inside: auto;
    page-break-inside: auto;
  }
  .pdf-table:has(> tbody > tr[data-pdf-oversized-row]) > thead {
    break-after: avoid;
  }
  .pdf-table:has(> tbody > tr[data-pdf-oversized-row]) > thead > tr > :is(th, td),
  .pdf-table > tbody > tr[data-pdf-oversized-row] > :is(th, td) {
    padding-block: 2pt;
  }
}
.pdf-figure {
  margin: 10pt 0;
  break-inside: avoid;
  page-break-inside: avoid;
}
.pdf-image {
  display: block;
  max-width: 100%;
  max-height: ${figureMaxHeightMm}mm;
  height: auto;
  object-fit: contain;
}
.pdf-svg-diagram {
  width: 100%;
  max-width: 100%;
  max-height: ${figureMaxHeightMm}mm;
  height: auto;
  object-fit: contain;
}
.pdf-svg-light-surface {
  background: var(--pdf-svg-surface-bg);
  border: 1px solid var(--pdf-svg-surface-border);
  border-radius: 4pt;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.pdf-inline-image {
  display: inline-block;
  max-width: 100%;
  height: auto;
  vertical-align: middle;
}
.pdf-figure figcaption {
  font-size: 9pt;
  color: var(--pdf-muted);
  margin-top: 4pt;
  break-before: avoid;
  page-break-before: avoid;
}
.pdf-equation {
  margin: 10pt 0;
  padding: 4pt 0;
  text-align: center;
  overflow-wrap: anywhere;
  break-inside: avoid;
  page-break-inside: avoid;
}
.pdf-math-native {
  font-size: 11.5pt;
  line-height: 1.7;
  color: var(--pdf-fg);
}
.pdf-math-native math {
  font-family: "Cambria Math", "STIX Two Math", "Latin Modern Math", math, serif;
  max-width: 100%;
}
.pdf-table .pdf-math-native {
  font-size: 10pt;
  line-height: 1.5;
}
.pdf-math-inline {
  display: inline-block;
  vertical-align: baseline;
}
.pdf-math-fallback {
  font-family: Consolas, "Courier New", monospace;
  font-size: 9.5pt;
  background: var(--pdf-warn-bg);
  border: 1px dashed var(--pdf-warn-border);
  color: var(--pdf-warn-fg);
  padding: 2pt 5pt;
  border-radius: 2pt;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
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
  border: 1px dashed var(--pdf-warn-border);
  background: var(--pdf-warn-bg);
  color: var(--pdf-warn-fg);
  font-size: 9.5pt;
  overflow-wrap: anywhere;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.pdf-citation {
  font-size: 0.9em;
  padding: 0 1.5pt;
}
a {
  color: var(--pdf-link);
  text-decoration: underline;
  overflow-wrap: anywhere;
}
@media print {
  html, body {
    background: var(--pdf-bg);
    color: var(--pdf-fg);
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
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
  const printableWidthPt = (pdfContentDimensions(options).widthMm * 72) / 25.4;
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
  const svgLightSurfaceIds = new Set<string>();
  const adaptedSvgs: Record<string, string> = {};
  const katexBudget = createKatexRenderBudget();

  for (const ref of reader.assets) {
    signal?.throwIfAborted();
    if (ref.kind !== "svg" || ref.mime !== "image/svg+xml") continue;
    let blob: Blob | undefined;
    try {
      blob = await reader.getAsset(ref.id);
    } catch {
      blob = undefined;
    }
    if (!blob) {
      if (options.theme === "dark") {
        svgLightSurfaceIds.add(ref.id);
      }
      continue;
    }
    const rawSvg = await blob.text();
    const adapted = adaptSvgForPdfTheme(rawSvg, options.theme);
    adaptedSvgs[ref.id] = adapted.svgText;
    if (adapted.needsLightSurface) {
      svgLightSurfaceIds.add(ref.id);
    }
    if (adapted.fallbackReason) {
      warn("pdf-svg-theme-fallback", adapted.fallbackReason);
    }
  }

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
    const baseCls = inline
      ? "pdf-inline-image"
      : isBlockDiagram
        ? "pdf-image pdf-svg-diagram"
        : "pdf-image";
    const cls = svgLightSurfaceIds.has(assetId)
      ? `${baseCls} pdf-svg-light-surface`
      : baseCls;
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
      // Priority 2 (M4-02): Offline bounded KaTeX MathML fallback with strict sanitization.
      const katexOut = renderLatexToSafeMathML(
        math.originalLatex,
        display,
        sanitizePresentationMathML,
        katexBudget,
        signal,
      );
      if (katexOut.ok) {
        if (katexOut.unsupportedSymbol) {
          warn(
            "pdf-katex-nonstrict",
            "Offline KaTeX rendered an unrecognized symbol as text; mathematical presentation may differ from the source.",
            blockId,
          );
        }
        return `<${tag} class="${baseCls} pdf-math-native" data-math-kind="katex-mathml" data-math-source="${escapeHtml(math.originalLatex)}">${katexOut.mathml}</${tag}>`;
      }
      if (math.fallbackAssetId && !katexOut.budgetExceeded) {
        warn(
          "pdf-math-visual-fallback",
          "LaTeX equation could not be rendered as MathML; visual fallback used.",
          blockId,
        );
        return renderAssetImage(
          math.fallbackAssetId,
          "Mathematical equation",
          blockId,
          !display,
        );
      }
      warn("pdf-latex-fallback", katexOut.reason, blockId);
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

  function renderInlines(
    items: readonly Inline[],
    blockId: string,
    useParagraphAutoDirection = false,
  ): string {
    return items
      .map((item): string => {
        switch (item.type) {
          case "text": {
            const escaped = escapeHtml(item.value);
            const marked = wrapMarks(escaped, item.marks);
            const attrs = langDirAttrs(
              item.lang,
              useParagraphAutoDirection && item.dir === "auto"
                ? undefined
                : item.dir,
            );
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
      case "paragraph": {
        // A nested dir=auto hides its text from the paragraph's first-strong scan.
        const useParagraphAutoDirection =
          block.dir === "auto" && block.children.length === 1;
        return `<p class="pdf-paragraph" ${attrs}>${renderInlines(block.children, block.id, useParagraphAutoDirection)}</p>`;
      }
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
        // The first row has no incoming row spans, so its column spans determine grid width.
        const columns = block.rows[0]!.reduce(
          (count, cell) => count + (cell.colSpan ?? 1),
          0,
        );
        // Compact padding when the nominal cell text width would be less than 2.5 em.
        const compact =
          printableWidthPt / columns - 2 * TABLE_INLINE_PADDING_PT <
          2.5 * TABLE_FONT_PT
            ? ' data-pdf-compact=""'
            : "";
        const tableStart = `<div class="pdf-table-wrap" ${attrs}><table class="pdf-table"${compact}>`;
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
          return `${tableStart}${caption}<thead>\n${headRows}\n</thead>\n<tbody>\n${bodyRows}\n</tbody></table></div>`;
        }
        const rows = block.rows.map(renderRow).join("\n");
        return `${tableStart}${caption}<tbody>\n${rows}\n</tbody></table></div>`;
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

  const statsAcc = createStatisticsAccumulator();
  const renderedBlocks: string[] = [];
  for await (const block of reader.blocks()) {
    signal?.throwIfAborted();
    statsAcc.addBlock(block);
    renderedBlocks.push(renderBlock(block));
  }

  const warningSummary = summarizeWarnings(
    diagnostics,
    reader.header.coverage,
    reader.header.stopReason,
  );
  const statistics = statsAcc.finalize({
    assets: reader.assets,
    diagnostics,
    coverage: reader.header.coverage,
    scope: reader.header.source.scope,
    stopReason: reader.header.stopReason,
  });

  if (rawOptions.strictMode) {
    assertStrictModeAllowed({
      strictMode: true,
      sessionValid: true,
      coverage: reader.header.coverage,
      scope: reader.header.source.scope,
      stopReason: reader.header.stopReason,
      diagnostics,
    });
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
  const bodyHtml = `<article class="pdf-document pdf-theme-${options.theme}" data-theme="${options.theme}" data-schema-version="${escapeHtml(reader.header.schemaVersion)}" data-document-id="${escapeHtml(reader.header.id)}"${docLangDir}>\n${metaHeader}\n<main data-source-content="true">\n${renderedBlocks.join("\n")}\n</main>\n</article>`;
  const css = buildPdfPrintCss(options);
  const html = `<!doctype html>\n<html${docLangDir || ' lang="en"'}>\n<head>\n<meta charset="utf-8" />\n<meta name="viewport" content="width=device-width, initial-scale=1" />\n<title>${escapeHtml(reader.header.metadata.title)}</title>\n<style>\n${css}\n</style>\n</head>\n<body>\n${bodyHtml}\n</body>\n</html>\n`;

  return {
    html,
    bodyHtml,
    css,
    options,
    diagnostics,
    warningSummary,
    statistics,
    coverage: reader.header.coverage,
    hasWarnings: diagnostics.some(
      (d) => d.severity === "warning" || d.severity === "error",
    ),
    referencedAssetIds: [...referencedAssetIds],
    adaptedSvgs,
  };
}
