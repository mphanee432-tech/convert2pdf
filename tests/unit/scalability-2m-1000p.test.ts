import { describe, expect, it } from "vitest";
import {
  countBlockCharacters,
  isWithinConversationCharacterLimit,
  MAX_CONVERSATION_CHARACTERS,
} from "../../src/adapters/chatgpt/dynamic";
import {
  isWithinCaptureCharacterLimit,
  MAX_CAPTURE_CHARACTERS,
  MAX_SINGLE_MESSAGE_CAPTURE_CHARACTERS,
  resolveEffectiveCaptureCharacterLimit,
} from "../../src/adapters/chatgpt/static";
import {
  ChunkTransferAssembler,
  encodeChunkToSegments,
} from "../../src/application/chunk-transfer";
import {
  UDM_SCHEMA_VERSION,
  type Block,
  type DocumentReader,
} from "../../src/document";
import { reconstructDocumentToPrintHtml } from "../../src/exporters/pdf";

function makeMixedMessageBlock(
  index: number,
  targetChars: number,
): Readonly<Block> {
  const headerText = `MSG_${index}_START తెలుగు हिंदी 中文 العربية `;
  const tailText = ` MSG_${index}_END`;
  const codeText = `const msg_${index} = ${index};\n`;
  const latexText = `x_${index}^2 + y_${index}^2 = z_${index}^2`;
  const cellA = `R${index}C1`;
  const cellB = `R${index}C2`;
  const fixedChars =
    headerText.length +
    tailText.length +
    codeText.length +
    latexText.length +
    cellA.length +
    cellB.length;
  const padLen = Math.max(0, targetChars - fixedChars);
  const filler = "a".repeat(padLen);

  return {
    id: `b-scale-${index}`,
    type: "conversation-message",
    role: index % 2 === 0 ? "user" : "assistant",
    provenance: {
      sourceOrder: index,
      sourceId: `scale-msg-${index}`,
    },
    children: [
      {
        id: `p-scale-${index}`,
        type: "paragraph",
        provenance: { sourceOrder: index * 10 + 1 },
        children: [
          { type: "text", value: `${headerText}${filler}${tailText}` },
        ],
      },
      {
        id: `c-scale-${index}`,
        type: "code",
        language: "ts",
        value: codeText,
        provenance: { sourceOrder: index * 10 + 2 },
      },
      {
        id: `m-scale-${index}`,
        type: "equation",
        math: {
          sourceKind: "mathml",
          originalLatex: latexText,
          originalMathml: `<math xmlns="http://www.w3.org/1998/Math/MathML"><mrow><msup><mi>x</mi><mn>2</mn></msup><mo>=</mo><mn>${index}</mn></mrow></math>`,
          displayMode: true,
        },
        provenance: { sourceOrder: index * 10 + 3 },
      },
      {
        id: `t-scale-${index}`,
        type: "table",
        rows: [
          [
            {
              header: true,
              children: [
                {
                  id: `tc-h-${index}`,
                  type: "paragraph",
                  provenance: { sourceOrder: index * 10 + 4 },
                  children: [{ type: "text", value: cellA }],
                },
              ],
            },
          ],
          [
            {
              header: false,
              children: [
                {
                  id: `tc-b-${index}`,
                  type: "paragraph",
                  provenance: { sourceOrder: index * 10 + 5 },
                  children: [{ type: "text", value: cellB }],
                },
              ],
            },
          ],
        ],
        provenance: { sourceOrder: index * 10 + 6 },
      },
    ],
  };
}

