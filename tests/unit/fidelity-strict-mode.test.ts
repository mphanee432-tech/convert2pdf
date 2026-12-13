import { describe, expect, it } from "vitest";
import {
  assertStrictModeAllowed,
  classifyDiagnosticCategory,
  computeDocumentStatistics,
  computeStatisticsFromParts,
  createDocumentReader,
  evaluateStrictModePolicy,
  StrictModeBlockedError,
  summarizeWarnings,
  UDM_SCHEMA_VERSION,
  type AssetReference,
  type Block,
  type CoverageStatus,
  type CaptureScope,
  type Diagnostic,
  type DocumentSnapshot,
} from "../../src/document";
import { serializeDocumentToMarkdown } from "../../src/exporters/markdown";
import { reconstructDocumentToPrintHtml } from "../../src/exporters/pdf";

function makeSnapshot(overrides?: {
  blocks?: Block[];
  assets?: AssetReference[];
  diagnostics?: Diagnostic[];
  coverage?: CoverageStatus;
  scope?: CaptureScope;
  stopReason?: string;
}): DocumentSnapshot {
  return {
    header: {
      schemaVersion: UDM_SCHEMA_VERSION,
      id: "11111111-1111-4111-8111-111111111111",
      metadata: {
        title: "M7-02 Fidelity Test",
        capturedAt: "2026-12-13T00:00:00.000Z",
      },
      source: {
        adapterId: "chatgpt",
        safeUrl: "https://chatgpt.com/c/test-m7-02",
        scope: overrides?.scope ?? "entire",
      },
      coverage: overrides?.coverage ?? "known-complete",
      stopReason: overrides?.stopReason ?? "unproven-edge",
    },
    blocks: overrides?.blocks ?? [],
    assets: overrides?.assets ?? [],
    diagnostics: overrides?.diagnostics ?? [],
  };
}

