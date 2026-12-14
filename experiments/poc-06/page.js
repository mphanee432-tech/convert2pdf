import {
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Packer,
  PageNumber,
  Paragraph,
  Tab,
  Table,
  TableCell,
  TableOfContents,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import {
  latexToMath,
  Math as OfficeMath,
  MathFraction,
  MathRun,
} from "docx/math";
import oracle from "../poc-04-07/oracle.json";
import { buildFidelityDocument } from "../poc-05/fixtures.ts";
import { parsePdfDocument } from "../poc-05/pdf-udm.ts";
import chartUrl from "../poc-05/synthetic-chart.png?url&no-inline";

const fixture = parsePdfDocument(buildFidelityDocument());
const blocks = new Map(fixture.blocks.map((block) => [block.id, block]));
const heading = (text) =>
  new Paragraph({ text, heading: HeadingLevel.HEADING_1 });
const mathNamespace = "http://www.w3.org/1998/Math/MathML";

function codeRuns(value) {
  return value.split("\n").map(
    (line, index) =>
      new TextRun({
        font: "Consolas",
        break: index > 0 ? 1 : undefined,
        children: line
          .split(/(\t)/u)
          .filter(Boolean)
          .map((part) => (part === "\t" ? new Tab() : part)),
      }),
  );
}

function inline(nodes, marks = {}) {
  return nodes.flatMap((node) => {
    if (node.type === "text")
      return [new TextRun({ ...marks, text: node.value })];
    if (node.type === "inline-code") return codeRuns(node.value);
    if (node.type === "inline-math")
      return [new OfficeMath({ children: latexToMath(node.latex) })];
    if (node.type === "mark") {
      const property = { bold: "bold", italic: "italics", strike: "strike" }[
        node.mark
      ];
      return inline(node.children, { ...marks, [property]: true });
    }
    if (node.type === "link") {
      const url = new URL(node.href);
      if (url.protocol !== "https:" || url.username || url.password)
        throw new Error("Unsupported link target");
      return [
        new ExternalHyperlink({
          link: url.href,
          children: inline(node.children, { ...marks, style: "Hyperlink" }),
        }),
      ];
    }
    throw new Error("Unsupported inline fixture node");
  });
}

function table(block) {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: block.rows.map(
      (row) =>
        new TableRow({
          tableHeader: row.every((cell) => cell.header),
          children: row.map(
            (cell) =>
              new TableCell({
                columnSpan: cell.colSpan,
                rowSpan: cell.rowSpan,
                children: cell.children.map((child) =>
                  child.type === "table"
                    ? table(child)
                    : new Paragraph({ children: inline(child.children) }),
                ),
              }),
          ),
        }),
    ),
  });
}

function list(block, level = 0) {
  return block.items.flatMap((item) =>
    item.flatMap((child) => {
      if (child.type === "list") return list(child, level + 1);
      return new Paragraph({
        numbering: {
          reference: block.ordered ? "fixture-decimal" : "fixture-bullet",
          level,
        },
        children: inline(child.children),
      });
    }),
  );
}

function mathMlFraction(source) {
  if (source.length > 1000 || /<!/u.test(source))
    throw new Error("Unsupported MathML");
  const root = new DOMParser().parseFromString(
    source,
    "application/xml",
  ).documentElement;
  const [fraction] = root.children;
  if (
    root.localName !== "math" ||
    root.namespaceURI !== mathNamespace ||
    root.children.length !== 1 ||
    fraction.localName !== "mfrac" ||
    fraction.attributes.length !== 0 ||
    fraction.children.length !== 2
  ) {
    throw new Error("Malformed or unsupported MathML fraction");
  }
  const [numerator, denominator] = [...fraction.children].map((element) => {
    if (
      element.namespaceURI !== mathNamespace ||
      !["mi", "mn"].includes(element.localName) ||
      element.attributes.length ||
      element.children.length ||
      !/^[\p{L}\p{N}]+$/u.test(element.textContent)
    ) {
      throw new Error("Unsupported MathML operand");
    }
    return [new MathRun(element.textContent)];
  });
  return [new MathFraction({ numerator, denominator })];
}

