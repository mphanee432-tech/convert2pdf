import type { CoverageStatus } from "../document";

export const CAPTURE_STATES = [
  "created",
  "waiting",
  "capturing",
  "validating",
  "ready",
  "incomplete",
  "failed",
  "cancelled",
] as const;
export type CaptureState = (typeof CAPTURE_STATES)[number];

export const EXPORT_STATES = [
  "queued",
  "running",
  "completed",
  "warnings",
  "print-required",
  "failed",
  "cancelled",
] as const;
export type ExportState = (typeof EXPORT_STATES)[number];

export const SESSION_STATES = [
  "active",
  "closing",
  "expired",
  "closed",
] as const;
export type SessionState = (typeof SESSION_STATES)[number];

export type ExportFormat = "markdown" | "pdf" | "docx";

export type RestorationStatus =
  "restored" | "not-needed" | "unavailable" | "failed";

export type RestorationReport = {
  status: RestorationStatus;
  reason?: string;
};

export type CaptureProgress = {
  phase: CaptureState;
  capturedUnits: number;
  chunksValidated: number;
  chunksPersisted: number;
  estimatedTotal?: number | null;
  elapsedMs: number;
  coverage: CoverageStatus;
};

export type StateTransitionErrorCode =
  | "invalid-capture-transition"
  | "invalid-export-transition"
  | "invalid-session-transition"
  | "terminal-state-locked"
  | "stale-after-cancellation"
  | "snapshot-immutable"
  | "session-not-active"
  | "capture-already-active"
  | "capture-not-exportable"
  | "incomplete-capture-unacknowledged"
  | "pdf-requires-print-outcome";

export type TransitionResult<S extends string> =
  | { ok: true; state: S; idempotent: boolean }
  | { ok: false; code: StateTransitionErrorCode; message: string };

export const TERMINAL_CAPTURE_STATES: ReadonlySet<CaptureState> = new Set([
  "ready",
  "incomplete",
  "failed",
  "cancelled",
]);

export const TERMINAL_EXPORT_STATES: ReadonlySet<ExportState> = new Set([
  "completed",
  "warnings",
  "print-required",
  "failed",
  "cancelled",
]);

export const TERMINAL_SESSION_STATES: ReadonlySet<SessionState> = new Set([
  "expired",
  "closed",
]);

const CAPTURE_TRANSITIONS: Record<CaptureState, ReadonlySet<CaptureState>> = {
  created: new Set(["waiting", "capturing", "failed", "cancelled"]),
  waiting: new Set(["capturing", "validating", "failed", "cancelled"]),
  capturing: new Set([
    "waiting",
    "validating",
    "incomplete",
    "failed",
    "cancelled",
  ]),
  validating: new Set(["ready", "incomplete", "failed", "cancelled"]),
  ready: new Set(),
  incomplete: new Set(),
  failed: new Set(),
  cancelled: new Set(),
};

const EXPORT_TRANSITIONS: Record<ExportState, ReadonlySet<ExportState>> = {
  queued: new Set(["running", "failed", "cancelled"]),
  running: new Set([
    "completed",
    "warnings",
    "print-required",
    "failed",
    "cancelled",
  ]),
  completed: new Set(),
  warnings: new Set(),
  "print-required": new Set(),
  failed: new Set(),
  cancelled: new Set(),
};

const SESSION_TRANSITIONS: Record<SessionState, ReadonlySet<SessionState>> = {
  active: new Set(["closing", "expired", "closed"]),
  closing: new Set(["closed", "expired"]),
  expired: new Set(),
  closed: new Set(),
};

export function isCaptureTerminal(state: CaptureState): boolean {
  return TERMINAL_CAPTURE_STATES.has(state);
}

export function isCaptureSnapshotImmutable(state: CaptureState): boolean {
  return state === "ready";
}

