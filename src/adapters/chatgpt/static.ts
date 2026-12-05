import type { CaptureAdapter } from "../../application/adapter";
import type { CoverageStatus, Diagnostic } from "../../document";

type MessageMetadata = {
  sourceId?: string;
  role: "user" | "assistant";
  sourceTimestamp?: string;
};

type MessageObservation = MessageMetadata & {
  parts: { kind: "text" | "preformatted"; value: string }[];
};

export type ChatGPTObservation = {
  detection:
    | "conversation"
    | "unsupported-source"
    | "non-conversation"
    | "ambiguous-markup";
  title?: string;
  messages: MessageObservation[];
  coverage: CoverageStatus;
  diagnostics: Diagnostic[];
};

type MessageReader = (
  message: Element,
  metadata: MessageMetadata,
  context: {
    walk: (parent: Node, visit: (node: Node) => boolean) => void;
    count: (value: string | null) => string | undefined;
    issue: (code: string, message: string) => void;
    isControl: (element: Element) => boolean;
    isTurnAction: (element: Element) => boolean;
  },
) => void;

// Kept self-contained so the same code can run in the source document's isolated world.
export function observeChatGPT(
  source: Document = document,
  signal?: AbortSignal,
  readMessage?: MessageReader,
  onRegion?: (main: Element, turns: readonly Element[]) => void,
): ChatGPTObservation {
  const result: ChatGPTObservation = {
    detection: "unsupported-source",
    messages: [],
    coverage: "unknown",
    diagnostics: [],
  };
  function issue(code: string, message: string) {
    result.coverage = "incomplete";
    result.diagnostics.push({ code, message, severity: "warning" });
  }

  const view = source.defaultView;
  const url = URL.parse(source.URL);
  if (
    !view ||
    view !== view.top ||
    !url ||
    url.protocol !== "https:" ||
    url.origin !== "https://chatgpt.com" ||
    url.username ||
    url.password
  )
    return result;

  if (!/^\/c\/[a-z0-9-]+\/?$/iu.test(url.pathname)) {
    result.detection = "non-conversation";
    return result;
  }

  // Provisional live-site markers. No synthetic branch or ordering attributes.
  const mainSelector = "main, [role=main]";
  const turnSelector = 'article[data-testid^="conversation-turn-"]';
  const roleSelector = "[data-message-author-role]";
  const streamSelector = '[data-testid="stop-button"]';
  const excluded = [
    '[hidden], [inert], [aria-hidden="true"], nav, aside, script, style, template, noscript',
    '[role=navigation], [role=menu], [data-testid="thought-summary"]',
  ].join(",");
  const controls =
    "form, button, [role=button], [role=toolbar], input, select, textarea";
  const turnActions = [
    '[data-testid="copy-turn-action-button"]',
    '[data-testid="good-response-turn-action-button"]',
    '[data-testid="bad-response-turn-action-button"]',
    streamSelector,
  ].join(",");
  const limit = new Error("static-limit");
  let nodes = 0;
  let characters = 0;
  function count(value: string | null) {
    characters += value?.length ?? 0;
    if (characters > 120_000) throw limit;
    return value ?? undefined;
  }

  function visible(element: Element) {
    if (element.matches(excluded)) return false;
    const style = view?.getComputedStyle(element);
    return (
      style?.display !== "none" &&
      style?.visibility !== "hidden" &&
      style?.visibility !== "collapse" &&
      style?.contentVisibility !== "hidden"
    );
  }

  function walk(parent: Node, visit: (node: Node) => boolean, depth = 0) {
    signal?.throwIfAborted();
    if (depth > 48) throw limit;
    for (let node = parent.firstChild; node; node = node.nextSibling) {
      signal?.throwIfAborted();
      if (++nodes > 20_000) throw limit;
      if (node instanceof Element && !visible(node)) continue;
      if (visit(node) && node.firstChild) walk(node, visit, depth + 1);
    }
  }

  result.detection = "ambiguous-markup";
  try {
    const mains: Element[] = [];
    const stopButtons: Element[] = [];
    walk(source, (node) => {
      if (node instanceof Element && node.matches(mainSelector))
        mains.push(node);
      if (node instanceof Element && node.matches(streamSelector))
        stopButtons.push(node);
      return true;
    });
    const main = mains[0];
    if (mains.length !== 1 || !main) {
      issue(
        "conversation-boundary",
        "Expected one accessible conversation region.",
      );
      return result;
    }

    const turns: Element[] = [];
    let streaming = stopButtons.some((button) => main.contains(button));
    let unscoped = false;
    walk(main, (node) => {
      if (!(node instanceof Element)) return false;
      if (node.matches(turnSelector + '[aria-busy="true"]')) streaming = true;
      if (node.matches(turnSelector)) {
        if (turns.length === 150) throw limit;
        turns.push(node);
        return false;
      }
      if (node.matches(roleSelector)) unscoped = true;
      return !node.matches(controls);
    });
    onRegion?.(main, turns);
    if (unscoped || !turns.length) {
      issue(
        "conversation-turns",
        "Conversation messages could not be assigned to supported turns.",
      );
      return result;
    }
    result.detection = "conversation";
    const title = count(source.title);
    if (title) result.title = title;
    if (streaming)
      issue(
        "streaming",
        "Generation was observed. Messages are a provisional observation.",
      );

    const seenIds = new Set<string>();
    const seenTurns = new Set<string>();
    for (const turn of turns) {
      const turnKey = count(turn.getAttribute("data-testid"));
      if (
        !turnKey ||
        seenTurns.has(turnKey) ||
        view.getComputedStyle(turn).order !== "0"
      ) {
        issue("ambiguous-order", "Visible turn markers conflict.");
        result.messages = [];
        return result;
      }
      seenTurns.add(turnKey);

      const roles: Element[] = [];
      const timeElements: Element[] = [];
      let nestedTurn = false;
      walk(turn, (node) => {
        if (!(node instanceof Element) || node.matches(controls)) return false;
        if (node.matches(turnSelector)) nestedTurn = true;
        if (node.matches(roleSelector)) roles.push(node);
        if (node.matches("time[datetime]")) timeElements.push(node);
        return true;
      });
      const message = roles[0];
      const role = message?.getAttribute("data-message-author-role");
      if (
        nestedTurn ||
        roles.length !== 1 ||
        !message ||
        (role !== "user" && role !== "assistant")
      ) {
        issue(
          "ambiguous-message",
          "A turn has missing or ambiguous message role or branch evidence.",
        );
        continue;
      }
      const sourceId = count(message.getAttribute("data-message-id"));
      if (!sourceId?.trim())
        issue(
          "missing-identity",
          "A message has no accessible source identity.",
        );
      else if (seenIds.has(sourceId)) {
        issue(
          "duplicate-identity",
          "Visible message representations share a source identity.",
        );
        result.messages = [];
        return result;
      } else seenIds.add(sourceId);

      const timestamps = timeElements
        .filter((element) => !message.contains(element))
        .map((element) => count(element.getAttribute("datetime")))
        .filter(Boolean);
      if (timestamps.length > 1)
        issue(
          "ambiguous-timestamp",
          "A turn has multiple accessible timestamps.",
        );
      const metadata: MessageMetadata = {
        role,
        ...(sourceId?.trim() ? { sourceId } : {}),
        ...(timestamps.length === 1 ? { sourceTimestamp: timestamps[0] } : {}),
      };
      if (readMessage) {
        readMessage(message, metadata, {
          walk,
          count,
          issue,
          isControl: (element) => element.matches(controls),
          isTurnAction: (element) =>
            element.matches("button, [role=button]") &&
            element.matches(turnActions),
        });
        result.messages.push({ ...metadata, parts: [] });
        continue;
      }

      const parts: MessageObservation["parts"] = [];
      let rich = false;
      let text = "";
      let hasExplicitBreak = false;
      function flush() {
        if (hasExplicitBreak || /[^\t\r\n\f ]/u.test(text))
          parts.push({ kind: "text", value: text });
        text = "";
        hasExplicitBreak = false;
      }
      function read(node: Node): boolean {
        if (node.nodeType === Node.TEXT_NODE)
          text += count(node.nodeValue) ?? "";
        if (!(node instanceof Element)) return false;
        if (node.matches(controls)) {
          if (
            !node.matches("button, [role=button]") ||
            !node.matches(turnActions)
          )
            rich = true;
          return false;
        }
        if (node.matches(".katex, mjx-container, [data-math]")) {
          rich = true;
          return false;
        }
        if (node.matches("br")) {
          text += "\n";
          hasExplicitBreak = true;
        }
        if (node.matches("pre")) {
          flush();
          let value = "";
          walk(node, (child) => {
            if (child.nodeType === Node.TEXT_NODE)
              value += count(child.nodeValue) ?? "";
            if (!(child instanceof Element)) return false;
            if (child.matches("br")) value += "\n";
            if (child.matches("code,span,br,time")) return true;
            rich = true;
            return false;
          });
          parts.push({ kind: "preformatted", value });
          return false;
        }
        if (node.matches("p")) {
          flush();
          walk(node, read);
          flush();
          return false;
        }
        if (node.matches("div,span,br,time")) {
          if (!node.matches("div")) return true;
          flush();
          walk(node, read);
          flush();
          return false;
        }
        rich = true;
        return false;
      }
      walk(message, read);
      flush();
      if (rich)
        issue(
          "unsupported-content",
          "A message contains omitted structured content.",
        );
      if (!parts.some((part) => /\S/u.test(part.value))) {
        issue(
          "missing-content",
          "A message has no supported accessible content.",
        );
      }
      result.messages.push({ ...metadata, parts });
    }
    return result;
  } catch (error) {
    if (error !== limit) throw error;
    result.messages = [];
    delete result.title;
    result.detection = "ambiguous-markup";
    issue("static-limit", "Static observation exceeded its resource budget.");
    return result;
  }
}

export const supportsChatGPT: CaptureAdapter["supports"] = (source) =>
  observeChatGPT(source).detection === "conversation";
