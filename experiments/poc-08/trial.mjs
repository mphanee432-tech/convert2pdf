import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";

import path from "node:path";
import { performance } from "node:perf_hooks";
import { parsePdfDocument } from "../poc-05/pdf-udm.ts";
import { renderPdfHtml } from "../poc-05/render-html.ts";
import { parseCapture } from "../../src/poc-01/udm.ts";
import { toMarkdown } from "../../src/poc-01/markdown.ts";
import { extractFixture } from "../../src/poc-01/extract.ts";
import { makeWorkload, sectionId } from "./workloads.mjs";

const [kind, sizeText, mode, directory] = process.argv.slice(2);
const size = Number(sizeText);
if (
  !["text", "mixed", "image"].includes(kind) ||
  ![100, 500, 1000].includes(size) ||
  !["source", "capture", "pdf", "docx"].includes(mode) ||
  !directory
)
  throw new Error("Invalid benchmark arguments");
const chart = await readFile(
  new URL("../poc-05/synthetic-chart.png", import.meta.url),
);
const started = performance.now();
const workload = makeWorkload(kind, size, chart.length);
const report = {
  kind,
  target: size,
  mode,
  shape: workload.shape,
  constructionMs: performance.now() - started,
  stages: {},
};
const prefix = `${kind}-${size}`;
await mkdir(directory, { recursive: true });
const file = (suffix) => path.join(directory, prefix + suffix);

async function stage(name, doWork) {
  const start = performance.now();
  try {
    const result = await doWork();
    report.stages[name] = { status: "Pass", ms: performance.now() - start };
    return result;
  } catch (error) {
    report.stages[name] = {
      status: "Failed",
      ms: performance.now() - start,
      reason: error.message,
    };
    return undefined;
  }
}
function milestones(value, token) {
  return [...value.matchAll(new RegExp(token + " ([0-9]{4})", "gu"))].map(
    (match) => match[1],
  );
}
const expected = Array.from({ length: size }, (_, index) => sectionId(index));
function checkText(value) {
  for (const token of ["POC08 SECTION", "POC08 END"]) {
    if (JSON.stringify(milestones(value, token)) !== JSON.stringify(expected))
      throw new Error(token + " order/count mismatch");
  }
}

async function sourceStages(doc) {
  const rendered = await stage("html", () =>
    renderPdfHtml(doc, {
      paperSize: "A4",
      orientation: "portrait",
      marginMm: 15,
    }),
  );
  if (rendered) {
    checkText(rendered.html);
    report.htmlBytes =
      Buffer.byteLength(rendered.html) + Buffer.byteLength(rendered.css);
    report.renderDiagnostics = rendered.renderDiagnostics;
  }
  if (kind !== "text") {
    report.stages.markdown = {
      status: "Blocked",
      reason:
        "Existing Markdown serializer cannot represent the full equation/image workload.",
    };
    return;
  }
  const oldBlocks = doc.blocks.map((block, sourceOrder) => ({
    type: block.type,
    id: "b" + sourceOrder,
    provenance: { sourceOrder },
    children: block.children,
    ...(block.type === "heading" && { level: block.level }),
  }));
  const input = await stage("markdownValidation", () =>
    parseCapture({
      ok: true,
      document: {
        header: {
          schemaVersion: "poc-01/1",
          id: doc.header.id,
          metadata: doc.header.metadata,
          source: {
            adapterId: "poc-01-fixture",
            safeUrl: "http://127.0.0.1:8080/poc-01/fixture.html",
            scope: "main",
          },
          coverage: "unknown",
          stopReason: "static-fixture",
        },
        blocks: oldBlocks,
        diagnostics: [],
      },
    }),
  );
  if (!input?.ok) return;
  const markdown = await stage("markdown", () => toMarkdown(input.document));
  if (markdown !== undefined) {
    checkText(markdown);
    report.outputBytes = Buffer.byteLength(markdown);
    await writeFile(file(".md"), markdown);
  }
}

