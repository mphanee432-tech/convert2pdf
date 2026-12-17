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
  // Diagnostic retention overflow when omission diagnostics exceed the IPC/storage cap (ADR 084)
  "diagnostics-omission-overflow",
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
  // Diagnostic retention overflow when only non-omission diagnostics exceed the cap (ADR 084)
  "diagnostics-overflow",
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

    const { category: baseCategory, unclassified } = classifyDiagnosticCategory(
      diag.code,
    );
    const category: StructuredWarningCategory =
      diag.severity === "error" ? "omission" : baseCategory;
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

export const MAX_RETAINED_DIAGNOSTICS = 500;
export const MAX_STATUS_DIAGNOSTICS = 32;
export const MAX_TRACKED_BLOCK_IDS_PER_DIAGNOSTIC = 64;
const MAX_DIAGNOSTIC_MESSAGE_LENGTH = 256;

const SEVERITY_RANK: Readonly<Record<Diagnostic["severity"], number>> = {
  info: 0,
  warning: 1,
  error: 2,
};

export type AggregatedDiagnosticEntry = {
  code: string;
  severity: Diagnostic["severity"];
  message: string;
  firstBlockId?: string;
  distinctBlockIds: Set<string>;
  blockCountLowerBound: boolean;
  count: number;
  category: StructuredWarningCategory;
};

export type BoundedDiagnosticCollectorStats = {
  maxItems: number;
  retainedCount: number;
  peakRetainedCount: number;
  totalInputCount: number;
  droppedCount: number;
  droppedOmissionCount: number;
  droppedInputCount: number;
  hasAnyOmission: boolean;
  hasOverflow: boolean;
};

export type BoundedDiagnosticsResult = {
  diagnostics: Diagnostic[];
  totalInputCount: number;
  aggregatedCount: number;
  hasOverflow: boolean;
  droppedCount: number;
  droppedOmissionCount: number;
  droppedInputCount: number;
  hasAnyOmission: boolean;
  peakRetainedCount: number;
};

export type BoundedDiagnosticCollector = {
  add: (diag: Diagnostic, options?: { deduplicateOnly?: boolean }) => void;
  mergeFrom: (other: BoundedDiagnosticCollector) => void;
  snapshot: () => BoundedDiagnosticsResult;
  stats: () => BoundedDiagnosticCollectorStats;
  /** @internal Structured iteration for zero-parsing collector merges. */
  readonly _entries: () => Iterable<Readonly<AggregatedDiagnosticEntry>>;
  /** @internal Raw overflow metadata for zero-parsing collector merges. */
  readonly _overflowState: () => {
    droppedCount: number;
    droppedOmissionCount: number;
    droppedInputCount: number;
    hasAnyOmission: boolean;
    hasPriorOverflow: boolean;
    hasPriorOmissionOverflow: boolean;
    priorOverflowMessage?: string;
  };
};

function clampDiagnosticMessage(message: string, suffix = ""): string {
  const maxLen = MAX_DIAGNOSTIC_MESSAGE_LENGTH;
  if (message.length + suffix.length <= maxLen) {
    return `${message}${suffix}`;
  }
  const available = maxLen - suffix.length;
  if (available <= 1) {
    return `${message}${suffix}`.slice(0, maxLen);
  }
  return `${message.slice(0, available - 1)}…${suffix}`;
}

function trackBlockIdBounded(
  entry: AggregatedDiagnosticEntry,
  blockId: string,
): void {
  if (!entry.firstBlockId) {
    entry.firstBlockId = blockId;
  }
  if (entry.distinctBlockIds.has(blockId)) {
    return;
  }
  if (entry.distinctBlockIds.size < MAX_TRACKED_BLOCK_IDS_PER_DIAGNOSTIC) {
    entry.distinctBlockIds.add(blockId);
  } else {
    entry.blockCountLowerBound = true;
  }
}

function evictNewestFromMap(
  map: Map<string, AggregatedDiagnosticEntry>,
): AggregatedDiagnosticEntry | undefined {
  let lastKey: string | undefined;
  let lastEntry: AggregatedDiagnosticEntry | undefined;
  for (const [k, v] of map) {
    lastKey = k;
    lastEntry = v;
  }
  if (lastKey !== undefined) {
    map.delete(lastKey);
  }
  return lastEntry;
}

function materializeEntry(
  entry: Readonly<AggregatedDiagnosticEntry>,
): Diagnostic {
  let message = entry.message;
  if (entry.count > 1) {
    let suffix: string;
    if (entry.blockCountLowerBound) {
      suffix = ` (x${entry.count}, >=${entry.distinctBlockIds.size} blocks)`;
    } else if (entry.distinctBlockIds.size > 1) {
      suffix = ` (x${entry.count}, ${entry.distinctBlockIds.size} blocks)`;
    } else {
      suffix = ` (x${entry.count})`;
    }
    message = clampDiagnosticMessage(entry.message, suffix);
  } else if (message.length > MAX_DIAGNOSTIC_MESSAGE_LENGTH) {
    message = clampDiagnosticMessage(message);
  }
  return {
    code: entry.code,
    severity: entry.severity,
    message,
    ...(entry.firstBlockId ? { blockId: entry.firstBlockId } : {}),
  };
}

