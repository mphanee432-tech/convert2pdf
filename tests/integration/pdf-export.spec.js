import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import oracle from "../../experiments/poc-04-07/oracle.json" with { type: "json" };
import { UDM_SCHEMA_VERSION, createDocumentReader } from "../../src/document";
import { reconstructDocumentToPrintHtml } from "../../src/exporters/pdf";

test.use({ launchOptions: { chromiumSandbox: true } });

const chartPng = readFileSync(
  new URL("../../experiments/poc-05/synthetic-chart.png", import.meta.url),
);

function inspectPdfBytes(buf) {
  const latin1 = buf.toString("latin1");
  const headerOk = latin1.startsWith("%PDF-");
  const eofOk = latin1.includes("%%EOF");
  const pageMatches = latin1.match(/\/Type\s*\/Page\b(?!s)/gu) ?? [];
  const fontMatches = latin1.match(/\/Type\s*\/Font\b/gu) ?? [];
  const imageMatches = latin1.match(/\/Subtype\s*\/Image\b/gu) ?? [];
  const mediaBoxMatch =
    /\/MediaBox\s*\[\s*0\s+0\s+([0-9.]+)\s+([0-9.]+)\s*\]/u.exec(latin1);
  return {
    bytes: buf.byteLength,
    headerOk,
    eofOk,
    pageCount: pageMatches.length,
    fontCount: fontMatches.length,
    imageCount: imageMatches.length,
    mediaBox: mediaBoxMatch
      ? [
          Math.round(Number(mediaBoxMatch[1])),
          Math.round(Number(mediaBoxMatch[2])),
        ]
      : null,
  };
}

function buildRepresentativeSnapshot() {
  let order = 0;
  const p = (sourceId) => ({
    sourceOrder: order++,
    ...(sourceId ? { sourceId } : {}),
  });

  return {
    header: {
      schemaVersion: UDM_SCHEMA_VERSION,
      id: "123e4567-e89b-42d3-a456-426614174520",
      metadata: {
        title: "M4-01 PDF Fidelity & Pagination Fixture",
        lang: "en",
        dir: "ltr",
        capturedAt: "2026-12-06T12:30:00.000Z",
      },
      source: {
        adapterId: "chatgpt",
        safeUrl: "https://chatgpt.com/c/m4-01-fixture",
        scope: "entire",
      },
      coverage: "unknown",
      stopReason: "unproven-edge",
    },
    blocks: [
      {
        id: "m-1",
        provenance: p("u-1"),
        type: "conversation-message",
        role: "user",
        children: [
          {
            id: "p-u1",
            provenance: p(),
            type: "paragraph",
            children: [
              {
                type: "text",
                value:
                  "Generate a representative document with Unicode, math, wide code, tables, and a chart.",
              },
            ],
          },
        ],
      },
      {
        id: "m-2",
        provenance: p("a-1"),
        type: "conversation-message",
        role: "assistant",
        children: [
          {
            id: "h-1",
            provenance: p(),
            type: "heading",
            level: 2,
            children: [{ type: "text", value: "Multilingual, Math & Visuals" }],
          },
          ...(oracle.unicode ?? []).map((entry) => ({
            id: `uni-${entry.id}`,
            provenance: p(),
            type: "paragraph",
            children: [{ type: "text", value: `${entry.id}: ${entry.text}` }],
          })),
          {
            id: "eq-mml",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "mathml",
              originalMathml:
                '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><mfrac><mrow><mo>-</mo><mi>b</mi></mrow><mrow><mn>2</mn><mi>a</mi></mrow></mfrac></math>',
              displayMode: true,
            },
          },
          {
            id: "eq-tex",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "latex",
              originalLatex: "\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}",
              displayMode: true,
            },
          },
          {
            id: "code-wide",
            provenance: p(),
            type: "code",
            language: "typescript",
            value:
              "  const veryLongIdentifierLine = '0123456789_ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789_ABCDEFGHIJKLMNOPQRSTUVWXYZ_END';\n\treturn veryLongIdentifierLine;\n",
          },
          {
            id: "tbl-wide",
            provenance: p(),
            type: "table",
            caption: [{ type: "text", value: "Benchmark Summary" }],
            rows: [
              [
                {
                  header: true,
                  children: [
                    {
                      id: "th-1",
                      provenance: p(),
                      type: "paragraph",
                      children: [{ type: "text", value: "Metric" }],
                    },
                  ],
                },
                {
                  header: true,
                  colSpan: 2,
                  children: [
                    {
                      id: "th-2",
                      provenance: p(),
                      type: "paragraph",
                      children: [{ type: "text", value: "Observed Value" }],
                    },
                  ],
                },
              ],
              [
                {
                  children: [
                    {
                      id: "td-1",
                      provenance: p(),
                      type: "paragraph",
                      children: [{ type: "text", value: "Searchable Text" }],
                    },
                  ],
                },
                {
                  children: [
                    {
                      id: "td-2",
                      provenance: p(),
                      type: "paragraph",
                      children: [{ type: "text", value: "Preserved" }],
                    },
                  ],
                },
                {
                  children: [
                    {
                      id: "td-3",
                      provenance: p(),
                      type: "paragraph",
                      children: [{ type: "text", value: "No Clipping" }],
                    },
                  ],
                },
              ],
            ],
          },
          {
            id: "img-chart",
            provenance: p(),
            type: "image",
            assetId: "asset-chart",
            alt: "Synthetic Performance Chart",
            caption: [{ type: "text", value: "Figure 1: Local raster asset" }],
          },
          ...Array.from({ length: 18 }, (_, i) => ({
            id: `lp-${i + 1}`,
            provenance: p(),
            type: "paragraph",
            children: [
              {
                type: "text",
                value: `Paragraph ${i + 1}: Verifying natural multi-page flow, searchable ordinary text, heading break-after avoidance, and absence of silent clipping across print page boundaries in M4-01.`,
              },
            ],
          })),
        ],
      },
    ],
    assets: [
      {
        id: "asset-chart",
        kind: "raster",
        mime: "image/png",
        bytes: chartPng.byteLength,
      },
    ],
    diagnostics: [],
  };
}

