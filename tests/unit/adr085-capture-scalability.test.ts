import { describe, expect, it } from "vitest";
import { CODEMIRROR_RECOVERY_LIMITS } from "../../src/adapters/chatgpt/codemirror";
import {
  MAX_INCREMENTAL_MOUNTED_TURNS,
  MAX_SINGLE_MESSAGE_CAPTURE_CHARACTERS,
  MAX_STATIC_TURNS,
  resolveEffectiveTurnLimit,
} from "../../src/adapters/chatgpt/static";
import {
  ChunkTransferAssembler,
  encodeChunkToSegments,
} from "../../src/application/chunk-transfer";
import {
  checkMessageBounds,
  CHUNK_SEGMENT_BYTES,
  extensionMessageSchema,
  MAX_CHUNK_PARTS,
  MAX_SEGMENTED_CHUNK_BYTES,
} from "../../src/application/messages";
import type { DocumentChunk } from "../../src/document";
import { inspectChunkInvariants } from "../../src/infrastructure/storage/invariants";

const SESSION_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const JOB_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DOC_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function makeMultilingualChunk(
  unit: string,
  targetChars: number,
  paragraphs = 400,
): { chunk: DocumentChunk; expectedFirst: string; expectedLast: string } {
  const perPara = Math.floor(targetChars / paragraphs);
  const repeat = Math.ceil(perPara / unit.length);
  const base = unit.repeat(repeat).slice(0, perPara);
  const firstText = `START-${base.slice(6)}`;
  const lastText = `${base.slice(0, -4)}-END`;

  const children = Array.from({ length: paragraphs }, (_, i) => ({
    id: `p-${i}`,
    type: "paragraph" as const,
    provenance: { sourceOrder: i + 1 },
    children: [
      {
        type: "text" as const,
        value: i === 0 ? firstText : i === paragraphs - 1 ? lastText : base,
      },
    ],
  }));

  return {
    chunk: {
      chunkIndex: 0,
      blocks: [
        {
          id: "m-0",
          type: "conversation-message",
          role: "assistant",
          provenance: { sourceOrder: 0 },
          children,
        },
      ],
    },
    expectedFirst: firstText,
    expectedLast: lastText,
  };
}

