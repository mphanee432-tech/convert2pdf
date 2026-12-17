import {
  buildPdfPrintCss,
  normalizePdfPrintOptions,
  pdfContentDimensions,
} from "../../src/exporters/pdf/reconstruct";
import { markOversizedTableRows } from "../../src/exporters/pdf/table-layout";
import { reconstructDocumentToPrintHtml } from "../../src/exporters/pdf";
import katex from "katex";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { createDocumentReader } from "../../src/document";

test.use({ launchOptions: { chromiumSandbox: true } });

const origin = "https://chatgpt.com";
const conversation = origin + "/c/semantic-fixture";
const entryUrl = origin + "/fixture-semantic.js";
let bundle;

test.beforeAll(async () => {
  const resolve = createRequire(import.meta.resolve("wxt"));
  const { build } = await import(pathToFileURL(resolve.resolve("vite")).href);
  const output = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      target: "chrome130",
      lib: {
        entry: fileURLToPath(
          new URL("../../src/adapters/chatgpt/semantic.ts", import.meta.url),
        ),
        formats: ["es"],
      },
    },
  });
  bundle = output[0].output[0].code;
});

function turn(index, role, id, markup, time = "") {
  return `<article data-testid="conversation-turn-${index}"><div data-message-author-role="${role}" ${id ? `data-message-id="${id}"` : ""}>${markup}</div>${time}</article>`;
}

async function open(page, markup, title = "<title>Semantic fixture</title>") {
  await page.route(conversation, (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      headers: {
        "content-security-policy":
          "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'",
      },
      body: `<!doctype html><html lang="en" dir="ltr">${title}<main>${markup}</main></html>`,
    }),
  );
  await page.route(entryUrl, (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: bundle,
    }),
  );
  await page.goto(conversation);
}

function extract(page) {
  return page.evaluate(async (url) => {
    const { captureChatGPTDocument } = await import(url);
    return captureChatGPTDocument();
  }, entryUrl);
}

