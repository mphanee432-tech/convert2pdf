import { describe, expect, it } from "vitest";
import {
  createDocumentReader,
  StrictModeBlockedError,
  UDM_SCHEMA_VERSION,
  type Block,
  type DocumentSnapshot,
} from "../../src/document";
import {
  KATEX_RENDER_LIMITS,
  MATHML_SANITIZER_LIMITS,
  reconstructDocumentToPrintHtml,
  sanitizePresentationMathML,
} from "../../src/exporters/pdf";

function makeMathSnapshot(blocks: Block[]): DocumentSnapshot {
  return {
    header: {
      schemaVersion: UDM_SCHEMA_VERSION,
      id: "44444444-4444-4444-8444-444444444444",
      metadata: {
        title: "ADR 086 Mathematics Scalability",
        capturedAt: "2026-12-17T00:00:00.000Z",
      },
      source: {
        adapterId: "chatgpt",
        safeUrl: "https://chatgpt.com/c/adr-086-math",
        scope: "entire",
      },
      coverage: "known-complete",
      stopReason: "complete",
    },
    blocks,
    assets: [],
    diagnostics: [],
  };
}

const COMPLEX_EQUATIONS = [
  {
    display: false,
    tex: String.raw`P_n(x) = a_n x^n + a_{n-1} x^{n-1} + \cdots + a_0`,
  },
  {
    display: false,
    tex: String.raw`x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}`,
  },
  {
    display: true,
    tex: String.raw`\int_0^{\infty} e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}`,
  },
  {
    display: true,
    tex: String.raw`A = \begin{bmatrix} a_{11} & a_{12} & a_{13} \\ a_{21} & a_{22} & a_{23} \\ a_{31} & a_{32} & a_{33} \end{bmatrix},\quad \mathbf{v} = \begin{pmatrix} x_1 \\ x_2 \\ x_3 \end{pmatrix}`,
  },
  {
    display: true,
    tex: String.raw`\begin{aligned} f'(x) &= \frac{d}{dx}\left(\frac{\sqrt{x^2+1}}{x-1}\right) \\ &= \frac{x(x-1) - (x^2+1)}{(x-1)^2\sqrt{x^2+1}} \end{aligned}`,
  },
  {
    display: true,
    tex: String.raw`g(x) = \begin{cases} x^2 + 1 & x \ge 0 \\ -\sqrt{|x|} & x < 0 \end{cases}`,
  },
];

function buildLargeMatrixMathML(dim: number): string {
  const rows: string[] = [];
  for (let r = 0; r < dim; r++) {
    const cells: string[] = [];
    for (let c = 0; c < dim; c++) {
      cells.push(
        `<mtd><msub><mi>a</mi><mrow><mn>${r + 1}</mn><mo>,</mo><mn>${c + 1}</mn></mrow></msub></mtd>`,
      );
    }
    rows.push(`<mtr>${cells.join("")}</mtr>`);
  }
  return `<math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><mrow><mo>[</mo><mtable>${rows.join("")}</mtable><mo>]</mo></mrow></math>`;
}

