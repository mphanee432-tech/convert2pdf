import {
  KNOWN_OMISSION_DIAGNOSTIC_CODES,
  NON_OMISSION_DIAGNOSTIC_CODES,
  type CoverageStatus,
  type Diagnostic,
} from "../../document";

export { KNOWN_OMISSION_DIAGNOSTIC_CODES, NON_OMISSION_DIAGNOSTIC_CODES };

export type DiagnosticImpact = "omission" | "non-omission" | "unclassified";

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
