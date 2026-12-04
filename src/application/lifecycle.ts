import type { Diagnostic } from "../document";
import type {
  CaptureState,
  RestorationReport,
  SessionState,
} from "./job-state";

// Provisional 24-hour inactivity expiry threshold (not a guaranteed wall-clock timer while Chrome is closed).
export const DEFAULT_INACTIVITY_EXPIRY_MS = 24 * 60 * 60 * 1000;

export type LifecycleDiagnosticCode =
  | "capture-cancelled"
  | "session-expired"
  | "cleanup-failed"
  | "cleanup-incomplete"
  | "source-tab-lost"
  | "source-tab-navigated"
  | "storage-failure"
  | "restoration-failed"
  | "restoration-unavailable";

const DIAGNOSTIC_MESSAGES: Record<LifecycleDiagnosticCode, string> = {
  "capture-cancelled": "Capture was cancelled and temporary data was purged.",
  "session-expired": "Abandoned capture session expired after inactivity.",
  "cleanup-failed": "Temporary session cleanup failed and requires retry.",
  "cleanup-incomplete":
    "Some session resources could not be released; retry cleanup.",
  "source-tab-lost": "Source tab closed before capture finished.",
  "source-tab-navigated": "Source tab navigated away during capture.",
  "storage-failure": "Local temporary storage operation failed.",
  "restoration-failed": "Source scroll position could not be restored.",
  "restoration-unavailable":
    "Source document is unavailable for scroll restoration.",
};

export function createLifecycleDiagnostic(
  code: LifecycleDiagnosticCode,
  severity: Diagnostic["severity"],
  blockId?: string,
): Diagnostic {
  return {
    code,
    severity,
    ...(blockId ? { blockId } : {}),
    message: DIAGNOSTIC_MESSAGES[code],
  };
}

export type LifecycleStoragePort = {
  transitionSessionState(input: {
    sessionId: string;
    ownerId: string;
    nextState: SessionState;
    now: number;
  }): Promise<unknown>;
  transitionJobState(input: {
    sessionId: string;
    ownerId: string;
    jobId: string;
    nextState: CaptureState;
    now: number;
  }): Promise<unknown>;
  deleteSession(input: {
    sessionId: string;
    ownerId: string;
    injectFault?: "QuotaExceededError" | "AbortError";
  }): Promise<{ deleted: boolean; recordsRemoved: number }>;
  sweepExpiredSessionsAtomic(input: {
    now: number;
    maxInactivityMs: number;
    busySessionIds?: ReadonlySet<string>;
  }): Promise<{ sweptSessionIds: string[]; remainingSessionIds: string[] }>;
};

export type CleanupOutcome = {
  ok: boolean;
  status: "cleaned" | "already-cleaned" | "retry-required";
  recordsRemoved: number;
  revokedUrls: number;
  lockReleased: boolean;
  resourcesReleased: number;
  diagnostics: Diagnostic[];
};

export type SourceTabLossOutcome = {
  restoration: RestorationReport;
  cleanup: CleanupOutcome;
  diagnostics: Diagnostic[];
};

export type ExpirySweepOutcome = {
  sweptSessionIds: string[];
  remainingSessionIds: string[];
  revokedUrls: number;
  locksReleased: number;
  resourcesReleased: number;
  diagnostics: Diagnostic[];
};

type ManagedSession = {
  sessionId: string;
  ownerId: string;
  jobId: string;
  tabId?: number;
  controller: AbortController;
  objectUrls: Set<string>;
  resources: Set<() => void>;
  activeWorkCount: number;
};

export class SessionLifecycleManager {
  private readonly sessions = new Map<string, ManagedSession>();
  private readonly tabLocks = new Map<number, string>();
  private readonly storage: LifecycleStoragePort;
  private readonly revokeUrl: (url: string) => void;
  private readonly now: () => number;

  constructor(options: {
    storage: LifecycleStoragePort;
    revokeUrl?: (url: string) => void;
    now?: () => number;
  }) {
    this.storage = options.storage;
    this.revokeUrl =
      options.revokeUrl ??
      ((url: string) => {
        if (
          typeof URL !== "undefined" &&
          typeof URL.revokeObjectURL === "function"
        ) {
          URL.revokeObjectURL(url);
        }
      });
    this.now = options.now ?? (() => Date.now());
  }

