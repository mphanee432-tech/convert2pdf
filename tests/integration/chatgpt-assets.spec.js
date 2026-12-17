import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { createDocumentReader } from "../../src/document";
import { serializeDocumentToMarkdown } from "../../src/exporters/markdown";
import { reconstructDocumentToPrintHtml } from "../../src/exporters/pdf";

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
          assets: fileURLToPath(
            new URL("../../src/adapters/chatgpt/assets.ts", import.meta.url),
          ),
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

test("M4-01C (C04/C05 & Same-Snapshot): resolves SVG inheritance/viewBox/dark-bg safely and verifies same-snapshot Markdown + PDF export", async ({
  page,
  context,
}) => {
  const expectedPython = [
    "class Agent:",
    "    def run(self):",
    "\treturn 'ok'",
  ].join("\n");

  const bodyHtml = `
    <style>
      :root { --diag-fg: rgb(17, 24, 39); }
      .dark-panel { background-color: rgb(30, 41, 59); color: rgb(229, 231, 235); }
      .light-panel { background-color: rgb(255, 255, 255); color: rgb(15, 23, 42); }
    </style>
    <article data-testid="conversation-turn-1">
      <div data-message-author-role="user" data-message-id="m4c-u1">
        <p>Same-snapshot fidelity check [CHK-M4C-1]</p>
      </div>
    </article>
    <article data-testid="conversation-turn-2">
      <div data-message-author-role="assistant" data-message-id="m4c-a1">
        <pre><div class="code-card"><div class="code-header"><span>python</span><button type="button" aria-label="Copy code">Copy code</button></div><div><code class="language-python">${expectedPython}</code></div></div></pre>
        <p>Inline <code>x = 1</code> and math <span class="katex"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mrow><mfrac><mi>a</mi><mi>b</mi></mfrac></mrow><annotation encoding="application/x-tex">\\frac{a}{b}</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">a/b</span></span>.</p>
        <p><label><input type="checkbox" checked /> Verified</label> <input type="password" value="TOP_SECRET_42" /></p>
        <img src="/same-origin-chart.png" alt="Same-origin chart" />
        <img src="https://cdn.other.example/blocked.png" alt="Blocked cross-origin" />
        <div class="dark-panel">
          <svg id="svg-dark" width="360" height="100" viewBox="0 0 360 100" aria-label="Dark diagram" xmlns="http://www.w3.org/2000/svg">
            <rect x="8" y="8" width="344" height="84" fill="none" stroke="currentColor" stroke-width="2" />
            <text x="180" y="55" text-anchor="middle" fill="#e5e7eb" font-size="14">Dark theme label</text>
          </svg>
        </div>
        <div class="light-panel">
          <svg id="svg-var-vb" viewBox="0 0 800 200" aria-label="ViewBox and CSS var diagram" xmlns="http://www.w3.org/2000/svg">
            <rect x="10" y="10" width="200" height="80" fill="#dc2626" />
            <rect x="240" y="10" width="200" height="80" fill="#16a34a" />
            <text x="400" y="140" text-anchor="middle" fill="var(--diag-fg)" font-size="16">Resolved var label</text>
          </svg>
        </div>
        <svg id="svg-bad" width="80" height="40" aria-label="Bad style SVG" xmlns="http://www.w3.org/2000/svg"><style>.x{fill:red}</style><rect width="10" height="10" /></svg>
        <table>
          <thead><tr><th>Metric</th><th>Value</th></tr></thead>
          <tbody>
            <tr><td>Script</td><td><span lang="te">తెలుగు</span> / <span lang="ar" dir="rtl">مرحبا</span> / e\u0301 / 👨‍👩‍👧‍👦</td></tr>
            <tr><td>Link</td><td><a href="https://example.org/spec">Spec</a> [CHK-M4C-2]</td></tr>
          </tbody>
        </table>
      </div>
    </article>
  `;

  await page.route("https://chatgpt.com/same-origin-chart.png", (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: chartPng }),
  );
  await mountFixture(page, bodyHtml);

  const captured = await page.evaluate(async () => {
    const mod = await import("https://chatgpt.com/bundle/semantic.js");
    const out = await mod.captureChatGPTDocumentWithAssets(document);
    const blobs = {};
    for (const [id, blob] of out.blobs.entries()) {
      const buf = new Uint8Array(await blob.arrayBuffer());
      let bin = "";
      for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
      blobs[id] = {
        mime: blob.type,
        b64: btoa(bin),
        text: blob.type === "image/svg+xml" ? await blob.text() : null,
      };
    }
    return { snapshot: out.snapshot, blobs };
  });

  expect(captured.snapshot).not.toBeNull();
  const blobMap = new Map(
    Object.entries(captured.blobs).map(([id, info]) => [
      id,
      new Blob([Buffer.from(info.b64, "base64")], { type: info.mime }),
    ]),
  );

  // Verify C04 SVG serialization: dark background preserved without recoloring semantic fills, var() resolved, viewBox dims derived
  const svgAssets = captured.snapshot.assets.filter(
    (a) => a.mime === "image/svg+xml",
  );
  expect(svgAssets).toHaveLength(2);
  const darkSvgText = captured.blobs[svgAssets[0].id].text;
  const varVbSvgText = captured.blobs[svgAssets[1].id].text;
  expect(darkSvgText).toContain("rgb(30, 41, 59)");
  expect(darkSvgText).toContain("#e5e7eb");
  expect(darkSvgText).not.toContain("currentColor");
  expect(varVbSvgText).toContain('width="800"');
  expect(varVbSvgText).toContain('height="200"');
  expect(varVbSvgText).not.toContain("var(");
  expect(varVbSvgText).toContain("rgb(17, 24, 39)");
  expect(varVbSvgText).toContain("#dc2626");
  expect(varVbSvgText).toContain("#16a34a");
  expect(svgAssets[1].width).toBe(800);
  expect(svgAssets[1].height).toBe(200);

  // Same immutable DocumentReader feeds BOTH Markdown and PDF
  const reader = createDocumentReader(captured.snapshot, blobMap);
  const md = await serializeDocumentToMarkdown(reader, {
    assetMode: "local-files",
  });
  const pdf = await reconstructDocumentToPrintHtml(reader, {
    paperSize: "A4",
    orientation: "portrait",
    marginMm: 15,
    resolveAssetSrc: (id) => `assets/${id}`,
  });

  expect(md.markdown).toContain(expectedPython);
  expect(md.markdown).toContain("\\[x\\]");
  expect(md.markdown).toContain("తెలుగు");
  expect(md.markdown).toContain("مرحبا");
  expect(md.markdown).toContain("CHK-M4C-1");
  expect(md.markdown).toContain("CHK-M4C-2");
  expect(md.markdown).not.toContain("TOP_SECRET_42");

  expect(pdf.html).toContain(expectedPython.replaceAll("'", "&#39;"));
  expect(pdf.html).toContain('data-math-kind="latex-mathml"');
  expect(pdf.html).not.toContain("<annotation");
  expect(pdf.html).toContain("<thead>");
  expect(pdf.html).toContain("<tbody>");
  expect(pdf.html).toContain("[x]");
  expect(pdf.html).not.toContain("TOP_SECRET_42");

  // Render in Chromium print media and generate actual PDF
  const printPage = await context.newPage();
  await printPage.setContent(pdf.html, { waitUntil: "load" });
  await printPage.emulateMedia({ media: "print" });
  const overflowPx = await printPage.evaluate(() =>
    Math.max(
      0,
      document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  );
  expect(overflowPx).toBe(0);
  const pdfBuf = await printPage.pdf({ format: "A4", printBackground: true });
  expect(pdfBuf.toString("latin1").startsWith("%PDF-")).toBe(true);
  await printPage.close();
});