/**
 * Streaming, O(maxItems)-memory structured diagnostic collector (ADR 084).
 *
 * Maintains at most `maxItems` retained entries across three priority tiers:
 *   1. Omissions (including unclassified codes and severity "error")
 *   2. Meaning-preserving fallbacks
 *   3. Informational notices
 *
 * Distinct block tracking is bounded to `MAX_TRACKED_BLOCK_IDS_PER_DIAGNOSTIC`
 * (64) per entry; beyond that, reporting explicitly emits a `>=64 blocks`
 * lower bound rather than an unbounded Set or an exact-looking estimate.
 *
 * Human-readable summaries are generated only at `snapshot()` reporting
 * boundaries. Multi-stage merges use `mergeFrom()` with structured metadata
 * and never parse formatted message text.
 */
export function createBoundedDiagnosticCollector(
  maxItems: number = MAX_RETAINED_DIAGNOSTICS,
): BoundedDiagnosticCollector {
  const limit = Math.max(0, Math.floor(maxItems));

  const tier1 = new Map<string, AggregatedDiagnosticEntry>();
  const tier2 = new Map<string, AggregatedDiagnosticEntry>();
  const tier3 = new Map<string, AggregatedDiagnosticEntry>();

  let totalInputCount = 0;
  let droppedCount = 0;
  let droppedOmissionCount = 0;
  let droppedInputCount = 0;
  let hasAnyOmission = false;
  let hasPriorOverflow = false;
  let hasPriorOmissionOverflow = false;
  let priorOverflowMessage: string | undefined;
  let peakRetainedCount = 0;

  const retainedSize = () => tier1.size + tier2.size + tier3.size;

  const tierMapFor = (category: StructuredWarningCategory) => {
    if (category === "omission") return tier1;
    if (category === "fallback") return tier2;
    return tier3;
  };

  const findExisting = (
    key: string,
  ):
    | {
        map: Map<string, AggregatedDiagnosticEntry>;
        entry: AggregatedDiagnosticEntry;
      }
    | undefined => {
    const e1 = tier1.get(key);
    if (e1) return { map: tier1, entry: e1 };
    const e2 = tier2.get(key);
    if (e2) return { map: tier2, entry: e2 };
    const e3 = tier3.get(key);
    if (e3) return { map: tier3, entry: e3 };
    return undefined;
  };

  const recordDropped = (
    category: StructuredWarningCategory,
    occurrenceCount: number,
  ) => {
    droppedCount += 1;
    droppedInputCount += occurrenceCount;
    if (category === "omission") {
      droppedOmissionCount += 1;
      hasAnyOmission = true;
    }
  };

  const tryEvictLowerTier = (
    incomingCategory: StructuredWarningCategory,
  ): boolean => {
    if (incomingCategory === "omission") {
      const evicted =
        tier3.size > 0
          ? evictNewestFromMap(tier3)
          : tier2.size > 0
            ? evictNewestFromMap(tier2)
            : undefined;
      if (evicted) {
        recordDropped(evicted.category, evicted.count);
        return true;
      }
      return false;
    }
    if (incomingCategory === "fallback" && tier3.size > 0) {
      const evicted = evictNewestFromMap(tier3);
      if (evicted) {
        recordDropped(evicted.category, evicted.count);
        return true;
      }
    }
    return false;
  };

  const ingestStructured = (
    input: {
      code: string;
      severity: Diagnostic["severity"];
      message: string;
      firstBlockId?: string;
      blockIds?: Iterable<string>;
      blockCountLowerBound?: boolean;
      count: number;
      category?: StructuredWarningCategory;
    },
    deduplicateOnly = false,
  ) => {
    // Recognize existing overflow summary diagnostics structurally by allowlisted
    // code (never by parsing human-readable message text).
    if (input.code === "diagnostics-omission-overflow") {
      totalInputCount += input.count;
      hasAnyOmission = true;
      hasPriorOverflow = true;
      hasPriorOmissionOverflow = true;
      if (!priorOverflowMessage) {
        priorOverflowMessage = input.message;
      }
      return;
    }
    if (input.code === "diagnostics-overflow") {
      totalInputCount += input.count;
      hasPriorOverflow = true;
      if (!priorOverflowMessage && !hasPriorOmissionOverflow) {
        priorOverflowMessage = input.message;
      }
      return;
    }

    const { category: baseCategory } = classifyDiagnosticCategory(input.code);
    const incomingCategory: StructuredWarningCategory =
      input.category === "omission" || input.severity === "error"
        ? "omission"
        : (input.category ?? baseCategory);

    if (incomingCategory === "omission") {
      hasAnyOmission = true;
    }

    const key = `${input.code}\0${input.message}`;
    const found = findExisting(key);
    if (found) {
      if (!deduplicateOnly) {
        totalInputCount += input.count;
        found.entry.count += input.count;
      }
      if (SEVERITY_RANK[input.severity] > SEVERITY_RANK[found.entry.severity]) {
        found.entry.severity = input.severity;
      }
      if (
        incomingCategory === "omission" &&
        found.entry.category !== "omission"
      ) {
        found.map.delete(key);
        found.entry.category = "omission";
        tier1.set(key, found.entry);
      }
      if (input.firstBlockId) {
        trackBlockIdBounded(found.entry, input.firstBlockId);
      }
      if (input.blockIds) {
        for (const id of input.blockIds) {
          trackBlockIdBounded(found.entry, id);
        }
      }
      if (input.blockCountLowerBound) {
        found.entry.blockCountLowerBound = true;
      }
      return;
    }

    totalInputCount += input.count;

    if (limit === 0) {
      recordDropped(incomingCategory, input.count);
      return;
    }

    if (retainedSize() >= limit) {
      if (!tryEvictLowerTier(incomingCategory)) {
        recordDropped(incomingCategory, input.count);
        return;
      }
    }

    const entry: AggregatedDiagnosticEntry = {
      code: input.code,
      severity: input.severity,
      message: input.message,
      ...(input.firstBlockId ? { firstBlockId: input.firstBlockId } : {}),
      distinctBlockIds: new Set<string>(),
      blockCountLowerBound: Boolean(input.blockCountLowerBound),
      count: input.count,
      category: incomingCategory,
    };
    if (input.firstBlockId) {
      trackBlockIdBounded(entry, input.firstBlockId);
    }
    if (input.blockIds) {
      for (const id of input.blockIds) {
        trackBlockIdBounded(entry, id);
      }
    }
    tierMapFor(incomingCategory).set(key, entry);
    const currentSize = retainedSize();
    if (currentSize > peakRetainedCount) {
      peakRetainedCount = currentSize;
    }
  };

  const collector: BoundedDiagnosticCollector = {
    add(diag: Diagnostic, options?: { deduplicateOnly?: boolean }): void {
      ingestStructured(
        {
          code: diag.code,
          severity: diag.severity,
          message: diag.message,
          ...(diag.blockId ? { firstBlockId: diag.blockId } : {}),
          count: 1,
        },
        Boolean(options?.deduplicateOnly),
      );
    },

    mergeFrom(other: BoundedDiagnosticCollector): void {
      for (const entry of other._entries()) {
        ingestStructured({
          code: entry.code,
          severity: entry.severity,
          message: entry.message,
          ...(entry.firstBlockId ? { firstBlockId: entry.firstBlockId } : {}),
          blockIds: entry.distinctBlockIds,
          blockCountLowerBound: entry.blockCountLowerBound,
          count: entry.count,
          category: entry.category,
        });
      }
      const otherOverflow = other._overflowState();
      if (otherOverflow.droppedCount > 0) {
        droppedCount += otherOverflow.droppedCount;
        droppedOmissionCount += otherOverflow.droppedOmissionCount;
        droppedInputCount += otherOverflow.droppedInputCount;
        totalInputCount += otherOverflow.droppedInputCount;
      }
      if (otherOverflow.hasAnyOmission) {
        hasAnyOmission = true;
      }
      if (otherOverflow.hasPriorOverflow) {
        hasPriorOverflow = true;
      }
      if (otherOverflow.hasPriorOmissionOverflow) {
        hasPriorOmissionOverflow = true;
        hasAnyOmission = true;
      }
      if (otherOverflow.priorOverflowMessage && !priorOverflowMessage) {
        priorOverflowMessage = otherOverflow.priorOverflowMessage;
      }
    },

    snapshot(): BoundedDiagnosticsResult {
      const currentRetained = retainedSize();
      const effectiveOverflow = droppedCount > 0 || hasPriorOverflow;
      const effectiveOmissionOverflow =
        droppedOmissionCount > 0 || hasPriorOmissionOverflow;

      if (!effectiveOverflow) {
        const diagnostics: Diagnostic[] = [];
        for (const entry of tier1.values()) {
          diagnostics.push(materializeEntry(entry));
        }
        for (const entry of tier2.values()) {
          diagnostics.push(materializeEntry(entry));
        }
        for (const entry of tier3.values()) {
          diagnostics.push(materializeEntry(entry));
        }
        return {
          diagnostics,
          totalInputCount,
          aggregatedCount: currentRetained,
          hasOverflow: false,
          droppedCount: 0,
          droppedOmissionCount: 0,
          droppedInputCount: 0,
          hasAnyOmission,
          peakRetainedCount,
        };
      }

      if (limit === 0) {
        return {
          diagnostics: [],
          totalInputCount,
          aggregatedCount: droppedCount,
          hasOverflow: true,
          droppedCount,
          droppedOmissionCount,
          droppedInputCount,
          hasAnyOmission,
          peakRetainedCount,
        };
      }

      // Reserve the final slot for the explicit overflow summary. If all `limit`
      // slots are currently occupied, account for the 1 lowest-priority entry
      // displaced to make room for the overflow summary without mutating internal
      // collector state.
      const usableSlots = limit - 1;
      const ordered: AggregatedDiagnosticEntry[] = [
        ...tier1.values(),
        ...tier2.values(),
        ...tier3.values(),
      ];

      let finalDroppedCount = droppedCount;
      let finalDroppedOmissionCount = droppedOmissionCount;
      let finalDroppedInputCount = droppedInputCount;
      let finalOmissionOverflow = effectiveOmissionOverflow;

      const retainedSlice =
        ordered.length > usableSlots ? ordered.slice(0, usableSlots) : ordered;
      if (ordered.length > usableSlots) {
        for (let i = usableSlots; i < ordered.length; i++) {
          const displaced = ordered[i];
          if (!displaced) continue;
          finalDroppedCount += 1;
          finalDroppedInputCount += displaced.count;
          if (displaced.category === "omission") {
            finalDroppedOmissionCount += 1;
            finalOmissionOverflow = true;
          }
        }
      }

      const priorNote = hasPriorOverflow ? ", plus earlier overflow" : "";
      let overflowDiag: Diagnostic;
      if (finalOmissionOverflow) {
        const message =
          finalDroppedCount === 0 && priorOverflowMessage
            ? clampDiagnosticMessage(priorOverflowMessage)
            : clampDiagnosticMessage(
                `Diagnostic retention limit (${limit}) reached: ${finalDroppedOmissionCount} additional omission diagnostic(s) (${finalDroppedCount} entries / ${finalDroppedInputCount} total dropped${priorNote}) were not individually retained.`,
              );
        overflowDiag = {
          code: "diagnostics-omission-overflow",
          severity: "warning",
          message,
        };
      } else {
        const message =
          finalDroppedCount === 0 && priorOverflowMessage
            ? clampDiagnosticMessage(priorOverflowMessage)
            : clampDiagnosticMessage(
                `Diagnostic retention limit (${limit}) reached: ${finalDroppedCount} additional non-omission diagnostic(s) (${finalDroppedInputCount} total occurrences${priorNote}) were not individually retained.`,
              );
        overflowDiag = {
          code: "diagnostics-overflow",
          severity: "info",
          message,
        };
      }

      return {
        diagnostics: [...retainedSlice.map(materializeEntry), overflowDiag],
        totalInputCount,
        aggregatedCount: retainedSlice.length + finalDroppedCount,
        hasOverflow: true,
        droppedCount: finalDroppedCount,
        droppedOmissionCount: finalDroppedOmissionCount,
        droppedInputCount: finalDroppedInputCount,
        hasAnyOmission: hasAnyOmission || finalOmissionOverflow,
        peakRetainedCount,
      };
    },

    stats(): BoundedDiagnosticCollectorStats {
      return {
        maxItems: limit,
        retainedCount: retainedSize(),
        peakRetainedCount,
        totalInputCount,
        droppedCount,
        droppedOmissionCount,
        droppedInputCount,
        hasAnyOmission,
        hasOverflow: droppedCount > 0 || hasPriorOverflow,
      };
    },

    _entries(): Iterable<Readonly<AggregatedDiagnosticEntry>> {
      return [...tier1.values(), ...tier2.values(), ...tier3.values()];
    },

    _overflowState() {
      return {
        droppedCount,
        droppedOmissionCount,
        droppedInputCount,
        hasAnyOmission,
        hasPriorOverflow,
        hasPriorOmissionOverflow,
        ...(priorOverflowMessage ? { priorOverflowMessage } : {}),
      };
    },
  };

  return collector;
}

/**
 * Convenience wrapper around `createBoundedDiagnosticCollector(maxItems)` for
 * bounding an existing diagnostic array with O(maxItems) auxiliary memory.
 */
export function boundDiagnostics(
  diagnostics: readonly Diagnostic[],
  maxItems: number = MAX_RETAINED_DIAGNOSTICS,
): BoundedDiagnosticsResult {
  const collector = createBoundedDiagnosticCollector(maxItems);
  for (const diag of diagnostics) {
    collector.add(diag);
  }
  return collector.snapshot();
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
