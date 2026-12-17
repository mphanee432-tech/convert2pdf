import { describe, expect, it } from "vitest";
import {
  isWithinCaptureCharacterLimit,
  MAX_CAPTURE_CHARACTERS,
  MAX_OBSERVATION_NODES,
  MAX_SINGLE_MESSAGE_OBSERVATION_NODES,
  resolveEffectiveObservationNodeLimit,
} from "../../src/adapters/chatgpt/static";
import {
  checkMessageBounds,
  ChunkTransferAssembler,
  encodeChunkToSegments,
  MESSAGE_BOUNDS,
} from "../../src/application";
import type { DocumentChunk } from "../../src/document";

describe("Owner-approved 200,000-character static capture limit", () => {
  it("enforces exact boundaries at 199,999, 200,000, and 200,001 characters without altering IPC MESSAGE_BOUNDS", () => {
    expect(MAX_CAPTURE_CHARACTERS).toBe(200_000);
    expect(isWithinCaptureCharacterLimit(199_999)).toBe(true);
    expect(isWithinCaptureCharacterLimit(200_000)).toBe(true);
    expect(isWithinCaptureCharacterLimit(200_001)).toBe(false);

    // Existing IPC security bounds remain unchanged
    expect(MESSAGE_BOUNDS.maxDepth).toBe(64);
    expect(MESSAGE_BOUNDS.maxNodes).toBe(25_000);
    expect(MESSAGE_BOUNDS.maxEstimatedBytes).toBe(512 * 1024);
  });

  it("transfers a 200,000-character multilingual and mathematical message chunk losslessly through ADR 076 segmented transfer", async () => {
    const unit = "తెలుగు العربية 🧮 x^2 + 1 = 0 ";
    const text200k = unit
      .repeat(Math.ceil(200_000 / unit.length))
      .slice(0, 200_000);
    expect(text200k.length).toBe(200_000);

    const chunk: DocumentChunk = {
      chunkIndex: 0,
      blocks: [
        {
          id: "msg-200k",
          type: "conversation-message",
          role: "assistant",
          provenance: { sourceId: "a-200k", sourceOrder: 0 },
          children: [
            {
              id: "p-200k",
              type: "paragraph",
              provenance: { sourceOrder: 1 },
              children: [
                { type: "text", value: text200k },
                {
                  type: "inline-math",
                  math: {
                    sourceKind: "latex",
                    displayMode: false,
                    originalLatex: "P(x) = x^2 + 1",
                    derivedMathml:
                      '<math xmlns="http://www.w3.org/1998/Math/MathML"><mi>P</mi><mo>(</mo><mi>x</mi><mo>)</mo></math>',
                  },
                },
              ],
            },
          ],
        },
      ],
    };

    const encoded = await encodeChunkToSegments({
      sessionId: "sess-200k",
      jobId: "job-200k",
      documentId: "33333333-3333-4333-8333-333333333333",
      sequence: 0,
      chunk,
    });
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;

    const assembler = new ChunkTransferAssembler();
    let rebuilt: DocumentChunk | undefined;
    for (const seg of encoded.segments) {
      expect(checkMessageBounds(seg)).toBe(true);
      const step = await assembler.receive(seg);
      expect(step.ok).toBe(true);
      if (step.ok && step.complete) rebuilt = step.chunk;
    }
    expect(rebuilt).toEqual(chunk);
  });

  it("ADR 083: elevates DOM-node ceiling to 200,000 only for single-message fallback and preserves 20,000 elsewhere", () => {
    expect(MAX_OBSERVATION_NODES).toBe(20_000);
    expect(MAX_SINGLE_MESSAGE_OBSERVATION_NODES).toBe(200_000);

    // Unbatched and multi-message batches remain capped at 20,000
    expect(resolveEffectiveObservationNodeLimit(undefined)).toBe(20_000);
    expect(
      resolveEffectiveObservationNodeLimit({
        startMessageIndex: 0,
        maxMessages: 8,
        maxNodes: 200_000,
      }),
    ).toBe(20_000);

    // Single-message batch without explicit valid maxNodes remains at 20,000
    expect(
      resolveEffectiveObservationNodeLimit({
        startMessageIndex: 0,
        maxMessages: 1,
      }),
    ).toBe(20_000);
    expect(
      resolveEffectiveObservationNodeLimit({
        startMessageIndex: 0,
        maxMessages: 1,
        maxNodes: 19_999,
      }),
    ).toBe(20_000);
    expect(
      resolveEffectiveObservationNodeLimit({
        startMessageIndex: 0,
        maxMessages: 1,
        maxNodes: 20_000.5,
      }),
    ).toBe(20_000);

    // Valid single-message fallback elevates up to 200,000 and clamps above 200,000
    expect(
      resolveEffectiveObservationNodeLimit({
        startMessageIndex: 0,
        maxMessages: 1,
        maxNodes: 200_000,
      }),
    ).toBe(200_000);
    expect(
      resolveEffectiveObservationNodeLimit({
        startMessageIndex: 0,
        maxMessages: 1,
        maxNodes: 500_000,
      }),
    ).toBe(200_000);
  });
});
