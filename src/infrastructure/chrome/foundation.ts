import { browser } from "wxt/browser";
import type { Browser } from "wxt/browser";
import {
  ChunkTransferAssembler,
  diagnoseMessageBoundsViolation,
  extensionMessageSchema,
  isAllowedMessageSender,
  SessionLifecycleManager,
  summarizeValidationFailure,
  validateExtensionMessage,
} from "../../application";
import type {
  ExpectedJobContext,
  TrustedSenderContext,
} from "../../application";
import type { AssetReference } from "../../document";
import { safeHttpUrl } from "../../poc-01/udm";

const MAX_ASSET_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_ASSET_BYTES = 25 * 1024 * 1024;

type PendingAssetTransfer = {
  sessionId: string;
  documentId: string;
  ref: AssetReference;
  totalParts: number;
  nextPart: number;
  parts: Uint8Array[];
  receivedBytes: number;
};
import {
  NativeDocumentStore,
  openPersistentDocumentReader,
  StorageError,
} from "../storage";

const rejected = (code: string, detail?: string) =>
  detail ? { ok: false as const, code, detail } : { ok: false as const, code };
const accepted = { ok: true as const };

export function senderContext(
  sender: Browser.runtime.MessageSender,
  extensionId: string,
): TrustedSenderContext | undefined {
  if (sender.id !== extensionId) return;
  const origin = "chrome-extension://" + extensionId;
  if (
    sender.url === origin + "/popup.html" &&
    sender.origin === origin &&
    !sender.tab &&
    sender.frameId === undefined
  ) {
    return { extensionId: sender.id, role: "extension-ui" };
  }
  if (
    sender.url &&
    (sender.origin === origin || sender.origin === undefined) &&
    (sender.frameId === 0 || sender.frameId === undefined)
  ) {
    try {
      const parsed = new URL(sender.url);
      if (
        parsed.protocol === "chrome-extension:" &&
        parsed.host === extensionId &&
        parsed.pathname === "/print-preview.html"
      ) {
        return { extensionId: sender.id, role: "extension-preview" };
      }
    } catch {
      // fall through
    }
  }
  if (
    sender.documentLifecycle !== "active" ||
    !sender.url ||
    !safeHttpUrl(sender.url) ||
    sender.tab?.id === undefined ||
    sender.frameId === undefined ||
    !sender.documentId ||
    sender.origin !== new URL(sender.url).origin
  )
    return;
  return {
    extensionId: sender.id,
    role: "content-script",
    tabId: sender.tab.id,
    frameId: sender.frameId,
    documentId: sender.documentId,
    originUrl: sender.origin,
  };
}

