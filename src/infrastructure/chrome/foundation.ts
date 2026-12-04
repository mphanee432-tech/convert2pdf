import { browser } from "wxt/browser";
import type { Browser } from "wxt/browser";
import {
  checkMessageBounds,
  extensionMessageSchema,
  isAllowedMessageSender,
  SessionLifecycleManager,
  validateExtensionMessage,
} from "../../application";
import type {
  ExpectedJobContext,
  TrustedSenderContext,
} from "../../application";
import { safeHttpUrl } from "../../poc-01/udm";
import {
  NativeDocumentStore,
  openPersistentDocumentReader,
  StorageError,
} from "../storage";

const rejected = (code: string) => ({ ok: false as const, code });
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
  let recovery: Promise<void> | undefined;
  let queue = Promise.resolve();
  let pendingMessages = 0;

  async function sweep() {
    const outcome = await lifecycle.sweepExpiredSessions();
    if (active && outcome.sweptSessionIds.includes(active.sessionId))
      active = undefined;
  }

  async function recover() {
    await store.open();
    await sweep();
    for await (const session of store.ownedSessions(ownerId)) {
      const record = await store.getSessionJob(session.sessionId, ownerId);
      if (
        session.state === "active" &&
        (record?.job.captureState === "ready" ||
          record?.job.captureState === "incomplete")
      )
        continue;
      const outcome = await lifecycle.cancelSession({
        sessionId: session.sessionId,
        ownerId,
        jobId: record?.job.jobId,
      });
      if (!outcome.ok) throw new Error("Recovery cleanup requires retry.");
    }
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
    if (outcome.cleanup.ok) active = undefined;
  }

  async function dispatch(raw: unknown, sender: TrustedSenderContext) {
    // The listener has already checked the structural budget before queueing.
    const parsed = extensionMessageSchema.safeParse(raw);
    if (!parsed.success) return rejected("malformed-message");
    const request = parsed.data;
    if (!isAllowedMessageSender(request.type, sender.role))
      return rejected("unauthorized-sender-role");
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
      request.type === "capture:chunk" &&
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
    if (!validated.ok) return rejected(validated.code);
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
      lifecycle.registerSession({
        sessionId,
        ownerId,
        jobId: message.jobId,
        tabId: active.tabId,
      });
      return { ...accepted, sourceDocumentId: source.documentId };
    }

    const signal = lifecycle.getSignal(sessionId);
    const context = { sessionId, ownerId, now, signal };
    lifecycle.beginWork(sessionId);
    try {
      switch (message.type) {
        case "capture:chunk":
          return {
            ...accepted,
            ack: await store.appendChunkAtomic({ ...message, ...context }),
          };
        case "capture:asset": {
          const bytes = Uint8Array.from(atob(message.base64), (character) =>
            character.charCodeAt(0),
          );
          const blob = new Blob([bytes], { type: message.ref.mime });
          return {
            ...accepted,
            asset: await store.storeAsset({ ...message, ...context, blob }),
          };
        }
        case "capture:complete": {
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
          active = undefined;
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
          if (active?.sessionId === sessionId) active = undefined;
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
    if (!checkMessageBounds(message) || pendingMessages >= 32) {
      respond(rejected("message-budget-exceeded"));
      return;
    }
    pendingMessages++;
    void enqueue(() => dispatch(message, sender))
      .then(respond, (error: unknown) => {
        respond(
          rejected(
            error instanceof StorageError ? error.code : "operation-failed",
          ),
        );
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