test("M4-01-AC-05/11: generates real multi-page A4 portrait and Letter landscape PDFs with embedded raster image, searchable text fonts, and zero horizontal clipping", async ({
  page,
}) => {
  const snapshot = buildRepresentativeSnapshot();
  const outbound = [];
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("http://127.0.0.1/")) {
      if (url.endsWith("/assets/chart.png")) {
        return route.fulfill({
          status: 200,
          contentType: "image/png",
          body: chartPng,
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: "<!doctype html><html><body></body></html>",
      });
    }
    outbound.push(url);
    return route.abort();
  });

  await page.goto("http://127.0.0.1/preview");

  async function renderAndPrint(opts, pdfFormat, landscape) {
    const reconstructed = await reconstructDocumentToPrintHtml(
      createDocumentReader(snapshot),
      {
        ...opts,
        resolveAssetSrc: (id) =>
          id === "asset-chart" ? "assets/chart.png" : undefined,
      },
    );
    await page.setContent(reconstructed.html, { waitUntil: "load" });
    await page.emulateMedia({ media: "print" });

    const layoutCheck = await page.evaluate(() => {
      const img = document.querySelector("img.pdf-image");
      const code = document.querySelector("pre.pdf-code");
      const tbl = document.querySelector("table.pdf-table");
      return {
        textLength: document.body.innerText.length,
        hasOrderFirst:
          document.body.innerText.indexOf("Paragraph 1:") <
          document.body.innerText.indexOf("Paragraph 18:"),
        hasUnicode:
          document.body.innerText.includes("తెలుగు") &&
          document.body.innerText.includes("العربية"),
        hasMathml: Boolean(document.querySelector("math mfrac")),
        imgLoaded: Boolean(img && img.complete && img.naturalWidth > 0),
        docOverflowPx:
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
        codeOverflowPx: code ? code.scrollWidth - code.clientWidth : 0,
        tableOverflowPx: tbl ? tbl.scrollWidth - tbl.clientWidth : 0,
      };
    });

    const pdfBuf = await page.pdf({
      format: pdfFormat,
      landscape,
      preferCSSPageSize: true,
      printBackground: true,
    });
    return {
      layoutCheck,
      pdf: inspectPdfBytes(pdfBuf),
      diagnostics: reconstructed.diagnostics.map((d) => d.code),
    };
  }

  const a4 = await renderAndPrint(
    { paperSize: "A4", orientation: "portrait", marginMm: 15 },
    "A4",
    false,
  );
  const letterLandscape = await renderAndPrint(
    { paperSize: "Letter", orientation: "landscape", marginMm: 20 },
    "Letter",
    true,
  );

  console.log(
    "M4-01_PDF_ARTIFACT_METRICS",
    JSON.stringify({
      a4: { ...a4.pdf, overflowPx: a4.layoutCheck.docOverflowPx },
      letterLandscape: {
        ...letterLandscape.pdf,
        overflowPx: letterLandscape.layoutCheck.docOverflowPx,
      },
    }),
  );

  expect(outbound).toEqual([]);

  for (const variant of [a4, letterLandscape]) {
    expect(variant.layoutCheck.hasOrderFirst).toBe(true);
    expect(variant.layoutCheck.hasUnicode).toBe(true);
    expect(variant.layoutCheck.hasMathml).toBe(true);
    expect(variant.layoutCheck.imgLoaded).toBe(true);
    expect(variant.layoutCheck.docOverflowPx).toBeLessThanOrEqual(2);
    expect(variant.layoutCheck.codeOverflowPx).toBeLessThanOrEqual(2);
    expect(variant.layoutCheck.tableOverflowPx).toBeLessThanOrEqual(2);

    expect(variant.pdf.headerOk).toBe(true);
    expect(variant.pdf.eofOk).toBe(true);
    expect(variant.pdf.bytes).toBeGreaterThan(5_000);
    expect(variant.pdf.pageCount).toBeGreaterThanOrEqual(2);
    expect(variant.pdf.fontCount).toBeGreaterThanOrEqual(1);
    expect(variant.pdf.imageCount).toBeGreaterThanOrEqual(1);
    expect(variant.diagnostics).toContain("pdf-latex-fallback");
  }

  // A4 portrait ~595x842 pt; Letter landscape ~792x612 pt
  expect(a4.pdf.mediaBox).toEqual([595, 842]);
  expect(letterLandscape.pdf.mediaBox).toEqual([792, 612]);
});

