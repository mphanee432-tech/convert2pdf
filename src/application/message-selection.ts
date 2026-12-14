/**
 * Maximum selectable message index / expanded selection size, aligned with
 * the existing dynamic capture message ceiling (DEFAULT_LIMITS.messages = 2_000).
 */
export const MAX_SELECTED_MESSAGES = 2_000;

export type MessageSelectionParseResult =
  { ok: true; indices: number[] } | { ok: false; error: string };

const SINGLE_INDEX_RE = /^[0-9]+$/u;
const RANGE_TOKEN_RE = /^([0-9]+)\s*-\s*([0-9]+)$/u;

function parseBoundedPositiveInt(
  raw: string,
  maxMessages: number,
): number | null {
  if (!SINGLE_INDEX_RE.test(raw)) return null;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > maxMessages) {
    return null;
  }
  return value;
}

/**
 * Pure parser for user-entered 1-based message selections.
 * Supports single indices ("1"), comma-separated lists ("1, 3, 5"),
 * inclusive ranges ("1-3"), and mixed input ("1, 3-5, 8").
 * Deduplicates and sorts ascending to preserve original conversation order.
 */
export function parseMessageSelection(
  raw: string,
  maxMessages = MAX_SELECTED_MESSAGES,
): MessageSelectionParseResult {
  const limit =
    Number.isSafeInteger(maxMessages) && maxMessages >= 1
      ? maxMessages
      : MAX_SELECTED_MESSAGES;

  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: false,
      error:
        "Enter at least one message number or range (for example: 1, 3-5).",
    };
  }

  const tokens = trimmed.split(",");
  const selected = new Set<number>();

  for (const rawToken of tokens) {
    const token = rawToken.trim();
    if (!token) {
      return {
        ok: false,
        error:
          "Message selection contains an empty item. Use comma-separated numbers or ranges (for example: 1, 3-5).",
      };
    }

    if (SINGLE_INDEX_RE.test(token)) {
      const n = parseBoundedPositiveInt(token, limit);
      if (n === null) {
        return {
          ok: false,
          error: `Message number "${token}" must be a whole number between 1 and ${limit}.`,
        };
      }
      selected.add(n);
      continue;
    }

    const rangeMatch = RANGE_TOKEN_RE.exec(token);
    if (rangeMatch) {
      const startRaw = rangeMatch[1] ?? "";
      const endRaw = rangeMatch[2] ?? "";
      const start = parseBoundedPositiveInt(startRaw, limit);
      const end = parseBoundedPositiveInt(endRaw, limit);
      if (start === null || end === null) {
        return {
          ok: false,
          error: `Message range "${token}" must use whole numbers between 1 and ${limit}.`,
        };
      }
      if (end < start) {
        return {
          ok: false,
          error: `Message range "${token}" is reversed. Use start-end with start <= end (for example: ${end}-${start}).`,
        };
      }
      const span = end - start + 1;
      if (span > limit) {
        return {
          ok: false,
          error: `Message range "${token}" exceeds the ${limit}-message capture limit.`,
        };
      }
      for (let i = start; i <= end; i++) {
        selected.add(i);
        if (selected.size > limit) {
          return {
            ok: false,
            error: `Selected message count exceeds the ${limit}-message capture limit.`,
          };
        }
      }
      continue;
    }

    return {
      ok: false,
      error: `Invalid message selection "${token}". Use positive numbers or ranges like 1, 3-5.`,
    };
  }

  if (selected.size === 0) {
    return {
      ok: false,
      error:
        "Enter at least one message number or range (for example: 1, 3-5).",
    };
  }

  return {
    ok: true,
    indices: [...selected].sort((a, b) => a - b),
  };
}