  registerSession(input: {
    sessionId: string;
    ownerId: string;
    jobId: string;
    tabId?: number;
  }): AbortSignal {
    if (input.tabId !== undefined) {
      const holder = this.tabLocks.get(input.tabId);
      if (holder && holder !== input.sessionId) {
        throw new Error("Logical tab lock already held by another session.");
      }
      this.tabLocks.set(input.tabId, input.sessionId);
    }
    const existing = this.sessions.get(input.sessionId);
    if (existing) {
      return existing.controller.signal;
    }
    const managed: ManagedSession = {
      sessionId: input.sessionId,
      ownerId: input.ownerId,
      jobId: input.jobId,
      tabId: input.tabId,
      controller: new AbortController(),
      objectUrls: new Set(),
      resources: new Set(),
      activeWorkCount: 0,
    };
    this.sessions.set(input.sessionId, managed);
    return managed.controller.signal;
  }

  getSignal(sessionId: string): AbortSignal | undefined {
    return this.sessions.get(sessionId)?.controller.signal;
  }

  hasTabLock(tabId: number): boolean {
    return this.tabLocks.has(tabId);
  }

  getTabLockOwner(tabId: number): string | undefined {
    return this.tabLocks.get(tabId);
  }

  releaseCaptureLock(tabId: number, sessionId: string): void {
    if (this.tabLocks.get(tabId) === sessionId) this.tabLocks.delete(tabId);
  }

  trackObjectUrl(sessionId: string, url: string): void {
    this.sessions.get(sessionId)?.objectUrls.add(url);
  }

  registerResource(sessionId: string, dispose: () => void): void {
    this.sessions.get(sessionId)?.resources.add(dispose);
  }

  beginWork(sessionId: string): void {
    const s = this.sessions.get(sessionId);
    if (s) s.activeWorkCount += 1;
  }

  endWork(sessionId: string): void {
    const s = this.sessions.get(sessionId);
    if (s && s.activeWorkCount > 0) s.activeWorkCount -= 1;
  }

  getBusySessionIds(): ReadonlySet<string> {
    const busy = new Set<string>();
    for (const [id, session] of this.sessions) {
      if (session.activeWorkCount > 0) busy.add(id);
    }
    return busy;
  }

  private releaseRuntimeResources(sessionId: string): {
    revokedUrls: number;
    lockReleased: boolean;
    resourcesReleased: number;
    hadFailure: boolean;
  } {
    const managed = this.sessions.get(sessionId);
    if (!managed) {
      return {
        revokedUrls: 0,
        lockReleased: false,
        resourcesReleased: 0,
        hadFailure: false,
      };
    }

    if (!managed.controller.signal.aborted) {
      managed.controller.abort();
    }

    let revokedUrls = 0;
    let resourcesReleased = 0;
    let hadFailure = false;

    for (const url of Array.from(managed.objectUrls)) {
      try {
        this.revokeUrl(url);
        managed.objectUrls.delete(url);
        revokedUrls += 1;
      } catch {
        hadFailure = true;
      }
    }

    for (const dispose of Array.from(managed.resources)) {
      try {
        dispose();
        managed.resources.delete(dispose);
        resourcesReleased += 1;
      } catch {
        hadFailure = true;
      }
    }

    let lockReleased = false;
    if (
      managed.tabId !== undefined &&
      this.tabLocks.get(managed.tabId) === sessionId
    ) {
      this.tabLocks.delete(managed.tabId);
      lockReleased = true;
    }

    return { revokedUrls, lockReleased, resourcesReleased, hadFailure };
  }

