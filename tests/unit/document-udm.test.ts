import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import oracle from "../../experiments/poc-04-07/oracle.json";
import {
  PROVISIONAL_VALIDATION_LIMITS,
  UDM_SCHEMA_VERSION,
  UdmBudgetError,
  createDocumentReader,
  enforceUdmBudget,
  parseDocumentChunk,
  parseDocumentSnapshot,
} from "../../src/document";
import type { Block, DocumentSnapshot } from "../../src/document";

const chartBytes = readFileSync(
  new URL("../../experiments/poc-05/synthetic-chart.png", import.meta.url),
);

function buildFullSnapshot(): DocumentSnapshot {
  let order = 0;
  const next = (sourceId?: string) => ({
    sourceOrder: order++,
    ...(sourceId ? { sourceId } : {}),
  });

  const blocks: Block[] = [
    {
      id: "h1",
      provenance: next("src-h1"),
      styleId: "style-heading-accent",
      type: "heading",
      level: 1,
      children: [{ type: "text", value: "M1-01 Production UDM Fixture" }],
    },
    {
      id: "p-rich",
      provenance: next(),
      type: "paragraph",
      children: [
        { type: "text", value: "Bold italic", marks: ["bold", "italic"] },
        { type: "text", value: " + " },
        { type: "inline-code", value: "const  x =\t1;", marks: ["bold"] },
        { type: "text", value: " + " },
        {
          type: "link",
          href: "https://example.org/docs",
          marks: ["underline"],
          children: [{ type: "text", value: "Spec", marks: ["italic"] }],
        },
        { type: "citation", label: "[1]", href: "https://example.org/ref" },
        {
          type: "inline-math",
          marks: ["bold"],
          math: {
            sourceKind: "latex",
            displayMode: false,
            originalLatex: "x^2 + y_1",
            derivedMathml:
              '<math xmlns="http://www.w3.org/1998/Math/MathML"><msup><mi>x</mi><mn>2</mn></msup></math>',
          },
        },
        { type: "inline-image", assetId: "asset-chart", alt: "Inline chart" },
        { type: "break" },
        {
          type: "text",
          value: '<script>alert("xss")</script><img src=x onerror=alert(1)>',
        },
      ],
    },
    {
      id: "bq-1",
      provenance: next(),
      type: "blockquote",
      children: [
        {
          id: "bq-p1",
          provenance: next(),
          type: "paragraph",
          children: [{ type: "text", value: "Quoted semantic block." }],
        },
      ],
    },
    {
      id: "hr-1",
      provenance: next(),
      type: "horizontal-rule",
    },
    {
      id: "code-1",
      provenance: next(),
      type: "code",
      language: "ts",
      value: "  function keepWhitespace(x: number) {\n\treturn x + 1;  \n  }\n",
    },
    {
      id: "list-1",
      provenance: next(),
      type: "list",
      ordered: true,
      start: 1,
      items: [
        [
          {
            id: "li-1-p",
            provenance: next(),
            type: "paragraph",
            children: [{ type: "text", value: "First item" }],
          },
          {
            id: "li-1-nested",
            provenance: next(),
            type: "list",
            ordered: false,
            start: 1,
            items: [
              [
                {
                  id: "li-1-nested-p",
                  provenance: next(),
                  type: "paragraph",
                  children: [{ type: "text", value: "Nested bullet" }],
                },
              ],
            ],
          },
        ],
      ],
    },
    {
      id: "table-merged-nested",
      provenance: next(),
      type: "table",
      caption: [{ type: "text", value: "Merged and nested table" }],
      rows: [
        [
          {
            header: true,
            colSpan: 2,
            children: [
              {
                id: "t-h1",
                provenance: next(),
                type: "paragraph",
                children: [{ type: "text", value: "Header" }],
              },
            ],
          },
          {
            header: true,
            children: [
              {
                id: "t-h2",
                provenance: next(),
                type: "paragraph",
                children: [{ type: "text", value: "Nested" }],
              },
            ],
          },
        ],
        [
          {
            rowSpan: 2,
            children: [
              {
                id: "t-r1c1",
                provenance: next(),
                type: "paragraph",
                children: [{ type: "text", value: "Span 2" }],
              },
            ],
          },
          {
            children: [
              {
                id: "t-r1c2",
                provenance: next(),
                type: "paragraph",
                children: [{ type: "text", value: "R1C2" }],
              },
            ],
          },
          {
            children: [
              {
                id: "t-nested",
                provenance: next(),
                type: "table",
                rows: [
                  [
                    {
                      children: [
                        {
                          id: "t-nested-p",
                          provenance: next(),
                          type: "paragraph",
                          children: [{ type: "text", value: "Inner cell" }],
                        },
                      ],
                    },
                  ],
                ],
              },
            ],
          },
        ],
        [
          {
            children: [
              {
                id: "t-r2c2",
                provenance: next(),
                type: "paragraph",
                children: [{ type: "text", value: "R2C2" }],
              },
            ],
          },
          {
            children: [
              {
                id: "t-r2c3",
                provenance: next(),
                type: "paragraph",
                children: [{ type: "text", value: "R2C3" }],
              },
            ],
          },
        ],
      ],
    },
    {
      id: "fig-1",
      provenance: next(),
      type: "figure",
      caption: [{ type: "text", value: "Synthetic chart figure" }],
      children: [
        {
          id: "img-1",
          provenance: next(),
          type: "image",
          assetId: "asset-chart",
          alt: "Synthetic chart",
        },
      ],
    },
    {
      id: "widget-1",
      provenance: next(),
      type: "widget",
      snapshotAssetId: "asset-chart",
      dataAssetId: "asset-widget-data",
      children: [
        {
          id: "widget-p1",
          provenance: next(),
          type: "paragraph",
          children: [{ type: "text", value: "Accessible widget summary." }],
        },
      ],
    },
    // Repeated identical conversation messages retained with distinct IDs and timestamps.
    {
      id: "msg-m03",
      provenance: next("m03"),
      type: "conversation-message",
      role: "user",
      sourceTimestamp: "2026-12-01T09:00:00Z",
      children: [
        {
          id: "msg-m03-p",
          provenance: next(),
          type: "paragraph",
          children: [{ type: "text", value: "Repeat this line." }],
        },
      ],
    },
    {
      id: "msg-m05",
      provenance: next("m05"),
      type: "conversation-message",
      role: "user",
      sourceTimestamp: "2026-12-01T09:05:00Z",
      children: [
        {
          id: "msg-m05-p",
          provenance: next(),
          type: "paragraph",
          children: [{ type: "text", value: "Repeat this line." }],
        },
      ],
    },
  ];

  // Reuse all 17 math/fallback cases from independent POC-04/07 oracle.
  for (const item of oracle.math) {
    if (item.representation === "literal-tex" && item.source) {
      blocks.push({
        id: `math-${item.id}`,
        provenance: next(item.id),
        type: "equation",
        math: {
          sourceKind: "latex",
          displayMode: item.id !== "inline",
          originalLatex: item.source,
          ...(item.expectedDisposition !== "preserve"
            ? { diagnostic: item.expectedDisposition }
            : {}),
        },
      });
    } else if (
      item.representation === "literal-mathml" &&
      item.expectedDisposition === "preserve" &&
      item.source
    ) {
      blocks.push({
        id: `math-${item.id}`,
        provenance: next(item.id),
        type: "equation",
        math: {
          sourceKind: "mathml",
          displayMode: true,
          originalMathml: item.source,
        },
      });
    } else if (item.id === "missing") {
      blocks.push({
        id: `math-${item.id}`,
        provenance: next(item.id),
        type: "equation",
        math: {
          sourceKind: "unavailable",
          displayMode: true,
          fallbackAssetId: "asset-chart",
          diagnostic: item.expectedDisposition,
        },
      });
    } else {
      blocks.push({
        id: `math-${item.id}`,
        provenance: next(item.id),
        type: "unsupported",
        reason: item.category,
        diagnostic: item.expectedDisposition,
        inertText: item.source,
      });
    }
  }

  // Reuse all 16 Unicode samples from independent POC-04/07 oracle.
  for (const item of oracle.unicode) {
    blocks.push({
      id: `unicode-${item.id}`,
      provenance: next(item.id),
      dir: "auto",
      type: "paragraph",
      children: [{ type: "text", value: item.text }],
    });
  }

  return {
    header: {
      schemaVersion: UDM_SCHEMA_VERSION,
      id: "123e4567-e89b-42d3-a456-426614174101",
      metadata: {
        title: "M1-01 Synthetic Oracle Document",
        lang: "en",
        dir: "auto",
        capturedAt: "2026-12-04T12:00:00.000Z",
      },
      source: {
        adapterId: "m1-unit-fixture",
        safeUrl: "https://example.org/conversation/1",
        scope: "messages",
      },
      coverage: "known-complete",
      stopReason: "edges",
    },
    blocks,
    assets: [
      {
        id: "asset-chart",
        kind: "raster",
        mime: "image/png",
        bytes: chartBytes.length,
        width: 320,
        height: 240,
        alt: "Synthetic chart",
      },
      {
        id: "asset-widget-data",
        kind: "widget-data",
        mime: "application/json",
        bytes: 18,
      },
    ],
    diagnostics: [
      {
        code: "math-fallback",
        severity: "warning",
        blockId: "math-missing",
        message:
          "Original math source unavailable; visual fallback referenced.",
      },
    ],
    styles: [
      {
        id: "style-heading-accent",
        textAlign: "start",
        fontWeight: "bold",
        color: "#1a2b3c",
      },
    ],
  };
}

