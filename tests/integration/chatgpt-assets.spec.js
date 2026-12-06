import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { createDocumentReader } from "../../src/document";
import { serializeDocumentToMarkdown } from "../../src/exporters/markdown";

test.use({ launchOptions: { chromiumSandbox: true } });

const origin = "https://chatgpt.com";
const conversation = origin + "/c/assets-fixture";
const entryUrl = origin + "/fixture-assets.js";
const chartPng = readFileSync(
  new URL("../../experiments/poc-05/synthetic-chart.png", import.meta.url),
);
const chartDataUrl = `data:image/png;base64,${chartPng.toString("base64")}`;

let bundle;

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
        fileName: () => "assets-bundle.js",
      },
      rollupOptions: {
        input: {
          semantic: fileURLToPath(
            new URL("../../src/adapters/chatgpt/semantic.ts", import.meta.url),
          ),
          dynamic: fileURLToPath(
            new URL("../../src/adapters/chatgpt/dynamic.ts", import.meta.url),
          ),
        },
        output: {
          entryFileNames: "[name].js",
        },
      },
    },
  });
  const outputs = Array.isArray(built) ? built : [built];
  bundle = new Map();
  for (const out of outputs) {
    for (const chunk of out.output) {
      if (chunk.type === "chunk") bundle.set(chunk.fileName, chunk.code);
    }
  }
});

