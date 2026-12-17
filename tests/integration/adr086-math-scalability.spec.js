import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const origin = "https://chatgpt.com";
const bundle = new Map();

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
        entry: path.resolve(root, "src/exporters/pdf/index.ts"),
        formats: ["es"],
      },
      rollupOptions: {
        output: { inlineDynamicImports: true },
      },
    },
  });
  bundle.set("/bundle/pdf.js", output[0].output[0].code);
});

function countPdfPages(pdfBuffer) {
  const latin1 = pdfBuffer.toString("latin1");
  const matches = latin1.match(/\/Type\s*\/Page\b(?!s)/gu);
  return matches ? matches.length : 0;
}

test("ADR 086: renders representative mathematics-heavy PDFs at ~100, ~500, and ~1,000 actual pages (>5,000 LaTeX-only equations) plus >32,768-char MathML", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await page.route(`${origin}/**`, (route) => {
    const url = new URL(route.request().url());
    if (bundle.has(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: bundle.get(url.pathname),
      });
    }
    if (url.pathname === "/c/adr086-math-pdf") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>ADR 086 Math PDF</title></head><body></body></html>`,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  // Calibrated from actual Chromium A4 pagination (~2.44 sections/page, 6 equations/section = ~14.6 eq/page):
  // 100p: 250 sections = 1,500 equations; 500p: 1,250 sections = 7,500 equations; 1000p: 2,500 sections = 15,000 equations
  const workloads = [
    { label: "100p-math", sections: 250, minPages: 95 },
    { label: "500p-math", sections: 1_250, minPages: 480 },
    { label: "1000p-math", sections: 2_500, minPages: 950 },
  ];

  const metrics = [];
  for (const w of workloads) {
    await page.goto(`${origin}/c/adr086-math-pdf`);
    const built = await page.evaluate(async ({ label, sections }) => {
      const { reconstructDocumentToPrintHtml } =
        await import("https://chatgpt.com/bundle/pdf.js");

      const blocks = [];
      let order = 0;
      const prose =
        "Consider the continuous differentiable manifold and its spectral decomposition over the Hilbert space, where the following identity holds for every bounded linear operator and orthogonal basis vector: ";

      // Include a valid >32,768-char 21x21 MathML matrix in the first section.
      const largeRows = [];
      for (let r = 0; r < 21; r++) {
        const cells = [];
        for (let c = 0; c < 21; c++) {
          cells.push(
            `<mtd><msub><mi>a</mi><mrow><mn>${r + 1}</mn><mo>,</mo><mn>${c + 1}</mn></mrow></msub></mtd>`,
          );
        }
        largeRows.push(`<mtr>${cells.join("")}</mtr>`);
      }
      const largeMathML = `<math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><mrow><mo>[</mo><mtable>${largeRows.join("")}</mtable><mo>]</mo></mrow></math>`;

      for (let s = 0; s < sections; s++) {
        const children = [
          {
            id: `h-${s}`,
            type: "heading",
            level: 3,
            provenance: { sourceOrder: order++ },
            children: [
              {
                type: "text",
                value:
                  s === 0
                    ? `FIRST_MATH_MARKER Section ${s + 1}`
                    : s === sections - 1
                      ? `LAST_MATH_MARKER Section ${s + 1}`
                      : `Theorem and Derivation ${s + 1}`,
              },
            ],
          },
          {
            id: `p1-${s}`,
            type: "paragraph",
            provenance: { sourceOrder: order++ },
            children: [
              { type: "text", value: prose },
              {
                type: "inline-math",
                math: {
                  sourceKind: "latex",
                  displayMode: false,
                  originalLatex: `P_{${s + 1}}(x) = \\sum_{k=0}^{n} a_k x^k`,
                },
              },
              { type: "text", value: " with roots " },
              {
                type: "inline-math",
                math: {
                  sourceKind: "latex",
                  displayMode: false,
                  originalLatex: `x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}`,
                },
              },
              { type: "text", value: " and norm " },
              {
                type: "inline-math",
                math: {
                  sourceKind: "latex",
                  displayMode: false,
                  originalLatex: `\\|f\\|_2 = \\left(\\int_0^1 |f(t)|^2\\,dt\\right)^{1/2}`,
                },
              },
              { type: "text", value: "." },
            ],
          },
          {
            id: `eq1-${s}`,
            type: "equation",
            provenance: { sourceOrder: order++ },
            math: {
              sourceKind: "latex",
              displayMode: true,
              originalLatex: `\\int_0^{\\infty} e^{-\\alpha x^2}\\,dx = \\frac{1}{2}\\sqrt{\\frac{\\pi}{\\alpha}},\\quad \\alpha = ${s + 1}`,
            },
          },
          {
            id: `eq2-${s}`,
            type: "equation",
            provenance: { sourceOrder: order++ },
            math: {
              sourceKind: "latex",
              displayMode: true,
              originalLatex: `A_{${s + 1}} = \\begin{bmatrix} 1 & \\lambda & 0 \\\\ 0 & 1 & \\lambda \\\\ 0 & 0 & 1 \\end{bmatrix},\\quad g(x) = \\begin{cases} x^2 + 1 & x \\ge 0 \\\\ -\\sqrt{|x|} & x < 0 \\end{cases}`,
            },
          },
          {
            id: `eq3-${s}`,
            type: "equation",
            provenance: { sourceOrder: order++ },
            math: {
              sourceKind: "latex",
              displayMode: true,
              originalLatex: `\\begin{aligned} f'(x) &= \\frac{d}{dx}\\left(\\frac{\\sqrt{x^2+1}}{x-1}\\right) \\\\ &= \\frac{x(x-1) - (x^2+1)}{(x-1)^2\\sqrt{x^2+1}} \\end{aligned}`,
            },
          },
        ];

        if (s === 0) {
          children.push({
            id: "large-mathml-20x20",
            type: "equation",
            provenance: { sourceOrder: order++ },
            math: {
              sourceKind: "mathml",
              displayMode: true,
              originalMathml: largeMathML,
            },
          });
        }

        blocks.push({
          id: `msg-${s}`,
          type: "conversation-message",
          role: s % 2 === 0 ? "user" : "assistant",
          provenance: { sourceOrder: order++ },
          children,
        });
      }

      const reader = {
        header: {
          schemaVersion: "1.0.0-draft.1",
          id: "55555555-5555-4555-8555-555555555555",
          metadata: {
            title: `ADR 086 ${label}`,
            capturedAt: "2026-12-17T00:00:00.000Z",
          },
          source: {
            adapterId: "chatgpt",
            safeUrl: "https://chatgpt.com/c/adr086-math-pdf",
            scope: "entire",
          },
          coverage: "known-complete",
          stopReason: "complete",
        },
        assets: [],
        diagnostics: [],
        async *blocks() {
          for (const b of blocks) yield b;
        },
        async readAsset() {
          return null;
        },
      };

      const t0 = performance.now();
      const res = await reconstructDocumentToPrintHtml(reader, {
        strictMode: true,
        paperSize: "A4",
        orientation: "portrait",
        marginMm: 15,
      });
      const reconMs = Math.round(performance.now() - t0);
      const katexCount = (
        res.html.match(/data-math-kind="katex-mathml"/gu) ?? []
      ).length;
      const nativeCount = (res.html.match(/data-math-kind="mathml"/gu) ?? [])
        .length;

      return {
        reconMs,
        htmlBytes: res.html.length,
        diagnostics: res.diagnostics,
        katexCount,
        nativeCount,
        largeMathmlChars: largeMathML.length,
        hasFirst: res.html.includes("FIRST_MATH_MARKER"),
        hasLast: res.html.includes("LAST_MATH_MARKER"),
        html: res.html,
      };
    }, w);

    expect(built.diagnostics, w.label).toEqual([]);
    expect(built.katexCount, w.label).toBe(w.sections * 6);
    expect(built.nativeCount, w.label).toBe(1);
    expect(built.largeMathmlChars, w.label).toBeGreaterThan(32_768);
    expect(built.hasFirst, w.label).toBe(true);
    expect(built.hasLast, w.label).toBe(true);

    await page.setContent(built.html, { waitUntil: "load" });
    const tPdf = performance.now();
    const pdfBuf = await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
    });
    const pdfMs = Math.round(performance.now() - tPdf);
    const actualPages = countPdfPages(pdfBuf);
    const rssMiB = Math.round(process.memoryUsage().rss / (1024 * 1024));

    const entry = {
      label: w.label,
      sections: w.sections,
      equationsRendered: built.katexCount + built.nativeCount,
      actualPages,
      reconMs: built.reconMs,
      pdfMs,
      pdfBytes: pdfBuf.byteLength,
      rssMiB,
    };
    metrics.push(entry);
    console.log("ADR086_MATH_PDF_BENCH:", JSON.stringify(entry));

    expect(actualPages, w.label).toBeGreaterThanOrEqual(w.minPages);
  }
});
