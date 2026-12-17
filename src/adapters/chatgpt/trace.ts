import type { CaptureScope, CoverageStatus } from "../../document";
import type { RestorationStatus } from "../../application/job-state";

export const TRACE_FORMAT_VERSION = "1.0-live-diag";
export const TRACE_BUILD_ID = "M2-08D-LIVE-DIAG";

export const DEFAULT_TRACE_BOUNDS = {
  maxHeadEvents: 40,
  maxTailEvents: 200,
  maxBytes: 64 * 1024,
} as const;

export type TraceBounds = {
  maxHeadEvents?: number;
  maxTailEvents?: number;
  maxBytes?: number;
};

export type ScrollContainerCategory =
  | "scrolling-element"
  | "main"
  | "div-scroll"
  | "section-scroll"
  | "other-scroll";

export type TraceHeader = {
  traceVersion: string;
  buildId: string;
  tracingEnabled: true;
  scope: CaptureScope | "unknown";
  limits: {
    steps: number;
    timeMs: number;
    sampleMs: number;
    waitMs: number;
    messages: number;
    characters: number;
  };
  batchSize: number;
  holdBack: number;
  topStableTicks: number;
  maxGapRecovery: number;
  maxConflictRetries: number;
  edgeTolerancePx: number;
  maxConsecutiveNoProgress: number;
};

export type TraceEvent =
  | {
      kind: "scroll-container";
      seq: number;
      tMs: number;
      candidateCount: number;
      containerId: string;
      category: ScrollContainerCategory;
      changed: boolean;
      reason: "initial-selection" | "container-changed";
      scrollTop: number;
      scrollHeight: number;
      clientHeight: number;
    }
  | {
      kind: "observation";
      seq: number;
      tMs: number;
      phase: "phase-a" | "phase-b";
      step: number;
      direction: -1 | 1;
      scrollTop: number;
      scrollHeight: number;
      clientHeight: number;
      mutationCount: number;
      streaming: boolean;
      busy: boolean;
      unsettled: boolean;
      atEdge: boolean;
      visibleTurns: number;
      extractedTurns: number;
      batchIndex: number;
      batchSize: number;
      knownCount: number;
      acknowledgedCount: number;
      retainedCount: number;
      visibleAliases: string[];
      extractedAliases: string[];
      domReplacedCount: number;
      fastPathSkipped: boolean;
      ambiguousSubReason?: "role" | "nested-turn" | "no-content-root";
      hasContentRoot?: boolean;
      contentRootVisible?: boolean;
      hydrating?: boolean;
      hasPlaceholderSlot?: boolean;
      readinessWatchdogActive?: boolean;
    }
  | {
      kind: "scroll";
      seq: number;
      tMs: number;
      phase: "phase-a" | "phase-b";
      step: number;
      direction: -1 | 1;
      requestedTop: number;
      beforeTop: number;
      afterTop: number;
      moved: boolean;
      scrollHeight: number;
      clientHeight: number;
      reason:
        "phase-a-fast" | "phase-a-approach" | "phase-b-step" | "gap-recovery";
    }
  | {
      kind: "reconcile";
      seq: number;
      tMs: number;
      phase: "phase-a" | "phase-b";
      outcome: "accepted" | "retry" | "conflict" | "window-gap";
      conflictKind?: string;
      gapKind?: "disjoint" | "internal-hole";
      insertionKind?: "prepend" | "interior" | "tail-drop";
      prevAliases: string[];
      currAliases: string[];
      knownRegionAliases: string[];
      overlapAliases: string[];
      newAliases: string[];
      droppedAliases: string[];
      orderChanged: boolean;
      affectsProcessed: boolean;
      multiBatch: boolean;
      initialConfirmed: boolean;
      confirmReason:
        "downward-step" | "multi-batch" | "bottom-edge" | "pending";
      conflictAlias?: string;
      conflictIndex?: number;
      conflictAcknowledged?: boolean;
      changedCategories?: string[];
      changedCategoryCount?: number;
      contentHashEqual?: boolean;
      semanticHashEqual?: boolean;
      prevVisualCount?: number;
      currVisualCount?: number;
      visualCompareOutcome?:
        | "not-checked"
        | "matched"
        | "count-mismatch"
        | "kind-or-alt-mismatch"
        | "revalidated-match"
        | "revalidated-mismatch";
      conflictRetryAttempt?: number;
    }
  | {
      kind: "persist";
      seq: number;
      tMs: number;
      ackBefore: number;
      ackAfter: number;
      retainedBefore: number;
      retainedAfter: number;
      acknowledgedAliases: string[];
      blockedByGap: boolean;
    }
  | {
      kind: "gap-recovery";
      seq: number;
      tMs: number;
      gapKind: "disjoint" | "internal-hole";
      attempt: number;
      maxAttempts: number;
      lastValidatedScrollTop: number;
      currentScrollTop: number;
      scrollHeight: number;
      clientHeight: number;
      strategy:
        | "in-place-settle"
        | "return-to-validated"
        | "backward-reanchor"
        | "small-forward"
        | "between-windows";
      requestedTop: number;
      actualTop: number;
      prevAliases: string[];
      currAliases: string[];
      outcome: "retrying" | "exhausted";
    };

