import { describe, expect, test } from "vitest";
import { KATEX_RENDER_LIMITS } from "../../src/exporters/pdf/math-render";
import { UDM_SCHEMA_VERSION, createDocumentReader } from "../../src/document";
import type { Block, DocumentSnapshot } from "../../src/document";
import { serializeDocumentToMarkdown } from "../../src/exporters/markdown";
import {
  createKatexRenderBudget,
  reconstructDocumentToPrintHtml,
  renderLatexToSafeMathML,
  sanitizePresentationMathML,
  stripOuterMathDelimiters,
} from "../../src/exporters/pdf";

function makeMathSnapshot(blocks: Block[]): DocumentSnapshot {
  return {
    header: {
      schemaVersion: UDM_SCHEMA_VERSION,
      id: "123e4567-e89b-42d3-a456-426614174600",
      metadata: {
        title: "M4-02 Offline Math Verification",
        lang: "en",
        dir: "ltr",
        capturedAt: "2026-12-08T04:15:00.000Z",
      },
      source: {
        adapterId: "chatgpt",
        safeUrl: "https://chatgpt.com/c/m4-02-math",
        scope: "entire",
      },
      coverage: "unknown",
      stopReason: "unproven-edge",
    },
    blocks,
    assets: [],
    diagnostics: [],
  };
}