describe("Scalability — 2,000,000-character budget and streaming PDF reconstruction", () => {
  it("distinguishes per-static-capture 200,000 limit from 2,000,000 total-conversation limit", () => {
    expect(MAX_CAPTURE_CHARACTERS).toBe(200_000);
    expect(MAX_CONVERSATION_CHARACTERS).toBe(2_000_000);

    expect(isWithinCaptureCharacterLimit(200_000)).toBe(true);
    expect(isWithinCaptureCharacterLimit(200_001)).toBe(false);

    expect(isWithinConversationCharacterLimit(200_000)).toBe(true);
    expect(isWithinConversationCharacterLimit(1_999_999)).toBe(true);
    expect(isWithinConversationCharacterLimit(2_000_000)).toBe(true);
    expect(isWithinConversationCharacterLimit(2_000_001)).toBe(false);

    // Effective static limit enforces 200k for unbatched & multi-message batches,
    // and allows up to 2,000,000 ONLY for single-message incremental fallback (clamped).
    expect(resolveEffectiveCaptureCharacterLimit()).toBe(200_000);
    expect(
      resolveEffectiveCaptureCharacterLimit({
        startMessageIndex: 0,
        maxMessages: 8,
        maxCharacters: 2_000_000,
      }),
    ).toBe(200_000);
    expect(
      resolveEffectiveCaptureCharacterLimit({
        startMessageIndex: 0,
        maxMessages: 1,
        maxCharacters: MAX_SINGLE_MESSAGE_CAPTURE_CHARACTERS,
      }),
    ).toBe(2_000_000);
    expect(
      resolveEffectiveCaptureCharacterLimit({
        startMessageIndex: 0,
        maxMessages: 1,
        maxCharacters: 9_999_999,
      }),
    ).toBe(2_000_000);
  });

  it("supports 200,168-char single math message (Coordinate Geometry repro) and 500,000-char math conversation through ADR 076 and PDF", async () => {
    const singleMsg = makeMixedMessageBlock(0, 200_168);
    expect(countBlockCharacters(singleMsg)).toBe(200_168);
    expect(
      200_168 <=
        resolveEffectiveCaptureCharacterLimit({
          startMessageIndex: 0,
          maxMessages: 1,
          maxCharacters: MAX_SINGLE_MESSAGE_CAPTURE_CHARACTERS,
        }),
    ).toBe(true);

    // ADR 076 segmented chunk transfer preserves the 200,168-char math block losslessly
    const chunk = { chunkIndex: 0, blocks: [singleMsg] };
    const encoded = await encodeChunkToSegments({
      sessionId: "sess-coord-geom",
      jobId: "job-coord-geom",
      documentId: "doc-coord-geom",
      sequence: 0,
      chunk,
    });
    expect(encoded.ok).toBe(true);
    if (encoded.ok) {
      expect(encoded.segments.length).toBeGreaterThan(1);
      const assembler = new ChunkTransferAssembler();
      let rebuilt;
      for (const seg of encoded.segments) {
        const step = await assembler.receive(seg);
        expect(step.ok).toBe(true);
        if (step.ok && step.complete) rebuilt = step.chunk;
      }
      expect(rebuilt).toEqual(chunk);
    }

    // 500,000-character mixed mathematical conversation streams cleanly through PDF reconstruction
    let total500k = 0;
    const reader500k: DocumentReader = {
      header: {
        schemaVersion: UDM_SCHEMA_VERSION,
        id: "doc-scale-500k",
        source: {
          adapterId: "chatgpt",
          safeUrl: "https://chatgpt.com/c/scale-500k",
          scope: "entire",
        },
        metadata: {
          title: "Coordinate Geometry 500k",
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
      async *blocks() {
        for (let i = 0; i < 5; i++) {
          const blk = makeMixedMessageBlock(i, 100_000);
          total500k += countBlockCharacters(blk);
          yield blk;
        }
      },
      async getAsset() {
        return undefined;
      },
    };
    const pdf500k = await reconstructDocumentToPrintHtml(reader500k, {
      paperSize: "A4",
      orientation: "portrait",
      marginMm: 15,
      theme: "light",
    });
    expect(total500k).toBe(500_000);
    expect(pdf500k.statistics.totalMessages).toBe(5);
    expect(pdf500k.statistics.mathExpressions).toBe(5);
    expect(pdf500k.bodyHtml).toContain("MSG_0_START");
    expect(pdf500k.bodyHtml).toContain("MSG_4_END");
  });

  it("streams a 2,000,000-character mixed-content conversation through PDF reconstruction without retaining UDM blocks", async () => {
    const messageCount = 200;
    const charsPerMessage = 10_000;
    let totalCounted = 0;

    const reader: DocumentReader = {
      header: {
        schemaVersion: UDM_SCHEMA_VERSION,
        id: "doc-scale-2m",
        source: {
          adapterId: "chatgpt",
          safeUrl: "https://chatgpt.com/c/scale-2m",
          scope: "entire",
        },
        metadata: {
          title: "Scale 2M Conversation",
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
      async *blocks() {
        for (let i = 0; i < messageCount; i++) {
          const blk = makeMixedMessageBlock(i, charsPerMessage);
          totalCounted += countBlockCharacters(blk);
          yield blk;
        }
      },
      async getAsset() {
        return undefined;
      },
    };

    const t0 = performance.now();
    const result = await reconstructDocumentToPrintHtml(reader, {
      paperSize: "A4",
      orientation: "portrait",
      marginMm: 15,
      theme: "light",
    });
    const elapsedMs = Math.round(performance.now() - t0);

    expect(totalCounted).toBe(2_000_000);
    expect(isWithinConversationCharacterLimit(totalCounted)).toBe(true);
    expect(result.statistics.totalMessages).toBe(200);
    expect(result.statistics.codeBlocks).toBe(200);
    expect(result.statistics.mathExpressions).toBe(200);
    expect(result.statistics.tables).toBe(200);
    expect(result.bodyHtml).toContain("MSG_0_START");
    expect(result.bodyHtml).toContain("MSG_199_END");
    expect(result.bodyHtml.indexOf("MSG_0_START")).toBeLessThan(
      result.bodyHtml.indexOf("MSG_199_END"),
    );
    expect(result.bodyHtml).toContain("తెలుగు हिंदी 中文 العربية");
    expect(elapsedMs).toBeLessThan(15_000);
  });

  it("aborts cleanly mid-stream when AbortSignal fires", async () => {
    const controller = new AbortController();
    let yielded = 0;

    const reader: DocumentReader = {
      header: {
        schemaVersion: UDM_SCHEMA_VERSION,
        id: "doc-scale-abort",
        source: {
          adapterId: "chatgpt",
          safeUrl: "https://chatgpt.com/c/scale-abort",
          scope: "entire",
        },
        metadata: {
          title: "Scale Abort Test",
          capturedAt: "2026-12-13T00:00:00.000Z",
        },
        coverage: "known-complete",
        stopReason: "known-complete",
      },
      assets: [],
      diagnostics: [],
      styles: [],
      async *blocks() {
        for (let i = 0; i < 200; i++) {
          yielded++;
          if (i === 5) controller.abort();
          yield makeMixedMessageBlock(i, 10_000);
        }
      },
      async getAsset() {
        return undefined;
      },
    };

    await expect(
      reconstructDocumentToPrintHtml(reader, { signal: controller.signal }),
    ).rejects.toThrow();
    expect(yielded).toBeLessThan(20);
  });
});
