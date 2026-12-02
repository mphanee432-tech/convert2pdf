import { expect, test } from "vitest";
import { parseCapture } from "../../src/poc-01/udm";
import { isFixtureUrl } from "../../src/poc-01/scope";
import { toMarkdown } from "../../src/poc-01/markdown";

const url = "http://127.0.0.1:3456/poc-01/fixture.html";
function sample(children: unknown[]) {
  return {
    ok: true,
    document: {
      header: {
        schemaVersion: "poc-01/1",
        id: "123e4567-e89b-42d3-a456-426614174000",
        metadata: { title: "Fixture", capturedAt: "2026-12-02T00:00:00.000Z" },
        source: { adapterId: "poc-01-fixture", safeUrl: url, scope: "main" },
        coverage: "unknown",
        stopReason: "static-fixture",
      },
      diagnostics: [],
      blocks: [
        {
          type: "paragraph",
          id: "b0",
          provenance: { sourceOrder: 0 },
          children,
        },
      ],
    },
  };
}

test("limits source URLs to the marked experiment route on loopback HTTP", () => {
  expect(isFixtureUrl(url)).toBe(true);
  for (const invalid of [
    url + "?q=1",
    url + "#other",
    url.replace("http:", "https:"),
    url.replace("127.0.0.1", "example.org"),
    url.replace("fixture.html", "other.html"),
    url.replace("127.0.0.1", "user@127.0.0.1"),
    "garbage",
  ]) {
    expect(isFixtureUrl(invalid)).toBe(false);
  }
});

test("rejects unknown versions, malformed block shapes and invalid provenance", () => {
  const future = sample([]);
  future.document.header.schemaVersion = "2";
  const order = sample([]);
  order.document.blocks[0]!.provenance.sourceOrder = 1;
  expect(() => parseCapture(future)).toThrow(/unsupported document version/u);
  expect(() => parseCapture(order)).toThrow(/Invalid capture/u);
  expect(() => parseCapture(sample([{ type: "heading", level: 7 }]))).toThrow(
    /Invalid capture/u,
  );
});

test("rejects unsafe and invalid hyperlink destinations at the data boundary", () => {
  for (const href of [
    "javascript:void(0)",
    "data:text/html,hi",
    "file:///C:/Windows",
    "http://u:p@example.com/",
    "http://[",
    "/relative",
  ]) {
    expect(() =>
      parseCapture(sample([{ type: "link", href, children: [] }])),
    ).toThrow(/Invalid capture/u);
  }
});

test("rejects cyclic data and oversize values before recursive schema parsing", () => {
  const cycle: unknown[] = [];
  cycle.push(cycle);
  expect(() => parseCapture(sample(cycle))).toThrow(/validation limits/u);
  expect(() =>
    parseCapture(sample([{ type: "text", value: "x".repeat(400_001) }])),
  ).toThrow(/validation limits/u);
});

test("preserves non-ASCII spacing and escapes markup without executing it", () => {
  const result = parseCapture(
    sample([{ type: "text", value: "\u00a0e\u0301 [x] <img> ∑\u00a0" }]),
  );
  if (!result.ok) throw new Error("Invalid test data");
  expect(toMarkdown(result.document)).toBe(
    "\u00a0e\u0301 \\[x\\] \\<img\\> ∑\u00a0\n",
  );
});

test("escapes a prose line that resembles a thematic break", () => {
  const capture = parseCapture(sample([{ type: "text", value: " --- " }]));
  if (!capture.ok) throw new Error("Invalid test data");
  expect(toMarkdown(capture.document)).toBe("\\---\n");
});
