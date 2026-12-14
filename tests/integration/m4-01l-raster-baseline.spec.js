import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { createDocumentReader } from "../../src/document";
import { reconstructDocumentToPrintHtml } from "../../src/exporters/pdf";

test.use({ launchOptions: { chromiumSandbox: true } });

const pngBytes = readFileSync(
  new URL("../../experiments/poc-05/synthetic-chart.png", import.meta.url),
);

let dynamicBundle;

test.beforeAll(async () => {
  const resolve = createRequire(import.meta.resolve("wxt"));
  const { build } = await import(pathToFileURL(resolve.resolve("vite")).href);
  const built = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      lib: {
        entry: path.resolve("src/adapters/chatgpt/dynamic.ts"),
        formats: ["es"],
        fileName: () => "dynamic.js",
      },
      rollupOptions: {
        output: { inlineDynamicImports: true },
      },
    },
  });
  dynamicBundle = built[0].output[0].code;
});

function inspectPdf(buf) {
  const latin1 = buf.toString("latin1");
  return {
    headerOk: latin1.startsWith("%PDF-"),
    eofOk: latin1.includes("%%EOF"),
    imageCount: (latin1.match(/\/Subtype\s*\/Image\b/gu) ?? []).length,
    fontCount: (latin1.match(/\/Type\s*\/Font\b/gu) ?? []).length,
  };
}

