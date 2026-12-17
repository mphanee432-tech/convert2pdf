import { browser } from "wxt/browser";
import { captureDynamicChatGPT } from "../src/adapters/chatgpt/dynamic";
import { buildTextSelectionSnapshot } from "../src/adapters/chatgpt/selection";
import { encodeChunkToSegments } from "../src/application/chunk-transfer";
import { checkMessageBounds } from "../src/application/messages";
import {
  boundDiagnostics,
  MAX_RETAINED_DIAGNOSTICS,
  type AssetReference,
  type Block,
  type CaptureScope,
} from "../src/document";
import { safeHttpUrl } from "../src/poc-01/udm";

type ChatGPTJobParams = {
  sessionId: string;
  jobId: string;
  documentId: string;
  scope: CaptureScope;
  selectedMessageIndices?: number[];
};

type SwResponse = { ok: boolean; code?: string; detail?: string };

// 90 KiB raw -> 120 KiB base64, strictly within extensionMessageSchema's 128 KiB base64 cap.
const ASSET_SEGMENT_BYTES = 90 * 1024;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

// Rejection codes indicating the session was already intentionally cancelled or ended in the SW.
const SW_CANCELLED_REJECTION_CODES: ReadonlySet<string> = new Set([
  "capture-not-active",
  "session-mismatch",
  "session-not-active",
  "cancelled",
]);

function normalizeRejectionCode(code: string | undefined): string {
  return code && /^[a-z0-9-]{2,64}$/u.test(code) ? code : "sw-rejected";
}

async function sendToSw(message: Record<string, unknown>): Promise<SwResponse> {
  try {
    const res = (await browser.runtime.sendMessage(message)) as
      SwResponse | undefined;
    return res ?? { ok: false, code: "no-response" };
  } catch {
    return { ok: false, code: "send-failed" };
  }
}

async function sendAssetToSw(
  job: ChatGPTJobParams,
  ref: AssetReference,
  blob: Blob,
): Promise<SwResponse> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.length <= ASSET_SEGMENT_BYTES) {
    return sendToSw({
      type: "capture:asset",
      sessionId: job.sessionId,
      jobId: job.jobId,
      documentId: job.documentId,
      ref,
      base64: bytesToBase64(bytes),
    });
  }
  const totalParts = Math.ceil(bytes.length / ASSET_SEGMENT_BYTES);
  for (let partIndex = 0; partIndex < totalParts; partIndex++) {
    const start = partIndex * ASSET_SEGMENT_BYTES;
    const slice = bytes.subarray(start, start + ASSET_SEGMENT_BYTES);
    const partAck = await sendToSw({
      type: "capture:asset",
      sessionId: job.sessionId,
      jobId: job.jobId,
      documentId: job.documentId,
      ref,
      base64: bytesToBase64(slice),
      partIndex,
      totalParts,
    });
    if (!partAck.ok) return partAck;
  }
  return { ok: true };
}

// ADR 076: Send normal capture:chunk when within MESSAGE_BOUNDS; otherwise
// stream bounded capture:chunk-part segments sequentially with SHA-256 verification.
async function sendChunkToSw(
  job: ChatGPTJobParams,
  sequence: number,
  block: Block,
): Promise<SwResponse> {
  const chunk = {
    chunkIndex: sequence,
    blocks: [block],
  };
  const directMsg = {
    type: "capture:chunk" as const,
    sessionId: job.sessionId,
    jobId: job.jobId,
    documentId: job.documentId,
    sequence,
    chunk,
  };
  if (checkMessageBounds(directMsg)) {
    return sendToSw(directMsg);
  }
  const encoded = await encodeChunkToSegments({
    sessionId: job.sessionId,
    jobId: job.jobId,
    documentId: job.documentId,
    sequence,
    chunk,
  });
  if (!encoded.ok) {
    return { ok: false, code: encoded.code };
  }
  let lastAck: SwResponse = { ok: false, code: "chunk-rejected" };
  for (const segment of encoded.segments) {
    lastAck = await sendToSw(segment);
    if (!lastAck.ok) return lastAck;
  }
  return lastAck;
}

