import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { extractMath } from "./extract.ts";

const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
const oracle = JSON.parse(read("oracle.json"));
const fixture = read("fixture.html");

test("extracts the ordered fixture against the independent oracle", async ({
  page,
  context,
}) => {
  const events = [];
  await context.route("**/*", async (route) => {
    events.push("resource request");
    await route.abort();
  });
  page.on("dialog", async (dialog) => {
    events.push("script dialog");
    await dialog.dismiss();
  });
  page.on("pageerror", () => events.push("page error"));
  page.on("console", (message) => {
    if (message.type() === "error") events.push(message.text());
  });
  await page.setContent(fixture);
  const original = await page.content();
  const { cases, error } = await page.evaluate(extractMath);
  expect(error).toBeNull();
  expect(cases).toHaveLength(oracle.mathCount);
  expect(cases.map((item) => item.id)).toEqual(
    oracle.math.map((item) => item.id),
  );
  expect(
    cases.filter((item) =>
      ["literal-tex", "serialized-mathml"].includes(item.representation),
    ),
  ).toHaveLength(14);
  for (const [index, expected] of oracle.math.entries()) {
    const actual = cases[index];
    if (
      expected.representation === "literal-mathml" &&
      expected.expectedDisposition === "preserve"
    ) {
      expect(actual.representation).toBe("serialized-mathml");
      expect(actual.diagnostic).toBe("dom-serialization");
      const sameTree = await page.evaluate(
        ([serialized, reference]) => {
          const parse = (xml) =>
            new DOMParser().parseFromString(xml, "application/xml")
              .documentElement;
          const tree = parse(serialized);
          return (
            tree.localName === "math" && tree.isEqualNode(parse(reference))
          );
        },
        [actual.source, expected.source],
      );
      expect(sameTree, expected.id).toBe(true);
      continue;
    }
    const [representation, diagnostic] =
      expected.representation === "literal-tex"
        ? ["literal-tex", "syntax-unvalidated"]
        : expected.source === null
          ? ["none", "source-unavailable"]
          : ["inert-text", "markup-text-only"];
    expect(actual).toEqual({
      id: expected.id,
      representation,
      source: expected.source,
      diagnostic,
    });
  }
  expect(await page.content()).toBe(original);
  expect(await page.locator("img, script, [onerror]").count()).toBe(0);
  expect(events).toEqual([]);
});

test("retains repeated equations, whitespace and distinct Unicode sequences", async ({
  page,
}) => {
  const source = " \t e\u0301  é\n x  ";
  await page.setContent(
    ["first", "second"]
      .map(
        (id) =>
          `<section id="${id}" data-kind="math"><pre>${source}</pre></section>`,
      )
      .join(""),
  );
  const { cases, error } = await page.evaluate(extractMath);
  expect(error).toBeNull();
  expect(cases).toEqual(
    ["first", "second"].map((id) => ({
      id,
      representation: "literal-tex",
      source,
      diagnostic: "syntax-unvalidated",
    })),
  );
});

test("rejects over-budget traversal without partial equations", async ({
  page,
}) => {
  for (const [html, reason] of [
    ["<i></i>".repeat(1024), "node-limit"],
    ["a".repeat(65537), "size-limit"],
    [
      `<i ${Array.from({ length: 33 }, (_, i) => `a${i}`).join(" ")}></i>`,
      "attribute-limit",
    ],
  ]) {
    await page.setContent(html);
    expect(await page.evaluate(extractMath)).toEqual({
      cases: [],
      error: reason,
    });
  }
});
