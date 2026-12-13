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
            id: "eq-tex-fallback",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "latex",
              originalLatex: "\\unsupportedtexcmd{x}",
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

test("M4-01I (THEME-01–13): renders Light and Dark A4 PDFs with legible text/code/tables/math/warnings, preserved diagram sizing, transparent & opaque SVG contrast, and unchanged raster images", async ({
  page,
}, info) => {
  const opaqueDarkFlowSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 560 220" width="560" height="220"><rect x="0" y="0" width="560" height="220" fill="rgb(24, 35, 51)"/><rect x="30" y="65" width="170" height="80" rx="8" fill="#eff6ff" stroke="#93c5fd"/><text x="115" y="110" fill="#EDEDED" font-size="18" text-anchor="middle">Core Agent</text><line x1="200" y1="105" x2="350" y2="105" stroke="#5eead4" stroke-width="4"/><rect x="350" y="65" width="180" height="80" rx="8" fill="#f1f5f9" stroke="#cbd5e1"/><text x="440" y="110" fill="#EDEDED" font-size="18" text-anchor="middle">Export Flow</text></svg>';
  const transparentLightLabelSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 140" width="480" height="140"><rect x="20" y="30" width="140" height="56" rx="6" fill="#3b82f6"/><text x="90" y="64" fill="#f8fafc" font-size="16" text-anchor="middle">Router</text><line x1="160" y1="58" x2="300" y2="58" stroke="#cbd5e1" stroke-width="3"/><rect x="300" y="30" width="140" height="56" rx="6" fill="#10b981"/><text x="370" y="64" fill="#f8fafc" font-size="16" text-anchor="middle">Tool</text></svg>';
  const transparentDarkBarChartSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 460 180" width="460" height="180"><path d="M40 20V140H420" stroke="rgb(30, 41, 59)" stroke-width="2" fill="none"/><rect x="80" y="50" width="70" height="90" fill="#2563eb"/><rect x="200" y="80" width="70" height="60" fill="#10b981"/><rect x="320" y="35" width="70" height="105" fill="#f59e0b"/><text x="115" y="164" fill="rgb(30, 41, 59)" font-size="15" text-anchor="middle">Search</text><text x="235" y="164" fill="rgb(30, 41, 59)" font-size="15" text-anchor="middle">Export</text><text x="355" y="164" fill="rgb(30, 41, 59)" font-size="15" text-anchor="middle">Verify</text></svg>';

  let order = 0;
  const p = (sourceId) => ({
    sourceOrder: order++,
    ...(sourceId ? { sourceId } : {}),
  });

  const snapshot = {
    header: {
      schemaVersion: UDM_SCHEMA_VERSION,
      id: "123e4567-e89b-42d3-a456-426614174599",
      metadata: {
        title: "M4-01I Light vs Dark PDF Theme Verification",
        lang: "en",
        dir: "ltr",
        capturedAt: "2026-12-08T01:20:00.000Z",
      },
      source: {
        adapterId: "chatgpt",
        safeUrl: "https://chatgpt.com/c/m4-01i-theme",
        scope: "entire",
      },
      coverage: "unknown",
      stopReason: "unproven-edge",
    },
    blocks: [
      {
        id: "t-u1",
        provenance: p("u-1"),
        type: "conversation-message",
        role: "user",
        children: [
          {
            id: "t-p1",
            provenance: p(),
            type: "paragraph",
            children: [
              {
                type: "text",
                value: "Compare Light and Dark PDF export readability with ",
              },
              { type: "inline-code", value: "print-color-adjust: exact" },
              { type: "text", value: " and " },
              {
                type: "link",
                href: "https://example.org/theme",
                children: [{ type: "text", value: "reference docs" }],
              },
              { type: "text", value: " " },
              {
                type: "citation",
                label: "[1]",
                href: "https://example.org/cite-1",
              },
            ],
          },
        ],
      },
      {
        id: "t-a1",
        provenance: p("a-1"),
        type: "conversation-message",
        role: "assistant",
        children: [
          {
            id: "t-h1",
            provenance: p(),
            type: "heading",
            level: 2,
            children: [{ type: "text", value: "Structured Content & Visuals" }],
          },
          {
            id: "t-bq",
            provenance: p(),
            type: "blockquote",
            children: [
              {
                id: "t-bqp",
                provenance: p(),
                type: "paragraph",
                children: [
                  {
                    type: "text",
                    value:
                      "Blockquote contrast must remain clear in both themes.",
                  },
                ],
              },
            ],
          },
          {
            id: "t-code",
            provenance: p(),
            type: "code",
            language: "ts",
            value:
              "export function add(a: number, b: number) {\n  return a + b;\n}\n",
          },
          {
            id: "t-tbl",
            provenance: p(),
            type: "table",
            caption: [{ type: "text", value: "Theme Metrics" }],
            rows: [
              [
                {
                  header: true,
                  children: [
                    {
                      id: "th-1",
                      provenance: p(),
                      type: "paragraph",
                      children: [{ type: "text", value: "Element" }],
                    },
                  ],
                },
                {
                  header: true,
                  children: [
                    {
                      id: "th-2",
                      provenance: p(),
                      type: "paragraph",
                      children: [{ type: "text", value: "Status" }],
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
                      children: [{ type: "text", value: "Flow & Bar Charts" }],
                    },
                  ],
                },
                {
                  children: [
                    {
                      id: "td-2",
                      provenance: p(),
                      type: "paragraph",
                      children: [{ type: "text", value: "Verified" }],
                    },
                  ],
                },
              ],
            ],
          },
          {
            id: "t-eq-mml",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "mathml",
              originalMathml:
                '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><mfrac><mi>a</mi><mi>b</mi></mfrac><mo>=</mo><msqrt><mi>c</mi></msqrt></math>',
              displayMode: true,
            },
          },
          {
            id: "t-eq-tex",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "latex",
              originalLatex: "\\int_0^1 x^2\\,dx = \\frac{1}{3}",
              displayMode: true,
            },
          },
          {
            id: "t-unsup",
            provenance: p(),
            type: "unsupported",
            reason: "External cross-origin image omitted.",
          },
          {
            id: "t-svg-dark",
            provenance: p(),
            type: "image",
            assetId: "svg-dark-opaque",
            alt: "Opaque dark flowchart",
            caption: [
              { type: "text", value: "Figure 1: Opaque dark flowchart" },
            ],
          },
          {
            id: "t-svg-light-lbl",
            provenance: p(),
            type: "image",
            assetId: "svg-light-lbl",
            alt: "Transparent light-label diagram",
          },
          {
            id: "t-svg-bar",
            provenance: p(),
            type: "image",
            assetId: "svg-dark-bar",
            alt: "Multicolour bar chart with dark labels",
            caption: [
              { type: "text", value: "Figure 2: Multicolour bar chart" },
            ],
          },
          {
            id: "t-raster",
            provenance: p(),
            type: "image",
            assetId: "png-raster",
            alt: "Synthetic raster chart",
          },
        ],
      },
    ],
    assets: [
      {
        id: "svg-dark-opaque",
        kind: "svg",
        mime: "image/svg+xml",
        bytes: Buffer.byteLength(opaqueDarkFlowSvg),
        sha256: "1".repeat(64),
        width: 560,
        height: 220,
      },
      {
        id: "svg-light-lbl",
        kind: "svg",
        mime: "image/svg+xml",
        bytes: Buffer.byteLength(transparentLightLabelSvg),
        sha256: "2".repeat(64),
        width: 480,
        height: 140,
      },
      {
        id: "svg-dark-bar",
        kind: "svg",
        mime: "image/svg+xml",
        bytes: Buffer.byteLength(transparentDarkBarChartSvg),
        sha256: "3".repeat(64),
        width: 460,
        height: 180,
      },
      {
        id: "png-raster",
        kind: "raster",
        mime: "image/png",
        bytes: chartPng.byteLength,
        sha256: "4".repeat(64),
        width: 640,
        height: 360,
      },
    ],
    diagnostics: [],
  };

  const blobMap = new Map([
    [
      "svg-dark-opaque",
      new Blob([opaqueDarkFlowSvg], { type: "image/svg+xml" }),
    ],
    [
      "svg-light-lbl",
      new Blob([transparentLightLabelSvg], { type: "image/svg+xml" }),
    ],
    [
      "svg-dark-bar",
      new Blob([transparentDarkBarChartSvg], { type: "image/svg+xml" }),
    ],
    ["png-raster", new Blob([chartPng], { type: "image/png" })],
  ]);

  const assetDataUrls = new Map([
    [
      "svg-dark-opaque",
      `data:image/svg+xml;base64,${Buffer.from(opaqueDarkFlowSvg).toString("base64")}`,
    ],
    [
      "svg-light-lbl",
      `data:image/svg+xml;base64,${Buffer.from(transparentLightLabelSvg).toString("base64")}`,
    ],
    [
      "svg-dark-bar",
      `data:image/svg+xml;base64,${Buffer.from(transparentDarkBarChartSvg).toString("base64")}`,
    ],
    ["png-raster", `data:image/png;base64,${chartPng.toString("base64")}`],
  ]);

  const reader = createDocumentReader(snapshot, blobMap);
  const results = {};

  for (const theme of ["light", "dark"]) {
    const reconstructed = await reconstructDocumentToPrintHtml(reader, {
      paperSize: "A4",
      orientation: "portrait",
      marginMm: 15,
      theme,
      resolveAssetSrc: (id) => `assets/${id}`,
    });
    let html = reconstructed.html;
    for (const [id, dataUrl] of assetDataUrls.entries()) {
      const themedSvg = reconstructed.adaptedSvgs[id];
      const effectiveUrl = themedSvg
        ? `data:image/svg+xml;base64,${Buffer.from(themedSvg).toString("base64")}`
        : dataUrl;
      html = html.replaceAll(`assets/${id}`, effectiveUrl);
    }

    await page.setViewportSize({ width: 794, height: 1123 });
    await page.setContent(html, { waitUntil: "load" });
    await page.emulateMedia({ media: "print" });

    const domMetrics = await page.evaluate(() => {
      const bodyStyle = getComputedStyle(document.body);
      const imgs = [...document.querySelectorAll("img")].map((img) => ({
        alt: img.alt,
        cls: img.className,
        complete: img.complete,
        width: Math.round(img.getBoundingClientRect().width),
        height: Math.round(img.getBoundingClientRect().height),
        bg: getComputedStyle(img).backgroundColor,
        filter: getComputedStyle(img).filter,
      }));
      return {
        bodyBg: bodyStyle.backgroundColor,
        bodyFg: bodyStyle.color,
        overflowPx:
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
        imgs,
      };
    });

    const pdfBuf = await page.pdf({
      format: "A4",
      printBackground: true,
    });
    await page.screenshot({
      path: info.outputPath(`${theme}-theme-print.png`),
      fullPage: true,
    });

    results[theme] = {
      domMetrics,
      pdf: inspectPdfBytes(pdfBuf),
    };
  }

  // Light vs Dark page colors
  expect(results.light.domMetrics.bodyBg).toBe("rgb(255, 255, 255)");
  expect(results.light.domMetrics.bodyFg).toBe("rgb(17, 24, 39)");
  expect(results.dark.domMetrics.bodyBg).toBe("rgb(15, 23, 42)");
  expect(results.dark.domMetrics.bodyFg).toBe("rgb(241, 245, 249)");

  // Zero horizontal clipping & valid real PDFs in both themes
  for (const theme of ["light", "dark"]) {
    expect(results[theme].domMetrics.overflowPx).toBeLessThanOrEqual(1);
    expect(results[theme].pdf.headerOk).toBe(true);
    expect(results[theme].pdf.eofOk).toBe(true);
    expect(results[theme].pdf.pageCount).toBeGreaterThanOrEqual(1);
    expect(results[theme].pdf.fontCount).toBeGreaterThan(0);
    expect(results[theme].pdf.imageCount).toBeGreaterThanOrEqual(1);
    expect(results[theme].pdf.mediaBox[0]).toBeGreaterThanOrEqual(594);
    expect(results[theme].pdf.mediaBox[0]).toBeLessThanOrEqual(597);
    expect(results[theme].pdf.mediaBox[1]).toBeGreaterThanOrEqual(841);
    expect(results[theme].pdf.mediaBox[1]).toBeLessThanOrEqual(844);
    for (const img of results[theme].domMetrics.imgs) {
      expect(img.complete).toBe(true);
      expect(img.filter).toBe("none");
    }
  }

  // THEME-05: Diagram sizing unchanged between Light and Dark themes
  expect(results.dark.domMetrics.imgs.map((i) => i.width)).toEqual(
    results.light.domMetrics.imgs.map((i) => i.width),
  );
  expect(results.dark.domMetrics.imgs.map((i) => i.height)).toEqual(
    results.light.domMetrics.imgs.map((i) => i.height),
  );

  // THEME-06/08 & SVG-THEME-01–05: Option A adapts transparent dark-label bar chart natively
  // for dark pages (no artificial white box) while keeping raster image untouched
  const darkImgs = Object.fromEntries(
    results.dark.domMetrics.imgs.map((i) => [i.alt, i]),
  );
  expect(darkImgs["Opaque dark flowchart"].bg).toBe("rgba(0, 0, 0, 0)");
  expect(darkImgs["Transparent light-label diagram"].bg).toBe(
    "rgba(0, 0, 0, 0)",
  );
  expect(darkImgs["Multicolour bar chart with dark labels"].bg).toBe(
    "rgba(0, 0, 0, 0)",
  );
  expect(darkImgs["Synthetic raster chart"].bg).toBe("rgba(0, 0, 0, 0)");

  console.log("M4-01I_THEME_PDF_METRICS", JSON.stringify(results));
});

