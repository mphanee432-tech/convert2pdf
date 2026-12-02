import { useRef, useState } from "react";
import { captureActiveFixture } from "../../src/poc-01/capture";
import { requestMarkdownDownload } from "../../src/poc-01/download";
import { toMarkdown } from "../../src/poc-01/markdown";

import { openConversationCapture } from "../../src/poc-02-03/chrome-source";

export default function App() {
  const busy = useRef(false);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);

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
