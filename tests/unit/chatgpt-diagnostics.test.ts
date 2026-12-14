import { describe, expect, test } from "vitest";
import {
  classifyDiagnosticImpact,
  classifyDynamicCoverage,
  summarizeDiagnosticsForTrace,
} from "../../src/adapters/chatgpt/diagnostics";
import type { Diagnostic } from "../../src/document";

function diag(code: string, message = "msg"): Diagnostic {
  return { code, message, severity: "warning" };
}

describe("M2-08D-COV-FIX diagnostic impact and dynamic coverage classification", () => {
  test("COV-05 & COV-08: distinguishes approved non-omission codes, known omission codes, and conservative unclassified codes", () => {
    for (const code of [
      "inline-wrapper-reduced",
      "math-display-context",
      "unsupported-metadata",
      "ambiguous-timestamp",
      "restoration",
      "asset-svg-animation-stripped",
    ]) {
      expect(classifyDiagnosticImpact(code)).toBe("non-omission");
    }

    for (const code of [
      "window-gap",
      "unsupported-content",
      "asset-unsafe-svg",
      "asset-svg-active-or-external",
      "asset-svg-unsupported-feature",
      "asset-svg-over-budget",
      "asset-cross-origin-inaccessible",
      "unsafe-link",
      "math-malformed",
      "missing-content",
      "code-virtualized-incomplete",
      "readiness-stalled",
    ]) {
      expect(classifyDiagnosticImpact(code)).toBe("omission");
    }

    // COV-08: Unknown/unclassified code must never silently become harmless.
    expect(classifyDiagnosticImpact("synthetic-unrecognized-code-99")).toBe(
      "unclassified",
    );
  });

  test("COV-03, COV-05, COV-08, COV-09, COV-11: enforces edge evidence, omission precedence, and conservative unclassified handling", () => {
    // Clean completed traversal -> unknown (never known-complete without authoritative proof)
    expect(
      classifyDynamicCoverage({
        stopReason: "unproven-edge",
        topEdgeReached: true,
        bottomEdgeReached: true,
        diagnostics: [],
      }),
    ).toBe("unknown");

    // Approved non-omission warnings including restoration -> still unknown
    expect(
      classifyDynamicCoverage({
        stopReason: "unproven-edge",
        topEdgeReached: true,
        bottomEdgeReached: true,
        diagnostics: [
          diag("inline-wrapper-reduced"),
          diag("unsupported-metadata"),
          diag("restoration"),
        ],
      }),
    ).toBe("unknown");

    // Missing top or bottom edge evidence -> incomplete even with 0 diagnostics
    expect(
      classifyDynamicCoverage({
        stopReason: "unproven-edge",
        topEdgeReached: false,
        bottomEdgeReached: true,
        diagnostics: [],
      }),
    ).toBe("incomplete");
    expect(
      classifyDynamicCoverage({
        stopReason: "unproven-edge",
        topEdgeReached: true,
        bottomEdgeReached: false,
        diagnostics: [],
      }),
    ).toBe("incomplete");

    // Early traversal stop -> incomplete
    expect(
      classifyDynamicCoverage({
        stopReason: "window-gap",
        topEdgeReached: true,
        bottomEdgeReached: true,
        diagnostics: [],
      }),
    ).toBe("incomplete");

    // COV-08: Unclassified diagnostic conservatively forces incomplete
    expect(
      classifyDynamicCoverage({
        stopReason: "unproven-edge",
        topEdgeReached: true,
        bottomEdgeReached: true,
        diagnostics: [diag("synthetic-unrecognized-code-99")],
      }),
    ).toBe("incomplete");

    // COV-09: Mixed non-omission + genuine omission -> incomplete takes precedence
    expect(
      classifyDynamicCoverage({
        stopReason: "unproven-edge",
        topEdgeReached: true,
        bottomEdgeReached: true,
        diagnostics: [diag("inline-wrapper-reduced"), diag("asset-unsafe-svg")],
      }),
    ).toBe("incomplete");

    // Authoritative proof only when explicitly provided and no omissions
    expect(
      classifyDynamicCoverage({
        stopReason: "unproven-edge",
        topEdgeReached: true,
        bottomEdgeReached: true,
        diagnostics: [],
        authoritativeComplete: true,
      }),
    ).toBe("known-complete");
  });

  test("COV-12: summarizeDiagnosticsForTrace allowlists known codes and buckets unrecognized codes anonymously", () => {
    const summary = summarizeDiagnosticsForTrace([
      diag("inline-wrapper-reduced"),
      diag("asset-unsafe-svg"),
      diag("asset-unsafe-svg"),
      diag("secret-unrecognized-canary-code"),
    ]);
    expect(summary).toEqual({
      diagnosticCount: 4,
      diagnosticCodeCounts: {
        "inline-wrapper-reduced": 1,
        "asset-unsafe-svg": 2,
        unclassified: 1,
      },
      omissionCount: 2,
      nonOmissionCount: 1,
      unclassifiedCount: 1,
    });
    expect(JSON.stringify(summary)).not.toContain(
      "secret-unrecognized-canary-code",
    );
  });
});
