import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const origin = "https://chatgpt.com";
const bundle = new Map();

test.beforeAll(async () => {
  const resolve = createRequire(import.meta.resolve("wxt"));
  const { build } = await import(pathToFileURL(resolve.resolve("vite")).href);
  const entries = [
    ["/bundle/dynamic.js", "src/adapters/chatgpt/dynamic.ts"],
    ["/bundle/pdf.js", "src/exporters/pdf/index.ts"],
  ];
  for (const [routePath, entry] of entries) {
    const output = await build({
      configFile: false,
      logLevel: "silent",
      build: {
        write: false,
        target: "chrome130",
        lib: {
          entry: path.resolve(root, entry),
          formats: ["es"],
        },
        rollupOptions: {
          output: { inlineDynamicImports: true },
        },
      },
    });
    bundle.set(routePath, output[0].output[0].code);
  }
});

function countPdfPages(pdfBuffer) {
  const latin1 = pdfBuffer.toString("latin1");
  const matches = latin1.match(/\/Type\s*\/Page\b(?!s)/gu);
  return matches ? matches.length : 0;
}

async function mountShell(page, routePath = "/c/adr087-assets") {
  await page.route(`${origin}/**`, (route) => {
    const url = new URL(route.request().url());
    if (bundle.has(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: bundle.get(url.pathname),
      });
    }
    if (url.pathname === routePath) {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>ADR 087 Assets</title></head><body><main><div id="scroller" style="height:600px;overflow-y:auto;overflow-anchor:none"><div id="turns"></div></div></main></body></html>`,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });
  await page.goto(`${origin}${routePath}`);
}

test("ADR 087: end-to-end dynamic capture persists 600 unique mixed SVG + raster assets with deduplication, enforces 1,001-asset ceiling, rejects malicious SVGs, and cleans up on cancellation", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await mountShell(page, "/c/adr087-capture");

  const outcome = await page.evaluate(async () => {
    const { captureDynamicChatGPT } =
      await import("https://chatgpt.com/bundle/dynamic.js");
    const { reconstructDocumentToPrintHtml } =
      await import("https://chatgpt.com/bundle/pdf.js");

    // Generate unique valid PNG data URLs via offscreen canvas (fast, unique RGB pixels).
    function makeUniquePngDataUrl(index) {
      const c = document.createElement("canvas");
      c.width = 16;
      c.height = 16;
      const ctx = c.getContext("2d");
      ctx.fillStyle = `rgb(${index % 256}, ${(index * 7) % 256}, ${(index * 13) % 256})`;
      ctx.fillRect(0, 0, 16, 16);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect((index % 12) + 1, ((index >> 2) % 12) + 1, 3, 3);
      return c.toDataURL("image/png");
    }

    function mountVisualTurns(totalUnique, opts = {}) {
      const container = document.getElementById("turns");
      const frag = document.createDocumentFragment();
      const assetsPerTurn = opts.assetsPerTurn ?? 6;
      const turnCount = Math.ceil(totalUnique / assetsPerTurn);
      let assetIdx = 0;

      for (let t = 0; t < turnCount; t++) {
        const article = document.createElement("article");
        article.setAttribute("data-testid", `conversation-turn-${t + 1}`);
        const msg = document.createElement("div");
        msg.setAttribute(
          "data-message-author-role",
          t % 2 === 0 ? "user" : "assistant",
        );
        msg.setAttribute("data-message-id", `vis-msg-${t}`);

        const p = document.createElement("p");
        p.textContent = `Visual turn ${t}`;
        msg.appendChild(p);

        for (let a = 0; a < assetsPerTurn && assetIdx < totalUnique; a++) {
          const i = assetIdx++;
          if (opts.rasterEvery && i % opts.rasterEvery === 0) {
            const img = document.createElement("img");
            img.src = makeUniquePngDataUrl(i);
            img.alt = `Raster chart ${i}`;
            img.width = 16;
            img.height = 16;
            msg.appendChild(img);
          } else {
            const svgNS = "http://www.w3.org/2000/svg";
            const svg = document.createElementNS(svgNS, "svg");
            svg.setAttribute("viewBox", "0 0 180 60");
            svg.setAttribute("width", "180");
            svg.setAttribute("height", "60");
            svg.setAttribute("role", "img");
            svg.setAttribute("aria-label", `SVG diagram ${i}`);
            const rect = document.createElementNS(svgNS, "rect");
            rect.setAttribute("x", "2");
            rect.setAttribute("y", "2");
            rect.setAttribute("width", "176");
            rect.setAttribute("height", "56");
            rect.setAttribute("fill", "#f1f5f9");
            rect.setAttribute("stroke", "#334155");
            const text = document.createElementNS(svgNS, "text");
            text.setAttribute("x", "12");
            text.setAttribute("y", "36");
            text.setAttribute("fill", "#0f172a");
            text.textContent = `Diagram ${i}`;
            svg.append(rect, text);
            msg.appendChild(svg);
          }
        }

        // Duplicate first SVG on turn 0 to verify SHA-256 deduplication.
        if (opts.includeDuplicate && t === 0) {
          const dup = msg.querySelector("svg")?.cloneNode(true);
          if (dup) msg.appendChild(dup);
        }

        // Inject malicious SVG if requested.
        if (opts.includeMaliciousSvg && t === 0) {
          const wrap = document.createElement("div");
          wrap.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><script>window.__xss=1</script><rect width="80" height="40"/></svg>`;
          msg.appendChild(wrap.firstElementChild);
        }

        article.appendChild(msg);
        frag.appendChild(article);
      }
      container.replaceChildren(frag);
      document.getElementById("scroller").scrollTop = 0;
    }

    // 1. Capture 600 unique mixed assets (500 SVGs + 100 raster PNGs + 1 duplicate SVG)
    //    exercising genuine onPersistAsset + onPersistBlock + PDF reconstruction.
    mountVisualTurns(600, {
      assetsPerTurn: 10,
      rasterEvery: 6,
      includeDuplicate: true,
    });
    const persistedAssets = new Map();
    const persistedBlocks = [];
    const t0 = performance.now();
    const cap600 = await captureDynamicChatGPT(document, {
      collectAssets: true,
      limits: { sampleMs: 10, waitMs: 500, timeMs: 60_000 },
      async onPersistBlock({ block, assets }) {
        for (const { ref, blob } of assets) {
          persistedAssets.set(ref.id, { ref, blob });
        }
        persistedBlocks.push(block);
      },
    });
    const cap600Ms = Math.round(performance.now() - t0);

    // Reconstruct captured blocks & persisted assets into print HTML.
    const assetRefs = [...persistedAssets.values()].map((e) => e.ref);
    const reader = {
      header: {
        schemaVersion: "1.0.0-draft.1",
        id: "88888888-8888-4888-8888-888888888888",
        metadata: {
          title: "ADR 087 Captured 600 Assets",
          capturedAt: "2026-12-17T00:00:00.000Z",
        },
        source: {
          adapterId: "chatgpt",
          safeUrl: "https://chatgpt.com/c/adr087-capture",
          scope: "entire",
        },
        coverage: "known-complete",
        stopReason: "complete",
      },
      assets: assetRefs,
      styles: [],
      diagnostics: cap600.diagnostics,
      async *blocks() {
        for (const b of persistedBlocks) yield b;
      },
      async getAsset(id) {
        return persistedAssets.get(id)?.blob;
      },
    };
    const recon600BlobUrls = new Map();
    for (const [id, entry] of persistedAssets) {
      recon600BlobUrls.set(id, URL.createObjectURL(entry.blob));
    }
    const recon600 = await reconstructDocumentToPrintHtml(reader, {
      strictMode: true,
      resolveAssetSrc: (assetId) => recon600BlobUrls.get(assetId),
    });
    for (const url of recon600BlobUrls.values()) {
      URL.revokeObjectURL(url);
    }

    // 2. 1,001 unique assets must trigger explicit asset-count-limit omission.
    mountVisualTurns(1_001, { assetsPerTurn: 20 });
    const overAssets = new Map();
    const cap1001 = await captureDynamicChatGPT(document, {
      collectAssets: true,
      limits: { sampleMs: 10, waitMs: 500, timeMs: 60_000 },
      async onPersistBlock({ assets }) {
        for (const { ref, blob } of assets) {
          overAssets.set(ref.id, { ref, blob });
        }
      },
    });

    // 3. Malicious SVG must be rejected with explicit asset-svg-active-or-external omission.
    mountVisualTurns(2, { assetsPerTurn: 2, includeMaliciousSvg: true });
    const capMalicious = await captureDynamicChatGPT(document, {
      collectAssets: true,
      limits: { sampleMs: 10, waitMs: 500, timeMs: 30_000 },
      async onPersistBlock() {},
    });

    // 4. Cancellation midway must clean up retained blobs and restore scrollTop.
    mountVisualTurns(200, { assetsPerTurn: 10 });
    const ac = new AbortController();
    let persistedBeforeCancel = 0;
    const capCancelled = await captureDynamicChatGPT(document, {
      collectAssets: true,
      signal: ac.signal,
      limits: { sampleMs: 10, waitMs: 500, timeMs: 30_000 },
      async onPersistBlock({ assets }) {
        persistedBeforeCancel += assets.length;
        if (persistedBeforeCancel >= 15) ac.abort();
      },
    });

    return {
      cap600: {
        durationMs: cap600Ms,
        reason: cap600.reason,
        coverage: cap600.coverage,
        persistedBlockCount: persistedBlocks.length,
        persistedAssetCount: persistedAssets.size,
        finalRetainedBlobs: cap600.traversalMetrics.finalRetainedBlobs,
        diagnostics: cap600.diagnostics,
        reconDiagnostics: recon600.diagnostics,
        reconImgCount: (recon600.html.match(/<img\b/gu) ?? []).length,
      },
      cap1001: {
        persistedAssetCount: overAssets.size,
        coverage: cap1001.coverage,
        diagnostics: cap1001.diagnostics,
      },
      capMalicious: {
        coverage: capMalicious.coverage,
        diagnostics: capMalicious.diagnostics,
      },
      capCancelled: {
        reason: capCancelled.reason,
        finalRetainedBlobs: capCancelled.traversalMetrics.finalRetainedBlobs,
      },
    };
  });

  // 600 unique assets + 1 duplicate -> 600 unique persisted, 601 rendered <img> tags, 0 omissions, 0 retained blobs.
  expect(outcome.cap600.persistedAssetCount).toBe(600);
  expect(outcome.cap600.reconImgCount).toBe(601);
  expect(outcome.cap600.finalRetainedBlobs).toBe(0);
  expect(outcome.cap600.diagnostics).toEqual([]);
  expect(outcome.cap600.reconDiagnostics).toEqual([]);
  expect(outcome.cap600.coverage).toBe("unknown");

  // 1,001 unique assets -> 1,000 persisted + explicit asset-count-limit omission.
  expect(outcome.cap1001.persistedAssetCount).toBe(1_000);
  expect(outcome.cap1001.coverage).toBe("incomplete");
  expect(
    outcome.cap1001.diagnostics.some((d) => d.code === "asset-count-limit"),
  ).toBe(true);

  // Malicious SVG rejected explicitly.
  expect(outcome.capMalicious.coverage).toBe("incomplete");
  expect(
    outcome.capMalicious.diagnostics.some(
      (d) => d.code === "asset-svg-active-or-external",
    ),
  ).toBe(true);

  // Cancellation cleans up all retained blobs.
  expect(outcome.capCancelled.reason).toBe("cancelled");
  expect(outcome.capCancelled.finalRetainedBlobs).toBe(0);
});

