import {
  assertStrictModeAllowed,
  type Block,
  type CoverageStatus,
  type Diagnostic,
  type DocumentReader,
  type Inline,
  type Mark,
  type MathContent,
  type TableCell,
} from "../../document";
import { safeHttpUrl } from "../../poc-01/udm";

export type MarkdownAssetMode = "placeholder" | "local-files" | "online-links";

export type MarkdownExportOptions = {
  includeMetadataHeader?: boolean;
  signal?: AbortSignal;
  strictMode?: boolean;
  assetMode?: MarkdownAssetMode;
  assetDir?: string;
};

export type ExportedMarkdownAsset = {
  assetId: string;
  relativePath: string;
  mime: string;
  bytes: number;
  sha256?: string;
  blob: Blob;
};

export type MarkdownExportResult = {
  markdown: string;
  diagnostics: Diagnostic[];
  coverage: CoverageStatus;
  hasWarnings: boolean;
  assets: ExportedMarkdownAsset[];
};

const MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/bmp": "bmp",
  "image/svg+xml": "svg",
  "application/json": "json",
};

const RESERVED_WINDOWS_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/iu;

function sanitizePathSegment(raw: string, fallback: string): string {
  const cleaned = raw
    .replace(/[^a-zA-Z0-9._-]/gu, "-")
    .replace(/^\.+|\.+$/gu, "")
    .replace(/-+/gu, "-")
    .slice(0, 64);
  if (!cleaned || RESERVED_WINDOWS_NAME.test(cleaned)) {
    return fallback;
  }
  return cleaned;
}

function sanitizeAssetDir(raw?: string): { dir: string; sanitized: boolean } {
  if (raw === undefined) return { dir: "assets", sanitized: false };
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.includes("..") ||
    trimmed.includes("\\") ||
    trimmed.startsWith("/") ||
    /[\x00-\x1f]/u.test(trimmed)
  ) {
    return { dir: "assets", sanitized: true };
  }
  const segments = trimmed.split("/").filter(Boolean);
  if (!segments.length) return { dir: "assets", sanitized: true };
  const safeSegments = segments.map((seg, idx) =>
    sanitizePathSegment(seg, `dir-${idx + 1}`),
  );
  const dir = safeSegments.join("/");
  return { dir, sanitized: dir !== trimmed };
}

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