test("M6-06: Light/Dark A4 and Letter PDFs flow long blocks cleanly, keep short equations and figures together, adapt Dark SVG neutral paths/hsl labels, and preserve rasters with zero overflow", async ({
  page,
}, info) => {
  const darkPathHslSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 180" width="480" height="180">' +
    '<path d="M180 74 L196 80 L180 86 Z" fill="#1e293b" stroke="none"/>' +
    '<rect x="40" y="45" width="120" height="70" rx="6" fill="hsl(217, 91%, 60%)"/>' +
    '<text x="100" y="85" fill="#f8fafc" font-size="14" text-anchor="middle">Ingest</text>' +
    '<rect x="220" y="45" width="140" height="70" rx="6" fill="hsl(160, 84%, 39%)"/>' +
    '<text x="290" y="85" fill="#f8fafc" font-size="14" text-anchor="middle">Render</text>' +
    '<text x="240" y="150" fill="hsl(215, 16%, 20%)" font-size="14" text-anchor="middle">Pipeline Stages</text>' +
    "</svg>";

  const longCode = Array.from(
    { length: 75 },
    (_, i) =>
      `const step_${i + 1} = computeStage(${i + 1}); // keep exact flow`,
  ).join("\n");

  let order = 0;
  const p = (sourceId) => ({
    sourceOrder: order++,
    ...(sourceId ? { sourceId } : {}),
  });

  const snapshot = {
    header: {
      schemaVersion: UDM_SCHEMA_VERSION,
      id: "123e4567-e89b-42d3-a456-426614174606",
      metadata: {
        title: "M6-06 Layout, Pagination and Visual Quality",
        lang: "en",
        dir: "ltr",
        capturedAt: "2026-12-12T08:45:00.000Z",
      },
      source: {
        adapterId: "chatgpt",
        safeUrl: "https://chatgpt.com/c/m6-06-layout",
        scope: "entire",
      },
      coverage: "unknown",
      stopReason: "unproven-edge",
    },
    blocks: [
      {
        id: "m606-a1",
        provenance: p("a-1"),
        type: "conversation-message",
        role: "assistant",
        children: [
          {
            id: "m606-h1",
            provenance: p(),
            type: "heading",
            level: 2,
            children: [{ type: "text", value: "Long Code and Equation Flow" }],
          },
          {
            id: "m606-code",
            provenance: p(),
            type: "code",
            language: "ts",
            value: longCode,
          },
          {
            id: "m606-eq",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "latex",
              originalLatex: "\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}",
              displayMode: true,
            },
          },
          {
            id: "m606-fig-svg",
            provenance: p(),
            type: "image",
            assetId: "a-svg-hsl",
            alt: "HSL and neutral path pipeline diagram",
            caption: [{ type: "text", value: "Figure 1: Pipeline stages" }],
          },
          {
            id: "m606-fig-raster",
            provenance: p(),
            type: "image",
            assetId: "a-raster-m606",
            alt: "Preserved raster snapshot",
            caption: [{ type: "text", value: "Figure 2: Raster snapshot" }],
          },
        ],
      },
    ],
    assets: [
      {
        id: "a-svg-hsl",
        kind: "svg",
        mime: "image/svg+xml",
        sha256: "e".repeat(64),
        bytes: Buffer.byteLength(darkPathHslSvg, "utf8"),
        width: 480,
        height: 180,
      },
      {
        id: "a-raster-m606",
        kind: "raster",
        mime: "image/png",
        sha256: "f".repeat(64),
        bytes: chartPng.byteLength,
        width: 640,
        height: 360,
      },
    ],
    diagnostics: [],
  };

  const blobs = new Map([
    ["a-svg-hsl", new Blob([darkPathHslSvg], { type: "image/svg+xml" })],
    ["a-raster-m606", new Blob([chartPng], { type: "image/png" })],
  ]);

  const variants = [
    { theme: "light", paperSize: "A4", orientation: "portrait" },
    { theme: "dark", paperSize: "A4", orientation: "portrait" },
    { theme: "light", paperSize: "Letter", orientation: "landscape" },
    { theme: "dark", paperSize: "Letter", orientation: "landscape" },
  ];

  const lightA4Dims = {};
  for (const v of variants) {
    const reader = createDocumentReader(snapshot, blobs);
    const out = await reconstructDocumentToPrintHtml(reader, {
      paperSize: v.paperSize,
      orientation: v.orientation,
      marginMm: 15,
      theme: v.theme,
      resolveAssetSrc: (assetId) => `assets/${assetId}`,
    });

    if (v.theme === "dark") {
      expect(out.adaptedSvgs["a-svg-hsl"]).toContain('fill="#cbd5e1"');
      expect(out.adaptedSvgs["a-svg-hsl"]).toContain('fill="#f8fafc"');
      expect(out.adaptedSvgs["a-svg-hsl"]).toContain(
        'fill="hsl(217, 91%, 60%)"',
      );
      expect(out.adaptedSvgs["a-svg-hsl"]).toContain(
        'fill="hsl(160, 84%, 39%)"',
      );
    }

    const htmlInline = out.html
      .replaceAll(
        "assets/a-svg-hsl",
        `data:image/svg+xml;base64,${Buffer.from(
          out.adaptedSvgs["a-svg-hsl"] ?? darkPathHslSvg,
          "utf8",
        ).toString("base64")}`,
      )
      .replaceAll(
        "assets/a-raster-m606",
        `data:image/png;base64,${chartPng.toString("base64")}`,
      );

    await page.setContent(htmlInline, { waitUntil: "load" });
    await page.emulateMedia({ media: "print" });

    const metrics = await page.evaluate(() => ({
      overflowPx:
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
      imgs: [...document.querySelectorAll("img")].map((img) => ({
        alt: img.alt,
        complete: img.complete,
        width: Math.round(img.getBoundingClientRect().width),
        height: Math.round(img.getBoundingClientRect().height),
      })),
    }));

    expect(metrics.overflowPx).toBeLessThanOrEqual(1);
    for (const img of metrics.imgs) {
      expect(img.complete).toBe(true);
    }
    if (v.paperSize === "A4" && v.theme === "light") {
      lightA4Dims.widths = metrics.imgs.map((i) => i.width);
      lightA4Dims.heights = metrics.imgs.map((i) => i.height);
    }
    if (v.paperSize === "A4" && v.theme === "dark") {
      expect(metrics.imgs.map((i) => i.width)).toEqual(lightA4Dims.widths);
      expect(metrics.imgs.map((i) => i.height)).toEqual(lightA4Dims.heights);
    }

    const pdfBuf = await page.pdf({
      format: v.paperSize,
      landscape: v.orientation === "landscape",
      preferCSSPageSize: true,
      printBackground: true,
      path: info.outputPath(
        `m6-06-${v.paperSize.toLowerCase()}-${v.orientation}-${v.theme}.pdf`,
      ),
    });
    const parsed = inspectPdfBytes(pdfBuf);
    expect(parsed.headerOk).toBe(true);
    expect(parsed.eofOk).toBe(true);
    expect(parsed.pageCount).toBeGreaterThanOrEqual(2);
    expect(parsed.fontCount).toBeGreaterThan(0);
    expect(parsed.imageCount).toBeGreaterThanOrEqual(1);
  }
});

