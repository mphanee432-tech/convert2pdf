import oracle from "../poc-04-07/oracle.json" with { type: "json" };
import type { PdfBlock, PdfDocument } from "./pdf-udm.ts";

export function buildFidelityDocument(): PdfDocument {
  let order = 0;
  const next = () => ({ sourceOrder: order++ });

  const blocks: PdfBlock[] = [
    {
      id: "intro-h1",
      provenance: next(),
      type: "heading",
      level: 1,
      children: [{ type: "text", value: "POC-05-01 Synthetic PDF Fidelity" }],
    },
    {
      id: "intro-p",
      provenance: next(),
      type: "paragraph",
      children: [
        { type: "text", value: "Formatted inline text with " },
        {
          type: "mark",
          mark: "bold",
          children: [{ type: "text", value: "bold" }],
        },
        { type: "text", value: ", " },
        {
          type: "mark",
          mark: "italic",
          children: [{ type: "text", value: "italic" }],
        },
        { type: "text", value: ", " },
        {
          type: "mark",
          mark: "strike",
          children: [{ type: "text", value: "strike" }],
        },
        { type: "text", value: ", " },
        { type: "inline-code", value: "const  x =\t1;" },
        { type: "text", value: ", inline math " },
        { type: "inline-math", latex: "x^2 + y_1" },
        { type: "text", value: ", and a safe link: " },
        {
          type: "link",
          href: "https://example.org/spec",
          children: [{ type: "text", value: "Example Specification" }],
        },
        {
          type: "text",
          value:
            '. Hostile literal text stays inert: <script>alert("xss")</script> <img src="https://invalid.example/x" onerror="alert(1)">.',
        },
      ],
    },
    {
      id: "nested-list",
      provenance: next(),
      type: "list",
      ordered: true,
      start: 1,
      items: [
        [
          {
            id: "list-item-1",
            provenance: next(),
            type: "paragraph",
            children: [{ type: "text", value: "Ordered item one." }],
          },
          {
            id: "list-nested-ul",
            provenance: next(),
            type: "list",
            ordered: false,
            start: 1,
            items: [
              [
                {
                  id: "list-nested-p",
                  provenance: next(),
                  type: "paragraph",
                  children: [
                    {
                      type: "text",
                      value: "Nested bullet item preserving hierarchy.",
                    },
                  ],
                },
              ],
            ],
          },
        ],
        [
          {
            id: "list-item-2",
            provenance: next(),
            type: "paragraph",
            children: [{ type: "text", value: "Ordered item two." }],
          },
        ],
      ],
    },
    {
      id: "code-whitespace",
      provenance: next(),
      type: "code",
      language: "ts",
      value: "  function keepWhitespace(x: number) {\n\treturn x + 1;  \n  }\n",
    },
    {
      id: "table-standard",
      provenance: next(),
      type: "table",
      caption: "Standard and merged cells table",
      rows: [
        [
          {
            header: true,
            colSpan: 2,
            children: [
              {
                id: "t1-h1",
                provenance: next(),
                type: "paragraph",
                children: [
                  { type: "text", value: "Merged Header (colSpan=2)" },
                ],
              },
            ],
          },
          {
            header: true,
            children: [
              {
                id: "t1-h2",
                provenance: next(),
                type: "paragraph",
                children: [{ type: "text", value: "Notes" }],
              },
            ],
          },
        ],
        [
          {
            rowSpan: 2,
            children: [
              {
                id: "t1-r1c1",
                provenance: next(),
                type: "paragraph",
                children: [{ type: "text", value: "Spans 2 rows" }],
              },
            ],
          },
          {
            children: [
              {
                id: "t1-r1c2",
                provenance: next(),
                type: "paragraph",
                children: [{ type: "text", value: "Row 1 Cell 2" }],
              },
            ],
          },
          {
            children: [
              {
                id: "t1-nested",
                provenance: next(),
                type: "table",
                rows: [
                  [
                    {
                      children: [
                        {
                          id: "t1-nested-a",
                          provenance: next(),
                          type: "paragraph",
                          children: [{ type: "text", value: "Nested A" }],
                        },
                      ],
                    },
                    {
                      children: [
                        {
                          id: "t1-nested-b",
                          provenance: next(),
                          type: "paragraph",
                          children: [{ type: "text", value: "Nested B" }],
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
                id: "t1-r2c2",
                provenance: next(),
                type: "paragraph",
                children: [{ type: "text", value: "Row 2 Cell 2" }],
              },
            ],
          },
          {
            children: [
              {
                id: "t1-r2c3",
                provenance: next(),
                type: "paragraph",
                children: [{ type: "text", value: "Row 2 Cell 3" }],
              },
            ],
          },
        ],
      ],
    },
    {
      id: "table-wide",
      provenance: next(),
      type: "table",
      caption: "Wide 8-column synthetic table",
      rows: [
        Array.from({ length: 8 }, (_, col) => ({
          header: true,
          children: [
            {
              id: `wide-h-${col}`,
              provenance: next(),
              type: "paragraph" as const,
              children: [{ type: "text" as const, value: `Col ${col + 1}` }],
            },
          ],
        })),
        Array.from({ length: 8 }, (_, col) => ({
          children: [
            {
              id: `wide-v-${col}`,
              provenance: next(),
              type: "paragraph" as const,
              children: [
                {
                  type: "text" as const,
                  value: `WideValue_${col + 1}_long_token_segment`,
                },
              ],
            },
          ],
        })),
      ],
    },
    {
      id: "local-image",
      provenance: next(),
      type: "image",
      assetPath: "/assets/synthetic-chart.png",
      alt: "Local synthetic raster image",
      width: 320,
      height: 240,
    },
    {
      id: "math-heading",
      provenance: next(),
      type: "heading",
      level: 2,
      children: [
        { type: "text", value: "Mathematics (from POC-04/07 oracle)" },
      ],
    },
  ];

  for (const item of oracle.math) {
    if (
      item.representation === "literal-tex" &&
      item.id !== "broken-tex" &&
      item.source
    ) {
      blocks.push({
        id: `math-${item.id}`,
        provenance: next(),
        type: "equation",
        sourceKind: "latex",
        source: item.source,
        displayMode: item.id !== "inline" && item.id !== "duplicate",
      });
    } else if (
      item.representation === "literal-mathml" &&
      item.expectedDisposition === "preserve" &&
      item.source
    ) {
      blocks.push({
        id: `math-${item.id}`,
        provenance: next(),
        type: "equation",
        sourceKind: "mathml",
        source: item.source,
        displayMode: true,
      });
    } else {
      blocks.push({
        id: `math-${item.id}`,
        provenance: next(),
        type: "unsupported",
        reason: `Math case: ${item.category}`,
        diagnostic: item.expectedDisposition,
        inertText: item.source,
      });
    }
  }

  blocks.push({
    id: "math-oversized-rule",
    provenance: next(),
    type: "equation",
    sourceKind: "latex",
    source: String.raw`\rule{1000em}{1000em}`,
    displayMode: true,
  });
  blocks.push({
    id: "unicode-heading",
    provenance: next(),
    type: "heading",
    level: 2,
    children: [
      { type: "text", value: "Multilingual & Unicode (16 POC-04/07 cases)" },
    ],
  });

  for (const item of oracle.unicode) {
    blocks.push({
      id: `unicode-${item.id}`,
      provenance: next(),
      dir: "auto",
      type: "paragraph",
      children: [{ type: "text", value: item.text }],
    });
  }

  return {
    header: {
      schemaVersion: "poc-05/1",
      id: "123e4567-e89b-42d3-a456-426614174051",
      metadata: {
        title: "POC-05-01 Synthetic Fidelity Fixture",
        capturedAt: "2026-12-03T12:00:00.000Z",
      },
      source: {
        adapterId: "poc-05-synthetic",
        safeUrl: "http://127.0.0.1:50000/poc-05/fidelity",
        scope: "main",
      },
      coverage: "known-complete",
      stopReason: "synthetic-fixture",
    },
    blocks,
    diagnostics: [
      {
        code: "math-fallback",
        severity: "warning",
        blockId: "math-missing",
        message: "Unavailable math source retained as explicit diagnostic.",
      },
    ],
  };
}

export function buildMultipageDocument(textOnly = false): PdfDocument {
  let order = 0;
  const next = () => ({ sourceOrder: order++ });
  const blocks: PdfBlock[] = [
    {
      id: "mp-title",
      provenance: next(),
      type: "heading",
      level: 1,
      children: [
        { type: "text", value: "POC-05-01 Moderate Multipage Fixture" },
      ],
    },
  ];

  const equations = [
    "\\frac{1}{1+\\frac{1}{x}}",
    "\\int_0^1 x\\,dx + \\lim_{n\\to\\infty}\\sum_{k=1}^{n} k",
    "\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}",
    "\\begin{aligned}a&=b+c\\\\d&=e\\end{aligned}",
  ];

  for (let section = 1; section <= 12; section++) {
    blocks.push({
      id: `mp-sec-${section}`,
      provenance: next(),
      type: "heading",
      level: 2,
      children: [
        { type: "text", value: `Section ${section}: Pagination Flow` },
      ],
    });
    for (let p = 1; p <= (textOnly ? 9 : 3); p++) {
      blocks.push({
        id: `mp-sec-${section}-p${p}`,
        provenance: next(),
        type: "paragraph",
        children: [
          {
            type: "text",
            value: `Synthetic multipage paragraph ${section}.${p} verifying natural page flow, searchable ordinary text, heading break-after avoidance, and absence of silent truncation across A4 print boundaries. Repeated deterministic text ensures predictable pagination without external assets.`,
          },
        ],
      });
    }
    if (textOnly) continue;
    blocks.push({
      id: `mp-sec-${section}-eq`,
      provenance: next(),
      type: "equation",
      sourceKind: "latex",
      source: equations[(section - 1) % equations.length] ?? "x^2",
      displayMode: true,
    });
    if (section % 2 === 0) {
      blocks.push({
        id: `mp-sec-${section}-code`,
        provenance: next(),
        type: "code",
        language: "ts",
        value: `// Section ${section} code block\nexport function step${section}(n: number) {\n  return n * ${section};\n}\n`,
      });
    }
    if (section % 3 === 0) {
      blocks.push({
        id: `mp-sec-${section}-table`,
        provenance: next(),
        type: "table",
        caption: `Section ${section} paginated table`,
        rows: [
          [
            {
              header: true,
              children: [
                {
                  id: `mp-t${section}-h1`,
                  provenance: next(),
                  type: "paragraph",
                  children: [{ type: "text", value: "Row" }],
                },
              ],
            },
            {
              header: true,
              children: [
                {
                  id: `mp-t${section}-h2`,
                  provenance: next(),
                  type: "paragraph",
                  children: [{ type: "text", value: "Synthetic Metric" }],
                },
              ],
            },
          ],
          ...Array.from({ length: 6 }, (_, r) => [
            {
              children: [
                {
                  id: `mp-t${section}-r${r}-c1`,
                  provenance: next(),
                  type: "paragraph" as const,
                  children: [
                    {
                      type: "text" as const,
                      value: `Item ${section}.${r + 1}`,
                    },
                  ],
                },
              ],
            },
            {
              children: [
                {
                  id: `mp-t${section}-r${r}-c2`,
                  provenance: next(),
                  type: "paragraph" as const,
                  children: [
                    {
                      type: "text" as const,
                      value: `Deterministic value ${section * 10 + r} across page boundaries.`,
                    },
                  ],
                },
              ],
            },
          ]),
        ],
      });
    }
    if (section === 4 || section === 9) {
      blocks.push({
        id: `mp-sec-${section}-img`,
        provenance: next(),
        type: "image",
        assetPath: "/assets/synthetic-chart.png",
        alt: `Synthetic multipage figure ${section}`,
        width: 320,
        height: 240,
      });
    }
  }

  return {
    header: {
      schemaVersion: "poc-05/1",
      id: "123e4567-e89b-42d3-a456-426614174052",
      metadata: {
        title: "POC-05-01 Moderate Multipage Fixture",
        capturedAt: "2026-12-03T12:00:00.000Z",
      },
      source: {
        adapterId: "poc-05-synthetic",
        safeUrl: "http://127.0.0.1:50000/poc-05/multipage",
        scope: "main",
      },
      coverage: "known-complete",
      stopReason: "synthetic-fixture",
    },
    blocks,
    diagnostics: [],
  };
}