test("M4-01L (IMG-REG-02–07/09): preserves generated raster image inside a long mixed-content virtualized conversation across Light and Dark PDFs, diagnoses 401/cross-origin truthfully, and distinguishes source-DOM 'Image unavailable' text", async ({
  page,
  context,
}) => {
  await page.route("https://chatgpt.com/**", (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/c/m4-01l-raster") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html>
        <html lang="en">
          <head><meta charset="utf-8"><title>M4-01L Generated Raster Baseline</title></head>
          <body style="margin:0">
            <main>
              <div id="scroller" style="height:420px;overflow-y:auto">
                <div id="win"></div>
              </div>
            </main>
          </body>
        </html>`,
      });
    }
    if (u.pathname === "/bundle/dynamic.js") {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: dynamicBundle,
      });
    }
    if (u.pathname === "/media/generated-robot.png") {
      return route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBytes,
      });
    }
    if (u.pathname === "/media/auth-blocked.png") {
      return route.fulfill({
        status: 401,
        contentType: "text/plain",
        body: "Unauthorized",
      });
    }
    return route.abort();
  });

  await page.goto("https://chatgpt.com/c/m4-01l-raster");

  // 1. Long mixed-content conversation with button-wrapped delayed generated raster + SVG diagram + auth-blocked image
  const captured = await page.evaluate(async () => {
    const { captureDynamicChatGPT } =
      await import("https://chatgpt.com/bundle/dynamic.js");
    const scroller = document.getElementById("scroller");
    const win = document.getElementById("win");

    const turnsHtml = [];
    for (let i = 1; i <= 6; i++) {
      const role = i % 2 === 1 ? "user" : "assistant";
      if (i === 4) {
        turnsHtml.push(`
          <article data-testid="conversation-turn-4" style="min-height:260px">
            <div data-message-author-role="assistant" data-message-id="m4l-a-gen">
              <p>Generated workspace visual:</p>
              <button type="button" aria-label="Open generated image">
                <img id="gen-robot-img" alt="Futuristic AI robot workspace" width="640" height="360" />
              </button>
              <svg viewBox="0 0 400 120" width="400" height="120" xmlns="http://www.w3.org/2000/svg">
                <rect x="0" y="0" width="400" height="120" fill="rgb(24, 35, 51)" />
                <rect x="20" y="30" width="160" height="60" fill="#f1f5f9" />
                <text x="100" y="65" fill="#EDEDED" font-size="14" text-anchor="middle">Pipeline</text>
              </svg>
            </div>
          </article>
        `);
      } else if (i === 6) {
        turnsHtml.push(`
          <article data-testid="conversation-turn-6" style="min-height:260px">
            <div data-message-author-role="assistant" data-message-id="m4l-a-fail">
              <p>Blocked image check:</p>
              <img src="/media/auth-blocked.png" alt="Protected raster" width="200" height="120" />
              <img src="https://cdn.other.example/ext.png" alt="External raster" width="200" height="120" />
            </div>
          </article>
        `);
      } else {
        turnsHtml.push(`
          <article data-testid="conversation-turn-${i}" style="min-height:260px">
            <div data-message-author-role="${role}" data-message-id="m4l-m-${i}">
              <p>Long conversation message ${i}</p>
            </div>
          </article>
        `);
      }
    }
    win.innerHTML = turnsHtml.join("");
    scroller.scrollTop = 0;

    // Simulate delayed src hydration for the generated raster image
    setTimeout(() => {
      const img = document.getElementById("gen-robot-img");
      if (img) img.setAttribute("src", "/media/generated-robot.png");
    }, 120);

    const blocks = [];
    const assets = [];
    const blobs = {};
    const res = await captureDynamicChatGPT(document, {
      collectAssets: true,
      allowDetailsExpansion: false,
      limits: { sampleMs: 40, waitMs: 2_000, timeMs: 12_000, steps: 60 },
      async onPersistBlock(entry) {
        blocks.push(entry.block);
        for (const { ref, blob } of entry.assets) {
          assets.push(ref);
          const buf = new Uint8Array(await blob.arrayBuffer());
          let bin = "";
          for (let j = 0; j < buf.length; j++)
            bin += String.fromCharCode(buf[j]);
          blobs[ref.id] = { mime: blob.type, b64: btoa(bin), bytes: blob.size };
        }
      },
    });

    // 2. Source-DOM fallback check: when ChatGPT's own DOM renders literal "Image unavailable" (no <img>),
    // the extension preserves that text verbatim without inventing an image or emitting false asset errors
    win.innerHTML = `
      <article data-testid="conversation-turn-1">
        <div data-message-author-role="assistant" data-message-id="m4l-dom-fallback">
          <div class="chatgpt-image-fallback"><p>Image unavailable</p></div>
        </div>
      </article>
    `;
    scroller.scrollTop = 0;
    const domFallbackBlocks = [];
    const domFallbackAssets = [];
    const domFallbackRes = await captureDynamicChatGPT(document, {
      collectAssets: true,
      allowDetailsExpansion: false,
      limits: { sampleMs: 40, waitMs: 1_000, timeMs: 6_000, steps: 20 },
      async onPersistBlock(entry) {
        domFallbackBlocks.push(entry.block);
        for (const a of entry.assets) domFallbackAssets.push(a.ref);
      },
    });

    return {
      header: res.header,
      coverage: res.coverage,
      reason: res.reason,
      diagnostics: res.diagnostics,
      blocks,
      assets,
      blobs,
      domFallback: {
        reason: domFallbackRes.reason,
        assetsCount: domFallbackAssets.length,
        text: domFallbackBlocks[0]?.children?.[0]?.children?.[0]?.value ?? "",
      },
    };
  });

  // Verify generated raster captured with exact original bytes alongside SVG diagram
  expect(captured.blocks).toHaveLength(6);
  const rasterAssets = captured.assets.filter((a) => a.kind === "raster");
  const svgAssets = captured.assets.filter((a) => a.kind === "svg");
  expect(rasterAssets).toHaveLength(1);
  expect(svgAssets).toHaveLength(1);
  const rasterBuf = Buffer.from(
    captured.blobs[rasterAssets[0].id].b64,
    "base64",
  );
  expect(rasterBuf.equals(pngBytes)).toBe(true);

  // Truthful diagnostics for 401 and cross-origin images
  const diagCodes = captured.diagnostics.map((d) => d.code);
  expect(diagCodes).toContain("asset-auth-unavailable");
  expect(diagCodes).toContain("asset-cross-origin-inaccessible");

  // Source-DOM "Image unavailable" text is preserved verbatim without fabricating an asset
  expect(captured.domFallback.reason).toBe("unproven-edge");
  expect(captured.domFallback.assetsCount).toBe(0);
  expect(captured.domFallback.text).toBe("Image unavailable");

  // Same immutable snapshot exports BOTH Light and Dark PDFs with embedded raster /Subtype /Image
  const blobMap = new Map(
    Object.entries(captured.blobs).map(([id, info]) => [
      id,
      new Blob([Buffer.from(info.b64, "base64")], { type: info.mime }),
    ]),
  );
  const reader = createDocumentReader(
    {
      header: {
        ...captured.header,
        coverage: captured.coverage,
        stopReason: captured.reason,
      },
      blocks: captured.blocks,
      assets: captured.assets,
      diagnostics: captured.diagnostics,
    },
    blobMap,
  );

  const printPage = await context.newPage();
  for (const theme of ["light", "dark"]) {
    const out = await reconstructDocumentToPrintHtml(reader, {
      paperSize: "A4",
      orientation: "portrait",
      marginMm: 15,
      theme,
      resolveAssetSrc: (id) => `assets/${id}`,
    });
    let html = out.html;
    for (const ref of captured.assets) {
      const themedSvg = out.adaptedSvgs[ref.id];
      const dataUrl = themedSvg
        ? `data:image/svg+xml;base64,${Buffer.from(themedSvg).toString("base64")}`
        : `data:${ref.mime};base64,${captured.blobs[ref.id].b64}`;
      html = html.replaceAll(`assets/${ref.id}`, dataUrl);
    }
    await printPage.setContent(html, { waitUntil: "load" });
    await printPage.emulateMedia({ media: "print" });
    const pdfBuf = await printPage.pdf({ format: "A4", printBackground: true });
    const pdfInfo = inspectPdf(pdfBuf);
    expect(pdfInfo.headerOk).toBe(true);
    expect(pdfInfo.eofOk).toBe(true);
    expect(pdfInfo.imageCount).toBeGreaterThanOrEqual(1);
    expect(pdfInfo.fontCount).toBeGreaterThan(0);
  }
  await printPage.close();
});
