import {
  documentChunkSchema,
  enforceUdmBudget,
  UdmBudgetError,
  type DocumentChunk,
} from "../document";
import { sha256HexFromBytes } from "../infrastructure/storage/invariants";
import {
  checkMessageBounds,
  CHUNK_SEGMENT_BYTES,
  MAX_CHUNK_PARTS,
  MAX_SEGMENTED_CHUNK_BYTES,
  summarizeValidationFailure,
} from "./messages";

export type ChunkPartMessage = {
  type: "capture:chunk-part";
  sessionId: string;
  jobId: string;
  documentId: string;
  sequence: number;
  partIndex: number;
  totalParts: number;
  totalBytes: number;
  sha256: string;
  base64: string;
};

export type EncodeChunkSegmentsResult =
  | {
      ok: true;
      segments: ChunkPartMessage[];
      totalBytes: number;
      sha256: string;
    }
  | {
      ok: false;
      code: "chunk-too-large" | "segment-bounds-exceeded";
      message: string;
    };

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Serializes a single DocumentChunk into bounded UTF-8 base64 segments
 * strictly complying with MESSAGE_BOUNDS and MAX_SEGMENTED_CHUNK_BYTES (ADR 076).
 */
export async function encodeChunkToSegments(params: {
  sessionId: string;
  jobId: string;
  documentId: string;
  sequence: number;
  chunk: DocumentChunk;
}): Promise<EncodeChunkSegmentsResult> {
  const json = JSON.stringify(params.chunk);
  const bytes = new TextEncoder().encode(json);
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_SEGMENTED_CHUNK_BYTES) {
    return {
      ok: false,
      code: "chunk-too-large",
      message: `Chunk size (${bytes.byteLength} bytes) exceeds the ${MAX_SEGMENTED_CHUNK_BYTES}-byte segmented transfer limit.`,
    };
  }
  const totalParts = Math.ceil(bytes.byteLength / CHUNK_SEGMENT_BYTES);
  // Protocol requires totalParts >= 2 for segmented transfer; if raw UTF-8 fits in 1 segment
  // (e.g. exceeded maxNodes rather than maxEstimatedBytes), split into 2 halves so every
  // segment passes capture:chunk-part's schema and MESSAGE_BOUNDS.
  const effectiveTotalParts = Math.max(2, totalParts);
  if (effectiveTotalParts > MAX_CHUNK_PARTS) {
    return {
      ok: false,
      code: "chunk-too-large",
      message: `Chunk requires ${effectiveTotalParts} segments, exceeding the ${MAX_CHUNK_PARTS}-segment limit.`,
    };
  }
  const sliceSize = Math.ceil(bytes.byteLength / effectiveTotalParts);
  const sha256 = await sha256HexFromBytes(bytes.buffer);
  const segments: ChunkPartMessage[] = [];
  for (let partIndex = 0; partIndex < effectiveTotalParts; partIndex++) {
    const start = partIndex * sliceSize;
    const end = Math.min(bytes.byteLength, start + sliceSize);
    const slice = bytes.subarray(start, end);
    const segmentMsg: ChunkPartMessage = {
      type: "capture:chunk-part",
      sessionId: params.sessionId,
      jobId: params.jobId,
      documentId: params.documentId,
      sequence: params.sequence,
      partIndex,
      totalParts: effectiveTotalParts,
      totalBytes: bytes.byteLength,
      sha256,
      base64: bytesToBase64(slice),
    };
    if (!checkMessageBounds(segmentMsg)) {
      return {
        ok: false,
        code: "segment-bounds-exceeded",
        message: "Encoded chunk segment exceeded MESSAGE_BOUNDS.",
      };
    }
    segments.push(segmentMsg);
  }
  return { ok: true, segments, totalBytes: bytes.byteLength, sha256 };
}

export type PendingChunkTransfer = {
  sessionId: string;
  jobId: string;
  documentId: string;
  sequence: number;
  totalParts: number;
  totalBytes: number;
  sha256: string;
  nextPart: number;
  parts: Uint8Array[];
  receivedBytes: number;
};

export type ChunkSegmentReceiveResult =
  | { ok: true; complete: false; partIndex: number }
  | { ok: true; complete: true; chunk: DocumentChunk; totalBytes: number }
  | {
      ok: false;
      code:
        | "invalid-chunk-segment"
        | "conflicting-chunk-transfer"
        | "duplicate-chunk-segment"
        | "out-of-order-sequence"
        | "chunk-size-mismatch"
        | "chunk-integrity-mismatch"
        | "malformed-message";
      detail?: string;
    };

/**
 * Stateful, bounded receiver for sequential capture:chunk-part transfers (ADR 076).
 * Enforces at most 1 in-flight chunk transfer per session, exact sequencing,
 * aggregate byte bounds, SHA-256 verification, and full UDM schema/budget validation.
 */
export class ChunkTransferAssembler {
  private readonly pending = new Map<string, PendingChunkTransfer>();

  clearSession(sessionId: string): void {
    this.pending.delete(sessionId);
  }

  hasPending(sessionId: string): boolean {
    return this.pending.has(sessionId);
  }