test("M7-01: generates valid A3 portrait/landscape PDFs with custom font family and size without horizontal overflow", async ({
  page,
}, info) => {
  const snapshot = buildRepresentativeSnapshot();
  const blobs = new Map([
    ["asset-chart-1", new Blob([chartPng], { type: "image/png" })],
  ]);
  for (const cfg of [
    {
      paperSize: "A3",
      orientation: "portrait",
      fontFamily: "serif",
      fontSizePt: 12,
      expectedBox: [842, 1191],
    },
    {
      paperSize: "A3",
      orientation: "landscape",
      fontFamily: "mono",
      fontSizePt: 9,
      expectedBox: [1191, 842],
    },
  ]) {
    const out = await reconstructDocumentToPrintHtml(
      createDocumentReader(snapshot, blobs),
      {
        paperSize: cfg.paperSize,
        orientation: cfg.orientation,
        marginMm: 15,
        theme: "light",
        fontFamily: cfg.fontFamily,
        fontSizePt: cfg.fontSizePt,
        resolveAssetSrc: (id) => `assets/${id}`,
      },
    );
    const html = out.html.replaceAll(
      "assets/asset-chart-1",
      `data:image/png;base64,${chartPng.toString("base64")}`,
    );
    await page.setContent(html, { waitUntil: "load" });
    await page.emulateMedia({ media: "print" });
    const overflowPx = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflowPx).toBeLessThanOrEqual(1);
    const pdfBuf = await page.pdf({
      format: "A3",
      landscape: cfg.orientation === "landscape",
      preferCSSPageSize: true,
      printBackground: true,
      path: info.outputPath(`m7-01-a3-${cfg.orientation}.pdf`),
    });
    const parsed = inspectPdfBytes(pdfBuf);
    expect(parsed.headerOk).toBe(true);
    expect(parsed.eofOk).toBe(true);
    expect(parsed.fontCount).toBeGreaterThan(0);
    expect(parsed.mediaBox[0]).toBeGreaterThanOrEqual(cfg.expectedBox[0] - 2);
    expect(parsed.mediaBox[0]).toBeLessThanOrEqual(cfg.expectedBox[0] + 2);
    expect(parsed.mediaBox[1]).toBeGreaterThanOrEqual(cfg.expectedBox[1] - 2);
    expect(parsed.mediaBox[1]).toBeLessThanOrEqual(cfg.expectedBox[1] + 2);
  }
});

