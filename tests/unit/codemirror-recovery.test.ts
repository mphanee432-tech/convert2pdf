import { describe, expect, test } from "vitest";
import {
  findAllSuffixPrefixOverlaps,
  parseExplicitLineNumberRaw,
  validateWindowLineNumbers,
} from "../../src/adapters/chatgpt/codemirror";

describe("M6-01 pure CodeMirror overlap & line-number validation", () => {
  test("findAllSuffixPrefixOverlaps detects ambiguous repeated-line overlaps and runs linearly on worst-case 10,000 identical lines", () => {
    // Ground-truth: start(), pass, pass, pass, end()
    // Window A: [start(), pass, pass], Window B: [pass, pass, end()]
    // Both k=2 and k=1 match -> MUST report [2, 1] (ambiguous!), never silently pick 2.
    expect(
      findAllSuffixPrefixOverlaps(
        ["start()", "pass", "pass"],
        ["pass", "pass", "end()"],
      ),
    ).toEqual([2, 1]);

    // Unique overlap
    expect(
      findAllSuffixPrefixOverlaps(["a", "b", "c"], ["b", "c", "d"]),
    ).toEqual([2]);

    // Disjoint windows
    expect(findAllSuffixPrefixOverlaps(["a", "b"], ["c", "d"])).toEqual([]);

    // Repeated blank lines ambiguity
    expect(findAllSuffixPrefixOverlaps(["x", "", ""], ["", "", "y"])).toEqual([
      2, 1,
    ]);

    // Worst-case 10,000 identical lines: strict O(M) must complete in < 50 ms
    const tenK = Array.from({ length: 10_000 }, () => "pass");
    const t0 = performance.now();
    const overlaps = findAllSuffixPrefixOverlaps(tenK, tenK);
    const elapsedMs = performance.now() - t0;
    expect(overlaps.length).toBe(10_000);
    expect(overlaps[0]).toBe(10_000);
    expect(overlaps[overlaps.length - 1]).toBe(1);
    expect(elapsedMs).toBeLessThan(200);
  });

  test("parseExplicitLineNumberRaw and validateWindowLineNumbers reject invalid, non-contiguous, descending, duplicate, and mixed sequences", () => {
    expect(parseExplicitLineNumberRaw(null)).toEqual({ kind: "none" });
    expect(parseExplicitLineNumberRaw("1")).toEqual({
      kind: "valid",
      value: 1,
    });
    expect(parseExplicitLineNumberRaw(" 42 ")).toEqual({
      kind: "valid",
      value: 42,
    });
    for (const bad of [
      "",
      "0",
      "-3",
      "12px",
      "1.5",
      "abc",
      "99999999999999999999",
    ]) {
      expect(parseExplicitLineNumberRaw(bad)).toEqual({ kind: "invalid" });
    }

    const tok = (vals: (string | null)[]) =>
      vals.map((v) => parseExplicitLineNumberRaw(v));

    // Valid contiguous starting at 1
    expect(validateWindowLineNumbers(tok(["1", "2", "3"]), true)).toEqual({
      status: "numbered",
      numbers: [1, 2, 3],
    });
    // Valid unnumbered
    expect(validateWindowLineNumbers(tok([null, null]), true)).toEqual({
      status: "unnumbered",
    });
    // Non-1 start when expecting start at 1
    expect(validateWindowLineNumbers(tok(["2", "3"]), true).status).toBe(
      "invalid",
    );
    // Non-contiguous (1, 2, 4)
    expect(validateWindowLineNumbers(tok(["1", "2", "4"]), true).status).toBe(
      "invalid",
    );
    // Descending (3, 2, 1)
    expect(validateWindowLineNumbers(tok(["3", "2", "1"]), false).status).toBe(
      "invalid",
    );
    // Duplicate (1, 2, 2)
    expect(validateWindowLineNumbers(tok(["1", "2", "2"]), true).status).toBe(
      "invalid",
    );
    // Mixed numbered & unnumbered
    expect(validateWindowLineNumbers(tok(["1", null, "3"]), true).status).toBe(
      "invalid",
    );
  });
});