test("validates approved structures, allowlisted styles, formatted links/code/math, and immutable DocumentReader", async () => {
  const raw = buildFullSnapshot();
  const chartBlob = new Blob([chartBytes], { type: "image/png" });
  const dataBlob = new Blob(['{"ok":true,"n":1}\n'], {
    type: "application/json",
  });
  const reader = createDocumentReader(
    raw,
    new Map([
      ["asset-chart", chartBlob],
      ["asset-widget-data", dataBlob],
    ]),
  );

  expect(reader.header.schemaVersion).toBe(UDM_SCHEMA_VERSION);
  expect(Object.isFrozen(reader.header)).toBe(true);
  expect(Object.isFrozen(reader.assets)).toBe(true);
  expect(Object.isFrozen(reader.styles)).toBe(true);
  expect(reader.styles).toHaveLength(1);

  const firstPass: Block[] = [];
  for await (const block of reader.blocks()) firstPass.push(block);
  const secondPass: Block[] = [];
  for await (const block of reader.blocks()) secondPass.push(block);
  expect(firstPass).toEqual(secondPass);
  expect(firstPass).toHaveLength(raw.blocks.length);

  // Exact code whitespace preserved.
  const codeBlock = firstPass.find((b) => b.id === "code-1");
  expect(codeBlock?.type === "code" ? codeBlock.value : null).toBe(
    "  function keepWhitespace(x: number) {\n\treturn x + 1;  \n  }\n",
  );

  // Binary asset retrieval verified.
  const fetched = await reader.getAsset("asset-chart");
  expect(fetched?.size).toBe(chartBytes.length);
  expect(fetched?.type).toBe("image/png");
  expect(await reader.getAsset("nonexistent")).toBeUndefined();
});

