import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { createDocumentReader } from "../../src/document";
import { reconstructDocumentToPrintHtml } from "../../src/exporters/pdf";

test.use({ launchOptions: { chromiumSandbox: true } });
const origin = "https://chatgpt.com";
const moduleUrl = origin + "/dynamic.js";
let bundle;

test.beforeAll(async () => {
  const require = createRequire(import.meta.resolve("wxt"));
  const { build } = await import(pathToFileURL(require.resolve("vite")).href);
  const built = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      target: "chrome130",
      lib: {
        entry: resolve(
          process.env.M4_RECOVERY_SOURCE ?? ".",
          "src/adapters/chatgpt/dynamic.ts",
        ),
        formats: ["es"],
      },
    },
  });
  bundle = (Array.isArray(built) ? built[0] : built).output[0].code;
});

async function mount(page, inner) {
  await page.route(moduleUrl, (route) =>
    route.fulfill({ contentType: "text/javascript", body: bundle }),
  );
  await page.route(origin + "/c/recovery", (route) =>
    route.fulfill({
      contentType: "text/html",
      body:
        "<!doctype html><title>Recovery fixture</title><main>" +
        inner +
        "</main>",
    }),
  );
  await page.goto(origin + "/c/recovery");
}

test("revisits the interval between the last valid window and the hole to recover the tail", async ({
  page,
}) => {
  await mount(
    page,
    '<div id="host" style="height:200px;overflow:auto;overflow-anchor:none"><div style="height:1000px"><div id="window"></div></div></div>',
  );
  const result = await page.evaluate(async (url) => {
    const host = document.getElementById("host");
    const win = document.getElementById("window");
    let bridged = false;
    let visited = [];
    const render = () => {
      const top = host.scrollTop;
      visited.push(top);
      if (top > 0 && top <= 20) bridged = true;
      const ids = bridged
        ? [0, 1, 2, 3, 4, 5, 6, 7, 8]
        : top === 0
          ? [0, 1, 2, 3]
          : [0, 2, 3, 4];
      win.innerHTML = ids
        .map(
          (index) =>
            `<article data-testid="conversation-turn-${index}"><div data-message-author-role="${index % 2 ? "user" : "assistant"}" data-message-id="turn-${index}"><p>Fixture message ${index}</p></div></article>`,
        )
        .join("");
    };
    render();
    host.addEventListener("scroll", render);
    const { captureDynamicChatGPT } = await import(url);
    const acknowledged = [];
    const capture = await captureDynamicChatGPT(document, {
      limits: { sampleMs: 30, waitMs: 800, timeMs: 9000, steps: 80 },
      async onPersistBlock({ block }) {
        acknowledged.push([
          block.provenance.sourceId,
          block.children[0].children[0].value,
        ]);
      },
    });
    return {
      reason: capture.reason,
      coverage: capture.coverage,
      acknowledged,
      visited,
    };
  }, moduleUrl);
  console.log("M4 recovery traversal", JSON.stringify(result));
  expect(result.reason).toBe("unproven-edge");
  expect(result.acknowledged).toEqual(
    Array.from({ length: 9 }, (_, index) => [
      "turn-" + index,
      "Fixture message " + index,
    ]),
  );
});

test("prints dark diagram labels and a styled SVG bar chart at source display size", async ({
  page,
}, info) => {
  await mount(
    page,
    `<article data-testid="conversation-turn-1"><div data-message-author-role="assistant" data-message-id="chart">
    <div style="background:#182333"><svg aria-label="Architecture" width="20" height="10" style="width:560px;height:280px" viewBox="0 0 560 280">
      <defs><marker id="end" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0 0L6 3L0 6Z" fill="#5eead4"/></marker></defs>
      <rect x="40" y="40" width="110" height="60" fill="#375060"/>
      <rect x="410" y="40" width="110" height="60" fill="#375060"/>
      <line x1="150" y1="70" x2="402" y2="70" stroke="#5eead4" marker-end="url(#end)"/>
      <text x="40" y="155" fill="#ededed" font-size="24">Capture to PDF</text>
    </svg></div>
    <svg aria-label="Feature usage" width="540" height="210" viewBox="0 0 540 210">
      <style>.usage-bar { fill: #0369a1; } .usage-label { fill: #102030; font-size: 20px; }</style>
      <path d="M40 30V170H500" stroke="#102030" fill="none"/>
      <rect class="usage-bar" x="90" y="70" width="75" height="100"/>
      <rect class="usage-bar" x="260" y="110" width="75" height="60"/>
      <text class="usage-label" x="94" y="194">Search 50</text>
      <text class="usage-label" x="262" y="194">Export 30</text>
    </svg>
  </div></article>`,
  );
  const result = await page.evaluate(async (url) => {
    const { captureDynamicChatGPT } = await import(url);
    const blocks = [];
    const assets = [];
    const xml = [];
    const capture = await captureDynamicChatGPT(document, {
      collectAssets: true,
      async onPersistBlock(entry) {
        blocks.push(entry.block);
        for (const { ref, blob } of entry.assets) {
          assets.push(ref);
          xml.push(await blob.text());
        }
      },
    });
    return {
      header: capture.header,
      blocks,
      assets,
      xml,
      diagnostics: capture.diagnostics,
    };
  }, moduleUrl);
  expect(result.assets.map(({ width, height }) => [width, height])).toEqual([
    [560, 280],
    [540, 210],
  ]);
  expect(result.xml[0]).toContain('fill="rgb(24, 35, 51)"');
  expect(result.xml[1]).toContain('fill="rgb(3, 105, 161)"');
  expect(result.xml[1]).not.toContain("<style");
  const urls = new Map(
    result.assets.map(({ id }, i) => [id, "assets/" + i + ".svg"]),
  );
  const reader = createDocumentReader({
    header: result.header,
    blocks: result.blocks,
    assets: result.assets,
    diagnostics: result.diagnostics,
  });
  const html = await reconstructDocumentToPrintHtml(reader, {
    resolveAssetSrc: (id) => urls.get(id),
  });
  for (const [i, xml] of result.xml.entries()) {
    await page.route(origin + "/assets/" + i + ".svg", (route) =>
      route.fulfill({ contentType: "image/svg+xml", body: xml }),
    );
  }
  await page.route(origin + "/print", (route) =>
    route.fulfill({ contentType: "text/html", body: html.html }),
  );
  await page.goto(origin + "/print");
  const images = page.locator("img.pdf-image");
  await expect(images).toHaveCount(2);
  await images.evaluateAll((items) =>
    Promise.all(items.map((item) => item.decode())),
  );
  expect(
    await images.first().evaluate((item) => item.getBoundingClientRect().width),
  ).toBeGreaterThanOrEqual(540);
  const pdf = await page.pdf({
    path: info.outputPath("recovery.pdf"),
    preferCSSPageSize: true,
    printBackground: true,
  });
  expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
});
