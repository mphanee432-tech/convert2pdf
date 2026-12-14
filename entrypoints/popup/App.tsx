import { useEffect, useRef, useState } from "react";
import { browser } from "wxt/browser";
import { parseMessageSelection } from "../../src/application/message-selection";
import {
  evaluateStrictModePolicy,
  StrictModeBlockedError,
  summarizeWarnings,
  type CaptureScope,
  type CoverageStatus,
  type Diagnostic,
} from "../../src/document";
import {
  packageMarkdownZip,
  serializeDocumentToMarkdown,
} from "../../src/exporters/markdown";
import {
  requestLocalMarkdownDownload,
  requestLocalZipDownload,
} from "../../src/exporters/markdown/download";
import {
  NativeDocumentStore,
  openPersistentDocumentReader,
} from "../../src/infrastructure/storage";
import { safeHttpUrl } from "../../src/poc-01/udm";

const UNSUPPORTED_SITE_MESSAGE =
  "Open a ChatGPT conversation to start exporting.";

function isSupportedChatGPTUrl(raw: string | undefined): boolean {
  if (!raw) return false;
  try {
    const url = new URL(raw);
    return (
      url.protocol === "https:" &&
      url.origin === "https://chatgpt.com" &&
      !url.username &&
      !url.password &&
      /^(?:\/g\/[a-z0-9][a-z0-9_-]*)?\/c\/[a-z0-9-]+\/?$/iu.test(url.pathname)
    );
  } catch {
    return false;
  }
}

type SwStatusResponse =
  | {
      ok: true;
      status: "active";
      sessionId: string;
      jobId: string;
      documentId: string;
      captureState: string;
      scope?: CaptureScope;
      progress?: {
        traversalPhase?: "positioning" | "extracting";
        capturedUnits: number;
        chunksPersisted: number;
        tabHidden?: boolean;
        elapsedMs: number;
      };
    }
  | {
      ok: true;
      status: "finalized";
      sessionId: string;
      jobId: string;
      documentId: string;
      captureState: string;
      scope?: CaptureScope;
      stopReason?: string;
      coverage?: string;
      diagnostics?: { code: string; message: string; severity: string }[];
    }
  | {
      ok: true;
      status: "failed";
      sessionId: string;
      code: string;
      message: string;
    }
  | { ok: true; status: "idle" }
  | { ok: false; code: string };

type ActiveJobRef = {
  sessionId: string;
  jobId: string;
  documentId: string;
  incomplete?: boolean;
  coverage?: CoverageStatus;
  scope?: CaptureScope;
  stopReason?: string;
  diagnostics?: Diagnostic[];
};

async function sendSw<T>(message: Record<string, unknown>): Promise<T> {
  return (await browser.runtime.sendMessage(message)) as T;
}