test("M4-01-AC-09: hostile HTML/MathML/URL/remote-asset UDM executes zero scripts and triggers zero outbound requests in CSP-free Chromium", async ({
  page,
}) => {
  const outbound = [];
  page.on("request", (req) => outbound.push(req.url()));

  const hostileReader = {
    header: {
      schemaVersion: UDM_SCHEMA_VERSION,
      id: "123e4567-e89b-42d3-a456-426614174521",
      metadata: {
        title: '<img src=x onerror="window.__pdfXss=1">',
        lang: "en",
        dir: "ltr",
        capturedAt: "2026-12-06T12:30:00.000Z",
      },
      source: {
        adapterId: "chatgpt",
        safeUrl: "javascript:window.__pdfXss=1",
        scope: "entire",
      },
      coverage: "unknown",
      stopReason: "unproven-edge",
    },
    assets: [
      {
        id: "remote-1",
        kind: "raster",
        mime: "image/png",
        bytes: 67,
      },
    ],
    diagnostics: [],
    async *blocks() {
      yield {
        id: "m-hostile",
        provenance: { sourceOrder: 0 },
        type: "conversation-message",
        role: "assistant",
        children: [
          {
            id: "p-h1",
            provenance: { sourceOrder: 1 },
            type: "paragraph",
            children: [
              {
                type: "text",
                value:
                  '<script>window.__pdfXss=1</script><img src="https://evil.example/p.png" onerror="window.__pdfXss=1">',
              },
            ],
          },
          {
            id: "eq-h1",
            provenance: { sourceOrder: 2 },
            type: "equation",
            math: {
              sourceKind: "mathml",
              originalMathml:
                '<math xmlns="http://www.w3.org/1998/Math/MathML"><annotation-xml><svg onload="window.__pdfXss=1"/></annotation-xml></math>',
              displayMode: true,
            },
          },
          {
            id: "img-h1",
            provenance: { sourceOrder: 3 },
            type: "image",
            assetId: "remote-1",
            alt: "Blocked remote",
          },
        ],
      };
    },
    async getAsset() {
      return undefined;
    },
  };

  const res = await reconstructDocumentToPrintHtml(hostileReader, {
    resolveAssetSrc: () => "https://evil.example/leak.png",
  });

  await page.setContent(res.html, { waitUntil: "load" });
  const xss = await page.evaluate(() => Boolean(window.__pdfXss));
  expect(xss).toBe(false);
  expect(outbound).toEqual([]);
});