describe("M7-02 conversion statistics, structured warnings, and strict mode", () => {
  it("computes accurate nested statistics without double-counting math representations or repeated assets", async () => {
    const assets: AssetReference[] = [
      { id: "img-1", kind: "raster", mime: "image/png", bytes: 100 },
      { id: "svg-1", kind: "svg", mime: "image/svg+xml", bytes: 200 },
      {
        id: "data-1",
        kind: "widget-data",
        mime: "application/json",
        bytes: 50,
      },
    ];
    const blocks: Block[] = [
      {
        id: "m1",
        type: "conversation-message",
        role: "user",
        provenance: { sourceOrder: 0 },
        children: [
          {
            id: "p1",
            type: "paragraph",
            provenance: { sourceOrder: 1 },
            children: [
              { type: "text", value: "Inline math " },
              {
                type: "inline-math",
                math: {
                  sourceKind: "latex",
                  displayMode: false,
                  originalLatex: "x^2",
                  derivedMathml:
                    "<math><msup><mi>x</mi><mn>2</mn></msup></math>",
                },
              },
              { type: "inline-image", assetId: "img-1", alt: "First ref" },
            ],
          },
        ],
      },
      {
        id: "m2",
        type: "conversation-message",
        role: "assistant",
        provenance: { sourceOrder: 2 },
        children: [
          {
            id: "list-1",
            type: "list",
            ordered: false,
            start: 1,
            provenance: { sourceOrder: 3 },
            items: [
              [
                {
                  id: "code-1",
                  type: "code",
                  language: "ts",
                  value: "const a = 1;",
                  provenance: { sourceOrder: 4 },
                },
                {
                  id: "eq-1",
                  type: "equation",
                  provenance: { sourceOrder: 5 },
                  math: {
                    sourceKind: "latex",
                    displayMode: true,
                    originalLatex: "E = mc^2",
                    derivedMathml: "<math><mi>E</mi></math>",
                  },
                },
              ],
            ],
          },
          {
            id: "tbl-1",
            type: "table",
            provenance: { sourceOrder: 6 },
            rows: [
              [
                {
                  header: true,
                  children: [
                    {
                      id: "c1",
                      type: "code",
                      value: "nested()",
                      provenance: { sourceOrder: 7 },
                    },
                  ],
                },
              ],
            ],
          },
          {
            id: "img-block-repeat",
            type: "image",
            assetId: "img-1",
            alt: "Repeated ref",
            provenance: { sourceOrder: 8 },
          },
          {
            id: "svg-block",
            type: "image",
            assetId: "svg-1",
            alt: "Diagram",
            provenance: { sourceOrder: 9 },
          },
        ],
      },
    ];

    const snapshot = makeSnapshot({
      blocks,
      assets,
      diagnostics: [
        {
          code: "inline-wrapper-reduced",
          severity: "warning",
          blockId: "p1",
          message: "Inline wrapper reduced.",
        },
        {
          code: "math-display-context",
          severity: "info",
          message: "Display context inferred.",
        },
      ],
    });
    const reader = createDocumentReader(snapshot);
    const stats = await computeDocumentStatistics(reader);

    expect(stats.totalMessages).toBe(2);
    expect(stats.messagesByRole).toEqual({ user: 1, assistant: 1, other: 0 });
    expect(stats.codeBlocks).toBe(2);
    expect(stats.mathExpressions).toBe(2);
    expect(stats.tables).toBe(1);
    // Only raster + svg count as unique visual assets (widget-data excluded; repeated img-1 counted once)
    expect(stats.uniqueVisualAssets).toBe(2);
    expect(stats.visualAssetReferences).toBe(3);
    expect(stats.warningsCount).toBe(2);
    expect(stats.omissionsCount).toBe(0);
    expect(stats.fallbacksCount).toBe(1);
    expect(stats.informationalCount).toBe(1);
    expect(stats.sourceTotalKnown).toBe(true);
  });

  it("handles empty documents and distinguishes unknown source totals", () => {
    const stats = computeStatisticsFromParts({
      blocks: [],
      assets: [],
      diagnostics: [],
      coverage: "unknown",
      scope: "entire",
      stopReason: "unproven-edge",
    });
    expect(stats.totalBlocks).toBe(0);
    expect(stats.totalMessages).toBe(0);
    expect(stats.codeBlocks).toBe(0);
    expect(stats.mathExpressions).toBe(0);
    expect(stats.tables).toBe(0);
    expect(stats.uniqueVisualAssets).toBe(0);
    expect(stats.sourceTotalKnown).toBe(false);
  });

  it("classifies omissions, fallbacks, informational notices, and conservative unclassified codes", () => {
    expect(classifyDiagnosticCategory("code-virtualized-incomplete")).toEqual({
      category: "omission",
      unclassified: false,
    });
    expect(classifyDiagnosticCategory("pdf-image-decode-failed")).toEqual({
      category: "omission",
      unclassified: false,
    });
    expect(classifyDiagnosticCategory("pdf-latex-fallback")).toEqual({
      category: "fallback",
      unclassified: false,
    });
    expect(classifyDiagnosticCategory("math-display-context")).toEqual({
      category: "informational",
      unclassified: false,
    });
    expect(classifyDiagnosticCategory("unknown-future-code")).toEqual({
      category: "omission",
      unclassified: true,
    });

    const summary = summarizeWarnings(
      [
        {
          code: "unsupported-content",
          severity: "warning",
          blockId: "b1",
          message: "Omitted block.",
        },
        {
          code: "pdf-widget-fallback",
          severity: "warning",
          blockId: "b2",
          message: "Widget fallback.",
        },
        {
          code: "restoration",
          severity: "info",
          message: "Scroll restored.",
        },
      ],
      "incomplete",
      "window-gap",
    );
    expect(summary.omissions).toHaveLength(1);
    expect(summary.omissions[0]?.blockId).toBe("b1");
    expect(summary.fallbacks).toHaveLength(1);
    expect(summary.informational).toHaveLength(1);
    expect(summary.coverageNotice).toContain("window-gap");
  });

  it("enforces the approved strict-mode policy truth table", () => {
    // 1. Known complete, no violations -> Allow
    expect(
      evaluateStrictModePolicy({
        strictMode: true,
        sessionValid: true,
        coverage: "known-complete",
        scope: "entire",
        stopReason: "unproven-edge",
        diagnostics: [],
      }).allowed,
    ).toBe(true);

    // 2. Detected required omission -> Block
    expect(
      evaluateStrictModePolicy({
        strictMode: true,
        sessionValid: true,
        coverage: "known-complete",
        scope: "entire",
        stopReason: "unproven-edge",
        diagnostics: [
          {
            code: "unsupported-content",
            severity: "warning",
            message: "Unsupported element omitted.",
          },
        ],
      }).allowed,
    ).toBe(false);

    // 3. Detected corruption/truncation -> Block
    expect(
      evaluateStrictModePolicy({
        strictMode: true,
        sessionValid: true,
        coverage: "known-complete",
        scope: "entire",
        stopReason: "unproven-edge",
        diagnostics: [
          {
            code: "code-virtualized-incomplete",
            severity: "warning",
            message: "Code block truncated.",
          },
        ],
      }).allowed,
    ).toBe(false);

    // 4. Incomplete capture -> Block
    expect(
      evaluateStrictModePolicy({
        strictMode: true,
        sessionValid: true,
        coverage: "incomplete",
        scope: "entire",
        stopReason: "window-gap",
        diagnostics: [],
      }).allowed,
    ).toBe(false);

    // 5. Unknown coverage where completeness is required -> Block (entire/main/messages)
    for (const scope of ["entire", "main", "messages"] as const) {
      expect(
        evaluateStrictModePolicy({
          strictMode: true,
          sessionValid: true,
          coverage: "unknown",
          scope,
          stopReason: "unproven-edge",
          diagnostics: [],
        }).allowed,
      ).toBe(false);
    }
    // Explicit selection scope with unknown conversation coverage & zero omissions -> Allow
    expect(
      evaluateStrictModePolicy({
        strictMode: true,
        sessionValid: true,
        coverage: "unknown",
        scope: "selection",
        stopReason: "unproven-edge",
        diagnostics: [],
      }).allowed,
    ).toBe(true);

    // 6. Verified meaning-preserving fallback -> Allow with warning
    const fallbackDecision = evaluateStrictModePolicy({
      strictMode: true,
      sessionValid: true,
      coverage: "known-complete",
      scope: "entire",
      stopReason: "unproven-edge",
      diagnostics: [
        {
          code: "pdf-latex-fallback",
          severity: "warning",
          message: "Raw LaTeX preserved.",
        },
      ],
    });
    expect(fallbackDecision.allowed).toBe(true);
    expect(fallbackDecision.hasWarnings).toBe(true);

    // 7. Harmless presentation difference -> Allow
    expect(
      evaluateStrictModePolicy({
        strictMode: true,
        sessionValid: true,
        coverage: "known-complete",
        scope: "entire",
        stopReason: "unproven-edge",
        diagnostics: [
          {
            code: "math-display-context",
            severity: "info",
            message: "Display math inferred.",
          },
        ],
      }).allowed,
    ).toBe(true);

    // 8. Cancelled/expired/invalid session -> Block in BOTH modes
    for (const strictMode of [false, true]) {
      expect(() =>
        assertStrictModeAllowed({
          strictMode,
          sessionValid: false,
          sessionError: "Session expired.",
          coverage: "known-complete",
          scope: "entire",
          stopReason: "unproven-edge",
          diagnostics: [],
        }),
      ).toThrow(StrictModeBlockedError);
    }
  });

  it("enforces strict mode at both PDF and Markdown exporter execution boundaries", async () => {
    const incompleteReader = createDocumentReader(
      makeSnapshot({
        coverage: "incomplete",
        stopReason: "window-gap",
        blocks: [
          {
            id: "p1",
            type: "paragraph",
            provenance: { sourceOrder: 0 },
            children: [{ type: "text", value: "Partial text" }],
          },
        ],
      }),
    );

    // Normal mode succeeds for both exporters
    await expect(
      reconstructDocumentToPrintHtml(incompleteReader, { strictMode: false }),
    ).resolves.toMatchObject({ coverage: "incomplete" });
    await expect(
      serializeDocumentToMarkdown(incompleteReader, { strictMode: false }),
    ).resolves.toMatchObject({ coverage: "incomplete" });

    // Strict mode blocks both exporters with StrictModeBlockedError
    await expect(
      reconstructDocumentToPrintHtml(incompleteReader, { strictMode: true }),
    ).rejects.toThrow(StrictModeBlockedError);
    await expect(
      serializeDocumentToMarkdown(incompleteReader, { strictMode: true }),
    ).rejects.toThrow(StrictModeBlockedError);

    // Valid complete document with meaning-preserving fallback succeeds in strict mode
    const validWithFallback = createDocumentReader(
      makeSnapshot({
        coverage: "known-complete",
        diagnostics: [
          {
            code: "inline-wrapper-reduced",
            severity: "warning",
            message: "Inline wrapper reduced.",
          },
        ],
        blocks: [
          {
            id: "p2",
            type: "paragraph",
            provenance: { sourceOrder: 0 },
            children: [{ type: "text", value: "Complete text" }],
          },
        ],
      }),
    );
    await expect(
      reconstructDocumentToPrintHtml(validWithFallback, { strictMode: true }),
    ).resolves.toMatchObject({ coverage: "known-complete", hasWarnings: true });
    await expect(
      serializeDocumentToMarkdown(validWithFallback, { strictMode: true }),
    ).resolves.toMatchObject({ coverage: "known-complete", hasWarnings: true });
  });
});