describe("ADR 085 capture scalability limits and multilingual IPC", () => {
  it("retains 150-turn unbatched protection while allowing up to 2,000 mounted turns for incremental capture", () => {
    expect(MAX_STATIC_TURNS).toBe(150);
    expect(MAX_INCREMENTAL_MOUNTED_TURNS).toBe(2_000);
    expect(resolveEffectiveTurnLimit(undefined)).toBe(150);
    expect(
      resolveEffectiveTurnLimit({ startMessageIndex: 0, maxMessages: 8 }),
    ).toBe(150);
    expect(
      resolveEffectiveTurnLimit({
        startMessageIndex: 0,
        maxMessages: 8,
        maxTurns: 500,
      }),
    ).toBe(500);
    expect(
      resolveEffectiveTurnLimit({
        startMessageIndex: 0,
        maxMessages: 8,
        maxTurns: 2_000,
      }),
    ).toBe(2_000);
    // Clamps above MAX_INCREMENTAL_MOUNTED_TURNS.
    expect(
      resolveEffectiveTurnLimit({
        startMessageIndex: 0,
        maxMessages: 8,
        maxTurns: 9_999,
      }),
    ).toBe(2_000);
  });

  it("aligns CodeMirror recovery limits sustainably with the 2,000,000-character single-message budget", () => {
    expect(CODEMIRROR_RECOVERY_LIMITS.maxChars).toBe(
      MAX_SINGLE_MESSAGE_CAPTURE_CHARACTERS,
    );
    expect(CODEMIRROR_RECOVERY_LIMITS.maxLines).toBe(50_000);
    expect(CODEMIRROR_RECOVERY_LIMITS.maxSteps).toBe(2_000);
    expect(CODEMIRROR_RECOVERY_LIMITS.maxWaitMs).toBe(60_000);
    expect(CODEMIRROR_RECOVERY_LIMITS.maxReadCharacters).toBe(
      2 * MAX_SINGLE_MESSAGE_CAPTURE_CHARACTERS,
    );
    expect(CODEMIRROR_RECOVERY_LIMITS.maxNodeVisits).toBe(1_000_000);
  });

  it("sets segmented chunk ceiling to 8 MiB while preserving 90 KiB segment bounds", () => {
    expect(CHUNK_SEGMENT_BYTES).toBe(90 * 1024);
    expect(MAX_SEGMENTED_CHUNK_BYTES).toBe(8 * 1024 * 1024);
    expect(MAX_CHUNK_PARTS).toBe(Math.ceil((8 * 1024 * 1024) / (90 * 1024)));
  });

  it("transfers representative ~1.95M-char Telugu, Hindi, CJK, Arabic and mixed-language messages (>2 MiB and >4 MiB) cleanly through IPC and storage", async () => {
    const cases: {
      name: string;
      unit: string;
      minExpectedBytes: number;
    }[] = [
      {
        name: "Telugu (3-byte UTF-8, >4 MiB)",
        unit: "కృత్రిమ మేధస్సు మరియు తెలుగు భాషా సాంకేతికత ఆధునిక అనువర్తనాలు. ",
        minExpectedBytes: 4 * 1024 * 1024,
      },
      {
        name: "Hindi (3-byte UTF-8, >4 MiB)",
        unit: "कृत्रिम बुद्धिमत्ता और हिंदी भाषा प्रौद्योगिकी के आधुनिक अनुप्रयोग। ",
        minExpectedBytes: 4 * 1024 * 1024,
      },
      {
        name: "CJK (3-byte UTF-8, >5 MiB)",
        unit: "人工智能与自然语言处理在现代软件工程中的核心应用研究。",
        minExpectedBytes: 5 * 1024 * 1024,
      },
      {
        name: "Arabic (2-byte UTF-8, >3 MiB)",
        unit: "الذكاء الاصطناعي التوليدي وتطبيقاته الحديثة في البرمجة والعلوم. ",
        minExpectedBytes: 3 * 1024 * 1024,
      },
      {
        name: "Mixed multilingual + JSON-escaped code (>2 MiB)",
        unit: 'తెలుగు हिन्दी 中文 العربية "quoted\\path\nline" const x = 42;\n',
        minExpectedBytes: 2 * 1024 * 1024,
      },
    ];

    const assembler = new ChunkTransferAssembler();

    for (const tc of cases) {
      const { chunk, expectedFirst, expectedLast } = makeMultilingualChunk(
        tc.unit,
        1_950_000,
        400,
      );
      const encoded = await encodeChunkToSegments({
        sessionId: SESSION_ID,
        jobId: JOB_ID,
        documentId: DOC_ID,
        sequence: 0,
        chunk,
      });

      expect(encoded.ok, tc.name).toBe(true);
      if (!encoded.ok) continue;

      expect(encoded.totalBytes, tc.name).toBeGreaterThan(tc.minExpectedBytes);
      expect(encoded.totalBytes, tc.name).toBeLessThanOrEqual(
        MAX_SEGMENTED_CHUNK_BYTES,
      );

      let reassembled: DocumentChunk | undefined;
      for (const seg of encoded.segments) {
        expect(checkMessageBounds(seg), `${tc.name} bounds`).toBe(true);
        expect(
          extensionMessageSchema.safeParse(seg).success,
          `${tc.name} schema`,
        ).toBe(true);
        const r = await assembler.receive(seg);
        expect(r.ok, tc.name).toBe(true);
        if (r.ok && r.complete) {
          reassembled = r.chunk;
        }
      }

      expect(reassembled, tc.name).toBeDefined();
      expect(assembler.hasPending(SESSION_ID)).toBe(false);

      // Verify storage invariant acceptance & exact start/end Unicode preservation.
      const summary = inspectChunkInvariants(reassembled);
      expect(summary.blockIds).toHaveLength(401);
      const msgBlock = summary.chunk.blocks[0];
      expect(msgBlock?.type).toBe("conversation-message");
      if (msgBlock?.type === "conversation-message") {
        const firstP = msgBlock.children[0];
        const lastP = msgBlock.children[msgBlock.children.length - 1];
        expect(
          firstP?.type === "paragraph" &&
            firstP.children[0]?.type === "text" &&
            firstP.children[0].value,
        ).toBe(expectedFirst);
        expect(
          lastP?.type === "paragraph" &&
            lastP.children[0]?.type === "text" &&
            lastP.children[0].value,
        ).toBe(expectedLast);
      }
    }
  }, 30_000);

  it("rejects chunks exceeding 8 MiB and cleans up staged memory on cancellation", async () => {
    const oversizedChunk: DocumentChunk = {
      chunkIndex: 0,
      blocks: [
        {
          id: "m-over",
          type: "conversation-message",
          role: "assistant",
          provenance: { sourceOrder: 0 },
          children: [
            {
              id: "p-over",
              type: "paragraph",
              provenance: { sourceOrder: 1 },
              children: [
                {
                  type: "text",
                  value: "x".repeat(MAX_SEGMENTED_CHUNK_BYTES + 1024),
                },
              ],
            },
          ],
        },
      ],
    };
    const rejected = await encodeChunkToSegments({
      sessionId: SESSION_ID,
      jobId: JOB_ID,
      documentId: DOC_ID,
      sequence: 0,
      chunk: oversizedChunk,
    });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.code).toBe("chunk-too-large");
    }

    // Mid-transfer cancellation clears staged segments immediately.
    const { chunk } = makeMultilingualChunk("కృత్రిమ మేధస్సు. ", 1_000_000, 100);
    const encoded = await encodeChunkToSegments({
      sessionId: SESSION_ID,
      jobId: JOB_ID,
      documentId: DOC_ID,
      sequence: 0,
      chunk,
    });
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;

    const assembler = new ChunkTransferAssembler();
    const firstPart = encoded.segments[0];
    expect(firstPart).toBeDefined();
    if (firstPart) {
      const r = await assembler.receive(firstPart);
      expect(r.ok).toBe(true);
      expect(assembler.hasPending(SESSION_ID)).toBe(true);
      assembler.clearSession(SESSION_ID);
      expect(assembler.hasPending(SESSION_ID)).toBe(false);
    }
  });
});
