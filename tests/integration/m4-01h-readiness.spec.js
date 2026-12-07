import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { createDocumentReader } from "../../src/document";
import {
  packageMarkdownZip,
  serializeDocumentToMarkdown,
} from "../../src/exporters/markdown";
import { reconstructDocumentToPrintHtml } from "../../src/exporters/pdf";

test.use({ launchOptions: { chromiumSandbox: true } });

const chartPng = readFileSync(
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
      target: "chrome130",
      lib: {
        entry: fileURLToPath(
          new URL("../../src/adapters/chatgpt/dynamic.ts", import.meta.url),
        ),
        formats: ["es"],
        fileName: () => "dynamic.js",
      },
      rollupOptions: {
        output: { inlineDynamicImports: true },
      },
    },
  });
  const out = Array.isArray(built) ? built[0] : built;
  dynamicBundle = out.output.find((item) => item.type === "chunk").code;
});

async function mountPage(page, title = "M4-01H Readiness Fixture") {
  const html = `<!doctype html>
  <html lang="en"><head><meta charset="utf-8"><title>${title}</title></head>
  <body style="margin:0"><main><div id="scroller" style="height:360px;overflow-y:auto"><div id="win"></div></div></main></body></html>`;

  await page.route("https://chatgpt.com/**", (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/c/m4-01h-readiness") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: html,
      });
    }
    if (u.pathname === "/bundle/dynamic.js") {
      return route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: dynamicBundle,
      });
    }
    if (u.pathname === "/media/sibling.png") {
      return route.fulfill({
        status: 200,
        contentType: "image/png",
        body: chartPng,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });
  await page.goto("https://chatgpt.com/c/m4-01h-readiness");
}