test("M4-01D (D-R01–D-R12/D-R17/D-R18): captures button/role-button/picture/srcset/blob/data/image-only rasters, excludes decorative icon buttons, diagnoses 401/cross-origin, and embeds rasters in same-snapshot MD+PDF", async ({
  page,
  context,
}) => {
  const crossOriginRequests = [];
  const bodyHtml = `
    <article data-testid="conversation-turn-1">
      <div data-message-author-role="user" data-message-id="m4d-u1">
        <p>Show workspace images [CHK-M4D-1]</p>
      </div>
    </article>
    <article data-testid="conversation-turn-2">
      <div data-message-author-role="assistant" data-message-id="m4d-img-only-btn">
        <button type="button" aria-label="Enlarge generated image">
          <img src="/media/same-origin.png" alt="Generated workspace" />
        </button>
      </div>
    </article>
    <article data-testid="conversation-turn-3">
      <div data-message-author-role="assistant" data-message-id="m4d-wrappers">
        <div role="button" tabindex="0">
          <picture>
            <source srcset="/media/same-origin.png 1x" />
            <img alt="Responsive srcset only" />
          </picture>
        </div>
        <p>Linked: <a href="https://example.org/view"><img src="${chartDataUrl}" alt="Data URL linked" /></a></p>
        <img id="m4d-blob-img" alt="Local blob raster" />
        <button type="button" aria-label="Tiny icon action"><img src="/media/same-origin.png" alt="" width="16" height="16" /></button>
        <img src="/d-auth-401.png" alt="Protected same-origin" />
        <img src="https://cdn.blocked.example/remote.png" alt="Cross-origin chart" />
        <p>End marker [CHK-M4D-2]</p>
      </div>
    </article>
  `;

  await mountFixture(page, bodyHtml);
  await page.route("https://chatgpt.com/d-auth-401.png", (route) =>
    route.fulfill({ status: 401, body: "Unauthorized" }),
  );
  await context.route("https://cdn.blocked.example/**", (route) => {
    crossOriginRequests.push(route.request().url());
    return route.abort();
  });
  await page.evaluate(async (b64) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blobUrl = URL.createObjectURL(
      new Blob([bytes], { type: "image/png" }),
    );
    const img = document.getElementById("m4d-blob-img");
    await new Promise((resolve) => {
      img.onload = resolve;
      img.onerror = resolve;
      img.src = blobUrl;
    });
  }, chartPng.toString("base64"));

  const captured = await page.evaluate(async () => {
    const mod = await import("https://chatgpt.com/bundle/semantic.js");
    const out = await mod.captureChatGPTDocumentWithAssets(document);
    const blobs = {};
    for (const [id, blob] of out.blobs.entries()) {
      const buf = new Uint8Array(await blob.arrayBuffer());
      let bin = "";
      for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
      blobs[id] = { mime: blob.type, b64: btoa(bin), bytes: blob.size };
    }
    return { snapshot: out.snapshot, blobs };
  });

  expect(captured.snapshot).not.toBeNull();
  // Zero unauthorized cross-origin requests
  expect(crossOriginRequests).toEqual([]);
  // All 4 identical raster occurrences deduplicate to 1 stored PNG asset
  expect(captured.snapshot.assets).toHaveLength(1);
  expect(captured.snapshot.assets[0].mime).toBe("image/png");
  expect(captured.snapshot.assets[0].bytes).toBe(chartPng.byteLength);

  // Image-only assistant message wrapped in <button> is preserved as an image block (not empty unsupported)
  const imgOnlyMsg = captured.snapshot.blocks[1];
  expect(imgOnlyMsg.children).toHaveLength(1);
  expect(imgOnlyMsg.children[0].type).toBe("image");
  expect(imgOnlyMsg.children[0].alt).toBe("Generated workspace");

  // Diagnostics distinguish 401 auth-unavailable, cross-origin-inaccessible, and excluded tiny decorative icon button
  const diagCodes = captured.snapshot.diagnostics.map((d) => d.code);
  expect(diagCodes).toContain("asset-auth-unavailable");
  expect(diagCodes).toContain("asset-cross-origin-inaccessible");
  expect(diagCodes).toContain("unsupported-content");

  // Same immutable snapshot feeds Markdown and PDF
  const blobMap = new Map(
    Object.entries(captured.blobs).map(([id, info]) => [
      id,
      new Blob([Buffer.from(info.b64, "base64")], { type: info.mime }),
    ]),
  );
  const reader = createDocumentReader(captured.snapshot, blobMap);
  const md = await serializeDocumentToMarkdown(reader, {
    assetMode: "local-files",
  });
  expect(md.assets).toHaveLength(1);
  expect(md.markdown).toContain("Generated workspace");
  expect(md.markdown).toContain("Responsive srcset only");
  expect(md.markdown).toContain("Local blob raster");
  expect(md.markdown).toContain("Cross-origin chart");
  expect(md.markdown).toContain("Protected same-origin");

  const dataUrlMap = new Map(
    Object.entries(captured.blobs).map(([id, info]) => [
      id,
      `data:${info.mime};base64,${info.b64}`,
    ]),
  );
  const pdf = await reconstructDocumentToPrintHtml(reader, {
    paperSize: "A4",
    orientation: "portrait",
    marginMm: 15,
    resolveAssetSrc: (id) => `assets/${id}.png`,
  });
  expect(pdf.referencedAssetIds).toEqual(["asset-1"]);

  // Render in Chromium print media with valid local blob URLs and verify actual embedded PDF /Subtype /Image
  const printPage = await context.newPage();
  const renderedHtml = pdf.html.replaceAll(
    'src="assets/asset-1.png"',
    `src="${dataUrlMap.get("asset-1")}"`,
  );
  await printPage.setContent(renderedHtml, { waitUntil: "load" });
  await printPage.emulateMedia({ media: "print" });
  const loadedImgs = await printPage.evaluate(() =>
    [...document.querySelectorAll("img")].map((img) => ({
      alt: img.alt,
      complete: img.complete,
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
    })),
  );
  expect(loadedImgs).toHaveLength(4);
  for (const img of loadedImgs) {
    expect(img.complete).toBe(true);
    expect(img.naturalWidth).toBe(320);
    expect(img.naturalHeight).toBe(240);
  }
  const pdfBuf = await printPage.pdf({ format: "A4", printBackground: true });
  const pdfLatin1 = pdfBuf.toString("latin1");
  expect(pdfLatin1.startsWith("%PDF-")).toBe(true);
  const pdfImageCount = (pdfLatin1.match(/\/Subtype\s*\/Image\b/gu) ?? [])
    .length;
  expect(pdfImageCount).toBeGreaterThanOrEqual(1);
  await printPage.close();
});

