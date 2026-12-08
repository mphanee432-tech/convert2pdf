import type { CoverageStatus, Diagnostic } from "../../document";

export type DiagnosticImpact = "omission" | "non-omission" | "unclassified";

/**
 * Category 3: Approved non-omission warnings where required source content and
 * meaning are demonstrably preserved (ADR 049).
 */
export const NON_OMISSION_DIAGNOSTIC_CODES: ReadonlySet<string> = new Set([
  "inline-wrapper-reduced",
  "math-display-context",
  "unsupported-metadata",
  "ambiguous-timestamp",
  "restoration",
  "asset-svg-animation-stripped",
]);

/**
 * Category 1: Known detected required omissions, fidelity loss, or early stops.
 * Any code outside NON_OMISSION_DIAGNOSTIC_CODES and KNOWN_OMISSION_DIAGNOSTIC_CODES
 * is classified as "unclassified" and conservatively forces incomplete coverage.
 */
export const KNOWN_OMISSION_DIAGNOSTIC_CODES: ReadonlySet<string> = new Set([
  // Early traversal / dynamic capture stops and limits
  "window-gap",
  "step-limit",
  "time-limit",
  "data-limit",
  "loading-timeout",
  "stream-timeout",
  "readiness-stalled",
  "missing-identity",
  "ordering-conflict",
  "ordering-detail",
  "source-lost",
  "invalid-source",
  "cancelled",
  "busy",
  "capture-failed",
  "document-validation",
  "dynamic-limit",
  "static-limit",
  // Static and semantic omissions
  "conversation-boundary",
  "conversation-turns",
  "streaming",
  "ambiguous-order",
  "ambiguous-message",
  "duplicate-identity",
  "unsupported-content",
  "missing-content",
  "code-virtualized-incomplete",
  "unsafe-link",
  "document-title-required",
  // Asset omissions
  "asset-detached",
  "asset-unsafe-svg",
  "asset-svg-active-or-external",
  "asset-svg-unsupported-feature",
  "asset-svg-over-budget",
  "asset-canvas-inaccessible",
  "asset-size-limit",
  "asset-source-missing",
  "asset-unsafe-source",
  "asset-invalid-binary",
  "asset-invalid-data",
  "asset-cross-origin-inaccessible",
  "asset-auth-unavailable",
  "asset-fetch-timeout",
  "asset-unsupported-mime",
  "asset-inaccessible",
  "asset-count-limit",
  "asset-total-limit",
  "asset-validation-failed",
  // Math omissions / source loss
  "math-limit",
  "math-ambiguous",
  "math-unsupported",
  "math-malformed",
  "math-unsafe-mathml",
  "math-original-unavailable",
  "math-source-unavailable",
]);

export function classifyDiagnosticImpact(code: string): DiagnosticImpact {
  if (NON_OMISSION_DIAGNOSTIC_CODES.has(code)) return "non-omission";
  if (KNOWN_OMISSION_DIAGNOSTIC_CODES.has(code)) return "omission";
  return "unclassified";
}

export function classifyDynamicCoverage(input: {
  stopReason: string;
  topEdgeReached: boolean;
  bottomEdgeReached: boolean;
  diagnostics: readonly Diagnostic[];
  authoritativeComplete?: boolean;
}): CoverageStatus {
  if (input.stopReason !== "unproven-edge") return "incomplete";
  if (!input.topEdgeReached || !input.bottomEdgeReached) return "incomplete";
  for (const diag of input.diagnostics) {
    if (classifyDiagnosticImpact(diag.code) !== "non-omission") {
      return "incomplete";
    }
  }
  return input.authoritativeComplete ? "known-complete" : "unknown";
}

export type TraceDiagnosticSummary = {
  diagnosticCount: number;
  diagnosticCodeCounts: Record<string, number>;
  omissionCount: number;
  nonOmissionCount: number;
  unclassifiedCount: number;
};

export function summarizeDiagnosticsForTrace(
  diagnostics: readonly Diagnostic[],
): TraceDiagnosticSummary {
  const counts: Record<string, number> = {};
  let omissionCount = 0;
  let nonOmissionCount = 0;
  let unclassifiedCount = 0;

  for (const diag of diagnostics) {
    const impact = classifyDiagnosticImpact(diag.code);
    if (impact === "non-omission") {
      nonOmissionCount++;
      counts[diag.code] = (counts[diag.code] ?? 0) + 1;
    } else if (impact === "omission") {
      omissionCount++;
      counts[diag.code] = (counts[diag.code] ?? 0) + 1;
    } else {
      unclassifiedCount++;
      counts.unclassified = (counts.unclassified ?? 0) + 1;
    }
  }

  return {
    diagnosticCount: diagnostics.length,
    diagnosticCodeCounts: counts,
    omissionCount,
    nonOmissionCount,
    unclassifiedCount,
  };
}
