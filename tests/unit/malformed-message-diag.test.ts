import { describe, expect, it } from "vitest";
import {
  ChunkTransferAssembler,
  extensionMessageSchema,
  summarizeValidationFailure,
} from "../../src/application";
import {
  inspectChunkInvariants,
  sha256HexFromBytes,
  StorageError,
} from "../../src/infrastructure/storage";

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

describe("Privacy-safe malformed-message validation diagnostics", () => {
  it("reports allowlisted message type, allowlisted schema field path, issue code, and stage on initial-parse failure", () => {
    const raw = {
      type: "capture:chunk",
      sessionId: "sess-diag-1",
      jobId: "job-diag-1",
      documentId: "11111111-1111-4111-8111-111111111111",
      sequence: 0,
      chunk: {
        chunkIndex: 0,
        blocks: [
          {
            id: "b-1",
            type: "conversation-message",
            role: "assistant",
            provenance: { sourceOrder: 0 },
            children: [
              {
                id: "b-2",
                type: "paragraph",
                provenance: { sourceOrder: 1 },
                children: [{ type: "inline-code", value: "" }],
              },
            ],
          },
        ],
      },
    };
    const parsed = extensionMessageSchema.safeParse(raw);
    expect(parsed.success).toBe(false);
    if (parsed.success) return;

    const detail = summarizeValidationFailure({
      stage: "initial-parse",
      rawMessageType: raw.type,
      kind: "schema-validation",
      issues: parsed.error.issues,
    });
    expect(detail).toBe(
      "initial-parse capture:chunk chunk.blocks.0.children.0.children.0.value (too_small)",
    );
    expect(detail.length).toBeLessThanOrEqual(100);

    // Ensure final capture:fail message using this detail stays within capture:fail schema max(200)
    const failMsg = extensionMessageSchema.safeParse({
      type: "capture:fail",
      sessionId: "sess-diag-1",
      jobId: "job-diag-1",
      code: "malformed-message",
      message: `Capture stopped after background worker rejected progress or data (malformed-message: ${detail}).`,
    });
    expect(failMsg.success).toBe(true);
  });

  it("never leaks non-allowlisted property names, unknown message types, or private field values", () => {
    const detail = summarizeValidationFailure({
      stage: "initial-parse",
      rawMessageType: "private:secret-conversation-title",
      kind: "schema-validation",
      issues: [
        {
          path: ["chunk", "secretPrivateFieldName", 0, "userPassword"],
          code: "invalid_type",
        },
      ],
    });
    expect(detail).toBe(
      "initial-parse unknown chunk.<unknown>.0.<unknown> (invalid_type)",
    );
    expect(detail).not.toContain("secret");
    expect(detail).not.toContain("Password");
    expect(detail).not.toContain("conversation");
  });

  it("distinguishes chunk-reassembly JSON decode failures from schema validation failures", async () => {
    const assembler = new ChunkTransferAssembler();
    const sessionId = "sess-reasm-1";
    const jobId = "job-reasm-1";
    const documentId = "11111111-1111-4111-8111-111111111111";

    // 1. Invalid JSON payload -> json-decode
    const badJsonBytes = new TextEncoder().encode("{not-valid-json");
    const badJsonSha = await sha256HexFromBytes(badJsonBytes.buffer);
    const half1 = badJsonBytes.subarray(0, 8);
    const half2 = badJsonBytes.subarray(8);
    expect(
      (
        await assembler.receive({
          type: "capture:chunk-part",
          sessionId,
          jobId,
          documentId,
          sequence: 0,
          partIndex: 0,
          totalParts: 2,
          totalBytes: badJsonBytes.byteLength,
          sha256: badJsonSha,
          base64: bytesToBase64(half1),
        })
      ).ok,
    ).toBe(true);
    const jsonFail = await assembler.receive({
      type: "capture:chunk-part",
      sessionId,
      jobId,
      documentId,
      sequence: 0,
      partIndex: 1,
      totalParts: 2,
      totalBytes: badJsonBytes.byteLength,
      sha256: badJsonSha,
      base64: bytesToBase64(half2),
    });
    expect(jsonFail).toEqual({
      ok: false,
      code: "malformed-message",
      detail: "chunk-reassembly capture:chunk-part json-decode",
    });

    // 2. Valid JSON but invalid UDM chunk -> schema-validation with allowlisted path + issue code
    const badChunkBytes = new TextEncoder().encode(
      JSON.stringify({ chunkIndex: 0, blocks: [] }),
    );
    const badChunkSha = await sha256HexFromBytes(badChunkBytes.buffer);
    const c1 = badChunkBytes.subarray(0, 12);
    const c2 = badChunkBytes.subarray(12);
    expect(
      (
        await assembler.receive({
          type: "capture:chunk-part",
          sessionId,
          jobId,
          documentId,
          sequence: 0,
          partIndex: 0,
          totalParts: 2,
          totalBytes: badChunkBytes.byteLength,
          sha256: badChunkSha,
          base64: bytesToBase64(c1),
        })
      ).ok,
    ).toBe(true);
    const schemaFail = await assembler.receive({
      type: "capture:chunk-part",
      sessionId,
      jobId,
      documentId,
      sequence: 0,
      partIndex: 1,
      totalParts: 2,
      totalBytes: badChunkBytes.byteLength,
      sha256: badChunkSha,
      base64: bytesToBase64(c2),
    });
    expect(schemaFail).toEqual({
      ok: false,
      code: "malformed-message",
      detail: "chunk-reassembly capture:chunk-part blocks (too_small)",
    });
  });

  it("enforces UDM resource budgets before recursive schema validation consistently across direct and segmented chunk paths", async () => {
    // Build a deeply nested payload (> maxDepth 64) that fails enforceUdmBudget BEFORE Zod recursion
    let deep: Record<string, unknown> = {
      id: "b-leaf",
      type: "paragraph",
      provenance: { sourceOrder: 0 },
      children: [{ type: "text", value: "private text must never leak" }],
    };
    for (let i = 0; i < 40; i++) {
      deep = {
        id: `b-${i}`,
        type: "blockquote",
        provenance: { sourceOrder: i },
        children: [deep],
      };
    }
    const deepChunk = { chunkIndex: 0, blocks: [deep] };

    // 1. Direct path (inspectChunkInvariants) throws StorageError("invalid-chunk") with budget-depth detail
    let directError: unknown;
    try {
      inspectChunkInvariants(deepChunk);
    } catch (err) {
      directError = err;
    }
    expect(directError).toBeInstanceOf(StorageError);
    expect((directError as StorageError).code).toBe("invalid-chunk");
    expect((directError as StorageError).detail).toBe(
      "storage-invariants capture:chunk budget-depth",
    );
    expect((directError as StorageError).detail).not.toContain("private");

    // 2. Segmented path (ChunkTransferAssembler) enforces the exact same budget-depth BEFORE schema validation
    const assembler = new ChunkTransferAssembler();
    const bytes = new TextEncoder().encode(JSON.stringify(deepChunk));
    const sha = await sha256HexFromBytes(bytes.buffer);
    const mid = Math.floor(bytes.byteLength / 2);
    expect(
      (
        await assembler.receive({
          type: "capture:chunk-part",
          sessionId: "sess-depth-1",
          jobId: "job-depth-1",
          documentId: "11111111-1111-4111-8111-111111111111",
          sequence: 0,
          partIndex: 0,
          totalParts: 2,
          totalBytes: bytes.byteLength,
          sha256: sha,
          base64: bytesToBase64(bytes.subarray(0, mid)),
        })
      ).ok,
    ).toBe(true);
    const segResult = await assembler.receive({
      type: "capture:chunk-part",
      sessionId: "sess-depth-1",
      jobId: "job-depth-1",
      documentId: "11111111-1111-4111-8111-111111111111",
      sequence: 0,
      partIndex: 1,
      totalParts: 2,
      totalBytes: bytes.byteLength,
      sha256: sha,
      base64: bytesToBase64(bytes.subarray(mid)),
    });
    expect(segResult).toEqual({
      ok: false,
      code: "malformed-message",
      detail: "chunk-reassembly capture:chunk-part budget-depth",
    });

    // 3. Direct schema-validation and chunk-digest-mismatch details remain allowlisted and <= 100 chars
    let schemaErr: unknown;
    try {
      inspectChunkInvariants({ chunkIndex: 0, blocks: [] });
    } catch (err) {
      schemaErr = err;
    }
    expect(schemaErr).toBeInstanceOf(StorageError);
    expect((schemaErr as StorageError).code).toBe("invalid-chunk");
    expect((schemaErr as StorageError).detail).toBe(
      "storage-invariants capture:chunk schema-validation",
    );

    const digestDetail = summarizeValidationFailure({
      stage: "storage-invariants",
      rawMessageType: "capture:chunk",
      kind: "chunk-digest-mismatch",
    });
    expect(digestDetail).toBe(
      "storage-invariants capture:chunk chunk-digest-mismatch",
    );
    expect(digestDetail.length).toBeLessThanOrEqual(100);
  });
});