test("preserves all 17 math oracle cases, all 16 exact Unicode sequences, and repeated identical messages", async () => {
  const raw = buildFullSnapshot();
  const reader = createDocumentReader(raw);
  const blocks: Block[] = [];
  for await (const block of reader.blocks()) blocks.push(block);

  for (const exp of oracle.unicode) {
    const block = blocks.find((b) => b.id === `unicode-${exp.id}`);
    expect(block?.type).toBe("paragraph");
    const value =
      block?.type === "paragraph" && block.children[0]?.type === "text"
        ? block.children[0].value
        : "";
    expect(value).toBe(exp.text);
    expect(Array.from(value, (c) => c.codePointAt(0))).toEqual(exp.codePoints);
  }

  for (const item of oracle.math) {
    const block = blocks.find((b) => b.id === `math-${item.id}`);
    expect(block).toBeDefined();
  }

  const m03 = blocks.find((b) => b.id === "msg-m03");
  const m05 = blocks.find((b) => b.id === "msg-m05");
  expect(m03?.type === "conversation-message" && m03.sourceTimestamp).toBe(
    "2026-12-01T09:00:00Z",
  );
  expect(m05?.type === "conversation-message" && m05.sourceTimestamp).toBe(
    "2026-12-01T09:05:00Z",
  );
  expect(reader.header.metadata.capturedAt).toBe("2026-12-04T12:00:00.000Z");
});