export function registerFoundation(): void {
  const store = new NativeDocumentStore();
  const lifecycle = new SessionLifecycleManager({ storage: store });
  const ownerId = browser.runtime.id;
  let active:
    { sessionId: string; tabId: number; documentId: string } | undefined;
  let activeProgress:
    | {
        traversalPhase?: "positioning" | "extracting";
        capturedUnits: number;
        chunksPersisted: number;
        tabHidden?: boolean;
        elapsedMs: number;
      }
    | undefined;
  let lastFailure:
    { sessionId: string; code: string; message: string } | undefined;
  let lastDiagnosticTrace: { sessionId: string; trace: unknown } | undefined;

  function setLastDiagnosticTrace(
    entry: { sessionId: string; trace: unknown } | undefined,
  ) {
    lastDiagnosticTrace = entry;
    (globalThis as Record<string, unknown>).__gptToPdfLastTrace =
      entry?.trace ?? null;
  }

  function recordRejection(code: string, detail?: string) {
    (globalThis as Record<string, unknown>).__gptToPdfLastValidationError = {
      code,
      ...(detail ? { detail } : {}),
      atMs: Date.now(),
    };
  }

  function setBadge(state: "active" | "ready" | "attention" | "clear") {
    try {
      const text =
        state === "active"
          ? "..."
          : state === "ready"
            ? "OK"
            : state === "attention"
              ? "!"
              : "";
      void browser.action.setBadgeText({ text }).catch(() => undefined);
    } catch {
      // Best-effort badge update.
    }
  }
  let recovery: Promise<void> | undefined;
  let queue = Promise.resolve();
  let pendingMessages = 0;
  const pendingAssets = new Map<string, PendingAssetTransfer>();
  const pendingChunks = new ChunkTransferAssembler();
  const sessionAssetBytes = new Map<string, number>();

  function clearSessionTransfers(sessionId: string) {
    for (const [key, entry] of pendingAssets) {
      if (entry.sessionId === sessionId) pendingAssets.delete(key);
    }
    pendingChunks.clearSession(sessionId);
    sessionAssetBytes.delete(sessionId);
  }

  function hasPendingAssets(sessionId: string): boolean {
    for (const entry of pendingAssets.values()) {
      if (entry.sessionId === sessionId) return true;
    }
    return false;
  }

  async function sweep() {
    const outcome = await lifecycle.sweepExpiredSessions();
    for (const sweptId of outcome.sweptSessionIds) {
      clearSessionTransfers(sweptId);
    }
    if (
      lastDiagnosticTrace &&
      outcome.sweptSessionIds.includes(lastDiagnosticTrace.sessionId)
    ) {
      setLastDiagnosticTrace(undefined);
    }
    if (active && outcome.sweptSessionIds.includes(active.sessionId)) {
      active = undefined;
      activeProgress = undefined;
      setBadge("clear");
    } else if (outcome.sweptSessionIds.length > 0 && !active) {
      setBadge("clear");
    }
  }

  async function recover() {
    await store.open();
    await sweep();
    let hasReady = false;
    let hasIncomplete = false;
    for await (const session of store.ownedSessions(ownerId)) {
      const record = await store.getSessionJob(session.sessionId, ownerId);
      if (
        session.state === "active" &&
        (record?.job.captureState === "ready" ||
          record?.job.captureState === "incomplete")
      ) {
        if (record.job.captureState === "ready") hasReady = true;
        else hasIncomplete = true;
        continue;
      }
      const outcome = await lifecycle.cancelSession({
        sessionId: session.sessionId,
        ownerId,
        jobId: record?.job.jobId,
      });
      if (!outcome.ok) throw new Error("Recovery cleanup requires retry.");
    }
    setBadge(hasReady ? "ready" : hasIncomplete ? "attention" : "clear");
  }

  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = queue.then(async () => {
      recovery ??= recover().catch((error: unknown) => {
        recovery = undefined;
        throw error;
      });
      await recovery;
      return operation();
    });
    queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  async function probe(tabId: number) {
    try {
      const [result] = await browser.scripting.executeScript({
        target: { tabId },
        func: () => location.href,
        injectImmediately: true,
      });
      if (
        result?.frameId === 0 &&
        result.documentId &&
        result.result &&
        safeHttpUrl(result.result)
      ) {
        return { documentId: result.documentId, url: result.result };
      }
    } catch {
      // The document may have changed or the activeTab grant may have expired.
    }
  }

  async function sourceLost(
    tabId: number,
    reason: "source-closed" | "source-navigated",
  ) {
    if (active?.tabId !== tabId) return;
    if (
      reason === "source-navigated" &&
      (await probe(tabId))?.documentId === active.documentId
    )
      return;
    const sessionId = active.sessionId;
    const outcome = await lifecycle.handleSourceTabLoss({
      sessionId,
      ownerId,
      reason,
    });
    if (outcome.cleanup.ok) {
      clearSessionTransfers(sessionId);
      lastFailure = {
        sessionId,
        code: reason,
        message:
          reason === "source-closed"
            ? "Source tab closed during capture."
            : "Source tab navigated away during capture.",
      };
      active = undefined;
      activeProgress = undefined;
      setBadge("attention");
    }
  }

  async function launchChatGPTCapture(params: {
    tabId: number;
    sessionId: string;
    jobId: string;
    documentId: string;
    scope: "entire" | "main" | "selection" | "messages";
    selectedMessageIndices?: number[];
  }) {
    try {
      await browser.scripting.executeScript({
        target: { tabId: params.tabId, frameIds: [0] },
        world: "ISOLATED",
        func: (job: {
          sessionId: string;
          jobId: string;
          documentId: string;
          scope: "entire" | "main" | "selection" | "messages";
          selectedMessageIndices?: number[];
        }) => {
          (globalThis as Record<string, unknown>).__gptToPdfJob = job;
        },
        args: [
          {
            sessionId: params.sessionId,
            jobId: params.jobId,
            documentId: params.documentId,
            scope: params.scope,
            ...(params.selectedMessageIndices
              ? { selectedMessageIndices: params.selectedMessageIndices }
              : {}),
          },
        ],
      });
      await browser.scripting.executeScript({
        target: { tabId: params.tabId, frameIds: [0] },
        world: "ISOLATED",
        files: ["/chatgpt-capture.js"],
      });
    } catch {
      runEvent(async () => {
        if (active?.sessionId !== params.sessionId) return;
        const cleanup = await lifecycle.cleanupSession({
          sessionId: params.sessionId,
          ownerId,
          jobId: params.jobId,
          terminalJobState: "failed",
        });
        if (cleanup.ok) {
          lastFailure = {
            sessionId: params.sessionId,
            code: "injection-failed",
            message: "Active tab cannot be captured.",
          };
          active = undefined;
          activeProgress = undefined;
          setBadge("attention");
        }
      });
    }
  }

  async function dispatch(raw: unknown, sender: TrustedSenderContext) {
    // The listener has already checked the structural budget before queueing.
    const parsed = extensionMessageSchema.safeParse(raw);
    if (!parsed.success) {
      const detail = summarizeValidationFailure({
        stage: "initial-parse",
        rawMessageType:
          typeof raw === "object" && raw !== null && "type" in raw
            ? (raw as { type?: unknown }).type
            : undefined,
        kind: "schema-validation",
        issues: parsed.error.issues,
      });
      recordRejection("malformed-message", detail);
      return rejected("malformed-message", detail);
    }
    const request = parsed.data;
    if (!isAllowedMessageSender(request.type, sender.role))
      return rejected("unauthorized-sender-role");
    if (request.type === "capture:status") {
      await sweep();
      if (active) {
        const current = await store.getSessionJob(active.sessionId, ownerId);
        if (current) {
          return {
            ...accepted,
            status: "active" as const,
            sessionId: current.session.sessionId,
            jobId: current.job.jobId,
            documentId: current.job.documentId,
            captureState: current.job.captureState,
            scope: current.job.source?.scope,
            ...(activeProgress ? { progress: activeProgress } : {}),
          };
        }
      }
      const targetId = request.sessionId;
      let finalized:
        | {
            session: { sessionId: string; updatedAt: number };
            job: {
              jobId: string;
              documentId: string;
              captureState: string;
              source?: { scope: "entire" | "main" | "selection" | "messages" };
            };
          }
        | undefined;
      if (targetId) {
        const found = await store.getSessionJob(targetId, ownerId);
        if (
          found &&
          found.session.state === "active" &&
          (found.job.captureState === "ready" ||
            found.job.captureState === "incomplete")
        ) {
          finalized = found;
        }
      } else {
        for await (const session of store.ownedSessions(ownerId)) {
          if (session.state !== "active") continue;
          const found = await store.getSessionJob(session.sessionId, ownerId);
          if (
            found &&
            (found.job.captureState === "ready" ||
              found.job.captureState === "incomplete") &&
            (!finalized ||
              found.session.updatedAt > finalized.session.updatedAt)
          ) {
            finalized = found;
          }
        }
      }
      if (finalized) {
        let stopReason: string | undefined;
        let coverage: string | undefined;
        let diagnosticsSummary:
          { code: string; message: string; severity: string }[] | undefined;
        try {
          const reader = await openPersistentDocumentReader(store, {
            sessionId: finalized.session.sessionId,
            ownerId,
            documentId: finalized.job.documentId,
          });
          stopReason = reader.header.stopReason;
          coverage = reader.header.coverage;
          if (reader.diagnostics.length > 0) {
            const seen = new Set<string>();
            const bounded: {
              code: string;
              message: string;
              severity: string;
            }[] = [];
            for (const diag of reader.diagnostics) {
              const key = `${diag.code}:${diag.message}`;
              if (seen.has(key)) continue;
              seen.add(key);
              bounded.push({
                code: diag.code,
                message: diag.message,
                severity: diag.severity,
              });
              if (bounded.length >= 32) break;
            }
            diagnosticsSummary = bounded;
          }
        } catch {
          // Header lookup is best-effort for UI status display.
        }
        return {
          ...accepted,
          status: "finalized" as const,
          sessionId: finalized.session.sessionId,
          jobId: finalized.job.jobId,
          documentId: finalized.job.documentId,
          captureState: finalized.job.captureState,
          scope: finalized.job.source?.scope,
          ...(stopReason ? { stopReason } : {}),
          ...(coverage ? { coverage } : {}),
          ...(diagnosticsSummary ? { diagnostics: diagnosticsSummary } : {}),
        };
      }
      if (lastFailure && (!targetId || lastFailure.sessionId === targetId)) {
        return {
          ...accepted,
          status: "failed" as const,
          sessionId: lastFailure.sessionId,
          code: lastFailure.code,
          message: lastFailure.message,
        };
      }
      return { ...accepted, status: "idle" as const };
    }
    if (request.type === "capture:trace") {
      await sweep();
      const matched =
        lastDiagnosticTrace &&
        (!request.sessionId ||
          lastDiagnosticTrace.sessionId === request.sessionId)
          ? lastDiagnosticTrace.trace
          : null;
      if (request.clear) {
        setLastDiagnosticTrace(undefined);
      }
      return {
        ...accepted,
        trace: matched,
      };
    }
    const { sessionId } = request;
    if (
      (request.type === "capture:start" || request.type === "document:read") &&
      sender.role === "extension-ui"
    )
      await sweep();
    const record = await store.getSessionJob(sessionId, ownerId);
    if (request.type !== "capture:start" && !record)
      return rejected("session-mismatch");

    const expected: ExpectedJobContext = {
      extensionId: ownerId,
      sessionId: record?.session.sessionId ?? sessionId,
      sessionState: record?.session.state ?? "active",
      jobId: record?.job.jobId,
      documentId: record?.job.documentId,
      captureState: record?.job.captureState,
      sourceTabId: record?.job.source?.tabId,
      sourceFrameId: 0,
      sourceDocumentId: record?.job.source?.documentId,
      sourceUrl: record?.job.source?.origin,
    };
    // A bound document is required for all content ingress, including compatibility records.
    if (sender.role === "content-script" && !record?.job.source)
      return rejected("unbound-source");
    if (
      (request.type === "capture:chunk" ||
        request.type === "capture:chunk-part") &&
      record &&
      sender.role === "content-script"
    ) {
      const checkpoint = await store.getCheckpoint({
        sessionId,
        ownerId,
        documentId: record.job.documentId,
      });
      expected.lastValidatedSequence = checkpoint.lastSequence;
      expected.lastValidatedDigest = checkpoint.lastChunkDigest;
    }
    const validated = validateExtensionMessage(raw, sender, expected);
    if (!validated.ok) {
      return rejected(validated.code);
    }
    const message = validated.message;
    const now = Date.now();

    if (message.type === "capture:start") {
      if (record || active || lifecycle.hasTabLock(message.targetTabId))
        return rejected("capture-already-active");
      const [tab] = await browser.tabs.query({
        active: true,
        lastFocusedWindow: true,
      });
      if (tab?.id !== message.targetTabId) return rejected("tab-mismatch");
      const source = await probe(message.targetTabId);
      if (!source || source.url !== message.sourceUrl)
        return rejected("source-url-mismatch");
      const [current] = await browser.tabs.query({
        active: true,
        lastFocusedWindow: true,
      });
      if (current?.id !== tab.id || current.pendingUrl)
        return rejected("source-document-mismatch");
      await store.createSessionAndJob({
        ...message,
        ownerId,
        now,
        source: {
          documentId: source.documentId,
          tabId: message.targetTabId,
          origin: new URL(source.url).origin,
          scope: message.scope,
        },
      });
      active = {
        sessionId,
        tabId: message.targetTabId,
        documentId: source.documentId,
      };
      activeProgress = {
        traversalPhase: "positioning",
        capturedUnits: 0,
        chunksPersisted: 0,
        tabHidden: false,
        elapsedMs: 0,
      };
      setBadge("active");
      lifecycle.registerSession({
        sessionId,
        ownerId,
        jobId: message.jobId,
        tabId: active.tabId,
      });
      lastFailure = undefined;
      setLastDiagnosticTrace(undefined);
      if (message.adapter === "chatgpt") {
        void launchChatGPTCapture({
          tabId: active.tabId,
          sessionId,
          jobId: message.jobId,
          documentId: message.documentId,
          scope: message.scope,
          ...(message.selectedMessageIndices
            ? { selectedMessageIndices: message.selectedMessageIndices }
            : {}),
        });
      }
      return { ...accepted, sourceDocumentId: source.documentId };
    }

    const signal = lifecycle.getSignal(sessionId);
    const context = { sessionId, ownerId, now, signal };
    lifecycle.beginWork(sessionId);
    try {
      switch (message.type) {
        case "capture:chunk": {
          const ack = await store.appendChunkAtomic({ ...message, ...context });
          if (active?.sessionId === sessionId) {
            const persisted = message.sequence + 1;
            activeProgress = {
              traversalPhase: "extracting",
              capturedUnits: Math.max(
                activeProgress?.capturedUnits ?? 0,
                persisted,
              ),
              chunksPersisted: persisted,
              ...(activeProgress?.tabHidden !== undefined
                ? { tabHidden: activeProgress.tabHidden }
                : {}),
              elapsedMs: activeProgress?.elapsedMs ?? 0,
            };
          }
          return {
            ...accepted,
            ack,
          };
        }
        case "capture:chunk-part": {
          if (active?.sessionId !== sessionId) {
            return rejected("capture-not-active");
          }
          const step = await pendingChunks.receive(message);
          if (!step.ok) {
            recordRejection(step.code, step.detail);
            return rejected(step.code, step.detail);
          }
          if (!step.complete) {
            return { ...accepted, staged: true, partIndex: step.partIndex };
          }
          const ack = await store.appendChunkAtomic({
            ...context,
            jobId: message.jobId,
            documentId: message.documentId,
            sequence: message.sequence,
            chunk: step.chunk,
          });
          if (active?.sessionId === sessionId) {
            const persisted = message.sequence + 1;
            activeProgress = {
              traversalPhase: "extracting",
              capturedUnits: Math.max(
                activeProgress?.capturedUnits ?? 0,
                persisted,
              ),
              chunksPersisted: persisted,
              ...(activeProgress?.tabHidden !== undefined
                ? { tabHidden: activeProgress.tabHidden }
                : {}),
              elapsedMs: activeProgress?.elapsedMs ?? 0,
            };
          }
          return {
            ...accepted,
            ack,
          };
        }
        case "capture:progress": {
          if (active?.sessionId !== sessionId) {
            return rejected("capture-not-active");
          }
          activeProgress = {
            ...(message.traversalPhase
              ? { traversalPhase: message.traversalPhase }
              : activeProgress?.traversalPhase
                ? { traversalPhase: activeProgress.traversalPhase }
                : {}),
            capturedUnits: message.progress.capturedUnits,
            chunksPersisted: message.progress.chunksPersisted,
            ...(message.tabHidden !== undefined
              ? { tabHidden: message.tabHidden }
              : {}),
            elapsedMs: message.progress.elapsedMs,
          };
          await store.touchSessionActivity(context);
          return accepted;
        }
        case "capture:trace-store": {
          if (active?.sessionId !== sessionId) {
            return rejected("capture-not-active");
          }
          try {
            const parsedTrace: unknown = JSON.parse(message.traceJson);
            if (
              typeof parsedTrace !== "object" ||
              parsedTrace === null ||
              Array.isArray(parsedTrace)
            ) {
              return rejected("malformed-message");
            }
            setLastDiagnosticTrace({ sessionId, trace: parsedTrace });
            return accepted;
          } catch {
            return rejected("malformed-message");
          }
        }
        case "capture:asset": {
          if (message.ref.bytes > MAX_ASSET_BYTES) {
            return rejected("asset-size-limit");
          }
          const hasPart = message.partIndex !== undefined;
          const hasTotal = message.totalParts !== undefined;
          if (hasPart !== hasTotal) {
            return rejected("invalid-asset-segment");
          }
          const partIndex = message.partIndex ?? 0;
          const totalParts = message.totalParts ?? 1;
          if (partIndex >= totalParts) {
            return rejected("invalid-asset-segment");
          }

          const bytes = Uint8Array.from(atob(message.base64), (character) =>
            character.charCodeAt(0),
          );
          const currentTotal = sessionAssetBytes.get(sessionId) ?? 0;

          if (totalParts === 1) {
            if (currentTotal + bytes.length > MAX_TOTAL_ASSET_BYTES) {
              return rejected("asset-size-limit");
            }
            const blob = new Blob([bytes], { type: message.ref.mime });
            const asset = await store.storeAsset({
              ...message,
              ...context,
              blob,
            });
            sessionAssetBytes.set(sessionId, currentTotal + blob.size);
            return { ...accepted, asset };
          }

          const key = `${sessionId}:${message.documentId}:${message.ref.id}`;
          const existing = pendingAssets.get(key);
          if (partIndex === 0) {
            if (existing) {
              return rejected("duplicate-asset-segment");
            }
            if (currentTotal + message.ref.bytes > MAX_TOTAL_ASSET_BYTES) {
              return rejected("asset-size-limit");
            }
            if (bytes.length > message.ref.bytes) {
              return rejected("asset-integrity-mismatch");
            }
            pendingAssets.set(key, {
              sessionId,
              documentId: message.documentId,
              ref: message.ref,
              totalParts,
              nextPart: 1,
              parts: [bytes],
              receivedBytes: bytes.length,
            });
            return { ...accepted, staged: true, partIndex };
          }

          if (!existing) {
            return rejected("missing-asset-segment");
          }
          if (partIndex < existing.nextPart) {
            return rejected("duplicate-asset-segment");
          }
          if (partIndex > existing.nextPart) {
            return rejected("out-of-order-sequence");
          }
          if (
            existing.totalParts !== totalParts ||
            existing.ref.bytes !== message.ref.bytes ||
            existing.ref.mime !== message.ref.mime ||
            existing.ref.sha256 !== message.ref.sha256
          ) {
            pendingAssets.delete(key);
            return rejected("asset-integrity-mismatch");
          }
          if (
            existing.receivedBytes + bytes.length > existing.ref.bytes ||
            existing.receivedBytes + bytes.length > MAX_ASSET_BYTES
          ) {
            pendingAssets.delete(key);
            return rejected("asset-size-limit");
          }

          existing.parts.push(bytes);
          existing.nextPart += 1;
          existing.receivedBytes += bytes.length;

          if (partIndex < totalParts - 1) {
            return { ...accepted, staged: true, partIndex };
          }

          pendingAssets.delete(key);
          if (existing.receivedBytes !== existing.ref.bytes) {
            return rejected("asset-integrity-mismatch");
          }
          const blob = new Blob(existing.parts as BlobPart[], {
            type: existing.ref.mime,
          });
          const asset = await store.storeAsset({
            ...message,
            ...context,
            blob,
          });
          sessionAssetBytes.set(sessionId, currentTotal + blob.size);
          return { ...accepted, asset };
        }
        case "capture:complete": {
          if (hasPendingAssets(sessionId)) {
            return rejected("incomplete-asset-transfer");
          }
          if (
            message.header.source.scope !== record?.job.source?.scope ||
            (message.header.source.safeUrl &&
              new URL(message.header.source.safeUrl).origin !==
                record.job.source.origin)
          ) {
            return rejected("source-url-mismatch");
          }
          const tabId = record.job.source.tabId;
          await sourceLost(tabId, "source-navigated");
          if (active?.sessionId !== sessionId || signal?.aborted)
            return rejected("source-document-mismatch");
          const { header } = await store.finalizeDocument({
            ...message,
            ...context,
            targetState:
              message.header.coverage === "incomplete" ? "incomplete" : "ready",
          });
          lifecycle.releaseCaptureLock(tabId, sessionId);
          clearSessionTransfers(sessionId);
          active = undefined;
          activeProgress = undefined;
          setBadge(
            message.header.coverage === "incomplete" ? "attention" : "ready",
          );
          return { ...accepted, header, restoration: message.restoration };
        }
        case "capture:cancel":
        case "capture:fail":
        case "session:end": {
          if (
            message.type === "capture:fail" &&
            active?.sessionId !== sessionId
          )
            return rejected("capture-not-active");
          const cleanup = await lifecycle.cleanupSession({
            sessionId,
            ownerId,
            jobId: record?.job.jobId,
            terminalJobState:
              message.type === "capture:fail" ? "failed" : "cancelled",
          });
          if (!cleanup.ok) return rejected(cleanup.status);
          clearSessionTransfers(sessionId);
          if (message.type === "capture:fail") {
            lastFailure = {
              sessionId,
              code: message.code,
              message: message.message,
            };
            setBadge("attention");
          } else {
            if (lastFailure?.sessionId === sessionId) {
              lastFailure = undefined;
            }
            if (lastDiagnosticTrace?.sessionId === sessionId) {
              setLastDiagnosticTrace(undefined);
            }
            setBadge("clear");
          }
          if (active?.sessionId === sessionId) {
            active = undefined;
            activeProgress = undefined;
          }
          return accepted;
        }
        case "document:read": {
          const reader = await openPersistentDocumentReader(store, {
            ...context,
            documentId: message.documentId,
          });
          await store.touchSessionActivity(context);
          if (message.assetId) {
            const blob = await reader.getAsset(message.assetId);
            if (!blob) return rejected("asset-not-found");
            if (blob.size > 96 * 1024)
              return rejected("asset-response-too-large");
            return {
              ...accepted,
              mime: blob.type,
              bytes: Array.from(new Uint8Array(await blob.arrayBuffer())),
            };
          }
          let index = 0;
          for await (const block of reader.blocks()) {
            if (index++ !== (message.blockIndex ?? 0)) continue;
            return {
              ...accepted,
              header: reader.header,
              block,
            };
          }
          return { ...accepted, header: reader.header, end: true };
        }
        default:
          return rejected("unsupported-operation");
      }
    } finally {
      lifecycle.endWork(sessionId);
    }
  }

  browser.runtime.onMessage.addListener((message: unknown, from, respond) => {
    const sender = senderContext(from, ownerId);
    if (!sender) {
      respond(rejected("unauthorized-sender"));
      return;
    }
    const boundsViolation = diagnoseMessageBoundsViolation(message);
    if (boundsViolation !== null || pendingMessages >= 32) {
      respond(rejected("message-budget-exceeded"));
      return;
    }
    pendingMessages++;
    void enqueue(() => dispatch(message, sender))
      .then(respond, (error: unknown) => {
        const code =
          error instanceof StorageError ? error.code : "operation-failed";
        const detail = error instanceof StorageError ? error.detail : undefined;
        recordRejection(code, detail);
        respond(rejected(code, detail));
      })
      .finally(() => {
        pendingMessages--;
      });
    return true;
  });

  function runEvent(operation: () => Promise<unknown>) {
    void enqueue(operation).catch(() => undefined);
  }

  browser.runtime.onStartup.addListener(() => runEvent(sweep));
  browser.runtime.onInstalled.addListener(() => runEvent(sweep));
  browser.tabs.onRemoved.addListener((tabId) =>
    runEvent(() => sourceLost(tabId, "source-closed")),
  );
  browser.tabs.onReplaced.addListener((_addedTabId, removedTabId) =>
    runEvent(() => sourceLost(removedTabId, "source-closed")),
  );
  browser.tabs.onUpdated.addListener((tabId, update) => {
    if (update.status === "complete" || update.url !== undefined) {
      runEvent(() => sourceLost(tabId, "source-navigated"));
    }
  });
  runEvent(async () => undefined);
}
