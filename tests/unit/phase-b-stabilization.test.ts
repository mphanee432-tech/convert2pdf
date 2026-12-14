import { describe, expect, it } from "vitest";
import {
  createDocumentReader,
  evaluateStrictModePolicy,
  StrictModeBlockedError,
  UDM_SCHEMA_VERSION,
  type CoverageStatus,
  type Diagnostic,
  type DocumentSnapshot,
} from "../../src/document";
import { serializeDocumentToMarkdown } from "../../src/exporters/markdown";
import {
  createKatexRenderBudget,
  reconstructDocumentToPrintHtml,
  renderLatexToSafeMathML,
  sanitizePresentationMathML,
} from "../../src/exporters/pdf";

function makeSnapshot(opts: {
  coverage: CoverageStatus;
  scope?: "entire" | "selection" | "messages";
  diagnostics?: Diagnostic[];
}): DocumentSnapshot {
  return {
    header: {
      schemaVersion: UDM_SCHEMA_VERSION,
      id: "00000000-0000-4000-8000-00000000b501",
      source: {
        adapterId: "chatgpt",
        safeUrl: "https://chatgpt.com/c/phase-b-strict",
        scope: opts.scope ?? "entire",
      },
      metadata: {
        title: "Phase B Strict Mode Verification",
        capturedAt: "2026-12-13T00:00:00.000Z",
        lang: "en",
        dir: "ltr",
      },
      coverage: opts.coverage,
      stopReason:
        opts.coverage === "known-complete" ? "known-complete" : "unproven-edge",
    },
    assets: [],
    diagnostics: opts.diagnostics ?? [],
    styles: [],
    blocks: [
      {
        id: "b-strict-1",
        type: "conversation-message",
        role: "assistant",
        provenance: { sourceOrder: 0, sourceId: "strict-a1" },
        children: [
          {
            id: "b-strict-p1",
            type: "paragraph",
            provenance: { sourceOrder: 1 },
            children: [{ type: "text", value: "Verified content." }],
          },
        ],
      },
    ],
  };
}

describe("Phase B — DEF-01 matrix/vector rendering & strict-mode handler guards", () => {
  it("renders combined 3x3 matrices, column vectors, augmented arrays, determinants, and cases cleanly through KaTeX + MathML sanitizer", () => {
    const budget = createKatexRenderBudget();
    const expressions = [
      "\\begin{bmatrix} 1 & 2 & 3 \\\\ 4 & 5 & 6 \\\\ 7 & 8 & 9 \\end{bmatrix} \\begin{bmatrix} x \\\\ y \\\\ z \\end{bmatrix}",
      "\\begin{pmatrix} a_{11} & a_{12} & a_{13} \\\\ a_{21} & a_{22} & a_{23} \\\\ a_{31} & a_{32} & a_{33} \\end{pmatrix} \\quad \\begin{pmatrix} x_1 \\\\ x_2 \\\\ x_3 \\end{pmatrix}",
      "\\left[\\begin{array}{ccc|c} 1 & 2 & 3 & 4 \\\\ 5 & 6 & 7 & 8 \\\\ 9 & 0 & 1 & 2 \\end{array}\\right]",
      "\\vec{v} = \\begin{pmatrix} x \\\\ y \\\\ z \\end{pmatrix}, \\quad \\det(A) = \\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix}",
      "f(x) = \\begin{cases} x^2 & x \\ge 0 \\\\ -x & x < 0 \\end{cases}",
    ];

    for (const tex of expressions) {
      const rendered = renderLatexToSafeMathML(
        tex,
        true,
        sanitizePresentationMathML,
        budget,
      );
      expect(rendered.ok, tex).toBe(true);
      if (rendered.ok) {
        expect(rendered.mathml).toContain("<math");
        expect(rendered.mathml).toContain("<mtable");
        expect(rendered.mathml).not.toContain("<annotation");
        expect(rendered.mathml).not.toContain("javascript:");
      }
    }
  });

  it("enforces strict-mode policy consistently across PDF and Markdown export handlers", async () => {
    // 1. Known-complete + 0 omissions -> allowed under strict mode
    const clean = makeSnapshot({ coverage: "known-complete" });
    const pdfClean = await reconstructDocumentToPrintHtml(
      createDocumentReader(clean),
      { strictMode: true },
    );
    expect(pdfClean.hasWarnings).toBe(false);
    const mdClean = await serializeDocumentToMarkdown(
      createDocumentReader(clean),
      { strictMode: true },
    );
    expect(mdClean.markdown).toContain("Verified content.");

    // 2. Unknown coverage + entire scope -> blocked under strict mode in BOTH PDF and Markdown
    const unknownEntire = makeSnapshot({
      coverage: "unknown",
      scope: "entire",
    });
    expect(
      evaluateStrictModePolicy({
        strictMode: true,
        sessionValid: true,
        coverage: "unknown",
        scope: "entire",
        stopReason: "unproven-edge",
        diagnostics: [],
      }).allowed,
    ).toBe(false);
    await expect(
      reconstructDocumentToPrintHtml(createDocumentReader(unknownEntire), {
        strictMode: true,
      }),
    ).rejects.toBeInstanceOf(StrictModeBlockedError);
    await expect(
      serializeDocumentToMarkdown(createDocumentReader(unknownEntire), {
        strictMode: true,
      }),
    ).rejects.toBeInstanceOf(StrictModeBlockedError);

    // 3. Unknown coverage + selection scope + 0 omissions -> allowed under strict mode
    const unknownSelection = makeSnapshot({
      coverage: "unknown",
      scope: "selection",
    });
    const pdfSel = await reconstructDocumentToPrintHtml(
      createDocumentReader(unknownSelection),
      { strictMode: true },
    );
    expect(pdfSel.bodyHtml).toContain("Verified content.");

    // 4. Known-complete + omission diagnostic -> blocked under strict mode
    const withOmission = makeSnapshot({
      coverage: "known-complete",
      diagnostics: [
        {
          code: "unsupported-content",
          message: "Omitted unsupported block.",
          severity: "warning",
        },
      ],
    });
    await expect(
      reconstructDocumentToPrintHtml(createDocumentReader(withOmission), {
        strictMode: true,
      }),
    ).rejects.toBeInstanceOf(StrictModeBlockedError);
    await expect(
      serializeDocumentToMarkdown(createDocumentReader(withOmission), {
        strictMode: true,
      }),
    ).rejects.toBeInstanceOf(StrictModeBlockedError);

    // 5. Known-complete + meaning-preserving fallback only -> allowed under strict mode (ADR 075)
    const withFallbackOnly = makeSnapshot({
      coverage: "known-complete",
      diagnostics: [
        {
          code: "inline-wrapper-reduced",
          message: "Inline wrapper flattened without text loss.",
          severity: "warning",
        },
      ],
    });
    const pdfFallback = await reconstructDocumentToPrintHtml(
      createDocumentReader(withFallbackOnly),
      { strictMode: true },
    );
    expect(pdfFallback.bodyHtml).toContain("Verified content.");
  });
});
