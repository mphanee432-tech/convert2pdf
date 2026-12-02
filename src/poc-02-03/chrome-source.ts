import { browser } from "wxt/browser";
import {
  CaptureError,
  launchSchema,
  limits,
  snapshot,
  stepFailure,
  conversationUrl,
} from "./model";
import type { Identity, Launch, Positions } from "./model";
import { sourceStep } from "./source";
import type { Command } from "./source";
import type { Source } from "./traverse";

export async function openConversationCapture() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (
    tab?.id === undefined ||
    !tab.url ||
    !conversationUrl(tab.url) ||
    tab.pendingUrl
  ) {
    throw new CaptureError("invalid-source");
  }
  const [frame, ...others] = await browser.scripting.executeScript({
    target: { tabId: tab.id, frameIds: [0] },
    func: () => location.href,
    world: "ISOLATED",
  });
  const [current] = await browser.tabs.query({
    active: true,
    currentWindow: true,
  });
  if (
    others.length ||
    frame?.frameId !== 0 ||
    frame.result !== tab.url ||
    current?.id !== tab.id ||
    current.url !== tab.url ||
    current.pendingUrl
  ) {
    throw new CaptureError("source-lost");
  }
  const launch = launchSchema.parse({
    job: crypto.randomUUID(),
    tabId: tab.id,
    documentId: frame.documentId,
    url: tab.url,
  });
  await browser.tabs.create({
    url:
      browser.runtime.getURL("/conversation.html") +
      "#" +
      encodeURIComponent(JSON.stringify(launch)),
  });
}

export function chromeSource(launch: Launch): Source {
  const documentId = launch.documentId;
  let identity: Identity | null = null;
  let sequence = 0;

  async function run(mode: Command["mode"], origins: Positions | null = null) {
    const command = {
      job: launch.job,
      sequence: sequence++,
      url: launch.url,
      mode,
      identity,
      origins,
      interval: limits.interval,
      quiet: limits.quiet,
      sample: limits.sample,
    };
    const tab = await browser.tabs.get(launch.tabId).catch(() => null);
    // A reload can keep the URL. Subsequent calls target the original document ID.
    if (!tab || tab.url !== launch.url || tab.pendingUrl)
      throw new CaptureError("source-lost");
    const [result, ...unexpected] = await browser.scripting
      .executeScript({
        target: { tabId: launch.tabId, documentIds: [documentId] },
        func: sourceStep,
        args: [command],
        world: "ISOLATED",
      })
      .catch(() => {
        throw new CaptureError("source-lost");
      });
    if (
      !result?.documentId ||
      result.frameId !== 0 ||
      unexpected.length ||
      result.documentId !== documentId
    )
      throw new CaptureError("source-lost");
    const failure = stepFailure.safeParse(result.result);
    if (
      failure.success &&
      failure.data.job === launch.job &&
      failure.data.sequence === command.sequence
    ) {
      throw new CaptureError(failure.data.error);
    }
    const parsed = snapshot.safeParse(result.result);
    if (
      !parsed.success ||
      parsed.data.job !== launch.job ||
      parsed.data.sequence !== command.sequence ||
      (identity &&
        JSON.stringify(parsed.data.identity) !== JSON.stringify(identity))
    ) {
      throw new CaptureError(
        identity && result.result === null ? "source-lost" : "invalid-source",
      );
    }

    identity = parsed.data.identity;
    return parsed.data;
  }

  return {
    step: (direction) => run(direction),
    async restore(origins) {
      const restored = await run("restore", origins);
      return restored.positions.every((point, i) =>
        point.every(
          (position, axis) =>
            Math.abs(position - (origins[i]?.[axis] ?? Infinity)) <= 1,
        ),
      );
    },
  };
}