function escapeText(value: string): string {
  return value
    .replace(/[\\#*_~\x60[\]<>!|&$]/gu, "\\$&")
    .replace(/([0-9])([.)])(?= )/gu, "$1\\$2")
    .replace(/(^| )([-+=])(?= |$)/gu, "$1\\$2")
    .replace(/^( *)(-{2,})(?= *$)/u, "$1\\$2");
}

function longestRun(value: string, pattern: RegExp): number {
  return Math.max(0, ...(value.match(pattern) ?? []).map((run) => run.length));
}

function wrapMarks(content: string, marks?: readonly Mark[]): string {
  if (!marks?.length || !content) return content;
  const edges = /^( *)([\s\S]*?)( *)$/u.exec(content);
  const body = edges?.[2];
  if (!body) return content;
  let wrapped = body;
  for (let i = marks.length - 1; i >= 0; i--) {
    const tag = MARK_TAGS[marks[i]!];
    wrapped = `<${tag}>${wrapped}</${tag}>`;
  }
  return (edges?.[1] ?? "") + wrapped + (edges?.[3] ?? "");
}

function renderInlineCode(value: string, inTable: boolean): string {
  const delimiter = "\x60".repeat(longestRun(value, /\x60+/gu) + 1);
  const padding = /^\x60|\x60$|^ .* $/u.test(value) ? " " : "";
  const safe = inTable ? value.replaceAll("|", "\\|") : value;
  return delimiter + padding + safe + padding + delimiter;
}

function renderFencedBlock(value: string, language?: string): string {
  const fence = "\x60".repeat(Math.max(3, longestRun(value, /\x60+/gu) + 1));
  const safeLang =
    language && /^[a-z0-9+#._-]{1,32}$/iu.test(language) ? language : "";
  const separator = value && !value.endsWith("\n") ? "\n" : "";
  return `${fence}${safeLang}\n${value}${separator}${fence}`;
}

function hasLineBreak(value: string): boolean {
  return /[\r\n]/u.test(value);
}

function encodeDestination(href: string): string {
  return href
    .replaceAll("&", "&amp;")
    .replaceAll("|", "&#124;")
    .replaceAll("<", "%3C")
    .replaceAll(">", "%3E");
}

function canRenderInGfmCell(items: readonly Inline[]): boolean {
  for (const item of items) {
    switch (item.type) {
      case "text":
        if (hasLineBreak(item.value)) return false;
        break;
      case "inline-code":
        if (hasLineBreak(item.value)) return false;
        break;
      case "citation":
        if (hasLineBreak(item.label) || (item.href && hasLineBreak(item.href)))
          return false;
        break;
      case "inline-image":
        if (item.alt && hasLineBreak(item.alt)) return false;
        break;
      case "inline-math": {
        if (item.math.displayMode) return false;
        const sources = [
          item.math.originalLatex,
          item.math.originalMathml,
          item.math.derivedMathml,
        ];
        for (const src of sources) {
          if (src && (hasLineBreak(src) || src.includes("|"))) return false;
        }
        break;
      }
      case "link":
        if (hasLineBreak(item.href) || !canRenderInGfmCell(item.children)) {
          return false;
        }
        break;
      case "break":
        break;
    }
  }
  return true;
}

function isSimpleGfmTable(rows: readonly (readonly TableCell[])[]): boolean {
  if (rows.length === 0) return false;
  for (const row of rows) {
    if (row.length === 0) return false;
    for (const cell of row) {
      if ((cell.rowSpan ?? 1) > 1 || (cell.colSpan ?? 1) > 1) return false;
      if (cell.children.length !== 1) return false;
      const only = cell.children[0];
      if (!only || only.type !== "paragraph") return false;
      if (!canRenderInGfmCell(only.children)) return false;
    }
  }
  return true;
}

export async function serializeDocumentToMarkdown(
  reader: DocumentReader,
  options: MarkdownExportOptions = {},
): Promise<MarkdownExportResult> {
  const includeMetadataHeader = options.includeMetadataHeader ?? true;
  const signal = options.signal;
  const assetMode: MarkdownAssetMode = options.assetMode ?? "placeholder";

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

  const docLang = reader.header.metadata.lang?.toLowerCase();
  const docDir = reader.header.metadata.dir?.toLowerCase();
  function warnOmittedLangDir(
    lang: string | undefined,
    dir: string | undefined,
    blockId: string,
  ) {
    if (lang && (!docLang || lang.toLowerCase() !== docLang)) {
      warn(
        "markdown-language-omitted",
        "Explicit language metadata cannot be represented in Markdown; original Unicode text was preserved.",
        blockId,
      );
    }
    if (dir && (dir.toLowerCase() !== "ltr" || (docDir && docDir !== "ltr"))) {
      warn(
        "markdown-direction-omitted",
        "Explicit text directionality metadata cannot be represented in Markdown; reading order may require a bidi-aware viewer while original Unicode text was preserved.",
        blockId,
      );
    }
  }

  const assetRefsById = new Map(reader.assets.map((ref) => [ref.id, ref]));
  const localAssetPaths = new Map<string, string>();
  const exportedAssets: ExportedMarkdownAsset[] = [];

  if (assetMode === "local-files") {
    const { dir, sanitized } = sanitizeAssetDir(options.assetDir);
    if (sanitized) {
      warn(
        "markdown-asset-path-sanitized",
        "Requested asset directory was sanitized to a safe relative path.",
      );
    }
    const usedPaths = new Set<string>();
    for (const ref of reader.assets) {
      signal?.throwIfAborted();
      const blob = await reader.getAsset(ref.id);
      if (!blob) {
        warn(
          "markdown-asset-missing",
          "Local binary asset was unavailable from DocumentReader; placeholder emitted.",
        );
        continue;
      }
      if (blob.size !== ref.bytes || (blob.type && blob.type !== ref.mime)) {
        warn(
          "markdown-asset-integrity-mismatch",
          "Local binary asset metadata mismatched; placeholder emitted.",
        );
        continue;
      }
      const ext = MIME_EXTENSIONS[ref.mime] ?? "bin";
      const base = sanitizePathSegment(ref.id, "asset");
      let relativePath = `${dir}/${base}.${ext}`;
      let suffix = 2;
      while (usedPaths.has(relativePath)) {
        relativePath = `${dir}/${base}-${suffix++}.${ext}`;
      }
      usedPaths.add(relativePath);
      localAssetPaths.set(ref.id, relativePath);
      exportedAssets.push({
        assetId: ref.id,
        relativePath,
        mime: ref.mime,
        bytes: ref.bytes,
        ...(ref.sha256 ? { sha256: ref.sha256 } : {}),
        blob,
      });
    }
  } else if (assetMode === "online-links" && reader.assets.length > 0) {
    warn(
      "markdown-online-image-links",
      "Online image links depend on remote availability and may trigger external requests when viewed.",
    );
  }

  function renderImageReference(
    assetId: string,
    alt: string | undefined,
    blockId: string,
    inlineMode: boolean,
  ): string {
    const safeAlt = alt ? escapeText(alt).replace(/\r\n|\r|\n/gu, " ") : "";
    if (assetMode === "local-files") {
      const rel = localAssetPaths.get(assetId);
      if (rel) {
        return `![${safeAlt}](<${encodeDestination(rel)}>)`;
      }
      warn(
        "markdown-asset-missing",
        "Binary asset was unavailable locally; placeholder emitted.",
        blockId,
      );
    } else if (assetMode === "online-links") {
      const ref = assetRefsById.get(assetId);
      if (ref?.safeSourceUrl && safeHttpUrl(ref.safeSourceUrl)) {
        warn(
          "markdown-online-image-links",
          "Online image links depend on remote availability and may trigger external requests when viewed.",
        );
        return `![${safeAlt}](<${encodeDestination(ref.safeSourceUrl)}>)`;
      }
      warn(
        "markdown-asset-online-unavailable",
        "No safe online URL is available for this asset; placeholder emitted.",
        blockId,
      );
    } else {
      warn(
        "markdown-asset-not-packaged",
        inlineMode
          ? "Inline binary asset is not packaged in standalone Markdown export; placeholder emitted."
          : "Binary image asset is not packaged in standalone Markdown export; placeholder emitted.",
        blockId,
      );
    }
    const label = alt
      ? `Image: ${escapeText(alt)}`
      : `Image asset ${escapeText(assetId)}`;
    return inlineMode ? `[${label}]` : `> *[${label}]*`;
  }

  function renderSafeMetadataCode(value: string, blockId?: string): string {
    if (hasLineBreak(value)) {
      warn(
        "markdown-metadata-sanitized",
        "Line breaks in metadata were normalized to spaces to preserve Markdown structure.",
        blockId,
      );
    }
    return renderInlineCode(value.replace(/\r\n|\r|\n/gu, " "), false);
  }

  function renderSafeTitle(title: string): string {
    if (hasLineBreak(title)) {
      warn(
        "markdown-metadata-sanitized",
        "Line breaks in document title were normalized to spaces to preserve heading structure.",
      );
    }
    return escapeText(title).replace(/\r\n|\r|\n/gu, " ");
  }

  function getMultilineFallback(item: Readonly<Inline>): {
    language: string;
    value: string;
    code: string;
    message: string;
  } | null {
    if (item.type === "inline-code" && hasLineBreak(item.value)) {
      return {
        language: "text",
        value: item.value,
        code: "markdown-multiline-inline-code",
        message:
          "Multiline inline code preserved verbatim in a fenced block to prevent Markdown whitespace collapse.",
      };
    }
    if (item.type === "inline-math") {
      if (
        item.math.sourceKind === "latex" &&
        item.math.originalLatex &&
        hasLineBreak(item.math.originalLatex)
      ) {
        return {
          language: "latex",
          value: item.math.originalLatex,
          code: "markdown-math-delimiter-collision",
          message:
            "Multiline inline LaTeX preserved verbatim in a fenced latex block to prevent whitespace collapse.",
        };
      }
      if (
        item.math.sourceKind === "mathml" &&
        item.math.originalMathml &&
        hasLineBreak(item.math.originalMathml)
      ) {
        return {
          language: "mathml",
          value: item.math.originalMathml,
          code: "markdown-mathml-fallback",
          message:
            "Multiline inline MathML preserved inertly in a fenced mathml block.",
        };
      }
      if (
        (item.math.sourceKind === "unavailable" ||
          item.math.sourceKind === "visual") &&
        item.math.derivedMathml &&
        hasLineBreak(item.math.derivedMathml)
      ) {
        return {
          language: "mathml",
          value: item.math.derivedMathml,
          code: "markdown-math-unavailable",
          message:
            "Original inline mathematical source is unavailable; multiline derived MathML preserved inertly.",
        };
      }
    }
    return null;
  }

  function renderMathInline(
    math: Readonly<MathContent>,
    blockId: string,
  ): string {
    if (math.sourceKind === "latex" && math.originalLatex) {
      const tex = math.originalLatex;
      if (tex.includes("$") || hasLineBreak(tex)) {
        warn(
          "markdown-math-delimiter-collision",
          "Inline LaTeX contains delimiter or newline characters; preserved verbatim in inline code.",
          blockId,
        );
        return renderInlineCode(tex, false);
      }
      return `$${tex}$`;
    }
    if (math.sourceKind === "mathml" && math.originalMathml) {
      warn(
        "markdown-mathml-fallback",
        "Inline MathML has no original LaTeX source; preserved inertly.",
        blockId,
      );
      return renderInlineCode(math.originalMathml, false);
    }
    if (math.derivedMathml) {
      warn(
        "markdown-math-unavailable",
        "Original inline mathematical source is unavailable; derived MathML preserved inertly.",
        blockId,
      );
      return `[Unavailable equation: ${renderInlineCode(math.derivedMathml, false)}]`;
    }
    warn(
      "markdown-math-unavailable",
      "Original inline mathematical source is unavailable.",
      blockId,
    );
    return "[Unavailable equation]";
  }

  function renderMathBlock(
    math: Readonly<MathContent>,
    blockId: string,
  ): string {
    if (math.sourceKind === "latex" && math.originalLatex) {
      const tex = math.originalLatex;
      if (tex.includes("$$")) {
        warn(
          "markdown-math-delimiter-collision",
          "Display LaTeX contains $$ delimiter sequence; preserved verbatim in a fenced latex block.",
          blockId,
        );
        return renderFencedBlock(tex, "latex");
      }
      return `$$\n${tex}\n$$`;
    }
    if (math.sourceKind === "mathml" && math.originalMathml) {
      warn(
        "markdown-mathml-fallback",
        "Display equation has native MathML without LaTeX source; preserved inertly in a fenced mathml block.",
        blockId,
      );
      return renderFencedBlock(math.originalMathml, "mathml");
    }
    warn(
      "markdown-math-unavailable",
      "Original display mathematical source is unavailable.",
      blockId,
    );
    if (math.derivedMathml) {
      return (
        "> *[Unavailable original equation; renderer-derived MathML preserved below]*\n\n" +
        renderFencedBlock(math.derivedMathml, "mathml")
      );
    }
    return "> *[Unavailable equation]*";
  }

  function renderInline(
    items: readonly Inline[],
    blockId: string,
    inTable = false,
  ): string {
    return items
      .map((item): string => {
        switch (item.type) {
          case "text":
            warnOmittedLangDir(item.lang, item.dir, blockId);
            return wrapMarks(escapeText(item.value), item.marks);
          case "inline-code":
            return wrapMarks(renderInlineCode(item.value, inTable), item.marks);
          case "break":
            return inTable ? "<br>" : "  \n";
          case "link": {
            const label = renderInline(item.children, blockId, inTable).replace(
              /^ +| +$/gu,
              "",
            );
            if (!safeHttpUrl(item.href)) {
              warn(
                "markdown-unsafe-link",
                "Unsafe hyperlink destination omitted during Markdown export; label preserved.",
                blockId,
              );
              return wrapMarks(label, item.marks);
            }
            return wrapMarks(
              `[${label}](<${encodeDestination(item.href)}>)`,
              item.marks,
            );
          }
          case "citation": {
            const label = escapeText(item.label);
            if (item.href && safeHttpUrl(item.href)) {
              return `[${label}](<${encodeDestination(item.href)}>)`;
            }
            if (item.href) {
              warn(
                "markdown-unsafe-link",
                "Unsafe citation destination omitted during Markdown export; label preserved.",
                blockId,
              );
            }
            return label;
          }
          case "inline-math":
            return wrapMarks(renderMathInline(item.math, blockId), item.marks);
          case "inline-image":
            return renderImageReference(item.assetId, item.alt, blockId, true);
        }
      })
      .join("");
  }

  function renderComplexTable(
    rows: readonly (readonly TableCell[])[],
    caption: readonly Inline[] | undefined,
    blockId: string,
  ): string {
    warn(
      "markdown-complex-table-fallback",
      "Complex table with merged cells or nested blocks rendered as a structured Markdown fallback.",
      blockId,
    );
    const lines: string[] = ["<!-- Generated complex-table fallback -->"];
    if (caption?.length) {
      lines.push(`*${renderInline(caption, blockId).trim()}*`);
    }
    rows.forEach((row, rIdx) => {
      lines.push(`- **Row ${rIdx + 1}**`);
      row.forEach((cell, cIdx) => {
        const meta: string[] = [];
        if (cell.header) meta.push("header");
        if ((cell.rowSpan ?? 1) > 1) meta.push(`rowSpan=${cell.rowSpan}`);
        if ((cell.colSpan ?? 1) > 1) meta.push(`colSpan=${cell.colSpan}`);
        const suffix = meta.length ? ` (${meta.join(", ")})` : "";
        const cellBody = renderBlocks(cell.children)
          .split("\n")
          .map((line, i) => (i === 0 ? line : line ? "    " + line : ""))
          .join("\n");
        lines.push(`  - **Cell ${cIdx + 1}${suffix}:** ${cellBody}`);
      });
    });
    return lines.join("\n");
  }

  function renderBlock(block: Readonly<Block>): string {
    signal?.throwIfAborted();
    warnOmittedLangDir(block.lang, block.dir, block.id);
    switch (block.type) {
      case "heading": {
        const text = renderInline(block.children, block.id)
          .replace(/\r?\n/gu, " ")
          .replace(/^ +| +$/gu, "");
        return `${"#".repeat(block.level)} ${text}`;
      }
      case "paragraph": {
        if (!block.children.some((item) => getMultilineFallback(item))) {
          return renderInline(block.children, block.id).replace(
            /^ +| +$/gu,
            "",
          );
        }
        const parts: string[] = [];
        let segment: Inline[] = [];
        const flushSegment = () => {
          const text = renderInline(segment, block.id).replace(/^ +| +$/gu, "");
          if (text) parts.push(text);
          segment = [];
        };
        for (const item of block.children) {
          const fallback = getMultilineFallback(item);
          if (fallback) {
            flushSegment();
            warn(fallback.code, fallback.message, block.id);
            parts.push(renderFencedBlock(fallback.value, fallback.language));
          } else {
            segment.push(item);
          }
        }
        flushSegment();
        return parts.join("\n\n");
      }
      case "code":
        return renderFencedBlock(block.value, block.language);
      case "equation":
        return renderMathBlock(block.math, block.id);
      case "horizontal-rule":
        return "---";
      case "blockquote":
        return renderBlocks(block.children)
          .split("\n")
          .map((line) => (line ? `> ${line}` : ">"))
          .join("\n");
      case "list":
        return block.items
          .map((item, index) => {
            const marker = block.ordered ? `${block.start + index}. ` : "- ";
            const body = renderBlocks(item);
            const lines = body.split("\n");
            const indent = " ".repeat(marker.length);
            return (
              marker +
              (lines[0] ?? "") +
              lines
                .slice(1)
                .map((line) => "\n" + (line ? indent + line : ""))
                .join("")
            );
          })
          .join("\n");
      case "table": {
        if (!isSimpleGfmTable(block.rows)) {
          return renderComplexTable(block.rows, block.caption, block.id);
        }
        const gfmRows = block.rows.map(
          (row) =>
            "| " +
            row
              .map((cell) => {
                const para = cell.children[0];
                const content =
                  para && para.type === "paragraph"
                    ? renderInline(para.children, block.id, true)
                    : "";
                return content.replace(/^ +| +$/gu, "");
              })
              .join(" | ") +
            " |",
        );
        gfmRows.splice(
          1,
          0,
          "| " + (block.rows[0]?.map(() => "---").join(" | ") ?? "") + " |",
        );
        if (block.caption?.length) {
          return (
            `*${renderInline(block.caption, block.id).trim()}*\n\n` +
            gfmRows.join("\n")
          );
        }
        return gfmRows.join("\n");
      }
      case "image": {
        const rendered = renderImageReference(
          block.assetId,
          block.alt,
          block.id,
          false,
        );
        const caption = block.caption?.length
          ? `\n\n*${renderInline(block.caption, block.id).trim()}*`
          : "";
        return `${rendered}${caption}`;
      }
      case "figure": {
        const inner = renderBlocks(block.children);
        const caption = block.caption?.length
          ? `\n\n*${renderInline(block.caption, block.id).trim()}*`
          : "";
        return inner + caption;
      }
      case "conversation-message": {
        const role = ROLE_LABELS[block.role];
        const ts = block.sourceTimestamp
          ? ` (${renderSafeMetadataCode(block.sourceTimestamp, block.id)})`
          : "";
        const heading = `<!-- Generated speaker label -->\n## ${role}${ts}`;
        const body = renderBlocks(block.children);
        return body ? `${heading}\n\n${body}` : heading;
      }
      case "widget": {
        warn(
          "markdown-widget-fallback",
          "Interactive widget rendered using accessible text fallback.",
          block.id,
        );
        const body = renderBlocks(block.children);
        return body || "> *[Unsupported widget]*";
      }
      case "unsupported": {
        warn(
          "markdown-unsupported-block",
          "Unsupported block represented as an explicit placeholder.",
          block.id,
        );
        const placeholder = `> *[Unsupported content: ${escapeText(block.reason)}]*`;
        if (block.inertText) {
          return `${placeholder}\n\n${renderFencedBlock(block.inertText, "text")}`;
        }
        return placeholder;
      }
    }
  }

  function renderBlocks(blocks: readonly Readonly<Block>[]): string {
    return blocks
      .map((block, index) => {
        const previous = blocks[index - 1];
        const needsBoundary =
          block.type === "list" &&
          previous?.type === "list" &&
          previous.ordered === block.ordered;
        return (needsBoundary ? "<!-- -->\n\n" : "") + renderBlock(block);
      })
      .join("\n\n");
  }

  const sections: string[] = [];

  if (includeMetadataHeader) {
    const metaLines: string[] = [
      "<!-- Generated metadata (not part of source content) -->",
      `# ${renderSafeTitle(reader.header.metadata.title)}`,
      "",
      `- **Captured:** ${renderSafeMetadataCode(reader.header.metadata.capturedAt)}`,
      `- **Coverage:** ${renderSafeMetadataCode(reader.header.coverage)}`,
    ];
    if (
      reader.header.source.safeUrl &&
      safeHttpUrl(reader.header.source.safeUrl)
    ) {
      metaLines.push(
        `- **Source:** <${encodeDestination(reader.header.source.safeUrl)}>`,
      );
    }
    if (reader.header.coverage !== "known-complete") {
      metaLines.push(
        `- **Notice:** Capture coverage is ${renderSafeMetadataCode(reader.header.coverage)} (${renderSafeMetadataCode(reader.header.stopReason)}).`,
      );
    }
    sections.push(metaLines.join("\n"));
  }

  let previousTopBlock: Readonly<Block> | undefined;
  for await (const block of reader.blocks()) {
    signal?.throwIfAborted();
    const needsBoundary =
      block.type === "list" &&
      previousTopBlock?.type === "list" &&
      previousTopBlock.ordered === block.ordered;
    sections.push((needsBoundary ? "<!-- -->\n\n" : "") + renderBlock(block));
    previousTopBlock = block;
  }

  if (options.strictMode) {
    assertStrictModeAllowed({
      strictMode: true,
      sessionValid: true,
      coverage: reader.header.coverage,
      scope: reader.header.source.scope,
      stopReason: reader.header.stopReason,
      diagnostics,
    });
  }

  const markdown = sections.join("\n\n") + "\n";
  return {
    markdown,
    diagnostics,
    coverage: reader.header.coverage,
    hasWarnings: diagnostics.some(
      (d) => d.severity === "warning" || d.severity === "error",
    ),
    assets: exportedAssets,
  };
}