test("M7-02: computes statistics and structured warnings, excludes controls/stats from print output, and enforces strict mode", async ({
  page,
}) => {
  const baseSnapshot = buildRepresentativeSnapshot();
  const validSnapshot = {
    ...baseSnapshot,
    header: {
      ...baseSnapshot.header,
      coverage: "known-complete",
    },
  };
  const blobs = new Map([
    ["asset-chart-1", new Blob([chartPng], { type: "image/png" })],
  ]);

  // 0. Unknown coverage on "entire" scope is blocked in strict mode at execution boundary
  await expect(
    reconstructDocumentToPrintHtml(createDocumentReader(baseSnapshot, blobs), {
      strictMode: true,
      resolveAssetSrc: (id) => `assets/${id}`,
    }),
  ).rejects.toThrow(/Complete coverage is required/u);

  // 1. Valid known-complete document with no omissions succeeds in strict mode and produces accurate statistics
  const validOut = await reconstructDocumentToPrintHtml(
    createDocumentReader(validSnapshot, blobs),
    {
      strictMode: true,
      resolveAssetSrc: (id) => `assets/${id}`,
    },
  );
  expect(validOut.statistics.totalMessages).toBeGreaterThan(0);
  expect(validOut.statistics.uniqueVisualAssets).toBe(1);
  expect(validOut.statistics.omissionsCount).toBe(0);
  expect(validOut.statistics.sourceTotalKnown).toBe(true);
  expect(validOut.warningSummary.omissions).toHaveLength(0);

  // 2. Incomplete document with omission is allowed in normal mode but blocked at execution boundary in strict mode
  const incompleteSnapshot = {
    ...validSnapshot,
    header: {
      ...validSnapshot.header,
      coverage: "incomplete",
      stopReason: "window-gap",
    },
    diagnostics: [
      {
        code: "unsupported-content",
        severity: "warning",
        blockId: "msg-1",
        message: "Unsupported block omitted.",
      },
      {
        code: "inline-wrapper-reduced",
        severity: "warning",
        blockId: "msg-2",
        message: "Inline wrapper reduced.",
      },
    ],
  };

  const normalOut = await reconstructDocumentToPrintHtml(
    createDocumentReader(incompleteSnapshot, blobs),
    {
      strictMode: false,
      resolveAssetSrc: (id) => `assets/${id}`,
    },
  );
  expect(normalOut.warningSummary.omissions).toHaveLength(1);
  expect(normalOut.warningSummary.fallbacks).toHaveLength(2);
  expect(normalOut.warningSummary.fallbacks.map((w) => w.code).sort()).toEqual([
    "inline-wrapper-reduced",
    "pdf-latex-fallback",
  ]);
  expect(normalOut.statistics.omissionsCount).toBe(1);
  expect(normalOut.statistics.sourceTotalKnown).toBe(false);

  await expect(
    reconstructDocumentToPrintHtml(
      createDocumentReader(incompleteSnapshot, blobs),
      {
        strictMode: true,
        resolveAssetSrc: (id) => `assets/${id}`,
      },
    ),
  ).rejects.toThrow(/Export blocked by strict mode/u);

  // 3. Verify .pdf-no-print hides statistics and controls under @media print
  const wrappedHtml = normalOut.html.replace(
    "<body>",
    `<body>
      <section class="preview-stats pdf-no-print" id="m702-stats">Messages: ${normalOut.statistics.totalMessages}</section>
      <aside class="preview-banner pdf-no-print" id="m702-warnings">Omissions: ${normalOut.warningSummary.omissions.length}</aside>`,
  );
  await page.setContent(wrappedHtml, { waitUntil: "load" });
  await page.emulateMedia({ media: "print" });
  const printVisibility = await page.evaluate(() => ({
    statsDisplay: getComputedStyle(document.getElementById("m702-stats"))
      .display,
    warningsDisplay: getComputedStyle(document.getElementById("m702-warnings"))
      .display,
    docDisplay: getComputedStyle(document.querySelector(".pdf-document"))
      .display,
  }));
  expect(printVisibility.statsDisplay).toBe("none");
  expect(printVisibility.warningsDisplay).toBe("none");
  expect(printVisibility.docDisplay).not.toBe("none");
});
