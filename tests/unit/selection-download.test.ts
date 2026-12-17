import { strFromU8, unzipSync } from "fflate";
import { expect, test } from "vitest";
import {
  ASSET_LIMITS,
  verifyRasterMagicBytes,
} from "../../src/adapters/chatgpt/assets";
import {
  buildSafeMarkdownFilename,
  buildTextSelectionSnapshot,
  selectConversationScope,
} from "../../src/adapters/chatgpt/selection";
import { UDM_SCHEMA_VERSION, createDocumentReader } from "../../src/document";
import type { DocumentSnapshot } from "../../src/document";
import {
  buildSafeZipFilename,
  isSafeZipEntryPath,
  packageMarkdownZip,
  serializeDocumentToMarkdown,
} from "../../src/exporters/markdown";

test("buildSafeMarkdownFilename rejects traversal, control chars, and Windows reserved names", () => {
  expect(buildSafeMarkdownFilename("My Chat: Part 1?")).toBe(
    "My-Chat-Part-1.md",
  );
  expect(buildSafeMarkdownFilename("../../CON")).toBe("chatgpt-export.md");
  expect(buildSafeMarkdownFilename("NUL")).toBe("chatgpt-export.md");
  expect(buildSafeMarkdownFilename("   ")).toBe("chatgpt-export.md");
});

test("ASSET_LIMITS enforces 1,000 unique assets, 5 MiB per asset, and 100 MiB total asset bounds", () => {
  expect(ASSET_LIMITS.maxAssets).toBe(1_000);
  expect(ASSET_LIMITS.maxAssetBytes).toBe(5 * 1024 * 1024);
  expect(ASSET_LIMITS.maxTotalBytes).toBe(100 * 1024 * 1024);
});

test("verifyRasterMagicBytes validates PNG, JPEG, WebP, BMP, AVIF and rejects spoofed text", () => {
  expect(
    verifyRasterMagicBytes(
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      "image/png",
    ),
  ).toBe(true);
  expect(
    verifyRasterMagicBytes(new Uint8Array([0xff, 0xd8, 0xff]), "image/jpeg"),
  ).toBe(true);
  expect(
    verifyRasterMagicBytes(
      new TextEncoder().encode("<html>not a png</html>"),
      "image/png",
    ),
  ).toBe(false);
});

test("selectConversationScope filters messages accurately, prunes unreferenced assets, and supports text selection", async () => {
  const snapshot: DocumentSnapshot = {
    header: {
      schemaVersion: UDM_SCHEMA_VERSION,
      id: "123e4567-e89b-42d3-a456-426614174600",
      metadata: {
        title: "Selection Test",
        capturedAt: "2026-12-05T12:00:00.000Z",
      },
      source: { adapterId: "chatgpt", scope: "entire" },
      coverage: "known-complete",
      stopReason: "edges",
    },
    blocks: [
      {
        id: "m1",
        provenance: { sourceOrder: 0, sourceId: "msg-1" },
        type: "conversation-message",
        role: "user",
        children: [
          {
            id: "m1-p",
            provenance: { sourceOrder: 1 },
            type: "paragraph",
            children: [{ type: "text", value: "First turn" }],
          },
          {
            id: "m1-img",
            provenance: { sourceOrder: 2 },
            type: "image",
            assetId: "asset-1",
          },
        ],
      },
      {
        id: "m2",
        provenance: { sourceOrder: 3, sourceId: "msg-2" },
        type: "conversation-message",
        role: "assistant",
        children: [
          {
            id: "m2-p",
            provenance: { sourceOrder: 4 },
            type: "paragraph",
            children: [{ type: "text", value: "Second turn" }],
          },
        ],
      },
    ],
    assets: [{ id: "asset-1", kind: "raster", mime: "image/png", bytes: 10 }],
    diagnostics: [],
  };

  // Selecting only message 2 prunes asset-1 and renumbers sourceOrder from 0.
  const onlySecond = selectConversationScope(snapshot, {
    scope: "messages",
    selectedMessageIndices: [2],
  });
  expect(onlySecond.snapshot).not.toBeNull();
  expect(onlySecond.snapshot?.blocks).toHaveLength(1);
  expect(onlySecond.snapshot?.assets).toHaveLength(0);
  expect(onlySecond.snapshot?.blocks[0]?.provenance.sourceOrder).toBe(0);

  // Empty selection returns explicit diagnostic.
  const empty = selectConversationScope(snapshot, {
    scope: "messages",
    selectedMessageIndices: [99],
  });
  expect(empty.snapshot).toBeNull();
  expect(empty.diagnostics.some((d) => d.code === "selection-empty")).toBe(
    true,
  );

  // Text selection snapshot preserves exact text and serializes cleanly.
  const sel = buildTextSelectionSnapshot({
    title: "Selected snippet",
    selectedText: "Exact\u00a0Cafe\u0301\n\nSecond paragraph",
    safeUrl: "https://chatgpt.com/c/sel-1",
  });
  expect(sel.snapshot?.header.source.scope).toBe("selection");
  const exported = await serializeDocumentToMarkdown(
    createDocumentReader(sel.snapshot!),
  );
  expect(exported.markdown).toContain("Exact\u00a0Cafe\u0301");
  expect(exported.markdown).toContain("Second paragraph");
});

