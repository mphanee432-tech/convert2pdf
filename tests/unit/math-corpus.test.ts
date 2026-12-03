import fixture from "../../experiments/poc-04-07/fixture.html?raw";
import oracle from "../../experiments/poc-04-07/oracle.json";
import { expect, test } from "vitest";
const escape = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
test("corpus IDs and declared counts match the independent inventory", () => {
  const ids = [...fixture.matchAll(/\bid="([^"]+)"/gu)].map((m) => m[1]);
  expect(new Set(ids).size).toBe(ids.length);
  expect(oracle.math).toHaveLength(17);
  expect(oracle.unicode).toHaveLength(16);
  expect(oracle.mathCount).toBe(17);
  expect(oracle.unicodeCount).toBe(16);
  expect(ids.sort()).toEqual(
    [...oracle.math, ...oracle.unicode].map((c) => c.id).sort(),
  );
});
test("math source bytes and fallback expectations remain present", () => {
  for (const item of oracle.math) {
    const section = fixture.split(`id="${item.id}"`)[1]?.split("</section>")[0];
    expect(section).toBeDefined();
    if (item.source !== null)
      expect(
        item.id === "native" ? section?.replace(/>\s+</gu, "><") : section,
      ).toContain(item.id === "native" ? item.source : escape(item.source));
    expect(item.expectedDisposition).toBeTruthy();
  }
  expect(oracle.math.find((c) => c.id === "missing")?.source).toBeNull();
  expect(fixture).toContain('data-visual aria-hidden="true"');
  expect(fixture).toContain("&lt;img");
});
test("Unicode values and exact scalar sequences survive without normalization", () => {
  for (const item of oracle.unicode) {
    expect(fixture).toContain(`dir="auto">${item.text}</p>`);
    expect(Array.from(item.text as string, (c) => c.codePointAt(0))).toEqual(
      item.codePoints,
    );
  }
  expect(oracle.unicode.find((c) => c.id === "decomposed")?.codePoints).toEqual(
    [101, 769],
  );
  expect(oracle.unicode.find((c) => c.id === "zwj")?.codePoints).toEqual([
    128105, 8205, 128187,
  ]);
  expect(oracle.unicode.find((c) => c.id === "variation")?.codePoints).toEqual([
    9829, 65039,
  ]);
});
test("fixture has no executable or remote resource elements", () => {
  expect(fixture).not.toMatch(/<(script|iframe|img|link|object|embed)\b/iu);
  expect(fixture.match(/<[^>]+>/gu)?.join(" ")).not.toMatch(
    /\s(?:src|href|onerror|onload)=/iu,
  );
  expect(fixture).toContain("default-src 'none'");
});
