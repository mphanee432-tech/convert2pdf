import { browser } from "wxt/browser";
import { extractFixture } from "./extract";
import { isFixtureUrl } from "./scope";
import { parseCapture } from "./udm";

export async function captureActiveFixture() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined || !tab.url) {
    throw new Error(
      "Open the fixture and launch GPT to PDF from the Chrome toolbar.",
    );
  }
  const { id: tabId, url } = tab;
  if (!isFixtureUrl(url) || tab.pendingUrl) {
    throw new Error("Open the POC-01 localhost fixture before capturing.");
  }

  const [capture, ...others] = await browser.scripting.executeScript({
    target: { tabId, frameIds: [0] },
    func: extractFixture,
    args: [url],
  });
  if (!capture?.documentId || capture.frameId !== 0 || others.length) {
    throw new Error("Chrome returned an invalid source frame.");
  }
  const result = parseCapture(capture.result);
  if (!result.ok) throw new Error(result.diagnostic.message);

  const [confirmation, ...remaining] = await browser.scripting.executeScript({
    target: { tabId, documentIds: [capture.documentId] },
    func: () => location.href,
  });
  const [current] = await browser.tabs.query({
    active: true,
    currentWindow: true,
  });
  if (
    remaining.length ||
    confirmation?.frameId !== 0 ||
    confirmation.documentId !== capture.documentId ||
    confirmation.result !== url ||
    current?.id !== tabId ||
    current.url !== url ||
    current.pendingUrl ||
    result.document.header.source.safeUrl !== url
  ) {
    throw new Error("The source tab changed. Open the fixture and try again.");
  }
  return result.document;
}