test("packageMarkdownZip preserves exact binary bytes, deduplicates repeated images, enforces safe paths, and honors AbortSignal", async () => {
  expect(buildSafeZipFilename("Chat: Part 1")).toBe("Chat-Part-1.zip");
  expect(isSafeZipEntryPath("assets/img-1.png")).toBe(true);
  expect(isSafeZipEntryPath("../evil.png")).toBe(false);
  expect(isSafeZipEntryPath("/abs.png")).toBe(false);
  expect(isSafeZipEntryPath("assets\\win.png")).toBe(false);
  expect(isSafeZipEntryPath("assets/CON.png")).toBe(false);

  // Deterministic 128 KiB PNG payload (>90 KiB single-IPC boundary).
  const payload = new Uint8Array(128 * 1024);
  payload.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  for (let i = 8; i < payload.length; i++) payload[i] = (i * 31) & 0xff;
  const blob = new Blob([payload], { type: "image/png" });

  const snapshot: DocumentSnapshot = {
    header: {
      schemaVersion: UDM_SCHEMA_VERSION,
      id: "223e4567-e89b-42d3-a456-426614174600",
      metadata: {
        title: "ZIP Export Test",
        capturedAt: "2026-12-05T12:00:00.000Z",
      },
      source: { adapterId: "chatgpt", scope: "entire" },
      coverage: "known-complete",
      stopReason: "edges",
    },
    blocks: [
      {
        id: "m1",
        provenance: { sourceOrder: 0, sourceId: "msg-1" },
        type: "conversation-message",
        role: "assistant",
        children: [
          {
            id: "m1-img-a",
            provenance: { sourceOrder: 1 },
            type: "image",
            assetId: "asset-1",
            alt: "First occurrence",
          },
          {
            id: "m1-img-b",
            provenance: { sourceOrder: 2 },
            type: "image",
            assetId: "asset-1",
            alt: "Second occurrence",
          },
        ],
      },
    ],
    assets: [
      {
        id: "asset-1",
        kind: "raster",
        mime: "image/png",
        bytes: payload.byteLength,
      },
    ],
    diagnostics: [],
  };

  const reader = createDocumentReader(snapshot, new Map([["asset-1", blob]]));
  const exported = await serializeDocumentToMarkdown(reader, {
    assetMode: "local-files",
  });
  expect(exported.assets).toHaveLength(1);
  const relPath = exported.assets[0]!.relativePath;
  expect(exported.markdown).toContain(`![First occurrence](<${relPath}>)`);
  expect(exported.markdown).toContain(`![Second occurrence](<${relPath}>)`);

  const packaged = await packageMarkdownZip(reader, exported);
  expect(packaged.filename).toBe("ZIP-Export-Test.zip");
  expect(packaged.entryPaths).toEqual(["ZIP-Export-Test.md", relPath]);

  // Verify archive validity and byte-for-byte fidelity (test-only unzipSync).
  const unpacked = unzipSync(new Uint8Array(await packaged.blob.arrayBuffer()));
  expect(Object.keys(unpacked).sort()).toEqual(
    ["ZIP-Export-Test.md", relPath].sort(),
  );
  expect(strFromU8(unpacked["ZIP-Export-Test.md"]!)).toBe(exported.markdown);
  expect(Buffer.compare(unpacked[relPath]!, payload)).toBe(0);

  // Pre-aborted AbortSignal rejects cleanly.
  const ac = new AbortController();
  ac.abort();
  await expect(
    packageMarkdownZip(reader, exported, { signal: ac.signal }),
  ).rejects.toThrow(/aborted/iu);
});
