import { describe, expect, it } from "vitest";
import { resolveOrderedListNumbering } from "../../src/adapters/chatgpt/semantic";
import {
  createDocumentReader,
  UDM_SCHEMA_VERSION,
  type DocumentSnapshot,
} from "../../src/document";
import { serializeDocumentToMarkdown } from "../../src/exporters/markdown";
import { reconstructDocumentToPrintHtml } from "../../src/exporters/pdf";

describe("Phase B4.1 — Numbered list resolution and PDF/Markdown preservation", () => {
  it("resolves standard, contiguous <li value>, non-default start, and empty start natively", () => {
    expect(
      resolveOrderedListNumbering({
        ordered: true,
        reversed: false,
        startAttr: null,
        itemValueAttrs: Array(9).fill(null),
      }),
    ).toEqual({ kind: "native", start: 1 });

    // ChatGPT React/ProseMirror explicit contiguous value="1"..value="9"
    expect(
      resolveOrderedListNumbering({
        ordered: true,
        reversed: false,
        startAttr: null,
        itemValueAttrs: ["1", "2", "3", "4", "5", "6", "7", "8", "9"],
      }),
    ).toEqual({ kind: "native", start: 1 });

    // Non-default starting number via start="3" and via <li value="5">
    expect(
      resolveOrderedListNumbering({
        ordered: true,
        reversed: false,
        startAttr: "3",
        itemValueAttrs: [null, null],
      }),
    ).toEqual({ kind: "native", start: 3 });

    expect(
      resolveOrderedListNumbering({
        ordered: true,
        reversed: false,
        startAttr: null,
        itemValueAttrs: ["5", "6", null],
      }),
    ).toEqual({ kind: "native", start: 5 });

    // Empty start="" attribute defaults to 1 instead of rejecting
    expect(
      resolveOrderedListNumbering({
        ordered: true,
        reversed: false,
        startAttr: "",
        itemValueAttrs: [null, null],
      }),
    ).toEqual({ kind: "native", start: 1 });
  });

  it("uses meaning-preserving explicit fallback for non-contiguous jumps or start=0, and keeps reversed unsupported", () => {
    expect(
      resolveOrderedListNumbering({
        ordered: true,
        reversed: false,
        startAttr: null,
        itemValueAttrs: ["1", "2", "5"],
      }),
    ).toEqual({ kind: "explicit-fallback", itemNumbers: [1, 2, 5] });

    expect(
      resolveOrderedListNumbering({
        ordered: true,
        reversed: false,
        startAttr: "0",
        itemValueAttrs: [null, null],
      }),
    ).toEqual({ kind: "explicit-fallback", itemNumbers: [0, 1] });

    expect(
      resolveOrderedListNumbering({
        ordered: true,
        reversed: true,
        startAttr: null,
        itemValueAttrs: [null],
      }),
    ).toEqual({ kind: "unsupported" });
  });

  it("preserves user 9-item numbered requirements, assistant non-default start, nested lists, and mixed formatting in PDF and Markdown", async () => {
    const nineItems = Array.from({ length: 9 }, (_, idx) => [
      {
        id: `u-li-p-${idx + 1}`,
        type: "paragraph" as const,
        provenance: { sourceOrder: 10 + idx },
        children: [
          {
            type: "text" as const,
            value: `Requirement ${idx + 1}: `,
            marks: ["bold" as const],
          },
          { type: "inline-code" as const, value: `REQ_${idx + 1}` },
        ],
      },
    ]);

    const snapshot: DocumentSnapshot = {
      header: {
        schemaVersion: UDM_SCHEMA_VERSION,
        id: "00000000-0000-4000-8000-00000000b401",
        source: {
          adapterId: "chatgpt",
          safeUrl: "https://chatgpt.com/c/b4-1-lists",
          scope: "entire",
        },
        metadata: {
          title: "Numbered Lists Preservation",
          capturedAt: "2026-12-13T00:00:00.000Z",
          lang: "en",
          dir: "ltr",
        },
        coverage: "known-complete",
        stopReason: "known-complete",
      },
      assets: [],
      diagnostics: [],
      styles: [],
      blocks: [
        {
          id: "msg-user-1",
          type: "conversation-message",
          role: "user",
          provenance: { sourceOrder: 0, sourceId: "u-list-1" },
          children: [
            {
              id: "user-ol-1",
              type: "list",
              ordered: true,
              start: 1,
              items: nineItems,
              provenance: { sourceOrder: 1 },
            },
          ],
        },
        {
          id: "msg-asst-1",
          type: "conversation-message",
          role: "assistant",
          provenance: { sourceOrder: 100, sourceId: "a-list-1" },
          children: [
            {
              id: "asst-ol-start3",
              type: "list",
              ordered: true,
              start: 3,
              provenance: { sourceOrder: 101 },
              items: [
                [
                  {
                    id: "a-li-3-p",
                    type: "paragraph",
                    provenance: { sourceOrder: 102 },
                    children: [{ type: "text", value: "Third step" }],
                  },
                  {
                    id: "a-li-3-nested",
                    type: "list",
                    ordered: false,
                    start: 1,
                    provenance: { sourceOrder: 103 },
                    items: [
                      [
                        {
                          id: "a-li-3-sub",
                          type: "paragraph",
                          provenance: { sourceOrder: 104 },
                          children: [{ type: "text", value: "Nested bullet" }],
                        },
                      ],
                    ],
                  },
                ],
                [
                  {
                    id: "a-li-4-p",
                    type: "paragraph",
                    provenance: { sourceOrder: 105 },
                    children: [{ type: "text", value: "Fourth step" }],
                  },
                ],
              ],
            },
          ],
        },
      ],
    };

    const pdf = await reconstructDocumentToPrintHtml(
      createDocumentReader(snapshot),
      {
        paperSize: "A4",
        orientation: "portrait",
        marginMm: 15,
        theme: "light",
      },
    );
    expect(pdf.hasWarnings).toBe(false);
    for (let i = 1; i <= 9; i++) {
      expect(pdf.bodyHtml).toContain(`Requirement ${i}:`);
      expect(pdf.bodyHtml).toContain(`REQ_${i}`);
    }
    expect(pdf.bodyHtml).toContain('start="3"');
    expect(pdf.bodyHtml).toContain("Third step");
    expect(pdf.bodyHtml).toContain("Nested bullet");
    expect(pdf.bodyHtml).toContain("Fourth step");
    expect(pdf.bodyHtml).not.toContain("List structure or numbering");

    const md = await serializeDocumentToMarkdown(
      createDocumentReader(snapshot),
    );
    expect(md.markdown).toContain("1. <strong>Requirement 1:</strong> `REQ_1`");
    expect(md.markdown).toContain("9. <strong>Requirement 9:</strong> `REQ_9`");
    expect(md.markdown).toContain("3. Third step");
    expect(md.markdown).toContain("- Nested bullet");
    expect(md.markdown).toContain("4. Fourth step");
  });
});
