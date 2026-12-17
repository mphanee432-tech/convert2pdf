import katex from "katex";

// Bounded offline KaTeX MathML fallback ceilings (ADR 062 / ADR 086):
// - Actual Chromium A4 pagination fits ~14.6 equations/page on dense math-heavy
//   conversations (~15,000 equations / ~12.7M sanitized chars across 1,000 pages).
// - 20,000 equations / 40,000,000 aggregate sanitized MathML chars support
//   1,000 actual A4 math-heavy pages with headroom while remaining bounded.
// - Per-equation security bounds (8,192 input chars, brace depth 48, maxExpand
//   1,000, maxSize 10, trust: false, fresh macros: {}) remain unchanged.
export const KATEX_RENDER_LIMITS = {
  maxLatexInputChars: 8_192,
  maxBraceDepth: 48,
  maxEquationsPerDocument: 20_000,
  maxAggregateOutputChars: 40_000_000,
  maxExpand: 1_000,
  maxSize: 10,
} as const;

export type KatexRenderBudget = {
  equationsAttempted: number;
  aggregateOutputChars: number;
};

export function createKatexRenderBudget(): KatexRenderBudget {
  return { equationsAttempted: 0, aggregateOutputChars: 0 };
}

export type KatexMathMlResult =
  | { ok: true; mathml: string; unsupportedSymbol: boolean }
  | { ok: false; reason: string; budgetExceeded?: true };

/**
 * Strips only recognized outer TeX math delimiters on a temporary rendering input.
 * Never modifies the stored UDM source string.
 */
export function stripOuterMathDelimiters(raw: string): string {
  const trimmed = raw.trim();
  if (
    trimmed.length >= 4 &&
    trimmed.startsWith("$$") &&
    trimmed.endsWith("$$")
  ) {
    return trimmed.slice(2, -2).trim();
  }
  if (
    trimmed.length >= 4 &&
    trimmed.startsWith("\\[") &&
    trimmed.endsWith("\\]")
  ) {
    return trimmed.slice(2, -2).trim();
  }
  if (
    trimmed.length >= 4 &&
    trimmed.startsWith("\\(") &&
    trimmed.endsWith("\\)")
  ) {
    return trimmed.slice(2, -2).trim();
  }
  if (
    trimmed.length >= 2 &&
    trimmed.startsWith("$") &&
    trimmed.endsWith("$") &&
    !trimmed.startsWith("$$")
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function exceedsBraceDepth(tex: string, maxDepth: number): boolean {
  let depth = 0;
  let escaped = false;
  for (let i = 0; i < tex.length; i++) {
    const ch = tex[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === "{") {
      depth++;
      if (depth > maxDepth) return true;
    } else if (ch === "}") {
      depth = Math.max(0, depth - 1);
    }
  }
  return false;
}

/**
 * Offline, bounded, MathML-only KaTeX fallback renderer.
 * Uses a fresh macro context per expression, trust: false, throwOnError: true,
 * and validates output through the caller's strict MathML sanitizer.
 */
export function renderLatexToSafeMathML(
  originalLatex: string,
  displayMode: boolean,
  sanitizeMathML: (markup: string) => string | null,
  budget: KatexRenderBudget,
  signal?: AbortSignal,
): KatexMathMlResult {
  signal?.throwIfAborted();

  const remainingOutputChars =
    KATEX_RENDER_LIMITS.maxAggregateOutputChars - budget.aggregateOutputChars;
  const outputBudgetExceeded = {
    ok: false,
    budgetExceeded: true,
    reason:
      "Document exceeded aggregate offline MathML output budget; inert LaTeX source preserved.",
  } as const;

  if (
    budget.equationsAttempted >= KATEX_RENDER_LIMITS.maxEquationsPerDocument
  ) {
    return {
      ok: false,
      budgetExceeded: true,
      reason:
        "Document exceeded offline KaTeX equation rendering budget; inert LaTeX source preserved.",
    };
  }
  if (remainingOutputChars <= 0) return outputBudgetExceeded;

  const input = stripOuterMathDelimiters(originalLatex);
  if (!input) {
    return {
      ok: false,
      reason: "Empty LaTeX source could not be rendered.",
    };
  }
  if (input.length > KATEX_RENDER_LIMITS.maxLatexInputChars) {
    return {
      ok: false,
      reason:
        "LaTeX expression exceeded per-equation input length limit; inert source preserved.",
    };
  }
  if (exceedsBraceDepth(input, KATEX_RENDER_LIMITS.maxBraceDepth)) {
    return {
      ok: false,
      reason:
        "LaTeX expression exceeded nesting depth limit; inert source preserved.",
    };
  }

  budget.equationsAttempted++;
  let unsupportedSymbol = false;
  let rawHtml: string;
  try {
    rawHtml = katex.renderToString(input, {
      displayMode,
      output: "mathml",
      trust: false,
      strict: (code) => {
        if (code === "unknownSymbol") unsupportedSymbol = true;
        return "ignore";
      },
      throwOnError: true,
      maxExpand: KATEX_RENDER_LIMITS.maxExpand,
      maxSize: KATEX_RENDER_LIMITS.maxSize,
      macros: {},
    });
  } catch {
    return {
      ok: false,
      reason:
        "Offline KaTeX could not safely render this LaTeX expression; verbatim LaTeX source preserved.",
    };
  }

  signal?.throwIfAborted();

  const mathMatch = /<math\b[\s\S]*<\/math>/u.exec(rawHtml);
  if (!mathMatch) {
    return {
      ok: false,
      reason:
        "Offline KaTeX did not produce a valid MathML element; verbatim LaTeX source preserved.",
    };
  }

  const sanitized = sanitizeMathML(mathMatch[0]);
  if (!sanitized) {
    return {
      ok: false,
      reason:
        "Offline KaTeX MathML output failed strict presentation MathML sanitization; verbatim LaTeX source preserved.",
    };
  }

  if (sanitized.length > remainingOutputChars) return outputBudgetExceeded;
  budget.aggregateOutputChars += sanitized.length;
  return { ok: true, mathml: sanitized, unsupportedSymbol };
}