export function transitionCaptureState(
  current: CaptureState,
  next: CaptureState,
): TransitionResult<CaptureState> {
  if (current === next) {
    if (
      current === "capturing" ||
      current === "waiting" ||
      current === "cancelled"
    ) {
      return { ok: true, state: current, idempotent: true };
    }
    if (current === "ready") {
      return {
        ok: false,
        code: "snapshot-immutable",
        message:
          "Ready capture snapshot is immutable and cannot be re-entered.",
      };
    }
    return {
      ok: false,
      code: "terminal-state-locked",
      message: `Capture state ${current} is terminal and cannot transition again.`,
    };
  }

  if (current === "cancelled") {
    return {
      ok: false,
      code: "stale-after-cancellation",
      message: `Cancelled capture cannot transition to ${next}.`,
    };
  }

  if (current === "ready") {
    return {
      ok: false,
      code: "snapshot-immutable",
      message: `Ready capture snapshot is immutable and cannot transition to ${next}.`,
    };
  }

  if (TERMINAL_CAPTURE_STATES.has(current)) {
    return {
      ok: false,
      code: "terminal-state-locked",
      message: `Terminal capture state ${current} cannot transition to ${next}.`,
    };
  }

  if (!CAPTURE_TRANSITIONS[current].has(next)) {
    return {
      ok: false,
      code: "invalid-capture-transition",
      message: `Illegal capture state transition from ${current} to ${next}.`,
    };
  }

  return { ok: true, state: next, idempotent: false };
}

export function transitionExportState(
  current: ExportState,
  next: ExportState,
  format?: ExportFormat,
): TransitionResult<ExportState> {
  if (format === "pdf" && (next === "completed" || next === "warnings")) {
    return {
      ok: false,
      code: "pdf-requires-print-outcome",
      message:
        "Native Chrome PDF export must report print-required, failed, or cancelled rather than completed.",
    };
  }

  if (current === next) {
    if (current === "cancelled") {
      return { ok: true, state: current, idempotent: true };
    }
    return {
      ok: false,
      code: "terminal-state-locked",
      message: `Export state ${current} cannot transition to itself.`,
    };
  }

  if (current === "cancelled") {
    return {
      ok: false,
      code: "stale-after-cancellation",
      message: `Cancelled export cannot transition to ${next}.`,
    };
  }

  if (TERMINAL_EXPORT_STATES.has(current)) {
    return {
      ok: false,
      code: "terminal-state-locked",
      message: `Terminal export state ${current} cannot transition to ${next}.`,
    };
  }

  if (!EXPORT_TRANSITIONS[current].has(next)) {
    return {
      ok: false,
      code: "invalid-export-transition",
      message: `Illegal export state transition from ${current} to ${next}.`,
    };
  }

  return { ok: true, state: next, idempotent: false };
}

export function transitionSessionState(
  current: SessionState,
  next: SessionState,
): TransitionResult<SessionState> {
  if (current === next) {
    if (current === "closing" || current === "closed") {
      return { ok: true, state: current, idempotent: true };
    }
    return {
      ok: false,
      code: "terminal-state-locked",
      message: `Session state ${current} cannot repeat.`,
    };
  }

  if (TERMINAL_SESSION_STATES.has(current)) {
    return {
      ok: false,
      code: "terminal-state-locked",
      message: `Terminal session state ${current} cannot transition to ${next}.`,
    };
  }

  if (!SESSION_TRANSITIONS[current].has(next)) {
    return {
      ok: false,
      code: "invalid-session-transition",
      message: `Illegal session state transition from ${current} to ${next}.`,
    };
  }

  return { ok: true, state: next, idempotent: false };
}

export function canStartCapture(
  sessionState: SessionState,
  activeCaptureState: CaptureState | null,
):
  | { ok: true }
  | { ok: false; code: StateTransitionErrorCode; message: string } {
  if (sessionState !== "active") {
    return {
      ok: false,
      code: "session-not-active",
      message: `Cannot start capture while session is ${sessionState}.`,
    };
  }
  if (activeCaptureState !== null && !isCaptureTerminal(activeCaptureState)) {
    return {
      ok: false,
      code: "capture-already-active",
      message: "Only one active capture job is permitted at a time.",
    };
  }
  return { ok: true };
}

export function canStartExport(
  sessionState: SessionState,
  captureState: CaptureState,
  allowIncomplete = false,
):
  | { ok: true }
  | { ok: false; code: StateTransitionErrorCode; message: string } {
  if (sessionState !== "active") {
    return {
      ok: false,
      code: "session-not-active",
      message: `Cannot start export while session is ${sessionState}.`,
    };
  }
  if (captureState === "ready") {
    return { ok: true };
  }
  if (captureState === "incomplete") {
    if (!allowIncomplete) {
      return {
        ok: false,
        code: "incomplete-capture-unacknowledged",
        message:
          "Exporting an incomplete capture requires explicit acknowledgment.",
      };
    }
    return { ok: true };
  }
  return {
    ok: false,
    code: "capture-not-exportable",
    message: `Capture in state ${captureState} cannot be exported.`,
  };
}