test("ADR 087: renders ~100, ~500, and ~1,000 actual image-heavy PDF pages with >500 unique mixed SVG + raster assets and verified image decode readiness", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await mountShell(page, "/c/adr087-pdf");

  // Calibrated from measured 91 A4 pages for 150 sections (~1.65 sections/page):
  // 100p: 170 sections (170 unique); 500p: 840 sections (600 unique); 1000p: 1,680 sections (600 unique)
  const workloads = [
    { label: "100p-visual", sections: 170, uniqueAssets: 170, minPages: 95 },
    { label: "500p-visual", sections: 840, uniqueAssets: 600, minPages: 480 },
    {
      label: "1000p-visual",
      sections: 1_680,
      uniqueAssets: 600,
      minPages: 950,
    },
  ];

  for (const w of workloads) {
    await page.goto(`${origin}/c/adr087-pdf`);
    const built = await page.evaluate(
      async ({ label, sections, uniqueAssets }) => {
        const { reconstructDocumentToPrintHtml } =
          await import("https://chatgpt.com/bundle/pdf.js");

        const assets = [];
        const blobUrls = new Map();
        const blobs = new Map();

        // Build unique SVG diagrams (80%) and unique raster PNG charts (20%) with real blob: URLs.
        for (let i = 0; i < uniqueAssets; i++) {
          const id = `vis-${i}`;
          if (i % 5 === 0) {
            const c = document.createElement("canvas");
            c.width = 480;
            c.height = 240;
            const ctx = c.getContext("2d");
            ctx.fillStyle = "#f8fafc";
            ctx.fillRect(0, 0, 480, 240);
            ctx.fillStyle = `hsl(${(i * 37) % 360}, 65%, 45%)`;
            ctx.fillRect(24, 48, 120 + (i % 200), 140);
            ctx.fillStyle = "#0f172a";
            ctx.font = "18px sans-serif";
            ctx.fillText(`Raster Chart ${i}`, 24, 32);
            const url = c.toDataURL("image/png");
            const bin = atob(url.split(",")[1]);
            const bytes = new Uint8Array(bin.length);
            for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
            const blob = new Blob([bytes], { type: "image/png" });
            blobs.set(id, blob);
            blobUrls.set(id, URL.createObjectURL(blob));
            assets.push({
              id,
              kind: "raster",
              mime: "image/png",
              bytes: blob.size,
            });
          } else {
            const xml = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 260" width="480" height="260"><rect x="4" y="4" width="472" height="252" rx="10" fill="#f8fafc" stroke="#334155" stroke-width="2"/><rect x="30" y="60" width="${100 + (i % 240)}" height="120" rx="6" fill="#0284c7" opacity="0.25"/><text x="30" y="40" fill="#0f172a" font-size="18">Architecture Diagram ${i}</text></svg>`;
            const blob = new Blob([xml], { type: "image/svg+xml" });
            blobs.set(id, blob);
            blobUrls.set(id, URL.createObjectURL(blob));
            assets.push({
              id,
              kind: "svg",
              mime: "image/svg+xml",
              bytes: blob.size,
            });
          }
        }

        const blocks = [];
        let order = 0;
        const caption =
          "Figure illustrating system architecture, data flow, and verification checkpoints across multi-stage capture and print reconstruction pipelines.";
        for (let s = 0; s < sections; s++) {
          const assetId = `vis-${s % uniqueAssets}`;
          blocks.push({
            id: `msg-${s}`,
            type: "conversation-message",
            role: s % 2 === 0 ? "user" : "assistant",
            provenance: { sourceOrder: order++ },
            children: [
              {
                id: `h-${s}`,
                type: "heading",
                level: 3,
                provenance: { sourceOrder: order++ },
                children: [
                  {
                    type: "text",
                    value:
                      s === 0
                        ? `FIRST_VISUAL_MARKER Section ${s + 1}`
                        : s === sections - 1
                          ? `LAST_VISUAL_MARKER Section ${s + 1}`
                          : `Visual Section ${s + 1}`,
                  },
                ],
              },
              {
                id: `p-${s}`,
                type: "paragraph",
                provenance: { sourceOrder: order++ },
                children: [{ type: "text", value: caption }],
              },
              {
                id: `img-${s}`,
                type: "image",
                assetId,
                alt: `Visual asset ${s}`,
                provenance: { sourceOrder: order++ },
              },
            ],
          });
        }

        const reader = {
          header: {
            schemaVersion: "1.0.0-draft.1",
            id: "99999999-9999-4999-8999-999999999999",
            metadata: {
              title: `ADR 087 ${label}`,
              capturedAt: "2026-12-17T00:00:00.000Z",
            },
            source: {
              adapterId: "chatgpt",
              safeUrl: "https://chatgpt.com/c/adr087-pdf",
              scope: "entire",
            },
            coverage: "known-complete",
            stopReason: "complete",
          },
          assets,
          styles: [],
          diagnostics: [],
          async *blocks() {
            for (const b of blocks) yield b;
          },
          async getAsset(id) {
            return blobs.get(id);
          },
        };

        const t0 = performance.now();
        const res = await reconstructDocumentToPrintHtml(reader, {
          strictMode: true,
          paperSize: "A4",
          orientation: "portrait",
          marginMm: 15,
          resolveAssetSrc: (assetId) => blobUrls.get(assetId),
        });
        const reconMs = Math.round(performance.now() - t0);
        const totalAssetBytes = assets.reduce((sum, a) => sum + a.bytes, 0);

        // Render directly into the live document (same origin as blob: URLs) and wait for image decode.
        const styleEl = document.createElement("style");
        styleEl.textContent = res.css;
        document.head.replaceChildren(styleEl);
        document.body.innerHTML = res.bodyHtml;
        const imgs = [...document.querySelectorAll("img")];
        await Promise.all(
          imgs.map((img) =>
            img.complete
              ? Promise.resolve()
              : new Promise((resolve) => {
                  img.addEventListener("load", resolve, { once: true });
                  img.addEventListener("error", resolve, { once: true });
                }),
          ),
        );
        await Promise.all(
          imgs.map((img) =>
            typeof img.decode === "function"
              ? img.decode().catch(() => undefined)
              : Promise.resolve(),
          ),
        );
        const failedDecode = imgs.filter(
          (img) => !img.complete || img.naturalWidth === 0,
        ).length;

        return {
          reconMs,
          totalAssetBytes,
          diagnostics: res.diagnostics,
          totalImgs: imgs.length,
          failedDecode,
          hasFirst: res.html.includes("FIRST_VISUAL_MARKER"),
          hasLast: res.html.includes("LAST_VISUAL_MARKER"),
        };
      },
      w,
    );

    expect(built.diagnostics, w.label).toEqual([]);
    expect(built.hasFirst, w.label).toBe(true);
    expect(built.hasLast, w.label).toBe(true);
    expect(built.totalImgs, w.label).toBe(w.sections);
    expect(built.failedDecode, w.label).toBe(0);

    const tPdf = performance.now();
    const pdfBuf = await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
    });
    const pdfMs = Math.round(performance.now() - tPdf);
    const actualPages = countPdfPages(pdfBuf);
    const rssMiB = Math.round(process.memoryUsage().rss / (1024 * 1024));

    console.log(
      "ADR087_VISUAL_PDF_BENCH:",
      JSON.stringify({
        label: w.label,
        sections: w.sections,
        uniqueAssets: w.uniqueAssets,
        totalAssetBytes: built.totalAssetBytes,
        actualPages,
        reconMs: built.reconMs,
        pdfMs,
        pdfBytes: pdfBuf.byteLength,
        rssMiB,
      }),
    );

    expect(actualPages, w.label).toBeGreaterThanOrEqual(w.minPages);
  }
});
