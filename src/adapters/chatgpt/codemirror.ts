/**
 * M4-01N / M6-01: Virtualized CodeMirror 6 detection (Stage A) and verified
 * bounded nested-scroll recovery (Stage B).
 *
 * Resource bounds (within outer job deadline & cancellation signal):
 * - maxSteps: 200 nested scroll steps per code block
 * - maxWaitMs: 6,000 ms per code block (clamped by outer job deadline)
 * - maxChars: 120,000 chars per code block (matches static per-operation budget)
 * - maxLines: 10,000 lines per code block
 * - maxNoProgressSteps: 4 consecutive non-advancing nested scroll ticks
 * - maxOverlapRetries: 2 smaller-step retries on disjoint or ambiguous windows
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

function readExplicitLineNumberToken(lineEl: Element): LineNumberToken {
  for (const attr of ["data-line-number", "data-line", "aria-posinset"]) {
    if (lineEl.hasAttribute(attr)) {
      return parseExplicitLineNumberRaw(lineEl.getAttribute(attr));
    }
  }
  return { kind: "none" };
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
  const lineNumberTokens: LineNumberToken[] = [];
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
    const tok = readExplicitLineNumberToken(child);
    lineNumberTokens.push(tok);
    lineNumbers.push(tok.kind === "valid" ? tok.value : null);
  }

  if (pendingGapAfterLine) {
    hasTrailingGap = true;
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

function findNestedCodeScroller(cmContent: Element): Element | null {
  // Strictly bound nested scroller discovery to the intended code editor container.
  // Never walk up into outer conversation scrollers (<main>, <article>, <body>, etc.).
  const boundary = cmContent.closest(".cm-editor") ?? cmContent.closest("pre");
  if (!boundary) return null;
  const view = cmContent.ownerDocument?.defaultView;
  let cur: Element | null = cmContent.parentElement;
  while (cur && boundary.contains(cur)) {
    if (cur.matches('main, [role="main"], article, body, html')) break;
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
    if (cur === boundary) break;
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

      const snap = extractCodeMirrorSnapshot(cmContent, extractLineText);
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