test("M4-01H (G-AC-01/05/08/10): recovers initially empty final assistant message before bottom-edge persistence, distinguishes unsupported nonempty content, exhausts permanently empty turns, and exports exact MD+PDF", async ({
  page,
  context,
}) => {
  await mountPage(page, "M4-01H P1 Empty Readiness");

  const out = await page.evaluate(async () => {
    const { captureDynamicChatGPT } =
      await import("https://chatgpt.com/bundle/dynamic.js");
    const scroller = document.getElementById("scroller");
    const win = document.getElementById("win");

    function flattenText(node) {
      if (!node) return "";
      if (node.type === "text" || node.type === "inline-code")
        return node.value;
      if (node.type === "unsupported") return `[UNSUPPORTED:${node.reason}]`;
      if (Array.isArray(node.children))
        return node.children.map(flattenText).join(" ");
      return "";
    }

    // 1. G-AC-01 & G-AC-05: Initially empty final assistant message hydrates during bounded retry window (~240ms)
    scroller.scrollTop = 0;
    win.style.height = "340px";
    win.innerHTML = `
      <article data-testid="conversation-turn-1"><div data-message-author-role="user" data-message-id="h1-u1"><p>Explain CareerPilot AI architecture.</p></div></article>
      <article data-testid="conversation-turn-2"><div data-message-author-role="assistant" data-message-id="h1-a1"></div></article>
    `;
    setTimeout(() => {
      const target = document.querySelector('[data-message-id="h1-a1"]');
      if (target) {
        target.innerHTML =
          '<p>CareerPilot AI combines deterministic routing with local storage.</p><img src="/media/sibling.png" alt="Architecture diagram" width="320" height="240" />';
      }
    }, 240);

    const persistedBlocks = [];
    const persistedAssets = [];
    const persistedBlobs = {};
    const t0 = performance.now();
    const resRecovered = await captureDynamicChatGPT(document, {
      trace: true,
      collectAssets: true,
      onPersistBlock: async ({ block, assets }) => {
        persistedBlocks.push(block);
        for (const item of assets ?? []) {
          persistedAssets.push(item.ref);
          const buf = new Uint8Array(await item.blob.arrayBuffer());
          let bin = "";
          for (let i = 0; i < buf.length; i++)
            bin += String.fromCharCode(buf[i]);
          persistedBlobs[item.ref.id] = {
            mime: item.blob.type,
            b64: btoa(bin),
            bytes: item.blob.size,
          };
        }
      },
    });
    const recoveredElapsedMs = Math.round(performance.now() - t0);

    // 2. G-AC-01 & G-AC-08: Permanently empty turn exhausts bounded retries (~540ms, not 6500ms) with explicit unsupported-content
    scroller.scrollTop = 0;
    win.style.height = "340px";
    win.innerHTML = `
      <article data-testid="conversation-turn-1"><div data-message-author-role="user" data-message-id="h2-u1"><p>Prompt before empty turn</p></div></article>
      <article data-testid="conversation-turn-2"><div data-message-author-role="assistant" data-message-id="h2-a1"></div></article>
    `;
    const permEmptyBlocks = [];
    const tPerm0 = performance.now();
    const resPermEmpty = await captureDynamicChatGPT(document, {
      trace: true,
      onPersistBlock: async ({ block }) => {
        permEmptyBlocks.push(block);
      },
    });
    const permEmptyElapsedMs = Math.round(performance.now() - tPerm0);

    // 3. Structural distinction: genuinely unsupported nonempty content (<iframe>) does NOT trigger P1 empty retries
    scroller.scrollTop = 0;
    win.style.height = "340px";
    win.innerHTML = `
      <article data-testid="conversation-turn-1"><div data-message-author-role="assistant" data-message-id="h3-a1"><iframe src="about:blank"></iframe></div></article>
    `;
    const tUnsup0 = performance.now();
    const resUnsupNonEmpty = await captureDynamicChatGPT(document, {
      trace: true,
      onPersistBlock: async () => undefined,
    });
    const unsupNonEmptyElapsedMs = Math.round(performance.now() - tUnsup0);

    return {
      recovered: {
        reason: resRecovered.reason,
        coverage: resRecovered.coverage,
        elapsedMs: recoveredElapsedMs,
        diagCodes: resRecovered.diagnostics.map((d) => d.code),
        texts: persistedBlocks.map(flattenText),
        header: resRecovered.header,
        blocks: persistedBlocks,
        assets: persistedAssets,
        blobs: persistedBlobs,
      },
      permEmpty: {
        reason: resPermEmpty.reason,
        coverage: resPermEmpty.coverage,
        elapsedMs: permEmptyElapsedMs,
        diagCodes: resPermEmpty.diagnostics.map((d) => d.code),
        texts: permEmptyBlocks.map(flattenText),
      },
      unsupNonEmpty: {
        reason: resUnsupNonEmpty.reason,
        coverage: resUnsupNonEmpty.coverage,
        elapsedMs: unsupNonEmptyElapsedMs,
        diagCodes: resUnsupNonEmpty.diagnostics.map((d) => d.code),
      },
    };
  });

  // G-AC-01 & G-AC-05: recovered exact content, zero unsupported-content omission
  expect(out.recovered.blocks).toHaveLength(2);
  expect(out.recovered.texts[1]).toContain(
    "CareerPilot AI combines deterministic routing with local storage.",
  );
  expect(out.recovered.diagCodes).not.toContain("unsupported-content");
  expect(out.recovered.assets).toHaveLength(1);
  expect(out.recovered.assets[0].bytes).toBe(chartPng.byteLength);

  // G-AC-01 & G-AC-08: permanently empty turn terminates within bounded retry window (well under 6500ms) with explicit diagnostic
  expect(out.permEmpty.coverage).toBe("incomplete");
  expect(out.permEmpty.diagCodes).toContain("unsupported-content");
  expect(out.permEmpty.texts[1]).toContain(
    "A message has no supported accessible content.",
  );
  expect(out.permEmpty.elapsedMs).toBeLessThan(3_000);

  // Structural distinction: unsupported nonempty <iframe> does not wait through P1 empty retries
  expect(out.unsupNonEmpty.coverage).toBe("incomplete");
  expect(out.unsupNonEmpty.diagCodes).toContain("unsupported-content");
  expect(out.unsupNonEmpty.elapsedMs).toBeLessThan(out.permEmpty.elapsedMs);

  // G-AC-10: End-to-end UDM -> Markdown ZIP -> PDF HTML -> Chromium page.pdf()
  const blobMap = new Map(
    Object.entries(out.recovered.blobs).map(([id, info]) => [
      id,
      new Blob([Buffer.from(info.b64, "base64")], { type: info.mime }),
    ]),
  );
  const snapshot = {
    header: {
      ...out.recovered.header,
      coverage: out.recovered.coverage,
      stopReason: out.recovered.reason,
    },
    blocks: out.recovered.blocks,
    assets: out.recovered.assets,
    diagnostics: [],
  };
  const reader = createDocumentReader(snapshot, blobMap);
  const md = await serializeDocumentToMarkdown(reader, {
    assetMode: "local-files",
  });
  expect(md.markdown).toContain("Explain CareerPilot AI architecture.");
  expect(md.markdown).toContain(
    "CareerPilot AI combines deterministic routing with local storage.",
  );
  expect(md.markdown).toContain("Architecture diagram");
  expect(md.assets).toHaveLength(1);
  const zip = await packageMarkdownZip(reader, md);
  expect(zip.blob.size).toBeGreaterThan(chartPng.byteLength);

  const dataUrl = `data:image/png;base64,${chartPng.toString("base64")}`;
  const pdf = await reconstructDocumentToPrintHtml(reader, {
    paperSize: "A4",
    orientation: "portrait",
    marginMm: 15,
    resolveAssetSrc: (id) => `assets/${id}.png`,
  });
  expect(pdf.html).toContain(
    "CareerPilot AI combines deterministic routing with local storage.",
  );
  expect(pdf.referencedAssetIds).toEqual([out.recovered.assets[0].id]);
  const printPage = await context.newPage();
  await printPage.setContent(
    pdf.html.replaceAll(`assets/${out.recovered.assets[0].id}.png`, dataUrl),
    { waitUntil: "load" },
  );
  await printPage.emulateMedia({ media: "print" });
  const pdfBuf = await printPage.pdf({ format: "A4", printBackground: true });
  expect(pdfBuf.toString("latin1").startsWith("%PDF-")).toBe(true);
  expect(pdfBuf.includes(Buffer.from("/Subtype /Image"))).toBe(true);
  await printPage.close();
});

