/**
 * M4-01N / M6-01: Virtualized CodeMirror 6 detection (Stage A) and verified
 * bounded nested-scroll recovery (Stage B).
 *
 * Resource bounds (within outer job deadline & cancellation signal, ADR 085):
 * - maxSteps: 2,000 nested scroll steps per code block
 * - maxWaitMs: 60,000 ms per code block (clamped by outer job deadline)
 * - maxChars: 2,000,000 chars per code block (aligned with single-message capture budget)
 * - maxLines: 50,000 lines per code block
 * - maxNoProgressSteps: 4 consecutive non-advancing nested scroll ticks
 * - maxOverlapRetries: 2 smaller-step retries on disjoint or ambiguous windows
 */

import {
  MAX_CAPTURE_CHARACTERS,
  MAX_OBSERVATION_DEPTH,
  MAX_OBSERVATION_NODES,
  MAX_SINGLE_MESSAGE_CAPTURE_CHARACTERS,
  type ObservationWalkBudget,
} from "./static";

export const CODEMIRROR_RECOVERY_LIMITS = {
  maxSteps: 2_000,
  maxWaitMs: 60_000,
  maxChars: MAX_SINGLE_MESSAGE_CAPTURE_CHARACTERS,
  maxLines: 50_000,
  settleMs: 24,
  maxNoProgressSteps: 4,
  maxOverlapRetries: 2,
  // Overlapping windows reread ~25-33% of lines at 0.75 viewport steps. Bound
  // cumulative work at 2x the single-message character ceiling and 1M node visits.
  maxReadCharacters: 2 * MAX_SINGLE_MESSAGE_CAPTURE_CHARACTERS,
  maxNodeVisits: 1_000_000,
} as const;

export type CodeMirrorSnapshotBudget = ObservationWalkBudget & {
  checkCharacters: (additional: number) => void;
  addCharacters: (additional: number) => void;
};

class CodeMirrorReadLimit extends Error {
  constructor(
    limit:
      | "snapshot depth"
      | "snapshot nodes"
      | "snapshot characters"
      | "cumulative nodes"
      | "cumulative characters",
  ) {
    super(`Virtualized code recovery exceeded its ${limit} read limit.`);
  }
}

export type LineNumberToken =
  { kind: "none" } | { kind: "valid"; value: number } | { kind: "invalid" };

export type WindowLineNumberValidation =
  | { status: "unnumbered" }
  | { status: "numbered"; numbers: number[] }
  | { status: "invalid"; reason: string };

export type CodeMirrorLineExtraction = {
  lines: string[];
  lineNumbers: (number | null)[];
  lineNumberTokens: LineNumberToken[];
  hasLeadingGap: boolean;
  hasIntermediateGap: boolean;
  hasTrailingGap: boolean;
  hasAnyGap: boolean;
  hadUnsupported: boolean;
};

export type CodeMirrorRecoveryResult =
  | {
      ok: true;
      value: string;
      lineCount: number;
      steps: number;
      hadUnsupported: boolean;
    }
  | {
      ok: false;
      reason: string;
      partialValue: string;
      hadUnsupported: boolean;
    };

const POSITIVE_INT_RE = /^[1-9]\d*$/u;

export function parseExplicitLineNumberRaw(
  raw: string | null,
): LineNumberToken {
  if (raw === null) return { kind: "none" };
  const trimmed = raw.trim();
  if (!POSITIVE_INT_RE.test(trimmed)) return { kind: "invalid" };
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n < 1) return { kind: "invalid" };
  return { kind: "valid", value: n };
}