test("M6-02B FX-09 oversized and wide tables through capture and print", async ({
  page,
  context,
}, info) => {
  const rows = Array.from(
    { length: 85 },
    (_, i) =>
      `<tr><td>ROW${String(i + 1).padStart(3, "0")}</td><td>Measured row ${i + 1}</td><td>END${String(i + 1).padStart(3, "0")}</td></tr>`,
  ).join("");
  const table = (label, contents) =>
    `<table><caption>${label}</caption>${contents}</table>`;
  const both = table(
    "MERGED",
    `<thead><tr><th colspan="3">REPEATGROUP</th></tr>
    <tr><th>REPEATLEFT</th><th>REPEATMID</th><th>REPEATRIGHT</th></tr></thead><tbody>
    <tr><td rowspan="2" colspan="2">COMBINEDSPAN
      ${table("NESTED", "<tbody><tr><td>NESTEDCELL</td><td></td></tr></tbody>")}
    </td><td>${katex.renderToString("x^2")} <code>INLINECODE</code>
    <a href="https://example.org/source">CELL LINK</a> తెలుగు العربية 中文</td></tr>
    <tr><td></td></tr>${rows}</tbody>`,
  );
  const width = table(
    "WIDETOKENS",
    `<thead><tr>${Array.from({ length: 24 }, (_, i) => `<th>COL${i + 1}</th>`).join("")}</tr></thead>
    <tbody><tr>${Array.from({ length: 24 }, (_, i) => `<td>${i === 0 ? "W".repeat(140) : "V" + (i + 1)}</td>`).join("")}</tr></tbody>`,
  );
  const mixedHead = table(
    "MIXEDHEAD",
    `<thead><tr><th>MIXEDHEADER</th><td>HEADCELL</td><th>RIGHTHEAD</th></tr></thead><tbody>${rows.replaceAll("ROW", "MIX").replaceAll("END", "MEND")}</tbody>`,
  );
  const colgroup = table(
    "COLGROUP",
    "<colgroup><col><col></colgroup><tbody><tr><td>COLLEFT</td><td>COLRIGHT</td></tr></tbody>",
  );
  const spanZero = table(
    "ROWSPANZERO",
    '<tbody><tr><td rowspan="0">SPANZERO</td><td>FIRSTCELL</td></tr><tr><td>LASTCELL</td></tr></tbody>',
  );
  const tallRow = table(
    "TALLROW",
    "<thead><tr><th>TALLHEADER</th></tr></thead><tbody><tr><td>" +
      Array.from(
        { length: 65 },
        (_, i) =>
          `<p>TALL${String(i + 1).padStart(3, "0")} bounded test line.</p>`,
      ).join("") +
      "</td></tr></tbody>",
  );
  await open(
    page,
    turn(1, "user", "u", "<p>Show the measurements.</p>") +
      turn(
        2,
        "assistant",
        "a",
        both + width + mixedHead + colgroup + spanZero + tallRow,
      ),
  );
  const source = await page.locator("table").evaluateAll((ts) =>
    ts.map((t) => ({
      name: t.caption?.textContent,
      rows: t.rows.length,
      cells: [...t.rows].reduce((n, r) => n + r.cells.length, 0),
      headRows: t.tHead?.rows.length ?? 0,
    })),
  );
  console.log("SOURCE", JSON.stringify(source));
  const result = await extract(page);
  expect(result.snapshot).toBeTruthy();
  const blocks = result.snapshot.blocks.flatMap((b) => b.children ?? []);
  console.log(
    "CAPTURE",
    JSON.stringify({
      diagnostics: result.diagnostics.map(({ code }) => code),
      blocks: blocks.map((b) => ({
        type: b.type,
        caption: b.caption?.map((x) => x.value).join(""),
        rows: b.rows?.length,
        cells: b.rows?.flat().length,
        spans: b.rows
          ?.flat()
          .filter((c) => c.rowSpan || c.colSpan)
          .map(({ rowSpan, colSpan }) => [rowSpan ?? 1, colSpan ?? 1]),
        nested: b.rows
          ?.flat()
          .flatMap((c) => c.children)
          .filter((c) => c.type === "table").length,
      })),
    }),
  );
  const reader = createDocumentReader(result.snapshot);
  const print = await context.newPage();
  const outbound = [];
  await print.route("**/*", (route) => {
    outbound.push(route.request().url());
    return route.abort();
  });
  for (const [paperSize, orientation, width, theme] of [
    ["A4", "portrait", 794, "light"],
    ["Letter", "portrait", 816, "light"],
    ["Letter", "landscape", 1056, "light"],
    ["Letter", "landscape", 1056, "dark"],
  ]) {
    const html = await reconstructDocumentToPrintHtml(reader, {
      paperSize,
      orientation,
      marginMm: 15,
      theme,
    });
    await print.setViewportSize({
      width: Math.floor(width - (2 * 15 * 96) / 25.4),
      height: 1123,
    });
    await print.setContent(html.html);
    await print.emulateMedia({ media: "print" });
    await print.evaluate(() => document.fonts.ready.then(() => undefined));
    const measures = await print.evaluate(() => ({
      pageOverflow:
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
      math: !!document.querySelector("td math"),
      inlineCode: [...document.querySelectorAll("td code")].some(
        (e) => e.textContent === "INLINECODE",
      ),
      cellLink: [...document.querySelectorAll("td a")].some(
        (e) => e.textContent === "CELL LINK",
      ),
      unicode: document.body.textContent.includes("తెలుగు العربية 中文"),
      tables: [...document.querySelectorAll("table.pdf-table")].map((t) => ({
        name: t.caption?.textContent,
        rows: t.rows.length,
        cells: [...t.rows].reduce((n, r) => n + r.cells.length, 0),
        compact: t.hasAttribute("data-pdf-compact"),
        padding: getComputedStyle(t.rows[0].cells[0]).paddingInlineStart,
        fontSize: getComputedStyle(t.rows[0].cells[0]).fontSize,
        headRows: t.tHead?.rows.length ?? 0,
        tableOverflow: t.scrollWidth - t.clientWidth,
        rightOverflow: Math.max(
          0,
          Math.round(
            t.getBoundingClientRect().right -
              document.documentElement.clientWidth,
          ),
        ),
        overflowCells: [...t.rows]
          .flatMap((r) => [...r.cells])
          .filter((c) => c.scrollWidth > c.clientWidth).length,
      })),
    }));
    console.log(
      "LAYOUT",
      JSON.stringify({ paperSize, orientation, ...measures }),
    );
    expect(measures).toMatchObject({
      pageOverflow: 0,
      math: true,
      inlineCode: true,
      cellLink: true,
      unicode: true,
    });
    expect(
      measures.tables.map(({ name, rows, cells, headRows }) => [
        name,
        rows,
        cells,
        headRows,
      ]),
    ).toEqual([
      ["MERGED", 89, 262, 2],
      ["NESTED", 1, 2, 0],
      ["WIDETOKENS", 2, 48, 1],
      ["MIXEDHEAD", 86, 258, 0],
      ["COLGROUP", 1, 2, 0],
      ["ROWSPANZERO", 2, 3, 0],
      ["TALLROW", 2, 2, 1],
    ]);
    for (const table of measures.tables) {
      expect(table.rightOverflow).toBe(0);
      expect(table.overflowCells).toBe(0);
      expect(table.compact).toBe(table.name === "WIDETOKENS");
      expect(parseFloat(table.padding)).toBeCloseTo(
        table.compact ? 8 / 3 : 8,
        3,
      );
      expect(parseFloat(table.fontSize)).toBeCloseTo(38 / 3, 3);
    }
    await expect(print.locator("td[rowspan='2'][colspan='2']")).toContainText(
      "NESTEDCELL",
    );
    await expect(
      print.locator("td").filter({ hasText: /^W{140}$/u }),
    ).toHaveCount(1);
    const options = normalizePdfPrintOptions({
      paperSize,
      orientation,
      marginMm: 15,
    });
    await print
      .locator(".pdf-document")
      .evaluate(markOversizedTableRows, pdfContentDimensions(options));
    const marked = await print
      .locator("tr[data-pdf-oversized-row]")
      .evaluateAll((rows) =>
        rows.map((row) => row.closest("table").caption?.textContent),
      );
    expect(marked).toContain("TALLROW");
    expect(
      marked.every((name) => name === "TALLROW" || name === "WIDETOKENS"),
    ).toBe(true);
    await print.pdf({
      path: info.outputPath(
        `${paperSize}-${orientation}${theme === "dark" ? "-dark" : ""}.pdf`,
      ),
      format: paperSize,
      landscape: orientation === "landscape",
      preferCSSPageSize: true,
      printBackground: true,
    });
  }
  expect(outbound).toEqual([]);
  await print.close();
});

test("M6-02B keeps a fresh-page-sized ordinary row intact", async ({
  page,
}, info) => {
  const options = normalizePdfPrintOptions({ paperSize: "A4", marginMm: 15 });
  await page.setContent(`<style>${buildPdfPrintCss(options)}</style>
    <main class="pdf-document"><div style="height:235mm">FILLER</div>
      <table class="pdf-table"><thead><tr><th>ORDINARYHEADER</th></tr></thead>
      <tbody><tr><td><p style="height:19mm">ORDINARYSTART</p>
      <p style="height:19mm">ORDINARYEND</p></td></tr></tbody></table></main>`);
  await page.emulateMedia({ media: "print" });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page
    .locator(".pdf-document")
    .evaluate(markOversizedTableRows, pdfContentDimensions(options));
  await expect(page.locator("tbody > tr")).toHaveCSS("break-inside", "avoid");
  await expect(page.locator("tr[data-pdf-oversized-row]")).toHaveCount(0);
  await page.pdf({
    path: info.outputPath("ordinary-row.pdf"),
    preferCSSPageSize: true,
  });
});