  async receive(msg: ChunkPartMessage): Promise<ChunkSegmentReceiveResult> {
    if (
      msg.partIndex >= msg.totalParts ||
      msg.totalParts < 2 ||
      msg.totalParts > MAX_CHUNK_PARTS ||
      msg.totalBytes < 1 ||
      msg.totalBytes > MAX_SEGMENTED_CHUNK_BYTES
    ) {
      return { ok: false, code: "invalid-chunk-segment" };
    }

    let bytes: Uint8Array;
    try {
      bytes = base64ToBytes(msg.base64);
    } catch {
      return { ok: false, code: "invalid-chunk-segment" };
    }
    if (bytes.byteLength === 0 || bytes.byteLength > CHUNK_SEGMENT_BYTES) {
      return { ok: false, code: "invalid-chunk-segment" };
    }

    const existing = this.pending.get(msg.sessionId);
    if (msg.partIndex === 0) {
      if (existing) {
        if (existing.sequence === msg.sequence) {
          return { ok: false, code: "duplicate-chunk-segment" };
        }
        return { ok: false, code: "conflicting-chunk-transfer" };
      }
      if (bytes.byteLength > msg.totalBytes) {
        return { ok: false, code: "chunk-size-mismatch" };
      }
      this.pending.set(msg.sessionId, {
        sessionId: msg.sessionId,
        jobId: msg.jobId,
        documentId: msg.documentId,
        sequence: msg.sequence,
        totalParts: msg.totalParts,
        totalBytes: msg.totalBytes,
        sha256: msg.sha256,
        nextPart: 1,
        parts: [bytes],
        receivedBytes: bytes.byteLength,
      });
      return { ok: true, complete: false, partIndex: 0 };
    }

    if (!existing) {
      return { ok: false, code: "out-of-order-sequence" };
    }
    if (
      existing.sequence !== msg.sequence ||
      existing.jobId !== msg.jobId ||
      existing.documentId !== msg.documentId ||
      existing.totalParts !== msg.totalParts ||
      existing.totalBytes !== msg.totalBytes ||
      existing.sha256 !== msg.sha256
    ) {
      return { ok: false, code: "conflicting-chunk-transfer" };
    }
    if (msg.partIndex < existing.nextPart) {
      return { ok: false, code: "duplicate-chunk-segment" };
    }
    if (msg.partIndex > existing.nextPart) {
      return { ok: false, code: "out-of-order-sequence" };
    }
    if (
      existing.receivedBytes + bytes.byteLength > existing.totalBytes ||
      existing.receivedBytes + bytes.byteLength > MAX_SEGMENTED_CHUNK_BYTES
    ) {
      this.pending.delete(msg.sessionId);
      return { ok: false, code: "chunk-size-mismatch" };
    }

    existing.parts.push(bytes);
    existing.receivedBytes += bytes.byteLength;
    existing.nextPart += 1;

    if (msg.partIndex < existing.totalParts - 1) {
      return { ok: true, complete: false, partIndex: msg.partIndex };
    }

    // Final segment arrived: always remove staging entry before returning
    this.pending.delete(msg.sessionId);
    if (existing.receivedBytes !== existing.totalBytes) {
      return { ok: false, code: "chunk-size-mismatch" };
    }

    const fullBytes = new Uint8Array(existing.receivedBytes);
    let offset = 0;
    for (const part of existing.parts) {
      fullBytes.set(part, offset);
      offset += part.byteLength;
    }

    const actualSha = await sha256HexFromBytes(fullBytes.buffer);
    if (actualSha !== existing.sha256) {
      return { ok: false, code: "chunk-integrity-mismatch" };
    }

    let parsed: unknown;
    try {
      const jsonText = new TextDecoder("utf-8", { fatal: true }).decode(
        fullBytes,
      );
      parsed = JSON.parse(jsonText);
    } catch {
      return {
        ok: false,
        code: "malformed-message",
        detail: summarizeValidationFailure({
          stage: "chunk-reassembly",
          rawMessageType: "capture:chunk-part",
          kind: "json-decode",
        }),
      };
    }

    try {
      enforceUdmBudget(parsed);
    } catch (error) {
      return {
        ok: false,
        code: "malformed-message",
        detail: summarizeValidationFailure({
          stage: "chunk-reassembly",
          rawMessageType: "capture:chunk-part",
          kind:
            error instanceof UdmBudgetError ? error.code : "schema-validation",
        }),
      };
    }

    const chunkParsed = documentChunkSchema.safeParse(parsed);
    if (!chunkParsed.success) {
      return {
        ok: false,
        code: "malformed-message",
        detail: summarizeValidationFailure({
          stage: "chunk-reassembly",
          rawMessageType: "capture:chunk-part",
          kind: "schema-validation",
          issues: chunkParsed.error.issues,
        }),
      };
    }
    const validatedChunk = chunkParsed.data;
    if (validatedChunk.chunkIndex !== existing.sequence) {
      return {
        ok: false,
        code: "malformed-message",
        detail: summarizeValidationFailure({
          stage: "chunk-reassembly",
          rawMessageType: "capture:chunk-part",
          kind: "schema-validation",
          issues: [{ path: ["chunkIndex"], code: "invalid_value" }],
        }),
      };
    }
    return {
      ok: true,
      complete: true,
      chunk: validatedChunk,
      totalBytes: existing.totalBytes,
    };
  }
}
