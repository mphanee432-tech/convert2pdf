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
  totalVisibleMessages?: number;
  visibleMessageIds?: string[];
};

export type ExtractionBatch = {
  startMessageIndex: number;
  maxMessages: number;
  maxCharacters?: number;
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

// Owner-approved per-operation static capture character limit (increased from 120_000 to 200_000).
export const MAX_CAPTURE_CHARACTERS = 200_000;

// Bounded single-message incremental extraction ceiling, aligned with UDM
// PROVISIONAL_VALIDATION_LIMITS.maxCharsPerCall (2_000_000) and ADR 076 (2 MiB).
export const MAX_SINGLE_MESSAGE_CAPTURE_CHARACTERS = 2_000_000;

export function isWithinCaptureCharacterLimit(characters: number): boolean {
  return characters <= MAX_CAPTURE_CHARACTERS;
}

export function resolveEffectiveCaptureCharacterLimit(
  batch?: ExtractionBatch,
): number {
  if (
    batch?.maxMessages === 1 &&
    typeof batch.maxCharacters === "number" &&
    Number.isInteger(batch.maxCharacters) &&
    batch.maxCharacters >= MAX_CAPTURE_CHARACTERS
  ) {
    return Math.min(batch.maxCharacters, MAX_SINGLE_MESSAGE_CAPTURE_CHARACTERS);
  }
  return MAX_CAPTURE_CHARACTERS;
}

// Kept self-contained so the same code can run in the source document's isolated world.
export function observeChatGPT(
  source: Document = document,
  signal?: AbortSignal,
  readMessage?: MessageReader,
  onRegion?: (main: Element, turns: readonly Element[]) => void,
  batch?: ExtractionBatch,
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

  // Accept standalone (/c/<id>) and Project (/g/<project-id-or-slug>/c/<id>) conversations only.
  if (
    !/^(?:\/g\/[a-z0-9][a-z0-9_-]*)?\/c\/[a-z0-9-]+\/?$/iu.test(url.pathname)
  ) {
    result.detection = "non-conversation";
    return result;
  }

  // Provisional live-site markers (legacy + observed virtualized ChatGPT DOM).
  // No synthetic branch or ordering attributes.
  const mainSelector = "main, [role=main]";
  const legacyTurnSelector = 'article[data-testid^="conversation-turn-"]';
  const virtualTurnSelector = "[data-virtualized-turn], [data-turn-key]";
  const turnSelector = `${legacyTurnSelector}, ${virtualTurnSelector}`;
  const legacyRoleSelector = "[data-message-author-role]";
  const virtualUserSelector = "[data-user-message-bubble]";
  const virtualAssistantOuterSelector =
    "[data-final-response], [data-response-body], [data-dil-response]";
  const roleSelector = `${legacyRoleSelector}, ${virtualUserSelector}, ${virtualAssistantOuterSelector}`;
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

  const messageBoundarySelector =
    "[data-message-author-role], [data-user-message-bubble], [data-response-body], [data-final-response], [data-dil-response], article, main";

  function isNearCodeContainer(element: Element): boolean {
    if (element.closest("pre")) return true;
    let cur: Element | null = element.parentElement;
    for (let depth = 0; depth < 3 && cur; depth++) {
      if (cur.matches(messageBoundarySelector)) break;
      const next = cur.nextElementSibling;
      if (next?.matches("pre") || next?.querySelector("pre")) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  function isCodeCopyButton(element: Element): boolean {
    if (!element.matches("button, [role=button]")) return false;
    if (
      element.matches('[data-testid*="citation"], [data-citation], a[href]') ||
      element.querySelector(
        'a, img, picture, canvas, math, .katex, table, input, select, textarea, [data-citation], [data-testid*="citation"]',
      )
    ) {
      return false;
    }
    if (!isNearCodeContainer(element)) return false;
    if (
      element.matches(
        '[data-testid="copy-code-button"], [data-testid="code-block-copy-button"]',
      )
    ) {
      return true;
    }
    const label = (
      element.getAttribute("aria-label") ??
      element.textContent ??
      ""
    ).trim();
    const textLen = (element.textContent ?? "").trim().length;
    return textLen <= 24 && /^copy(?:\s+code)?$/iu.test(label);
  }

  function isRecognizedInterfaceControl(element: Element): boolean {
    if (element.matches("button, [role=button]")) {
      if (element.matches(turnActions)) return true;
      return isCodeCopyButton(element);
    }
    if (element.matches("[role=toolbar]")) {
      if (
        element.querySelector(
          'a, img, picture, canvas, math, .katex, table, input, select, textarea, [data-citation], [data-testid*="citation"]',
        )
      ) {
        return false;
      }
      const items = [...element.querySelectorAll("button, [role=button]")];
      if (items.length === 0 || !items.every(isCodeCopyButton)) return false;
      const totalText = (element.textContent ?? "").replace(/\s+/gu, "");
      const buttonText = items
        .map((btn) => (btn.textContent ?? "").replace(/\s+/gu, ""))
        .join("");
      return totalText === buttonText;
    }
    return false;
  }

  function isExcludedThinkingOnlyContainer(element: Element): boolean {
    if (!element.querySelector('[data-testid="thought-summary"]')) return false;
    let hasVisibleContent = false;
    walk(element, (node) => {
      if (hasVisibleContent) return false;
      if (node.nodeType === Node.TEXT_NODE) {
        if (/[^\t\r\n\f ]/u.test(node.nodeValue ?? "")) {
          hasVisibleContent = true;
          return false;
        }
        return false;
      }
      if (!(node instanceof Element)) return false;
      if (
        node.namespaceURI !== "http://www.w3.org/1999/xhtml" ||
        node.matches(
          "img, picture, canvas, svg, math, .katex, mjx-container, [data-math], pre, table, ul, ol, blockquote, iframe, object, embed, button, [role=button], [role=toolbar], form, input, select, textarea, a[href], details",
        )
      ) {
        hasVisibleContent = true;
        return false;
      }
      return true;
    });
    return !hasVisibleContent;
  }
  class LimitExceededError extends Error {
    constructor(
      readonly metric: "nodes" | "depth" | "characters" | "turns",
      readonly measured: number,
      readonly max: number,
      readonly stage: string,
    ) {
      super(
        `Static observation exceeded ${metric} limit (${measured} > ${max}) during ${stage}.`,
      );
    }
  }
  let stage = "region-discovery";
  let nodes = 0;
  const effectiveMaxCharacters = resolveEffectiveCaptureCharacterLimit(batch);
  let characters = 0;
  function count(value: string | null) {
    characters += value?.length ?? 0;
    if (characters > effectiveMaxCharacters)
      throw new LimitExceededError(
        "characters",
        characters,
        effectiveMaxCharacters,
        stage,
      );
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

  function visibleInTree(element: Element, stopAt?: Element): boolean {
    let cur: Element | null = element;
    let hops = 0;
    while (cur) {
      signal?.throwIfAborted();
      if (++hops > 64) return false;
      if (!visible(cur)) return false;
      if (cur === stopAt) return true;
      cur = cur.parentElement;
    }
    return !stopAt;
  }

  function walk(parent: Node, visit: (node: Node) => boolean, depth = 0) {
    signal?.throwIfAborted();
    if (depth > 48) throw new LimitExceededError("depth", depth, 48, stage);
    for (let node = parent.firstChild; node; node = node.nextSibling) {
      signal?.throwIfAborted();
      if (++nodes > 20_000)
        throw new LimitExceededError("nodes", nodes, 20_000, stage);
      if (node instanceof Element && !visible(node)) continue;
      if (visit(node) && node.firstChild) walk(node, visit, depth + 1);
    }
  }

  result.detection = "ambiguous-markup";
  try {
    // Locate and validate the conversation region directly without traversing unrelated page chrome.
    stage = "region-discovery";
    const candidateMains = source.querySelectorAll(mainSelector);
    if (candidateMains.length > 64) {
      throw new LimitExceededError("nodes", candidateMains.length, 64, stage);
    }
    const mains: Element[] = [];
    for (const candidate of candidateMains) {
      if (visibleInTree(candidate)) mains.push(candidate);
    }
    const main = mains[0];
    if (mains.length !== 1 || !main) {
      issue(
        "conversation-boundary",
        "Expected one accessible conversation region.",
      );
      return result;
    }

    stage = "turn-discovery";
    const turns: Element[] = [];
    const stopCandidate = main.querySelector(streamSelector);
    let streaming = Boolean(
      stopCandidate && visibleInTree(stopCandidate, main),
    );
    let unscoped = false;
    walk(main, (node) => {
      if (!(node instanceof Element)) return false;
      if (node.matches(turnSelector)) {
        if (
          node.getAttribute("aria-busy") === "true" ||
          node.getAttribute("data-talvt-turn-state") === "streaming" ||
          node.getAttribute("data-talvt-turn-state") === "pending"
        )
          streaming = true;
        if (turns.length === 150)
          throw new LimitExceededError("turns", 151, 150, stage);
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

    function singleTokenAttr(
      element: Element,
      attr: string,
    ): string | undefined {
      const raw = count(element.getAttribute(attr))?.trim();
      if (!raw || /[\s,]/u.test(raw)) return undefined;
      return raw;
    }

    function resolveAncestorId(
      element: Element,
      boundary: Element,
      attrs: readonly string[],
    ): string | undefined {
      for (const attr of attrs) {
        let cur: Element | null = element;
        while (cur) {
          const val =
            attr === "data-chatgpt-search-message-ids"
              ? singleTokenAttr(cur, attr)
              : count(cur.getAttribute(attr))?.trim();
          if (val) return val;
          if (cur === boundary) break;
          cur = cur.parentElement;
        }
      }
      return undefined;
    }

    const ASSISTANT_ID_ATTRS = [
      "data-message-id",
      "data-dil-message-id",
      "data-chatgpt-selection-message-id",
      "data-dil-source-message-id",
      "data-chatgpt-search-message-ids",
    ] as const;

    const INTERFACE_HEADING_LABEL_RE =
      /^(?:chatgpt(?:\s+said)?|assistant(?:\s+said)?|final\s+response|model(?:\s+said)?)\s*:?$/iu;

    function isVisuallyHiddenSrHeading(element: Element): boolean {
      if (element.matches(".sr-only, .visually-hidden")) return true;
      const style = view?.getComputedStyle(element);
      if (!style) return false;
      const w = Number.parseFloat(style.width);
      const h = Number.parseFloat(style.height);
      const clipped =
        style.clip === "rect(0px, 0px, 0px, 0px)" ||
        style.clipPath === "inset(50%)";
      return (
        clipped &&
        style.overflow === "hidden" &&
        Number.isFinite(w) &&
        Number.isFinite(h) &&
        w <= 2 &&
        h <= 2
      );
    }

    function isAssistantInterfaceHeading(
      element: Element,
      turn: Element,
    ): boolean {
      // 1. Must be an HTML heading element carrying data-final-response (never a div/section/article).
      if (
        !element.matches(
          "h1[data-final-response], h2[data-final-response], h3[data-final-response], h4[data-final-response], h5[data-final-response], h6[data-final-response]",
        )
      ) {
        return false;
      }
      // 2. Must not contain authored rich content (links, media, math, code, tables, lists, controls).
      if (
        element.querySelector(
          "a[href], img, picture, canvas, svg, math, .katex, mjx-container, [data-math], code, pre, table, ul, ol, blockquote, input, select, textarea, form",
        )
      ) {
        return false;
      }
      // 3. Must have no direct/ancestor message identity of its own.
      if (resolveAncestorId(element, turn, ASSISTANT_ID_ATTRS)) {
        return false;
      }
      // 4. Positive interface-label or screen-reader-only landmark evidence.
      const label = (element.textContent ?? "").trim();
      const isKnownLabel = INTERFACE_HEADING_LABEL_RE.test(label);
      const isSrLabel =
        label.length > 0 &&
        label.length <= 48 &&
        isVisuallyHiddenSrHeading(element);
      if (!isKnownLabel && !isSrLabel) {
        return false;
      }
      // 5. Must be followed in the same turn by at least one visible, non-thinking assistant response
      //    carrying a valid single source identity.
      const candidates = turn.querySelectorAll(
        "[data-response-body], [data-dil-response]",
      );
      const cap = Math.min(candidates.length, 64);
      for (let i = 0; i < cap; i++) {
        const candidate = candidates[i];
        if (!candidate || element.contains(candidate)) continue;
        if (candidate.matches(controls) || !visibleInTree(candidate, turn))
          continue;
        if (isExcludedThinkingOnlyContainer(candidate)) continue;
        const follows = Boolean(
          element.compareDocumentPosition(candidate) &
          Node.DOCUMENT_POSITION_FOLLOWING,
        );
        if (!follows) continue;
        if (resolveAncestorId(candidate, turn, ASSISTANT_ID_ATTRS)) {
          return true;
        }
      }
      return false;
    }

    function hasVisibleDescendant(root: Element, selector: string): boolean {
      const matches = root.querySelectorAll(selector);
      const cap = Math.min(matches.length, 64);
      for (let i = 0; i < cap; i++) {
        const candidate = matches[i];
        if (
          candidate &&
          !candidate.matches(controls) &&
          visibleInTree(candidate, root)
        ) {
          return true;
        }
      }
      return false;
    }

    function resolveTurnKey(
      turn: Element,
      isLegacy: boolean,
    ): string | undefined {
      if (isLegacy) return count(turn.getAttribute("data-testid"))?.trim();
      const direct =
        count(turn.getAttribute("data-turn-key"))?.trim() ||
        count(turn.getAttribute("data-content-search-turn-key"))?.trim();
      if (direct) return direct;
      const nested = turn.querySelector(
        "[data-turn-key], [data-content-search-turn-key]",
      );
      if (nested && !nested.matches(controls) && visibleInTree(nested, turn)) {
        return (
          count(nested.getAttribute("data-turn-key"))?.trim() ||
          count(nested.getAttribute("data-content-search-turn-key"))?.trim()
        );
      }
      return undefined;
    }

    const seenIds = new Set<string>();
    const seenTurns = new Set<string>();
    const discovered: { element: Element; metadata: MessageMetadata }[] = [];
    for (const turn of turns) {
      stage = "turn-inspection";
      const isLegacyTurn = turn.matches(legacyTurnSelector);
      const turnKey = resolveTurnKey(turn, isLegacyTurn);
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

      const extracted: {
        element: Element;
        role: "user" | "assistant";
        sourceId?: string;
      }[] = [];
      const timeElements: Element[] = [];

      if (isLegacyTurn) {
        const roles: Element[] = [];
        let nestedTurn = false;
        walk(turn, (node) => {
          if (!(node instanceof Element) || node.matches(controls))
            return false;
          if (node.matches(turnSelector)) nestedTurn = true;
          if (node.matches(legacyRoleSelector)) roles.push(node);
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
        extracted.push({
          element: message,
          role,
          ...(sourceId?.trim() ? { sourceId } : {}),
        });
      } else {
        let nestedLegacyTurn = false;
        walk(turn, (node) => {
          if (!(node instanceof Element) || node.matches(controls))
            return false;
          if (node.matches(legacyTurnSelector)) {
            nestedLegacyTurn = true;
            return false;
          }
          if (node.matches("time[datetime]")) timeElements.push(node);
          if (node.matches(virtualUserSelector)) {
            const sourceId = resolveAncestorId(node, turn, [
              "data-message-id",
              "data-accepted-prompt-id",
              "data-content-search-unit-key",
              "data-chatgpt-search-message-ids",
            ]);
            extracted.push({
              element: node,
              role: "user",
              ...(sourceId ? { sourceId } : {}),
            });
            return false;
          }
          if (node.matches("[data-dil-response]")) {
            if (isExcludedThinkingOnlyContainer(node)) return false;
            const sourceId = resolveAncestorId(node, turn, [
              "data-message-id",
              "data-dil-message-id",
              "data-chatgpt-selection-message-id",
              "data-dil-source-message-id",
              "data-chatgpt-search-message-ids",
            ]);
            extracted.push({
              element: node,
              role: "assistant",
              ...(sourceId ? { sourceId } : {}),
            });
            return false;
          }
          if (node.matches("[data-response-body]")) {
            if (hasVisibleDescendant(node, "[data-dil-response]")) return true;
            if (isExcludedThinkingOnlyContainer(node)) return false;
            const sourceId = resolveAncestorId(node, turn, [
              "data-message-id",
              "data-dil-message-id",
              "data-chatgpt-selection-message-id",
              "data-dil-source-message-id",
              "data-chatgpt-search-message-ids",
            ]);
            extracted.push({
              element: node,
              role: "assistant",
              ...(sourceId ? { sourceId } : {}),
            });
            return false;
          }
          if (node.matches("[data-final-response]")) {
            if (
              hasVisibleDescendant(
                node,
                "[data-response-body], [data-dil-response]",
              )
            )
              return true;
            if (isExcludedThinkingOnlyContainer(node)) return false;
            if (isAssistantInterfaceHeading(node, turn)) return false;
            const sourceId = resolveAncestorId(node, turn, ASSISTANT_ID_ATTRS);
            extracted.push({
              element: node,
              role: "assistant",
              ...(sourceId ? { sourceId } : {}),
            });
            return false;
          }
          return true;
        });

        if (nestedLegacyTurn || extracted.length === 0) {
          issue(
            "ambiguous-message",
            "A turn has missing or ambiguous message role or branch evidence.",
          );
          continue;
        }
      }

      for (const item of extracted) {
        const message = item.element;
        const role = item.role;
        const sourceId = item.sourceId;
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

        const timestamps =
          extracted.length === 1
            ? timeElements
                .filter((element) => !message.contains(element))
                .map((element) => count(element.getAttribute("datetime")))
                .filter(Boolean)
            : [];
        if (timestamps.length > 1)
          issue(
            "ambiguous-timestamp",
            "A turn has multiple accessible timestamps.",
          );
        const metadata: MessageMetadata = {
          role,
          ...(sourceId?.trim() ? { sourceId } : {}),
          ...(timestamps.length === 1
            ? { sourceTimestamp: timestamps[0] }
            : {}),
        };
        discovered.push({ element: message, metadata });
      }
    }

    if (batch) {
      result.totalVisibleMessages = discovered.length;
      result.visibleMessageIds = discovered.map(
        ({ metadata }) => metadata.sourceId ?? "",
      );
    }

    const startIdx = batch ? Math.max(0, batch.startMessageIndex) : 0;
    const endIdx = batch
      ? Math.min(discovered.length, startIdx + Math.max(1, batch.maxMessages))
      : discovered.length;

    for (let i = startIdx; i < endIdx; i++) {
      const entry = discovered[i];
      if (!entry) continue;
      const { element: message, metadata } = entry;
      stage = "message-read";
      if (readMessage) {
        readMessage(message, metadata, {
          walk,
          count,
          issue,
          isControl: (element) => element.matches(controls),
          isTurnAction: isRecognizedInterfaceControl,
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
          if (!isRecognizedInterfaceControl(node)) rich = true;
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
    if (!(error instanceof LimitExceededError)) throw error;
    result.messages = [];
    delete result.title;
    result.detection = "ambiguous-markup";
    issue("static-limit", error.message);
    return result;
  }
}

export const supportsChatGPT: CaptureAdapter["supports"] = (source) =>
  observeChatGPT(source).detection === "conversation";
