import oracle from "../poc-04-07/oracle.json" with { type: "json" };
import { buildFidelityDocument } from "../poc-05/fixtures.ts";

const existing = buildFidelityDocument();
const code = existing.blocks.find(({ id }) => id === "code-whitespace").value;
const chart = existing.blocks.find(({ id }) => id === "local-image");
const fraction = oracle.math.find(({ id }) => id === "fraction").source;
const prose =
  "Deterministic synthetic text exercises line wrapping and native pagination. " +
  "Repeated content intentionally preserves its position and multiplicity. " +
  "The benchmark measures conversion using a fixed, local source without remote resources.";

export const sectionId = (index) => String(index + 1).padStart(4, "0");

export function makeWorkload(kind, size, assetBytes) {
  let order = 0;
  const blocks = [];
  const counts = {
    messages: 0,
    headings: 0,
    paragraphs: 0,
    equations: 0,
    tables: 0,
    code: 0,
    images: 0,
  };
  let textBytes = 0;
  const add = (type, value) => {
    const sourceOrder = order++;
    const origin = { id: "b" + sourceOrder, provenance: { sourceOrder } };
    if (typeof value === "string") textBytes += Buffer.byteLength(value);
    return { ...origin, type };
  };
  const paragraph = (value) => {
    counts.paragraphs++;
    return { ...add("paragraph", value), children: [{ type: "text", value }] };
  };
  for (let index = 0; index < size; index++) {
    const id = sectionId(index);
    const label = "POC08 SECTION " + id;
    counts.headings++;
    blocks.push({
      ...add("heading", label),
      level: 2,
      children: [{ type: "text", value: label }],
    });
    if (kind === "text") {
      for (let n = 1; n <= 3; n++)
        blocks.push(paragraph(`Detail ${id}.${n} ${prose}`));
    } else if (kind === "mixed") {
      blocks.push(
        paragraph(oracle.unicode[index % oracle.unicode.length].text),
      );
      counts.equations++;
      counts.tables++;
      counts.code++;
      blocks.push({
        ...add("equation", fraction),
        sourceKind: "latex",
        source: fraction,
        displayMode: true,
      });
      blocks.push({ ...add("code", code), value: code, language: "ts" });
      blocks.push({
        ...add("table"),
        rows: [
          [
            { header: true, children: [paragraph("Section")] },
            { header: true, children: [paragraph("Value")] },
          ],
          [
            { children: [paragraph(id)] },
            { children: [paragraph("Retained cell " + id)] },
          ],
        ],
      });
    } else {
      for (let n = 1; n <= 2; n++) {
        const alt = `Synthetic chart ${id}.${n}`;
        counts.images++;
        blocks.push({
          ...add("image", alt),
          assetPath: chart.assetPath,
          alt,
          width: chart.width,
          height: chart.height,
        });
      }
    }
    blocks.push(paragraph("POC08 END " + id));
  }
  return {
    document: {
      header: {
        ...existing.header,
        metadata: {
          ...existing.header.metadata,
          title: "POC 08 Synthetic Workload",
        },
      },
      blocks,
      diagnostics: [],
    },
    shape: {
      ...counts,
      sourceBlocks: order,
      topLevelBlocks: blocks.length,
      sourceTextBytes: textBytes,
      uniqueAssetBytes: counts.images ? assetBytes : 0,
      imageOccurrenceBytes: counts.images * assetBytes,
    },
  };
}