  async cleanupSession(input: {
    sessionId: string;
    ownerId: string;
    jobId?: string;
    terminalJobState?: "cancelled" | "failed";
    injectDeleteFault?: "QuotaExceededError" | "AbortError";
  }): Promise<CleanupOutcome> {
    const ts = this.now();
    const diagnostics: Diagnostic[] = [];

    // 1. Abort controller immediately so in-flight reads/writes stop.
    const managed = this.sessions.get(input.sessionId);
    if (managed && !managed.controller.signal.aborted) {
      managed.controller.abort();
    }

    // 2. Record durable closing / terminal job state before deletion (best-effort if already closed/absent).
    const jobId = input.jobId ?? managed?.jobId;
    try {
      await this.storage.transitionSessionState({
        sessionId: input.sessionId,
        ownerId: input.ownerId,
        nextState: "closing",
        now: ts,
      });
    } catch {
      // Session may already be closing or deleted; deleteSession will verify/purge safely.
    }

    if (jobId && input.terminalJobState) {
      try {
        await this.storage.transitionJobState({
          sessionId: input.sessionId,
          ownerId: input.ownerId,
          jobId,
          nextState: input.terminalJobState,
          now: ts,
        });
      } catch {
        // Job may already be terminal (e.g. ready/cancelled) or deleted.
      }
    }

    // 3. Release tracked runtime resources (URLs, locks, disposables).
    const runtime = this.releaseRuntimeResources(input.sessionId);

    // 4. Purge all session-owned IndexedDB records.
    let deleted = false;
    let recordsRemoved = 0;
    let storageFailed = false;
    try {
      const res = await this.storage.deleteSession({
        sessionId: input.sessionId,
        ownerId: input.ownerId,
        injectFault: input.injectDeleteFault,
      });
      deleted = res.deleted;
      recordsRemoved = res.recordsRemoved;
    } catch {
      storageFailed = true;
      diagnostics.push(createLifecycleDiagnostic("cleanup-failed", "error"));
    }

    if (runtime.hadFailure) {
      diagnostics.push(
        createLifecycleDiagnostic("cleanup-incomplete", "warning"),
      );
    }

    if (storageFailed || runtime.hadFailure) {
      return {
        ok: false,
        status: "retry-required",
        recordsRemoved,
        revokedUrls: runtime.revokedUrls,
        lockReleased: runtime.lockReleased,
        resourcesReleased: runtime.resourcesReleased,
        diagnostics,
      };
    }

    this.sessions.delete(input.sessionId);
    return {
      ok: true,
      status: deleted ? "cleaned" : "already-cleaned",
      recordsRemoved,
      revokedUrls: runtime.revokedUrls,
      lockReleased: runtime.lockReleased,
      resourcesReleased: runtime.resourcesReleased,
      diagnostics,
    };
  }

  async cancelSession(input: {
    sessionId: string;
    ownerId: string;
    jobId?: string;
    injectDeleteFault?: "QuotaExceededError" | "AbortError";
  }): Promise<CleanupOutcome> {
    const outcome = await this.cleanupSession({
      ...input,
      terminalJobState: "cancelled",
    });
    return {
      ...outcome,
      diagnostics: [
        createLifecycleDiagnostic("capture-cancelled", "info"),
        ...outcome.diagnostics,
      ],
    };
  }

  async failAndCleanupSession(input: {
    sessionId: string;
    ownerId: string;
    jobId?: string;
    injectDeleteFault?: "QuotaExceededError" | "AbortError";
  }): Promise<CleanupOutcome> {
    const outcome = await this.cleanupSession({
      ...input,
      terminalJobState: "failed",
    });
    return {
      ...outcome,
      diagnostics: [
        createLifecycleDiagnostic("storage-failure", "error"),
        ...outcome.diagnostics,
      ],
    };
  }

  async handleSourceTabLoss(input: {
    sessionId: string;
    ownerId: string;
    jobId?: string;
    reason: "source-closed" | "source-navigated";
  }): Promise<SourceTabLossOutcome> {
    const restoration: RestorationReport = {
      status: "unavailable",
      reason:
        input.reason === "source-closed"
          ? "source-tab-closed"
          : "source-tab-navigated",
    };
    const cleanup = await this.cleanupSession({
      sessionId: input.sessionId,
      ownerId: input.ownerId,
      jobId: input.jobId,
      terminalJobState: "cancelled",
    });
    const diagnostics: Diagnostic[] = [
      createLifecycleDiagnostic(
        input.reason === "source-closed"
          ? "source-tab-lost"
          : "source-tab-navigated",
        "warning",
      ),
      createLifecycleDiagnostic("restoration-unavailable", "warning"),
      ...cleanup.diagnostics,
    ];
    return { restoration, cleanup, diagnostics };
  }

  async sweepExpiredSessions(options?: {
    maxInactivityMs?: number;
  }): Promise<ExpirySweepOutcome> {
    const maxInactivityMs =
      options?.maxInactivityMs ?? DEFAULT_INACTIVITY_EXPIRY_MS;
    const busySessionIds = this.getBusySessionIds();
    const res = await this.storage.sweepExpiredSessionsAtomic({
      now: this.now(),
      maxInactivityMs,
      busySessionIds,
    });

    let revokedUrls = 0;
    let locksReleased = 0;
    let resourcesReleased = 0;
    const diagnostics: Diagnostic[] = [];

    for (const sessionId of res.sweptSessionIds) {
      const runtime = this.releaseRuntimeResources(sessionId);
      revokedUrls += runtime.revokedUrls;
      if (runtime.lockReleased) locksReleased += 1;
      resourcesReleased += runtime.resourcesReleased;
      this.sessions.delete(sessionId);
      diagnostics.push(createLifecycleDiagnostic("session-expired", "info"));
    }

    return {
      sweptSessionIds: res.sweptSessionIds,
      remainingSessionIds: res.remainingSessionIds,
      revokedUrls,
      locksReleased,
      resourcesReleased,
      diagnostics,
    };
  }
}
