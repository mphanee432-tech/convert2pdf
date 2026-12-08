/**
 * M4-01N: Virtualized CodeMirror 6 detection (Stage A) and bounded nested-scroll
 * recovery (Stage B).
 *
 * Resource bounds (within outer job deadline & cancellation signal):
 * - maxSteps: 200 nested scroll steps per code block
 * - maxWaitMs: 6,000 ms per code block (clamped by outer job deadline)
 * - maxChars: 120,000 chars per code block (matches static per-operation budget)
 * - maxLines: 10,000 lines per code block
 * - maxNoProgressSteps: 4 consecutive non-advancing nested scroll ticks
 * - maxOverlapRetries: 2 smaller-step retries on disjoint nested windows
 */

export const CODEMIRROR_RECOVERY_LIMITS = {
  maxSteps: 200,
  maxWaitMs: 6_000,
  maxChars: 120_000,
  maxLines: 10_000,
  settleMs: 24,
  maxNoProgressSteps: 4,
  maxOverlapRetries: 2,
} as const;

export type CodeMirrorLineExtraction = {
  lines: string[];
  lineNumbers: (number | null)[];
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
    }
  | {
      ok: false;
      reason: string;
      partialValue: string;
    };

function isGapSpacerElement(el: Element): boolean {
  if (el.matches('.cm-gap, [class*="cm-gap"]')) return true;
  if (
    el.localName.toLowerCase() === "div" &&
    el.getAttribute("aria-hidden") === "true" &&
    el.childElementCount === 0 &&
    !(el.textContent ?? "").trim()
  ) {
    const style = el.getAttribute("style") ?? "";
    if (/\bheight\s*:\s*[1-9]/iu.test(style)) {
      return true;
    }
  }
  return false;
}

