import { expect, test } from "vitest";
import {
  DEFAULT_INACTIVITY_EXPIRY_MS,
  SessionLifecycleManager,
  createLifecycleDiagnostic,
} from "../../src/application";
import type {
  CaptureState,
  LifecycleStoragePort,
  SessionState,
} from "../../src/application";

function createFakeStorage() {
  const sessions = new Map<
    string,
    {
      ownerId: string;
      state: SessionState;
      jobState: CaptureState;
      updatedAt: number;
    }
  >();

  const port: LifecycleStoragePort = {
    async transitionSessionState({ sessionId, ownerId, nextState, now }) {
      const s = sessions.get(sessionId);
      if (!s || s.ownerId !== ownerId) throw new Error("unauthorized");
      s.state = nextState;
      s.updatedAt = now;
    },
    async transitionJobState({ sessionId, ownerId, nextState, now }) {
      const s = sessions.get(sessionId);
      if (!s || s.ownerId !== ownerId) throw new Error("unauthorized");
      s.jobState = nextState;
      s.updatedAt = now;
    },
    async deleteSession({ sessionId, ownerId, injectFault }) {
      const s = sessions.get(sessionId);
      if (!s) return { deleted: false, recordsRemoved: 0 };
      if (s.ownerId !== ownerId) throw new Error("unauthorized");
      if (injectFault) throw new Error(injectFault);
      sessions.delete(sessionId);
      return { deleted: true, recordsRemoved: 5 };
    },
    async sweepExpiredSessionsAtomic({ now, maxInactivityMs, busySessionIds }) {
      const sweptSessionIds: string[] = [];
      const remainingSessionIds: string[] = [];
      for (const [id, s] of Array.from(sessions.entries())) {
        const busy = busySessionIds?.has(id) ?? false;
        const inactive = now - s.updatedAt;
        if (!busy && (s.state === "closing" || inactive >= maxInactivityMs)) {
          sessions.delete(id);
          sweptSessionIds.push(id);
        } else {
          remainingSessionIds.push(id);
        }
      }
      return { sweptSessionIds, remainingSessionIds };
    },
  };

  return { sessions, port };
}

test("propagates cancellation via AbortController, releases tracked URLs/locks/resources, and is idempotent", async () => {
  const { sessions, port } = createFakeStorage();
  sessions.set("sess-1", {
    ownerId: "owner-1",
    state: "active",
    jobState: "capturing",
    updatedAt: 1000,
  });
  sessions.set("sess-other", {
    ownerId: "owner-2",
    state: "active",
    jobState: "ready",
    updatedAt: 1000,
  });

  const revoked: string[] = [];
  let workerTerminated = 0;
  const manager = new SessionLifecycleManager({
    storage: port,
    revokeUrl: (u) => revoked.push(u),
    now: () => 2000,
  });

  const signal = manager.registerSession({
    sessionId: "sess-1",
    ownerId: "owner-1",
    jobId: "job-1",
    tabId: 10,
  });
  manager.trackObjectUrl("sess-1", "blob:chrome-extension://id/tmp-1");
  manager.registerResource("sess-1", () => {
    workerTerminated += 1;
  });

  expect(signal.aborted).toBe(false);
  expect(manager.hasTabLock(10)).toBe(true);

  const first = await manager.cancelSession({
    sessionId: "sess-1",
    ownerId: "owner-1",
    jobId: "job-1",
  });
  expect(first.ok).toBe(true);
  expect(first.status).toBe("cleaned");
  expect(signal.aborted).toBe(true);
  expect(revoked).toEqual(["blob:chrome-extension://id/tmp-1"]);
  expect(workerTerminated).toBe(1);
  expect(manager.hasTabLock(10)).toBe(false);
  expect(sessions.has("sess-1")).toBe(false);
  expect(sessions.has("sess-other")).toBe(true);

  // Repeated cleanup is idempotent.
  const second = await manager.cleanupSession({
    sessionId: "sess-1",
    ownerId: "owner-1",
  });
  expect(second.ok).toBe(true);
  expect(second.status).toBe("already-cleaned");
  expect(second.recordsRemoved).toBe(0);
});

