import { useRef, useState } from "react";
import { browser } from "wxt/browser";
import {
  buildTextSelectionSnapshot,
  selectConversationScope,
} from "../../src/adapters/chatgpt/selection";
import { createDocumentReader } from "../../src/document";
import type {
  CaptureScope,
  CoverageStatus,
  Diagnostic,
  DocumentSnapshot,
} from "../../src/document";
import { serializeDocumentToMarkdown } from "../../src/exporters/markdown";
import { requestLocalMarkdownDownload } from "../../src/exporters/markdown/download";
import { captureActiveFixture } from "../../src/poc-01/capture";
import { requestMarkdownDownload } from "../../src/poc-01/download";
import { toMarkdown } from "../../src/poc-01/markdown";

import { openConversationCapture } from "../../src/poc-02-03/chrome-source";

type InjectedCapturePayload = {
  snapshot: DocumentSnapshot | null;
  coverage: CoverageStatus;
  reason: string;
  diagnostics: Diagnostic[];
  assetCount: number;
};

export default function App() {
  const busy = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [scope, setScope] = useState<CaptureScope>("entire");
  const [messageFilter, setMessageFilter] = useState("");

  async function capture() {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    setStatus("Capturing the fixture…");
    setWarnings([]);
    try {
      const document = await captureActiveFixture();
      const messages = [
        ...new Set(document.diagnostics.map(({ message }) => message)),
      ];
      requestMarkdownDownload(toMarkdown(document));
      setWarnings(messages);
      setStatus(
        messages.length
          ? "Download requested with omissions or fallbacks. Check Chrome Downloads."
          : "Download requested. Check Chrome Downloads.",
      );
    } catch (error) {
      const message =
        error instanceof Error &&
        !/^(Cannot access|No tab|No document|The tab)/u.test(error.message)
          ? error.message
          : "Chrome could not access the fixture. Open it and use the toolbar popup.";
      setStatus(message);
    } finally {
      busy.current = false;
      setRunning(false);
    }
  }

  async function captureChatGPT() {
    if (busy.current) return;
    busy.current = true;
    const ac = new AbortController();
    controller.current = ac;
    setRunning(true);
    setStatus("Capturing ChatGPT conversation…");
    setWarnings([]);
    try {
      const [tab] = await browser.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (tab?.id === undefined) {
        setStatus("No active tab available for capture.");
        return;
      }

      if (scope === "selection") {
        const [sel] = await browser.scripting.executeScript({
          target: { tabId: tab.id, frameIds: [0] },
          world: "ISOLATED",
          func: () => ({
            title: document.title,
            text: window.getSelection()?.toString() ?? "",
            url: location.href,
          }),
        });
        if (ac.signal.aborted) {
          setStatus("Capture cancelled.");
          return;
        }
        const raw = sel?.result;
        const built = buildTextSelectionSnapshot({
          title: raw?.title ?? "Selected text",
          selectedText: raw?.text ?? "",
          ...(raw?.url && /^https?:\/\//u.test(raw.url)
            ? { safeUrl: raw.url }
            : {}),
        });
        if (!built.snapshot) {
          setWarnings(built.diagnostics.map((d) => d.message));
          setStatus("No text selected in the active tab.");
          return;
        }
        const reader = createDocumentReader(built.snapshot);
        const exported = await serializeDocumentToMarkdown(reader, {
          signal: ac.signal,
        });
        const dl = requestLocalMarkdownDownload(
          exported.markdown,
          built.snapshot.header.metadata.title,
        );
        if (!dl.ok) {
          setStatus("Markdown download could not be started.");
          return;
        }
        setWarnings(exported.diagnostics.map((d) => d.message));
        setStatus(`Markdown download requested (${dl.filename}).`);
        return;
      }

      await browser.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [0] },
        world: "ISOLATED",
        files: ["/chatgpt-capture.js"],
      });
      const [captured] = await browser.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [0] },
        world: "ISOLATED",
        func: async () => {
          const host = globalThis as Record<string, unknown>;
          const pending = host.__gptToPdfCapturePromise as
            Promise<InjectedCapturePayload> | undefined;
          delete host.__gptToPdfCapturePromise;
          return pending ? await pending : null;
        },
      });
      if (ac.signal.aborted) {
        setStatus("Capture cancelled.");
        return;
      }
      const payload = captured?.result as InjectedCapturePayload | null;
      if (!payload?.snapshot) {
        setWarnings((payload?.diagnostics ?? []).map((d) => d.message));
        setStatus("Open an active ChatGPT conversation tab and try again.");
        return;
      }

      const indices = messageFilter
        .split(",")
        .map((part) => Number(part.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
      const scoped = selectConversationScope(payload.snapshot, {
        scope,
        ...(scope === "messages" ? { selectedMessageIndices: indices } : {}),
      });
      if (!scoped.snapshot) {
        setWarnings(scoped.diagnostics.map((d) => d.message));
        setStatus("No messages matched the selected filter.");
        return;
      }

      const reader = createDocumentReader(scoped.snapshot);
      const exported = await serializeDocumentToMarkdown(reader, {
        signal: ac.signal,
        assetMode: "placeholder",
      });
      const dl = requestLocalMarkdownDownload(
        exported.markdown,
        scoped.snapshot.header.metadata.title,
      );
      if (!dl.ok) {
        setStatus("Markdown download could not be started.");
        return;
      }
      const notes = [
        ...new Set(exported.diagnostics.map(({ message }) => message)),
      ];
      if (payload.assetCount > 0) {
        notes.push(
          "Local binary assets were captured; ZIP packaging awaits approved ZIP library integration.",
        );
      }
      setWarnings(notes);
      setStatus(
        scoped.snapshot.header.coverage === "incomplete" || notes.length > 0
          ? `Markdown download requested (${dl.filename}) with warnings (${scoped.snapshot.header.coverage}).`
          : `Markdown download requested (${dl.filename}).`,
      );
    } catch {
      setStatus(
        ac.signal.aborted
          ? "Capture cancelled."
          : "ChatGPT capture could not access the active tab.",
      );
    } finally {
      controller.current = null;
      busy.current = false;
      setRunning(false);
    }
  }

  function cancelActive() {
    controller.current?.abort();
  }

  return (
    <main>
      <h1>GPT to PDF</h1>
      <p>Capture is available for the POC-01 localhost fixture.</p>
      <button type="button" disabled={running} onClick={capture}>
        Capture fixture and download Markdown
      </button>
      <button
        type="button"
        disabled={running}
        onClick={() => {
          void openConversationCapture().catch(() => {
            setStatus(
              "Open an exact POC-02/03 fixture URL in the active tab first.",
            );
          });
        }}
      >
        Capture synthetic conversation
      </button>
      <section aria-label="ChatGPT Markdown export">
        <p>ChatGPT local Markdown export</p>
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
        {scope === "messages" && (
          <input
            type="text"
            aria-label="Message numbers"
            placeholder="e.g. 1, 3"
            disabled={running}
            value={messageFilter}
            onChange={(e) => setMessageFilter(e.target.value)}
          />
        )}
        <button type="button" disabled={running} onClick={captureChatGPT}>
          Export ChatGPT to Markdown
        </button>
        {running && (
          <button type="button" onClick={cancelActive}>
            Cancel
          </button>
        )}
      </section>
      <p role="status">{status}</p>
      {warnings.length > 0 && (
        <ul aria-label="Export warnings">
          {warnings.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      )}
    </main>
  );
}
