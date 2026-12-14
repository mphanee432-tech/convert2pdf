import { describe, expect, it } from "vitest";
import {
  MAX_SELECTED_MESSAGES,
  parseMessageSelection,
} from "../../src/application/message-selection";
import {
  createInFlightGuard,
  createRenderGenerationGuard,
} from "../../src/application/preview-lifecycle";

describe("M7-03 message-selection parser", () => {
  it("parses single indices, comma lists, inclusive ranges, and mixed input in ascending order", () => {
    expect(parseMessageSelection("1")).toEqual({ ok: true, indices: [1] });
    expect(parseMessageSelection("1, 3, 5")).toEqual({
      ok: true,
      indices: [1, 3, 5],
    });
    expect(parseMessageSelection("1-3")).toEqual({
      ok: true,
      indices: [1, 2, 3],
    });
    expect(parseMessageSelection("1, 3-5, 8")).toEqual({
      ok: true,
      indices: [1, 3, 4, 5, 8],
    });
  });

  it("deduplicates and sorts out-of-order indices to preserve original conversation order", () => {
    expect(parseMessageSelection("5, 2-4, 3, 1, 5")).toEqual({
      ok: true,
      indices: [1, 2, 3, 4, 5],
    });
  });

  it("rejects empty, malformed, zero, negative, reversed, unsafe, and oversized inputs", () => {
    for (const bad of [
      "",
      "   ",
      ",1",
      "1,",
      "1,,2",
      "0",
      "-1",
      "1--3",
      "1-2-3",
      "5-3",
      "abc",
      "1.5",
      "9007199254740993",
      `1-${MAX_SELECTED_MESSAGES + 1}`,
      `${MAX_SELECTED_MESSAGES + 1}`,
    ]) {
      const res = parseMessageSelection(bad);
      expect(res.ok, `expected "${bad}" to be rejected`).toBe(false);
    }
  });

  it("enforces custom capture limits cleanly", () => {
    expect(parseMessageSelection("1-5", 5)).toEqual({
      ok: true,
      indices: [1, 2, 3, 4, 5],
    });
    expect(parseMessageSelection("1-6", 5).ok).toBe(false);
    expect(parseMessageSelection("6", 5).ok).toBe(false);
  });
});

describe("M7-03 preview lifecycle guards (R09 / R14)", () => {
  it("aborts superseded render generations and blocks stale writes after invalidation", () => {
    const guard = createRenderGenerationGuard();
    const g1 = guard.next();
    expect(guard.isCurrent(g1.id)).toBe(true);
    expect(g1.signal.aborted).toBe(false);

    const g2 = guard.next();
    expect(g1.signal.aborted).toBe(true);
    expect(guard.isCurrent(g1.id)).toBe(false);
    expect(guard.isCurrent(g2.id)).toBe(true);
    expect(g2.signal.aborted).toBe(false);

    guard.invalidate();
    expect(g2.signal.aborted).toBe(true);
    expect(guard.isCurrent(g2.id)).toBe(false);
  });

  it("prevents duplicate concurrent print execution and resets cleanly on exit", () => {
    const guard = createInFlightGuard();
    expect(guard.isActive()).toBe(false);
    expect(guard.tryEnter()).toBe(true);
    expect(guard.isActive()).toBe(true);
    expect(guard.tryEnter()).toBe(false);

    guard.exit();
    expect(guard.isActive()).toBe(false);
    expect(guard.tryEnter()).toBe(true);
    guard.exit();
  });
});