test("reports retry-required truthfully on interrupted cleanup and recovers safely on retry", async () => {
  const { sessions, port } = createFakeStorage();
  sessions.set("sess-fail", {
    ownerId: "owner-1",
    state: "active",
    jobState: "capturing",
    updatedAt: 1000,
  });

  const manager = new SessionLifecycleManager({
    storage: port,
    revokeUrl: () => {},
    now: () => 2000,
  });
  manager.registerSession({
    sessionId: "sess-fail",
    ownerId: "owner-1",
    jobId: "job-fail",
    tabId: 11,
  });

  const failed = await manager.failAndCleanupSession({
    sessionId: "sess-fail",
    ownerId: "owner-1",
    jobId: "job-fail",
    injectDeleteFault: "AbortError",
  });
  expect(failed.ok).toBe(false);
  expect(failed.status).toBe("retry-required");
  expect(failed.diagnostics.some((d) => d.code === "cleanup-failed")).toBe(
    true,
  );
  // Session remains in storage in durable closing state until retry succeeds.
  expect(sessions.get("sess-fail")?.state).toBe("closing");

  const recovered = await manager.cleanupSession({
    sessionId: "sess-fail",
    ownerId: "owner-1",
  });
  expect(recovered.ok).toBe(true);
  expect(recovered.status).toBe("cleaned");
  expect(sessions.has("sess-fail")).toBe(false);
});

test("handles source-tab loss and navigation with typed restoration outcomes and privacy-safe diagnostics", async () => {
  const { sessions, port } = createFakeStorage();
  sessions.set("sess-nav", {
    ownerId: "owner-1",
    state: "active",
    jobState: "capturing",
    updatedAt: 1000,
  });

  const manager = new SessionLifecycleManager({
    storage: port,
    revokeUrl: () => {},
    now: () => 3000,
  });
  manager.registerSession({
    sessionId: "sess-nav",
    ownerId: "owner-1",
    jobId: "job-nav",
    tabId: 12,
  });

  const outcome = await manager.handleSourceTabLoss({
    sessionId: "sess-nav",
    ownerId: "owner-1",
    jobId: "job-nav",
    reason: "source-navigated",
  });
  expect(outcome.restoration).toEqual({
    status: "unavailable",
    reason: "source-tab-navigated",
  });
  expect(outcome.cleanup.ok).toBe(true);
  expect(outcome.diagnostics.map((d) => d.code)).toContain(
    "source-tab-navigated",
  );
  expect(outcome.diagnostics.map((d) => d.code)).toContain(
    "restoration-unavailable",
  );

  // Diagnostic builder never exposes raw secrets or URLs.
  const diag = createLifecycleDiagnostic("storage-failure", "error");
  expect(diag.message).not.toMatch(/https?:\/\//u);
});

test("evaluates provisional 24-hour expiry before, at, and after threshold while protecting busy sessions", async () => {
  const { sessions, port } = createFakeStorage();
  const base = 1_000_000;
  sessions.set("sess-idle", {
    ownerId: "owner-1",
    state: "active",
    jobState: "ready",
    updatedAt: base,
  });
  sessions.set("sess-busy", {
    ownerId: "owner-2",
    state: "active",
    jobState: "capturing",
    updatedAt: base,
  });

  let clock = base + DEFAULT_INACTIVITY_EXPIRY_MS - 1;
  const manager = new SessionLifecycleManager({
    storage: port,
    revokeUrl: () => {},
    now: () => clock,
  });
  manager.registerSession({
    sessionId: "sess-idle",
    ownerId: "owner-1",
    jobId: "job-idle",
    tabId: 20,
  });
  manager.registerSession({
    sessionId: "sess-busy",
    ownerId: "owner-2",
    jobId: "job-busy",
    tabId: 21,
  });
  manager.beginWork("sess-busy");

  // 1 ms before 24h threshold: neither swept.
  const before = await manager.sweepExpiredSessions();
  expect(before.sweptSessionIds).toEqual([]);
  expect(before.remainingSessionIds.sort()).toEqual(["sess-busy", "sess-idle"]);

  // Exactly at 24h threshold: idle swept, busy protected.
  clock = base + DEFAULT_INACTIVITY_EXPIRY_MS;
  const atThreshold = await manager.sweepExpiredSessions();
  expect(atThreshold.sweptSessionIds).toEqual(["sess-idle"]);
  expect(atThreshold.remainingSessionIds).toEqual(["sess-busy"]);
  expect(manager.hasTabLock(20)).toBe(false);
  expect(manager.hasTabLock(21)).toBe(true);

  // Repeated sweep is safe and idempotent.
  const repeat = await manager.sweepExpiredSessions();
  expect(repeat.sweptSessionIds).toEqual([]);

  // After work completes and past threshold: busy session now eligible.
  manager.endWork("sess-busy");
  clock = base + DEFAULT_INACTIVITY_EXPIRY_MS + 1;
  const after = await manager.sweepExpiredSessions();
  expect(after.sweptSessionIds).toEqual(["sess-busy"]);
  expect(manager.hasTabLock(21)).toBe(false);
});
