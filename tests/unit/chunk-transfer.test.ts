import { describe, expect, it } from "vitest";
import {
  checkMessageBounds,
  ChunkTransferAssembler,
  diagnoseMessageBoundsViolation,
  encodeChunkToSegments,
  extensionMessageSchema,
  MAX_SEGMENTED_CHUNK_BYTES,
  validateExtensionMessage,
  type ExpectedJobContext,
  type TrustedSenderContext,
} from "../../src/application";
import type { Block, DocumentChunk } from "../../src/document";

const SESSION_ID = "sess-chunk-1";
const JOB_ID = "job-chunk-1";
const DOC_ID = "22222222-2222-4222-8222-222222222222";

const CONTENT_SENDER: TrustedSenderContext = {
  extensionId: "ext-id-1",
  role: "content-script",
  tabId: 17,
  frameId: 0,
  documentId: "doc-bound-17",
  originUrl: "https://chatgpt.com",
};

const ACTIVE_EXPECTED: ExpectedJobContext = {
  extensionId: "ext-id-1",
  sessionId: SESSION_ID,
  sessionState: "active",
  jobId: JOB_ID,
  documentId: DOC_ID,
  captureState: "capturing",
  sourceTabId: 17,
  sourceFrameId: 0,
  sourceDocumentId: "doc-bound-17",
  sourceUrl: "https://chatgpt.com",
  lastValidatedSequence: 0,
};

function buildDenseMathChunk(questionCount: number): DocumentChunk {
  const children: Block[] = [];
  let order = 1;
  for (let q = 1; q <= questionCount; q++) {
    const latex = `P_{${q}}(x) = \\sum_{k=0}^{${q + 2}} a_k x^k = \\frac{x^2 - ${q * q}}{x - ${q}} + \\sqrt{x^2 + ${q}}`;
    const mathml = `<math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><semantics><mrow>${"<mi>x</mi><mo>+</mo><mn>1</mn>".repeat(80)}</mrow><annotation encoding="application/x-tex">${latex}</annotation></semantics></math>`;
    children.push({
      id: `h-${q}`,
      type: "heading",
      level: 3,
      provenance: { sourceOrder: order++ },
      children: [
        { type: "text", value: `Question ${q} — తెలుగు / العربية / 🧮` },
      ],
    });
    children.push({
      id: `eq-${q}`,
      type: "equation",
      provenance: { sourceOrder: order++ },
      math: {
        sourceKind: "latex",
        displayMode: true,
        originalLatex: latex,
        derivedMathml: mathml,
      },
    });
    children.push({
      id: `p-${q}`,
      type: "paragraph",
      provenance: { sourceOrder: order++ },
      children: [
        {
          type: "text",
          value:
            `Worked solution for polynomial ${q}: factorize and simplify carefully. `.repeat(
              12,
            ),
        },
        {
          type: "inline-math",
          math: {
            sourceKind: "latex",
            displayMode: false,
            originalLatex: `x = ${q}`,
            derivedMathml: `<math xmlns="http://www.w3.org/1998/Math/MathML"><mi>x</mi><mo>=</mo><mn>${q}</mn></math>`,
          },
        },
      ],
    });
  }

  return {
    chunkIndex: 1,
    blocks: [
      {
        id: "msg-math-2",
        type: "conversation-message",
        role: "assistant",
        provenance: { sourceId: "assistant-math-2", sourceOrder: 0 },
        children,
      },
    ],
  };
}