async function docxStage(doc) {
  const {
    Document,
    ImageRun,
    Math: Equation,
    Packer,
    Paragraph,
    Table,
    TableCell,
    TableRow,
    Tab,
    TextRun,
    HeadingLevel,
  } = await import("docx");
  const { latexToMath } = await import("docx/math");
  const body = (items) => items.map((i) => i.value).join("");
  const render = (block) => {
    switch (block.type) {
      case "heading":
        return new Paragraph({
          text: body(block.children),
          heading: HeadingLevel.HEADING_2,
        });
      case "paragraph":
        return new Paragraph(body(block.children));
      case "code":
        return new Paragraph({
          children: block.value.split("\n").map(
            (line, index) =>
              new TextRun({
                break: index ? 1 : undefined,
                children: line
                  .split(/(\t)/u)
                  .filter(Boolean)
                  .map((part) => (part === "\t" ? new Tab() : part)),
              }),
          ),
        });
      case "equation":
        return new Paragraph({
          children: [new Equation({ children: latexToMath(block.source) })],
        });
      case "table":
        return new Table({
          rows: block.rows.map(
            (row) =>
              new TableRow({
                tableHeader: row.every((c) => c.header),
                children: row.map(
                  (cell) =>
                    new TableCell({ children: cell.children.map(render) }),
                ),
              }),
          ),
        });
      case "image":
        return [
          new Paragraph({
            children: [
              new ImageRun({
                type: "png",
                data: chart,
                transformation: { width: block.width, height: block.height },
                altText: {
                  title: block.alt,
                  name: block.id,
                  description: block.alt,
                },
              }),
            ],
          }),
          new Paragraph(block.alt),
        ];
      default:
        throw new Error("Unsupported benchmark block: " + block.type);
    }
  };
  const buffer = await stage("docx", async () =>
    Packer.toBuffer(
      new Document({
        sections: [
          {
            properties: {
              page: {
                size: { width: 11906, height: 16838 },
                margin: { top: 850, bottom: 850, left: 850, right: 850 },
              },
            },
            children: doc.blocks.flatMap(render),
          },
        ],
      }),
    ),
  );
  if (buffer) {
    report.outputBytes = buffer.byteLength;
    await writeFile(file(".docx"), buffer);
  }
}

async function browserStage(doc) {
  const rendered = await stage("html", () =>
    renderPdfHtml(doc, {
      paperSize: "A4",
      orientation: "portrait",
      marginMm: 15,
    }),
  );
  if (!rendered) return;
  if (mode === "capture" && kind !== "text") {
    report.stages.capture = {
      status: "Blocked",
      reason:
        "POC-01 static capture has no equivalent image/math source mapping.",
    };
    return;
  }
  process.env.PLAYWRIGHT_BROWSERS_PATH = "D:/DevCache/Playwright";
  const { chromium } = await import("@playwright/test");
  const profile = await mkdtemp(path.join(directory, "profile-"));
  let context;
  try {
    context = await stage("launch", () =>
      chromium.launchPersistentContext(profile, {
        channel: "chromium",
        headless: true,
        chromiumSandbox: true,
        timeout: 20000,
      }),
    );
    if (!context) return;
    const page = context.pages()[0] ?? (await context.newPage());
    const origin = "http://127.0.0.1:57999";
    const url = origin + "/poc-01/fixture.html";
    const html = rendered.html.replace(
      '<main data-source-content="true">',
      '<main data-gpt-to-pdf-fixture="poc-01-v1">',
    );
    const captureHtml = html
      .replace(/<body>[\s\S]*?(?=<main )/u, "<body>")
      .replace("</article>", "");
    await context.route("**/*", (route) => {
      const address = new URL(route.request().url());
      if (address.origin !== origin) return route.abort();
      if (address.href === url)
        return route.fulfill({
          contentType: "text/html",
          body: mode === "capture" ? captureHtml : html,
        });
      if (address.pathname === "/print-A4-portrait-15.css")
        return route.fulfill({
          contentType: "text/css",
          body:
            rendered.css +
            "\n@media print { main > h2:not(:first-child) { break-before: page; } }",
        });
      if (address.pathname === "/assets/synthetic-chart.png")
        return route.fulfill({ contentType: "image/png", body: chart });
      return route.abort();
    });
    await page.goto(url, { timeout: 20000 });
    if (mode === "capture") {
      const capture = await stage("capture", () =>
        page.evaluate(extractFixture, url),
      );
      if (capture?.ok === false)
        Object.assign(report.stages.capture, {
          status: "Blocked",
          reason: capture.diagnostic.message,
        });
      if (capture?.ok) {
        const parsed = await stage("captureValidation", () =>
          parseCapture(capture),
        );
        if (parsed?.ok) {
          checkText(toMarkdown(parsed.document));
          report.captureBlocks = parsed.document.blocks.length;
          report.captureDiagnostics = parsed.document.diagnostics;
        }
      }
    } else {
      await page.emulateMedia({ media: "print" });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.images].map((image) => image.decode()));
      });
      await stage("browserResponse", () =>
        page.evaluate(() => document.querySelectorAll("main > h2").length),
      );
      const pdf = await stage("pdf", () =>
        page.pdf({
          preferCSSPageSize: true,
          printBackground: true,
          timeout: 35000,
        }),
      );
      if (pdf) {
        report.outputBytes = pdf.length;
        await writeFile(file(".pdf"), pdf);
      }
    }
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}

try {
  const doc = await stage("validation", () =>
    parsePdfDocument(workload.document),
  );
  if (doc) {
    if (mode === "source") await sourceStages(doc);
    else if (mode === "docx") await docxStage(doc);
    else await browserStage(doc);
  }
} catch (error) {
  report.error = error.message;
} finally {
  report.elapsedMs = performance.now() - started;
  report.nodeMemory = process.memoryUsage();
  await writeFile(file("-" + mode + ".json"), JSON.stringify(report, null, 2));
}