export type CaptureStage =
  | "initialize"
  | "observe-conversation"
  | "bind-scroll-container"
  | "check-readiness"
  | "wait-for-page"
  | "extract-batch"
  | "recover-code"
  | "resolve-assets"
  | "fingerprint-message"
  | "compare-visuals"
  | "revalidate-visual"
  | "reconcile-window"
  | "prepare-persistence"
  | "validate-block-assets"
  | "persist-block"
  | "release-persisted-assets"
  | "report-progress"
  | "report-heartbeat"
  | "scroll-traversal"
  | "recover-window-gap"
  | "validate-terminal-window"
  | "extract-terminal-window";

export type CaptureFailure =
  | {
      code: "capture-failed-ack-visual" | "capture-failed-missing-asset-blob";
      stage: "validate-block-assets";
    }
  | {
      code: "capture-failed-unexpected-exception";
      stage: CaptureStage;
      exceptionType:
        | "TypeError"
        | "RangeError"
        | "ReferenceError"
        | "SyntaxError"
        | "DOMException"
        | "Error"
        | "unknown";
    };

export type TraceSummary = {
  stopReason: string;
  failure?: CaptureFailure;
  coverage: CoverageStatus;
  topEdgeReached: boolean;
  bottomEdgeReached: boolean;
  diagnosticCount: number;
  diagnosticCodeCounts: Record<string, number>;
  omissionCount: number;
  nonOmissionCount: number;
  unclassifiedCount: number;
  totalSteps: number;
  phaseASteps: number;
  phaseBSteps: number;
  elapsedMs: number;
  knownCount: number;
  acknowledgedCount: number;
  retainedCount: number;
  totalGapRecoveries: number;
  lastValidated: {
    tMs: number;
    scrollTop: number;
    scrollHeight: number;
    clientHeight: number;
    aliases: string[];
  } | null;
  firstUnresolvedGap: {
    seq: number;
    tMs: number;
    gapKind: "disjoint" | "internal-hole";
    scrollTop: number;
    scrollHeight: number;
    clientHeight: number;
    prevAliases: string[];
    currAliases: string[];
  } | null;
  finalRecovery: Extract<TraceEvent, { kind: "gap-recovery" }> | null;
  restoration: RestorationStatus;
  cleanupCompleted: boolean;
  truncated: boolean;
  droppedEvents: number;
  totalEventsRecorded: number;
  serializedBytes: number;
};

export type CaptureTrace = {
  header: TraceHeader;
  events: TraceEvent[];
  summary: TraceSummary;
};

type TraceEventPayload =
  | Omit<Extract<TraceEvent, { kind: "scroll-container" }>, "seq" | "tMs">
  | Omit<Extract<TraceEvent, { kind: "observation" }>, "seq" | "tMs">
  | Omit<Extract<TraceEvent, { kind: "scroll" }>, "seq" | "tMs">
  | Omit<Extract<TraceEvent, { kind: "reconcile" }>, "seq" | "tMs">
  | Omit<Extract<TraceEvent, { kind: "persist" }>, "seq" | "tMs">
  | Omit<Extract<TraceEvent, { kind: "gap-recovery" }>, "seq" | "tMs">;

export function classifyScrollContainer(
  el: Element,
  doc: Document,
): ScrollContainerCategory {
  if (el === doc.scrollingElement) return "scrolling-element";
  const tag = el.localName.toLowerCase();
  if (tag === "main") return "main";
  if (tag === "div") return "div-scroll";
  if (tag === "section") return "section-scroll";
  return "other-scroll";
}

export class CaptureTraceRecorder {
  private readonly startMs: number;
  private readonly header: TraceHeader;
  private readonly maxHead: number;
  private readonly maxTail: number;
  private readonly maxBytes: number;
  private readonly head: TraceEvent[] = [];
  private readonly tail: TraceEvent[] = [];
  private readonly idAliases = new Map<string, string>();
  private readonly containerAliases = new WeakMap<Element, string>();
  private readonly lastElements = new Map<string, Element>();
  private aliasCounter = 0;
  private containerCounter = 0;
  private seq = 0;
  private droppedEvents = 0;
  private lastValidated: TraceSummary["lastValidated"] = null;
  private firstUnresolvedGap: TraceSummary["firstUnresolvedGap"] = null;
  private finalRecovery: TraceSummary["finalRecovery"] = null;

  constructor(
    header: TraceHeader,
    startMs: number,
    bounds: TraceBounds = DEFAULT_TRACE_BOUNDS,
  ) {
    this.header = header;
    this.startMs = startMs;
    this.maxHead = Math.max(
      1,
      bounds.maxHeadEvents ?? DEFAULT_TRACE_BOUNDS.maxHeadEvents,
    );
    this.maxTail = Math.max(
      4,
      bounds.maxTailEvents ?? DEFAULT_TRACE_BOUNDS.maxTailEvents,
    );
    this.maxBytes = Math.max(
      2048,
      bounds.maxBytes ?? DEFAULT_TRACE_BOUNDS.maxBytes,
    );
  }