test("IMG-12B (B-R04/B-R05/B-R06/B-R11/B-R12/B-R16): cancels stalled image body reads promptly, rejects partial/truncated streams, and recovers on fresh capture", async ({
  page,
  context,
}) => {
  const validPng = chartPng;
  const bodyHtml = `
    <article data-testid="conversation-turn-1">
      <div data-message-author-role="assistant" data-message-id="b-m1">
        <p><img id="img-stalled" src="/img-stalled.png" alt="Stalled body image" width="2" height="2" /></p>
        <p><img id="img-error" src="/img-error.png" alt="Errored partial image" width="2" height="2" /></p>
        <p><img id="img-good" src="/media/same-origin.png" alt="Healthy same-origin image" width="2" height="2" /></p>
        <p><img id="img-xorigin" src="https://cdn.example.invalid/ext.png" alt="Cross-origin image" width="2" height="2" /></p>
      </div>
    </article>
  `;

  const crossOriginHits = [];
  await context.route("https://cdn.example.invalid/**", (route) => {
    crossOriginHits.push(route.request().url());
    return route.abort();
  });
  await mountFixture(page, bodyHtml);

  const result = await page.evaluate(async (pngB64) => {
    const pngBytes = Uint8Array.from(atob(pngB64), (c) => c.charCodeAt(0));
    const pngHeader = pngBytes.slice(0, 8);
    const origFetch = window.fetch.bind(window);
    let streamCancelledCount = 0;

    window.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.endsWith("/img-stalled.png")) {
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(pngHeader);
          },
          cancel() {
            streamCancelledCount++;
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { "Content-Type": "image/png" },
        });
      }
      if (url.endsWith("/img-error.png")) {
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(pngHeader);
            setTimeout(
              () => controller.error(new TypeError("network-cut")),
              20,
            );
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { "Content-Type": "image/png" },
        });
      }
      return origFetch(input, init);
    };

    const mod = await import("https://chatgpt.com/bundle/semantic.js");

    // Scenario A: B-R04 & B-R05 cancel mid-stream during pending reader.read() on stalled image
    const ac = new AbortController();
    setTimeout(
      () => ac.abort(new DOMException("User cancelled", "AbortError")),
      120,
    );
    const t0 = performance.now();
    const cancelOutcome = await Promise.race([
      mod
        .captureChatGPTDocumentWithAssets(document, { signal: ac.signal })
        .then((out) => ({
          settled: "resolved",
          assets: out.snapshot?.assets.length ?? -1,
        }))
        .catch((err) => ({ settled: "rejected", name: err?.name ?? "Error" })),
      new Promise((res) =>
        setTimeout(() => res({ settled: "hung-past-1200ms" }), 1200),
      ),
    ]);
    const cancelElapsedMs = Math.round(performance.now() - t0);

    // Scenario B: B-R06 partial valid PNG header then stream error + B-R12 cross-origin + B-R16 fresh capture
    document.getElementById("img-stalled")?.remove();
    const freshOut = await mod.captureChatGPTDocumentWithAssets(document);

    window.fetch = origFetch;
    return {
      cancelOutcome,
      cancelElapsedMs,
      streamCancelledCount,
      freshAssetCount: freshOut.snapshot?.assets.length ?? 0,
      freshAssetBytes: freshOut.snapshot?.assets[0]?.bytes ?? 0,
      freshDiagCodes: (freshOut.snapshot?.diagnostics ?? []).map((d) => d.code),
      freshBlobCount: freshOut.blobs.size,
    };
  }, validPng.toString("base64"));

  expect(crossOriginHits).toEqual([]);
  expect(result.cancelOutcome.settled).toBe("rejected");
  expect(result.cancelElapsedMs).toBeLessThan(1000);
  expect(result.streamCancelledCount).toBeGreaterThanOrEqual(1);
  expect(result.freshAssetCount).toBe(1);
  expect(result.freshBlobCount).toBe(1);
  expect(result.freshAssetBytes).toBe(validPng.byteLength);
  expect(result.freshDiagCodes).toContain("asset-inaccessible");
  expect(result.freshDiagCodes).toContain("asset-cross-origin-inaccessible");
});