describe("M4-02 Native MathML first + validated offline KaTeX fallback", () => {
  test("MATH-REG-01–09, MATH-REG-12: renders all 5 failing structures (3x3 matrix, column vector, 2x2 determinant, piecewise cases, aligned equations) plus inline/fractions/roots/integrals without mutating UDM or Markdown", async () => {
    const tex3x3 =
      "\\begin{bmatrix} 1 & 2 & 3 \\\\ 4 & 5 & 6 \\\\ 7 & 8 & 9 \\end{bmatrix}";
    const texVec =
      "\\begin{pmatrix} \\alpha \\\\ \\beta \\\\ \\gamma \\end{pmatrix}";
    const texDet =
      "\\det(A) = \\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix} = ad - bc";
    const texPiecewise =
      "f(x) = \\begin{cases} x^2 & x < 0 \\\\ 0 & x = 0 \\\\ \\sqrt{x} & x > 0 \\end{cases}";
    const texAligned =
      "\\begin{aligned} 2x + y &= 5 \\\\ x - 3y &= -1 \\end{aligned}";
    const texDelimited = "$$\\sum_{k=1}^{n} \\frac{1}{k^2}$$";

    let order = 0;
    const p = () => ({ sourceOrder: order++ });
    const snapshot = makeMathSnapshot([
      {
        id: "m-math",
        provenance: p(),
        type: "conversation-message",
        role: "assistant",
        children: [
          {
            id: "p-inline",
            provenance: p(),
            type: "paragraph",
            children: [
              { type: "text", value: "Inline " },
              {
                type: "inline-math",
                math: {
                  sourceKind: "latex",
                  originalLatex: "\\frac{\\sqrt[3]{x}}{1+y^2}",
                  displayMode: false,
                },
              },
            ],
          },
          {
            id: "eq-native",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "mathml",
              originalMathml:
                '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><mtable rowspacing="0.16em" columnspacing="1em"><mtr><mtd><mn>1</mn></mtd><mtd><mn>0</mn></mtd></mtr></mtable></math>',
              displayMode: true,
            },
          },
          {
            id: "eq-3x3",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "latex",
              originalLatex: tex3x3,
              displayMode: true,
            },
          },
          {
            id: "eq-vec",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "latex",
              originalLatex: texVec,
              displayMode: true,
            },
          },
          {
            id: "eq-det",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "latex",
              originalLatex: texDet,
              displayMode: true,
            },
          },
          {
            id: "eq-piecewise",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "latex",
              originalLatex: texPiecewise,
              displayMode: true,
            },
          },
          {
            id: "eq-aligned",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "latex",
              originalLatex: texAligned,
              displayMode: true,
            },
          },
          {
            id: "eq-delimited",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "latex",
              originalLatex: texDelimited,
              displayMode: true,
            },
          },
        ],
      },
    ]);

    const beforeJson = JSON.stringify(snapshot);
    const reader = createDocumentReader(snapshot);
    const md = await serializeDocumentToMarkdown(reader);
    const pdf = await reconstructDocumentToPrintHtml(reader);

    // UDM immutable & Markdown preserves exact original LaTeX
    expect(JSON.stringify(snapshot)).toBe(beforeJson);
    expect(md.markdown).toContain(tex3x3);
    expect(md.markdown).toContain(texVec);
    expect(md.markdown).toContain(texPiecewise);
    expect(md.markdown).toContain(texAligned);

    // Zero fallback diagnostics for all valid expressions
    expect(pdf.diagnostics).toEqual([]);
    expect(pdf.html).not.toContain('data-math-kind="latex-fallback"');
    // Priority 1 native MathML with <mtable rowspacing/columnspacing> preserved
    expect(pdf.html).toContain('data-math-kind="mathml"');
    // Priority 2 KaTeX MathML rendered cleanly with zero <annotation> leakage
    expect(pdf.html).toContain('data-math-kind="katex-mathml"');
    expect(pdf.html).not.toContain("<annotation");
    // Verify key mathematical glyphs/values in rendered MathML
    expect(pdf.html).toContain("<mn>9</mn>");
    expect(pdf.html).toContain("<mi>α</mi>");
    expect(pdf.html).toContain("<mi>β</mi>");
    expect(pdf.html).toContain("<mi>γ</mi>");
    expect(pdf.html).toContain('<mo fence="true" stretchy="true">∣</mo>');
    expect(pdf.html).toContain('<mo fence="true">{</mo>');
    expect(pdf.html).toContain("<mroot>");
    // Outer delimiters stripped on temp input only
    expect(stripOuterMathDelimiters("$$x^2$$")).toBe("x^2");
    expect(stripOuterMathDelimiters("\\[a+b\\]")).toBe("a+b");
    expect(stripOuterMathDelimiters("\\(c+d\\)")).toBe("c+d");
  });

  test("MATH-REG-13, MATH-REG-14, MATH-REG-17: rejects invalid LaTeX, hostile TeX, macro bombs, deep nesting, oversized input, and prevents macro leakage between equations", () => {
    const budget = createKatexRenderBudget();

    // Invalid LaTeX -> safe error
    const invalid = renderLatexToSafeMathML(
      "\\nonexistentcommand{x}",
      true,
      sanitizePresentationMathML,
      budget,
    );
    expect(invalid.ok).toBe(false);

    // Hostile \href / \htmlData (trust: false rejects)
    const hostileHref = renderLatexToSafeMathML(
      "\\href{javascript:alert(1)}{click}",
      false,
      sanitizePresentationMathML,
      budget,
    );
    expect(hostileHref.ok).toBe(false);

    const hostileHtml = renderLatexToSafeMathML(
      "\\htmlData{onclick=alert(1)}{x}",
      false,
      sanitizePresentationMathML,
      budget,
    );
    expect(hostileHtml.ok).toBe(false);

    // Macro bomb -> bounded by maxExpand: 1000
    const macroBomb = renderLatexToSafeMathML(
      "\\def\\a{\\a\\a}\\a",
      true,
      sanitizePresentationMathML,
      budget,
    );
    expect(macroBomb.ok).toBe(false);

    // Deeply nested braces (> 48) -> rejected before KaTeX
    const deepNested = "{".repeat(60) + "x" + "}".repeat(60);
    const deepRes = renderLatexToSafeMathML(
      deepNested,
      false,
      sanitizePresentationMathML,
      budget,
    );
    expect(deepRes.ok).toBe(false);

    // Oversized input (> 8192 chars) -> rejected before KaTeX
    const oversized = renderLatexToSafeMathML(
      "x + ".repeat(3000) + "1",
      true,
      sanitizePresentationMathML,
      budget,
    );
    expect(oversized.ok).toBe(false);

    // MATH-REG-17: Independent macro contexts — \gdef in eq1 MUST NOT leak into eq2
    const eq1 = renderLatexToSafeMathML(
      "\\gdef\\leakedmacro{42}\\leakedmacro",
      false,
      sanitizePresentationMathML,
      budget,
    );
    expect(eq1.ok).toBe(true);
    const eq2 = renderLatexToSafeMathML(
      "\\leakedmacro",
      false,
      sanitizePresentationMathML,
      budget,
    );
    expect(eq2.ok).toBe(false);
  });

  test("M6-03 renders a combined matrix and vector separated by a TeX quad", () => {
    const matrix = String.raw`\begin{bmatrix}1&2&3\\4&5&6\\7&8&9\end{bmatrix}`;
    const vector = String.raw`\begin{pmatrix}1\\2\\3\end{pmatrix}`;
    const result = renderLatexToSafeMathML(
      matrix + String.raw`\quad` + vector,
      true,
      sanitizePresentationMathML,
      createKatexRenderBudget(),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.mathml).toContain('<mspace width="1em" />');
    expect(result.mathml.match(/<mtable\b/gu)).toHaveLength(2);
    expect(
      sanitizePresentationMathML(
        '<math><mspace width="1em" onclick="x()" /></math>',
      ),
    ).toBeNull();
  });

  test("M6-03 failed parses and rejected markup consume render attempts", () => {
    const budget = createKatexRenderBudget();
    const render = (tex: string, sanitize = sanitizePresentationMathML) =>
      renderLatexToSafeMathML(tex, false, sanitize, budget);
    for (let i = 0; i < KATEX_RENDER_LIMITS.maxEquationsPerDocument - 1; i++) {
      expect(render(String.raw`\nonexistentcommand`).ok).toBe(false);
    }
    expect(render("x", () => null).ok).toBe(false);
    expect(render("y")).toMatchObject({
      ok: false,
      reason: expect.stringContaining("equation rendering budget"),
    });
    expect(budget.aggregateOutputChars).toBe(0);
  }, 20_000);

  test("M6-03 aggregate ceiling rejects an overrun and permits an exact fit", () => {
    const budget = createKatexRenderBudget();
    const render = () =>
      renderLatexToSafeMathML("x", false, sanitizePresentationMathML, budget);
    const result = render();
    if (!result.ok) throw new Error(result.reason);
    const max = KATEX_RENDER_LIMITS.maxAggregateOutputChars;
    budget.aggregateOutputChars = max - result.mathml.length + 1;
    expect(render()).toMatchObject({
      ok: false,
      reason: expect.stringContaining("aggregate"),
    });
    expect(budget.aggregateOutputChars).toBe(max - result.mathml.length + 1);
    budget.aggregateOutputChars--;
    expect(render()).toEqual(result);
    expect(budget.aggregateOutputChars).toBe(max);
    expect(render()).toMatchObject({
      ok: false,
      reason: expect.stringContaining("aggregate"),
    });
  });

  test("M6-03 flags a symbol KaTeX can only interpret as text", async () => {
    const originalLatex = "x+🧪";
    const snapshot = makeMathSnapshot([
      {
        id: "eq-symbol",
        provenance: { sourceOrder: 0 },
        type: "equation",
        math: { sourceKind: "latex", originalLatex, displayMode: true },
      },
    ]);
    const out = await reconstructDocumentToPrintHtml(
      createDocumentReader(snapshot),
    );
    expect(out.html).toContain('data-math-kind="katex-mathml"');
    expect(out.html).toContain(originalLatex);
    expect(out.diagnostics).toEqual([
      expect.objectContaining({
        code: "pdf-katex-nonstrict",
        blockId: "eq-symbol",
      }),
    ]);
  });

  test("M6-03 preserves each subsequent equation after budget exhaustion", async () => {
    const snapshots = Array.from(
      { length: KATEX_RENDER_LIMITS.maxEquationsPerDocument + 2 },
      (_, i): Block => ({
        id: `eq-budget-${i}`,
        provenance: { sourceOrder: i },
        type: "equation",
        math: {
          sourceKind: "latex",
          originalLatex:
            i < KATEX_RENDER_LIMITS.maxEquationsPerDocument
              ? String.raw`\unknowncommand`
              : `  x_{${i}} < y  `,
          displayMode: true,
        },
      }),
    );
    const snapshot = makeMathSnapshot([]);
    const streamingReader = {
      header: snapshot.header,
      assets: snapshot.assets,
      styles: [],
      diagnostics: snapshot.diagnostics,
      async *blocks() {
        for (const block of snapshots) yield block;
      },
      async getAsset() {
        return undefined;
      },
    };
    const result = await reconstructDocumentToPrintHtml(streamingReader);
    const limit = KATEX_RENDER_LIMITS.maxEquationsPerDocument;
    expect(result.diagnostics.slice(-2)).toEqual([
      expect.objectContaining({
        blockId: `eq-budget-${limit}`,
        message: expect.stringContaining("equation rendering budget"),
      }),
      expect.objectContaining({
        blockId: `eq-budget-${limit + 1}`,
        message: expect.stringContaining("equation rendering budget"),
      }),
    ]);
    expect(result.html).toContain(`>  x_{${limit}} &lt; y  </div>`);
    expect(result.html).toContain(`>  x_{${limit + 1}} &lt; y  </div>`);
  }, 20_000);
});