async function runChatGPTJob(job: ChatGPTJobParams): Promise<void> {
  const fail = (code: string, message: string) =>
    sendToSw({
      type: "capture:fail",
      sessionId: job.sessionId,
      jobId: job.jobId,
      code,
      message,
    });

  try {
    if (job.scope === "selection") {
      const built = buildTextSelectionSnapshot({
        title: document.title || "Selected text",
        selectedText: window.getSelection()?.toString() ?? "",
        ...(safeHttpUrl(location.href) ? { safeUrl: location.href } : {}),
      });
      if (!built.snapshot) {
        await fail("empty-selection", "No text selected in the active tab.");
        return;
      }
      let finalSequence = -1;
      for (let i = 0; i < built.snapshot.blocks.length; i++) {
        const block = built.snapshot.blocks[i];
        if (!block) continue;
        const ack = await sendToSw({
          type: "capture:chunk",
          sessionId: job.sessionId,
          jobId: job.jobId,
          documentId: job.documentId,
          sequence: i,
          chunk: { chunkIndex: i, blocks: [block] },
        });
        if (!ack.ok) return;
        finalSequence = i;
      }
      if (finalSequence < 0) {
        await fail("empty-selection", "No text selected in the active tab.");
        return;
      }
      const boundedSelectionDiagnostics = boundDiagnostics(
        built.snapshot.diagnostics,
        MAX_RETAINED_DIAGNOSTICS,
      );
      const selectionCoverage = boundedSelectionDiagnostics.hasAnyOmission
        ? "incomplete"
        : built.snapshot.header.coverage;
      const completeAck = await sendToSw({
        type: "capture:complete",
        sessionId: job.sessionId,
        jobId: job.jobId,
        documentId: job.documentId,
        finalSequence,
        header: {
          schemaVersion: built.snapshot.header.schemaVersion,
          id: job.documentId,
          metadata: built.snapshot.header.metadata,
          source: {
            adapterId: built.snapshot.header.source.adapterId,
            scope: "selection",
            ...(safeHttpUrl(location.href) ? { safeUrl: location.href } : {}),
          },
          coverage: selectionCoverage,
          stopReason: built.snapshot.header.stopReason,
        },
        diagnostics: boundedSelectionDiagnostics.diagnostics,
        restoration: { status: "not-needed" },
      });
      if (!completeAck.ok) {
        await fail(
          "finalize-failed",
          `Capture could not be finalized (${completeAck.code ?? "error"}).`,
        );
      }
      return;
    }

    const selectedSet =
      job.scope === "messages"
        ? new Set(job.selectedMessageIndices ?? [])
        : undefined;
    let swRejected = false;
    let swRejectionCode: string | undefined;
    let swRejectionDetail: string | undefined;
    const ac = new AbortController();
    let heartbeatSequence = 0;
    let lastHeartbeatInfo: {
      traversalPhase: "positioning" | "extracting";
      capturedUnits: number;
      chunksPersisted: number;
      tabHidden: boolean;
      elapsedMs: number;
    } = {
      traversalPhase: "positioning",
      capturedUnits: 0,
      chunksPersisted: 0,
      tabHidden: document.visibilityState === "hidden",
      elapsedMs: 0,
    };
    const startedAt = performance.now();

    async function sendHeartbeat(info: typeof lastHeartbeatInfo) {
      if (ac.signal.aborted || swRejected) return;
      lastHeartbeatInfo = info;
      const ack = await sendToSw({
        type: "capture:progress",
        sessionId: job.sessionId,
        jobId: job.jobId,
        documentId: job.documentId,
        sequence: heartbeatSequence++,
        progress: {
          phase: "capturing",
          capturedUnits: info.capturedUnits,
          chunksValidated: info.capturedUnits,
          chunksPersisted: info.chunksPersisted,
          estimatedTotal: null,
          elapsedMs: info.elapsedMs,
          coverage: "unknown",
        },
        traversalPhase: info.traversalPhase,
        tabHidden: info.tabHidden,
      });
      if (!ack.ok && !ac.signal.aborted) {
        swRejected = true;
        swRejectionCode ??= ack.code ?? "sw-rejected";
        swRejectionDetail ??= ack.detail;
        ac.abort();
      }
    }

    const heartbeatTimer = window.setInterval(() => {
      if (ac.signal.aborted || swRejected) {
        window.clearInterval(heartbeatTimer);
        return;
      }
      const elapsedMs = Math.round(performance.now() - startedAt);
      void sendHeartbeat({
        ...lastHeartbeatInfo,
        tabHidden: document.visibilityState === "hidden",
        elapsedMs,
      });
    }, 10_000);

    let res;
    try {
      res = await captureDynamicChatGPT(document, {
        signal: ac.signal,
        documentId: job.documentId,
        scope: job.scope,
        trace: true,
        collectAssets: true,
        // Native <details> expansion disabled during live integration until verified non-destructive.
        allowDetailsExpansion: false,
        ...(selectedSet ? { selectedMessageIndices: selectedSet } : {}),
        onHeartbeat(info) {
          void sendHeartbeat(info);
        },
        async onPersistBlock(entry: {
          sequence: number;
          block: Block;
          assets: { ref: AssetReference; blob: Blob }[];
        }) {
          for (const { ref, blob } of entry.assets) {
            const assetAck = await sendAssetToSw(job, ref, blob);
            if (!assetAck.ok) {
              swRejected = true;
              swRejectionCode ??= assetAck.code ?? "asset-rejected";
              swRejectionDetail ??= assetAck.detail;
              ac.abort();
              throw new Error(assetAck.code ?? "asset-rejected");
            }
          }
          const chunkAck = await sendChunkToSw(
            job,
            entry.sequence,
            entry.block,
          );
          if (!chunkAck.ok) {
            swRejected = true;
            swRejectionCode ??= chunkAck.code ?? "chunk-rejected";
            swRejectionDetail ??= chunkAck.detail;
            ac.abort();
            throw new Error(chunkAck.code ?? "chunk-rejected");
          }
          lastHeartbeatInfo = {
            ...lastHeartbeatInfo,
            traversalPhase: "extracting",
            chunksPersisted: entry.sequence + 1,
            capturedUnits: Math.max(
              lastHeartbeatInfo.capturedUnits,
              entry.sequence + 1,
            ),
            tabHidden: document.visibilityState === "hidden",
            elapsedMs: Math.round(performance.now() - startedAt),
          };
        },
      });
    } finally {
      window.clearInterval(heartbeatTimer);
    }

    if (swRejected) {
      if (
        swRejectionCode &&
        !SW_CANCELLED_REJECTION_CODES.has(swRejectionCode)
      ) {
        const safeCode = normalizeRejectionCode(swRejectionCode);
        const safeDetail =
          swRejectionDetail && swRejectionDetail.length <= 100
            ? swRejectionDetail
            : swRejectionDetail?.slice(0, 100);
        await fail(
          safeCode,
          safeDetail
            ? `Capture stopped after background worker rejected progress or data (${safeCode}: ${safeDetail}).`
            : `Capture stopped after background worker rejected progress or data (${safeCode}).`,
        );
      }
      return;
    }
    if (res.reason === "cancelled") return;

    if (res.trace) {
      await sendToSw({
        type: "capture:trace-store",
        sessionId: job.sessionId,
        jobId: job.jobId,
        documentId: job.documentId,
        traceJson: JSON.stringify(res.trace),
      });
    }

    const fatalReasons = new Set([
      "cancelled",
      "source-lost",
      "ordering-conflict",
      "invalid-source",
      "capture-failed",
      "busy",
    ]);

    if (
      !res.header ||
      res.persistedCount === 0 ||
      fatalReasons.has(res.reason)
    ) {
      if (
        job.scope === "messages" &&
        res.header &&
        res.persistedCount === 0 &&
        !fatalReasons.has(res.reason)
      ) {
        await fail(
          "empty-selection",
          "No messages matched the selected filter.",
        );
        return;
      }
      const INVALID_SOURCE_DIAGNOSTIC_CODES = new Set([
        "conversation-boundary",
        "conversation-turns",
        "non-conversation",
        "document-title-required",
        "document-validation",
      ]);
      const invalidSourceCode = res.diagnostics.find(({ code }) =>
        INVALID_SOURCE_DIAGNOSTIC_CODES.has(code),
      )?.code;
      const reasonMap: Record<string, { code: string; message: string }> = {
        "invalid-source": {
          code: invalidSourceCode ?? "unsupported-page",
          message: invalidSourceCode
            ? `No supported ChatGPT conversation found on this page (${invalidSourceCode}).`
            : "No supported ChatGPT conversation found on this page.",
        },
        "missing-identity": {
          code: "missing-identity",
          message:
            "Capture stopped: visible messages are missing stable source identities.",
        },
        "ordering-conflict": {
          code: "ordering-conflict",
          message:
            res.diagnostics.find(({ code }) => code === "ordering-detail")
              ?.message ??
            "Capture stopped due to a message ordering conflict.",
        },
        "window-gap": {
          code: "window-gap",
          message:
            "Capture stopped: a gap occurred while traversing virtualized turns.",
        },
        "data-limit": {
          code: "data-limit",
          message:
            res.diagnostics.find(
              ({ code }) => code === "dynamic-limit" || code === "static-limit",
            )?.message ??
            "Capture stopped: conversation exceeded bounded limits.",
        },
        "time-limit": {
          code: "time-limit",
          message:
            res.diagnostics.find(({ code }) => code === "dynamic-limit")
              ?.message ?? "Capture stopped: traversal exceeded time limit.",
        },
        "step-limit": {
          code: "step-limit",
          message:
            res.diagnostics.find(({ code }) => code === "dynamic-limit")
              ?.message ?? "Capture stopped: traversal exceeded scroll limit.",
        },
        "loading-timeout": {
          code: "loading-timeout",
          message: "Capture stopped: page loading did not settle in time.",
        },
        "stream-timeout": {
          code: "stream-timeout",
          message: "Capture stopped: active response streaming timed out.",
        },
        "source-lost": {
          code: "source-lost",
          message: "Capture stopped: source conversation changed or closed.",
        },
        busy: {
          code: "busy",
          message: "A capture is already active for this document.",
        },
      };
      const failureDiagnostic = res.diagnostics.find(
        ({ code }) => code === res.failure?.code,
      );
      const mapped = failureDiagnostic ??
        reasonMap[res.reason] ?? {
          code: res.reason,
          message:
            res.diagnostics[0]?.message ??
            `Capture failed (${res.reason || "unknown"}).`,
        };
      await fail(mapped.code, mapped.message);
      return;
    }

    const boundedDynamicDiagnostics = boundDiagnostics(
      res.diagnostics,
      MAX_RETAINED_DIAGNOSTICS,
    );
    const dynamicCoverage = boundedDynamicDiagnostics.hasAnyOmission
      ? "incomplete"
      : res.coverage;
    const completeAck = await sendToSw({
      type: "capture:complete",
      sessionId: job.sessionId,
      jobId: job.jobId,
      documentId: job.documentId,
      finalSequence: res.persistedCount - 1,
      header: {
        schemaVersion: res.header.schemaVersion,
        id: job.documentId,
        metadata: res.header.metadata,
        source: {
          adapterId: res.header.source.adapterId,
          scope: job.scope,
          ...(safeHttpUrl(location.href) ? { safeUrl: location.href } : {}),
        },
        coverage: dynamicCoverage,
        stopReason: res.reason,
      },
      diagnostics: boundedDynamicDiagnostics.diagnostics,
      restoration: { status: res.restoration?.status ?? "not-needed" },
    });
    if (!completeAck.ok) {
      await fail(
        "finalize-failed",
        `Capture could not be finalized (${completeAck.code ?? "error"}).`,
      );
    }
  } catch {
    await fail("capture-error", "Capture failed unexpectedly.");
  }
}

export default defineUnlistedScript(() => {
  const host = globalThis as Record<string, unknown>;
  const job = host.__gptToPdfJob as ChatGPTJobParams | undefined;
  delete host.__gptToPdfJob;
  if (!job) return;
  void runChatGPTJob(job);
});
