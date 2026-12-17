import type {
  AssetKind,
  AssetReference,
  Block,
  CaptureScope,
  CoverageStatus,
  Diagnostic,
  DocumentReader,
  Inline,
} from "./types";

/**
 * Approved non-omission capture diagnostic codes where required source content
 * and meaning are demonstrably preserved (ADR 049).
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
 * Known detected capture omissions, fidelity loss, corruption, truncation,
 * or early stops (ADR 049).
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
  "capture-failed-ack-visual",
  "capture-failed-missing-asset-blob",
  "capture-failed-unexpected-exception",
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

/**
 * Exporter-emitted diagnostic codes indicating content omission, corruption,
 * or missing required assets/source.
 */
export const EXPORTER_OMISSION_DIAGNOSTIC_CODES: ReadonlySet<string> = new Set([
  "pdf-asset-unavailable",
  "pdf-unsafe-mathml",
  "pdf-math-unavailable",
  "pdf-unsafe-link",
  "pdf-unsupported-block",
  "pdf-image-decode-failed",
  "markdown-asset-missing",
  "markdown-asset-integrity-mismatch",
  "markdown-asset-online-unavailable",
  "markdown-asset-not-packaged",
  "markdown-math-unavailable",
  "markdown-unsafe-link",
  "markdown-unsupported-block",
]);

/**
 * Verified meaning-preserving fallbacks where original source meaning is
 * retained in an explicit safe representation (ADR 075).
 */
export const MEANING_PRESERVING_FALLBACK_CODES: ReadonlySet<string> = new Set([
  "inline-wrapper-reduced",
  "asset-svg-animation-stripped",
  "pdf-latex-fallback",
  "pdf-math-visual-fallback",
  "pdf-widget-fallback",
  "pdf-svg-theme-fallback",
  "pdf-katex-nonstrict",
  "markdown-multiline-inline-code",
  "markdown-math-delimiter-collision",
  "markdown-mathml-fallback",
  "markdown-complex-table-fallback",
  "markdown-widget-fallback",
  "markdown-language-omitted",
  "markdown-direction-omitted",
]);

/**
 * Harmless presentation differences and informational notices that do not
 * omit or alter source meaning (ADR 075).
 */
export const INFORMATIONAL_DIAGNOSTIC_CODES: ReadonlySet<string> = new Set([
  "math-display-context",
  "unsupported-metadata",
  "ambiguous-timestamp",
  "restoration",
  "markdown-asset-path-sanitized",
  "markdown-metadata-sanitized",
  "markdown-online-image-links",
]);

export type StructuredWarningCategory =
  "omission" | "fallback" | "informational";

export type StructuredWarning = {
  code: string;
  severity: Diagnostic["severity"];
  message: string;
  blockId?: string;
  category: StructuredWarningCategory;
  unclassified?: boolean;
};

export type WarningSummary = {
  coverage: CoverageStatus;
  stopReason: string;
  coverageNotice: string | null;
  omissions: StructuredWarning[];
  fallbacks: StructuredWarning[];
  informational: StructuredWarning[];
  totalCount: number;
};

export type DocumentStatistics = {
  totalBlocks: number;
  totalMessages: number;
  messagesByRole: {
    user: number;
    assistant: number;
    other: number;
  };
  codeBlocks: number;
  mathExpressions: number;
  tables: number;
  uniqueVisualAssets: number;
  visualAssetReferences: number;
  warningsCount: number;
  omissionsCount: number;
  fallbacksCount: number;
  informationalCount: number;
  coverage: CoverageStatus;
  scope: CaptureScope;
  sourceTotalKnown: boolean;
};

export type StrictModePolicyInput = {
  strictMode: boolean;
  sessionValid: boolean;
  sessionError?: string;
  coverage: CoverageStatus;
  scope: CaptureScope;
  stopReason: string;
  diagnostics: readonly Diagnostic[];
};

export type StrictModeDecision = {
  allowed: boolean;
  strictMode: boolean;
  hasWarnings: boolean;
  blockingReasons: string[];
  warningSummary: WarningSummary;
};

export class StrictModeBlockedError extends Error {
  readonly code = "strict-mode-blocked" as const;
  readonly decision: StrictModeDecision;

  constructor(decision: StrictModeDecision) {
    const detail = decision.blockingReasons.join(" ");
    super(`Export blocked by strict mode: ${detail}`);
    this.name = "StrictModeBlockedError";
    this.decision = decision;
  }
}

const VISUAL_ASSET_KINDS: ReadonlySet<AssetKind> = new Set([
  "raster",
  "svg",
  "canvas-snapshot",
  "math-fallback",
  "widget-snapshot",
]);