for (const code of [
  "capture-failed-ack-visual",
  "capture-failed-missing-asset-blob",
]) {
  test(`propagates ${code} from block asset validation to the trace`, async ({
    page,
  }) => {
    await mountFixture(
      page,
      `<article data-testid="conversation-turn-1">
        <div data-message-author-role="assistant" data-message-id="private-fixture-id">
          <p>Private fixture text.</p>
          <img src="/media/same-origin.png" alt="Example image">
        </div>
      </article>`,
    );
    const result = await page.evaluate(async (code) => {
      const { AssetCollector } =
        await import("https://chatgpt.com/bundle/assets.js");
      const { captureDynamicChatGPT } =
        await import("https://chatgpt.com/bundle/dynamic.js");
      if (code === "capture-failed-ack-visual") {
        const resolvePending = AssetCollector.prototype.resolvePending;
        AssetCollector.prototype.resolvePending = async function (options) {
          const resolved = await resolvePending.call(this, options);
          for (const id of resolved.idMap.keys()) {
            resolved.idMap.set(id, "ack-visual:private-fixture-marker");
          }
          return resolved;
        };
      } else {
        AssetCollector.prototype.getBlob = () => undefined;
      }
      let persistenceCalls = 0;
      const { reason, coverage, diagnostics, trace } =
        await captureDynamicChatGPT(document, {
          trace: true,
          collectAssets: true,
          limits: { sampleMs: 30, timeMs: 5_000 },
          async onPersistBlock() {
            persistenceCalls++;
          },
        });
      return { reason, coverage, diagnostics, trace, persistenceCalls };
    }, code);

    const stage = "validate-block-assets";
    expect(result).toMatchObject({
      reason: "capture-failed",
      coverage: "incomplete",
      persistenceCalls: 0,
      diagnostics: expect.arrayContaining([
        expect.objectContaining({
          code,
          message: expect.stringContaining(stage),
        }),
      ]),
      trace: {
        summary: {
          stopReason: "capture-failed",
          failure: { code, stage },
          diagnosticCodeCounts: { [code]: 1 },
          cleanupCompleted: true,
        },
      },
    });
    expect(JSON.stringify(result)).not.toMatch(
      /private-fixture|Private fixture text|same-origin\.png|https:\/\//u,
    );
  });
}

test("labels a rejected persistence operation without inspecting the thrown value", async ({
  page,
}) => {
  await mountFixture(
    page,
    `<article data-testid="conversation-turn-1">
      <div data-message-author-role="user" data-message-id="private-fixture-id">
        <p>Private fixture text.</p>
      </div>
    </article>`,
  );
  const result = await page.evaluate(async () => {
    const { captureDynamicChatGPT } =
      await import("https://chatgpt.com/bundle/dynamic.js");
    const { diagnostics, trace } = await captureDynamicChatGPT(document, {
      trace: { maxHeadEvents: 0, maxTailEvents: 0 },
      limits: { sampleMs: 30, timeMs: 5_000 },
      async onPersistBlock() {
        throw { name: "TypeError", message: "private-fixture-message" };
      },
    });
    return { diagnostics, trace };
  });

  expect(result.trace.summary).toMatchObject({
    failure: {
      code: "capture-failed-unexpected-exception",
      stage: "persist-block",
      exceptionType: "unknown",
    },
    stopReason: "capture-failed",
    cleanupCompleted: true,
  });
  expect(JSON.stringify(result)).not.toContain("private-fixture-message");
});