export function validateWindowLineNumbers(
  tokens: readonly LineNumberToken[],
  expectStartAtOne: boolean,
): WindowLineNumberValidation {
  if (tokens.length === 0) return { status: "unnumbered" };

  let hasValid = false;
  let hasNone = false;
  const numbers: number[] = [];

  for (const tok of tokens) {
    if (tok.kind === "invalid") {
      return {
        status: "invalid",
        reason:
          "Virtualized code block contained invalid or unsafe explicit line numbers.",
      };
    }
    if (tok.kind === "none") {
      hasNone = true;
    } else {
      hasValid = true;
      numbers.push(tok.value);
    }
  }

  if (hasValid && hasNone) {
    return {
      status: "invalid",
      reason:
        "Virtualized code block contained mixed numbered and unnumbered lines.",
    };
  }
  if (!hasValid) return { status: "unnumbered" };

  if (expectStartAtOne && numbers[0] !== 1) {
    return {
      status: "invalid",
      reason:
        "Virtualized code block explicit line numbering did not start at line 1.",
    };
  }

  for (let i = 1; i < numbers.length; i++) {
    if (numbers[i]! !== numbers[i - 1]! + 1) {
      return {
        status: "invalid",
        reason:
          "Virtualized code block contained non-contiguous, descending, or duplicate line numbers.",
      };
    }
  }

  return { status: "numbered", numbers };
}

/**
 * Enumerates every exact suffix-prefix overlap length `k` in `[1..min(collected, incoming)]`
 * in strict `O(incoming.length)` time via KMP prefix function, preventing worst-case
 * quadratic blowup on repeated lines and detecting ambiguous multi-overlap matches.
 */
export function findAllSuffixPrefixOverlaps(
  collected: readonly string[],
  incoming: readonly string[],
): number[] {
  const maxK = Math.min(collected.length, incoming.length);
  if (maxK === 0) return [];

  const pi = new Int32Array(maxK);
  let k = 0;
  for (let i = 1; i < maxK; i++) {
    while (k > 0 && incoming[k] !== incoming[i]) {
      k = pi[k - 1]!;
    }
    if (incoming[k] === incoming[i]) {
      k++;
    }
    pi[i] = k;
  }

  let q = 0;
  const start = collected.length - maxK;
  for (let i = start; i < collected.length; i++) {
    const line = collected[i]!;
    while (q > 0 && (q === maxK || incoming[q] !== line)) {
      q = pi[q - 1]!;
    }
    if (incoming[q] === line) {
      q++;
    }
  }

  const overlaps: number[] = [];
  while (q > 0) {
    overlaps.push(q);
    q = pi[q - 1]!;
  }
  return overlaps;
}

function sameLineArray(
  a: readonly string[] | null,
  b: readonly string[],
): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function isGapSpacerElement(
  el: Element,
  budget: CodeMirrorSnapshotBudget | undefined,
): boolean {
  if (el.matches('.cm-gap, [class*="cm-gap"]')) return true;
  if (
    el.localName.toLowerCase() !== "div" ||
    el.getAttribute("aria-hidden") !== "true" ||
    el.childElementCount !== 0 ||
    !/\bheight\s*:\s*[1-9]/iu.test(el.getAttribute("style") ?? "")
  ) {
    return false;
  }
  if (!budget) return !(el.textContent ?? "").trim();

  // Avoid assembling all descendant text just to recognize an empty spacer.
  for (const node of el.childNodes) {
    budget.visitNode();
    if (
      node.nodeType !== Node.TEXT_NODE &&
      node.nodeType !== Node.CDATA_SECTION_NODE
    )
      continue;
    const text = node.nodeValue ?? "";
    budget.addCharacters(text.length);
    if (text.trim()) return false;
  }
  return true;
}

function readExplicitLineNumberToken(lineEl: Element): LineNumberToken {
  for (const attr of ["data-line-number", "data-line", "aria-posinset"]) {
    if (lineEl.hasAttribute(attr)) {
      return parseExplicitLineNumberRaw(lineEl.getAttribute(attr));
    }
  }
  return { kind: "none" };
}

const CM6_PADDING_GAP_THRESHOLD_PX = 40;