async function mountFixture(page, bodyHtml) {
  const requests = [];
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    requests.push(url);
    if (url === conversation) {
      return route.fulfill({
        status: 200,
        headers: {
          "content-security-policy":
            "default-src 'none'; script-src https://chatgpt.com; img-src https://chatgpt.com data: blob:; connect-src https://chatgpt.com blob:; style-src 'unsafe-inline'",
        },
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="en" dir="ltr"><head><title>Assets Fixture</title></head><body><main>${bodyHtml}</main></body></html>`,
      });
    }
    if (url === origin + "/media/same-origin.png") {
      return route.fulfill({
        status: 200,
        contentType: "image/png",
        body: chartPng,
      });
    }
    if (url === origin + "/media/bad-mime.txt") {
      return route.fulfill({
        status: 200,
        contentType: "text/plain",
        body: "not an image",
      });
    }
    if (url.startsWith(origin + "/bundle/")) {
      const name = url.slice((origin + "/bundle/").length);
      const code = bundle.get(name);
      if (code) {
        return route.fulfill({
          status: 200,
          contentType: "text/javascript; charset=utf-8",
          body: code,
        });
      }
    }
    return route.abort();
  });

  await page.goto(conversation, { waitUntil: "domcontentloaded" });
  return requests;
}

test("M2-06: captures responsive/data/blob/SVG/canvas visuals, citations, deduplicates binaries, and rejects unsafe sources", async ({
  page,
}) => {
  const bodyHtml = `
    <article data-testid="conversation-turn-1">
      <div data-message-author-role="assistant" data-message-id="m-vis-1">
        <p>See ref <a data-testid="citation-1" href="https://example.org/paper">[1]</a> and bad <a data-citation href="javascript:alert(1)">[2]</a>.</p>
        <figure>
          <picture>
            <source srcset="${origin}/media/same-origin.png 1x" type="image/png" />
            <img src="${origin}/media/same-origin.png" alt="Responsive chart" />
          </picture>
          <figcaption>Figure 1 caption</figcaption>
        </figure>
        <img src="${chartDataUrl}" alt="Repeated identical PNG" />
        <img id="blob-img" alt="Blob PNG" />
        <svg aria-label="Safe vector" width="24" height="24" xmlns="http://www.w3.org/2000/svg"><circle cx="12" cy="12" r="10" /></svg>
        <canvas id="chart-canvas" aria-label="Canvas plot" width="20" height="20"></canvas>
        <svg aria-label="Unsafe vector" xmlns="http://www.w3.org/2000/svg"><script>globalThis.svgXss = true;</script><rect width="10" height="10" /></svg>
        <img src="https://evil.example/tracker.png" alt="Cross origin" />
        <img src="${origin}/media/bad-mime.txt" alt="Wrong MIME" />
        <img src="javascript:alert(1)" alt="Unsafe scheme" />
      </div>
    </article>
  `;
  const requests = await mountFixture(page, bodyHtml);

  const result = await page.evaluate(async (pngArray) => {
    // Draw on canvas and attach a local blob: URL image.
    const canvas = document.getElementById("chart-canvas");
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#123456";
    ctx.fillRect(0, 0, 20, 20);

    const blobUrl = URL.createObjectURL(
      new Blob([new Uint8Array(pngArray)], { type: "image/png" }),
    );
    const blobImg = document.getElementById("blob-img");
    blobImg.src = blobUrl;

    const mod = await import("https://chatgpt.com/bundle/semantic.js");
    const out = await mod.captureChatGPTDocumentWithAssets(document);
    const blobEntries = [];
    for (const [id, b] of out.blobs.entries()) {
      blobEntries.push([
        id,
        b.type,
        Array.from(new Uint8Array(await b.arrayBuffer())),
      ]);
    }
    URL.revokeObjectURL(blobUrl);
    return {
      snapshot: out.snapshot,
      blobEntries,
      svgXss: globalThis.svgXss ?? false,
    };
  }, Array.from(chartPng));

  expect(result.svgXss).toBe(false);
  expect(result.snapshot).not.toBeNull();
  expect(result.snapshot.header.coverage).toBe("incomplete");

  // Responsive PNG + data URL PNG + blob PNG share identical bytes -> deduplicated to 1 PNG asset!
  // Plus 1 safe SVG + 1 canvas PNG = 3 unique binary assets total.
  const pngAssets = result.snapshot.assets.filter(
    (a) => a.mime === "image/png" && a.kind === "raster",
  );
  const svgAssets = result.snapshot.assets.filter((a) => a.kind === "svg");
  const canvasAssets = result.snapshot.assets.filter(
    (a) => a.kind === "canvas-snapshot",
  );
  expect(pngAssets).toHaveLength(1);
  expect(svgAssets).toHaveLength(1);
  expect(canvasAssets).toHaveLength(1);

  // Citations preserved without fetching https://example.org/paper; unsafe citation omitted href.
  const firstPara = result.snapshot.blocks[0].children[0];
  expect(firstPara.children.filter((c) => c.type === "citation")).toEqual([
    { type: "citation", label: "[1]", href: "https://example.org/paper" },
    { type: "citation", label: "[2]" },
  ]);
  expect(requests.some((u) => u.includes("example.org"))).toBe(false);
  // Unsafe/cross-origin/wrong-MIME diagnostics emitted explicitly.
  const diagCodes = result.snapshot.diagnostics.map((d) => d.code);
  expect(diagCodes).toContain("asset-svg-active-or-external");
  expect(diagCodes).toContain("asset-cross-origin-inaccessible");
  expect(diagCodes).toContain("asset-unsupported-mime");
  expect(diagCodes).toContain("asset-unsafe-source");

  // Reconstruct DocumentReader and verify portable local-files Markdown export.
  const blobMap = new Map(
    result.blobEntries.map(([id, type, bytes]) => [
      id,
      new Blob([new Uint8Array(bytes)], { type }),
    ]),
  );
  const reader = createDocumentReader(result.snapshot, blobMap);
  const exported = await serializeDocumentToMarkdown(reader, {
    assetMode: "local-files",
  });
  expect(exported.assets).toHaveLength(3);
  expect(exported.markdown).toContain(
    "![Responsive chart](<assets/asset-1.png>)",
  );
  expect(exported.markdown).toContain(
    "![Repeated identical PNG](<assets/asset-1.png>)",
  );
  expect(exported.markdown).toContain("![Blob PNG](<assets/asset-1.png>)");
  expect(exported.markdown).toContain("![Safe vector](<assets/asset-2.svg>)");
  expect(exported.markdown).toContain("![Canvas plot](<assets/asset-3.png>)");
  expect(exported.markdown).toContain("*Figure 1 caption*");
  expect(exported.markdown).toContain("[\\[1\\]](<https://example.org/paper>)");
});

test("M2-06: retains binary assets during dynamic virtualized capture and respects cancellation", async ({
  page,
}) => {
  const bodyHtml = `
    <div id="scroller" style="height:220px;overflow-y:auto">
      <div id="spacer" style="height:900px;position:relative">
        <div id="window"></div>
      </div>
    </div>
  `;
  await mountFixture(page, bodyHtml);

  const outcome = await page.evaluate(async (dataUrl) => {
    const scroller = document.getElementById("scroller");
    const win = document.getElementById("window");

    function renderWindow() {
      const top = scroller.scrollTop;
      const start = top < 200 ? 0 : 1;
      const items = [
        {
          id: "dyn-1",
          html: `<p>Turn 1</p><img src="${dataUrl}" alt="Virtualized PNG" />`,
        },
        {
          id: "dyn-2",
          html: `<p>Turn 2</p>`,
        },
        {
          id: "dyn-3",
          html: `<p>Turn 3</p><img src="${dataUrl}" alt="Repeated Virtualized PNG" />`,
        },
      ].slice(start, start + 2);
      win.innerHTML = items
        .map(
          (item, i) =>
            `<article data-testid="conversation-turn-${start + i + 1}"><div data-message-author-role="assistant" data-message-id="${item.id}">${item.html}</div></article>`,
        )
        .join("");
    }
    renderWindow();
    scroller.addEventListener("scroll", renderWindow);

    const mod = await import("https://chatgpt.com/bundle/dynamic.js");
    // 1. Pre-aborted signal cancels immediately.
    const ac = new AbortController();
    ac.abort();
    const cancelled = await mod.captureDynamicChatGPT(document, {
      signal: ac.signal,
      collectAssets: true,
    });

    // 2. Full dynamic capture retains assets before virtualized turn 1 disappears.
    const captured = await mod.captureDynamicChatGPT(document, {
      collectAssets: true,
      limits: { sampleMs: 40, waitMs: 1000, timeMs: 5000, steps: 20 },
    });
    return {
      cancelledReason: cancelled.reason,
      messageCount: captured.snapshot?.blocks.length ?? 0,
      assetCount: captured.snapshot?.assets.length ?? 0,
      blobCount: captured.blobs.size,
      assetIds: captured.snapshot?.assets.map((a) => a.id) ?? [],
    };
  }, chartDataUrl);

  expect(outcome.cancelledReason).toBe("cancelled");
  expect(outcome.messageCount).toBe(3);
  expect(outcome.assetCount).toBe(1); // Deduplicated across Turn 1 and Turn 3!
  expect(outcome.blobCount).toBe(1);
});

test("M2-07 hardening: rejects SVG <style>/relative refs, spoofed PNG magic bytes, oversized canvas, and verifies exported SVG safety outside CSP", async ({
  page,
  context,
}) => {
  const spoofedPng = `data:image/png;base64,${Buffer.from("<html>not-a-png</html>").toString("base64")}`;
  const bodyHtml = `
    <article data-testid="conversation-turn-1">
      <div data-message-author-role="assistant" data-message-id="m-hard-1">
        <svg aria-label="Style SVG" xmlns="http://www.w3.org/2000/svg"><style>@import url(evil.css);</style><rect width="10" height="10" /></svg>
        <svg aria-label="Relative Ref SVG" xmlns="http://www.w3.org/2000/svg"><use href="relative-sprite.svg#icon" /></svg>
        <svg aria-label="Safe Exported SVG" width="16" height="16" xmlns="http://www.w3.org/2000/svg"><circle cx="8" cy="8" r="6" /></svg>
        <img src="${spoofedPng}" alt="Spoofed PNG" />
        <canvas id="huge-canvas" aria-label="Huge canvas" width="5000" height="5000"></canvas>
      </div>
    </article>
  `;
  await mountFixture(page, bodyHtml);

  const result = await page.evaluate(async () => {
    const mod = await import("https://chatgpt.com/bundle/semantic.js");
    const out = await mod.captureChatGPTDocumentWithAssets(document);
    const svgBlob = [...out.blobs.values()].find(
      (b) => b.type === "image/svg+xml",
    );
    return {
      codes: out.snapshot?.diagnostics.map((d) => d.code) ?? [],
      assetCount: out.snapshot?.assets.length ?? 0,
      exportedSvgText: svgBlob ? await svgBlob.text() : null,
    };
  });

  expect(result.assetCount).toBe(1); // Only the safe SVG survived!
  expect(result.codes).toContain("asset-svg-unsupported-feature");
  expect(result.codes).toContain("asset-svg-active-or-external");
  expect(result.codes).toContain("asset-invalid-binary");
  expect(result.codes).toContain("asset-size-limit");
  expect(result.exportedSvgText).toContain("<circle");

  // Render the exported SVG in a separate CSP-free blank page to verify zero script execution or external requests.
  const cleanPage = await context.newPage();
  const outbound = [];
  cleanPage.on("request", (req) => outbound.push(req.url()));
  await cleanPage.setContent(result.exportedSvgText);
  expect(outbound).toEqual([]);
  await cleanPage.close();
});