describe("ADR 086 mathematics scalability and security", () => {
  it("aligns KaTeX and MathML sanitizer ceilings with 1,000-page math workloads and UDM schema", () => {
    expect(KATEX_RENDER_LIMITS.maxEquationsPerDocument).toBe(20_000);
    expect(KATEX_RENDER_LIMITS.maxAggregateOutputChars).toBe(40_000_000);
    expect(KATEX_RENDER_LIMITS.maxLatexInputChars).toBe(8_192);
    expect(KATEX_RENDER_LIMITS.maxBraceDepth).toBe(48);
    expect(KATEX_RENDER_LIMITS.maxExpand).toBe(1_000);
    expect(KATEX_RENDER_LIMITS.maxSize).toBe(10);

    expect(MATHML_SANITIZER_LIMITS.maxChars).toBe(100_000);
    expect(MATHML_SANITIZER_LIMITS.maxTags).toBe(10_000);
    expect(MATHML_SANITIZER_LIMITS.maxDepth).toBe(32);
  });

  it("renders >500 (1,200) mixed LaTeX-only equations cleanly in strict mode with zero fallbacks", async () => {
    const blocks: Block[] = [];
    let order = 0;
    for (let i = 0; i < 1_200; i++) {
      const sample = COMPLEX_EQUATIONS[i % COMPLEX_EQUATIONS.length]!;
      if (sample.display) {
        blocks.push({
          id: `eq-${i}`,
          type: "equation",
          provenance: { sourceOrder: order++ },
          math: {
            sourceKind: "latex",
            displayMode: true,
            originalLatex: sample.tex,
          },
        });
      } else {
        blocks.push({
          id: `p-${i}`,
          type: "paragraph",
          provenance: { sourceOrder: order++ },
          children: [
            { type: "text", value: `Eq ${i}: ` },
            {
              type: "inline-math",
              math: {
                sourceKind: "latex",
                displayMode: false,
                originalLatex: sample.tex,
              },
            },
          ],
        });
      }
    }

    const res = await reconstructDocumentToPrintHtml(
      createDocumentReader(makeMathSnapshot(blocks)),
      { strictMode: true },
    );
    expect(res.diagnostics).toEqual([]);
    const renderedCount = (
      res.html.match(/data-math-kind="katex-mathml"/gu) ?? []
    ).length;
    expect(renderedCount).toBe(1_200);
    expect(res.html).not.toContain("pdf-latex-fallback");
  }, 20_000);

  it("accepts large valid MathML exceeding 32,768 characters (up to 100,000 chars / 10,000 tags) in strict mode", async () => {
    // 21x21 matrix -> ~34.8k chars, 25x25 -> ~49.4k chars
    const mathml21 = buildLargeMatrixMathML(21);
    const mathml25 = buildLargeMatrixMathML(25);
    expect(mathml21.length).toBeGreaterThan(32_768);
    expect(mathml21.length).toBeLessThanOrEqual(
      MATHML_SANITIZER_LIMITS.maxChars,
    );
    expect(mathml25.length).toBeGreaterThan(45_000);
    expect(mathml25.length).toBeLessThanOrEqual(
      MATHML_SANITIZER_LIMITS.maxChars,
    );

    const safe21 = sanitizePresentationMathML(mathml21);
    const safe25 = sanitizePresentationMathML(mathml25);
    expect(safe21).not.toBeNull();
    expect(safe25).not.toBeNull();

    const snapshot = makeMathSnapshot([
      {
        id: "large-mathml-21",
        type: "equation",
        provenance: { sourceOrder: 0 },
        math: {
          sourceKind: "mathml",
          displayMode: true,
          originalMathml: mathml21,
        },
      },
      {
        id: "large-mathml-25",
        type: "equation",
        provenance: { sourceOrder: 1 },
        math: {
          sourceKind: "mathml",
          displayMode: true,
          originalMathml: mathml25,
        },
      },
    ]);

    const res = await reconstructDocumentToPrintHtml(
      createDocumentReader(snapshot),
      { strictMode: true },
    );
    expect(res.diagnostics).toEqual([]);
    expect(res.html).toContain('data-math-kind="mathml"');
    expect(res.html).toContain("<mtable>");
  });

  it("rejects MathML exceeding 100,000 chars, 10,000 tags, depth 32, or malicious payloads, and enforces strict vs non-strict mode", async () => {
    // > 100,000 chars
    const overChars = `<math xmlns="http://www.w3.org/1998/Math/MathML"><mtext>${"x".repeat(100_005)}</mtext></math>`;
    expect(sanitizePresentationMathML(overChars)).toBeNull();

    // > 10,000 tags (5,002 <mn>1</mn> = 10,004 tags + <math>/<mrow> = 10,008 tags, < 100,000 chars)
    const overTags = `<math xmlns="http://www.w3.org/1998/Math/MathML"><mrow>${"<mn>1</mn>".repeat(5_002)}</mrow></math>`;
    expect(overTags.length).toBeLessThan(MATHML_SANITIZER_LIMITS.maxChars);
    expect(sanitizePresentationMathML(overTags)).toBeNull();

    // > depth 32
    const overDepth = `<math xmlns="http://www.w3.org/1998/Math/MathML">${"<mrow>".repeat(33)}<mi>x</mi>${"</mrow>".repeat(33)}</math>`;
    expect(sanitizePresentationMathML(overDepth)).toBeNull();

    // Malicious payloads remain strictly rejected
    expect(
      sanitizePresentationMathML(
        `<math><mrow><script>alert(1)</script><mi>x</mi></mrow></math>`,
      ),
    ).toBeNull();
    expect(
      sanitizePresentationMathML(`<math onclick="alert(1)"><mi>x</mi></math>`),
    ).toBeNull();
    expect(
      sanitizePresentationMathML(
        `<math><semantics><mi>x</mi><annotation-xml encoding="text/html"><img src=x onerror=alert(1)></annotation-xml></semantics></math>`,
      ),
    ).toBeNull();

    // Unsafe MathML without valid LaTeX fallback blocks strict mode and emits explicit diagnostic in non-strict mode.
    const unsafeSnapshot = makeMathSnapshot([
      {
        id: "unsafe-mathml",
        type: "equation",
        provenance: { sourceOrder: 0 },
        math: {
          sourceKind: "mathml",
          displayMode: true,
          originalMathml: overTags,
        },
      },
    ]);

    await expect(
      reconstructDocumentToPrintHtml(createDocumentReader(unsafeSnapshot), {
        strictMode: true,
      }),
    ).rejects.toBeInstanceOf(StrictModeBlockedError);

    const nonStrict = await reconstructDocumentToPrintHtml(
      createDocumentReader(unsafeSnapshot),
      { strictMode: false },
    );
    expect(
      nonStrict.diagnostics.some((d) => d.code === "pdf-unsafe-mathml"),
    ).toBe(true);
  });
});
