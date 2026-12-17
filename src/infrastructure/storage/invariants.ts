import {
  documentChunkSchema,
  enforceUdmBudget,
  UdmBudgetError,
} from "../../document";
import type { Block, DocumentChunk, Inline } from "../../document";
import { StorageError } from "./types";

export type ChunkInvariantSummary = {
  chunk: DocumentChunk;
  blockIds: string[];
  firstSourceOrder: number;
  lastSourceOrder: number;
  referencedAssetIds: string[];
  referencedStyleIds: string[];
};

function collectInlineAssetIds(items: Inline[], target: Set<string>) {
  for (const item of items) {
    if (item.type === "inline-image") {
      target.add(item.assetId);
    } else if (item.type === "inline-math" && item.math.fallbackAssetId) {
      target.add(item.math.fallbackAssetId);
    } else if (item.type === "link") {
      collectInlineAssetIds(item.children, target);
    }
  }
}

export function inspectChunkInvariants(
  rawChunk: unknown,
): ChunkInvariantSummary {
  try {
    enforceUdmBudget(rawChunk);
  } catch (error) {
    const budgetCode =
      error instanceof UdmBudgetError ? error.code : "schema-validation";
    throw new StorageError(
      "invalid-chunk",
      "Chunk failed strict UDM resource budget validation.",
      `storage-invariants capture:chunk ${budgetCode}`,
    );
  }
  const parsed = documentChunkSchema.safeParse(rawChunk);
  if (!parsed.success) {
    throw new StorageError(
      "invalid-chunk",
      "Chunk failed strict UDM structural validation.",
      "storage-invariants capture:chunk schema-validation",
    );
  }
  const chunk: DocumentChunk = parsed.data;

  const blockIdSet = new Set<string>();
  const assetIdSet = new Set<string>();
  const styleIdSet = new Set<string>();
  let firstSourceOrder = -1;
  let lastSourceOrder = -1;

  function walk(blocks: Block[]) {
    for (const block of blocks) {
      if (blockIdSet.has(block.id)) {
        throw new StorageError(
          "duplicate-block-id",
          "Chunk contains duplicate block identity.",
        );
      }
      blockIdSet.add(block.id);

      const order = block.provenance.sourceOrder;
      if (firstSourceOrder === -1) {
        firstSourceOrder = order;
      } else if (order <= lastSourceOrder) {
        throw new StorageError(
          "non-monotonic-source-order",
          "Chunk contains non-monotonic block sourceOrder.",
        );
      }
      lastSourceOrder = order;

      if (block.styleId) {
        styleIdSet.add(block.styleId);
      }

      switch (block.type) {
        case "heading":
        case "paragraph":
          collectInlineAssetIds(block.children, assetIdSet);
          break;
        case "list":
          for (const item of block.items) walk(item);
          break;
        case "blockquote":
        case "conversation-message":
          walk(block.children);
          break;
        case "figure":
          walk(block.children);
          if (block.caption) collectInlineAssetIds(block.caption, assetIdSet);
          break;
        case "table":
          if (block.caption) collectInlineAssetIds(block.caption, assetIdSet);
          for (const row of block.rows) {
            for (const cell of row) walk(cell.children);
          }
          break;
        case "image":
          assetIdSet.add(block.assetId);
          if (block.caption) collectInlineAssetIds(block.caption, assetIdSet);
          break;
        case "equation":
          if (block.math.fallbackAssetId) {
            assetIdSet.add(block.math.fallbackAssetId);
          }
          break;
        case "widget":
          walk(block.children);
          if (block.snapshotAssetId) assetIdSet.add(block.snapshotAssetId);
          if (block.dataAssetId) assetIdSet.add(block.dataAssetId);
          break;
        case "unsupported":
          if (block.fallbackAssetId) assetIdSet.add(block.fallbackAssetId);
          break;
        case "code":
        case "horizontal-rule":
          break;
      }
    }
  }

  walk(chunk.blocks);

  return {
    chunk,
    blockIds: Array.from(blockIdSet),
    firstSourceOrder,
    lastSourceOrder,
    referencedAssetIds: Array.from(assetIdSet),
    referencedStyleIds: Array.from(styleIdSet),
  };
}

export async function sha256HexFromBytes(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export async function sha256HexFromBlob(blob: Blob): Promise<string> {
  return sha256HexFromBytes(await blob.arrayBuffer());
}

export async function sha256HexFromText(text: string): Promise<string> {
  const encoded = new TextEncoder().encode(text);
  const copy = new Uint8Array(encoded.byteLength);
  copy.set(encoded);
  return sha256HexFromBytes(copy.buffer);
}