export default function App() {
  const busy = useRef(false);
  const pollTimer = useRef<number | null>(null);
  const mounted = useRef(true);
  const autoDownloadSession = useRef<string | null>(null);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [scope, setScope] = useState<CaptureScope>("entire");
  const [strictMode, setStrictMode] = useState(false);
  const strictModeRef = useRef(false);
  const [messageFilter, setMessageFilter] = useState("");
  const [activeJob, setActiveJob] = useState<ActiveJobRef | null>(null);
  const [readyJob, setReadyJob] = useState<ActiveJobRef | null>(null);

  function stopPolling() {
    if (pollTimer.current !== null) {
      window.clearTimeout(pollTimer.current);
      pollTimer.current = null;
    }
  }

  async function downloadFromIndexedDb(job: ActiveJobRef) {
    const store = new NativeDocumentStore();
    await store.open();
    try {
      const reader = await openPersistentDocumentReader(store, {
        sessionId: job.sessionId,
        ownerId: browser.runtime.id,
        documentId: job.documentId,
      });
      const exported = await serializeDocumentToMarkdown(reader, {
        assetMode: "local-files",
        strictMode: strictModeRef.current,
      });
      const hasLocalAssets = exported.assets.length > 0;
      const dl = hasLocalAssets
        ? requestLocalZipDownload(
            (
              await packageMarkdownZip(reader, exported, {
                title: reader.header.metadata.title,
              })
            ).blob,
            reader.header.metadata.title,
          )
        : requestLocalMarkdownDownload(
            exported.markdown,
            reader.header.metadata.title,
          );
      if (!dl.ok) {
        if (mounted.current) {
          setStatus(
            hasLocalAssets
              ? "ZIP download could not be started."
              : "Markdown download could not be started.",
          );
        }
        return;
      }
      const notes = [
        ...new Set(exported.diagnostics.map(({ message }) => message)),
      ];
      if (!mounted.current) return;
      setWarnings(notes);
      const kind = hasLocalAssets ? "ZIP" : "Markdown";
      if (reader.header.coverage === "incomplete") {
        setStatus(
          `${kind} download requested (${dl.filename}) with omitted content or warnings (incomplete).`,
        );
      } else if (notes.length > 0) {
        setStatus(
          `${kind} download requested (${dl.filename}) with warnings (${reader.header.coverage}).`,
        );
      } else if (reader.header.coverage === "unknown") {
        setStatus(
          `${kind} download requested (${dl.filename}). Full conversation coverage could not be independently verified.`,
        );
      } else {
        setStatus(`${kind} download requested (${dl.filename}).`);
      }
    } catch (error) {
      if (error instanceof StrictModeBlockedError && mounted.current) {
        const summary = error.decision.warningSummary;
        const notes = [
          ...summary.omissions.map((w) => w.message),
          ...summary.fallbacks.map((w) => w.message),
          ...summary.informational.map((w) => w.message),
        ];
        setWarnings([...new Set(notes)]);
        setStatus(error.message);
        return;
      }
      throw error;
    } finally {
      store.close();
    }
  }

  async function refreshStatus(sessionId?: string) {
    try {
      const res = await sendSw<SwStatusResponse>({
        type: "capture:status",
        ...(sessionId ? { sessionId } : {}),
      });
      if (!mounted.current) return;
      if (!res?.ok) {
        try {
          const [tab] = await browser.tabs.query({
            active: true,
            lastFocusedWindow: true,
          });
          if (mounted.current && !isSupportedChatGPTUrl(tab?.url)) {
            setStatus(UNSUPPORTED_SITE_MESSAGE);
          }
        } catch {
          // Best-effort unsupported-site hint.
        }
        return;
      }

      if (res.status === "active") {
        setActiveJob({
          sessionId: res.sessionId,
          jobId: res.jobId,
          documentId: res.documentId,
        });
        setReadyJob(null);
        setRunning(true);
        const prog = res.progress;
        const hiddenNote = prog?.tabHidden
          ? " (background tab — throttled)"
          : "";
        if (prog?.traversalPhase === "positioning") {
          setStatus(`Locating conversation start…${hiddenNote}`);
        } else if (prog && prog.chunksPersisted > 0) {
          setStatus(
            `Capturing ChatGPT conversation… (${prog.chunksPersisted} saved)${hiddenNote}`,
          );
        } else {
          setStatus(`Capturing ChatGPT conversation…${hiddenNote}`);
        }
        stopPolling();
        pollTimer.current = window.setTimeout(() => {
          void refreshStatus(res.sessionId);
        }, 120);
        return;
      }

      stopPolling();
      setActiveJob(null);
      setRunning(false);
      busy.current = false;

      if (res.status === "finalized") {
        const isIncomplete = res.captureState === "incomplete";
        const coverageVal: CoverageStatus =
          res.coverage === "known-complete" ||
          res.coverage === "incomplete" ||
          res.coverage === "unknown"
            ? res.coverage
            : isIncomplete
              ? "incomplete"
              : "unknown";
        const rawDiagnostics: Diagnostic[] = (res.diagnostics ?? []).map(
          (d) => ({
            code: d.code,
            message: d.message,
            severity:
              d.severity === "error" || d.severity === "info"
                ? d.severity
                : "warning",
          }),
        );
        const finalized: ActiveJobRef = {
          sessionId: res.sessionId,
          jobId: res.jobId,
          documentId: res.documentId,
          incomplete: isIncomplete,
          coverage: coverageVal,
          ...(res.scope ? { scope: res.scope } : {}),
          ...(res.stopReason ? { stopReason: res.stopReason } : {}),
          diagnostics: rawDiagnostics,
        };
        const captureSummary = summarizeWarnings(
          rawDiagnostics,
          coverageVal,
          res.stopReason ?? "unproven-edge",
        );
        const captureNotes = [
          ...new Set([
            ...captureSummary.omissions.map((w) => w.message),
            ...captureSummary.fallbacks.map((w) => w.message),
            ...captureSummary.informational.map((w) => w.message),
          ]),
        ];
        setWarnings(captureNotes);
        setReadyJob(finalized);
        const strictCheck = evaluateStrictModePolicy({
          strictMode: strictModeRef.current,
          sessionValid: true,
          coverage: coverageVal,
          scope: res.scope ?? scope,
          stopReason: res.stopReason ?? "unproven-edge",
          diagnostics: rawDiagnostics,
        });
        if (!strictCheck.allowed) {
          autoDownloadSession.current = null;
          setStatus(
            `Export blocked by strict mode: ${strictCheck.blockingReasons.join(" ")}`,
          );
          return;
        }
        if (isIncomplete) {
          // Never auto-download an incomplete capture without explicit user acknowledgment.
          autoDownloadSession.current = null;
          if (res.stopReason && res.stopReason !== "unproven-edge") {
            setStatus(
              `Partial capture — stopped early: ${res.stopReason}. Review and confirm to download partial export.`,
            );
          } else {
            setStatus(
              "Capture finished with omitted content. Review before downloading.",
            );
          }
          return;
        }
        if (autoDownloadSession.current === res.sessionId) {
          autoDownloadSession.current = null;
          await downloadFromIndexedDb(finalized);
        } else if (captureNotes.length > 0) {
          setStatus(
            "Capture ready with warnings. Download Markdown from local session.",
          );
        } else if (res.coverage === "unknown") {
          setStatus(
            "Capture ready. Full conversation coverage could not be independently verified. Download Markdown from local session.",
          );
        } else {
          setStatus(
            `Capture ready (${res.captureState}). Download Markdown from local session.`,
          );
        }
        return;
      }

      if (res.status === "failed") {
        autoDownloadSession.current = null;
        setReadyJob(null);
        setWarnings([]);
        setStatus(res.message);
        return;
      }

      autoDownloadSession.current = null;
      setReadyJob(null);
      try {
        const [tab] = await browser.tabs.query({
          active: true,
          lastFocusedWindow: true,
        });
        if (mounted.current) {
          setStatus(
            isSupportedChatGPTUrl(tab?.url) ? "" : UNSUPPORTED_SITE_MESSAGE,
          );
        }
      } catch {
        // Best-effort unsupported-site hint when idle.
      }
    } catch {
      stopPolling();
      if (mounted.current) {
        setRunning(false);
        busy.current = false;
      }
    }
  }

  useEffect(() => {
    mounted.current = true;
    void refreshStatus();
    return () => {
      mounted.current = false;
      stopPolling();
    };
  }, []);

  async function captureChatGPT() {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    setStatus("Starting ChatGPT capture…");
    setWarnings([]);
    try {
      const [tab] = await browser.tabs.query({
        active: true,
        lastFocusedWindow: true,
      });
      if (tab?.id === undefined || !tab.url || !safeHttpUrl(tab.url)) {
        setStatus(UNSUPPORTED_SITE_MESSAGE);
        busy.current = false;
        setRunning(false);
        return;
      }

      let selectedIndices: number[] | undefined;
      if (scope === "messages") {
        const parsed = parseMessageSelection(messageFilter);
        if (!parsed.ok) {
          setStatus(parsed.error);
          busy.current = false;
          setRunning(false);
          return;
        }
        selectedIndices = parsed.indices;
      }

      if (readyJob) {
        await sendSw({
          type: "session:end",
          sessionId: readyJob.sessionId,
          reason: "user-close",
        });
        setReadyJob(null);
      }

      const sessionId = crypto.randomUUID();
      const jobId = crypto.randomUUID();
      const documentId = crypto.randomUUID();

      const started = await sendSw<{ ok: boolean; code?: string }>({
        type: "capture:start",
        sessionId,
        jobId,
        documentId,
        targetTabId: tab.id,
        scope,
        sourceUrl: tab.url,
        adapter: "chatgpt",
        ...(selectedIndices ? { selectedMessageIndices: selectedIndices } : {}),
      });

      if (!started?.ok) {
        setStatus(
          started?.code === "capture-already-active"
            ? "A capture is already running."
            : "ChatGPT capture could not access the active tab.",
        );
        busy.current = false;
        setRunning(false);
        return;
      }

      autoDownloadSession.current = sessionId;
      setActiveJob({ sessionId, jobId, documentId });
      setStatus("Capturing ChatGPT conversation…");
      stopPolling();
      pollTimer.current = window.setTimeout(() => {
        void refreshStatus(sessionId);
      }, 100);
    } catch {
      setStatus("ChatGPT capture could not access the active tab.");
      busy.current = false;
      setRunning(false);
    }
  }

  async function cancelActive() {
    if (!activeJob) return;
    autoDownloadSession.current = null;
    stopPolling();
    await sendSw({
      type: "capture:cancel",
      sessionId: activeJob.sessionId,
      jobId: activeJob.jobId,
      reason: "user-cancelled",
    });
    setActiveJob(null);
    setReadyJob(null);
    setRunning(false);
    busy.current = false;
    setWarnings([]);
    setStatus("Capture cancelled.");
  }

  async function openPdfPrintPreview(job: ActiveJobRef) {
    const params = new URLSearchParams({
      sessionId: job.sessionId,
      documentId: job.documentId,
      jobId: job.jobId,
      ...(strictModeRef.current ? { strict: "1" } : {}),
    });
    const url = browser.runtime.getURL(
      `/print-preview.html?${params.toString()}`,
    );
    await browser.tabs.create({ url });
    if (mounted.current) {
      setStatus(
        job.incomplete
          ? "Partial PDF print preview opened. Review omitted content before saving via Chrome Print."
          : "PDF print preview opened. Complete Save as PDF in Chrome to save the file.",
      );
    }
  }

  async function clearSession() {
    if (!readyJob) return;
    await sendSw({
      type: "session:end",
      sessionId: readyJob.sessionId,
      reason: "user-close",
    });
    setReadyJob(null);
    setWarnings([]);
    setStatus("Local capture session cleared.");
  }

  const readyStrictDecision = readyJob
    ? evaluateStrictModePolicy({
        strictMode,
        sessionValid: true,
        coverage:
          readyJob.coverage ?? (readyJob.incomplete ? "incomplete" : "unknown"),
        scope: readyJob.scope ?? scope,
        stopReason: readyJob.stopReason ?? "unproven-edge",
        diagnostics: readyJob.diagnostics ?? [],
      })
    : null;

  return (
    <main>
      <h1>GPT to PDF</h1>
      <section aria-label="ChatGPT PDF export">
        <p>ChatGPT to PDF (local capture &amp; export)</p>
        <label>
          Scope{" "}
          <select
            aria-label="Capture scope"
            disabled={running}
            value={scope}
            onChange={(e) => setScope(e.target.value as CaptureScope)}
          >
            <option value="entire">Entire conversation</option>
            <option value="main">Main content</option>
            <option value="selection">Selected text</option>
            <option value="messages">Selected messages</option>
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            aria-label="Strict mode"
            checked={strictMode}
            onChange={(e) => {
              strictModeRef.current = e.target.checked;
              setStrictMode(e.target.checked);
            }}
          />
          Strict mode
        </label>
        {scope === "messages" && (
          <input
            type="text"
            aria-label="Message numbers"
            placeholder="e.g. 1, 3-5"
            title="Enter 1-based message numbers or ranges (for example: 1, 3-5)"
            disabled={running}
            value={messageFilter}
            onChange={(e) => setMessageFilter(e.target.value)}
          />
        )}
        <ol
          aria-label="Capture precautions"
          style={{
            color: "#d32f2f",
            fontWeight: 700,
            margin: "8px 0",
            paddingLeft: "18px",
            overflowWrap: "break-word",
            whiteSpace: "normal",
          }}
        >
          <li>Kindly scroll to the top of the page and then capture.</li>
          <li>Keep the capturing tab open while capture is on-going.</li>
        </ol>
        <button type="button" disabled={running} onClick={captureChatGPT}>
          Export ChatGPT to Markdown
        </button>
        {activeJob && (
          <button type="button" onClick={() => void cancelActive()}>
            Cancel
          </button>
        )}
        {readyJob && !activeJob && (
          <>
            <button
              type="button"
              onClick={() => void openPdfPrintPreview(readyJob)}
            >
              {readyJob.incomplete
                ? "Preview partial PDF anyway"
                : "Export PDF (Print Preview)"}
            </button>
            <button
              type="button"
              disabled={
                readyStrictDecision !== null && !readyStrictDecision.allowed
              }
              onClick={() => void downloadFromIndexedDb(readyJob)}
            >
              {readyJob.incomplete
                ? "Download partial export anyway"
                : "Download Markdown"}
            </button>
            <button type="button" onClick={() => void clearSession()}>
              Clear session
            </button>
          </>
        )}
      </section>
      <p role="status">{status}</p>
      {warnings.length > 0 && (
        <ul aria-label="Export warnings">
          {warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}
    </main>
  );
}