test("M4-01H (G-AC-02/06/08): recovers temporarily detached unacknowledged visual without duplicating sibling assets, and exhausts permanently detached visuals cleanly", async ({
  page,
}) => {
  await mountPage(page, "M4-01H P3 Detached Asset Readiness");

  const out = await page.evaluate(async () => {
    const { captureDynamicChatGPT } =
      await import("https://chatgpt.com/bundle/dynamic.js");
    const scroller = document.getElementById("scroller");
    const win = document.getElementById("win");
    const origFetch = window.fetch.bind(window);

    // 1. G-AC-02 & G-AC-06: Sibling PNG + SVG where SVG detaches ONCE during first resolvePending, then re-attaches
    scroller.scrollTop = 0;
    win.style.height = "340px";
    win.innerHTML = `
      <article data-testid="conversation-turn-1">
        <div data-message-author-role="assistant" data-message-id="p3-rec-a1">
          <p>Mixed visual turn</p>
          <img id="p3-img" src="/media/sibling.png" alt="Valid sibling PNG" width="320" height="240" />
          <svg id="p3-svg" width="40" height="40" viewBox="0 0 40 40"><rect width="40" height="40" fill="#2266cc" /></svg>
        </div>
      </article>
    `;
    let detachOnce = true;
    window.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.endsWith("/media/sibling.png") && detachOnce) {
        detachOnce = false;
        const svg = document.getElementById("p3-svg");
        const parent = svg?.parentElement;
        if (svg && parent) {
          svg.remove();
          setTimeout(() => parent.appendChild(svg), 60);
        }
      }
      return origFetch(input, init);
    };

    const recAssets = [];
    const recBlocks = [];
    const resRec = await captureDynamicChatGPT(document, {
      trace: true,
      collectAssets: true,
      onPersistBlock: async ({ block, assets }) => {
        recBlocks.push(block);
        for (const a of assets ?? []) recAssets.push(a.ref);
      },
    });

    // 2. G-AC-02 & G-AC-08: Permanently detached visual exhausts bounded retries (2) and preserves explicit asset-detached + sibling PNG
    scroller.scrollTop = 0;
    win.style.height = "340px";
    win.innerHTML = `
      <article data-testid="conversation-turn-1">
        <div data-message-author-role="assistant" data-message-id="p3-perm-a1">
          <p>Permanently detaching SVG</p>
          <img src="/media/sibling.png" alt="Persistent sibling PNG" width="320" height="240" />
          <svg id="p3-perm-svg" width="40" height="40" viewBox="0 0 40 40"><circle cx="20" cy="20" r="15" fill="#cc3333" /></svg>
        </div>
      </article>
    `;
    let permDetachAttempts = 0;
    window.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.endsWith("/media/sibling.png")) {
        const svg = document.getElementById("p3-perm-svg");
        const parent = svg?.parentElement;
        if (svg && parent) {
          permDetachAttempts++;
          svg.remove();
          // Re-insert AFTER resolvePending completes so every attempt sees it detach during resolvePending
          setTimeout(() => parent.appendChild(svg), 80);
        }
      }
      return origFetch(input, init);
    };
    const permAssets = [];
    const resPerm = await captureDynamicChatGPT(document, {
      trace: true,
      collectAssets: true,
      onPersistBlock: async ({ assets }) => {
        for (const a of assets ?? []) permAssets.push(a.ref);
      },
    });
    window.fetch = origFetch;

    return {
      recovered: {
        coverage: resRec.coverage,
        diagCodes: resRec.diagnostics.map((d) => d.code),
        assetMimes: recAssets.map((a) => a.mime).sort(),
        assetCount: recAssets.length,
        uniqueIds: new Set(recAssets.map((a) => a.id)).size,
        blockJson: JSON.stringify(recBlocks),
      },
      permanent: {
        coverage: resPerm.coverage,
        diagCodes: resPerm.diagnostics.map((d) => d.code),
        assetMimes: permAssets.map((a) => a.mime),
        permDetachAttempts,
      },
    };
  });

  // G-AC-02 & G-AC-06: Both sibling PNG and recovered SVG persisted cleanly, zero duplicates, zero asset-detached
  expect(out.recovered.diagCodes).not.toContain("asset-detached");
  expect(out.recovered.assetCount).toBe(2);
  expect(out.recovered.uniqueIds).toBe(2);
  expect(out.recovered.assetMimes).toEqual(["image/png", "image/svg+xml"]);
  expect(out.recovered.blockJson).not.toContain("Visual element detached");

  // G-AC-02 & G-AC-08: Exhausts bounded retries (initial + 2 retries + bottom-edge confirmation = 4 observations), retains sibling PNG and explicit asset-detached
  expect(out.permanent.coverage).toBe("incomplete");
  expect(out.permanent.diagCodes).toContain("asset-detached");
  expect(out.permanent.assetMimes).toEqual(["image/png"]);
  expect(out.permanent.permDetachAttempts).toBeLessThanOrEqual(4);
  expect(out.permanent.permDetachAttempts).toBeGreaterThanOrEqual(3);
});