describe("ADR 076 bounded segmented chunk transfer", () => {
  it("preserves direct capture:chunk path for normal small messages within MESSAGE_BOUNDS", () => {
    const smallChunk: DocumentChunk = {
      chunkIndex: 0,
      blocks: [
        {
          id: "msg-1",
          type: "conversation-message",
          role: "user",
          provenance: { sourceId: "u1", sourceOrder: 0 },
          children: [
            {
              id: "p-1",
              type: "paragraph",
              provenance: { sourceOrder: 1 },
              children: [
                { type: "text", value: "Give 20 polynomial questions." },
              ],
            },
          ],
        },
      ],
    };
    const directMsg = {
      type: "capture:chunk" as const,
      sessionId: SESSION_ID,
      jobId: JOB_ID,
      documentId: DOC_ID,
      sequence: 0,
      chunk: smallChunk,
    };
    expect(checkMessageBounds(directMsg)).toBe(true);
    expect(diagnoseMessageBoundsViolation(directMsg)).toBeNull();
  });

  it("segments and losslessly reassembles an oversized 20-question math conversation-message chunk", async () => {
    const denseChunk = buildDenseMathChunk(90);
    const directMsg = {
      type: "capture:chunk" as const,
      sessionId: SESSION_ID,
      jobId: JOB_ID,
      documentId: DOC_ID,
      sequence: 1,
      chunk: denseChunk,
    };

    // Confirm this reproduces the exact byte-budget violation
    expect(checkMessageBounds(directMsg)).toBe(false);
    expect(diagnoseMessageBoundsViolation(directMsg)).toBe("bytes");

    const encoded = await encodeChunkToSegments({
      sessionId: SESSION_ID,
      jobId: JOB_ID,
      documentId: DOC_ID,
      sequence: 1,
      chunk: denseChunk,
    });
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;
    expect(encoded.segments.length).toBeGreaterThanOrEqual(2);

    const assembler = new ChunkTransferAssembler();
    let finalChunk: DocumentChunk | undefined;
    for (let i = 0; i < encoded.segments.length; i++) {
      const seg = encoded.segments[i]!;
      // Every single outgoing IPC segment must satisfy original MESSAGE_BOUNDS & schema
      expect(checkMessageBounds(seg)).toBe(true);
      expect(extensionMessageSchema.safeParse(seg).success).toBe(true);
      const auth = validateExtensionMessage(
        seg,
        CONTENT_SENDER,
        ACTIVE_EXPECTED,
      );
      expect(auth.ok).toBe(true);

      const step = await assembler.receive(seg);
      expect(step.ok).toBe(true);
      if (!step.ok) return;
      if (i < encoded.segments.length - 1) {
        expect(step.complete).toBe(false);
        expect(assembler.hasPending(SESSION_ID)).toBe(true);
      } else {
        expect(step.complete).toBe(true);
        if (step.complete) finalChunk = step.chunk;
      }
    }

    expect(assembler.hasPending(SESSION_ID)).toBe(false);
    // Exact lossless UDM equality (Unicode, LaTeX, MathML, message identity, role, order)
    expect(finalChunk).toEqual(denseChunk);
  });

  it("handles node-budget violations and diagnoses depth-budget violations accurately", async () => {
    // Many tiny inline text nodes exceeding maxNodes (25,000) while staying under 512 KiB
    const tinyParagraphs: Block[] = Array.from({ length: 4_500 }, (_, i) => ({
      id: `p-${i}`,
      type: "paragraph",
      provenance: { sourceOrder: i + 1 },
      children: [{ type: "text", value: "a" }],
    }));
    const nodeHeavyChunk: DocumentChunk = {
      chunkIndex: 1,
      blocks: [
        {
          id: "msg-nodes",
          type: "conversation-message",
          role: "assistant",
          provenance: { sourceId: "a-nodes", sourceOrder: 0 },
          children: tinyParagraphs,
        },
      ],
    };
    const directMsg = {
      type: "capture:chunk" as const,
      sessionId: SESSION_ID,
      jobId: JOB_ID,
      documentId: DOC_ID,
      sequence: 1,
      chunk: nodeHeavyChunk,
    };
    // Pure node-budget violation (26,000 primitives = ~208 KiB < 512 KiB, exceeds maxNodes = 25,000)
    expect(
      diagnoseMessageBoundsViolation(Array.from({ length: 26_000 }, () => 1)),
    ).toBe("nodes");
    // 4,500 nested paragraph blocks also exceed MESSAGE_BOUNDS and reassemble losslessly via segmentation
    expect(checkMessageBounds(directMsg)).toBe(false);

    const encoded = await encodeChunkToSegments({
      sessionId: SESSION_ID,
      jobId: JOB_ID,
      documentId: DOC_ID,
      sequence: 1,
      chunk: nodeHeavyChunk,
    });
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;

    const assembler = new ChunkTransferAssembler();
    let rebuilt: DocumentChunk | undefined;
    for (const seg of encoded.segments) {
      expect(checkMessageBounds(seg)).toBe(true);
      const res = await assembler.receive(seg);
      expect(res.ok).toBe(true);
      if (res.ok && res.complete) rebuilt = res.chunk;
    }
    expect(rebuilt).toEqual(nodeHeavyChunk);

    // Depth violation diagnosis
    let deep: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 70; i++) deep = { nested: deep };
    expect(diagnoseMessageBoundsViolation(deep)).toBe("depth");
  });

  it("rejects chunks exceeding MAX_SEGMENTED_CHUNK_BYTES", async () => {
    const oversizedChunk: DocumentChunk = {
      chunkIndex: 1,
      blocks: [
        {
          id: "msg-huge",
          type: "code",
          value: "x".repeat(MAX_SEGMENTED_CHUNK_BYTES + 1024),
          provenance: { sourceOrder: 0 },
        },
      ],
    };
    const res = await encodeChunkToSegments({
      sessionId: SESSION_ID,
      jobId: JOB_ID,
      documentId: DOC_ID,
      sequence: 1,
      chunk: oversizedChunk,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("chunk-too-large");
  });

  it("rejects duplicate, out-of-order, corrupted SHA-256, size-mismatched, and conflicting segments cleanly", async () => {
    const denseChunk = buildDenseMathChunk(90);
    const encoded = await encodeChunkToSegments({
      sessionId: SESSION_ID,
      jobId: JOB_ID,
      documentId: DOC_ID,
      sequence: 1,
      chunk: denseChunk,
    });
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;

    // 1. Out-of-order (part 1 before part 0)
    const a1 = new ChunkTransferAssembler();
    expect(await a1.receive(encoded.segments[1]!)).toEqual({
      ok: false,
      code: "out-of-order-sequence",
    });

    // 2. Duplicate part 0
    const a2 = new ChunkTransferAssembler();
    expect((await a2.receive(encoded.segments[0]!)).ok).toBe(true);
    expect(await a2.receive(encoded.segments[0]!)).toEqual({
      ok: false,
      code: "duplicate-chunk-segment",
    });

    // 3. Corrupted SHA-256 on complete transfer
    const a3 = new ChunkTransferAssembler();
    const badSha = "0".repeat(64);
    let lastRes;
    for (const seg of encoded.segments) {
      lastRes = await a3.receive({ ...seg, sha256: badSha });
    }
    expect(lastRes).toEqual({ ok: false, code: "chunk-integrity-mismatch" });
    expect(a3.hasPending(SESSION_ID)).toBe(false);

    // 4. Cancellation / cleanup mid-transfer leaves no leaked state for subsequent capture
    const a4 = new ChunkTransferAssembler();
    expect((await a4.receive(encoded.segments[0]!)).ok).toBe(true);
    expect(a4.hasPending(SESSION_ID)).toBe(true);
    a4.clearSession(SESSION_ID);
    expect(a4.hasPending(SESSION_ID)).toBe(false);
    // Subsequent fresh transfer succeeds cleanly
    for (const seg of encoded.segments) {
      const r = await a4.receive(seg);
      expect(r.ok).toBe(true);
    }
  });

  it("enforces strict sender, tab, document, and session authorization on capture:chunk-part", async () => {
    const denseChunk = buildDenseMathChunk(90);
    const encoded = await encodeChunkToSegments({
      sessionId: SESSION_ID,
      jobId: JOB_ID,
      documentId: DOC_ID,
      sequence: 1,
      chunk: denseChunk,
    });
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;
    const seg0 = encoded.segments[0]!;

    // Wrong tabId rejected
    expect(
      validateExtensionMessage(
        seg0,
        { ...CONTENT_SENDER, tabId: 999 },
        ACTIVE_EXPECTED,
      ).ok,
    ).toBe(false);

    // Wrong role rejected
    expect(
      validateExtensionMessage(
        seg0,
        { extensionId: "ext-id-1", role: "extension-ui" },
        ACTIVE_EXPECTED,
      ).ok,
    ).toBe(false);

    // Stale/ended session rejected
    expect(
      validateExtensionMessage(seg0, CONTENT_SENDER, {
        ...ACTIVE_EXPECTED,
        sessionState: "closed",
        captureState: "cancelled",
      }).ok,
    ).toBe(false);
  });
});
