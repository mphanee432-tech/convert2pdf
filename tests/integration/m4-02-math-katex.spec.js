import { expect, test } from "@playwright/test";
import { UDM_SCHEMA_VERSION, createDocumentReader } from "../../src/document";
import { serializeDocumentToMarkdown } from "../../src/exporters/markdown";
import { reconstructDocumentToPrintHtml } from "../../src/exporters/pdf";

test.use({ launchOptions: { chromiumSandbox: true } });

test("M4-02 (MATH-REG-01–18): renders complex LaTeX structures via offline KaTeX MathML into Light and Dark Chromium A4 PDFs with zero network requests, zero clipping, and truthful fallback on invalid/hostile TeX", async ({
  page,
}, info) => {
  const outbound = [];
  await page.route("**/*", (route) => {
    outbound.push(route.request().url());
    return route.abort();
  });

  let order = 0;
  const p = () => ({ sourceOrder: order++ });

  const snapshot = {
    header: {
      schemaVersion: UDM_SCHEMA_VERSION,
      id: "123e4567-e89b-42d3-a456-426614174602",
      metadata: {
        title: "M4-02 Complex Mathematics Light & Dark PDF Verification",
        lang: "en",
        dir: "ltr",
        capturedAt: "2026-12-08T04:20:00.000Z",
      },
      source: {
        adapterId: "chatgpt",
        safeUrl: "https://chatgpt.com/c/m4-02-math-e2e",
        scope: "entire",
      },
      coverage: "unknown",
      stopReason: "unproven-edge",
    },
    blocks: [
      {
        id: "m-math-1",
        provenance: p(),
        type: "conversation-message",
        role: "assistant",
        children: [
          {
            id: "h-1",
            provenance: p(),
            type: "heading",
            level: 2,
            children: [
              { type: "text", value: "Complex Mathematical Structures" },
            ],
          },
          {
            id: "p-inline",
            provenance: p(),
            type: "paragraph",
            children: [
              { type: "text", value: "Inline quadratic " },
              {
                type: "inline-math",
                math: {
                  sourceKind: "latex",
                  originalLatex: "x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}",
                  displayMode: false,
                },
              },
              { type: "text", value: " and integral " },
              {
                type: "inline-math",
                math: {
                  sourceKind: "latex",
                  originalLatex:
                    "\\int_0^{\\infty} e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}",
                  displayMode: false,
                },
              },
              { type: "text", value: "." },
            ],
          },
          {
            id: "eq-matrix-3x3",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "latex",
              originalLatex:
                "A = \\begin{bmatrix} 1 & 2 & 3 \\\\ 4 & 5 & 6 \\\\ 7 & 8 & 9 \\end{bmatrix}\\quad\\begin{pmatrix}101\\\\102\\\\103\\end{pmatrix}",
              displayMode: true,
            },
          },
          {
            id: "eq-col-vec",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "latex",
              originalLatex:
                "\\mathbf{v} = \\begin{pmatrix} \\alpha \\\\ \\beta \\\\ \\gamma \\end{pmatrix}",
              displayMode: true,
            },
          },
          {
            id: "eq-det-2x2",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "latex",
              originalLatex:
                "\\det(M) = \\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix} = ad - bc",
              displayMode: true,
            },
          },
          {
            id: "eq-native-det",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "mathml",
              originalMathml:
                '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><mrow><mo fence="true">∣</mo><mtable><mtr><mtd><mn>111</mn></mtd><mtd><mn>112</mn></mtd></mtr><mtr><mtd><mn>13</mn></mtd><mtd><mn>14</mn></mtd></mtr><mtr><mtd><mn>15</mn></mtd><mtd><mn>16</mn></mtd></mtr></mtable><mo fence="true">∣</mo></mrow></math>',
              displayMode: true,
            },
          },
          {
            id: "eq-piecewise",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "latex",
              originalLatex:
                "f(x) = \\begin{cases} x^2 & \\text{if } x < 0 \\\\ 0 & \\text{if } x = 0 \\\\ \\sqrt{x} & \\text{if } x > 0 \\end{cases}",
              displayMode: true,
            },
          },
          {
            id: "eq-aligned",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "latex",
              originalLatex:
                "\\begin{aligned} 2x + 3y &= 12 \\\\ x - y &= 1 \\end{aligned}",
              displayMode: true,
            },
          },
          {
            id: "tbl-math",
            provenance: p(),
            type: "table",
            rows: [
              [
                {
                  header: true,
                  children: [
                    {
                      id: "th-m1",
                      provenance: p(),
                      type: "paragraph",
                      children: [{ type: "text", value: "Formula" }],
                    },
                  ],
                },
                {
                  header: true,
                  children: [
                    {
                      id: "th-m2",
                      provenance: p(),
                      type: "paragraph",
                      children: [{ type: "text", value: "Expression" }],
                    },
                  ],
                },
              ],
              [
                {
                  children: [
                    {
                      id: "td-m1",
                      provenance: p(),
                      type: "paragraph",
                      children: [{ type: "text", value: "Softmax" }],
                    },
                  ],
                },
                {
                  children: [
                    {
                      id: "td-m2",
                      provenance: p(),
                      type: "paragraph",
                      children: [
                        {
                          type: "inline-math",
                          math: {
                            sourceKind: "latex",
                            originalLatex:
                              "\\sigma(z)_i = \\frac{e^{z_i}}{\\sum_{j=1}^{K} e^{z_j}}",
                            displayMode: false,
                          },
                        },
                      ],
                    },
                  ],
                },
              ],
            ],
          },
          {
            id: "eq-invalid",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "latex",
              originalLatex: "\\unknowncommand{x} + 1",
              displayMode: true,
            },
          },
          {
            id: "eq-hostile",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "latex",
              originalLatex: "\\href{javascript:window.__mathXss=1}{bad}",
              displayMode: true,
            },
          },
        ],
      },
    ],
    assets: [],
    diagnostics: [],
  };

  const sourceBefore = JSON.stringify(snapshot);
  const reader = createDocumentReader(snapshot);
  const md = await serializeDocumentToMarkdown(reader);
  expect(md.markdown).toContain("\\begin{bmatrix}");
  expect(md.markdown).toContain("\\begin{cases}");
  expect(md.markdown).toContain("\\begin{aligned}");

  for (const theme of ["light", "dark"]) {
    const out = await reconstructDocumentToPrintHtml(reader, {
      paperSize: "A4",
      orientation: "portrait",
      marginMm: 15,
      theme,
    });
    // Exactly 2 fallback warnings (eq-invalid and eq-hostile); all 9 valid equations rendered natively
    const fallbackDiags = out.diagnostics.filter(
      (d) => d.code === "pdf-latex-fallback",
    );
    expect(fallbackDiags).toHaveLength(2);

    await page.setViewportSize({ width: 794, height: 1123 });
    await page.setContent(out.html, { waitUntil: "load" });
    await page.emulateMedia({ media: "print" });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));

    const combined = page.locator('[data-math-source^="A = "]');
    await expect(combined.locator("mtable")).toHaveCount(2);
    for (const [selector, kind] of [
      [
        '[data-math-source][data-math-kind="katex-mathml"]:has(mo[stretchy="true"])',
        "katex-mathml",
      ],
      ['[data-math-kind="mathml"]', "mathml"],
    ]) {
      const determinant = page.locator(selector);
      await expect(determinant).toHaveAttribute("data-math-kind", kind);
      const dimensions = await determinant.evaluate((element) => {
        const table = element.querySelector("mtable").getBoundingClientRect();
        return [...element.querySelectorAll('mo[stretchy="true"]')].map(
          (bar) => {
            const box = bar.getBoundingClientRect();
            return {
              ratio: box.height / table.height,
              centerOffset: Math.abs(
                (box.top + box.bottom - table.top - table.bottom) / 2,
              ),
            };
          },
        );
      });
      expect(dimensions).toHaveLength(2);
      for (const { ratio, centerOffset } of dimensions) {
        expect(ratio).toBeGreaterThan(0.9);
        expect(centerOffset).toBeLessThan(3);
      }
      console.log(
        `${theme} ${kind} fence geometry: ${JSON.stringify(dimensions)}`,
      );
    }
    expect(JSON.stringify(snapshot)).toBe(sourceBefore);

    const metrics = await page.evaluate(() => {
      const mtableBoxes = [...document.querySelectorAll("math mtable")].map(
        (el) => {
          const r = el.getBoundingClientRect();
          return { w: Math.round(r.width), h: Math.round(r.height) };
        },
      );
      return {
        xss: Boolean(window.__mathXss),
        mathCount: document.querySelectorAll("math").length,
        mtableBoxes,
        fallbackCount: document.querySelectorAll(".pdf-math-fallback").length,
        overflowPx:
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      };
    });

    expect(metrics.xss).toBe(false);
    expect(metrics.mathCount).toBe(9);
    expect(metrics.mtableBoxes).toHaveLength(7);
    for (const box of metrics.mtableBoxes) {
      expect(box.w).toBeGreaterThan(20);
      expect(box.h).toBeGreaterThan(20);
    }
    expect(metrics.fallbackCount).toBe(2);
    expect(metrics.overflowPx).toBeLessThanOrEqual(1);

    const pdfBuf = await page.pdf({
      format: "A4",
      printBackground: true,
      path: info.outputPath(`m4-02-math-${theme}.pdf`),
    });
    const latin1 = pdfBuf.toString("latin1");
    expect(latin1.startsWith("%PDF-")).toBe(true);
    expect(latin1.includes("%%EOF")).toBe(true);
    expect((latin1.match(/\/Type\s*\/Font\b/gu) ?? []).length).toBeGreaterThan(
      0,
    );

    await page.screenshot({
      path: info.outputPath(`m4-02-math-${theme}.png`),
      fullPage: true,
    });
  }

  expect(outbound).toEqual([]);
});