function mathCase(item) {
  const label = `Math case ${item.id}`;
  let disposition = "native-omml";
  let components;
  try {
    if (item.representation === "literal-mathml")
      components = mathMlFraction(item.source);
    else if (item.representation === "unavailable")
      disposition = "warn-no-source";
    else if (item.representation === "inert-markup")
      disposition = "reject-active-markup";
    else if (
      item.source.length > 1000 ||
      /\\(?:newcommand|renewcommand|def|gdef|edef|input|include|write|href|url|includegraphics)\b/u.test(
        item.source,
      )
    )
      disposition = "unsupported-tex-command";
    else
      components = latexToMath(
        item.source.replace(/^\\\[([\s\S]*)\\\]$/u, "$1"),
      );
  } catch {
    disposition = "malformed-or-unsupported";
  }
  const report = { id: item.id, disposition, source: item.source };
  const source = new Paragraph({
    children: [
      new TextRun(`Source ${item.id}: ${item.source ?? "(unavailable)"}`),
    ],
  });
  if (!components?.length) {
    if (disposition === "native-omml") report.disposition = "empty-equation";
    return {
      report,
      paragraphs: [new Paragraph(`${label} [${report.disposition}]`), source],
    };
  }
  const equation = new OfficeMath({ children: components });
  const inlineCase = item.id === "inline";
  return {
    report,
    paragraphs: [
      new Paragraph({
        children: [
          new TextRun(inlineCase ? label + " " : label),
          ...(inlineCase ? [equation] : []),
        ],
      }),
      ...(inlineCase ? [] : [new Paragraph({ children: [equation] })]),
      source,
    ],
  };
}

async function makeDocument() {
  const started = performance.now();
  const chart = blocks.get("local-image");
  const response = await fetch(chartUrl);
  if (!response.ok) throw new Error("Local chart unavailable");
  const data = new Uint8Array(await response.arrayBuffer());
  if (data.length > 100_000) throw new Error("Chart exceeds fixture budget");
  const cases = oracle.math.map(mathCase);
  const standard = blocks.get("table-standard");
  const unicode = oracle.unicode.map(({ id }) => {
    const value = blocks.get(`unicode-${id}`).children[0].value;
    const rightToLeft = id === "arabic" || id === "mixed-bidi";
    return new Paragraph({
      bidirectional: rightToLeft,
      children: [new TextRun({ text: value, rightToLeft })],
    });
  });
  const margin = 850;
  const doc = new Document({
    title: "DOCX feasibility fixture",
    creator: "GPT to PDF synthetic experiment",
    numbering: {
      config: [
        {
          reference: "fixture-decimal",
          levels: [{ level: 0, format: LevelFormat.DECIMAL, text: "%1." }],
        },
        {
          reference: "fixture-bullet",
          levels: [0, 1].map((level) => ({
            level,
            format: LevelFormat.BULLET,
            text: "•",
            style: {
              paragraph: { indent: { left: 480 * (level + 1), hanging: 240 } },
            },
          })),
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 },
            margin: {
              top: margin,
              bottom: margin,
              left: margin,
              right: margin,
            },
          },
        },
        headers: {
          default: new Header({
            children: [new Paragraph("Synthetic fixture")],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                children: [
                  new TextRun({ children: ["Page ", PageNumber.CURRENT] }),
                ],
              }),
            ],
          }),
        },
        children: [
          new Paragraph({
            text: "DOCX feasibility fixture",
            heading: HeadingLevel.TITLE,
          }),
          new TableOfContents("Contents", {
            hyperlink: true,
            headingStyleRange: "1-1",
          }),
          heading("Formatting and structure"),
          new Paragraph({ children: inline(blocks.get("intro-p").children) }),
          ...list(blocks.get("nested-list")),
          new Paragraph({
            children: codeRuns(blocks.get("code-whitespace").value),
          }),
          new Paragraph(standard.caption),
          table(standard),
          new Paragraph({
            children: [
              new ImageRun({
                type: "png",
                data,
                transformation: { width: chart.width, height: chart.height },
                altText: {
                  title: "Synthetic chart",
                  description: chart.alt,
                  name: "Synthetic chart",
                },
              }),
            ],
          }),
          new Paragraph(chart.alt),
          heading("Mathematical structures"),
          ...cases.flatMap((entry) => entry.paragraphs),
          heading("Unicode samples"),
          ...unicode,
        ],
      },
    ],
  });
  const blob = await Packer.toBlob(doc);
  return {
    blob,
    evidence: {
      bytes: blob.size,
      elapsedMs: performance.now() - started,
      math: cases.map((entry) => entry.report),
    },
  };
}

const button = document.querySelector("button");
const status = document.querySelector("[role=status]");
button.addEventListener("click", async () => {
  button.disabled = true;
  try {
    const { blob, evidence } = await makeDocument();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "poc-06b-synthetic.docx";
    document.querySelector("#evidence").textContent = JSON.stringify(
      evidence,
      null,
      2,
    );
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    status.textContent = "Download requested";
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
