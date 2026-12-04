import { parseCapture } from "../../src/poc-01/udm.ts";
import type { Block } from "../../src/poc-01/udm.ts";
import { toMarkdown } from "../../src/poc-01/markdown.ts";
import { validateCaptureMessage } from "./messages.ts";
import { DEFAULT_EXPIRY_MS, NativeLifecycleStore } from "./storage.ts";
import type { FaultMode } from "./storage.ts";
import chartUrl from "../poc-05/synthetic-chart.png";

const SETTINGS_KEY = "poc09-settings";
const store = new NativeLifecycleStore();
const trackedUrls: string[] = [];

function saveSettings(settings: { paperSize: string; theme: string }) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function readSettingsRaw(): string {
  return localStorage.getItem(SETTINGS_KEY) ?? "";
}

async function loadLocalAssetBlob(): Promise<Blob> {
  const response = await fetch(chartUrl);
  const bytes = await response.arrayBuffer();
  return new Blob([bytes], { type: "image/png" });
}

function renderHostileInert(samples: string[]) {
  const host = document.getElementById("hostile-preview");
  if (!host) return;
  host.replaceChildren();
  for (const sample of samples) {
    const pre = document.createElement("pre");
    pre.textContent = sample;
    host.append(pre);
  }
}

async function exportMarkdownFromSnapshot(
  sessionId: string,
  ownerToken: string,
): Promise<string> {
  const snap = await store.readSnapshot({ sessionId, ownerToken });
  const blocks: Block[] = snap.chunks.flatMap((c) => c.blocks);
  const parsed = parseCapture({
    ok: true,
    document: {
      header: {
        schemaVersion: "poc-01/1",
        id: "123e4567-e89b-42d3-a456-426614174099",
        metadata: {
          title: "POC-09 Synthetic Snapshot",
          capturedAt: "2026-12-04T12:00:00.000Z",
        },
        source: {
          adapterId: "poc-01-fixture",
          safeUrl: "http://127.0.0.1:50000/poc-01/fixture.html",
          scope: "main",
        },
        coverage: "unknown",
        stopReason: "static-fixture",
      },
      blocks,
      diagnostics: [],
    },
  });
  if (!parsed.ok) throw new Error("Snapshot UDM validation failed");
  return toMarkdown(parsed.document);
}

function triggerDownload(markdown: string, filename: string): string {
  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  trackedUrls.push(url);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  const status = document.getElementById("status");
  if (status) status.textContent = "Download requested";
  return url;
}

const api = {
  DEFAULT_EXPIRY_MS,
  open: () => store.open(),
  hasLock: (tabId: number) => store.hasLock(tabId),
  createSession: (
    input: Parameters<NativeLifecycleStore["createSession"]>[0],
  ) => store.createSession(input),
  appendChunkAtomic: (input: {
    sessionId: string;
    jobId: string;
    ownerToken: string;
    sequence: number;
    blocks: Block[];
    now: number;
    injectFault?: FaultMode;
  }) => store.appendChunkAtomic(input),
  storeLocalPngAsset: async (input: {
    sessionId: string;
    ownerToken: string;
    assetId: string;
    now: number;
    injectFault?: FaultMode;
  }) => {
    const blob = await loadLocalAssetBlob();
    return store.storeAsset({
      sessionId: input.sessionId,
      ownerToken: input.ownerToken,
      assetId: input.assetId,
      mime: "image/png",
      blob,
      now: input.now,
      injectFault: input.injectFault,
    });
  },
  finalizeSession: (
    input: Parameters<NativeLifecycleStore["finalizeSession"]>[0],
  ) => store.finalizeSession(input),
  readSnapshotSummary: async (sessionId: string, ownerToken: string) => {
    const snap = await store.readSnapshot({ sessionId, ownerToken });
    return {
      session: snap.session,
      chunks: snap.chunks,
      assets: snap.assets.map(({ blob: _blob, ...meta }) => meta),
    };
  },
  exportMarkdownFromSnapshot,
  triggerDownload,
  getTrackedUrlCount: () => trackedUrls.length,
  cleanupSession: async (sessionId: string, ownerToken: string) => {
    const urls = trackedUrls.splice(0, trackedUrls.length);
    return store.cleanupSession({
      sessionId,
      ownerToken,
      trackedObjectUrls: urls,
    });
  },
  sweepExpired: (now: number, maxInactivityMs?: number) =>
    store.sweepExpired({ now, maxInactivityMs }),
  getDiagnostics: (sessionId: string, ownerToken: string) =>
    store.getDiagnostics({ sessionId, ownerToken }),
  counts: () => store.counts(),
  validateCaptureMessage,
  saveSettings,
  readSettingsRaw,
  renderHostileInert,
};

declare global {
  interface Window {
    __poc09: typeof api;
  }
}

window.__poc09 = api;
await store.open();
saveSettings({ paperSize: "A4", theme: "light" });
const statusEl = document.getElementById("status");
if (statusEl) statusEl.textContent = "Store ready";
