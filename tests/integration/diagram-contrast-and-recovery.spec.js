import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { createDocumentReader } from "../../src/document";
import { serializeDocumentToMarkdown } from "../../src/exporters/markdown";
import { reconstructDocumentToPrintHtml } from "../../src/exporters/pdf";

test.use({ launchOptions: { chromiumSandbox: true } });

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

test("VISUAL-01–06 & SAFETY-01: fixes dark-mode #EDEDED contrast, light-bg neutral contrast, block SVG sizing, and <style> bar charts while blocking unsafe SVGs", async ({
  page,
  context,
}, info) => {
  const html = `<!doctype html>
  <html lang="en"><head><meta charset="utf-8"><title>Diagram Visual Recovery</title></head>
  <body style="margin:0;background:#ffffff;color:#0f172a">
    <main>
      <div id="scroller" style="height:800px;overflow-y:auto">
        <article data-testid="conversation-turn-1">
          <div data-message-author-role="assistant" data-message-id="vis-dark-flow" style="background:oklch(0.22 0.01 260);padding:16px">
            <p style="color:#ededed">Agentic AI Flowchart (Dark Theme)</p>
            <svg id="svg-dark-flow" viewBox="0 0 240 120" style="width:640px;height:320px;display:block">
              <rect x="10" y="35" width="70" height="40" rx="6" fill="#2563eb" />
              <text x="45" y="60" fill="#EDEDED" font-size="11" text-anchor="middle">Plan</text>
              <line x1="80" y1="55" x2="150" y2="55" stroke="#EDEDED" stroke-width="2" />
              <rect x="150" y="35" width="80" height="40" rx="6" fill="#059669" />
              <text x="190" y="60" fill="#EDEDED" font-size="11" text-anchor="middle">Execute</text>
            </svg>
          </div>
        </article>
        <article data-testid="conversation-turn-2">
          <div data-message-author-role="assistant" data-message-id="vis-light-neutral" style="background:#ffffff;padding:16px">
            <p>Architecture Diagram (Light BG with #EDEDED labels)</p>
            <svg id="svg-light-neutral" viewBox="0 0 400 140" width="400" height="140">
              <rect x="20" y="30" width="120" height="50" fill="#2563eb" />
              <text x="80" y="105" fill="#EDEDED" font-size="14" text-anchor="middle">Gateway Label</text>
              <line x1="140" y1="55" x2="240" y2="55" stroke="#EDEDED" stroke-width="2" />
              <rect x="240" y="30" width="120" height="50" fill="#10b981" />
              <text x="300" y="105" fill="#EDEDED" font-size="14" text-anchor="middle">Worker Label</text>
            </svg>
          </div>
        </article>
        <article data-testid="conversation-turn-3">
          <div data-message-author-role="assistant" data-message-id="vis-bar-chart" style="background:#ffffff;padding:16px">
            <p>Feature Usage Bar Chart</p>
            <svg id="svg-bar-chart" viewBox="0 0 420 180" width="420" height="180">
              <style type="text/css">
                .bar-primary { fill: #2563eb; }
                .bar-secondary { fill: #10b981; }
                .unused-tooltip { opacity: 0.9; }
                text { fill: #1e293b; font-size: 12px; font-family: Arial, sans-serif; }
              </style>
              <rect class="bar-primary" x="40" y="40" width="60" height="100" />
              <text x="70" y="160" text-anchor="middle">Search</text>
              <rect class="bar-secondary" x="140" y="70" width="60" height="70" />
              <text x="170" y="160" text-anchor="middle">Export</text>
            </svg>
            <svg id="svg-unsafe-import" viewBox="0 0 100 50" width="100" height="50">
              <style>@import url("https://evil.example/a.css");</style>
              <rect width="100" height="50" fill="#ef4444" />
            </svg>
          </div>
        </article>
      </div>
    </main>
  </body></html>`;

  await page.route("https://chatgpt.com/**", (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/c/diagram-recovery") {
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
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.goto("https://chatgpt.com/c/diagram-recovery");

  const captured = await page.evaluate(async () => {
    const { captureDynamicChatGPT } =
      await import("https://chatgpt.com/bundle/dynamic.js");
    const blocks = [];
    const assets = [];
    const svgTexts = {};
    const res = await captureDynamicChatGPT(document, {
      trace: true,
      collectAssets: true,
      onPersistBlock: async ({ block, assets: blkAssets }) => {
        blocks.push(block);
        for (const item of blkAssets ?? []) {
          assets.push(item.ref);
          svgTexts[item.ref.id] = await item.blob.text();
        }
      },
    });
    return {
      reason: res.reason,
      coverage: res.coverage,
      header: res.header,
      diagnostics: res.diagnostics,
      blocks,
      assets,
      svgTexts,
    };
  });

  // 3 valid SVGs captured (dark flowchart, light-bg neutral diagram, styled bar chart); unsafe @import SVG rejected
  expect(captured.assets).toHaveLength(3);
  const diagCodes = captured.diagnostics.map((d) => d.code);
  expect(diagCodes).toContain("asset-svg-unsupported-feature");

  // B1: Dark flowchart preserved dark ancestor background rect (oklch resolved to rgb) and kept #EDEDED labels
  const darkFlowAsset = captured.assets[0];
  const darkFlowSvg = captured.svgTexts[darkFlowAsset.id];
  expect(darkFlowSvg).toMatch(
    /<rect[^>]+x="0"[^>]+width="240"[^>]+height="120"[^>]+fill="rgb\(/u,
  );
  expect(darkFlowSvg).toContain("Plan");
  expect(darkFlowSvg).toContain("Execute");
  // B2: Scaled to rendered display size (>= 600px wide, not tiny 240px)
  expect(darkFlowAsset.width).toBeGreaterThanOrEqual(600);

  // B1: Light-bg neutral #EDEDED labels darkened to rgb(30, 41, 59) while preserving chromatic fills
  const lightNeutralAsset = captured.assets[1];
  const lightNeutralSvg = captured.svgTexts[lightNeutralAsset.id];
  expect(lightNeutralSvg).toContain('fill="rgb(30, 41, 59)"');
  expect(lightNeutralSvg).toContain('fill="#2563eb"');
  expect(lightNeutralSvg).toContain('fill="#10b981"');

  // B3: Styled bar chart preserved with <style> stripped and computed fills/text inlined
  const barChartAsset = captured.assets[2];
  const barChartSvg = captured.svgTexts[barChartAsset.id];
  expect(barChartSvg).not.toContain("<style");
  expect(barChartSvg).toContain("rgb(37, 99, 235)");
  expect(barChartSvg).toContain("rgb(16, 185, 129)");
  expect(barChartSvg).toContain("Search");
  expect(barChartSvg).toContain("Export");

  // Reconstruct PDF HTML and verify .pdf-svg-diagram class + real Chromium PDF rendering (VISUAL-06)
  const blobMap = new Map(
    captured.assets.map((ref) => [
      ref.id,
      new Blob([captured.svgTexts[ref.id]], { type: "image/svg+xml" }),
    ]),
  );
  const snapshot = {
    header: {
      ...captured.header,
      coverage: captured.coverage,
      stopReason: captured.reason,
    },
    blocks: captured.blocks,
    assets: captured.assets,
    diagnostics: captured.diagnostics,
  };
  const reader = createDocumentReader(snapshot, blobMap);
  const md = await serializeDocumentToMarkdown(reader, {
    assetMode: "local-files",
  });
  expect(md.assets).toHaveLength(3);

  const pdf = await reconstructDocumentToPrintHtml(reader, {
    paperSize: "A4",
    orientation: "portrait",
    marginMm: 15,
    resolveAssetSrc: (id) => `assets/${id}.svg`,
  });
  expect(pdf.html).toContain('class="pdf-image pdf-svg-diagram"');

  let renderedHtml = pdf.html;
  for (const ref of captured.assets) {
    const b64 = Buffer.from(captured.svgTexts[ref.id], "utf8").toString(
      "base64",
    );
    renderedHtml = renderedHtml.replaceAll(
      `assets/${ref.id}.svg`,
      `data:image/svg+xml;base64,${b64}`,
    );
  }
  const printPage = await context.newPage();
  await printPage.setContent(renderedHtml, { waitUntil: "load" });
  await printPage.emulateMedia({ media: "print" });
  const imgMetrics = await printPage.evaluate(() =>
    [...document.querySelectorAll("img.pdf-svg-diagram")].map((img) => ({
      complete: img.complete,
      width: Math.round(img.getBoundingClientRect().width),
      height: Math.round(img.getBoundingClientRect().height),
    })),
  );
  expect(imgMetrics).toHaveLength(3);
  for (const m of imgMetrics) {
    expect(m.complete).toBe(true);
    expect(m.width).toBeGreaterThanOrEqual(500);
    expect(m.height).toBeGreaterThanOrEqual(150);
  }
  const pdfBuf = await printPage.pdf({ format: "A4", printBackground: true });
  expect(pdfBuf.toString("latin1").startsWith("%PDF-")).toBe(true);
  await printPage.screenshot({
    path: info.outputPath("visual-06-print.png"),
    fullPage: true,
  });
  await printPage.close();
});

test("CONTENT-01–03: recovers full 9-message conversation including tail under scrollHeight contraction, interior unmount, and composer UI churn", async ({
  page,
}) => {
  const html = `<!doctype html>
  <html lang="en"><head><meta charset="utf-8"><title>9-Message Gap & Height Contraction</title></head>
  <body style="margin:0">
    <main>
      <div id="scroller" style="height:360px;overflow-y:auto">
        <div id="win" style="height:2400px;position:relative"></div>
      </div>
      <form data-testid="composer-form"><textarea id="composer-input"></textarea></form>
    </main>
  </body></html>`;

  await page.route("https://chatgpt.com/**", (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/c/gap-contraction") {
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
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.goto("https://chatgpt.com/c/gap-contraction");

  const out = await page.evaluate(async () => {
    const { captureDynamicChatGPT } =
      await import("https://chatgpt.com/bundle/dynamic.js");
    const scroller = document.getElementById("scroller");
    const win = document.getElementById("win");
    const composer = document.getElementById("composer-input");

    // Simulate continuous non-conversation composer attribute churn every 40ms (AUD-02)
    let tick = 0;
    const churnTimer = setInterval(() => {
      composer.setAttribute("data-churn", String(++tick));
    }, 40);

    const total = 9;
    let contracted = false;
    let holeTriggered = false;
    let holeHealed = false;

    function renderWindow() {
      const h = contracted ? 1500 : 2400;
      win.style.height = `${h}px`;
      const rowH = Math.floor(h / total);
      const top = scroller.scrollTop;
      const start = Math.max(0, Math.floor(top / rowH) - 1);
      const end = Math.min(total - 1, Math.ceil((top + 360) / rowH) + 1);

      // Trigger one height contraction + interior hole when crossing middle of conversation
      if (!holeTriggered && start >= 3) {
        holeTriggered = true;
        contracted = true;
        setTimeout(() => {
          holeHealed = true;
          renderWindow();
        }, 250);
      }

      const pieces = [];
      for (let i = start; i <= end; i++) {
        // While hole is active, unmount interior turn 4 (0-indexed 3)
        if (holeTriggered && !holeHealed && i === 3) continue;
        const role = i % 2 === 0 ? "user" : "assistant";
        const body =
          i === 8
            ? "<p>CareerPilot AI final response recovered completely.</p>"
            : `<p>Message ${i + 1} content body.</p>`;
        pieces.push(
          `<article data-testid="conversation-turn-${i + 1}" style="position:absolute;top:${i * rowH}px;height:${rowH - 12}px;left:0;right:0"><div data-message-author-role="${role}" data-message-id="conv-m${i + 1}">${body}</div></article>`,
        );
      }
      win.innerHTML = pieces.join("");
    }

    scroller.addEventListener("scroll", renderWindow);
    renderWindow();

    const persisted = [];
    const res = await captureDynamicChatGPT(document, {
      trace: true,
      onPersistBlock: async ({ block }) => {
        persisted.push({
          id: block.provenance.sourceId,
          text: JSON.stringify(block),
        });
      },
    });
    clearInterval(churnTimer);
    scroller.removeEventListener("scroll", renderWindow);

    return {
      reason: res.reason,
      count: persisted.length,
      ids: persisted.map((p) => p.id),
      hasCareerPilot: persisted[8]?.text.includes(
        "CareerPilot AI final response recovered completely.",
      ),
      gapRecoveries: res.trace?.summary?.totalGapRecoveries ?? 0,
    };
  });

  expect(out.reason).not.toBe("loading-timeout");
  expect(out.reason).not.toBe("window-gap");
  expect(out.count).toBe(9);
  expect(out.ids).toEqual([
    "conv-m1",
    "conv-m2",
    "conv-m3",
    "conv-m4",
    "conv-m5",
    "conv-m6",
    "conv-m7",
    "conv-m8",
    "conv-m9",
  ]);
  expect(out.hasCareerPilot).toBe(true);
});
