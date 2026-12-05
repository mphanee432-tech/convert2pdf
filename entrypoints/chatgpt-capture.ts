import { browser } from "wxt/browser";
import { captureDynamicChatGPT } from "../src/adapters/chatgpt/dynamic";
import {
  buildTextSelectionSnapshot,
  selectConversationScope,
} from "../src/adapters/chatgpt/selection";
import type { CaptureScope, DocumentSnapshot } from "../src/document";
import { safeHttpUrl } from "../src/poc-01/udm";

type ChatGPTJobParams = {
  sessionId: string;
  jobId: string;
  documentId: string;
  scope: CaptureScope;
  selectedMessageIndices?: number[];
};

type SwResponse = { ok: boolean; code?: string };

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

async function sendToSw(message: Record<string, unknown>): Promise<SwResponse> {
  try {
    const res = (await browser.runtime.sendMessage(message)) as
      SwResponse | undefined;
    return res ?? { ok: false, code: "no-response" };
  } catch {
    return { ok: false, code: "send-failed" };
  }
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
    let snapshot: DocumentSnapshot | null = null;
    let blobs = new Map<string, Blob>();
    let restorationStatus:
      "restored" | "not-needed" | "unavailable" | "failed" = "not-needed";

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
      snapshot = built.snapshot;
    } else {
      const res = await captureDynamicChatGPT(document, {
        collectAssets: true,
        // Native <details> expansion disabled during live integration until verified non-destructive.
        allowDetailsExpansion: false,
      });
      if (res.restoration) {
        restorationStatus = res.restoration.status;
      }
      if (!res.snapshot) {
        if (res.reason === "cancelled") return;
        const reasonMap: Record<string, { code: string; message: string }> = {
          "invalid-source": {
            code: "unsupported-page",
            message: "No supported ChatGPT conversation found on this page.",
          },
          "missing-identity": {
            code: "missing-identity",
            message:
              "Capture stopped: visible messages are missing stable source identities.",
          },
          "ordering-conflict": {
            code: "ordering-conflict",
            message:
              "Capture stopped: message ordering conflict detected during scrolling.",
          },
          "window-gap": {
            code: "window-gap",
            message:
              "Capture stopped: a gap occurred while traversing virtualized turns.",
          },
          "data-limit": {
            code: "data-limit",
            message:
              res.diagnostics.find(({ code }) => code === "static-limit")
                ?.message ??
              "Capture stopped: conversation exceeded bounded limits.",
          },
          "time-limit": {
            code: "time-limit",
            message: "Capture stopped: traversal exceeded the time limit.",
          },
          "step-limit": {
            code: "step-limit",
            message: "Capture stopped: traversal exceeded the scroll limit.",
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
        const mapped = reasonMap[res.reason] ?? {
          code: "capture-failed",
          message:
            res.diagnostics[0]?.message ??
            `Capture failed (${res.reason || "unknown"}).`,
        };
        await fail(mapped.code, mapped.message);
        return;
      }
      const scoped = selectConversationScope(res.snapshot, {
        scope: job.scope,
        ...(job.scope === "messages" && job.selectedMessageIndices
          ? { selectedMessageIndices: job.selectedMessageIndices }
          : {}),
      });
      if (!scoped.snapshot) {
        await fail(
          "empty-selection",
          "No messages matched the selected filter.",
        );
        return;
      }
      snapshot = scoped.snapshot;
      blobs = res.blobs ?? new Map();
    }

    for (const ref of snapshot.assets) {
      const blob = blobs.get(ref.id);
      if (!blob) {
        await fail("asset-missing", `Missing binary payload for ${ref.id}.`);
        return;
      }
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (bytes.length <= ASSET_SEGMENT_BYTES) {
        const assetAck = await sendToSw({
          type: "capture:asset",
          sessionId: job.sessionId,
          jobId: job.jobId,
          documentId: job.documentId,
          ref,
          base64: bytesToBase64(bytes),
        });
        if (!assetAck.ok) return;
      } else {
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
          if (!partAck.ok) return;
        }
      }
    }

    let finalSequence = -1;
    for (let i = 0; i < snapshot.blocks.length; i++) {
      const block = snapshot.blocks[i];
      if (!block) continue;
      const chunkAck = await sendToSw({
        type: "capture:chunk",
        sessionId: job.sessionId,
        jobId: job.jobId,
        documentId: job.documentId,
        sequence: i,
        chunk: {
          chunkIndex: i,
          blocks: [block],
        },
      });
      if (!chunkAck.ok) return;
      finalSequence = i;
    }

    if (finalSequence < 0) {
      await fail("empty-capture", "No capturable content found.");
      return;
    }

    const diagnostics = snapshot.diagnostics.slice(0, 500);
    const header = {
      schemaVersion: snapshot.header.schemaVersion,
      id: job.documentId,
      metadata: snapshot.header.metadata,
      source: {
        adapterId: snapshot.header.source.adapterId,
        scope: job.scope,
        ...(safeHttpUrl(location.href) ? { safeUrl: location.href } : {}),
      },
      coverage: snapshot.header.coverage,
      stopReason: snapshot.header.stopReason,
    };

    const completeAck = await sendToSw({
      type: "capture:complete",
      sessionId: job.sessionId,
      jobId: job.jobId,
      documentId: job.documentId,
      finalSequence,
      header,
      diagnostics,
      restoration: { status: restorationStatus },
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
