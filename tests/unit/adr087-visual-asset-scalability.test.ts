import { describe, expect, it } from "vitest";
import { ASSET_LIMITS } from "../../src/adapters/chatgpt/assets";
import {
  createDocumentReader,
  StrictModeBlockedError,
  UDM_SCHEMA_VERSION,
  type AssetReference,
  type Block,
  type DocumentSnapshot,
} from "../../src/document";
import { reconstructDocumentToPrintHtml } from "../../src/exporters/pdf";

// Valid 1x1 PNG binary
const TINY_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06,
  0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44,
  0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d,
  0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42,
  0x60, 0x82,
]);

function makeSvgBlob(index: number): Blob {
  const xml = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 120" width="240" height="120"><rect x="4" y="4" width="232" height="112" rx="8" fill="#f8fafc" stroke="#334155"/><text x="20" y="64" fill="#0f172a" font-size="14">Diagram ${index}</text></svg>`;
  return new Blob([xml], { type: "image/svg+xml" });
}

describe("ADR 087 visual asset scalability and security", () => {
  it("aligns ASSET_LIMITS for 1,000-page visual workloads while preserving security ceilings", () => {
    expect(ASSET_LIMITS.maxAssets).toBe(1_000);
    expect(ASSET_LIMITS.maxTotalBytes).toBe(100 * 1024 * 1024);
    expect(ASSET_LIMITS.maxAssetBytes).toBe(5 * 1024 * 1024);
    expect(ASSET_LIMITS.maxSvgNodes).toBe(2_048);
    expect(ASSET_LIMITS.maxSvgDepth).toBe(32);
    expect(ASSET_LIMITS.maxSvgChars).toBe(262_144);
    expect(ASSET_LIMITS.maxCanvasDimension).toBe(4_096);
    expect(ASSET_LIMITS.maxCanvasPixels).toBe(16_777_216);
    expect(ASSET_LIMITS.maxImageDimension).toBe(16_384);
    expect(ASSET_LIMITS.maxImagePixels).toBe(67_108_864);
    expect(ASSET_LIMITS.fetchTimeoutMs).toBe(10_000);
  });

  it("reconstructs 600 unique mixed SVG and raster assets in strict mode with zero omissions and preserves order", async () => {
    const assets: AssetReference[] = [];
    const blocks: Block[] = [];
    const blobs = new Map<string, Blob>();

    for (let i = 0; i < 600; i++) {
      const id = `asset-${i}`;
      const isSvg = i % 2 === 0;
      const blob = isSvg
        ? makeSvgBlob(i)
        : new Blob([TINY_PNG_BYTES], { type: "image/png" });
      blobs.set(id, blob);
      assets.push({
        id,
        kind: isSvg ? "svg" : "raster",
        mime: isSvg ? "image/svg+xml" : "image/png",
        bytes: blob.size,
      });
      blocks.push({
        id: `img-block-${i}`,
        type: "image",
        assetId: id,
        alt: `Visual asset ${i}`,
        provenance: { sourceOrder: i },
      });
    }

    const snapshot: DocumentSnapshot = {
      header: {
        schemaVersion: UDM_SCHEMA_VERSION,
        id: "66666666-6666-4666-8666-666666666666",
        metadata: {
          title: "ADR 087 600 Visual Assets",
          capturedAt: "2026-12-17T00:00:00.000Z",
        },
        source: {
          adapterId: "chatgpt",
          safeUrl: "https://chatgpt.com/c/adr-087-assets",
          scope: "entire",
        },
        coverage: "known-complete",
        stopReason: "complete",
      },
      blocks,
      assets,
      diagnostics: [],
    };

    const reader = createDocumentReader(snapshot, blobs);
    const res = await reconstructDocumentToPrintHtml(reader, {
      strictMode: true,
      theme: "dark",
      resolveAssetSrc: (assetId) => `blob:https://chatgpt.com/${assetId}`,
    });

    expect(res.diagnostics).toEqual([]);
    expect(res.html).toContain("Visual asset 0");
    expect(res.html).toContain("Visual asset 599");
    const imgTags = res.html.match(/<img\b/gu) ?? [];
    expect(imgTags).toHaveLength(600);
  });

  it("blocks strict mode and reports explicit omission in non-strict mode when an asset is unavailable", async () => {
    const snapshot: DocumentSnapshot = {
      header: {
        schemaVersion: UDM_SCHEMA_VERSION,
        id: "77777777-7777-4777-8777-777777777777",
        metadata: {
          title: "ADR 087 Missing Asset",
          capturedAt: "2026-12-17T00:00:00.000Z",
        },
        source: {
          adapterId: "chatgpt",
          safeUrl: "https://chatgpt.com/c/adr-087-missing",
          scope: "entire",
        },
        coverage: "known-complete",
        stopReason: "complete",
      },
      blocks: [
        {
          id: "img-missing",
          type: "image",
          assetId: "asset-missing",
          alt: "Missing chart",
          provenance: { sourceOrder: 0 },
        },
      ],
      assets: [
        {
          id: "asset-missing",
          kind: "raster",
          mime: "image/png",
          bytes: TINY_PNG_BYTES.byteLength,
        },
      ],
      diagnostics: [],
    };

    const reader = createDocumentReader(snapshot);
    await expect(
      reconstructDocumentToPrintHtml(reader, {
        strictMode: true,
        resolveAssetSrc: () => undefined,
      }),
    ).rejects.toBeInstanceOf(StrictModeBlockedError);

    const nonStrict = await reconstructDocumentToPrintHtml(reader, {
      strictMode: false,
      resolveAssetSrc: () => undefined,
    });
    expect(
      nonStrict.diagnostics.some((d) => d.code === "pdf-asset-unavailable"),
    ).toBe(true);
    expect(nonStrict.html).toContain("Missing chart");
  });
});