export function classifyDiagnosticCategory(code: string): {
  category: StructuredWarningCategory;
  unclassified: boolean;
} {
  if (MEANING_PRESERVING_FALLBACK_CODES.has(code)) {
    return { category: "fallback", unclassified: false };
  }
  if (INFORMATIONAL_DIAGNOSTIC_CODES.has(code)) {
    return { category: "informational", unclassified: false };
  }
  if (
    KNOWN_OMISSION_DIAGNOSTIC_CODES.has(code) ||
    EXPORTER_OMISSION_DIAGNOSTIC_CODES.has(code)
  ) {
    return { category: "omission", unclassified: false };
  }
  // Never classify ambiguous/unknown diagnostics as harmless without evidence.
  return { category: "omission", unclassified: true };
}

export function summarizeWarnings(
  diagnostics: readonly Diagnostic[],
  coverage: CoverageStatus,
  stopReason: string,
): WarningSummary {
  const omissions: StructuredWarning[] = [];
  const fallbacks: StructuredWarning[] = [];
  const informational: StructuredWarning[] = [];
  const seen = new Set<string>();

  for (const diag of diagnostics) {
    const key = `${diag.code}:${diag.blockId ?? ""}:${diag.message}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const { category, unclassified } = classifyDiagnosticCategory(diag.code);
    const entry: StructuredWarning = {
      code: diag.code,
      severity: diag.severity,
      message: diag.message,
      ...(diag.blockId ? { blockId: diag.blockId } : {}),
      category,
      ...(unclassified ? { unclassified: true } : {}),
    };

    if (category === "omission") omissions.push(entry);
    else if (category === "fallback") fallbacks.push(entry);
    else informational.push(entry);
  }

  let coverageNotice: string | null = null;
  if (coverage === "incomplete") {
    coverageNotice =
      stopReason && stopReason !== "unproven-edge"
        ? `Incomplete capture (stopped early: ${stopReason}). Source content may be missing.`
        : "Incomplete capture. Detected content omissions or early termination occurred.";
  } else if (coverage === "unknown") {
    coverageNotice =
      "Unknown capture coverage. Full conversation completeness could not be independently verified.";
  }

  return {
    coverage,
    stopReason,
    coverageNotice,
    omissions,
    fallbacks,
    informational,
    totalCount: omissions.length + fallbacks.length + informational.length,
  };
}

/**
 * Scope-specific completeness rule for strict mode (ADR 075):
 * - "entire", "main", and "messages" require complete conversation/document coverage.
 * - "selection" captures an explicit user-selected range, so full-conversation
 *   completeness is not required (though "incomplete" or any omission still blocks).
 */
export function requiresCompleteCoverage(scope: CaptureScope): boolean {
  return scope !== "selection";
}

export function evaluateStrictModePolicy(
  input: StrictModePolicyInput,
): StrictModeDecision {
  const warningSummary = summarizeWarnings(
    input.diagnostics,
    input.coverage,
    input.stopReason,
  );
  const blockingReasons: string[] = [];

  if (!input.sessionValid) {
    blockingReasons.push(
      input.sessionError ??
        "Capture session is cancelled, expired, or invalid.",
    );
    return {
      allowed: false,
      strictMode: input.strictMode,
      hasWarnings: warningSummary.totalCount > 0,
      blockingReasons,
      warningSummary,
    };
  }

  if (!input.strictMode) {
    return {
      allowed: true,
      strictMode: false,
      hasWarnings:
        warningSummary.totalCount > 0 || warningSummary.coverageNotice !== null,
      blockingReasons: [],
      warningSummary,
    };
  }

  if (input.coverage === "incomplete") {
    blockingReasons.push(
      warningSummary.coverageNotice ?? "Capture coverage is incomplete.",
    );
  } else if (
    input.coverage === "unknown" &&
    requiresCompleteCoverage(input.scope)
  ) {
    blockingReasons.push(
      `Complete coverage is required for "${input.scope}" scope, but capture coverage is unknown.`,
    );
  }

  if (warningSummary.omissions.length > 0) {
    const count = warningSummary.omissions.length;
    blockingReasons.push(
      `Detected ${count} required content omission, corruption, or unclassified fidelity violation${count === 1 ? "" : "s"}.`,
    );
  }

  return {
    allowed: blockingReasons.length === 0,
    strictMode: true,
    hasWarnings:
      warningSummary.fallbacks.length > 0 ||
      warningSummary.informational.length > 0 ||
      warningSummary.omissions.length > 0 ||
      warningSummary.coverageNotice !== null,
    blockingReasons,
    warningSummary,
  };
}

export function assertStrictModeAllowed(
  input: StrictModePolicyInput,
): StrictModeDecision {
  const decision = evaluateStrictModePolicy(input);
  if (!decision.allowed) {
    throw new StrictModeBlockedError(decision);
  }
  return decision;
}

export function createStatisticsAccumulator() {
  let totalBlocks = 0;
  let totalMessages = 0;
  const messagesByRole = { user: 0, assistant: 0, other: 0 };
  let codeBlocks = 0;
  let mathExpressions = 0;
  let tables = 0;
  let visualAssetReferences = 0;

  const walkInlines = (inlines: readonly Inline[] | undefined) => {
    if (!inlines) return;
    for (const item of inlines) {
      if (item.type === "inline-math") {
        mathExpressions++;
        if (item.math.fallbackAssetId) {
          visualAssetReferences++;
        }
      } else if (item.type === "inline-image") {
        visualAssetReferences++;
      } else if (item.type === "link") {
        walkInlines(item.children);
      }
    }
  };

  const walkBlock = (block: Readonly<Block>) => {
    totalBlocks++;
    switch (block.type) {
      case "conversation-message":
        totalMessages++;
        messagesByRole[block.role]++;
        for (const child of block.children) walkBlock(child);
        break;
      case "code":
        codeBlocks++;
        break;
      case "equation":
        mathExpressions++;
        if (block.math.fallbackAssetId) {
          visualAssetReferences++;
        }
        break;
      case "table":
        tables++;
        walkInlines(block.caption);
        for (const row of block.rows) {
          for (const cell of row) {
            for (const child of cell.children) walkBlock(child);
          }
        }
        break;
      case "list":
        for (const item of block.items) {
          for (const child of item) walkBlock(child);
        }
        break;
      case "blockquote":
        for (const child of block.children) walkBlock(child);
        break;
      case "figure":
        walkInlines(block.caption);
        for (const child of block.children) walkBlock(child);
        break;
      case "widget":
        if (block.snapshotAssetId) {
          visualAssetReferences++;
        }
        for (const child of block.children) walkBlock(child);
        break;
      case "heading":
      case "paragraph":
        walkInlines(block.children);
        break;
      case "image":
        visualAssetReferences++;
        walkInlines(block.caption);
        break;
      case "unsupported":
        if (block.fallbackAssetId) {
          visualAssetReferences++;
        }
        break;
      case "horizontal-rule":
        break;
    }
  };

  return {
    addBlock(block: Readonly<Block>): void {
      walkBlock(block);
    },
    finalize(input: {
      assets: readonly Readonly<AssetReference>[];
      diagnostics: readonly Diagnostic[];
      coverage: CoverageStatus;
      scope: CaptureScope;
      stopReason: string;
    }): DocumentStatistics {
      const uniqueVisualAssetIds = new Set<string>();
      for (const ref of input.assets) {
        if (VISUAL_ASSET_KINDS.has(ref.kind)) {
          uniqueVisualAssetIds.add(ref.id);
        }
      }

      const warningSummary = summarizeWarnings(
        input.diagnostics,
        input.coverage,
        input.stopReason,
      );

      return {
        totalBlocks,
        totalMessages,
        messagesByRole: { ...messagesByRole },
        codeBlocks,
        mathExpressions,
        tables,
        uniqueVisualAssets: uniqueVisualAssetIds.size,
        visualAssetReferences,
        warningsCount: warningSummary.totalCount,
        omissionsCount: warningSummary.omissions.length,
        fallbacksCount: warningSummary.fallbacks.length,
        informationalCount: warningSummary.informational.length,
        coverage: input.coverage,
        scope: input.scope,
        sourceTotalKnown: input.coverage === "known-complete",
      };
    },
  };
}

export function computeStatisticsFromParts(input: {
  blocks: readonly Readonly<Block>[];
  assets: readonly Readonly<AssetReference>[];
  diagnostics: readonly Diagnostic[];
  coverage: CoverageStatus;
  scope: CaptureScope;
  stopReason: string;
}): DocumentStatistics {
  const acc = createStatisticsAccumulator();
  for (const block of input.blocks) {
    acc.addBlock(block);
  }
  return acc.finalize(input);
}

export async function computeDocumentStatistics(
  reader: DocumentReader,
  extraDiagnostics: readonly Diagnostic[] = [],
): Promise<DocumentStatistics> {
  const acc = createStatisticsAccumulator();
  for await (const block of reader.blocks()) {
    acc.addBlock(block);
  }
  return acc.finalize({
    assets: reader.assets,
    diagnostics: [...reader.diagnostics, ...extraDiagnostics],
    coverage: reader.header.coverage,
    scope: reader.header.source.scope,
    stopReason: reader.header.stopReason,
  });
}