  aliasId(rawId: string): string {
    let existing = this.idAliases.get(rawId);
    if (!existing) {
      existing = `M${++this.aliasCounter}`;
      this.idAliases.set(rawId, existing);
    }
    return existing;
  }

  aliasIds(rawIds: readonly string[], limit = 24): string[] {
    const out: string[] = [];
    const cap = Math.min(rawIds.length, limit);
    for (let i = 0; i < cap; i++) {
      out.push(this.aliasId(rawIds[i]!));
    }
    return out;
  }

  aliasContainer(el: Element): string {
    let existing = this.containerAliases.get(el);
    if (!existing) {
      existing = `SC${++this.containerCounter}`;
      this.containerAliases.set(el, existing);
    }
    return existing;
  }

  countDomReplacements(
    pairs: ReadonlyArray<{ id: string; element: Element }>,
  ): number {
    let replaced = 0;
    for (const { id, element } of pairs) {
      const prev = this.lastElements.get(id);
      if (prev && prev !== element) replaced++;
      this.lastElements.set(id, element);
    }
    return replaced;
  }

  record(payload: TraceEventPayload): number {
    const seq = ++this.seq;
    const tMs = Math.max(0, Math.round(performance.now() - this.startMs));
    const event = { ...payload, seq, tMs } as TraceEvent;
    if (event.kind === "gap-recovery") {
      this.finalRecovery = event;
    }
    if (this.head.length < this.maxHead) {
      this.head.push(event);
    } else {
      if (this.tail.length >= this.maxTail) {
        this.tail.shift();
        this.droppedEvents++;
      }
      this.tail.push(event);
    }
    return seq;
  }

  markValidated(info: {
    scrollTop: number;
    scrollHeight: number;
    clientHeight: number;
    aliases: string[];
  }): void {
    this.lastValidated = {
      tMs: Math.max(0, Math.round(performance.now() - this.startMs)),
      scrollTop: Math.round(info.scrollTop * 10) / 10,
      scrollHeight: Math.round(info.scrollHeight),
      clientHeight: Math.round(info.clientHeight),
      aliases: info.aliases.slice(-16),
    };
  }

  markUnresolvedGap(info: {
    seq: number;
    gapKind: "disjoint" | "internal-hole";
    scrollTop: number;
    scrollHeight: number;
    clientHeight: number;
    prevAliases: string[];
    currAliases: string[];
  }): void {
    if (!this.firstUnresolvedGap) {
      this.firstUnresolvedGap = {
        seq: info.seq,
        tMs: Math.max(0, Math.round(performance.now() - this.startMs)),
        gapKind: info.gapKind,
        scrollTop: Math.round(info.scrollTop * 10) / 10,
        scrollHeight: Math.round(info.scrollHeight),
        clientHeight: Math.round(info.clientHeight),
        prevAliases: info.prevAliases.slice(-16),
        currAliases: info.currAliases.slice(0, 16),
      };
    }
  }

  finalize(input: {
    stopReason: string;
    failure?: CaptureFailure;
    coverage: CoverageStatus;
    topEdgeReached: boolean;
    bottomEdgeReached: boolean;
    diagnosticCount: number;
    diagnosticCodeCounts: Record<string, number>;
    omissionCount: number;
    nonOmissionCount: number;
    unclassifiedCount: number;
    totalSteps: number;
    phaseASteps: number;
    phaseBSteps: number;
    elapsedMs: number;
    knownCount: number;
    acknowledgedCount: number;
    retainedCount: number;
    totalGapRecoveries: number;
    restoration: RestorationStatus;
    cleanupCompleted: boolean;
  }): CaptureTrace {
    // Release transient element references immediately upon finalization.
    this.lastElements.clear();
    const events = [...this.head, ...this.tail];
    let dropped = this.droppedEvents;
    const encoder = new TextEncoder();

    const build = (list: TraceEvent[], dropCount: number): CaptureTrace => {
      const base: CaptureTrace = {
        header: this.header,
        events: list,
        summary: {
          ...input,
          lastValidated: this.lastValidated,
          firstUnresolvedGap: this.firstUnresolvedGap,
          finalRecovery: this.finalRecovery,
          truncated: dropCount > 0,
          droppedEvents: dropCount,
          totalEventsRecorded: this.seq,
          serializedBytes: 0,
        },
      };
      const bytes = encoder.encode(JSON.stringify(base)).byteLength;
      base.summary.serializedBytes = bytes;
      return base;
    };

    let trace = build(events, dropped);
    // Enforce hard byte budget while preserving header, summary, and latest failure/recovery tail.
    const working = [...events];
    while (
      trace.summary.serializedBytes > this.maxBytes &&
      working.length > 4
    ) {
      // Drop from just after head (or oldest event if head already slim) so final failure sequence stays intact.
      const removeIdx =
        working.length > 16 ? Math.min(8, working.length - 8) : 0;
      working.splice(removeIdx, 1);
      dropped++;
      trace = build(working, dropped);
    }
    return trace;
  }
}