function readExplicitLineNumber(lineEl: Element): number | null {
  const raw =
    lineEl.getAttribute("data-line-number") ??
    lineEl.getAttribute("data-line") ??
    lineEl.getAttribute("aria-posinset");
  if (!raw) return null;
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

export function extractCodeMirrorSnapshot(
  cmContent: Element,
  extractLineText: (lineEl: Element) => {
    value: string;
    hadUnsupported: boolean;
  },
): CodeMirrorLineExtraction {
  const lines: string[] = [];
  const lineNumbers: (number | null)[] = [];
  let hadUnsupported = false;
  let hasLeadingGap = false;
  let hasIntermediateGap = false;
  let hasTrailingGap = false;
  let seenLine = false;
  let pendingGapAfterLine = false;

  for (const child of cmContent.children) {
    if (isGapSpacerElement(child)) {
      if (!seenLine) {
        hasLeadingGap = true;
      } else {
        pendingGapAfterLine = true;
      }
      continue;
    }
    if (!child.matches(".cm-line")) continue;
    if (pendingGapAfterLine) {
      hasIntermediateGap = true;
      pendingGapAfterLine = false;
    }
    seenLine = true;
    const meaningfulChildren = [...child.childNodes].filter(
      (n) => n.nodeType !== Node.COMMENT_NODE,
    );
    if (
      meaningfulChildren.length === 1 &&
      meaningfulChildren[0] instanceof Element &&
      meaningfulChildren[0].matches("br")
    ) {
      lines.push("");
    } else {
      const res = extractLineText(child);
      if (res.hadUnsupported) hadUnsupported = true;
      lines.push(res.value);
    }
    lineNumbers.push(readExplicitLineNumber(child));
  }

  if (pendingGapAfterLine) {
    hasTrailingGap = true;
  }

  return {
    lines,
    lineNumbers,
    hasLeadingGap,
    hasIntermediateGap,
    hasTrailingGap,
    hasAnyGap: hasLeadingGap || hasIntermediateGap || hasTrailingGap,
    hadUnsupported,
  };
}

function findNestedCodeScroller(cmContent: Element): Element | null {
  const editor = cmContent.closest(".cm-editor");
  const view = cmContent.ownerDocument?.defaultView;
  let cur: Element | null = cmContent.parentElement;
  while (cur) {
    if (cur.matches(".cm-scroller")) return cur;
    if (view) {
      const style = view.getComputedStyle(cur);
      if (
        /^(auto|scroll|overlay)$/u.test(style.overflowY) &&
        cur.clientHeight > 0 &&
        cur.scrollHeight > cur.clientHeight + 1
      ) {
        return cur;
      }
    }
    if (editor && cur === editor) break;
    cur = cur.parentElement;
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

function findLongestSuffixPrefixOverlap(
  collected: readonly string[],
  incoming: readonly string[],
): number {
  const maxK = Math.min(collected.length, incoming.length);
  for (let k = maxK; k >= 1; k--) {
    let match = true;
    const offset = collected.length - k;
    for (let i = 0; i < k; i++) {
      if (collected[offset + i] !== incoming[i]) {
        match = false;
        break;
      }
    }
    if (match) return k;
  }
  return 0;
}

function isContainedSubsequence(
  collected: readonly string[],
  incoming: readonly string[],
): boolean {
  if (incoming.length === 0 || incoming.length > collected.length) return false;
  const startMin = Math.max(0, collected.length - incoming.length - 8);
  for (let s = collected.length - incoming.length; s >= startMin; s--) {
    let ok = true;
    for (let i = 0; i < incoming.length; i++) {
      if (collected[s + i] !== incoming[i]) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

export async function recoverVirtualizedCodeMirror(
  cmContent: Element,
  extractLineText: (lineEl: Element) => {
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

  const initial = extractCodeMirrorSnapshot(cmContent, extractLineText);
  const partialFallback = initial.lines.join("\n");
  if (!initial.hasAnyGap) {
    return {
      ok: true,
      value: partialFallback,
      lineCount: initial.lines.length,
      steps: 0,
    };
  }

  const scroller = findNestedCodeScroller(cmContent);
  if (!scroller || scroller.scrollHeight <= scroller.clientHeight + 1) {
    return {
      ok: false,
      reason:
        "Virtualized code block has unmaterialized lines without a scrollable code container.",
      partialValue: partialFallback,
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
    let totalChars = 0;
    let steps = 0;
    let noProgress = 0;
    let overlapRetries = 0;
    let lastValidScrollTop = scroller.scrollTop;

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
        };
      }

      const snap = extractCodeMirrorSnapshot(cmContent, extractLineText);
      if (snap.hasIntermediateGap) {
        return {
          ok: false,
          reason:
            "Virtualized code block contained an unrecoverable intermediate gap.",
          partialValue: collected.length
            ? collected.join("\n")
            : partialFallback,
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
          };
        }
        const allNumbered =
          snap.lineNumbers.length > 0 &&
          snap.lineNumbers.every((n) => n !== null);
        useExplicitNumbers = allNumbered;
        for (let i = 0; i < snap.lines.length; i++) {
          const line = snap.lines[i]!;
          collected.push(line);
          totalChars += line.length + 1;
          if (useExplicitNumbers) {
            collectedByLineNum.set(snap.lineNumbers[i]!, line);
          }
        }
        lastValidScrollTop = scroller.scrollTop;
        noProgress = 0;
      } else {
        let added = 0;
        if (
          useExplicitNumbers &&
          snap.lineNumbers.length > 0 &&
          snap.lineNumbers.every((n) => n !== null)
        ) {
          const firstNum = snap.lineNumbers[0]!;
          const maxCollectedNum = Math.max(...collectedByLineNum.keys());
          if (firstNum > maxCollectedNum + 1) {
            if (overlapRetries < CODEMIRROR_RECOVERY_LIMITS.maxOverlapRetries) {
              overlapRetries++;
              const backTop = Math.min(
                scroller.scrollTop,
                lastValidScrollTop +
                  Math.max(1, Math.floor(scroller.clientHeight * 0.25)),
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
            };
          }
          for (let i = 0; i < snap.lines.length; i++) {
            const num = snap.lineNumbers[i]!;
            const line = snap.lines[i]!;
            const existing = collectedByLineNum.get(num);
            if (existing !== undefined) {
              if (existing !== line) {
                return {
                  ok: false,
                  reason:
                    "Virtualized code block content conflicted during nested scroll recovery.",
                  partialValue: collected.join("\n"),
                };
              }
            } else {
              collectedByLineNum.set(num, line);
              collected.push(line);
              totalChars += line.length + 1;
              added++;
            }
          }
          overlapRetries = 0;
          lastValidScrollTop = scroller.scrollTop;
        } else {
          const overlap = findLongestSuffixPrefixOverlap(collected, snap.lines);
          if (overlap > 0) {
            const toAppend = snap.lines.slice(overlap);
            for (const line of toAppend) {
              collected.push(line);
              totalChars += line.length + 1;
              added++;
            }
            overlapRetries = 0;
            lastValidScrollTop = scroller.scrollTop;
          } else if (isContainedSubsequence(collected, snap.lines)) {
            overlapRetries = 0;
          } else {
            if (overlapRetries < CODEMIRROR_RECOVERY_LIMITS.maxOverlapRetries) {
              overlapRetries++;
              const retryStep = Math.max(
                1,
                Math.floor(scroller.clientHeight * 0.25),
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
            };
          }
        }
        if (added > 0) noProgress = 0;
        else noProgress++;
      }

      if (
        totalChars > maxChars ||
        collected.length > CODEMIRROR_RECOVERY_LIMITS.maxLines
      ) {
        return {
          ok: false,
          reason:
            "Virtualized code block exceeded bounded character or line recovery limit.",
          partialValue: collected.join("\n"),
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
        };
      }

      if (noProgress >= CODEMIRROR_RECOVERY_LIMITS.maxNoProgressSteps) {
        return {
          ok: false,
          reason:
            "Virtualized code block stopped making progress before trailing lines materialized.",
          partialValue: collected.join("\n"),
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