function readPaddingPx(
  el: Element,
  side: "paddingTop" | "paddingBottom",
): number {
  const view = el.ownerDocument?.defaultView;
  if (view && typeof view.getComputedStyle === "function") {
    const raw = view.getComputedStyle(el)?.[side];
    if (raw) {
      const parsed = Number.parseFloat(raw);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  const style = el.getAttribute("style") ?? "";
  const cssProp = side === "paddingTop" ? "padding-top" : "padding-bottom";
  const match = new RegExp(
    `(?:^|;)\\s*${cssProp}\\s*:\\s*([0-9.]+)px`,
    "iu",
  ).exec(style);
  if (match) {
    const parsed = Number.parseFloat(match[1]!);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

export function extractCodeMirrorSnapshot(
  cmContent: Element,
  extractLineText: (lineEl: Element) => {
    value: string;
    hadUnsupported: boolean;
  },
  budget?: CodeMirrorSnapshotBudget,
): CodeMirrorLineExtraction {
  const lines: string[] = [];
  const lineNumbers: (number | null)[] = [];
  const lineNumberTokens: LineNumberToken[] = [];
  let hadUnsupported = false;
  let hasLeadingGap = false;
  let hasIntermediateGap = false;
  let hasTrailingGap = false;
  let seenLine = false;
  let pendingGapAfterLine = false;

  for (const child of cmContent.children) {
    budget?.visitNode();
    if (isGapSpacerElement(child, budget)) {
      if (!seenLine) {
        hasLeadingGap = true;
      } else if (!hasIntermediateGap) {
        pendingGapAfterLine = true;
      }
      continue;
    }
    if (!child.matches(".cm-line")) continue;
    if (pendingGapAfterLine || hasIntermediateGap) {
      // Never concatenate fragments across an unproven intermediate gap as if contiguous.
      hasIntermediateGap = true;
      pendingGapAfterLine = false;
      continue;
    }
    seenLine = true;
    let onlyChild: Node | undefined;
    for (const node of child.childNodes) {
      budget?.visitNode();
      if (node.nodeType === Node.COMMENT_NODE) continue;
      if (onlyChild) {
        onlyChild = undefined;
        break;
      }
      onlyChild = node;
    }
    if (onlyChild instanceof Element && onlyChild.matches("br")) {
      budget?.addCharacters(1);
      lines.push("");
    } else {
      const res = extractLineText(child);
      budget?.addCharacters(res.value.length + 1);
      if (res.hadUnsupported) hadUnsupported = true;
      lines.push(res.value);
    }
    const tok = readExplicitLineNumberToken(child);
    lineNumberTokens.push(tok);
    lineNumbers.push(tok.kind === "valid" ? tok.value : null);
  }

  if (pendingGapAfterLine) {
    hasTrailingGap = true;
  }

  // CodeMirror 6 DocView also represents unmounted leading/trailing viewport lines
  // via significant padding-top / padding-bottom (>= 40px) on .cm-content without
  // inserting .cm-gap child divs. Detect this only when a verified scrollable code
  // container exists so ordinary non-scrollable styling never triggers false gaps.
  if (
    (!hasLeadingGap || !hasTrailingGap) &&
    lines.length > 0 &&
    findNestedCodeScroller(cmContent) !== null
  ) {
    if (
      !hasLeadingGap &&
      readPaddingPx(cmContent, "paddingTop") >= CM6_PADDING_GAP_THRESHOLD_PX
    ) {
      hasLeadingGap = true;
    }
    if (
      !hasTrailingGap &&
      readPaddingPx(cmContent, "paddingBottom") >= CM6_PADDING_GAP_THRESHOLD_PX
    ) {
      hasTrailingGap = true;
    }
  }

  return {
    lines,
    lineNumbers,
    lineNumberTokens,
    hasLeadingGap,
    hasIntermediateGap,
    hasTrailingGap,
    hasAnyGap: hasLeadingGap || hasIntermediateGap || hasTrailingGap,
    hadUnsupported,
  };
}

const MAX_OUTER_CODE_WRAPPER_HOPS = 8;

const FORBIDDEN_SCROLLER_BOUNDARY_SELECTOR = [
  "main",
  '[role="main"]',
  "article",
  "body",
  "html",
  "section",
  '[data-testid^="conversation-turn-"]',
  "[data-virtualized-turn]",
  "[data-turn-key]",
  "[data-message-author-role]",
  "[data-message-id]",
  "[data-user-message-bubble]",
  "[data-final-response]",
  "[data-response-body]",
  "[data-dil-response]",
].join(", ");

const NON_CODE_CONTENT_SELECTOR = [
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "dl",
  "table",
  "blockquote",
  "hr",
  "figure",
  "img",
  "picture",
  "canvas",
  "math",
  ".katex",
  "mjx-container",
  "[data-math]",
  "form",
  "iframe",
  "textarea",
].join(", ");

function isVerticallyScrollable(
  element: Element,
  view: Window | null | undefined,
): boolean {
  if (
    element.clientHeight <= 0 ||
    element.scrollHeight <= element.clientHeight + 1
  ) {
    return false;
  }
  if (!view) return true;
  const style = view.getComputedStyle(element);
  return /^(auto|scroll|overlay)$/u.test(style.overflowY);
}

function isVerifiedCodeSpecificWrapper(
  candidate: Element,
  editorBoundary: Element,
): boolean {
  if (candidate.matches(FORBIDDEN_SCROLLER_BOUNDARY_SELECTOR)) return false;
  if (candidate.querySelector(FORBIDDEN_SCROLLER_BOUNDARY_SELECTOR)) {
    return false;
  }

  // Must not contain another code editor or <pre> outside this editorBoundary
  // (allow an ancestor <pre> that directly wraps this editorBoundary).
  for (const other of candidate.querySelectorAll(".cm-editor, pre")) {
    if (
      other !== editorBoundary &&
      !editorBoundary.contains(other) &&
      !other.contains(editorBoundary)
    ) {
      return false;
    }
  }

  // Must not contain non-code prose/block content outside editorBoundary.
  for (const block of candidate.querySelectorAll(NON_CODE_CONTENT_SELECTOR)) {
    if (!editorBoundary.contains(block)) {
      return false;
    }
  }

  // Inspect direct/nested sibling text outside editorBoundary: allow only
  // whitespace, copy-button controls, or a short language header label (<= 32 chars).
  let nonButtonHeaderChars = 0;
  let valid = true;
  let visited = 0;
  function inspectOutside(container: Element) {
    for (const child of container.childNodes) {
      if (!valid || ++visited > 256) {
        valid = false;
        return;
      }
      if (child === editorBoundary) continue;
      if (child instanceof Element && editorBoundary.contains(child)) continue;
      if (child instanceof Element && child.contains(editorBoundary)) {
        inspectOutside(child);
        continue;
      }
      if (child.nodeType === Node.COMMENT_NODE) continue;
      if (child.nodeType === Node.TEXT_NODE) {
        const txt = (child.nodeValue ?? "").trim();
        if (!txt) continue;
        nonButtonHeaderChars += txt.length;
        if (nonButtonHeaderChars > 64 || !/^[a-z0-9+#._/:() -]+$/iu.test(txt)) {
          valid = false;
          return;
        }
        continue;
      }
      if (child instanceof Element) {
        if (child.matches('button, [role="button"], [role="toolbar"], svg')) {
          continue;
        }
        inspectOutside(child);
      }
    }
  }
  inspectOutside(candidate);
  return valid;
}

export function findNestedCodeScroller(cmContent: Element): Element | null {
  // Strictly bound nested scroller discovery to the intended code editor container,
  // or—if its internal scroller has no vertical scroll capacity—a verified
  // code-specific wrapper ancestor outside .cm-editor.
  // Never walk up into conversation-, message-, page-level, or unrelated scrollers.
  const boundary = cmContent.closest(".cm-editor") ?? cmContent.closest("pre");
  if (!boundary) return null;
  const view = cmContent.ownerDocument?.defaultView;

  // Pass 1: Prefer a genuinely scrollable container inside the editor boundary.
  let cur: Element | null = cmContent.parentElement;
  while (cur && boundary.contains(cur)) {
    if (cur.matches(FORBIDDEN_SCROLLER_BOUNDARY_SELECTOR)) break;
    if (isVerticallyScrollable(cur, view)) {
      return cur;
    }
    if (cur === boundary) break;
    cur = cur.parentElement;
  }

  // Pass 2: Bounded walk outside .cm-editor/<pre> for a verified code-specific wrapper.
  let outer: Element | null = boundary.parentElement;
  for (let hop = 0; hop < MAX_OUTER_CODE_WRAPPER_HOPS && outer; hop++) {
    if (outer.matches(FORBIDDEN_SCROLLER_BOUNDARY_SELECTOR)) break;
    if (isVerticallyScrollable(outer, view)) {
      if (isVerifiedCodeSpecificWrapper(outer, boundary)) {
        return outer;
      }
      break;
    }
    if (outer.querySelector(FORBIDDEN_SCROLLER_BOUNDARY_SELECTOR)) break;
    outer = outer.parentElement;
  }

  return null;
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      signal.reason ?? new DOMException("Aborted", "AbortError"),
    );
  }
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function recoverVirtualizedCodeMirror(
  cmContent: Element,
  extractLineText: (
    lineEl: Element,
    budget: CodeMirrorSnapshotBudget,
  ) => {
    value: string;
    hadUnsupported: boolean;
  },
  options: {
    signal?: AbortSignal;
    deadline?: number;
    maxChars?: number;
    maxSteps?: number;
    maxWaitMs?: number;
    settleMs?: number;
  } = {},
): Promise<CodeMirrorRecoveryResult> {
  const signal = options.signal;
  const maxChars = options.maxChars ?? CODEMIRROR_RECOVERY_LIMITS.maxChars;
  const maxSteps = options.maxSteps ?? CODEMIRROR_RECOVERY_LIMITS.maxSteps;
  const maxWaitMs = options.maxWaitMs ?? CODEMIRROR_RECOVERY_LIMITS.maxWaitMs;
  const settleMs = options.settleMs ?? CODEMIRROR_RECOVERY_LIMITS.settleMs;
  const nowStart = performance.now();
  const localDeadline = Math.min(
    nowStart + maxWaitMs,
    options.deadline ?? Infinity,
  );

  let recoveryNodes = 0;
  let recoveryCharacters = 0;
  function readSnapshot(): CodeMirrorLineExtraction | CodeMirrorReadLimit {
    let snapshotNodes = 0;
    let snapshotCharacters = 0;
    function checkCharacters(additional: number) {
      if (snapshotCharacters + additional > MAX_CAPTURE_CHARACTERS)
        throw new CodeMirrorReadLimit("snapshot characters");
      if (
        recoveryCharacters + additional >
        CODEMIRROR_RECOVERY_LIMITS.maxReadCharacters
      )
        throw new CodeMirrorReadLimit("cumulative characters");
    }
    const budget: CodeMirrorSnapshotBudget = {
      checkDepth(depth) {
        if (depth > MAX_OBSERVATION_DEPTH)
          throw new CodeMirrorReadLimit("snapshot depth");
      },
      visitNode() {
        signal?.throwIfAborted();
        if (++snapshotNodes > MAX_OBSERVATION_NODES)
          throw new CodeMirrorReadLimit("snapshot nodes");
        if (++recoveryNodes > CODEMIRROR_RECOVERY_LIMITS.maxNodeVisits)
          throw new CodeMirrorReadLimit("cumulative nodes");
      },
      checkCharacters,
      addCharacters(additional) {
        checkCharacters(additional);
        snapshotCharacters += additional;
        recoveryCharacters += additional;
      },
    };
    try {
      return extractCodeMirrorSnapshot(
        cmContent,
        (line) => extractLineText(line, budget),
        budget,
      );
    } catch (error) {
      if (error instanceof CodeMirrorReadLimit) return error;
      throw error;
    }
  }

  const initial = readSnapshot();
  if (initial instanceof CodeMirrorReadLimit)
    return {
      ok: false,
      reason: initial.message,
      partialValue: "",
      hadUnsupported: false,
    };
  const partialFallback = initial.lines.join("\n");
  let hadUnsupported = initial.hadUnsupported;

  if (!initial.hasAnyGap) {
    return {
      ok: true,
      value: partialFallback,
      lineCount: initial.lines.length,
      steps: 0,
      hadUnsupported,
    };
  }

  const scroller = findNestedCodeScroller(cmContent);
  if (!scroller || scroller.scrollHeight <= scroller.clientHeight + 1) {
    return {
      ok: false,
      reason:
        "Virtualized code block has unmaterialized lines without a scrollable code container.",
      partialValue: partialFallback,
      hadUnsupported,
    };
  }

  const originalTop = scroller.scrollTop;
  const originalLeft = scroller.scrollLeft;

  try {
    // Phase 1: Position nested scroller to top so line 1 is materialized.
    if (scroller.scrollTop > 1 || initial.hasLeadingGap) {
      scroller.scrollTo({ top: 0, left: originalLeft, behavior: "instant" });
      await sleepAbortable(settleMs, signal);
    }

    const collected: string[] = [];
    const collectedByLineNum = new Map<number, string>();
    let useExplicitNumbers = false;
    let maxCollectedLineNum = 0;
    let lastWindowFirstNum = 0;
    let prevWindowLines: string[] | null = null;
    let totalChars = 0;
    let steps = 0;
    let noProgress = 0;
    let overlapRetries = 0;
    let lastValidScrollTop = scroller.scrollTop;
    let prevLoopScrollTop = scroller.scrollTop;

    while (steps <= maxSteps) {
      signal?.throwIfAborted();
      if (!cmContent.isConnected || !scroller.isConnected) {
        return {
          ok: false,
          reason:
            "Virtualized code editor detached during bounded code recovery.",
          partialValue: collected.length
            ? collected.join("\n")
            : partialFallback,
          hadUnsupported,
        };
      }
      if (performance.now() >= localDeadline) {
        return {
          ok: false,
          reason:
            "Virtualized code recovery exceeded bounded time budget before reaching the end of the code block.",
          partialValue: collected.length
            ? collected.join("\n")
            : partialFallback,
          hadUnsupported,
        };
      }

      const snap = readSnapshot();
      if (snap instanceof CodeMirrorReadLimit)
        return {
          ok: false,
          reason: snap.message,
          partialValue: collected.length
            ? collected.join("\n")
            : partialFallback,
          hadUnsupported,
        };
      if (snap.hadUnsupported) hadUnsupported = true;

      if (snap.hasIntermediateGap) {
        return {
          ok: false,
          reason:
            "Virtualized code block contained an unrecoverable intermediate gap.",
          partialValue: collected.length
            ? collected.join("\n")
            : snap.lines.join("\n") || partialFallback,
          hadUnsupported,
        };
      }

      if (collected.length === 0) {
        if (snap.hasLeadingGap || snap.lines.length === 0) {
          if (noProgress < CODEMIRROR_RECOVERY_LIMITS.maxNoProgressSteps) {
            noProgress++;
            scroller.scrollTo({
              top: 0,
              left: originalLeft,
              behavior: "instant",
            });
            await sleepAbortable(settleMs, signal);
            continue;
          }
          return {
            ok: false,
            reason:
              "Virtualized code block retained an unmaterialized leading gap at top of container.",
            partialValue: snap.lines.join("\n") || partialFallback,
            hadUnsupported,
          };
        }

        const numValidation = validateWindowLineNumbers(
          snap.lineNumberTokens,
          true,
        );
        if (numValidation.status === "invalid") {
          return {
            ok: false,
            reason: numValidation.reason,
            partialValue: snap.lines.join("\n") || partialFallback,
            hadUnsupported,
          };
        }

        useExplicitNumbers = numValidation.status === "numbered";
        for (let i = 0; i < snap.lines.length; i++) {
          const line = snap.lines[i]!;
          collected.push(line);
          totalChars += line.length + 1;
          if (numValidation.status === "numbered") {
            const lineNum = numValidation.numbers[i]!;
            collectedByLineNum.set(lineNum, line);
            maxCollectedLineNum = lineNum;
          }
        }
        if (numValidation.status === "numbered") {
          lastWindowFirstNum = numValidation.numbers[0]!;
        }
        prevWindowLines = snap.lines;
        lastValidScrollTop = scroller.scrollTop;
        noProgress = 0;
      } else {
        const numValidation = validateWindowLineNumbers(
          snap.lineNumberTokens,
          false,
        );
        if (numValidation.status === "invalid") {
          return {
            ok: false,
            reason: numValidation.reason,
            partialValue: collected.join("\n"),
            hadUnsupported,
          };
        }

        // Never silently switch between numbered and unnumbered observation modes.
        if (useExplicitNumbers && numValidation.status !== "numbered") {
          return {
            ok: false,
            reason:
              "Virtualized code block transitioned from numbered to unnumbered lines during recovery.",
            partialValue: collected.join("\n"),
            hadUnsupported,
          };
        }
        if (!useExplicitNumbers && numValidation.status === "numbered") {
          return {
            ok: false,
            reason:
              "Virtualized code block transitioned from unnumbered to numbered lines during recovery.",
            partialValue: collected.join("\n"),
            hadUnsupported,
          };
        }

        let added = 0;
        if (useExplicitNumbers && numValidation.status === "numbered") {
          const nums = numValidation.numbers;
          const firstNum = nums[0]!;
          if (firstNum > maxCollectedLineNum + 1) {
            if (overlapRetries < CODEMIRROR_RECOVERY_LIMITS.maxOverlapRetries) {
              overlapRetries++;
              const stepFraction = overlapRetries === 1 ? 0.25 : 0.15;
              const backTop = Math.min(
                scroller.scrollTop,
                lastValidScrollTop +
                  Math.max(1, Math.floor(scroller.clientHeight * stepFraction)),
              );
              scroller.scrollTo({
                top: backTop,
                left: originalLeft,
                behavior: "instant",
              });
              await sleepAbortable(settleMs, signal);
              continue;
            }
            return {
              ok: false,
              reason:
                "Virtualized code block windows became disjoint during nested scroll recovery.",
              partialValue: collected.join("\n"),
              hadUnsupported,
            };
          }
          if (overlapRetries === 0 && firstNum < lastWindowFirstNum) {
            return {
              ok: false,
              reason:
                "Virtualized code block explicit line numbering restarted unexpectedly during recovery.",
              partialValue: collected.join("\n"),
              hadUnsupported,
            };
          }

          for (let i = 0; i < snap.lines.length; i++) {
            const num = nums[i]!;
            const line = snap.lines[i]!;
            const existing = collectedByLineNum.get(num);
            if (existing !== undefined) {
              if (existing !== line) {
                return {
                  ok: false,
                  reason:
                    "Virtualized code block content conflicted during nested scroll recovery.",
                  partialValue: collected.join("\n"),
                  hadUnsupported,
                };
              }
            } else {
              if (num !== maxCollectedLineNum + 1) {
                return {
                  ok: false,
                  reason:
                    "Virtualized code block line numbering had a non-contiguous jump during recovery.",
                  partialValue: collected.join("\n"),
                  hadUnsupported,
                };
              }
              collectedByLineNum.set(num, line);
              collected.push(line);
              maxCollectedLineNum = num;
              totalChars += line.length + 1;
              added++;
            }
          }
          lastWindowFirstNum = firstNum;
          overlapRetries = 0;
          lastValidScrollTop = scroller.scrollTop;
          prevWindowLines = snap.lines;
        } else {
          // Unnumbered mode: require a unique verified suffix-prefix overlap.
          const scrollUnchanged =
            Math.abs(scroller.scrollTop - lastValidScrollTop) < 0.5;
          if (scrollUnchanged && sameLineArray(prevWindowLines, snap.lines)) {
            overlapRetries = 0;
          } else {
            const overlaps = findAllSuffixPrefixOverlaps(collected, snap.lines);
            if (overlaps.length === 1) {
              const overlap = overlaps[0]!;
              const toAppend = snap.lines.slice(overlap);
              for (const line of toAppend) {
                collected.push(line);
                totalChars += line.length + 1;
                added++;
              }
              overlapRetries = 0;
              lastValidScrollTop = scroller.scrollTop;
              prevWindowLines = snap.lines;
            } else if (overlaps.length > 1) {
              if (
                overlapRetries < CODEMIRROR_RECOVERY_LIMITS.maxOverlapRetries
              ) {
                overlapRetries++;
                const stepFraction = overlapRetries === 1 ? 0.25 : 0.15;
                const retryStep = Math.max(
                  1,
                  Math.floor(scroller.clientHeight * stepFraction),
                );
                scroller.scrollTo({
                  top: lastValidScrollTop + retryStep,
                  left: originalLeft,
                  behavior: "instant",
                });
                await sleepAbortable(settleMs, signal);
                continue;
              }
              return {
                ok: false,
                reason:
                  "Virtualized code block contained ambiguous repeated-line overlap that could not be verified without risking silent line loss.",
                partialValue: collected.join("\n"),
                hadUnsupported,
              };
            } else {
              if (
                overlapRetries < CODEMIRROR_RECOVERY_LIMITS.maxOverlapRetries
              ) {
                overlapRetries++;
                const stepFraction = overlapRetries === 1 ? 0.25 : 0.15;
                const retryStep = Math.max(
                  1,
                  Math.floor(scroller.clientHeight * stepFraction),
                );
                scroller.scrollTo({
                  top: lastValidScrollTop + retryStep,
                  left: originalLeft,
                  behavior: "instant",
                });
                await sleepAbortable(settleMs, signal);
                continue;
              }
              return {
                ok: false,
                reason:
                  "Virtualized code block windows had no verifiable overlap during nested scroll recovery.",
                partialValue: collected.join("\n"),
                hadUnsupported,
              };
            }
          }
        }

        const scrollAdvanced =
          Math.abs(scroller.scrollTop - prevLoopScrollTop) >= 0.5;
        if (added > 0) {
          noProgress = 0;
        } else if (!scrollAdvanced) {
          noProgress++;
        }
      }
      prevLoopScrollTop = scroller.scrollTop;

      if (
        totalChars > maxChars ||
        collected.length > CODEMIRROR_RECOVERY_LIMITS.maxLines
      ) {
        return {
          ok: false,
          reason:
            "Virtualized code block exceeded bounded character or line recovery limit.",
          partialValue: collected.join("\n"),
          hadUnsupported,
        };
      }

      const maxScrollTop = Math.max(
        0,
        scroller.scrollHeight - scroller.clientHeight,
      );
      const atBottom = scroller.scrollTop >= maxScrollTop - 2;
      if (atBottom && !snap.hasTrailingGap && !snap.hasIntermediateGap) {
        return {
          ok: true,
          value: collected.join("\n"),
          lineCount: collected.length,
          steps,
          hadUnsupported,
        };
      }

      if (noProgress >= CODEMIRROR_RECOVERY_LIMITS.maxNoProgressSteps) {
        return {
          ok: false,
          reason:
            "Virtualized code block stopped making progress before trailing lines materialized.",
          partialValue: collected.join("\n"),
          hadUnsupported,
        };
      }

      if (steps >= maxSteps) break;
      steps++;
      const stepPx = Math.max(1, Math.floor(scroller.clientHeight * 0.55));
      const nextTop = Math.min(maxScrollTop, scroller.scrollTop + stepPx);
      const prevTop = scroller.scrollTop;
      scroller.scrollTo({
        top: nextTop,
        left: originalLeft,
        behavior: "instant",
      });
      if (Math.abs(scroller.scrollTop - prevTop) < 0.5 && atBottom) {
        noProgress++;
      }
      await sleepAbortable(settleMs, signal);
    }

    return {
      ok: false,
      reason:
        "Virtualized code recovery exceeded bounded step limit before reaching the end of the code block.",
      partialValue: collected.length ? collected.join("\n") : partialFallback,
      hadUnsupported,
    };
  } finally {
    if (scroller.isConnected) {
      try {
        scroller.scrollTo({
          top: originalTop,
          left: originalLeft,
          behavior: "instant",
        });
      } catch {
        // Ignore restoration errors if element became non-scrollable.
      }
    }
  }
}
