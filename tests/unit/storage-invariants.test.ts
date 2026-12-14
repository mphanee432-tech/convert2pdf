import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  StorageError,
  inspectChunkInvariants,
  sha256HexFromBlob,
  sha256HexFromText,
} from "../../src/infrastructure/storage";

const chartBytes = readFileSync(
  new URL("../../experiments/poc-05/synthetic-chart.png", import.meta.url),
);

test("extracts block IDs, monotonic sourceOrder, and nested asset/style references from valid chunks", () => {
  const summary = inspectChunkInvariants({
    chunkIndex: 0,
    blocks: [
      {
        id: "b-0",
        provenance: { sourceOrder: 0 },
        styleId: "style-accent",
        type: "paragraph",
        children: [
          { type: "text", value: "Inline asset: " },
          { type: "inline-image", assetId: "asset-inline" },
        ],
      },
      {
        id: "b-1",
        provenance: { sourceOrder: 1 },
        type: "figure",
        children: [
          {
            id: "b-2",
            provenance: { sourceOrder: 2 },
            type: "image",
            assetId: "asset-chart",
          },
        ],
      },
    ],
  });

  expect(summary.blockIds).toEqual(["b-0", "b-1", "b-2"]);
  expect(summary.firstSourceOrder).toBe(0);
  expect(summary.lastSourceOrder).toBe(2);
  expect(summary.referencedAssetIds.sort()).toEqual([
    "asset-chart",
    "asset-inline",
  ]);
  expect(summary.referencedStyleIds).toEqual(["style-accent"]);
});

test("rejects intra-chunk duplicate IDs, non-monotonic order, and invalid chunks with privacy-safe errors", () => {
  expect(() =>
    inspectChunkInvariants({
      chunkIndex: 0,
      blocks: [
        { id: "dup", provenance: { sourceOrder: 0 }, type: "horizontal-rule" },
        { id: "dup", provenance: { sourceOrder: 1 }, type: "horizontal-rule" },
      ],
    }),
  ).toThrowError(StorageError);

  try {
    inspectChunkInvariants({
      chunkIndex: 0,
      blocks: [
        { id: "b-0", provenance: { sourceOrder: 5 }, type: "horizontal-rule" },
        { id: "b-1", provenance: { sourceOrder: 2 }, type: "horizontal-rule" },
      ],
    });
    expect.unreachable("Expected non-monotonic error");
  } catch (err) {
    expect(err).toBeInstanceOf(StorageError);
    expect((err as StorageError).code).toBe("non-monotonic-source-order");
  }

  try {
    inspectChunkInvariants({
      chunkIndex: 0,
      blocks: [{ type: "unknown-block", secret: "PRIVATE_CANARY_999" }],
    });
    expect.unreachable("Expected invalid chunk error");
  } catch (err) {
    expect(err).toBeInstanceOf(StorageError);
    expect((err as StorageError).code).toBe("invalid-chunk");
    expect((err as StorageError).message).not.toContain("PRIVATE_CANARY_999");
  }
});

test("computes deterministic Web Crypto SHA-256 digests for binary blobs and text", async () => {
  const blobA = new Blob([chartBytes], { type: "image/png" });
  const blobB = new Blob([chartBytes], { type: "image/png" });
  const hashA = await sha256HexFromBlob(blobA);
  const hashB = await sha256HexFromBlob(blobB);
  expect(hashA).toMatch(/^[0-9a-f]{64}$/u);
  expect(hashA).toBe(hashB);

  const textHash = await sha256HexFromText("exact-text");
  expect(textHash).toMatch(/^[0-9a-f]{64}$/u);
  expect(textHash).not.toBe(hashA);
});
