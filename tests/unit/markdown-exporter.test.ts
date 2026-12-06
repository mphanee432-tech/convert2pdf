import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import oracle from "../../experiments/poc-04-07/oracle.json";
import { UDM_SCHEMA_VERSION, createDocumentReader } from "../../src/document";
import type { Block, DocumentSnapshot } from "../../src/document";
import { serializeDocumentToMarkdown } from "../../src/exporters/markdown";

function makeSnapshot(
  blocks: Block[],
  overrides: Partial<DocumentSnapshot> = {},
): DocumentSnapshot {
  return {
    header: {
      schemaVersion: UDM_SCHEMA_VERSION,
      id: "123e4567-e89b-42d3-a456-426614174500",
      metadata: {
        title: "ChatGPT Export <Test>",
        lang: "en",
        dir: "ltr",
        capturedAt: "2026-12-05T12:00:00.000Z",
      },
      source: {
        adapterId: "chatgpt",
        safeUrl: "https://chatgpt.com/c/example-1",
        scope: "messages",
      },
      coverage: "known-complete",
      stopReason: "edges",
    },
    blocks,
    assets: [],
    diagnostics: [],
    ...overrides,
  };
}

test("serializes headings, nested marks, lists, blockquotes, links, inline/fenced code, and generated role labels", async () => {
  let order = 0;
  const p = (sourceId?: string) => ({
    sourceOrder: order++,
    ...(sourceId ? { sourceId } : {}),
  });

  const snapshot = makeSnapshot([
    {
      id: "m1",
      provenance: p("msg-1"),
      type: "conversation-message",
      role: "user",
      sourceTimestamp: "2026-12-05T11:55:00Z",
      children: [
        {
          id: "h2",
          provenance: p(),
          type: "heading",
          level: 2,
          children: [{ type: "text", value: "Overview" }],
        },
        {
          id: "p1",
          provenance: p(),
          type: "paragraph",
          children: [
            { type: "text", value: "Bold italic", marks: ["bold", "italic"] },
            { type: "text", value: " and " },
            { type: "inline-code", value: "a `b` c", marks: ["underline"] },
            { type: "break" },
            {
              type: "link",
              href: "https://example.org/a?x=1&y=2|3",
              children: [{ type: "text", value: "Safe Link" }],
            },
            { type: "text", value: " " },
            { type: "citation", label: "[1]", href: "https://example.org/ref" },
          ],
        },
      ],
    },
    {
      id: "m2",
      provenance: p("msg-2"),
      type: "conversation-message",
      role: "assistant",
      children: [
        {
          id: "bq",
          provenance: p(),
          type: "blockquote",
          children: [
            {
              id: "bq-p",
              provenance: p(),
              type: "paragraph",
              children: [{ type: "text", value: "Quoted line" }],
            },
          ],
        },
        {
          id: "hr",
          provenance: p(),
          type: "horizontal-rule",
        },
        {
          id: "list-a",
          provenance: p(),
          type: "list",
          ordered: true,
          start: 3,
          items: [
            [
              {
                id: "li-1",
                provenance: p(),
                type: "paragraph",
                children: [{ type: "text", value: "Third item" }],
              },
              {
                id: "li-nested",
                provenance: p(),
                type: "list",
                ordered: false,
                start: 1,
                items: [
                  [
                    {
                      id: "li-nested-p",
                      provenance: p(),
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
          id: "list-b",
          provenance: p(),
          type: "list",
          ordered: true,
          start: 1,
          items: [
            [
              {
                id: "li-b1",
                provenance: p(),
                type: "paragraph",
                children: [{ type: "text", value: "Separate ordered list" }],
              },
            ],
          ],
        },
        {
          id: "code-1",
          provenance: p(),
          type: "code",
          language: "ts",
          value: "  const fence = '```';\n\treturn fence;  \n",
        },
      ],
    },
  ]);

  const reader = createDocumentReader(snapshot);
  const result = await serializeDocumentToMarkdown(reader);

  expect(result.hasWarnings).toBe(false);
  expect(result.coverage).toBe("known-complete");
  expect(result.markdown).toContain(
    "<!-- Generated metadata (not part of source content) -->\n# ChatGPT Export \\<Test\\>",
  );
  expect(result.markdown).toContain(
    "<!-- Generated speaker label -->\n## User (`2026-12-05T11:55:00Z`)",
  );
  expect(result.markdown).toContain(
    "<!-- Generated speaker label -->\n## Assistant\n",
  );
  expect(result.markdown).toContain(
    "<strong><em>Bold italic</em></strong> and <u>``a `b` c``</u>  \n[Safe Link](<https://example.org/a?x=1&amp;y=2&#124;3>) [\\[1\\]](<https://example.org/ref>)",
  );
  expect(result.markdown).toContain("> Quoted line\n\n---");
  expect(result.markdown).toContain(
    "3. Third item\n\n   - Nested bullet\n\n<!-- -->\n\n1. Separate ordered list",
  );
  // Exact 4-backtick fence chosen for embedded triple backticks, whitespace untouched.
  expect(result.markdown).toContain(
    "````ts\n  const fence = '```';\n\treturn fence;  \n````",
  );

  // Repeated export produces byte-identical output and leaves frozen UDM untouched.
  const second = await serializeDocumentToMarkdown(reader);
  expect(second.markdown).toBe(result.markdown);
  expect(Object.isFrozen(reader.header)).toBe(true);
});

test("preserves all 16 exact Unicode sequences, repeated identical messages, and escapes hostile markup", async () => {
  let order = 0;
  const p = (sourceId?: string) => ({
    sourceOrder: order++,
    ...(sourceId ? { sourceId } : {}),
  });

  const blocks: Block[] = oracle.unicode.map((item) => ({
    id: `u-${item.id}`,
    provenance: p(item.id),
    type: "paragraph",
    children: [{ type: "text", value: item.text }],
  }));

  blocks.push(
    {
      id: "hostile",
      provenance: p(),
      type: "paragraph",
      children: [
        {
          type: "text",
          value: '<script>alert("xss")</script> --- \u00a01. not a list',
        },
      ],
    },
    {
      id: "rep-1",
      provenance: p("m03"),
      type: "conversation-message",
      role: "user",
      children: [
        {
          id: "rep-1-p",
          provenance: p(),
          type: "paragraph",
          children: [{ type: "text", value: "Exact repeated prompt" }],
        },
      ],
    },
    {
      id: "rep-2",
      provenance: p("m05"),
      type: "conversation-message",
      role: "user",
      children: [
        {
          id: "rep-2-p",
          provenance: p(),
          type: "paragraph",
          children: [{ type: "text", value: "Exact repeated prompt" }],
        },
      ],
    },
  );

  const reader = createDocumentReader(makeSnapshot(blocks));
  const result = await serializeDocumentToMarkdown(reader, {
    includeMetadataHeader: false,
  });

  // Verify non-normalized decomposed e + U+0301 vs precomposed U+00E9 and non-ASCII spacing.
  expect(result.markdown).toContain("e\u0301");
  expect(result.markdown).toContain("\u00e9");
  expect(result.markdown).toContain("తెలుగు");
  expect(result.markdown).toContain("العربية");
  expect(result.markdown).toContain("\u00a0");
  // Hostile HTML escaped (never executable raw <script>).
  expect(result.markdown).not.toContain("<script>");
  expect(result.markdown).toContain('\\<script\\>alert("xss")\\</script\\>');
  // Both genuine repeated messages retained.
  expect(result.markdown.match(/Exact repeated prompt/gu)).toHaveLength(2);
});

test("serializes original LaTeX, diagnoses delimiter collisions, MathML-only, and unavailable equations", async () => {
  let order = 0;
  const p = () => ({ sourceOrder: order++ });

  const reader = createDocumentReader(
    makeSnapshot([
      {
        id: "p-math",
        provenance: p(),
        type: "paragraph",
        children: [
          { type: "text", value: "Inline " },
          {
            type: "inline-math",
            math: {
              sourceKind: "latex",
              displayMode: false,
              originalLatex: "x^2 + y_1",
            },
          },
          { type: "text", value: " and collision " },
          {
            type: "inline-math",
            math: {
              sourceKind: "latex",
              displayMode: false,
              originalLatex: "\\text{$5}",
            },
          },
        ],
      },
      {
        id: "eq-display",
        provenance: p(),
        type: "equation",
        math: {
          sourceKind: "latex",
          displayMode: true,
          originalLatex: "\\int_0^1 x^2\\,dx = \\frac{1}{3}",
        },
      },
      {
        id: "eq-collision",
        provenance: p(),
        type: "equation",
        math: {
          sourceKind: "latex",
          displayMode: true,
          originalLatex: "a $$ b",
        },
      },
      {
        id: "eq-mathml",
        provenance: p(),
        type: "equation",
        math: {
          sourceKind: "mathml",
          displayMode: true,
          originalMathml:
            '<math xmlns="http://www.w3.org/1998/Math/MathML"><mi>x</mi></math>',
        },
      },
      {
        id: "eq-unavail",
        provenance: p(),
        type: "equation",
        math: {
          sourceKind: "unavailable",
          displayMode: true,
          derivedMathml:
            '<math xmlns="http://www.w3.org/1998/Math/MathML"><msqrt><mi>y</mi></msqrt></math>',
        },
      },
    ]),
  );

  const result = await serializeDocumentToMarkdown(reader, {
    includeMetadataHeader: false,
  });

  expect(result.markdown).toContain("Inline $x^2 + y_1$");
  expect(result.markdown).toContain("and collision `\\text{$5}`");
  expect(result.markdown).toContain(
    "$$\n\\int_0^1 x^2\\,dx = \\frac{1}{3}\n$$",
  );
  expect(result.markdown).toContain("```latex\na $$ b\n```");
  expect(result.markdown).toContain(
    '```mathml\n<math xmlns="http://www.w3.org/1998/Math/MathML"><mi>x</mi></math>\n```',
  );
  expect(result.markdown).toContain("Unavailable original equation");
  expect(result.diagnostics.map((d) => d.code)).toEqual([
    "markdown-math-delimiter-collision",
    "markdown-math-delimiter-collision",
    "markdown-mathml-fallback",
    "markdown-math-unavailable",
  ]);
});

test("renders simple GFM tables, complex table fallbacks, assets, unsupported blocks, and coverage notices", async () => {
  let order = 0;
  const p = () => ({ sourceOrder: order++ });

  const snapshot = makeSnapshot(
    [
      {
        id: "t-simple",
        provenance: p(),
        type: "table",
        rows: [
          [
            {
              header: true,
              children: [
                {
                  id: "ts-1",
                  provenance: p(),
                  type: "paragraph",
                  children: [{ type: "text", value: "Col A" }],
                },
              ],
            },
            {
              header: true,
              children: [
                {
                  id: "ts-2",
                  provenance: p(),
                  type: "paragraph",
                  children: [{ type: "text", value: "Col B" }],
                },
              ],
            },
          ],
          [
            {
              children: [
                {
                  id: "ts-3",
                  provenance: p(),
                  type: "paragraph",
                  children: [{ type: "text", value: "a|b" }],
                },
              ],
            },
            {
              children: [
                {
                  id: "ts-4",
                  provenance: p(),
                  type: "paragraph",
                  children: [{ type: "inline-code", value: "x|y" }],
                },
              ],
            },
          ],
        ],
      },
      {
        id: "t-complex",
        provenance: p(),
        type: "table",
        rows: [
          [
            {
              header: true,
              colSpan: 2,
              children: [
                {
                  id: "tc-1",
                  provenance: p(),
                  type: "paragraph",
                  children: [{ type: "text", value: "Merged header" }],
                },
              ],
            },
          ],
          [
            {
              children: [
                {
                  id: "tc-2",
                  provenance: p(),
                  type: "paragraph",
                  children: [{ type: "text", value: "Left" }],
                },
              ],
            },
            {
              children: [
                {
                  id: "tc-3",
                  provenance: p(),
                  type: "paragraph",
                  children: [{ type: "text", value: "Right" }],
                },
              ],
            },
          ],
        ],
      },
      {
        id: "img-1",
        provenance: p(),
        type: "image",
        assetId: "asset-chart",
        alt: "Synthetic chart",
      },
      {
        id: "unsup-1",
        provenance: p(),
        type: "unsupported",
        reason: "Collapsed widget",
        inertText: "raw inert text",
      },
    ],
    {
      header: {
        schemaVersion: UDM_SCHEMA_VERSION,
        id: "123e4567-e89b-42d3-a456-426614174501",
        metadata: {
          title: "Partial Capture",
          capturedAt: "2026-12-05T12:00:00.000Z",
        },
        source: { adapterId: "chatgpt", scope: "messages" },
        coverage: "incomplete",
        stopReason: "step-limit",
      },
      assets: [
        {
          id: "asset-chart",
          kind: "raster",
          mime: "image/png",
          bytes: 128,
        },
      ],
    },
  );

  const reader = createDocumentReader(snapshot);
  const result = await serializeDocumentToMarkdown(reader);

  expect(result.coverage).toBe("incomplete");
  expect(result.hasWarnings).toBe(true);
  expect(result.markdown).toContain(
    "- **Notice:** Capture coverage is `incomplete` (`step-limit`).",
  );
  expect(result.markdown).toContain(
    "| Col A | Col B |\n| --- | --- |\n| a\\|b | `x\\|y` |",
  );
  expect(result.markdown).toContain(
    "<!-- Generated complex-table fallback -->",
  );
  expect(result.markdown).toContain(
    "**Cell 1 (header, colSpan=2):** Merged header",
  );
  expect(result.markdown).toContain("> *[Image: Synthetic chart]*");
  expect(result.markdown).toContain(
    "> *[Unsupported content: Collapsed widget]*\n\n```text\nraw inert text\n```",
  );
  expect(result.diagnostics.map((d) => d.code)).toEqual([
    "markdown-complex-table-fallback",
    "markdown-asset-not-packaged",
    "markdown-unsupported-block",
  ]);
});

test("M2-05A: safely serializes titles, source timestamps, and stop reasons with backticks, newlines, and hostile markup", async () => {
  const reader = createDocumentReader(
    makeSnapshot(
      [
        {
          id: "m-meta",
          provenance: { sourceOrder: 0, sourceId: "m-meta" },
          type: "conversation-message",
          role: "user",
          sourceTimestamp: "2026-12-05 `12:00`\n<img src=x onerror=alert(1)>",
          children: [
            {
              id: "m-meta-p",
              provenance: { sourceOrder: 1 },
              type: "paragraph",
              children: [{ type: "text", value: "Hello" }],
            },
          ],
        },
      ],
      {
        header: {
          schemaVersion: UDM_SCHEMA_VERSION,
          id: "123e4567-e89b-42d3-a456-426614174502",
          metadata: {
            title: "Line 1\n# Injected Heading <script>alert(1)</script>",
            capturedAt: "2026-12-05T12:00:00.000Z",
          },
          source: { adapterId: "chatgpt", scope: "messages" },
          coverage: "incomplete",
          stopReason: "bad`reason\n<b>inject</b>",
        },
      },
    ),
  );

  const result = await serializeDocumentToMarkdown(reader);
  expect(result.markdown).toContain(
    "# Line 1 \\# Injected Heading \\<script\\>alert(1)\\</script\\>",
  );
  expect(result.markdown).not.toContain("\n# Injected Heading");
  expect(result.markdown).not.toContain("<script>");
  // Backticks preserved verbatim using dynamic double-backtick fences; newlines normalized.
  expect(result.markdown).toContain(
    "## User (``2026-12-05 `12:00` <img src=x onerror=alert(1)>``)",
  );
  expect(result.markdown).toContain("(``bad`reason <b>inject</b>``).");
  expect(
    result.diagnostics.some((d) => d.code === "markdown-metadata-sanitized"),
  ).toBe(true);
});

test("M2-05A: routes tables with nested link newlines or inline-math pipes to diagnosed complex-table fallback", async () => {
  let order = 0;
  const p = () => ({ sourceOrder: order++ });

  const reader = createDocumentReader(
    makeSnapshot([
      {
        id: "t-link-nl",
        provenance: p(),
        type: "table",
        rows: [
          [
            {
              header: true,
              children: [
                {
                  id: "tl-h1",
                  provenance: p(),
                  type: "paragraph",
                  children: [{ type: "text", value: "Link" }],
                },
              ],
            },
          ],
          [
            {
              children: [
                {
                  id: "tl-c1",
                  provenance: p(),
                  type: "paragraph",
                  children: [
                    {
                      type: "link",
                      href: "https://example.org/",
                      children: [{ type: "text", value: "Line 1\nLine 2" }],
                    },
                  ],
                },
              ],
            },
          ],
        ],
      },
      {
        id: "t-math-pipe",
        provenance: p(),
        type: "table",
        rows: [
          [
            {
              header: true,
              children: [
                {
                  id: "tm-h1",
                  provenance: p(),
                  type: "paragraph",
                  children: [{ type: "text", value: "Formula" }],
                },
              ],
            },
          ],
          [
            {
              children: [
                {
                  id: "tm-c1",
                  provenance: p(),
                  type: "paragraph",
                  children: [
                    {
                      type: "inline-math",
                      math: {
                        sourceKind: "latex",
                        displayMode: false,
                        originalLatex: "|x| = 1",
                      },
                    },
                  ],
                },
              ],
            },
          ],
        ],
      },
    ]),
  );

  const result = await serializeDocumentToMarkdown(reader, {
    includeMetadataHeader: false,
  });

  // Both tables use structured fallback so neither GFM rows nor LaTeX source are corrupted.
  expect(
    result.markdown.match(/<!-- Generated complex-table fallback -->/gu),
  ).toHaveLength(2);
  expect(result.markdown).toContain("$|x| = 1$");
  expect(result.diagnostics.map((d) => d.code)).toEqual([
    "markdown-complex-table-fallback",
    "markdown-complex-table-fallback",
  ]);
});

test("M2-05A: preserves multiline inline code/math whitespace verbatim and retains derived inline MathML inertly", async () => {
  let order = 0;
  const p = () => ({ sourceOrder: order++ });

  const derivedSingle =
    '<math xmlns="http://www.w3.org/1998/Math/MathML"><mi>z</mi></math>';
  const derivedMulti =
    '<math xmlns="http://www.w3.org/1998/Math/MathML">\n  <msqrt><mi>w</mi></msqrt>\n</math>';

  const reader = createDocumentReader(
    makeSnapshot([
      {
        id: "p-fidelity",
        provenance: p(),
        type: "paragraph",
        children: [
          { type: "text", value: "Before " },
          { type: "inline-code", value: "  line1\n\tline2  " },
          { type: "text", value: " mid " },
          {
            type: "inline-math",
            math: {
              sourceKind: "latex",
              displayMode: false,
              originalLatex: "a +\n  b",
            },
          },
          { type: "text", value: " single " },
          {
            type: "inline-math",
            math: {
              sourceKind: "unavailable",
              displayMode: false,
              derivedMathml: derivedSingle,
            },
          },
          { type: "text", value: " multi " },
          {
            type: "inline-math",
            math: {
              sourceKind: "unavailable",
              displayMode: false,
              derivedMathml: derivedMulti,
            },
          },
          { type: "text", value: " end." },
        ],
      },
    ]),
  );

  const result = await serializeDocumentToMarkdown(reader, {
    includeMetadataHeader: false,
  });

  expect(result.markdown).toContain("```text\n  line1\n\tline2  \n```");
  expect(result.markdown).toContain("```latex\na +\n  b\n```");
  expect(result.markdown).toContain(
    `[Unavailable equation: \`${derivedSingle}\`]`,
  );
  expect(result.markdown).toContain(`\`\`\`mathml\n${derivedMulti}\n\`\`\``);
  expect(result.diagnostics.map((d) => d.code)).toEqual([
    "markdown-multiline-inline-code",
    "markdown-math-delimiter-collision",
    "markdown-math-unavailable",
    "markdown-math-unavailable",
  ]);
});

test("M2-06: emits safe relative Markdown asset references, sanitizes traversal paths, and supports explicit online-links mode", async () => {
  const chartBytes = readFileSync(
    new URL("../../experiments/poc-05/synthetic-chart.png", import.meta.url),
  );
  const chartBlob = new Blob([chartBytes], { type: "image/png" });
  const sha = "a".repeat(64);
  let order = 0;
  const p = () => ({ sourceOrder: order++ });

  const snapshot = makeSnapshot(
    [
      {
        id: "fig-1",
        provenance: p(),
        type: "figure",
        caption: [{ type: "text", value: "Chart caption" }],
        children: [
          {
            id: "img-a",
            provenance: p(),
            type: "image",
            assetId: "asset-chart",
            alt: "Synthetic chart",
          },
        ],
      },
      {
        id: "img-b",
        provenance: p(),
        type: "image",
        assetId: "asset-chart",
      },
      {
        id: "img-missing",
        provenance: p(),
        type: "image",
        assetId: "asset-missing",
        alt: "Missing binary",
      },
    ],
    {
      assets: [
        {
          id: "asset-chart",
          kind: "raster",
          mime: "image/png",
          bytes: chartBytes.length,
          sha256: sha,
          safeSourceUrl: "https://chatgpt.com/media/chart.png",
        },
        {
          id: "asset-missing",
          kind: "raster",
          mime: "image/png",
          bytes: 16,
        },
      ],
    },
  );

  const reader = createDocumentReader(
    snapshot,
    new Map([["asset-chart", chartBlob]]),
  );

  // Local-files mode with hostile traversal assetDir sanitized safely.
  const local = await serializeDocumentToMarkdown(reader, {
    includeMetadataHeader: false,
    assetMode: "local-files",
    assetDir: "../CON/../../evil",
  });
  expect(local.assets).toHaveLength(1);
  expect(local.assets[0]?.relativePath).toBe("assets/asset-chart.png");
  expect(local.assets[0]?.blob.size).toBe(chartBytes.length);
  // Both repeated occurrences reference the same deduplicated relative path; missing alt stays empty.
  expect(local.markdown).toContain(
    "![Synthetic chart](<assets/asset-chart.png>)",
  );
  expect(local.markdown).toContain("![](<assets/asset-chart.png>)");
  expect(local.markdown).toContain("*Chart caption*");
  expect(local.markdown).toContain("> *[Image: Missing binary]*");
  expect(local.diagnostics.map((d) => d.code)).toContain(
    "markdown-asset-path-sanitized",
  );
  expect(local.diagnostics.map((d) => d.code)).toContain(
    "markdown-asset-missing",
  );

  // Explicit online-links opt-in emits privacy/availability warning and safe URL only.
  const online = await serializeDocumentToMarkdown(reader, {
    includeMetadataHeader: false,
    assetMode: "online-links",
  });
  expect(online.assets).toHaveLength(0);
  expect(online.markdown).toContain(
    "![Synthetic chart](<https://chatgpt.com/media/chart.png>)",
  );
  expect(online.markdown).toContain("> *[Image: Missing binary]*");
  expect(online.diagnostics.map((d) => d.code)).toContain(
    "markdown-online-image-links",
  );
  expect(online.diagnostics.map((d) => d.code)).toContain(
    "markdown-asset-online-unavailable",
  );
});

test("M2-08D-OMF-H04 (H04 / HARDEN-10–11): diagnoses Markdown language and directionality metadata loss without mutating UDM or Unicode text", async () => {
  let order = 0;
  const p = () => ({ sourceOrder: order++ });

  // 1. Multilingual document with block/inline/nested lang & dir, combining chars, bidi controls, code, links, citations, math
  const combiningCafe = "Cafe\u0301";
  const rtlControl = "\u200fمرحبا";
  const snapshot = makeSnapshot([
    {
      id: "m-multi",
      provenance: p(),
      type: "conversation-message",
      role: "assistant",
      children: [
        {
          id: "b-te",
          provenance: p(),
          type: "paragraph",
          lang: "te",
          children: [
            { type: "text", value: "తెలుగు వాక్యం " },
            { type: "text", value: combiningCafe, lang: "fr" },
          ],
        },
        {
          id: "b-ar",
          provenance: p(),
          type: "paragraph",
          dir: "rtl",
          lang: "ar",
          children: [
            { type: "text", value: rtlControl },
            { type: "text", value: " and " },
            { type: "text", value: "LTR segment", dir: "ltr" },
            { type: "text", value: " with " },
            { type: "text", value: "مرحبا", dir: "auto" },
          ],
        },
        {
          id: "b-nested",
          provenance: p(),
          type: "blockquote",
          dir: "rtl",
          children: [
            {
              id: "b-nested-p",
              provenance: p(),
              type: "paragraph",
              children: [
                {
                  type: "link",
                  href: "https://example.org/bidi",
                  children: [{ type: "text", value: "مصدر", lang: "ar" }],
                },
                { type: "text", value: " " },
                {
                  type: "citation",
                  label: "[1]",
                  href: "https://example.org/ref",
                },
                { type: "text", value: " " },
                {
                  type: "inline-math",
                  math: {
                    sourceKind: "latex",
                    originalLatex: "x + y",
                    displayMode: false,
                  },
                },
              ],
            },
          ],
        },
        {
          id: "b-code",
          provenance: p(),
          type: "code",
          language: "python",
          value: '  msg = "తెలుగు مرحبا Cafe\u0301"\n',
        },
      ],
    },
  ]);

  const beforeJson = JSON.stringify(snapshot);
  const exported = await serializeDocumentToMarkdown(
    createDocumentReader(snapshot),
    { includeMetadataHeader: false },
  );

  // Original UDM must remain completely unchanged
  expect(JSON.stringify(snapshot)).toBe(beforeJson);

  // Exact Unicode, combining marks, existing bidi controls, links, citations, math, and code whitespace preserved
  expect(exported.markdown).toContain("తెలుగు వాక్యం");
  expect(exported.markdown).toContain(combiningCafe);
  expect(exported.markdown).toContain(rtlControl);
  expect(exported.markdown).toContain("LTR segment");
  expect(exported.markdown).toContain("[مصدر](<https://example.org/bidi>)");
  expect(exported.markdown).toContain("[\\[1\\]](<https://example.org/ref>)");
  expect(exported.markdown).toContain("$x + y$");
  expect(exported.markdown).toContain('  msg = "తెలుగు مرحبا Cafe\u0301"\n');
  // Must NOT insert synthetic bidi isolate/embedding controls (U+2066..U+2069, U+202A..U+202E)
  expect(/[\u2066-\u2069\u202A-\u202E]/u.test(exported.markdown)).toBe(false);

  // Both format-specific representation-loss diagnostics emitted with hasWarnings = true and coverage preserved
  const codes = exported.diagnostics.map((d) => d.code);
  expect(codes).toContain("markdown-language-omitted");
  expect(codes).toContain("markdown-direction-omitted");
  expect(exported.hasWarnings).toBe(true);
  expect(exported.coverage).toBe("known-complete");

  // 2. Plain document without explicit block/inline lang or dir produces ZERO false diagnostics
  const plainSnapshot = makeSnapshot([
    {
      id: "m-plain",
      provenance: p(),
      type: "conversation-message",
      role: "user",
      children: [
        {
          id: "b-plain",
          provenance: p(),
          type: "paragraph",
          children: [{ type: "text", value: "Plain text without metadata." }],
        },
      ],
    },
  ]);
  const plainExported = await serializeDocumentToMarkdown(
    createDocumentReader(plainSnapshot),
    { includeMetadataHeader: false },
  );
  expect(plainExported.diagnostics).toEqual([]);
  expect(plainExported.hasWarnings).toBe(false);
});