test("rejects unsupported schema versions, duplicate IDs, non-monotonic sourceOrder, and unresolved asset/style refs", () => {
  const base = buildFullSnapshot();

  expect(() =>
    parseDocumentSnapshot({
      ...base,
      header: { ...base.header, schemaVersion: "0.9.0" },
    }),
  ).toThrow(/Unsupported UDM schema version/u);

  expect(() =>
    parseDocumentSnapshot({
      ...base,
      blocks: [
        {
          id: "dup",
          provenance: { sourceOrder: 0 },
          type: "horizontal-rule",
        },
        {
          id: "dup",
          provenance: { sourceOrder: 1 },
          type: "horizontal-rule",
        },
      ],
    }),
  ).toThrow(/Duplicate block id/u);

  expect(() =>
    parseDocumentSnapshot({
      ...base,
      blocks: [
        {
          id: "b0",
          provenance: { sourceOrder: 5 },
          type: "horizontal-rule",
        },
        {
          id: "b1",
          provenance: { sourceOrder: 2 },
          type: "horizontal-rule",
        },
      ],
    }),
  ).toThrow(/Non-monotonic sourceOrder/u);

  expect(() =>
    parseDocumentSnapshot({
      ...base,
      blocks: [
        {
          id: "img-dangling",
          provenance: { sourceOrder: 0 },
          type: "image",
          assetId: "missing-asset",
        },
      ],
      assets: [],
    }),
  ).toThrow(/Unresolved asset reference/u);

  expect(() =>
    parseDocumentSnapshot({
      ...base,
      blocks: [
        {
          id: "styled-dangling",
          provenance: { sourceOrder: 0 },
          styleId: "missing-style",
          type: "horizontal-rule",
        },
      ],
      assets: [],
      styles: [],
    }),
  ).toThrow(/Unresolved style reference/u);
});

test("rejects invalid table geometry, unsafe URLs, non-allowlisted style values, and fabricated unavailable math", () => {
  const base = buildFullSnapshot();

  expect(() =>
    parseDocumentSnapshot({
      ...base,
      blocks: [
        {
          id: "bad-table",
          provenance: { sourceOrder: 0 },
          type: "table",
          rows: [
            [
              {
                rowSpan: 3,
                children: [
                  {
                    id: "c1",
                    provenance: { sourceOrder: 1 },
                    type: "horizontal-rule",
                  },
                ],
              },
            ],
          ],
        },
      ],
      assets: [],
    }),
  ).toThrow(/Invalid or overlapping table/u);

  expect(() =>
    parseDocumentSnapshot({
      ...base,
      blocks: [
        {
          id: "bad-link",
          provenance: { sourceOrder: 0 },
          type: "paragraph",
          children: [
            {
              type: "link",
              href: "javascript:alert(1)",
              children: [{ type: "text", value: "click" }],
            },
          ],
        },
      ],
      assets: [],
    }),
  ).toThrow(/Invalid UDM snapshot/u);

  expect(() =>
    parseDocumentSnapshot({
      ...base,
      styles: [{ id: "bad-css", color: "url(javascript:alert(1))" }],
    }),
  ).toThrow(/Allowlisted style color/u);

  expect(() =>
    parseDocumentSnapshot({
      ...base,
      blocks: [
        {
          id: "bad-math",
          provenance: { sourceOrder: 0 },
          type: "equation",
          math: {
            sourceKind: "unavailable",
            displayMode: true,
            originalLatex: "x^2",
          },
        },
      ],
      assets: [],
    }),
  ).toThrow(/Unavailable math must not fabricate/u);
});

test("enforces bounded recursion depth and provisional per-call validation budgets on chunks and snapshots", () => {
  const base = buildFullSnapshot();

  let nested: Block = {
    id: "leaf",
    provenance: { sourceOrder: 0 },
    type: "horizontal-rule",
  };
  for (let i = 1; i <= 20; i++) {
    nested = {
      id: `bq-${i}`,
      provenance: { sourceOrder: i },
      type: "blockquote",
      children: [nested],
    };
  }
  expect(() =>
    parseDocumentChunk({ chunkIndex: 0, blocks: [nested] }, { maxDepth: 10 }),
  ).toThrow(/maximum recursion depth/u);

  expect(() => parseDocumentSnapshot(base, { maxNodesPerCall: 50 })).toThrow(
    /provisional node validation limit/u,
  );

  // ADR 081: production node budget is 2,000,000 while maxDepth (64) and maxCharsPerCall (2,000,000) remain unchanged.
  expect(PROVISIONAL_VALIDATION_LIMITS).toEqual({
    maxDepth: 64,
    maxNodesPerCall: 2_000_000,
    maxCharsPerCall: 2_000_000,
  });
  expect(() => enforceUdmBudget(new Array(1_999_999).fill(0))).not.toThrow();
  let overNodeErr: unknown;
  try {
    enforceUdmBudget(new Array(2_000_000).fill(0));
  } catch (err) {
    overNodeErr = err;
  }
  expect(overNodeErr).toBeInstanceOf(UdmBudgetError);
  expect((overNodeErr as UdmBudgetError).code).toBe("budget-nodes");
});