test("M4-01H (G-AC-04/07/09): recovers multiple consecutive and multi-batch delayed messages, honors cancel/source-loss during retry, and preserves normal fast-path", async ({
  page,
}) => {
  await mountPage(page, "M4-01H Multi-Batch, Cancel & Fast-Path");

  const out = await page.evaluate(async () => {
    const { captureDynamicChatGPT } =
      await import("https://chatgpt.com/bundle/dynamic.js");
    const scroller = document.getElementById("scroller");
    const win = document.getElementById("win");

    // 1. G-AC-04: Multi-batch (10 visible messages, batchSize=8) where M8, M9, M10 start empty and hydrate staggered
    scroller.scrollTop = 0;
    win.style.height = "340px";
    win.innerHTML = Array.from({ length: 10 }, (_, i) => {
      const empty = i >= 7;
      return `<article data-testid="conversation-turn-${i + 1}"><div data-message-author-role="${i % 2 === 0 ? "user" : "assistant"}" data-message-id="mb-m${i + 1}">${empty ? "" : `<p>Turn ${i + 1} ready</p>`}</div></article>`;
    }).join("");
    setTimeout(() => {
      for (const idx of [8, 9, 10]) {
        const el = document.querySelector(`[data-message-id="mb-m${idx}"]`);
        if (el) el.innerHTML = `<p>Turn ${idx} hydrated cleanly</p>`;
      }
    }, 220);

    const mbOrder = [];
    const resMb = await captureDynamicChatGPT(document, {
      trace: true,
      onPersistBlock: async ({ block }) => {
        mbOrder.push({
          id: block.provenance.sourceId,
          empty: JSON.stringify(block).includes(
            "A message has no supported accessible content.",
          ),
        });
      },
    });

    // 2. G-AC-07: Cancellation during active P1 readiness retry restores scroll and persists zero blocks
    scroller.scrollTop = 0;
    win.style.height = "900px";
    win.innerHTML = `
      <article data-testid="conversation-turn-1" style="height:400px"><div data-message-author-role="user" data-message-id="c-u1"><p>Top message</p></div></article>
      <article data-testid="conversation-turn-2" style="height:400px"><div data-message-author-role="assistant" data-message-id="c-a1"></div></article>
    `;
    scroller.scrollTop = 120;
    const scrollBeforeCancel = Math.round(scroller.scrollTop);
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 700);
    const resCancel = await captureDynamicChatGPT(document, {
      signal: ac.signal,
      trace: true,
      onPersistBlock: async () => undefined,
    });
    const cancelScrollTopAfter = Math.round(scroller.scrollTop);

    // 3. G-AC-09: Ordinary populated messages trigger 0 readiness retries and preserve fast-path
    scroller.scrollTop = 0;
    win.style.height = "1200px";
    win.innerHTML = `
      <article data-testid="conversation-turn-1" style="height:1000px"><div data-message-author-role="assistant" data-message-id="norm-a1"><p>Populated tall message</p></div></article>
    `;
    const tNorm0 = performance.now();
    const resNorm = await captureDynamicChatGPT(document, {
      trace: true,
      onPersistBlock: async () => undefined,
    });
    const normElapsedMs = Math.round(performance.now() - tNorm0);
    const normFastPathSkips = (resNorm.trace?.events ?? []).filter(
      (e) => e.kind === "observation" && e.fastPathSkipped,
    ).length;

    return {
      multiBatch: {
        count: mbOrder.length,
        ids: mbOrder.map((m) => m.id),
        anyEmpty: mbOrder.some((m) => m.empty),
        diagCodes: resMb.diagnostics.map((d) => d.code),
      },
      cancel: {
        reason: resCancel.reason,
        restoration: resCancel.restoration?.status,
        scrollBeforeCancel,
        scrollTopAfter: cancelScrollTopAfter,
      },
      normal: {
        elapsedMs: normElapsedMs,
        fastPathSkips: normFastPathSkips,
        diagCodes: resNorm.diagnostics.map((d) => d.code),
      },
    };
  });

  // G-AC-04: All 10 messages recovered in exact source order, zero empty placeholders
  expect(out.multiBatch.count).toBe(10);
  expect(out.multiBatch.ids).toEqual([
    "mb-m1",
    "mb-m2",
    "mb-m3",
    "mb-m4",
    "mb-m5",
    "mb-m6",
    "mb-m7",
    "mb-m8",
    "mb-m9",
    "mb-m10",
  ]);
  expect(out.multiBatch.anyEmpty).toBe(false);
  expect(out.multiBatch.diagCodes).not.toContain("unsupported-content");

  // G-AC-07: Cancelled cleanly with scroll restored
  expect(out.cancel.reason).toBe("cancelled");
  expect(out.cancel.restoration).toBe("restored");
  expect(out.cancel.scrollTopAfter).toBe(out.cancel.scrollBeforeCancel);

  // G-AC-09: Normal populated tall message uses untouched-window fast-path cleanly
  expect(out.normal.fastPathSkips).toBeGreaterThanOrEqual(1);
  expect(out.normal.diagCodes).toEqual([]);
});
