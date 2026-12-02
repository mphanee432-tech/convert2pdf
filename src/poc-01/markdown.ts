import type { Block, DraftDocument, Inline } from "./udm";

function escapeText(value: string) {
  return value
    .replace(/[\\#*_~\x60[\]<>!|&$]/gu, "\\$&")
    .replace(/([0-9])([.)])(?= )/gu, "$1\\$2")
    .replace(/(^| )([-+=])(?= |$)/gu, "$1\\$2")
    .replace(/^( *)(-{2,})(?= *$)/u, "$1\\$2");
}

function longestRun(value: string, pattern: RegExp) {
  return Math.max(0, ...(value.match(pattern) ?? []).map((run) => run.length));
}

function renderInline(items: Inline[], table = false): string {
  return items
    .map((item): string => {
      switch (item.type) {
        case "text":
          return escapeText(item.value);
        case "inline-code": {
          const delimiter = "\x60".repeat(
            longestRun(item.value, /\x60+/gu) + 1,
          );
          const padding = /^\x60|\x60$|^ .* $/u.test(item.value) ? " " : "";
          const value = table ? item.value.replaceAll("|", "\\|") : item.value;
          return delimiter + padding + value + padding + delimiter;
        }
        case "link": {
          const destination = item.href
            .replaceAll("&", "&amp;")
            .replaceAll("|", "&#124;");
          return (
            "[" +
            renderInline(item.children, table).replace(/^ +| +$/gu, "") +
            "](<" +
            destination +
            ">)"
          );
        }
        case "mark": {
          const content = renderInline(item.children, table);
          const edges = /^( *)([\s\S]*?)( *)$/u.exec(content);
          const body = edges?.[2];
          if (!body) return content;
          // Fixed tags avoid ambiguous Markdown delimiters at adjacent or nested marks.
          const tag = { bold: "strong", italic: "em", strike: "del" }[
            item.mark
          ];
          return (
            edges[1] + "<" + tag + ">" + body + "</" + tag + ">" + edges[3]
          );
        }
      }
    })
    .join("");
}

function renderBlock(block: Block): string {
  switch (block.type) {
    case "heading":
      return (
        "#".repeat(block.level) +
        " " +
        renderInline(block.children).replace(/^ +| +$/gu, "")
      );
    case "paragraph":
      return renderInline(block.children).replace(/^ +| +$/gu, "");
    case "code": {
      const fence = "\x60".repeat(
        Math.max(3, longestRun(block.value, /\x60+/gu) + 1),
      );
      const separator = block.value && !block.value.endsWith("\n") ? "\n" : "";
      return fence + "\n" + block.value + separator + fence;
    }
    case "list":
      return block.items
        .map((item, index) => {
          const marker = block.ordered
            ? String(block.start + index) + ". "
            : "- ";
          const blocks = renderBlocks(item);
          const lines = blocks.split("\n");
          const indentation = " ".repeat(marker.length);
          return (
            marker +
            lines[0] +
            lines
              .slice(1)
              .map((line) => "\n" + (line ? indentation + line : ""))
              .join("")
          );
        })
        .join("\n");
    case "table": {
      const rows = block.rows.map(
        (row) =>
          "| " +
          row
            .map((cell) => renderInline(cell, true).replace(/^ +| +$/gu, ""))
            .join(" | ") +
          " |",
      );
      rows.splice(
        1,
        0,
        "| " + block.rows[0]?.map(() => "---").join(" | ") + " |",
      );
      return rows.join("\n");
    }
  }
}

function renderBlocks(blocks: Block[]) {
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

export function toMarkdown(document: DraftDocument): string {
  return renderBlocks(document.blocks) + "\n";
}
