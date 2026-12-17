import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { createDocumentReader } from "../../src/document";
import { serializeDocumentToMarkdown } from "../../src/exporters/markdown";

test.use({ launchOptions: { chromiumSandbox: true } });

const origin = "https://chatgpt.com";
const conversation = origin + "/c/m2-bug-001-virtualized";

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
      rollupOptions: {
        preserveEntrySignatures: "exports-only",
        input: {
          static: fileURLToPath(
            new URL("../../src/adapters/chatgpt/static.ts", import.meta.url),
          ),
          semantic: fileURLToPath(
            new URL("../../src/adapters/chatgpt/semantic.ts", import.meta.url),
          ),
          dynamic: fileURLToPath(
            new URL("../../src/adapters/chatgpt/dynamic.ts", import.meta.url),
          ),
        },
        output: {
          format: "es",
          entryFileNames: "[name].js",
          chunkFileNames: "chunk-[name].js",
        },
      },
    },
  });
  const outputs = Array.isArray(built) ? built : [built];
  bundle = new Map();
  for (const out of outputs) {
    for (const chunk of out.output) {
      if (chunk.type === "chunk") {
        bundle.set(`/bundle/${chunk.fileName}`, chunk.code);
      }
    }
  }
});

async function mountFixture(page, bodyHtml) {
  await page.route(`${origin}/**`, (route) => {
    const url = new URL(route.request().url());
    if (bundle.has(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: bundle.get(url.pathname),
      });
    }
    if (url.pathname === "/c/m2-bug-001-virtualized") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Observed Virtualized Chat</title></head><body><main>${bodyHtml}</main></body></html>`,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });
  await page.goto(conversation);
}

test("M2-BUG-001: detects observed virtualized turn hierarchy, preserves multi-message turns, repeated prompts, semantics, and excludes nested duplicates/UI", async ({
  page,
}) => {
  // Zero legacy article[data-testid^="conversation-turn-"], [data-message-author-role], or [data-message-id].
  const html = `
    <div data-virtualized-turn="" data-turn-key="tk-1" data-content-search-turn-key="cstk-1" data-talvt-turn-state="idle">
      <div data-accepted-prompt-id="prompt-1" data-chatgpt-search-message-ids="prompt-1">
        <div data-content-search-unit-key="unit-u1">
          <div data-user-message-bubble="" data-user-message-has-prompt="true">
            <div data-search-result-target="">
              <div data-thread-reading-passage="">
                <p>Repeat prompt text with Unicode తెలుగు e\u0301</p>
              </div>
            </div>
            <button data-testid="copy-turn-action-button" type="button">Copy</button>
          </div>
        </div>
      </div>
      <div data-final-response="" data-chatgpt-search-message-ids="resp-1">
        <div data-response-body="">
          <div data-chatgpt-selection-message-id="sel-1">
            <div data-dil-source-message-id="dil-src-1">
              <div data-dil-response="" data-dil-message-id="dil-1">
                <p>Assistant reply with <strong>bold</strong> and inline math <span class="katex"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><annotation encoding="application/x-tex">a^2 + b^2 = c^2</annotation></semantics></math></span></span>.</p>
                <pre><code class="language-js">  const keep = 1;\n</code></pre>
              </div>
            </div>
          </div>
        </div>
        <div role="toolbar"><button type="button">Share</button></div>
      </div>
    </div>
    <div data-virtualized-turn="" data-turn-key="tk-2" data-content-search-turn-key="cstk-2" data-talvt-turn-state="idle">
      <div data-accepted-prompt-id="prompt-2" data-chatgpt-search-message-ids="prompt-2">
        <div data-content-search-unit-key="unit-u2">
          <div data-user-message-bubble="" data-user-message-has-prompt="true">
            <div data-search-result-target="">
              <div data-thread-reading-passage="">
                <p>Repeat prompt text with Unicode తెలుగు e\u0301</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
  await mountFixture(page, html);

  const result = await page.evaluate(async () => {
    const stat = await import("https://chatgpt.com/bundle/static.js");
    const sem = await import("https://chatgpt.com/bundle/semantic.js");
    const obs = stat.observeChatGPT(document);
    const doc = sem.captureChatGPTDocument(document);
    return {
      detection: obs.detection,
      obsRoles: obs.messages.map((m) => m.role),
      obsIds: obs.messages.map((m) => m.sourceId),
      blockCount: doc.snapshot?.blocks.length ?? 0,
      roles: doc.snapshot?.blocks.map((b) =>
        b.type === "conversation-message" ? b.role : b.type,
      ),
      sourceIds: doc.snapshot?.blocks.map((b) => b.provenance.sourceId),
      snapshotJson: JSON.stringify(doc.snapshot),
      diagnostics: doc.diagnostics.map((d) => d.code),
    };
  });

  expect(result.detection).toBe("conversation");
  // Turn 1 yields 1 user + 1 assistant (no nested duplicate from final-response/response-body/dil-response);
  // Turn 2 yields genuine repeated user prompt with distinct ID.
  expect(result.obsRoles).toEqual(["user", "assistant", "user"]);
  expect(result.obsIds).toEqual(["prompt-1", "dil-1", "prompt-2"]);
  expect(result.blockCount).toBe(3);
  expect(result.roles).toEqual(["user", "assistant", "user"]);
  expect(result.sourceIds).toEqual(["prompt-1", "dil-1", "prompt-2"]);
  expect(result.snapshotJson).toContain("a^2 + b^2 = c^2");
  expect(result.snapshotJson).toContain("  const keep = 1;");
  expect(result.snapshotJson).toContain("తెలుగు e\u0301");
  expect(result.snapshotJson).not.toContain("Share");
  expect(result.snapshotJson).not.toContain("Copy");
});

test("M2-BUG-001: dynamic virtualized traversal merges new-layout turns and safely rejects ambiguous/duplicate markup", async ({
  page,
}) => {
  await mountFixture(
    page,
    `<div id="scroller" style="height: 180px; overflow-y: auto;"><div id="spacer" style="height: 700px;"><div id="win"></div></div></div>`,
  );

  const outcome = await page.evaluate(async () => {
    const scroller = document.getElementById("scroller");
    const win = document.getElementById("win");
    const allTurns = [
      {
        key: "v-1",
        uId: "u-1",
        uText: "First virtual prompt",
        aId: "a-1",
        aText: "First virtual reply",
      },
      {
        key: "v-2",
        uId: "u-2",
        uText: "Second virtual prompt",
        aId: "a-2",
        aText: "Second virtual reply",
      },
      {
        key: "v-3",
        uId: "u-3",
        uText: "Third virtual prompt",
        aId: "a-3",
        aText: "Third virtual reply",
      },
    ];
    function renderWindow() {
      const start = scroller.scrollTop > 120 ? 1 : 0;
      win.innerHTML = allTurns
        .slice(start, start + 2)
        .map(
          (t) => `
          <div data-virtualized-turn="" data-turn-key="${t.key}" data-talvt-turn-state="idle">
            <div data-accepted-prompt-id="${t.uId}">
              <div data-user-message-bubble="" data-user-message-has-prompt="true">
                <div data-thread-reading-passage=""><p>${t.uText}</p></div>
              </div>
            </div>
            <div data-final-response="">
              <div data-response-body="">
                <div data-dil-response="" data-dil-message-id="${t.aId}">
                  <p>${t.aText}</p>
                </div>
              </div>
            </div>
          </div>`,
        )
        .join("");
    }
    renderWindow();
    scroller.addEventListener("scroll", renderWindow);

    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");
    const captured = await dyn.captureDynamicChatGPT(document, {
      allowDetailsExpansion: false,
      limits: { sampleMs: 40, waitMs: 800, timeMs: 4000, steps: 15 },
    });

    // Now test ambiguous / duplicate identity rejection on static observer.
    const stat = await import("https://chatgpt.com/bundle/static.js");
    win.innerHTML = `
      <div data-virtualized-turn="" data-turn-key="dup-1">
        <div data-accepted-prompt-id="same-id"><div data-user-message-bubble=""><p>A</p></div></div>
      </div>
      <div data-virtualized-turn="" data-turn-key="dup-2">
        <div data-accepted-prompt-id="same-id"><div data-user-message-bubble=""><p>B</p></div></div>
      </div>
    `;
    const dupObs = stat.observeChatGPT(document);

    // Unscoped user bubble outside any turn container -> ambiguous-markup.
    win.innerHTML = `<div data-user-message-bubble=""><p>Unscoped</p></div>`;
    const unscopedObs = stat.observeChatGPT(document);

    return {
      capturedIds:
        captured.snapshot?.blocks.map((b) => b.provenance.sourceId) ?? [],
      capturedRoles:
        captured.snapshot?.blocks.map((b) =>
          b.type === "conversation-message" ? b.role : b.type,
        ) ?? [],
      dupCodes: dupObs.diagnostics.map((d) => d.code),
      dupMsgCount: dupObs.messages.length,
      unscopedDetection: unscopedObs.detection,
      unscopedCodes: unscopedObs.diagnostics.map((d) => d.code),
    };
  });

  expect(outcome.capturedIds).toEqual([
    "u-1",
    "a-1",
    "u-2",
    "a-2",
    "u-3",
    "a-3",
  ]);
  expect(outcome.capturedRoles).toEqual([
    "user",
    "assistant",
    "user",
    "assistant",
    "user",
    "assistant",
  ]);
  expect(outcome.dupCodes).toContain("duplicate-identity");
  expect(outcome.dupMsgCount).toBe(0);
  expect(outcome.unscopedDetection).toBe("ambiguous-markup");
  expect(outcome.unscopedCodes).toContain("conversation-turns");
});

test("M2-BUG-002: captures two-message greeting surrounded by >20k-node and >48-deep UI outside main, and reports specific metric/stage on genuine oversized main", async ({
  page,
}) => {
  await mountFixture(page, "");

  const outcome = await page.evaluate(async () => {
    const stat = await import("https://chatgpt.com/bundle/static.js");
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");

    // 1. Surround <main> with >21,000 sidebar nodes AND a 55-level deep non-main shell.
    const deepOpen = "<div>".repeat(55);
    const deepClose = "</div>".repeat(55);
    const heavySidebar = `<section id="sidebar">${"<span>item</span>".repeat(21_500)}${deepOpen}<span>Unrelated deep UI</span>${deepClose}</section>`;
    document.body.innerHTML = `
      ${heavySidebar}
      <main>
        <div data-virtualized-turn="" data-turn-key="g-1" data-talvt-turn-state="idle">
          <div data-accepted-prompt-id="greet-u1">
            <div data-user-message-bubble="" data-user-message-has-prompt="true">
              <div data-thread-reading-passage=""><p>Hello!</p></div>
            </div>
          </div>
          <div data-final-response="">
            <div data-response-body="">
              <div data-dil-response="" data-dil-message-id="greet-a1">
                <p>Hi there! How can I help you today?</p>
              </div>
            </div>
          </div>
        </div>
      </main>
    `;

    const obs = stat.observeChatGPT(document);
    const captured = await dyn.captureDynamicChatGPT(document, {
      allowDetailsExpansion: false,
      limits: { sampleMs: 30, waitMs: 500, timeMs: 3000, steps: 5 },
    });

    // 2. Genuine oversized conversation INSIDE <main> stops safely with specific metric + stage diagnostic.
    // Also exercise exact 199,999 / 200,000 / 200,001 character boundaries (accounting for document.title).
    const prevTitle = document.title;
    document.title = "";
    const renderSingleMessage = (charCount) => {
      document.body.innerHTML = `
      <main>
        <div data-virtualized-turn="" data-turn-key="big-1">
          <div data-accepted-prompt-id="big-u1">
            <div data-user-message-bubble=""><p>${"x".repeat(charCount)}</p></div>
          </div>
        </div>
      </main>
    `;
    };
    // Account for counted turn/message identity attributes ("big-1" + "big-u1" = 11 chars).
    const attrChars = "big-1".length + "big-u1".length;
    renderSingleMessage(199_999 - attrChars);
    const belowLimit = stat.observeChatGPT(document);
    renderSingleMessage(200_000 - attrChars);
    const atLimit = stat.observeChatGPT(document);
    renderSingleMessage(200_001 - attrChars);
    const overChars = stat.observeChatGPT(document);
    const overCharsDyn = await dyn.captureDynamicChatGPT(document, {
      allowDetailsExpansion: false,
      limits: { sampleMs: 30, waitMs: 500, timeMs: 3000, steps: 5 },
    });
    document.title = prevTitle;

    return {
      detection: obs.detection,
      ids: obs.messages.map((m) => m.sourceId),
      dynBlockCount: captured.snapshot?.blocks.length ?? 0,
      dynJson: JSON.stringify(captured.snapshot),
      belowLimitDetection: belowLimit.detection,
      belowLimitStaticLimit: belowLimit.diagnostics.some(
        (d) => d.code === "static-limit",
      ),
      atLimitDetection: atLimit.detection,
      atLimitStaticLimit: atLimit.diagnostics.some(
        (d) => d.code === "static-limit",
      ),
      overCharsCode: overChars.diagnostics.at(-1)?.code,
      overCharsMsg: overChars.diagnostics.at(-1)?.message,
      overCharsDynReason: overCharsDyn.reason,
      overCharsDynDiag: overCharsDyn.diagnostics.find(
        (d) => d.code === "static-limit",
      )?.message,
    };
  });

  expect(outcome.detection).toBe("conversation");
  expect(outcome.ids).toEqual(["greet-u1", "greet-a1"]);
  expect(outcome.dynBlockCount).toBe(2);
  expect(outcome.dynJson).toContain("Hello!");
  expect(outcome.dynJson).toContain("Hi there! How can I help you today?");
  expect(outcome.dynJson).not.toContain("Unrelated deep UI");
  expect(outcome.belowLimitDetection).toBe("conversation");
  expect(outcome.belowLimitStaticLimit).toBe(false);
  expect(outcome.atLimitDetection).toBe("conversation");
  expect(outcome.atLimitStaticLimit).toBe(false);
  expect(outcome.overCharsCode).toBe("static-limit");
  expect(outcome.overCharsMsg).toMatch(
    /characters limit \(\d+ > 200000\) during message-read/u,
  );
  expect(outcome.overCharsDynReason).toBe("data-limit");
  expect(outcome.overCharsDynDiag).toMatch(
    /characters limit \(\d+ > 200000\) during message-read/u,
  );
});

test("M2-08C baseline: measures progressively larger text and rich virtualized conversations against current limits", async ({
  page,
}) => {
  await mountFixture(page, "");

  const tiers = await page.evaluate(async () => {
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");
    const results = [];

    function buildTurnHtml(index, mode) {
      const prompt = `Prompt #${index}: summarize step ${index} cleanly.`;
      const reply =
        mode === "dense"
          ? `<h3>Section ${index}</h3><p>Detailed <strong>formatted</strong> answer for turn ${index} with <em>emphasis</em>, <code>inline_${index}</code>, and math <span class="katex"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><annotation encoding="application/x-tex">x_${index}^2 + y_${index}^2 = z_${index}^2</annotation></semantics></math></span></span>.</p><ul><li>First <strong>structured</strong> bullet point for turn ${index} with <code>code_a_${index}</code></li><li>Second <em>structured</em> bullet point for turn ${index} with <code>code_b_${index}</code></li><li>Third structured bullet point for turn ${index} with <code>code_c_${index}</code></li></ul><pre><code class="language-ts">export const turn${index} = { id: ${index}, ok: true };\n</code></pre>`
          : mode === "rich"
            ? `<h3>Section ${index}</h3><p>Detailed <strong>formatted</strong> answer for turn ${index} with <em>emphasis</em> and <code>inline_${index}</code> and math <span class="katex"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><annotation encoding="application/x-tex">x_${index}^2 + 1</annotation></semantics></math></span></span>.</p><ul><li>Bullet one for ${index}</li><li>Bullet two for ${index}</li></ul><pre><code class="language-ts">export const turn${index} = ${index};\n</code></pre>`
            : `<p>Plain reply #${index}: concise response text.</p>`;
      return `
        <div data-virtualized-turn="" data-turn-key="b-tk-${index}" data-talvt-turn-state="idle">
          <div data-accepted-prompt-id="b-u-${index}">
            <div data-user-message-bubble="" data-user-message-has-prompt="true">
              <div data-thread-reading-passage=""><p>${prompt}</p></div>
            </div>
          </div>
          <div data-final-response="">
            <div data-response-body="">
              <div data-dil-response="" data-dil-message-id="b-a-${index}">${reply}</div>
            </div>
          </div>
        </div>`;
    }

    const specs = [
      { name: "small-text-10msg", pairs: 5, mode: "plain" },
      { name: "medium-rich-20msg", pairs: 10, mode: "rich" },
      { name: "rich-scroll-limit-120msg", pairs: 60, mode: "rich" },
      { name: "dense-signature-limit-130msg", pairs: 65, mode: "dense" },
    ];

    for (const spec of specs) {
      const html = Array.from({ length: spec.pairs }, (_, i) =>
        buildTurnHtml(i + 1, spec.mode),
      ).join("");
      document.body.innerHTML = `<main>${html}</main>`;
      const sourceChars = (document.querySelector("main")?.textContent ?? "")
        .length;
      const t0 = performance.now();
      const captured = await dyn.captureDynamicChatGPT(document, {
        allowDetailsExpansion: false,
        limits: { sampleMs: 30, waitMs: 500, timeMs: 5000, steps: 20 },
      });
      const captureMs = Math.round(performance.now() - t0);
      const serializedUdmBytes = captured.snapshot
        ? JSON.stringify(captured.snapshot).length
        : 0;
      const limitDiag =
        captured.diagnostics.find(
          (d) => d.code === "dynamic-limit" || d.code === "static-limit",
        )?.message ?? null;
      const mem = /** @type {{ memory?: { usedJSHeapSize?: number } }} */ (
        performance
      ).memory?.usedJSHeapSize;
      results.push({
        name: spec.name,
        expectedMessages: spec.pairs * 2,
        sourceChars,
        capturedMessages: captured.snapshot?.blocks.length ?? 0,
        serializedUdmBytes,
        captureMs,
        coverage: captured.coverage,
        stopReason: captured.reason,
        limitDiag,
        duplicateObservations: captured.duplicateObservations,
        jsHeapUsedBytes: mem ?? null,
        snapshot: captured.snapshot,
      });
    }
    return results;
  });

  const summary = [];
  for (const tier of tiers) {
    let markdownBytes = 0;
    let exportMs = 0;
    if (tier.snapshot) {
      const t0 = performance.now();
      const md = await serializeDocumentToMarkdown(
        createDocumentReader(tier.snapshot),
      );
      exportMs = Math.round(performance.now() - t0);
      markdownBytes = Buffer.byteLength(md.markdown, "utf8");
    }
    summary.push({
      name: tier.name,
      expectedMessages: tier.expectedMessages,
      sourceChars: tier.sourceChars,
      capturedMessages: tier.capturedMessages,
      serializedUdmBytes: tier.serializedUdmBytes,
      markdownBytes,
      captureMs: tier.captureMs,
      exportMs,
      coverage: tier.coverage,
      stopReason: tier.stopReason,
      limitDiag: tier.limitDiag,
      duplicateObservations: tier.duplicateObservations,
      jsHeapUsedBytes: tier.jsHeapUsedBytes,
    });
  }
  console.log("M2-08C_BASELINE_METRICS " + JSON.stringify(summary));

  // Small text (10 msg) and medium rich (20 msg) succeed within existing bounds.
  expect(summary[0].capturedMessages).toBe(10);
  expect(summary[0].stopReason).toBe("unproven-edge");
  expect(summary[1].capturedMessages).toBe(20);
  expect(summary[1].stopReason).toBe("unproven-edge");
  // Tier 3 (120 rich messages, ~20 KB source text) hits scroll-steps limit (21 > 20).
  expect(summary[2].stopReason).toBe("step-limit");
  expect(summary[2].limitDiag).toMatch(
    /Dynamic capture exceeded scroll-steps limit \(21 > 20\) during scroll-traversal\./u,
  );
  // Tier 4 (140 rich messages, ~23.6 KB source text, <150 messages and <120,000 raw chars)
  // exhausts the 120,000-char JSON signature budget on window-merge with explicit diagnostics.
  expect(summary[3].sourceChars).toBeLessThan(120_000);
  expect(summary[3].stopReason).toBe("data-limit");
  expect(summary[3].limitDiag).toMatch(
    /Dynamic capture exceeded signature-characters limit \(\d+ > 120000\) during window-merge\./u,
  );
});

test("M2-08D incremental: captures 200 rich virtualized messages (>150 msgs & >120k JSON chars) incrementally with bounded memory and selected-message privacy", async ({
  page,
}) => {
  await mountFixture(
    page,
    `<div id="scroller" style="height: 400px; overflow-y: auto;"><div id="spacer" style="height: 10000px; position: relative;"><div id="win" style="position: sticky; top: 0;"></div></div></div>`,
  );

  const metrics = await page.evaluate(async () => {
    const scroller = document.getElementById("scroller");
    const win = document.getElementById("win");
    const totalPairs = 100; // 200 messages total (>150 legacy cap, >200k serialized bytes)
    const windowPairs = 16; // 32 messages per visible window (well within per-window static limits)

    function turnHtml(index) {
      return `
        <div data-virtualized-turn="" data-turn-key="inc-tk-${index}" data-talvt-turn-state="idle">
          <div data-accepted-prompt-id="inc-u-${index}">
            <div data-user-message-bubble="" data-user-message-has-prompt="true">
              <div data-thread-reading-passage=""><p>Repeated greeting prompt text</p></div>
            </div>
          </div>
          <div data-final-response="">
            <div data-response-body="">
              <div data-dil-response="" data-dil-message-id="inc-a-${index}">
                <h3>Turn ${index}</h3>
                <p>Detailed <strong>formatted</strong> reply #${index} with <code>fn_${index}()</code> and math <span class="katex"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><annotation encoding="application/x-tex">x_${index}^2 + 1</annotation></semantics></math></span></span>.</p>
                <ul><li>Point A for ${index}</li><li>Point B for ${index}</li></ul>
              </div>
            </div>
          </div>
        </div>`;
    }

    let lastStart = -1;
    function renderWindow() {
      const maxScroll = Math.max(
        1,
        scroller.scrollHeight - scroller.clientHeight,
      );
      const ratio = Math.min(1, Math.max(0, scroller.scrollTop / maxScroll));
      const start = Math.min(
        totalPairs - windowPairs,
        Math.floor(ratio * (totalPairs - windowPairs)),
      );
      if (start === lastStart) return;
      lastStart = start;
      win.innerHTML = Array.from({ length: windowPairs }, (_, i) =>
        turnHtml(start + i + 1),
      ).join("");
    }
    renderWindow();
    scroller.addEventListener("scroll", renderWindow);

    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");

    // 1. Full 200-message incremental capture.
    const persistedIds = [];
    const persistSteps = [];
    const t0 = performance.now();
    const full = await dyn.captureDynamicChatGPT(document, {
      allowDetailsExpansion: false,
      limits: { sampleMs: 20, waitMs: 600, timeMs: 30_000, steps: 120 },
      async onPersistBlock(entry) {
        persistedIds.push(entry.block.provenance.sourceId);
        persistSteps.push(entry.sequence);
      },
    });
    const fullMs = Math.round(performance.now() - t0);

    // 2. Selected-message privacy: only messages 1 and 200 are persisted.
    scroller.scrollTop = 0;
    lastStart = -1;
    renderWindow();
    const selectedIds = [];
    const filtered = await dyn.captureDynamicChatGPT(document, {
      allowDetailsExpansion: false,
      limits: { sampleMs: 20, waitMs: 600, timeMs: 30_000, steps: 120 },
      selectedMessageIndices: new Set([1, 200]),
      async onPersistBlock(entry) {
        selectedIds.push(entry.block.provenance.sourceId);
      },
    });

    return {
      fullReason: full.reason,
      fullCoverage: full.coverage,
      observedCount: full.observedCount,
      persistedCount: full.persistedCount,
      totalSerializedBytes: full.totalSerializedBytes,
      peakRetainedBlocks: full.peakRetainedBlocks,
      peakRetainedBlobs: full.peakRetainedBlobs,
      fullMs,
      firstId: persistedIds[0],
      lastId: persistedIds[persistedIds.length - 1],
      sequenceMonotonic: persistSteps.every((seq, idx) => seq === idx),
      selectedCount: filtered.persistedCount,
      selectedIds,
    };
  });

  console.log("M2-08D_INCREMENTAL_METRICS " + JSON.stringify(metrics));

  expect(metrics.fullReason).toBe("unproven-edge");
  expect(metrics.observedCount).toBe(200);
  expect(metrics.persistedCount).toBe(200);
  expect(metrics.totalSerializedBytes).toBeGreaterThan(120_000);
  expect(metrics.peakRetainedBlocks).toBeLessThanOrEqual(48);
  expect(metrics.firstId).toBe("inc-u-1");
  expect(metrics.lastId).toBe("inc-a-100");
  expect(metrics.sequenceMonotonic).toBe(true);
  // Selected-message privacy: unselected messages 2..199 never persisted!
  expect(metrics.selectedCount).toBe(2);
  expect(metrics.selectedIds).toEqual(["inc-u-1", "inc-a-100"]);
});

test("M2-08D3: supports ChatGPT Project conversation routes, rejects invalid/landing routes, and stops on Project-to-Project navigation", async ({
  page,
}) => {
  const projectConvHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Project Conversation</title></head><body><main>
    <div data-virtualized-turn="" data-turn-key="p-tk-1" data-talvt-turn-state="idle">
      <div data-accepted-prompt-id="p-u1"><div data-user-message-bubble=""><div data-thread-reading-passage=""><p>Project prompt</p></div></div></div>
      <div data-final-response=""><div data-response-body=""><div data-dil-response="" data-dil-message-id="p-a1"><p>Project reply</p></div></div></div>
    </div>
  </main></body></html>`;

  await page.route("https://**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin && bundle.has(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: bundle.get(url.pathname),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: projectConvHtml,
    });
  });

  // 1. Valid Project conversation route is recognized.
  await page.goto(
    `${origin}/g/g-p-67ab12cd-my_project/c/67f12345-abcd-4321-9876-abcdef123456`,
  );
  const validProject = await page.evaluate(async () => {
    const stat = await import("https://chatgpt.com/bundle/static.js");
    const obs = stat.observeChatGPT(document);
    return {
      detection: obs.detection,
      roles: obs.messages.map((m) => m.role),
      ids: obs.messages.map((m) => m.sourceId),
    };
  });
  expect(validProject).toEqual({
    detection: "conversation",
    roles: ["user", "assistant"],
    ids: ["p-u1", "p-a1"],
  });

  // 2. /uc/<id> and unfamiliar ChatGPT paths WITH valid conversation turns are accepted (ADR 079 Option B).
  for (const validPath of [
    "/uc/67f12345-abcd-4321-9876-abcdef123456",
    "/g/bad.slug/c/conv-1",
    "/workspace/thread-42",
  ]) {
    await page.goto(`${origin}${validPath}`);
    const detected = await page.evaluate(async () => {
      const stat = await import("https://chatgpt.com/bundle/static.js");
      const obs = stat.observeChatGPT(document);
      return {
        detection: obs.detection,
        roles: obs.messages.map((m) => m.role),
        ids: obs.messages.map((m) => m.sourceId),
      };
    });
    expect(detected).toEqual({
      detection: "conversation",
      roles: ["user", "assistant"],
      ids: ["p-u1", "p-a1"],
    });
  }

  // 2b. Project landing pages WITHOUT conversation turns are rejected as non-conversation.
  for (const landingPath of [
    "/g/g-p-67ab12cd-my_project",
    "/g/g-p-67ab12cd-my_project/project",
  ]) {
    await page.goto(`${origin}${landingPath}`);
    await page.evaluate(() => {
      const main = document.querySelector("main");
      if (main)
        main.innerHTML = "<h1>Project Overview</h1><p>No active chat.</p>";
    });
    const det = await page.evaluate(async () => {
      const stat = await import("https://chatgpt.com/bundle/static.js");
      return stat.observeChatGPT(document).detection;
    });
    expect(det).toBe("non-conversation");
  }

  // 3. Unauthorized origin with a Project-like path is rejected as unsupported-source.
  await page.goto("https://chatgpt.com.example.test/g/g-p-123/c/conv-1");
  const badOrigin = await page.evaluate(async () => {
    const stat = await import("https://chatgpt.com/bundle/static.js");
    return stat.observeChatGPT(document).detection;
  });
  expect(badOrigin).toBe("unsupported-source");

  // 4. SPA navigation between two Project conversations stops capture with source-lost (no mixed content).
  await page.goto(`${origin}/g/g-p-67ab12cd-my_project/c/conv-1`);
  const navResult = await page.evaluate(async () => {
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");
    const timer = setTimeout(() => {
      history.pushState(null, "", "/g/g-p-67ab12cd-my_project/c/conv-2");
    }, 25);
    try {
      const res = await dyn.captureDynamicChatGPT(document, {
        allowDetailsExpansion: false,
        limits: { sampleMs: 80, waitMs: 500, timeMs: 3000, steps: 10 },
      });
      return { reason: res.reason, snapshot: res.snapshot };
    } finally {
      clearTimeout(timer);
    }
  });
  expect(navResult.reason).toBe("source-lost");
  expect(navResult.snapshot).toBeNull();
});

test("M2-08D4: extracts large non-virtualized conversation (>120k chars) in bounded batches, rejects single oversized message, and stops on cancel/mutation between batches", async ({
  page,
}) => {
  await mountFixture(page, "");

  const metrics = await page.evaluate(async () => {
    const stat = await import("https://chatgpt.com/bundle/static.js");
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");

    // 1. Large non-virtualized conversation: 12 turns = 24 messages x ~8,750 chars (~210,000 chars total > 200,000).
    const filler = "Alpha beta gamma తెలుగు e\u0301 0123456789 ".repeat(230); // ~8,740 chars per message
    const largeHtml = Array.from(
      { length: 12 },
      (_, i) => `
      <div data-virtualized-turn="" data-turn-key="nv-tk-${i + 1}" data-talvt-turn-state="idle">
        <div data-accepted-prompt-id="nv-u-${i + 1}">
          <div data-user-message-bubble=""><div data-thread-reading-passage=""><p>Prompt ${i + 1}: ${filler}</p></div></div>
        </div>
        <div data-final-response="">
          <div data-response-body="">
            <div data-dil-response="" data-dil-message-id="nv-a-${i + 1}">
              <p>Reply ${i + 1}: ${filler}</p>
            </div>
          </div>
        </div>
      </div>`,
    ).join("");
    document.body.innerHTML = `<main>${largeHtml}</main>`;
    const totalChars = (document.querySelector("main")?.textContent ?? "")
      .length;

    // Unbatched static observation still enforces the 200,000-character safeguard.
    const unbatched = stat.observeChatGPT(document);

    // Incremental batched extraction succeeds cleanly within per-batch 200,000-char safeguards.
    const persistedIds = [];
    const sequences = [];
    const t0 = performance.now();
    const batched = await dyn.captureDynamicChatGPT(document, {
      allowDetailsExpansion: false,
      limits: { sampleMs: 20, waitMs: 500, timeMs: 15_000, steps: 150 },
      async onPersistBlock(entry) {
        persistedIds.push(entry.block.provenance.sourceId);
        sequences.push(entry.sequence);
      },
    });
    const captureMs = Math.round(performance.now() - t0);

    // 2. Cancellation between batches stops immediately before persisting all 24 messages.
    const ac = new AbortController();
    let cancelPersisted = 0;
    const cancelled = await dyn.captureDynamicChatGPT(document, {
      signal: ac.signal,
      allowDetailsExpansion: false,
      limits: { sampleMs: 20, waitMs: 500, timeMs: 15_000, steps: 40 },
      async onPersistBlock() {
        cancelPersisted++;
        if (cancelPersisted === 3) ac.abort();
      },
    });

    // 3. Mutation of an acknowledged message between batches fails with ordering-conflict.
    let mutated = false;
    const conflict = await dyn.captureDynamicChatGPT(document, {
      allowDetailsExpansion: false,
      limits: { sampleMs: 20, waitMs: 500, timeMs: 15_000, steps: 40 },
      async onPersistBlock(entry) {
        if (!mutated && entry.sequence === 7) {
          mutated = true;
          const p = document.querySelector('[data-dil-message-id="nv-a-4"] p');
          if (p) p.textContent = "Mutated after acknowledgment";
        }
      },
    });

    // 4. Single oversized message (>2,000,000 chars in one message) fails explicitly with static-limit.
    document.body.innerHTML = `<main>
      <div data-virtualized-turn="" data-turn-key="huge-1">
        <div data-accepted-prompt-id="huge-u1">
          <div data-user-message-bubble=""><p>${"z".repeat(2_000_001)}</p></div>
        </div>
      </div>
    </main>`;
    const oversized = await dyn.captureDynamicChatGPT(document, {
      allowDetailsExpansion: false,
      limits: { sampleMs: 20, waitMs: 500, timeMs: 5_000, steps: 10 },
      async onPersistBlock() {},
    });

    return {
      totalChars,
      unbatchedCode: unbatched.diagnostics.at(-1)?.code,
      batchedReason: batched.reason,
      persistedCount: batched.persistedCount,
      batchCount: batched.batchCount,
      peakRetainedBlocks: batched.peakRetainedBlocks,
      totalSerializedBytes: batched.totalSerializedBytes,
      captureMs,
      firstId: persistedIds[0],
      lastId: persistedIds[persistedIds.length - 1],
      sequenceMonotonic: sequences.every((s, idx) => s === idx),
      cancelledReason: cancelled.reason,
      cancelPersisted,
      conflictReason: conflict.reason,
      oversizedReason: oversized.reason,
      oversizedDiag: oversized.diagnostics.find(
        (d) => d.code === "static-limit",
      )?.message,
    };
  });

  console.log("M2-08D4_BATCHED_METRICS " + JSON.stringify(metrics));

  expect(metrics.totalChars).toBeGreaterThan(200_000);
  expect(metrics.unbatchedCode).toBe("static-limit");
  expect(metrics.batchedReason).toBe("unproven-edge");
  expect(metrics.persistedCount).toBe(24);
  expect(metrics.batchCount).toBeGreaterThan(1);
  expect(metrics.peakRetainedBlocks).toBeLessThanOrEqual(8);
  expect(metrics.firstId).toBe("nv-u-1");
  expect(metrics.lastId).toBe("nv-a-12");
  expect(metrics.sequenceMonotonic).toBe(true);
  expect(metrics.cancelledReason).toBe("cancelled");
  expect(metrics.cancelPersisted).toBe(3);
  expect(metrics.conflictReason).toBe("ordering-conflict");
  expect(metrics.oversizedReason).toBe("data-limit");
  expect(metrics.oversizedDiag).toMatch(
    /Static observation exceeded characters limit \(\d+ > 2000000\) during message-read\./u,
  );
});

test("M2-08D5: recovers from transient pre-persistence hydration and brief acknowledged flicker, while rejecting genuine mutations and persistent instability with content-free category diagnostics", async ({
  page,
}) => {
  await mountFixture(page, "");

  const outcome = await page.evaluate(async () => {
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");

    // 1. Transient pre-persistence hydration (unacknowledged message gains a citation once, then stabilizes).
    document.body.innerHTML = `<main>
      <div data-virtualized-turn="" data-turn-key="s-tk-1" data-talvt-turn-state="idle">
        <div data-accepted-prompt-id="s-u-1"><div data-user-message-bubble=""><p>Explain Agentic AI</p></div></div>
        <div data-final-response=""><div data-response-body=""><div data-dil-response="" data-dil-message-id="s-a-1"><p id="hydrate-target">Agentic AI systems plan and act.</p></div></div></div>
      </div>
    </main>`;
    setTimeout(() => {
      const p = document.getElementById("hydrate-target");
      if (p) {
        const a = document.createElement("a");
        a.href = "https://example.org/agentic";
        a.textContent = "Source";
        p.append(" ", a);
      }
    }, 25);
    const hydratedBlocks = [];
    const hydrated = await dyn.captureDynamicChatGPT(document, {
      allowDetailsExpansion: false,
      limits: { sampleMs: 40, waitMs: 800, timeMs: 5_000, steps: 20 },
      async onPersistBlock(entry) {
        hydratedBlocks.push(JSON.stringify(entry.block));
      },
    });

    // 2. Genuine permanent mutation of an acknowledged message -> fails with content-free category + retries.
    document.body.innerHTML = `<main><div id="sc" style="height:120px;overflow-y:auto"><div style="height:600px">
      <div data-virtualized-turn="" data-turn-key="m-tk-1" data-talvt-turn-state="idle">
        <div data-accepted-prompt-id="m-u-1"><div data-user-message-bubble=""><p id="mut-p">Original secret prompt</p></div></div>
        <div data-final-response=""><div data-response-body=""><div data-dil-response="" data-dil-message-id="m-a-1"><p>Original reply</p></div></div></div>
      </div>
    </div></div></main>`;
    document
      .getElementById("sc")
      .firstElementChild.insertAdjacentHTML(
        "beforeend",
        Array.from(
          { length: 4 },
          (_, i) =>
            `<article data-testid="conversation-turn-${i + 2}"><div data-message-author-role="user" data-message-id="extra-${i}"><p>Extra turn</p></div></article>`,
        ).join(""),
      );
    let didMutate = false;
    const mutated = await dyn.captureDynamicChatGPT(document, {
      allowDetailsExpansion: false,
      limits: { sampleMs: 25, waitMs: 800, timeMs: 5_000, steps: 20 },
      async onPersistBlock(entry) {
        // Mutate m-u-1 (#mut-p) right after m-u-1 itself (sequence 0) is acknowledged while traversal continues.
        if (!didMutate && entry.sequence === 0) {
          didMutate = true;
          const p = document.getElementById("mut-p");
          if (p) p.textContent = "Permanently mutated secret prompt";
        }
      },
    });

    // 3. Persistent oscillation on unacknowledged message -> fails safely after bounded retries.
    document.body.innerHTML = `<main>
      <div data-virtualized-turn="" data-turn-key="osc-tk-1" data-talvt-turn-state="idle">
        <div data-accepted-prompt-id="osc-u-1"><div data-user-message-bubble=""><p id="osc-p">Tick 0</p></div></div>
      </div>
    </main>`;
    let tick = 0;
    const oscTimer = setInterval(() => {
      const p = document.getElementById("osc-p");
      if (p) p.textContent = `Tick ${++tick}`;
    }, 15);
    let oscillated;
    try {
      oscillated = await dyn.captureDynamicChatGPT(document, {
        allowDetailsExpansion: false,
        limits: { sampleMs: 20, waitMs: 400, timeMs: 3_000, steps: 10 },
        async onPersistBlock() {},
      });
    } finally {
      clearInterval(oscTimer);
    }

    return {
      hydratedReason: hydrated.reason,
      hydratedCount: hydrated.persistedCount,
      hydratedHasLink: hydratedBlocks.some((b) =>
        b.includes("https://example.org/agentic"),
      ),
      mutatedReason: mutated.reason,
      mutatedDiag: mutated.diagnostics.find((d) => d.code === "ordering-detail")
        ?.message,
      oscReason: oscillated.reason,
    };
  });

  expect(outcome.hydratedReason).toBe("unproven-edge");
  expect(outcome.hydratedCount).toBe(2);
  expect(outcome.hydratedHasLink).toBe(true);
  expect(outcome.mutatedReason).toBe("ordering-conflict");
  expect(outcome.mutatedDiag).toContain("content-changed");
  expect(outcome.mutatedDiag).toContain("category text-whitespace");
  expect(outcome.mutatedDiag).toContain("retries 2/2 exhausted");
  expect(outcome.mutatedDiag).toContain("processed prefix affected true");
  expect(outcome.mutatedDiag).not.toContain("secret prompt");
  expect(["ordering-conflict", "loading-timeout"]).toContain(outcome.oscReason);
});

test("M2-08D-R: captures identically from top/middle/bottom starting scroll, recovers transient window gaps, and stops explicitly on permanent gaps", async ({
  page,
}) => {
  await mountFixture(
    page,
    `<div id="scroller" style="height: 200px; overflow-y: auto;"><div id="spacer" style="height: 2400px; position: relative;"><div id="win" style="position: sticky; top: 0;"></div></div></div>`,
  );

  const outcome = await page.evaluate(async () => {
    const scroller = document.getElementById("scroller");
    const win = document.getElementById("win");
    const total = 12;

    function turnHtml(index) {
      return `<div data-virtualized-turn="" data-turn-key="r-tk-${index}" data-talvt-turn-state="idle">
        <div data-accepted-prompt-id="r-u-${index}"><div data-user-message-bubble=""><p>Prompt ${index}</p></div></div>
        <div data-final-response=""><div data-response-body=""><div data-dil-response="" data-dil-message-id="r-a-${index}"><p>Reply ${index}</p></div></div></div>
      </div>`;
    }

    // Narrow virtual window: 2 turns visible per 100px band -> 0.6*200=120px jump skips a turn,
    // exercising bounded smaller-step window-gap recovery (0.3*200=60px overlaps!).
    let permanentGap = false;
    let lastStart = -1;
    function renderWindow() {
      const start = Math.min(
        total - 2,
        Math.max(0, Math.floor(scroller.scrollTop / 180)),
      );
      if (permanentGap && start >= 3) {
        if (lastStart === 999) return;
        lastStart = 999;
        win.innerHTML = [10, 11].map((i) => turnHtml(i + 1)).join("");
        return;
      }
      if (start === lastStart) return;
      lastStart = start;
      win.innerHTML = Array.from({ length: 2 }, (_, i) =>
        turnHtml(start + i + 1),
      ).join("");
    }
    scroller.addEventListener("scroll", renderWindow);

    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");
    const runs = {};
    for (const [label, startTop] of [
      ["top", 0],
      ["middle", 900],
      ["bottom", 2200],
    ]) {
      scroller.scrollTop = startTop;
      lastStart = -1;
      renderWindow();
      const ids = [];
      const res = await dyn.captureDynamicChatGPT(document, {
        allowDetailsExpansion: false,
        limits: { sampleMs: 20, waitMs: 500, timeMs: 10_000, steps: 80 },
        async onPersistBlock(entry) {
          ids.push(entry.block.provenance.sourceId);
        },
      });
      runs[label] = {
        reason: res.reason,
        count: res.persistedCount,
        first: ids[0],
        last: ids[ids.length - 1],
        restored: res.restoration.status,
        scrollAfter: scroller.scrollTop,
      };
    }

    // Permanent unrecoverable gap stops explicitly with window-gap and never persists past gap.
    permanentGap = true;
    scroller.scrollTop = 0;
    lastStart = -1;
    renderWindow();
    const gapIds = [];
    const gapRes = await dyn.captureDynamicChatGPT(document, {
      allowDetailsExpansion: false,
      limits: { sampleMs: 20, waitMs: 500, timeMs: 10_000, steps: 80 },
      async onPersistBlock(entry) {
        gapIds.push(entry.block.provenance.sourceId);
      },
    });

    return {
      runs,
      gapReason: gapRes.reason,
      gapPersistedCount: gapRes.persistedCount,
      gapHasPostGapId: gapIds.includes("r-u-11"),
      gapDiag: gapRes.diagnostics.find((d) => d.code === "dynamic-limit")
        ?.message,
    };
  });

  for (const label of ["top", "middle", "bottom"]) {
    expect(outcome.runs[label].reason).toBe("unproven-edge");
    expect(outcome.runs[label].count).toBe(24);
    expect(outcome.runs[label].first).toBe("r-u-1");
    expect(outcome.runs[label].last).toBe("r-a-12");
    expect(outcome.runs[label].restored).toBe("restored");
  }
  expect(outcome.gapReason).toBe("window-gap");
  expect(outcome.gapHasPostGapId).toBe(false);
  expect(outcome.gapDiag).toContain("5/5 bounded retries");
});

test("M2-08D-FIX: separates acknowledged semantic continuity from visual re-extraction while rejecting genuine post-ack visual/alt/text mutations", async ({
  page,
}) => {
  const PNG_A =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const PNG_B =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

  async function runScenario(mode) {
    await page.unrouteAll();
    await page.route(`${origin}/**`, (route) => {
      const url = new URL(route.request().url());
      if (bundle.has(url.pathname)) {
        return route.fulfill({
          status: 200,
          contentType: "text/javascript; charset=utf-8",
          body: bundle.get(url.pathname),
        });
      }
      if (url.pathname === "/c/m2-08d-fix") {
        const turns = Array.from({ length: 7 }, (_, i) => {
          const role = i % 2 === 0 ? "user" : "assistant";
          let visual = "";
          if (i === 2) {
            if (mode === "svg-attr-drift") {
              visual = `<svg width="24" height="24" viewBox="0 0 24 24" class="icon-idle"><defs><clipPath id="cp-1"><rect width="24" height="24"/></clipPath></defs><rect width="20" height="20" clip-path="url(#cp-1)"/></svg>`;
            } else if (mode === "responsive-srcset-ok") {
              visual = `<img id="v-img" alt="Chart" srcset="${PNG_A} 1x, ${PNG_B} 2x" src="${PNG_A}" width="1" height="1" />`;
            } else if (
              mode === "genuine-img-replace" ||
              mode === "alt-change"
            ) {
              visual = `<img id="v-img" alt="Chart" src="${PNG_A}" width="1" height="1" />`;
            } else if (
              mode === "fail-img-stable" ||
              mode === "fail-img-change"
            ) {
              visual = `<img id="v-img" alt="Ext" src="https://cdn-a.example/img.png" width="10" height="10" />`;
            }
          }
          return `<article data-testid="conversation-turn-${i + 1}" style="min-height: 220px;"><div data-message-author-role="${role}" data-message-id="fix-${i + 1}"><p id="p-${i + 1}">Message ${i + 1} body text.</p>${visual}</div></article>`;
        }).join("");
        return route.fulfill({
          status: 200,
          contentType: "text/html; charset=utf-8",
          body: `<!doctype html><html><head><title>M2-08D-FIX</title></head><body><main><div id="scroller" style="height: 400px; overflow-y: auto;">${turns}</div></main></body></html>`,
        });
      }
      return route.fulfill({ status: 404, body: "Not found" });
    });

    await page.goto(`${origin}/c/m2-08d-fix`);
    return await page.evaluate(
      async ({ mode, PNG_B }) => {
        const scroller = document.getElementById("scroller");
        let mutated = false;
        let ackedTarget = false;
        scroller.addEventListener("scroll", () => {
          if (mutated || !ackedTarget || scroller.scrollTop === 0) return;
          mutated = true;
          if (mode === "svg-attr-drift") {
            const svg = document.querySelector("svg");
            svg.setAttribute("class", "icon-visible");
            const cp = svg.querySelector("clipPath");
            cp.setAttribute("id", "cp-2");
            svg
              .querySelector("rect[clip-path]")
              .setAttribute("clip-path", "url(#cp-2)");
          } else if (mode === "responsive-srcset-ok") {
            // Harmless DOM mutation inside main while srcset remains unchanged
            document.getElementById("v-img").setAttribute("data-visible", "1");
          } else if (mode === "genuine-img-replace") {
            document.getElementById("v-img").setAttribute("src", PNG_B);
          } else if (mode === "alt-change") {
            document.getElementById("v-img").setAttribute("alt", "Tampered");
          } else if (mode === "fail-img-stable") {
            document.getElementById("v-img").setAttribute("data-seen", "1");
          } else if (mode === "fail-img-change") {
            document
              .getElementById("v-img")
              .setAttribute("src", "javascript:void(0)");
          } else if (mode === "text-change") {
            document.getElementById("p-3").textContent = "Tampered message 3.";
          }
        });
        const dyn = await import("https://chatgpt.com/bundle/dynamic.js");
        const persistedAssets = [];
        const heartbeats = [];
        const res = await dyn.captureDynamicChatGPT(document, {
          collectAssets: true,
          allowDetailsExpansion: false,
          limits: { sampleMs: 20, waitMs: 500, timeMs: 8000, steps: 20 },
          onHeartbeat(info) {
            heartbeats.push(info.traversalPhase);
          },
          async onPersistBlock(entry) {
            if (entry.block.provenance.sourceId === "fix-3") ackedTarget = true;
            for (const a of entry.assets) persistedAssets.push(a.ref.id);
          },
        });
        return {
          mode,
          reason: res.reason,
          persistedCount: res.persistedCount,
          assetCount: res.capturedAssetCount ?? 0,
          persistedAssets,
          heartbeats,
          orderingDetail:
            res.diagnostics.find((d) => d.code === "ordering-detail")
              ?.message ?? null,
        };
      },
      { mode, PNG_B },
    );
  }

  // 1. Harmless SVG attribute/ID drift succeeds with zero extra asset allocations.
  const svgDrift = await runScenario("svg-attr-drift");
  expect(svgDrift.reason).toBe("unproven-edge");
  expect(svgDrift.persistedCount).toBe(7);
  expect(svgDrift.assetCount).toBe(1);
  expect(svgDrift.persistedAssets).toEqual(["asset-1"]);
  expect(svgDrift.heartbeats.length).toBeGreaterThan(0);

  // 2. Stable responsive srcset succeeds cleanly.
  const srcsetOk = await runScenario("responsive-srcset-ok");
  expect(srcsetOk.reason).toBe("unproven-edge");
  expect(srcsetOk.persistedCount).toBe(7);
  expect(srcsetOk.assetCount).toBe(1);

  // 3. Stable failing cross-origin image succeeds cleanly without drift.
  const failStable = await runScenario("fail-img-stable");
  expect(failStable.reason).toBe("unproven-edge");
  expect(failStable.persistedCount).toBe(7);

  // 4. Genuine post-ack image replacement triggers targeted revalidation and hard-fails.
  const imgReplace = await runScenario("genuine-img-replace");
  expect(imgReplace.reason).toBe("ordering-conflict");
  expect(imgReplace.orderingDetail).toContain("category assets");

  // 5. Post-ack alt text mutation hard-fails.
  const altChange = await runScenario("alt-change");
  expect(altChange.reason).toBe("ordering-conflict");
  expect(altChange.orderingDetail).toContain("category assets");

  // 6. Post-ack failing image source replacement hard-fails.
  const failChange = await runScenario("fail-img-change");
  expect(failChange.reason).toBe("ordering-conflict");
  expect(failChange.orderingDetail).toContain("category assets");

  // 7. Genuine post-ack text mutation still hard-fails.
  const textChange = await runScenario("text-change");
  expect(textChange.reason).toBe("ordering-conflict");
  expect(textChange.orderingDetail).toContain("category text-whitespace");
});

test("M2-08D-ST-FIX: fast Phase A, fractional edge tolerance, mid-page obstruction rejection, and expanded 3000-step/900s budgets", async ({
  page,
}) => {
  async function runTraversalCase({
    turnsCount,
    turnHeightPx,
    viewportHeightPx,
    startMode,
    clampBottomShortPx = 0,
    obstructAtPx = null,
    stepsLimit = 300,
    timeMs = 20_000,
  }) {
    await page.unrouteAll();
    await page.route(`${origin}/**`, (route) => {
      const url = new URL(route.request().url());
      if (bundle.has(url.pathname)) {
        return route.fulfill({
          status: 200,
          contentType: "text/javascript; charset=utf-8",
          body: bundle.get(url.pathname),
        });
      }
      if (url.pathname === "/c/m2-08d-st-fix") {
        const turns = Array.from({ length: turnsCount }, (_, i) => {
          const role = i % 2 === 0 ? "user" : "assistant";
          return `<article data-testid="conversation-turn-${i + 1}" style="min-height: ${turnHeightPx}px;"><div data-message-author-role="${role}" data-message-id="stf-${i + 1}"><p>Traversal turn ${i + 1}.</p></div></article>`;
        }).join("");
        return route.fulfill({
          status: 200,
          contentType: "text/html; charset=utf-8",
          body: `<!doctype html><html><head><title>M2-08D-ST-FIX</title></head><body><main><div id="scroller" style="height: ${viewportHeightPx}px; overflow-y: auto;">${turns}</div></main></body></html>`,
        });
      }
      return route.fulfill({ status: 404, body: "Not found" });
    });

    await page.goto(`${origin}/c/m2-08d-st-fix`);
    return await page.evaluate(
      async ({
        startMode,
        clampBottomShortPx,
        obstructAtPx,
        stepsLimit,
        timeMs,
      }) => {
        const scroller = document.getElementById("scroller");
        const maxInitial = Math.max(
          0,
          scroller.scrollHeight - scroller.clientHeight,
        );
        if (startMode === "bottom") scroller.scrollTop = maxInitial;
        else if (startMode === "middle")
          scroller.scrollTop = Math.floor(maxInitial / 2);
        else scroller.scrollTop = 0;

        if (clampBottomShortPx > 0 || obstructAtPx !== null) {
          const orig = scroller.scrollTo.bind(scroller);
          scroller.scrollTo = (arg) => {
            const targetTop = typeof arg === "object" ? arg.top : arg;
            let capped = targetTop;
            if (clampBottomShortPx > 0) {
              capped = Math.min(
                capped,
                Math.max(
                  0,
                  scroller.scrollHeight -
                    scroller.clientHeight -
                    clampBottomShortPx,
                ),
              );
            }
            if (obstructAtPx !== null) {
              capped = Math.min(capped, obstructAtPx);
            }
            orig({ top: capped, behavior: "instant" });
          };
        }

        const dyn = await import("https://chatgpt.com/bundle/dynamic.js");
        const res = await dyn.captureDynamicChatGPT(document, {
          collectAssets: true,
          allowDetailsExpansion: false,
          limits: { sampleMs: 8, waitMs: 800, timeMs, steps: stepsLimit },
          async onPersistBlock() {},
        });
        return {
          defaultIncrementalSteps: dyn.INCREMENTAL_LIMITS.steps,
          defaultIncrementalTimeMs: dyn.INCREMENTAL_LIMITS.timeMs,
          reason: res.reason,
          coverage: res.coverage,
          persistedCount: res.persistedCount,
          metrics: res.traversalMetrics,
          limitDiag:
            res.diagnostics.find((d) => d.code === "dynamic-limit")?.message ??
            null,
        };
      },
      { startMode, clampBottomShortPx, obstructAtPx, stepsLimit, timeMs },
    );
  }

  // 1. 63,144 px tall 9-msg conversation completes within ORIGINAL 300-step budget from top, middle, and bottom.
  const tallBottom = await runTraversalCase({
    turnsCount: 9,
    turnHeightPx: 7000,
    viewportHeightPx: 600,
    startMode: "bottom",
    stepsLimit: 300,
  });
  console.log("M2-08D-ST-FIX_TALL_BOTTOM", JSON.stringify(tallBottom));
  expect(tallBottom.defaultIncrementalSteps).toBe(3000);
  expect(tallBottom.defaultIncrementalTimeMs).toBe(900_000);
  expect(tallBottom.reason).toBe("unproven-edge");
  expect(tallBottom.persistedCount).toBe(9);
  expect(tallBottom.metrics.phaseASteps).toBeLessThanOrEqual(12);
  expect(
    tallBottom.metrics.phaseASteps + tallBottom.metrics.phaseBSteps,
  ).toBeLessThan(200);
  expect(tallBottom.metrics.edgeReached).toBe(true);

  // 2. Fractional 1.6 px bottom clamp terminates cleanly without no-op loop.
  const clamped = await runTraversalCase({
    turnsCount: 9,
    turnHeightPx: 1200,
    viewportHeightPx: 600,
    startMode: "top",
    clampBottomShortPx: 1.6,
    stepsLimit: 300,
  });
  console.log("M2-08D-ST-FIX_CLAMP", JSON.stringify(clamped));
  expect(clamped.reason).toBe("unproven-edge");
  expect(clamped.persistedCount).toBe(9);
  expect(clamped.metrics.noProgressCount).toBe(0);
  expect(clamped.metrics.phaseBSteps).toBeLessThan(40);
  expect(clamped.metrics.edgeReached).toBe(true);

  // 3. Genuine mid-page obstruction is NOT mistaken for a physical edge.
  const obstructed = await runTraversalCase({
    turnsCount: 9,
    turnHeightPx: 1200,
    viewportHeightPx: 600,
    startMode: "top",
    obstructAtPx: 2000,
    stepsLimit: 300,
  });
  expect(obstructed.reason).toBe("step-limit");
  expect(obstructed.metrics.noProgressCount).toBe(5);
  expect(obstructed.metrics.edgeReached).toBe(false);
  expect(obstructed.limitDiag).toContain("no-progress attempts");

  // 4. Workload legitimately requiring >300 steps succeeds under expanded 3000-step budget.
  const longWorkload = await runTraversalCase({
    turnsCount: 9,
    turnHeightPx: 12000,
    viewportHeightPx: 500,
    startMode: "top",
    stepsLimit: 3000,
  });
  console.log("M2-08D-ST-FIX_LONG_3000", JSON.stringify(longWorkload));
  expect(longWorkload.reason).toBe("unproven-edge");
  expect(longWorkload.persistedCount).toBe(9);
  expect(longWorkload.metrics.phaseBSteps).toBeGreaterThan(300);
  expect(longWorkload.metrics.edgeReached).toBe(true);

  // 5. Configured time-limit terminates explicitly without deadline reset.
  const timedOut = await runTraversalCase({
    turnsCount: 9,
    turnHeightPx: 12000,
    viewportHeightPx: 500,
    startMode: "bottom",
    stepsLimit: 3000,
    timeMs: 80,
  });
  expect(timedOut.reason).toBe("time-limit");
  expect(timedOut.metrics.edgeReached).toBe(false);
});

test("M2-08D-ST-FIX2 (REG-01–REG-04): delayed top prepend, unacknowledged interior hydration, height-shift gap recovery, and transient internal hole", async ({
  page,
}) => {
  async function runDiagRegression(mode) {
    await page.unrouteAll();
    await page.route(`${origin}/**`, (route) => {
      const url = new URL(route.request().url());
      if (bundle.has(url.pathname)) {
        return route.fulfill({
          status: 200,
          contentType: "text/javascript; charset=utf-8",
          body: bundle.get(url.pathname),
        });
      }
      if (url.pathname === "/c/m2-08d-st-fix2") {
        return route.fulfill({
          status: 200,
          contentType: "text/html; charset=utf-8",
          body: `<!doctype html><html><head><title>M2-08D-ST-FIX2</title></head><body><main><div id="scroller" style="height: 400px; overflow-y: auto;"><div id="top-spacer" style="height:0px"></div><div id="turns"></div><div id="bot-spacer" style="height:0px"></div></div></main></body></html>`,
        });
      }
      return route.fulfill({ status: 404, body: "Not found" });
    });

    await page.goto(`${origin}/c/m2-08d-st-fix2`);
    return await page.evaluate(
      async ({ mode }) => {
        const scroller = document.getElementById("scroller");
        const turnsEl = document.getElementById("turns");
        const topSpacer = document.getElementById("top-spacer");
        const botSpacer = document.getElementById("bot-spacer");

        function makeTurn(i) {
          const role = i % 2 === 0 ? "user" : "assistant";
          return `<article data-testid="conversation-turn-${i + 1}" style="min-height: 260px;"><div data-message-author-role="${role}" data-message-id="f2-${i + 1}"><p>Message ${i + 1}.</p></div></article>`;
        }

        if (mode === "reg01-delayed-top-prepend") {
          // Start far down (2000px); progressive approach near top (< 1200px) triggers delayed older turns 1..3 after 2 ticks at top.
          topSpacer.style.height = "1600px";
          turnsEl.innerHTML = [3, 4, 5, 6].map(makeTurn).join("");
          botSpacer.style.height = "800px";
          scroller.scrollTop = 2000;
          let prepended = false;
          let topTicks = 0;
          scroller.addEventListener("scroll", () => {
            if (!prepended && scroller.scrollTop <= 2) {
              topTicks++;
              setTimeout(() => {
                if (!prepended) {
                  prepended = true;
                  topSpacer.style.height = "0px";
                  turnsEl.innerHTML = [0, 1, 2, 3, 4, 5, 6, 7, 8]
                    .map(makeTurn)
                    .join("");
                  botSpacer.style.height = "0px";
                }
              }, 95);
            }
          });
        } else if (mode === "p2-prepend-first-downward") {
          // FIX3-AC-01 (P2): Initial 4 messages [3, 4, 5, 6]; after top stabilization, 3 older messages [0, 1, 2]
          // materialize during the first downward observation -> must reconcile to exact [0..6] with 0 pre-materialization acks.
          turnsEl.innerHTML = [3, 4, 5, 6].map(makeTurn).join("");
          botSpacer.style.height = "1200px";
          let materialized = false;
          scroller.addEventListener("scroll", () => {
            if (!materialized && scroller.scrollTop > 0) {
              materialized = true;
              window.__acksBeforeMaterialize = window.__ackCount ?? 0;
              turnsEl.innerHTML = [0, 1, 2, 3, 4, 5, 6].map(makeTurn).join("");
              botSpacer.style.height = "0px";
            }
          });
        } else if (mode === "reg02-interior-unack") {
          // FIX3-AC-02 (P3): Restored original 4-message initial window [0, 1, 2, 5];
          // on first downward scroll, missing interior turns [3, 4] and [6] materialize -> exact [0..6] with 0 pre-materialization acks.
          turnsEl.innerHTML = [0, 1, 2, 5].map(makeTurn).join("");
          botSpacer.style.height = "900px";
          let materialized = false;
          scroller.addEventListener("scroll", () => {
            if (!materialized && scroller.scrollTop > 0) {
              materialized = true;
              window.__acksBeforeMaterialize = window.__ackCount ?? 0;
              turnsEl.innerHTML = [0, 1, 2, 3, 4, 5, 6].map(makeTurn).join("");
              botSpacer.style.height = "0px";
            }
          });
        } else if (mode === "reg03-height-shift-gap") {
          // Virtualizer shifts scrollHeight upward when scrolling past 600px, causing forward-only recovery to miss [3,4,5].
          // Backward recovery (scrollTop < lastValidatedScrollTop) re-acquires anchor [2,3,4,5].
          let shifted = false;
          const render = () => {
            const top = scroller.scrollTop;
            if (!shifted && top < 600) {
              topSpacer.style.height = "0px";
              turnsEl.innerHTML = [0, 1, 2, 3].map(makeTurn).join("");
              botSpacer.style.height = "1400px";
            } else if (!shifted && top >= 600) {
              shifted = true;
              topSpacer.style.height = "900px";
              turnsEl.innerHTML = [6, 7, 8].map(makeTurn).join("");
              botSpacer.style.height = "0px";
            } else if (shifted && top <= 520) {
              topSpacer.style.height = "400px";
              turnsEl.innerHTML = [2, 3, 4, 5, 6].map(makeTurn).join("");
              botSpacer.style.height = "600px";
            } else if (shifted && top > 520 && top < 820) {
              topSpacer.style.height = "650px";
              turnsEl.innerHTML = [5, 6, 7, 8].map(makeTurn).join("");
              botSpacer.style.height = "0px";
            } else {
              topSpacer.style.height = "900px";
              turnsEl.innerHTML = [6, 7, 8].map(makeTurn).join("");
              botSpacer.style.height = "0px";
            }
          };
          render();
          scroller.addEventListener("scroll", render);
        } else if (mode === "reg04-transient-hole") {
          // Turn 1 transiently unmounts on first scroll, then restores after 35ms while turns 0, 2, 3, 4 are visible.
          turnsEl.innerHTML = [0, 1, 2, 3].map(makeTurn).join("");
          botSpacer.style.height = "900px";
          let holed = false;
          scroller.addEventListener("scroll", () => {
            if (!holed && scroller.scrollTop > 0) {
              holed = true;
              turnsEl.innerHTML = [0, 2, 3, 4].map(makeTurn).join("");
              setTimeout(() => {
                turnsEl.innerHTML = [0, 1, 2, 3, 4, 5, 6, 7, 8]
                  .map(makeTurn)
                  .join("");
                botSpacer.style.height = "0px";
              }, 35);
            }
          });
        }

        const dyn = await import("https://chatgpt.com/bundle/dynamic.js");
        const persistedIds = [];
        window.__ackCount = 0;
        window.__acksBeforeMaterialize = null;
        const res = await dyn.captureDynamicChatGPT(document, {
          collectAssets: true,
          allowDetailsExpansion: false,
          limits: { sampleMs: 40, waitMs: 800, timeMs: 12_000, steps: 80 },
          async onPersistBlock(entry) {
            persistedIds.push(entry.block.provenance.sourceId);
            window.__ackCount++;
          },
        });
        return {
          mode,
          reason: res.reason,
          coverage: res.coverage,
          persistedIds,
          acksBeforeMaterialize: window.__acksBeforeMaterialize,
          orderingDetail:
            res.diagnostics.find((d) => d.code === "ordering-detail")
              ?.message ?? null,
          limitDiag:
            res.diagnostics.find((d) => d.code === "dynamic-limit")?.message ??
            null,
          metrics: res.traversalMetrics,
        };
      },
      { mode },
    );
  }

  const expected7 = Array.from({ length: 7 }, (_, i) => `f2-${i + 1}`);
  const expected9 = Array.from({ length: 9 }, (_, i) => `f2-${i + 1}`);

  const r1 = await runDiagRegression("reg01-delayed-top-prepend");
  expect(r1.reason, JSON.stringify(r1)).toBe("unproven-edge");
  expect(r1.persistedIds).toEqual(expected9);

  const p2 = await runDiagRegression("p2-prepend-first-downward");
  expect(p2.acksBeforeMaterialize, JSON.stringify(p2)).toBe(0);
  expect(p2.reason, JSON.stringify(p2)).toBe("unproven-edge");
  expect(p2.coverage).toBe("unknown");
  expect(p2.persistedIds).toEqual(expected7);

  const r2 = await runDiagRegression("reg02-interior-unack");
  expect(r2.acksBeforeMaterialize, JSON.stringify(r2)).toBe(0);
  expect(r2.reason, JSON.stringify(r2)).toBe("unproven-edge");
  expect(r2.coverage).toBe("unknown");
  expect(r2.persistedIds).toEqual(expected7);

  const r3 = await runDiagRegression("reg03-height-shift-gap");
  expect(r3.reason, JSON.stringify(r3)).toBe("unproven-edge");
  expect(r3.persistedIds).toEqual(expected9);

  const r4 = await runDiagRegression("reg04-transient-hole");
  expect(r4.reason, JSON.stringify(r4)).toBe("unproven-edge");
  expect(r4.persistedIds).toEqual(expected9);
});

test("M2-08D-ST-FIX2 (REG-07–REG-11): short conversation, retained-tail assets/math, cancel during recovery, late ack-prefix rejection, and progressive Phase A", async ({
  page,
}) => {
  await page.route(`${origin}/**`, (route) => {
    const url = new URL(route.request().url());
    if (bundle.has(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: bundle.get(url.pathname),
      });
    }
    if (url.pathname === "/c/m2-08d-st-fix2-tail") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html><head><title>FIX2 Tail</title></head><body><main><div id="scroller" style="height: 400px; overflow-y: auto;"></div></main></body></html>`,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.goto(`${origin}/c/m2-08d-st-fix2-tail`);
  const results = await page.evaluate(async () => {
    const scroller = document.getElementById("scroller");
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");

    // REG-07: Short conversation (1 message <= FLUSH_HOLD_BACK)
    scroller.innerHTML = `<article data-testid="conversation-turn-1"><div data-message-author-role="user" data-message-id="short-1"><p>Only message</p></div></article>`;
    const shortIds = [];
    const r7 = await dyn.captureDynamicChatGPT(document, {
      collectAssets: true,
      allowDetailsExpansion: false,
      limits: { sampleMs: 15, waitMs: 500, timeMs: 6000, steps: 20 },
      async onPersistBlock(entry) {
        shortIds.push(entry.block.provenance.sourceId);
      },
    });

    // REG-08: Final retained tail message (5th msg, held back in trailing buffer) contains inline SVG + KaTeX math
    scroller.innerHTML = [1, 2, 3, 4, 5]
      .map((n) => {
        const tailExtra =
          n === 5
            ? `<svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg><span class="katex"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mrow><mi>E</mi></mrow><annotation encoding="application/x-tex">E=mc^2</annotation></semantics></math></span></span>`
            : "";
        return `<article data-testid="conversation-turn-${n}" style="min-height: 220px;"><div data-message-author-role="${n % 2 ? "user" : "assistant"}" data-message-id="tail-${n}"><p>Tail test ${n}</p>${tailExtra}</div></article>`;
      })
      .join("");
    scroller.scrollTop = 0;
    const tailBlocks = [];
    const tailAssets = [];
    const r8 = await dyn.captureDynamicChatGPT(document, {
      collectAssets: true,
      allowDetailsExpansion: false,
      limits: { sampleMs: 15, waitMs: 500, timeMs: 6000, steps: 30 },
      async onPersistBlock(entry) {
        tailBlocks.push(entry.block);
        for (const a of entry.assets) tailAssets.push(a.ref.id);
      },
    });

    // REG-09: Cancellation during gap recovery restores scroll cleanly
    scroller.innerHTML = `<div id="sp" style="height:0px"></div><div id="list"></div><div id="sp2" style="height:1200px"></div>`;
    const list = document.getElementById("list");
    list.innerHTML = [1, 2, 3, 4]
      .map(
        (n) =>
          `<article data-testid="conversation-turn-${n}" style="min-height: 220px;"><div data-message-author-role="user" data-message-id="can-${n}"><p>Cancel ${n}</p></div></article>`,
      )
      .join("");
    scroller.scrollTop = 0;
    const ac = new AbortController();
    const onScrollCancel = () => {
      if (scroller.scrollTop > 0) {
        list.innerHTML = `<article data-testid="conversation-turn-9" style="min-height: 220px;"><div data-message-author-role="user" data-message-id="can-9"><p>Disjoint</p></div></article>`;
        setTimeout(() => ac.abort(), 25);
      }
    };
    scroller.addEventListener("scroll", onScrollCancel);
    const r9 = await dyn.captureDynamicChatGPT(document, {
      signal: ac.signal,
      collectAssets: true,
      allowDetailsExpansion: false,
      limits: { sampleMs: 30, waitMs: 500, timeMs: 6000, steps: 30 },
      async onPersistBlock() {},
    });
    scroller.removeEventListener("scroll", onScrollCancel);

    // REG-10: Late insertion into already-acknowledged prefix still hard-fails with insertionKind
    scroller.innerHTML =
      [1, 2, 3, 4, 5, 6]
        .map(
          (n) =>
            `<article data-testid="conversation-turn-${n}" style="min-height: 260px;"><div data-message-author-role="user" data-message-id="ack-${n}"><p>Ack ${n}</p></div></article>`,
        )
        .join("") + `<div style="height: 800px;"></div>`;
    scroller.scrollTop = 0;
    let prependedLate = false;
    let ack1Persisted = false;
    const onScrollLate = () => {
      if (!prependedLate && ack1Persisted && scroller.scrollTop > 0) {
        prependedLate = true;
        scroller.insertAdjacentHTML(
          "afterbegin",
          `<article data-testid="conversation-turn-0" style="min-height: 260px;"><div data-message-author-role="user" data-message-id="ack-0"><p>Late prepend</p></div></article>`,
        );
      }
    };
    scroller.addEventListener("scroll", onScrollLate);
    const r10 = await dyn.captureDynamicChatGPT(document, {
      collectAssets: true,
      allowDetailsExpansion: false,
      limits: { sampleMs: 15, waitMs: 500, timeMs: 6000, steps: 30 },
      async onPersistBlock(entry) {
        if (entry.block.provenance.sourceId === "ack-1") ack1Persisted = true;
      },
    });
    scroller.removeEventListener("scroll", onScrollLate);

    // REG-11: Progressive Phase A approach (fast far from top, gentle < 3*clientHeight)
    scroller.innerHTML = Array.from(
      { length: 20 },
      (_, i) =>
        `<article data-testid="conversation-turn-${i + 1}" style="min-height: 300px;"><div data-message-author-role="${i % 2 ? "assistant" : "user"}" data-message-id="prog-${i + 1}"><p>Prog ${i + 1}</p></div></article>`,
    ).join("");
    scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight;
    const r11 = await dyn.captureDynamicChatGPT(document, {
      collectAssets: true,
      allowDetailsExpansion: false,
      limits: { sampleMs: 10, waitMs: 500, timeMs: 10_000, steps: 200 },
      async onPersistBlock() {},
    });

    return {
      r7: {
        reason: r7.reason,
        shortIds,
        retained: r7.traversalMetrics.retainedUnflushedCount,
      },
      r8: {
        reason: r8.reason,
        count: tailBlocks.length,
        tailAssets,
        hasLatex: JSON.stringify(tailBlocks[4]).includes("E=mc^2"),
        retained: r8.traversalMetrics.retainedUnflushedCount,
      },
      r9: { reason: r9.reason, restored: r9.restoration.status },
      r10: {
        reason: r10.reason,
        detail:
          r10.diagnostics.find((d) => d.code === "ordering-detail")?.message ??
          null,
      },
      r11: {
        reason: r11.reason,
        persistedCount: r11.persistedCount,
        phaseASteps: r11.traversalMetrics.phaseASteps,
      },
    };
  });

  expect(results.r7).toEqual({
    reason: "unproven-edge",
    shortIds: ["short-1"],
    retained: 0,
  });
  expect(results.r8).toEqual({
    reason: "unproven-edge",
    count: 5,
    tailAssets: ["asset-1"],
    hasLatex: true,
    retained: 0,
  });
  expect(results.r9).toEqual({ reason: "cancelled", restored: "restored" });
  expect(results.r10.reason).toBe("ordering-conflict");
  expect(results.r10.detail).toContain("unexpected-insertion");
  expect(results.r10.detail).toContain("processed prefix affected true");
  expect(results.r10.detail).toContain("insertion prepend");
  expect(results.r11.reason).toBe("unproven-edge");
  expect(results.r11.persistedCount).toBe(20);
  expect(results.r11.phaseASteps).toBeGreaterThanOrEqual(4);
  expect(results.r11.phaseASteps).toBeLessThanOrEqual(12);
});

test("M2-08D-ST-FIX3 (AC-03, AC-05, AC-07, AC-09, AC-11): 6-msg initial window, ambiguous unack reversal, short 1/2/4 chats, cancel during deferred ack, and incomplete gap with retained asset", async ({
  page,
}) => {
  await page.route(`${origin}/**`, (route) => {
    const url = new URL(route.request().url());
    if (bundle.has(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: bundle.get(url.pathname),
      });
    }
    if (url.pathname === "/c/m2-08d-st-fix3") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html><head><title>FIX3 Suite</title></head><body><main><div id="scroller" style="height: 400px; overflow-y: auto;"></div></main></body></html>`,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.goto(`${origin}/c/m2-08d-st-fix3`);
  const out = await page.evaluate(async () => {
    const scroller = document.getElementById("scroller");
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");
    const mk = (n, extra = "") =>
      `<article data-testid="conversation-turn-${n}" style="min-height: 220px;"><div data-message-author-role="${n % 2 ? "user" : "assistant"}" data-message-id="ac-${n}"><p>Msg ${n}</p>${extra}</div></article>`;
    const svg = `<svg width="16" height="16" viewBox="0 0 16 16"><rect width="12" height="12"/></svg>`;

    // FIX3-AC-03: 6-message initial window [3..8]; older [1, 2] prepend on first downward scroll
    scroller.innerHTML =
      [3, 4, 5, 6, 7, 8].map((n) => mk(n)).join("") +
      `<div style="height:800px"></div>`;
    scroller.scrollTop = 0;
    let ac3AcksBefore = null;
    let ac3Done = false;
    const ac3Ids = [];
    const onAc3 = () => {
      if (!ac3Done && scroller.scrollTop > 0) {
        ac3Done = true;
        ac3AcksBefore = ac3Ids.length;
        scroller.innerHTML = [1, 2, 3, 4, 5, 6, 7, 8]
          .map((n) => mk(n))
          .join("");
      }
    };
    scroller.addEventListener("scroll", onAc3);
    const ac3 = await dyn.captureDynamicChatGPT(document, {
      collectAssets: true,
      allowDetailsExpansion: false,
      limits: { sampleMs: 20, waitMs: 500, timeMs: 8000, steps: 40 },
      async onPersistBlock(e) {
        ac3Ids.push(e.block.provenance.sourceId);
      },
    });
    scroller.removeEventListener("scroll", onAc3);

    // FIX3-AC-05: Ambiguous unacknowledged order reversal must hard-fail (never accepted as lazy loading)
    scroller.innerHTML =
      [1, 2, 3, 4].map((n) => mk(n)).join("") +
      `<div style="height:800px"></div>`;
    scroller.scrollTop = 0;
    let ac5Done = false;
    const onAc5 = () => {
      if (!ac5Done && scroller.scrollTop > 0) {
        ac5Done = true;
        scroller.innerHTML = [2, 1, 3, 4].map((n) => mk(n)).join("");
      }
    };
    scroller.addEventListener("scroll", onAc5);
    const ac5 = await dyn.captureDynamicChatGPT(document, {
      collectAssets: true,
      allowDetailsExpansion: false,
      limits: { sampleMs: 20, waitMs: 500, timeMs: 6000, steps: 30 },
      async onPersistBlock() {},
    });
    scroller.removeEventListener("scroll", onAc5);

    // FIX3-AC-07: Short non-scrollable conversations (1, 2, 4 messages)
    const shortResults = {};
    for (const count of [1, 2, 4]) {
      scroller.style.height = "1200px";
      scroller.innerHTML = Array.from({ length: count }, (_, i) =>
        mk(i + 1),
      ).join("");
      scroller.scrollTop = 0;
      const ids = [];
      const res = await dyn.captureDynamicChatGPT(document, {
        collectAssets: true,
        allowDetailsExpansion: false,
        limits: { sampleMs: 15, waitMs: 500, timeMs: 6000, steps: 20 },
        async onPersistBlock(e) {
          ids.push(e.block.provenance.sourceId);
        },
      });
      shortResults[count] = {
        reason: res.reason,
        ids,
        retained: res.traversalMetrics.retainedUnflushedCount,
      };
    }
    scroller.style.height = "400px";

    // FIX3-AC-09: Cancellation during deferred acknowledgment while initial window holds an inline SVG asset
    scroller.innerHTML =
      [1, 2, 3, 4].map((n) => mk(n, n === 4 ? svg : "")).join("") +
      `<div style="height:900px"></div>`;
    scroller.scrollTop = 0;
    const ac9 = new AbortController();
    const ac9Persisted = [];
    const onAc9 = () => {
      if (scroller.scrollTop > 0) ac9.abort();
    };
    scroller.addEventListener("scroll", onAc9);
    const r9 = await dyn.captureDynamicChatGPT(document, {
      signal: ac9.signal,
      collectAssets: true,
      allowDetailsExpansion: false,
      limits: { sampleMs: 25, waitMs: 500, timeMs: 6000, steps: 30 },
      async onPersistBlock(e) {
        ac9Persisted.push(e.block.provenance.sourceId);
      },
    });
    scroller.removeEventListener("scroll", onAc9);

    // FIX3-AC-11: Permanent gap while unacknowledged trailing tail holds an SVG asset
    scroller.innerHTML = `<div id="list"></div><div style="height:1200px"></div>`;
    const list = document.getElementById("list");
    list.innerHTML = [1, 2, 3, 4, 5]
      .map((n) => mk(n, n === 5 ? svg : ""))
      .join("");
    scroller.scrollTop = 0;
    const ac11Ids = [];
    const ac11Assets = [];
    let scrollTicks = 0;
    const onAc11 = () => {
      if (scroller.scrollTop > 0) {
        scrollTicks++;
        if (scrollTicks >= 2) {
          list.innerHTML = [8, 9].map((n) => mk(n)).join("");
        }
      }
    };
    scroller.addEventListener("scroll", onAc11);
    const r11 = await dyn.captureDynamicChatGPT(document, {
      collectAssets: true,
      allowDetailsExpansion: false,
      limits: { sampleMs: 20, waitMs: 500, timeMs: 8000, steps: 40 },
      async onPersistBlock(e) {
        ac11Ids.push(e.block.provenance.sourceId);
        for (const a of e.assets) ac11Assets.push(a.ref.id);
      },
    });
    scroller.removeEventListener("scroll", onAc11);

    return {
      ac3: {
        reason: ac3.reason,
        acksBefore: ac3AcksBefore,
        ids: ac3Ids,
        peakRetainedBlocks: ac3.peakRetainedBlocks,
      },
      ac5: {
        reason: ac5.reason,
        detail:
          ac5.diagnostics.find((d) => d.code === "ordering-detail")?.message ??
          null,
      },
      shortResults,
      ac9: {
        reason: r9.reason,
        persisted: ac9Persisted,
        restored: r9.restoration.status,
      },
      ac11: {
        reason: r11.reason,
        coverage: r11.coverage,
        ids: ac11Ids,
        assets: ac11Assets,
        retained: r11.traversalMetrics.retainedUnflushedCount,
        limitDiag:
          r11.diagnostics.find((d) => d.code === "dynamic-limit")?.message ??
          null,
      },
    };
  });

  expect(out.ac3.reason).toBe("unproven-edge");
  expect(out.ac3.acksBefore).toBe(0);
  expect(out.ac3.ids).toEqual([
    "ac-1",
    "ac-2",
    "ac-3",
    "ac-4",
    "ac-5",
    "ac-6",
    "ac-7",
    "ac-8",
  ]);
  expect(out.ac5.reason).toBe("ordering-conflict");
  expect(out.ac5.detail).toContain("reversed-order");
  expect(out.shortResults[1]).toEqual({
    reason: "unproven-edge",
    ids: ["ac-1"],
    retained: 0,
  });
  expect(out.shortResults[2]).toEqual({
    reason: "unproven-edge",
    ids: ["ac-1", "ac-2"],
    retained: 0,
  });
  expect(out.shortResults[4]).toEqual({
    reason: "unproven-edge",
    ids: ["ac-1", "ac-2", "ac-3", "ac-4"],
    retained: 0,
  });
  expect(out.ac9).toEqual({
    reason: "cancelled",
    persisted: [],
    restored: "restored",
  });
  expect(out.ac11.reason).toBe("window-gap");
  expect(out.ac11.coverage).toBe("incomplete");
  expect(out.ac11.ids).not.toContain("ac-8");
  expect(out.ac11.ids).not.toContain("ac-5");
  expect(out.ac11.assets).toEqual([]);
  expect(out.ac11.retained).toBeGreaterThanOrEqual(1);
  expect(out.ac11.limitDiag).toContain("retained");
});

test("M2-08D-LIVE-DIAG (DIAG-LIVE-01–07): bounded privacy-safe trace for window-gap, ordering-conflict, alias consistency, zero source leakage, and zero behavioral drift", async ({
  page,
}) => {
  await page.route(`${origin}/**`, (route) => {
    const url = new URL(route.request().url());
    if (bundle.has(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: bundle.get(url.pathname),
      });
    }
    if (url.pathname === "/c/canary-secret-url-88") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html><head><title>CANARY_SECRET_TITLE_44</title></head><body><main><div id="scroller" style="height: 360px; overflow-y: auto;"></div></main></body></html>`,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.goto(`${origin}/c/canary-secret-url-88`);
  const diag = await page.evaluate(async () => {
    const scroller = document.getElementById("scroller");
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");
    const mk = (id, text, role = "user") =>
      `<article data-testid="conversation-turn-${id}" style="min-height: 220px;"><div data-message-author-role="${role}" data-message-id="${id}"><p>${text}</p></div></article>`;

    // 1. DIAG-LIVE-01 + DIAG-LIVE-03 + DIAG-LIVE-04: Permanent window-gap with sensitive canaries
    scroller.innerHTML = `<div id="list"></div><div style="height: 1400px;"></div>`;
    const list1 = document.getElementById("list");
    list1.innerHTML = [
      mk("canary-raw-msg-id-77-1", "CANARY_SECRET_BODY_99 prompt one", "user"),
      mk(
        "canary-raw-msg-id-77-2",
        "CANARY_SECRET_BODY_99 reply two",
        "assistant",
      ),
      mk(
        "canary-raw-msg-id-77-3",
        "CANARY_SECRET_BODY_99 prompt three",
        "user",
      ),
      mk(
        "canary-raw-msg-id-77-4",
        "CANARY_SECRET_BODY_99 reply four",
        "assistant",
      ),
      mk("canary-raw-msg-id-77-5", "CANARY_SECRET_BODY_99 tail five", "user"),
    ].join("");
    scroller.scrollTop = 0;
    let persisted = false;
    const onGap = () => {
      if (scroller.scrollTop > 0 && persisted) {
        list1.innerHTML = mk(
          "canary-raw-msg-id-77-99",
          "CANARY_ALT_55 post-gap secret",
          "assistant",
        );
      }
    };
    scroller.addEventListener("scroll", onGap);
    const gapRes = await dyn.captureDynamicChatGPT(document, {
      collectAssets: false,
      allowDetailsExpansion: false,
      scope: "entire",
      trace: true,
      limits: { sampleMs: 20, waitMs: 500, timeMs: 8000, steps: 40 },
      async onPersistBlock() {
        persisted = true;
      },
    });
    scroller.removeEventListener("scroll", onGap);

    // 2. DIAG-LIVE-02: Identical-text messages with distinct sourceIds get distinct aliases,
    //    and repeated observations of the same sourceId keep identical alias.
    scroller.innerHTML =
      [
        mk("dup-a", "Identical visible text", "user"),
        mk("dup-b", "Identical visible text", "assistant"),
        mk("dup-c", "Third message", "user"),
        mk("dup-d", "Fourth message", "assistant"),
      ].join("") + `<div style="height: 400px;"></div>`;
    scroller.scrollTop = 0;
    const dupRes = await dyn.captureDynamicChatGPT(document, {
      collectAssets: false,
      allowDetailsExpansion: false,
      scope: "entire",
      trace: true,
      limits: { sampleMs: 15, waitMs: 500, timeMs: 6000, steps: 30 },
      async onPersistBlock() {},
    });

    // 3. DIAG-LIVE-05: Strict truncation/byte-budget enforcement retains header, firstUnresolvedGap, and finalRecovery
    scroller.innerHTML = `<div id="list5"></div><div style="height: 1600px;"></div>`;
    const list5 = document.getElementById("list5");
    list5.innerHTML = [1, 2, 3, 4, 5]
      .map((n) => mk(`trunc-${n}`, `Msg ${n}`, n % 2 ? "user" : "assistant"))
      .join("");
    scroller.scrollTop = 0;
    let t5Ticks = 0;
    const onT5 = () => {
      if (scroller.scrollTop > 0) {
        t5Ticks++;
        if (t5Ticks >= 2) {
          list5.innerHTML = mk("trunc-99", "Disjoint", "assistant");
        }
      }
    };
    scroller.addEventListener("scroll", onT5);
    const truncRes = await dyn.captureDynamicChatGPT(document, {
      collectAssets: false,
      allowDetailsExpansion: false,
      scope: "entire",
      trace: { maxHeadEvents: 2, maxTailEvents: 5, maxBytes: 4096 },
      limits: { sampleMs: 20, waitMs: 500, timeMs: 8000, steps: 40 },
      async onPersistBlock() {},
    });
    scroller.removeEventListener("scroll", onT5);

    // 4. DIAG-LIVE-06: Trace produced cleanly on fatal ordering-conflict
    scroller.innerHTML =
      [1, 2, 3, 4]
        .map((n) => mk(`ord-${n}`, `Ord ${n}`, n % 2 ? "user" : "assistant"))
        .join("") + `<div style="height: 800px;"></div>`;
    scroller.scrollTop = 0;
    let ordFlipped = false;
    const onOrd = () => {
      if (!ordFlipped && scroller.scrollTop > 0) {
        ordFlipped = true;
        scroller.innerHTML = [2, 1, 3, 4]
          .map((n) => mk(`ord-${n}`, `Ord ${n}`, n % 2 ? "user" : "assistant"))
          .join("");
      }
    };
    scroller.addEventListener("scroll", onOrd);
    const ordRes = await dyn.captureDynamicChatGPT(document, {
      collectAssets: false,
      allowDetailsExpansion: false,
      scope: "entire",
      trace: true,
      limits: { sampleMs: 20, waitMs: 500, timeMs: 6000, steps: 30 },
      async onPersistBlock() {},
    });
    scroller.removeEventListener("scroll", onOrd);

    // 5. DIAG-LIVE-07: Behavioral non-interference (trace: false vs trace: true on identical fixture)
    async function runParity(enableTrace) {
      scroller.innerHTML = Array.from({ length: 10 }, (_, i) =>
        mk(`par-${i + 1}`, `Parity ${i + 1}`, i % 2 ? "assistant" : "user"),
      ).join("");
      scroller.scrollTop = 0;
      const persisted = [];
      const t0 = performance.now();
      const res = await dyn.captureDynamicChatGPT(document, {
        collectAssets: false,
        allowDetailsExpansion: false,
        scope: "entire",
        trace: enableTrace,
        limits: { sampleMs: 15, waitMs: 500, timeMs: 8000, steps: 60 },
        async onPersistBlock(e) {
          persisted.push(e.block.provenance.sourceId);
        },
      });
      return {
        reason: res.reason,
        coverage: res.coverage,
        persisted,
        phaseASteps: res.traversalMetrics.phaseASteps,
        phaseBSteps: res.traversalMetrics.phaseBSteps,
        gapRecoveryCount: res.traversalMetrics.gapRecoveryCount,
        hasTrace: Boolean(res.trace),
        elapsedMs: Math.round(performance.now() - t0),
      };
    }
    const parityOff = await runParity(false);
    const parityOn = await runParity(true);

    return {
      gapReason: gapRes.reason,
      gapTrace: gapRes.trace,
      dupTrace: dupRes.trace,
      truncTrace: truncRes.trace,
      ordReason: ordRes.reason,
      ordTrace: ordRes.trace,
      parityOff,
      parityOn,
    };
  });

  // DIAG-LIVE-01: Permanent gap trace captures scroll container, observations, gap reconcile, all 3 retries + exhausted recovery
  expect(diag.gapReason).toBe("window-gap");
  expect(diag.gapTrace).toBeTruthy();
  expect(diag.gapTrace.header.buildId).toBe("M2-08D-LIVE-DIAG");
  expect(diag.gapTrace.summary.stopReason).toBe("window-gap");
  expect(diag.gapTrace.summary.cleanupCompleted).toBe(true);
  expect(diag.gapTrace.summary.firstUnresolvedGap).toBeTruthy();
  expect(diag.gapTrace.summary.firstUnresolvedGap.gapKind).toBe("disjoint");
  expect(diag.gapTrace.summary.finalRecovery).toBeTruthy();
  expect(diag.gapTrace.summary.finalRecovery.outcome).toBe("exhausted");
  const recoveryEvents = diag.gapTrace.events.filter(
    (e) => e.kind === "gap-recovery",
  );
  expect(recoveryEvents.filter((e) => e.outcome === "retrying").length).toBe(5);
  expect(recoveryEvents.at(-1).outcome).toBe("exhausted");
  expect(
    diag.gapTrace.events.some(
      (e) => e.kind === "scroll-container" && e.reason === "initial-selection",
    ),
  ).toBe(true);

  // DIAG-LIVE-03: Visible, known-region, and acknowledged aliases are tracked distinctly
  const gapObs = diag.gapTrace.events.filter((e) => e.kind === "observation");
  const gapRec = diag.gapTrace.events.filter((e) => e.kind === "reconcile");
  const gapPersist = diag.gapTrace.events.filter((e) => e.kind === "persist");
  expect(gapObs.some((e) => e.visibleAliases.length >= 5)).toBe(true);
  expect(gapRec.some((e) => e.knownRegionAliases.length >= 5)).toBe(true);
  expect(gapPersist.some((e) => e.acknowledgedAliases.length >= 1)).toBe(true);

  // DIAG-LIVE-04: Zero leakage of page title, body text, raw IDs, alt text, or URLs
  const gapTraceJson = JSON.stringify(diag.gapTrace);
  for (const forbidden of [
    "CANARY_SECRET_TITLE_44",
    "CANARY_SECRET_BODY_99",
    "canary-raw-msg-id-77",
    "CANARY_ALT_55",
    "canary-secret-url-88",
    "chatgpt.com",
  ]) {
    expect(gapTraceJson).not.toContain(forbidden);
  }

  // DIAG-LIVE-02: Same sourceId keeps identical alias across repeated observations; identical-text distinct sourceIds get distinct aliases
  const dupObs = diag.dupTrace.events.filter(
    (e) => e.kind === "observation" && e.visibleAliases.length === 4,
  );
  expect(dupObs.length).toBeGreaterThanOrEqual(2);
  expect(dupObs[0].visibleAliases[0]).not.toBe(dupObs[0].visibleAliases[1]);
  expect(dupObs[0].visibleAliases).toEqual(dupObs[1].visibleAliases);

  // DIAG-LIVE-05: Strict bounds & byte budget enforced while preserving summary & failure tail
  expect(diag.truncTrace.summary.truncated).toBe(true);
  expect(diag.truncTrace.summary.droppedEvents).toBeGreaterThan(0);
  expect(diag.truncTrace.summary.serializedBytes).toBeLessThanOrEqual(4096);
  expect(
    Buffer.byteLength(JSON.stringify(diag.truncTrace), "utf8"),
  ).toBeLessThanOrEqual(4096);
  expect(diag.truncTrace.summary.firstUnresolvedGap).toBeTruthy();
  expect(diag.truncTrace.summary.finalRecovery?.outcome).toBe("exhausted");
  // COV-12: Coverage decision inputs survive trace truncation.
  expect(diag.truncTrace.summary.topEdgeReached).toBe(true);
  expect(diag.truncTrace.summary.bottomEdgeReached).toBe(false);
  expect(diag.truncTrace.summary.diagnosticCount).toBeGreaterThanOrEqual(2);
  expect(diag.truncTrace.summary.omissionCount).toBeGreaterThanOrEqual(2);
  expect(diag.truncTrace.summary.unclassifiedCount).toBe(0);
  expect(
    diag.truncTrace.summary.diagnosticCodeCounts["window-gap"],
  ).toBeGreaterThanOrEqual(1);

  // DIAG-LIVE-06: Trace emitted on fatal ordering-conflict
  expect(diag.ordReason).toBe("ordering-conflict");
  expect(diag.ordTrace.summary.stopReason).toBe("ordering-conflict");
  expect(
    diag.ordTrace.events.some(
      (e) =>
        e.kind === "reconcile" &&
        e.outcome === "conflict" &&
        e.conflictKind === "reversed-order",
    ),
  ).toBe(true);

  // DIAG-LIVE-07: Behavioral parity between trace: false and trace: true
  expect(diag.parityOff.hasTrace).toBe(false);
  expect(diag.parityOn.hasTrace).toBe(true);
  expect(diag.parityOn.reason).toBe(diag.parityOff.reason);
  expect(diag.parityOn.coverage).toBe(diag.parityOff.coverage);
  expect(diag.parityOn.persisted).toEqual(diag.parityOff.persisted);
  expect(diag.parityOn.phaseASteps).toBe(diag.parityOff.phaseASteps);
  expect(diag.parityOn.phaseBSteps).toBe(diag.parityOff.phaseBSteps);
  expect(diag.parityOn.gapRecoveryCount).toBe(diag.parityOff.gapRecoveryCount);
});

test("M2-08D-COV-FIX (COV-01–COV-07, COV-09): Probe B1 Copy-code exclusion, negative interactive/citation controls, approved non-omission warnings, genuine omissions, mixed precedence, and unobservable truncation", async ({
  page,
}) => {
  await page.route(`${origin}/**`, (route) => {
    const url = new URL(route.request().url());
    if (bundle.has(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: bundle.get(url.pathname),
      });
    }
    if (url.pathname === "/c/m2-08d-cov-fix") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>COV-FIX Suite</title></head><body><main><div id="scroller" style="height: 609px; overflow-y: auto;"></div></main></body></html>`,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.goto(`${origin}/c/m2-08d-cov-fix`);
  const cov = await page.evaluate(async () => {
    const scroller = document.getElementById("scroller");
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");

    function safeSvg(idx) {
      return `<svg width="24" height="24" viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="20"/><text x="4" y="14">D${idx}</text></svg>`;
    }

    function makeTurn(i, extra = "") {
      const role = i % 2 === 0 ? "user" : "assistant";
      const heightPx = role === "assistant" ? 1300 : 320;
      const svg = role === "assistant" ? safeSvg(i + 1) : "";
      return `<article data-testid="conversation-turn-${i + 1}" style="min-height: ${heightPx}px;"><div data-message-author-role="${role}" data-message-id="cov-msg-${i + 1}"><p>Expected message ${i + 1}.</p>${svg}${extra}</div></article>`;
    }

    async function runGrowingNine(extraByIndex = {}) {
      scroller.innerHTML = `<div id="top-sp" style="height: 0px;"></div><div id="list"></div><div id="bot-sp" style="height: 2600px;"></div>`;
      const topSp = document.getElementById("top-sp");
      const list = document.getElementById("list");
      const botSp = document.getElementById("bot-sp");
      let stage = 0;
      const renderStage = (nextStage) => {
        stage = nextStage;
        if (stage === 0) {
          topSp.style.height = "0px";
          list.innerHTML = [0, 1, 2]
            .map((i) => makeTurn(i, extraByIndex[i] ?? ""))
            .join("");
          botSp.style.height = "2600px";
        } else if (stage === 1) {
          topSp.style.height = "320px";
          list.innerHTML = [1, 2, 3, 4, 5]
            .map((i) => makeTurn(i, extraByIndex[i] ?? ""))
            .join("");
          botSp.style.height = "2200px";
        } else {
          topSp.style.height = "2600px";
          list.innerHTML = [4, 5, 6, 7, 8]
            .map((i) => makeTurn(i, extraByIndex[i] ?? ""))
            .join("");
          botSp.style.height = "0px";
        }
      };
      renderStage(0);
      scroller.scrollTop = 1.3;
      const onScroll = () => {
        if (stage === 0 && scroller.scrollTop >= 900) {
          setTimeout(() => {
            if (stage === 0) renderStage(1);
          }, 15);
        } else if (stage === 1 && scroller.scrollTop >= 2900) {
          setTimeout(() => {
            if (stage === 1) renderStage(2);
          }, 15);
        }
      };
      scroller.addEventListener("scroll", onScroll);
      const persisted = [];
      const res = await dyn.captureDynamicChatGPT(document, {
        collectAssets: true,
        allowDetailsExpansion: false,
        scope: "entire",
        trace: true,
        limits: { sampleMs: 20, waitMs: 800, timeMs: 15_000, steps: 200 },
        async onPersistBlock(entry) {
          persisted.push({
            id: entry.block.provenance.sourceId,
            block: entry.block,
          });
        },
      });
      scroller.removeEventListener("scroll", onScroll);
      return {
        reason: res.reason,
        coverage: res.coverage,
        diagnostics: res.diagnostics,
        persistedIds: persisted.map((p) => p.id),
        persistedBlocks: persisted.map((p) => p.block),
        edgeReached: res.traversalMetrics.edgeReached,
        restoration: res.restoration.status,
        traceSummary: res.trace?.summary ?? null,
      };
    }

    // COV-03: Clean growing 9-message traversal -> unknown coverage (never known-complete)
    const cov03 = await runGrowingNine();

    // COV-04 (Probe B1): Routine Copy code button inside code-block header -> excluded cleanly, NOT incomplete
    const cov04CopyCode = await runGrowingNine({
      1: `<div class="code-header"><button type="button" aria-label="Copy code">Copy code</button></div><pre><code class="language-python">def greet():\n    return "  preserved  "\n</code></pre>`,
    });

    // COV-04 negative control: meaningful interactive button + citation must NOT be silently stripped
    const cov04Negative = await runGrowingNine({
      1: `<p>Reference <a data-citation href="https://example.org/spec">Spec [1]</a></p><button type="button">Show chart values: 42%</button>`,
    });

    // COV-05: Lossless inline wrapper (<kbd>) + ambiguous code language metadata -> unknown + warnings (NOT incomplete)
    const cov05NonOmission = await runGrowingNine({
      1: `<p>Press <kbd>Ctrl+C</kbd> to copy.</p><pre><code class="language-python language-bash">echo 1</code></pre>`,
    });

    // COV-02 & COV-06: Collapsed <details> + unsafe SVG with <style> -> incomplete with omission diagnostics
    const cov06Omission = await runGrowingNine({
      3: `<details><summary>Hidden section</summary><p>Collapsed content</p></details><svg width="16" height="16"><style>.x{fill:red}</style><circle cx="8" cy="8" r="6"/></svg>`,
    });

    // COV-09: Mixed diagnostics (benign inline-wrapper-reduced + genuine asset-unsafe-svg) -> incomplete takes precedence
    const cov09Mixed = await runGrowingNine({
      1: `<p>Press <kbd>Enter</kbd></p>`,
      3: `<svg width="16" height="16"><style>.y{fill:blue}</style><rect width="8" height="8"/></svg>`,
    });

    // COV-07 (Probe D): Unobservable bottom truncation (only 7 of 9 turns exist in DOM) -> unknown (NEVER known-complete)
    scroller.innerHTML = [0, 1, 2, 3, 4, 5, 6].map((i) => makeTurn(i)).join("");
    scroller.scrollTop = 1.3;
    const cov07Ids = [];
    const cov07Res = await dyn.captureDynamicChatGPT(document, {
      collectAssets: true,
      allowDetailsExpansion: false,
      scope: "entire",
      trace: true,
      limits: { sampleMs: 20, waitMs: 800, timeMs: 12_000, steps: 100 },
      async onPersistBlock(entry) {
        cov07Ids.push(entry.block.provenance.sourceId);
      },
    });

    // COV-01: Permanent window-gap -> incomplete, no post-gap content persisted
    scroller.innerHTML = `<div id="list-gap"></div><div style="height: 1800px;"></div>`;
    const listGap = document.getElementById("list-gap");
    listGap.innerHTML = [0, 1, 2, 3, 4].map((i) => makeTurn(i)).join("");
    scroller.scrollTop = 1.3;
    let jumped = false;
    const onGapScroll = () => {
      if (!jumped && scroller.scrollTop >= 700) {
        jumped = true;
        listGap.innerHTML = [7, 8].map((i) => makeTurn(i)).join("");
      }
    };
    scroller.addEventListener("scroll", onGapScroll);
    const cov01Ids = [];
    const cov01Res = await dyn.captureDynamicChatGPT(document, {
      collectAssets: true,
      allowDetailsExpansion: false,
      scope: "entire",
      trace: true,
      limits: { sampleMs: 20, waitMs: 800, timeMs: 12_000, steps: 100 },
      async onPersistBlock(entry) {
        cov01Ids.push(entry.block.provenance.sourceId);
      },
    });
    scroller.removeEventListener("scroll", onGapScroll);

    return {
      cov03,
      cov04CopyCode,
      cov04Negative,
      cov05NonOmission,
      cov06Omission,
      cov09Mixed,
      cov07: {
        reason: cov07Res.reason,
        coverage: cov07Res.coverage,
        ids: cov07Ids,
        edgeReached: cov07Res.traversalMetrics.edgeReached,
      },
      cov01: {
        reason: cov01Res.reason,
        coverage: cov01Res.coverage,
        ids: cov01Ids,
        diagnostics: cov01Res.diagnostics,
        traceSummary: cov01Res.trace?.summary ?? null,
      },
    };
  });

  const expected9 = Array.from({ length: 9 }, (_, i) => `cov-msg-${i + 1}`);

  // COV-03: Clean traversal -> unknown (not known-complete, not incomplete)
  expect(cov.cov03.reason).toBe("unproven-edge");
  expect(cov.cov03.coverage).toBe("unknown");
  expect(cov.cov03.persistedIds).toEqual(expected9);
  expect(cov.cov03.diagnostics).toEqual([]);

  // COV-04 (Probe B1): Routine Copy code button excluded cleanly without false incomplete; exact code whitespace preserved
  expect(cov.cov04CopyCode.reason).toBe("unproven-edge");
  expect(
    cov.cov04CopyCode.coverage,
    JSON.stringify(cov.cov04CopyCode.diagnostics),
  ).toBe("unknown");
  expect(cov.cov04CopyCode.persistedIds).toEqual(expected9);
  expect(cov.cov04CopyCode.diagnostics).toEqual([]);
  const codeBlockJson = JSON.stringify(cov.cov04CopyCode.persistedBlocks[1]);
  expect(codeBlockJson).toContain(
    'def greet():\\n    return \\"  preserved  \\"\\n',
  );

  // COV-04 negative control: meaningful interactive button triggers incomplete; citation is preserved
  expect(cov.cov04Negative.coverage).toBe("incomplete");
  expect(cov.cov04Negative.diagnostics.map((d) => d.code)).toContain(
    "unsupported-content",
  );
  expect(JSON.stringify(cov.cov04Negative.persistedBlocks[1])).toContain(
    "Spec [1]",
  );

  // COV-05: Lossless inline wrapper + nonessential metadata -> unknown + warnings (NOT incomplete), text preserved
  expect(cov.cov05NonOmission.reason).toBe("unproven-edge");
  expect(cov.cov05NonOmission.coverage).toBe("unknown");
  expect(cov.cov05NonOmission.persistedIds).toEqual(expected9);
  expect(cov.cov05NonOmission.diagnostics.map((d) => d.code)).toEqual(
    expect.arrayContaining(["inline-wrapper-reduced", "unsupported-metadata"]),
  );
  expect(JSON.stringify(cov.cov05NonOmission.persistedBlocks[1])).toContain(
    "Ctrl+C",
  );
  expect(cov.cov05NonOmission.traceSummary).toMatchObject({
    topEdgeReached: true,
    bottomEdgeReached: true,
    diagnosticCount: 2,
    nonOmissionCount: 2,
    omissionCount: 0,
    unclassifiedCount: 0,
    diagnosticCodeCounts: {
      "inline-wrapper-reduced": 1,
      "unsupported-metadata": 1,
    },
  });

  // COV-02 & COV-06: Collapsed details + unsafe SVG -> incomplete with explicit omission diagnostics
  expect(cov.cov06Omission.reason).toBe("unproven-edge");
  expect(cov.cov06Omission.coverage).toBe("incomplete");
  expect(cov.cov06Omission.diagnostics.map((d) => d.code)).toEqual(
    expect.arrayContaining([
      "unsupported-content",
      "asset-svg-unsupported-feature",
    ]),
  );

  // COV-09: Mixed benign + genuine omission -> incomplete takes precedence, both codes retained
  expect(cov.cov09Mixed.coverage).toBe("incomplete");
  expect(cov.cov09Mixed.diagnostics.map((d) => d.code)).toEqual(
    expect.arrayContaining([
      "inline-wrapper-reduced",
      "asset-svg-unsupported-feature",
    ]),
  );
  expect(cov.cov09Mixed.traceSummary).toMatchObject({
    topEdgeReached: true,
    bottomEdgeReached: true,
    omissionCount: 1,
    nonOmissionCount: 1,
    unclassifiedCount: 0,
  });

  // COV-07: Unobservable 7-of-9 truncation -> unknown, never known-complete
  expect(cov.cov07.reason).toBe("unproven-edge");
  expect(cov.cov07.coverage).toBe("unknown");
  expect(cov.cov07.ids.length).toBe(7);

  // COV-01: Genuine permanent window-gap -> incomplete, post-gap excluded
  expect(cov.cov01.reason).toBe("window-gap");
  expect(cov.cov01.coverage).toBe("incomplete");
  expect(cov.cov01.ids).not.toContain("cov-msg-8");
  expect(cov.cov01.diagnostics.map((d) => d.code)).toEqual(
    expect.arrayContaining(["dynamic-limit", "window-gap"]),
  );
});

test("M2-08D-OMF-A (D1 / OMF-AC-01–03): record-scoped diagnostics resolve on positive unacknowledged recovery while preserving permanent, sibling, and acknowledged omissions", async ({
  page,
}) => {
  const PNG_BYTES = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  let flakyCalls = 0;

  await page.route(`${origin}/**`, (route) => {
    const url = new URL(route.request().url());
    if (bundle.has(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: bundle.get(url.pathname),
      });
    }
    if (url.pathname === "/c/omf-a") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>OMF-A Suite</title></head><body><main><div id="scroller" style="height: 460px; overflow-y: auto;"></div></main></body></html>`,
      });
    }
    if (url.pathname === "/flaky-a.png") {
      flakyCalls++;
      // Call 1: browser <img> load -> 200 OK (img.complete = true)
      // Call 2: obs 1 AssetCollector fetch -> 503 (emits asset-inaccessible)
      // Call 3+: obs 2/3 AssetCollector fetch -> 200 OK (recovers valid PNG)
      if (flakyCalls === 2) {
        return route.fulfill({ status: 503, body: "Transient 503" });
      }
      return route.fulfill({
        status: 200,
        contentType: "image/png",
        body: PNG_BYTES,
      });
    }
    if (url.pathname === "/perm-fail.png") {
      return route.fulfill({ status: 404, body: "Permanent 404" });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.goto(`${origin}/c/omf-a`);
  const out = await page.evaluate(async () => {
    const scroller = document.getElementById("scroller");
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");
    const turn = (n, role, id, inner) =>
      `<article data-testid="conversation-turn-${n}" style="min-height: 240px;"><div data-message-author-role="${role}" data-message-id="${id}">${inner}</div></article>`;

    // 1. OMA-03: Temporary empty unacknowledged message hydrates before acknowledgment -> stale omission cleared!
    scroller.innerHTML =
      turn(1, "user", "a1-u", `<p>Prompt</p>`) +
      `<article data-testid="conversation-turn-2" style="min-height: 260px;"><div data-message-author-role="assistant" data-message-id="a1-a" id="a1-target"><div></div></div></article>` +
      `<div style="height: 700px;"></div>`;
    scroller.scrollTop = 0;
    let hyd1 = false;
    const onHyd1 = () => {
      if (!hyd1 && scroller.scrollTop > 0) {
        hyd1 = true;
        document.getElementById("a1-target").innerHTML =
          `<p>Recovered complete answer.</p>`;
      }
    };
    scroller.addEventListener("scroll", onHyd1);
    const a1Blocks = [];
    const r1 = await dyn.captureDynamicChatGPT(document, {
      collectAssets: true,
      allowDetailsExpansion: false,
      limits: { sampleMs: 20, waitMs: 600, timeMs: 8000, steps: 60 },
      async onPersistBlock(e) {
        a1Blocks.push(e.block);
      },
    });
    scroller.removeEventListener("scroll", onHyd1);

    // 2. OMA-09b: Transient 503 asset fetch recovers to 200 OK before acknowledgment -> stale asset-inaccessible cleared!
    scroller.innerHTML =
      turn(1, "user", "a2-u", `<p>Plot</p>`) +
      `<article data-testid="conversation-turn-2" style="min-height: 260px;"><div data-message-author-role="assistant" data-message-id="a2-a" id="a2-target"><img id="a2-img" src="/flaky-a.png" alt="Recovered Plot"></div></article>` +
      `<div style="height: 700px;"></div>`;
    const a2Img = document.getElementById("a2-img");
    if (!a2Img.complete) {
      await new Promise((r) => {
        a2Img.onload = r;
        a2Img.onerror = r;
      });
    }
    scroller.scrollTop = 0;
    let hyd2 = false;
    const onHyd2 = () => {
      if (!hyd2 && scroller.scrollTop > 0) {
        hyd2 = true;
        document.getElementById("a2-target").setAttribute("data-hydrated", "1");
      }
    };
    scroller.addEventListener("scroll", onHyd2);
    let a2Assets = 0;
    const r2 = await dyn.captureDynamicChatGPT(document, {
      collectAssets: true,
      allowDetailsExpansion: false,
      limits: { sampleMs: 20, waitMs: 600, timeMs: 8000, steps: 60 },
      async onPersistBlock(e) {
        a2Assets += e.assets.length;
      },
    });
    scroller.removeEventListener("scroll", onHyd2);

    // 3. Permanent empty message & permanent inaccessible image remain incomplete
    scroller.innerHTML =
      turn(1, "assistant", "a3-empty", `<div>   </div>`) +
      turn(2, "assistant", "a3-img", `<img src="/perm-fail.png" alt="Broken">`);
    scroller.scrollTop = 0;
    const r3 = await dyn.captureDynamicChatGPT(document, {
      collectAssets: true,
      allowDetailsExpansion: false,
      limits: { sampleMs: 20, waitMs: 600, timeMs: 6000, steps: 30 },
      async onPersistBlock() {},
    });

    // 4. Recovery in m2 must NOT clear genuine omission in sibling m1 (and mixed benign + omission stays incomplete)
    scroller.innerHTML =
      turn(
        1,
        "assistant",
        "a4-m1",
        `<p>Press <kbd>Enter</kbd></p><button type="button">Important data: 99%</button>`,
      ) +
      `<article data-testid="conversation-turn-2" style="min-height: 260px;"><div data-message-author-role="assistant" data-message-id="a4-m2" id="a4-target"><div></div></div></article>` +
      `<div style="height: 700px;"></div>`;
    scroller.scrollTop = 0;
    let hyd4 = false;
    const onHyd4 = () => {
      if (!hyd4 && scroller.scrollTop > 0) {
        hyd4 = true;
        document.getElementById("a4-target").innerHTML =
          `<p>Sibling m2 recovered.</p>`;
      }
    };
    scroller.addEventListener("scroll", onHyd4);
    const r4 = await dyn.captureDynamicChatGPT(document, {
      collectAssets: true,
      allowDetailsExpansion: false,
      limits: { sampleMs: 20, waitMs: 600, timeMs: 8000, steps: 60 },
      async onPersistBlock() {},
    });
    scroller.removeEventListener("scroll", onHyd4);

    return {
      r1: {
        reason: r1.reason,
        coverage: r1.coverage,
        diagnostics: r1.diagnostics,
        text: JSON.stringify(a1Blocks[1]),
      },
      r2: {
        reason: r2.reason,
        coverage: r2.coverage,
        diagnostics: r2.diagnostics,
        assets: a2Assets,
      },
      r3: {
        coverage: r3.coverage,
        codes: r3.diagnostics.map((d) => d.code),
      },
      r4: {
        coverage: r4.coverage,
        codes: r4.diagnostics.map((d) => d.code),
        messages: r4.diagnostics.map((d) => d.message),
      },
    };
  });

  // OMA-03: Positive recovery clears stale empty-message omission
  expect(out.r1.reason).toBe("unproven-edge");
  expect(out.r1.coverage, JSON.stringify(out.r1.diagnostics)).toBe("unknown");
  expect(out.r1.diagnostics).toEqual([]);
  expect(out.r1.text).toContain("Recovered complete answer.");

  // OMA-09b: Positive asset recovery clears stale asset-inaccessible omission
  expect(out.r2.reason).toBe("unproven-edge");
  expect(out.r2.coverage, JSON.stringify(out.r2.diagnostics)).toBe("unknown");
  expect(out.r2.diagnostics).toEqual([]);
  expect(out.r2.assets).toBe(1);

  // Permanent empty & permanent failed image stay incomplete
  expect(out.r3.coverage).toBe("incomplete");
  expect(out.r3.codes).toEqual(
    expect.arrayContaining(["unsupported-content", "asset-inaccessible"]),
  );

  // Sibling recovery does NOT clear m1's omission, while m2's stale empty warning IS cleared
  expect(out.r4.coverage).toBe("incomplete");
  expect(out.r4.codes).toEqual(
    expect.arrayContaining(["unsupported-content", "inline-wrapper-reduced"]),
  );
  expect(out.r4.messages).not.toContain(
    "A message has no supported accessible content.",
  );
});

test("M2-08D-OMF-B (D2 & D3 / OMF-AC-04–06): preserves button/role-button citations and excludes bounded nested/toolbar Copy controls while rejecting meaningful/ambiguous controls", async ({
  page,
}) => {
  await page.route(`${origin}/**`, (route) => {
    const url = new URL(route.request().url());
    if (bundle.has(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: bundle.get(url.pathname),
      });
    }
    if (url.pathname === "/c/omf-b") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>OMF-B Suite</title></head><body><main><div id="scroller" style="height: 460px; overflow-y: auto;"></div></main></body></html>`,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.goto(`${origin}/c/omf-b`);
  const out = await page.evaluate(async () => {
    const scroller = document.getElementById("scroller");
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");
    const run = async (inner) => {
      scroller.innerHTML = `<article data-testid="conversation-turn-1"><div data-message-author-role="assistant" data-message-id="b-1">${inner}</div></article>`;
      scroller.scrollTop = 0;
      const blocks = [];
      const res = await dyn.captureDynamicChatGPT(document, {
        collectAssets: true,
        allowDetailsExpansion: false,
        limits: { sampleMs: 15, waitMs: 500, timeMs: 6000, steps: 20 },
        async onPersistBlock(e) {
          blocks.push(e.block);
        },
      });
      return {
        coverage: res.coverage,
        diagnostics: res.diagnostics,
        blocks,
      };
    };

    return {
      // Positive Copy-code controls (1, 2, 3 levels nested + Copy-only toolbar)
      nested2Copy: await run(
        `<div class="code-box"><div class="hdr"><div class="sticky"><button type="button" aria-label="Copy">Copy</button></div></div><div class="body"><pre><code class="language-py">  a = 1\n    b = 2\n</code></pre></div></div>`,
      ),
      nested3Copy: await run(
        `<div class="code-box"><div class="hdr"><div class="sticky"><span class="wrap"><button type="button" aria-label="Copy code">Copy code</button></span></div></div><pre><code>x = 42</code></pre></div>`,
      ),
      toolbarCopyOnly: await run(
        `<div class="code-box"><div role="toolbar"><button type="button" aria-label="Copy code">Copy code</button></div><pre><code>ok()</code></pre></div>`,
      ),
      // Citations rendered as <button> or <a role="button">
      citationControls: await run(
        `<p>See <button type="button" data-citation data-href="https://example.org/paper">[1] Paper</button>, <a role="button" data-testid="webpage-citation-pill" href="https://example.org/doc">Doc [2]</a>, and <button type="button" data-citation>Local [3]</button> for details.</p>`,
      ),
      citationUnsafeHref: await run(
        `<p>Bad <button type="button" data-citation data-href="javascript:alert(1)">Unsafe [4]</button></p>`,
      ),
      // Negative controls: MUST remain incomplete
      toolbarWithMeaningful: await run(
        `<div class="code-box"><div role="toolbar"><button type="button" aria-label="Copy code">Copy code</button><button type="button">Export CSV</button></div><pre><code>ok()</code></pre></div>`,
      ),
      meaningfulButton: await run(
        `<p>Metric:</p><button type="button">Revenue: $1.2M</button>`,
      ),
      ambiguousCopyOutsideCode: await run(
        `<p>Instructions:</p><button type="button">Copy</button>`,
      ),
    };
  });

  // Positive Copy exclusions preserve exact whitespace & produce 0 warnings
  expect(
    out.nested2Copy.coverage,
    JSON.stringify(out.nested2Copy.diagnostics),
  ).toBe("unknown");
  expect(out.nested2Copy.diagnostics).toEqual([]);
  expect(JSON.stringify(out.nested2Copy.blocks)).toContain(
    "  a = 1\\n    b = 2\\n",
  );

  expect(
    out.nested3Copy.coverage,
    JSON.stringify(out.nested3Copy.diagnostics),
  ).toBe("unknown");
  expect(out.nested3Copy.diagnostics).toEqual([]);

  expect(
    out.toolbarCopyOnly.coverage,
    JSON.stringify(out.toolbarCopyOnly.diagnostics),
  ).toBe("unknown");
  expect(out.toolbarCopyOnly.diagnostics).toEqual([]);

  // Citations preserved with labels, safe destinations, ordering, and surrounding text
  expect(
    out.citationControls.coverage,
    JSON.stringify(out.citationControls.diagnostics),
  ).toBe("unknown");
  expect(out.citationControls.diagnostics).toEqual([]);
  const citJson = JSON.stringify(out.citationControls.blocks);
  expect(citJson).toContain(
    '{"type":"citation","label":"[1] Paper","href":"https://example.org/paper"}',
  );
  expect(citJson).toContain(
    '{"type":"citation","label":"Doc [2]","href":"https://example.org/doc"}',
  );
  expect(citJson).toContain('{"type":"citation","label":"Local [3]"}');

  // Unsafe citation destination omitted, label kept, unsafe-link -> incomplete
  expect(out.citationUnsafeHref.coverage).toBe("incomplete");
  expect(out.citationUnsafeHref.diagnostics.map((d) => d.code)).toContain(
    "unsafe-link",
  );
  expect(JSON.stringify(out.citationUnsafeHref.blocks)).toContain(
    '"label":"Unsafe [4]"',
  );
  expect(JSON.stringify(out.citationUnsafeHref.blocks)).not.toContain(
    "javascript:",
  );

  // Negative controls MUST stay incomplete
  expect(out.toolbarWithMeaningful.coverage).toBe("incomplete");
  expect(out.meaningfulButton.coverage).toBe("incomplete");
  expect(out.ambiguousCopyOutsideCode.coverage).toBe("incomplete");
});

test("M2-08D-OMF-C (D6 / OMF-AC-07–08): excludes positively identified thinking-only response containers without dropping mixed answers, genuine empty turns, or visual-only messages", async ({
  page,
}) => {
  await page.route(`${origin}/**`, (route) => {
    const url = new URL(route.request().url());
    if (bundle.has(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: bundle.get(url.pathname),
      });
    }
    if (url.pathname === "/c/omf-c") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>OMF-C Suite</title></head><body><main><div id="scroller" style="height: 460px; overflow-y: auto;"></div></main></body></html>`,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.goto(`${origin}/c/omf-c`);
  const out = await page.evaluate(async () => {
    const scroller = document.getElementById("scroller");
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");
    const run = async (html) => {
      scroller.innerHTML = html;
      scroller.scrollTop = 0;
      const blocks = [];
      const res = await dyn.captureDynamicChatGPT(document, {
        collectAssets: true,
        allowDetailsExpansion: false,
        limits: { sampleMs: 15, waitMs: 500, timeMs: 6000, steps: 20 },
        async onPersistBlock(e) {
          blocks.push(e.block);
        },
      });
      return {
        coverage: res.coverage,
        diagnostics: res.diagnostics,
        persistedCount: res.persistedCount,
        blocks,
      };
    };

    return {
      thinkingOnlySibling: await run(
        `<div data-virtualized-turn="true" data-turn-key="c-1">
          <div data-response-body data-message-id="c-think"><div data-testid="thought-summary">Hidden reasoning step</div></div>
          <div data-response-body data-message-id="c-ans"><p>Visible final answer.</p></div>
        </div>`,
      ),
      mixedThinkingAndAnswer: await run(
        `<div data-virtualized-turn="true" data-turn-key="c-2">
          <div data-response-body data-message-id="c-mix"><div data-testid="thought-summary">Hidden reasoning</div><p>Kept mixed answer.</p></div>
        </div>`,
      ),
      genuineEmptyStandalone: await run(
        `<div data-virtualized-turn="true" data-turn-key="c-3">
          <div data-response-body data-message-id="c-empty"><div>   </div></div>
        </div>`,
      ),
      svgOnlyMessage: await run(
        `<div data-virtualized-turn="true" data-turn-key="c-4">
          <div data-response-body data-message-id="c-svg"><svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/></svg></div>
        </div>`,
      ),
      multipleValidBodies: await run(
        `<div data-virtualized-turn="true" data-turn-key="c-5">
          <div data-response-body data-message-id="c-m1"><p>First valid body.</p></div>
          <div data-response-body data-message-id="c-m2"><p>Second valid body.</p></div>
        </div>`,
      ),
    };
  });

  // Thinking-only sibling wrapper is excluded -> 1 assistant message, 0 warnings, unknown coverage
  expect(
    out.thinkingOnlySibling.coverage,
    JSON.stringify(out.thinkingOnlySibling.diagnostics),
  ).toBe("unknown");
  expect(out.thinkingOnlySibling.diagnostics).toEqual([]);
  expect(out.thinkingOnlySibling.persistedCount).toBe(1);
  expect(JSON.stringify(out.thinkingOnlySibling.blocks)).toContain(
    "Visible final answer.",
  );
  expect(JSON.stringify(out.thinkingOnlySibling.blocks)).not.toContain(
    "Hidden reasoning",
  );

  // Mixed thinking + answer keeps answer and excludes thinking summary
  expect(out.mixedThinkingAndAnswer.coverage).toBe("unknown");
  expect(out.mixedThinkingAndAnswer.persistedCount).toBe(1);
  expect(JSON.stringify(out.mixedThinkingAndAnswer.blocks)).toContain(
    "Kept mixed answer.",
  );
  expect(JSON.stringify(out.mixedThinkingAndAnswer.blocks)).not.toContain(
    "Hidden reasoning",
  );

  // Genuine empty standalone message MUST stay incomplete
  expect(out.genuineEmptyStandalone.coverage).toBe("incomplete");
  expect(
    out.genuineEmptyStandalone.diagnostics.map((d) => d.message),
  ).toContain("A message has no supported accessible content.");

  // SVG-only message preserved cleanly
  expect(out.svgOnlyMessage.coverage).toBe("unknown");
  expect(out.svgOnlyMessage.persistedCount).toBe(1);

  // Multiple valid response bodies preserved in exact order
  expect(out.multipleValidBodies.coverage).toBe("unknown");
  expect(out.multipleValidBodies.persistedCount).toBe(2);
  expect(
    out.multipleValidBodies.blocks.map((b) => b.provenance.sourceId),
  ).toEqual(["c-m1", "c-m2"]);
});

test("M2-08D-OMF-D (D4 / OMF-AC-09–10): preserves definition-list structure and benign phrase wrappers while conservatively diagnosing ruby, q, bdo, ins, abbr[title], and unknown structural elements", async ({
  page,
}) => {
  await page.route(`${origin}/**`, (route) => {
    const url = new URL(route.request().url());
    if (bundle.has(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: bundle.get(url.pathname),
      });
    }
    if (url.pathname === "/c/omf-d") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>OMF-D Suite</title></head><body><main><div id="scroller" style="height: 460px; overflow-y: auto;"></div></main></body></html>`,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.goto(`${origin}/c/omf-d`);
  const out = await page.evaluate(async () => {
    const scroller = document.getElementById("scroller");
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");
    const run = async (inner) => {
      scroller.innerHTML = `<article data-testid="conversation-turn-1"><div data-message-author-role="assistant" data-message-id="d-1">${inner}</div></article>`;
      scroller.scrollTop = 0;
      const blocks = [];
      const res = await dyn.captureDynamicChatGPT(document, {
        collectAssets: true,
        allowDetailsExpansion: false,
        limits: { sampleMs: 15, waitMs: 500, timeMs: 6000, steps: 20 },
        async onPersistBlock(e) {
          blocks.push(e.block);
        },
      });
      return {
        coverage: res.coverage,
        diagnostics: res.diagnostics,
        blocks,
      };
    };

    return {
      benignPhraseAndBdi: await run(
        `<p>Press <kbd>Ctrl+C</kbd> on <mark lang="te" dir="ltr">తెలుగు</mark> and <bdi>مرحبا</bdi> with <small><code>fn()</code> and <a href="https://chatgpt.com/x">Link</a></small>.</p>`,
      ),
      defList: await run(
        `<dl><dt>Agent</dt><dd>Autonomous loop<dl><dt>Planner</dt><dd>Breaks goals</dd></dl></dd><dt>Tool</dt><dd>External action</dd></dl>`,
      ),
      rubyEl: await run(`<p><ruby>漢<rt>かん</rt></ruby></p>`),
      quoteEl: await run(`<p>She said <q>exact quote</q>.</p>`),
      bdoAndInsAndAbbrTitle: await run(
        `<p><bdo dir="rtl">abc</bdo> <ins>added</ins> <abbr title="Universal Document Model">UDM</abbr></p>`,
      ),
      unknownStructural: await run(
        `<p>Before <custom-card>CardText</custom-card> after.</p>`,
      ),
    };
  });

  // Benign phrase wrappers + <bdi> preserve exact Unicode, dir="auto", code, links -> unknown
  expect(out.benignPhraseAndBdi.coverage).toBe("unknown");
  expect(out.benignPhraseAndBdi.diagnostics.map((d) => d.code)).toEqual([
    "inline-wrapper-reduced",
  ]);
  const bJson = JSON.stringify(out.benignPhraseAndBdi.blocks);
  expect(bJson).toContain("తెలుగు");
  expect(bJson).toContain('"value":"مرحبا"');
  expect(bJson).toContain('"dir":"auto"');
  expect(bJson).toContain('"value":"fn()"');

  // Definition list represented structurally as UDM list (preserving term/definition boundaries & nested <dl>)
  expect(out.defList.coverage, JSON.stringify(out.defList.diagnostics)).toBe(
    "unknown",
  );
  const dlBlock = out.defList.blocks[0].children[0];
  expect(dlBlock.type).toBe("list");
  expect(dlBlock.items.length).toBe(2);
  expect(JSON.stringify(dlBlock)).not.toContain("AgentAutonomous");
  expect(JSON.stringify(dlBlock.items[0])).toContain("Planner");
  expect(JSON.stringify(dlBlock.items[0])).toContain("Breaks goals");
  expect(JSON.stringify(dlBlock.items[1])).toContain("Tool");
  expect(JSON.stringify(dlBlock.items[1])).toContain("External action");

  // Structural/semantic loss cases MUST remain conservatively incomplete (NOT non-omission)
  expect(out.rubyEl.coverage).toBe("incomplete");
  expect(out.rubyEl.diagnostics.map((d) => d.code)).toContain(
    "unsupported-content",
  );

  expect(out.quoteEl.coverage).toBe("incomplete");
  expect(out.quoteEl.diagnostics.map((d) => d.code)).toContain(
    "unsupported-content",
  );

  expect(out.bdoAndInsAndAbbrTitle.coverage).toBe("incomplete");
  expect(out.bdoAndInsAndAbbrTitle.diagnostics.map((d) => d.code)).toContain(
    "unsupported-content",
  );

  expect(out.unknownStructural.coverage).toBe("incomplete");
  expect(out.unknownStructural.diagnostics.map((d) => d.code)).toContain(
    "unsupported-content",
  );
});

test("M2-08D-OMF-E (D5 / OMF-AC-11–14): preserves failed visual alt/caption text, splits SVG rejection codes, and safely strips inert SVG animation without bypassing security", async ({
  page,
}) => {
  await page.route(`${origin}/**`, (route) => {
    const url = new URL(route.request().url());
    if (bundle.has(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: bundle.get(url.pathname),
      });
    }
    if (url.pathname === "/c/omf-e") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>OMF-E Suite</title></head><body><main><div id="scroller" style="height: 460px; overflow-y: auto;"></div></main></body></html>`,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.goto(`${origin}/c/omf-e`);
  const out = await page.evaluate(async () => {
    const scroller = document.getElementById("scroller");
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");
    const run = async (inner) => {
      scroller.innerHTML = `<article data-testid="conversation-turn-1"><div data-message-author-role="assistant" data-message-id="e-1">${inner}</div></article>`;
      scroller.scrollTop = 0;
      const blocks = [];
      const assets = [];
      const svgTexts = [];
      window.__omfExec = 0;
      const res = await dyn.captureDynamicChatGPT(document, {
        collectAssets: true,
        allowDetailsExpansion: false,
        limits: { sampleMs: 15, waitMs: 500, timeMs: 6000, steps: 20 },
        async onPersistBlock(e) {
          blocks.push(e.block);
          for (const a of e.assets) {
            assets.push(a.ref);
            if (a.blob.type === "image/svg+xml") {
              svgTexts.push(await a.blob.text());
            }
          }
        },
      });
      return {
        coverage: res.coverage,
        diagnostics: res.diagnostics,
        blocks,
        assets,
        svgTexts,
        liveAnimCount: scroller.querySelectorAll("animateTransform").length,
        executedDuringCapture: Boolean(window.__omfExec),
      };
    };

    const manyRects = Array.from(
      { length: 2055 },
      (_, i) => `<rect x="${i % 50}" y="0" width="1" height="1"/>`,
    ).join("");

    return {
      // Failed inline image with alt text -> preserves alt & avoids empty paragraph
      failedInlineImg: await run(
        `<p>Diagram: <img src="https://cdn.example.org/arch.png" alt="Agent Architecture"></p>`,
      ),
      // Failed block figure image with alt and caption -> preserves both
      failedBlockFigure: await run(
        `<figure><img src="https://cdn.example.org/plot.png" alt="Latency Plot"><figcaption>Figure 2: P95 latency</figcaption></figure>`,
      ),
      // Malicious SVG -> asset-svg-active-or-external
      maliciousSvg: await run(
        `<svg width="20" height="20"><script>window.__omfExec=1</script><rect width="10" height="10"/></svg>`,
      ),
      // Malicious handler nested inside <animate> MUST NOT be bypassed by animation stripping!
      maliciousAnimateSvg: await run(
        `<svg width="20" height="20"><circle cx="10" cy="10" r="6"><animate attributeName="r" begin="indefinite" onbegin="window.__omfExec=1" from="4" to="8"/></circle></svg>`,
      ),
      // Unsupported <style>/<foreignObject> -> asset-svg-unsupported-feature
      unsupportedFeatureSvg: await run(
        `<svg width="40" height="40"><style>.n{fill:red}</style><rect width="20" height="20"/></svg>`,
      ),
      // Over-budget >2048 nodes -> asset-svg-over-budget
      overBudgetSvg: await run(
        `<svg width="100" height="100" viewBox="0 0 100 100">${manyRects}</svg>`,
      ),
      // Safe inert animation with meaningful static shape -> static SVG preserved + disclosed as asset-svg-animation-stripped (unknown)
      safeAnimatedSvg: await run(
        `<svg width="40" height="40" viewBox="0 0 40 40"><circle cx="20" cy="20" r="12"><animateTransform attributeName="transform" type="rotate" from="0 20 20" to="360 20 20" dur="2s"/></circle></svg>`,
      ),
      // Animation-only SVG with NO static graphic shape -> rejected conservatively
      animationOnlyNoStaticSvg: await run(
        `<svg width="20" height="20"><animate attributeName="opacity" from="0" to="1"/></svg>`,
      ),
      svgExecuted: Boolean(window.__omfExec),
    };
  });

  // Failed inline image preserves alt text and stays incomplete
  expect(out.failedInlineImg.coverage).toBe("incomplete");
  expect(out.failedInlineImg.diagnostics.map((d) => d.code)).toContain(
    "asset-cross-origin-inaccessible",
  );
  expect(JSON.stringify(out.failedInlineImg.blocks)).toContain(
    "Agent Architecture",
  );

  // Failed block figure preserves alt and caption and stays incomplete
  expect(out.failedBlockFigure.coverage).toBe("incomplete");
  expect(JSON.stringify(out.failedBlockFigure.blocks)).toContain(
    "Latency Plot",
  );
  expect(JSON.stringify(out.failedBlockFigure.blocks)).toContain(
    "Figure 2: P95 latency",
  );

  // Typed SVG rejection codes
  expect(out.maliciousSvg.coverage).toBe("incomplete");
  expect(out.maliciousSvg.diagnostics.map((d) => d.code)).toContain(
    "asset-svg-active-or-external",
  );
  expect(out.maliciousAnimateSvg.coverage).toBe("incomplete");
  expect(out.maliciousAnimateSvg.diagnostics.map((d) => d.code)).toContain(
    "asset-svg-active-or-external",
  );
  expect(out.unsupportedFeatureSvg.coverage).toBe("incomplete");
  expect(out.unsupportedFeatureSvg.diagnostics.map((d) => d.code)).toContain(
    "asset-svg-unsupported-feature",
  );
  expect(out.overBudgetSvg.coverage).toBe("incomplete");
  expect(out.overBudgetSvg.diagnostics.map((d) => d.code)).toContain(
    "asset-svg-over-budget",
  );

  // Safe static animation fallback (IMG-13) preserves valid static SVG & discloses stripping without mutating live DOM
  expect(out.safeAnimatedSvg.coverage).toBe("unknown");
  expect(out.safeAnimatedSvg.assets.length).toBe(1);
  expect(out.safeAnimatedSvg.diagnostics.map((d) => d.code)).toEqual([
    "asset-svg-animation-stripped",
  ]);
  expect(out.safeAnimatedSvg.svgTexts[0]).toContain("<circle");
  expect(out.safeAnimatedSvg.svgTexts[0]).not.toContain("animateTransform");
  expect(out.safeAnimatedSvg.liveAnimCount).toBe(1);

  // Animation-only SVG with no static geometry rejected conservatively
  expect(out.animationOnlyNoStaticSvg.coverage).toBe("incomplete");
  expect(out.animationOnlyNoStaticSvg.assets.length).toBe(0);
  expect(out.maliciousSvg.executedDuringCapture).toBe(false);
  expect(out.maliciousAnimateSvg.executedDuringCapture).toBe(false);
  expect(out.svgExecuted).toBe(false);
});

test("M2-08D-OMF-H01 (H01 / HARDEN-01–04): visual-specific diagnostic recovery rejects disappearance, replacement, reordering, insertion, and ambiguity while preserving genuine recovery", async ({
  page,
}) => {
  const PNG_A = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  const PNG_B = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
    "base64",
  );
  const calls = new Map();

  await page.route(`${origin}/**`, (route) => {
    const url = new URL(route.request().url());
    if (bundle.has(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: bundle.get(url.pathname),
      });
    }
    if (url.pathname === "/c/omf-h01") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>OMF-H01 Suite</title></head><body><main><div id="scroller" style="height: 460px; overflow-y: auto;"></div></main></body></html>`,
      });
    }
    if (url.pathname === "/ok-a.png") {
      return route.fulfill({
        status: 200,
        contentType: "image/png",
        body: PNG_A,
      });
    }
    if (url.pathname === "/ok-c.png") {
      return route.fulfill({
        status: 200,
        contentType: "image/png",
        body: PNG_B,
      });
    }
    if (url.pathname === "/perm-fail.png") {
      return route.fulfill({ status: 404, body: "Permanent 404" });
    }
    if (url.pathname.startsWith("/flaky-")) {
      const n = (calls.get(url.pathname) ?? 0) + 1;
      calls.set(url.pathname, n);
      // 1 = browser img load (200), 2 = first AssetCollector fetch (503), 3+ = recovery (200)
      if (n === 2) {
        return route.fulfill({ status: 503, body: "Transient 503" });
      }
      return route.fulfill({
        status: 200,
        contentType: "image/png",
        body: url.pathname.includes("b") ? PNG_B : PNG_A,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.goto(`${origin}/c/omf-h01`);
  const out = await page.evaluate(async () => {
    const scroller = document.getElementById("scroller");
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");

    const runScenario = async (initialInner, onFirstScroll) => {
      scroller.innerHTML =
        `<article data-testid="conversation-turn-1" style="min-height: 240px;"><div data-message-author-role="user" data-message-id="h1-u"><p>Prompt</p></div></article>` +
        `<article data-testid="conversation-turn-2" style="min-height: 260px;"><div data-message-author-role="assistant" data-message-id="h1-a" id="h1-target">${initialInner}</div></article>` +
        `<div style="height: 700px;"></div>`;
      // Wait for initial images to finish loading so img.complete is true before obs 1
      await Promise.all(
        [...scroller.querySelectorAll("img")].map(
          (img) =>
            img.complete ||
            new Promise((r) => {
              img.onload = r;
              img.onerror = r;
            }),
        ),
      );
      scroller.scrollTop = 0;
      let fired = false;
      const listener = () => {
        if (!fired && scroller.scrollTop > 0) {
          fired = true;
          onFirstScroll(document.getElementById("h1-target"));
        }
      };
      scroller.addEventListener("scroll", listener);
      let persistedAssets = 0;
      const res = await dyn.captureDynamicChatGPT(document, {
        collectAssets: true,
        allowDetailsExpansion: false,
        limits: { sampleMs: 20, waitMs: 600, timeMs: 8000, steps: 60 },
        async onPersistBlock(e) {
          persistedAssets += e.assets.length;
        },
      });
      scroller.removeEventListener("scroll", listener);
      return {
        reason: res.reason,
        coverage: res.coverage,
        codes: res.diagnostics.map((d) => d.code),
        persistedAssets,
      };
    };

    // 1. Disappearing failed visual B while visual A remains resolved -> MUST stay incomplete!
    const disappearFailed = await runScenario(
      `<img src="/ok-a.png" alt="Visual A"><img src="/perm-fail.png" alt="Visual B">`,
      (el) => {
        el.innerHTML = `<img src="/ok-a.png" alt="Visual A">`;
      },
    );

    // 2. Failed visual B replaced by a DIFFERENT successful visual C -> MUST stay incomplete!
    const replacedVisual = await runScenario(
      `<img src="/ok-a.png" alt="Visual A"><img src="/perm-fail.png" alt="Visual B">`,
      (el) => {
        el.innerHTML = `<img src="/ok-a.png" alt="Visual A"><img src="/ok-c.png" alt="Visual C">`;
      },
    );

    // 3. Visuals reorder between observations while B recovers -> MUST stay incomplete!
    const reorderedVisuals = await runScenario(
      `<img src="/ok-a.png" alt="Visual A"><img src="/flaky-reorder-b.png" alt="Visual B">`,
      (el) => {
        el.innerHTML = `<img src="/flaky-reorder-b.png" alt="Visual B"><img src="/ok-a.png" alt="Visual A">`;
      },
    );

    // 4. Additional successful visual C inserted -> MUST stay incomplete!
    const insertedVisual = await runScenario(
      `<img src="/ok-a.png" alt="Visual A"><img src="/flaky-insert-b.png" alt="Visual B">`,
      (el) => {
        el.innerHTML = `<img src="/ok-a.png" alt="Visual A"><img src="/ok-c.png" alt="Visual C"><img src="/flaky-insert-b.png" alt="Visual B">`;
      },
    );

    // 5. Multiple visuals share same diagnostic code and BOTH genuinely recover -> clears omission!
    const multiBothRecover = await runScenario(
      `<img src="/flaky-m1-a.png" alt="Chart 1"><img src="/flaky-m2-b.png" alt="Chart 2">`,
      (el) => {
        el.setAttribute("data-hydrated", "1");
      },
    );

    // 6. One of multiple failed visuals recovers while another remains unresolved -> MUST stay incomplete!
    const multiOneRemainsFailed = await runScenario(
      `<img src="/flaky-part-a.png" alt="Chart 1"><img src="/perm-fail.png" alt="Chart 2">`,
      (el) => {
        el.setAttribute("data-hydrated", "1");
      },
    );

    // 7. Repeated identical visuals create ambiguous correspondence -> MUST stay incomplete!
    const ambiguousIdentical = await runScenario(
      `<img src="/flaky-dup-a.png" alt="Same"><img src="/flaky-dup-a.png" alt="Same">`,
      (el) => {
        el.setAttribute("data-hydrated", "1");
      },
    );

    // 8. Genuine single failed visual recovers in same message (OMA-09b parity) -> clears omission!
    const genuineSingleRecover = await runScenario(
      `<img src="/ok-a.png" alt="Visual A"><img src="/flaky-gen-b.png" alt="Visual B">`,
      (el) => {
        el.setAttribute("data-hydrated", "1");
      },
    );

    // 9. Permanent failure stays incomplete
    const permanentFail = await runScenario(
      `<img src="/perm-fail.png" alt="Broken">`,
      () => {},
    );

    return {
      disappearFailed,
      replacedVisual,
      reorderedVisuals,
      insertedVisual,
      multiBothRecover,
      multiOneRemainsFailed,
      ambiguousIdentical,
      genuineSingleRecover,
      permanentFail,
    };
  });

  // HARDEN-01: Disappearing failed visual MUST NOT clear omission
  expect(out.disappearFailed.coverage).toBe("incomplete");
  expect(out.disappearFailed.codes).toContain("asset-inaccessible");

  // HARDEN-02: Replacement, reordering, insertion, and ambiguous identical visuals MUST NOT clear omission
  expect(out.replacedVisual.coverage).toBe("incomplete");
  expect(out.replacedVisual.codes).toContain("asset-inaccessible");

  expect(out.reorderedVisuals.coverage).toBe("incomplete");
  expect(out.reorderedVisuals.codes).toContain("asset-inaccessible");

  expect(out.insertedVisual.coverage).toBe("incomplete");
  expect(out.insertedVisual.codes).toContain("asset-inaccessible");

  expect(out.ambiguousIdentical.coverage).toBe("incomplete");
  expect(out.ambiguousIdentical.codes).toContain("asset-inaccessible");

  // HARDEN-03: Genuine verified recovery of affected visual(s) clears stale omission
  expect(
    out.genuineSingleRecover.coverage,
    JSON.stringify(out.genuineSingleRecover),
  ).toBe("unknown");
  expect(out.genuineSingleRecover.codes).toEqual([]);
  expect(out.genuineSingleRecover.persistedAssets).toBe(2);

  expect(
    out.multiBothRecover.coverage,
    JSON.stringify(out.multiBothRecover),
  ).toBe("unknown");
  expect(out.multiBothRecover.codes).toEqual([]);
  expect(out.multiBothRecover.persistedAssets).toBe(2);

  // HARDEN-04: One recovered + one still failed MUST stay incomplete; permanent failure stays incomplete
  expect(out.multiOneRemainsFailed.coverage).toBe("incomplete");
  expect(out.multiOneRemainsFailed.codes).toContain("asset-inaccessible");
  expect(out.permanentFail.coverage).toBe("incomplete");
  expect(out.permanentFail.codes).toContain("asset-inaccessible");
});

test("M2-08D-OMF-H02 (H02 / HARDEN-05–06): empty-message recovery requires meaningful source content, rejecting empty containers/fallbacks while preserving text, math, image, and whitespace-sensitive code recovery", async ({
  page,
}) => {
  const PNG_OK = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );

  await page.route(`${origin}/**`, (route) => {
    const url = new URL(route.request().url());
    if (bundle.has(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: bundle.get(url.pathname),
      });
    }
    if (url.pathname === "/c/omf-h02") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>OMF-H02 Suite</title></head><body><main><div id="scroller" style="height: 460px; overflow-y: auto;"></div></main></body></html>`,
      });
    }
    if (url.pathname === "/h02-ok.png") {
      return route.fulfill({
        status: 200,
        contentType: "image/png",
        body: PNG_OK,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.goto(`${origin}/c/omf-h02`);
  const out = await page.evaluate(async () => {
    const scroller = document.getElementById("scroller");
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");

    const runHydration = async (hydratedHtml) => {
      scroller.innerHTML =
        `<article data-testid="conversation-turn-1" style="min-height: 240px;"><div data-message-author-role="user" data-message-id="h2-u"><p>Prompt</p></div></article>` +
        `<article data-testid="conversation-turn-2" style="min-height: 260px;"><div data-message-author-role="assistant" data-message-id="h2-a" id="h2-target"><div></div></div></article>` +
        `<div style="height: 700px;"></div>`;
      scroller.scrollTop = 0;
      let fired = false;
      const listener = () => {
        if (!fired && scroller.scrollTop > 0) {
          fired = true;
          document.getElementById("h2-target").innerHTML = hydratedHtml;
        }
      };
      scroller.addEventListener("scroll", listener);
      const blocks = [];
      let assets = 0;
      const res = await dyn.captureDynamicChatGPT(document, {
        collectAssets: true,
        allowDetailsExpansion: false,
        limits: { sampleMs: 20, waitMs: 600, timeMs: 8000, steps: 60 },
        async onPersistBlock(e) {
          blocks.push(e.block);
          assets += e.assets.length;
        },
      });
      scroller.removeEventListener("scroll", listener);
      return {
        coverage: res.coverage,
        diagnostics: res.diagnostics,
        blocks,
        assets,
      };
    };

    return {
      emptyParagraph: await runHydration(`<p></p>`),
      whitespaceParagraph: await runHydration(`<p>   \n\t  </p>`),
      emptyNestedContainers: await runHydration(
        `<blockquote><div><p>   </p></div></blockquote>`,
      ),
      generatedFallbackOnly: await runHydration(
        `<p><img src="https://cdn.example.org/missing.png" alt="Missing"></p>`,
      ),
      meaningfulText: await runHydration(`<p>Recovered తెలుగు &amp; مرحبا.</p>`),
      validImage: await runHydration(`<img src="/h02-ok.png" alt="Valid">`),
      validMath: await runHydration(
        `<p><span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">E=mc^2</annotation></semantics></math></span></span></p>`,
      ),
      whitespaceCode: await runHydration(`<pre><code>   \n</code></pre>`),
      mixedRealAndOmitted: await runHydration(
        `<p>Kept text</p><button type="button">Important action</button>`,
      ),
    };
  });

  const hasEmptyMsgDiag = (r) =>
    r.diagnostics.some(
      (d) =>
        d.code === "unsupported-content" &&
        d.message === "A message has no supported accessible content.",
    );

  // HARDEN-05: Empty/whitespace/nested-empty/generated-fallback-only MUST NOT clear empty-message omission
  expect(out.emptyParagraph.coverage).toBe("incomplete");
  expect(hasEmptyMsgDiag(out.emptyParagraph)).toBe(true);

  expect(out.whitespaceParagraph.coverage).toBe("incomplete");
  expect(hasEmptyMsgDiag(out.whitespaceParagraph)).toBe(true);

  expect(out.emptyNestedContainers.coverage).toBe("incomplete");
  expect(hasEmptyMsgDiag(out.emptyNestedContainers)).toBe(true);

  expect(out.generatedFallbackOnly.coverage).toBe("incomplete");
  expect(hasEmptyMsgDiag(out.generatedFallbackOnly)).toBe(true);

  // HARDEN-06: Genuine text, image, math, and whitespace-sensitive code clear empty-message omission cleanly
  expect(out.meaningfulText.coverage).toBe("unknown");
  expect(out.meaningfulText.diagnostics).toEqual([]);

  expect(out.validImage.coverage).toBe("unknown");
  expect(out.validImage.diagnostics).toEqual([]);
  expect(out.validImage.assets).toBe(1);

  expect(out.validMath.coverage).toBe("unknown");
  expect(out.validMath.diagnostics).toEqual([]);

  expect(out.whitespaceCode.coverage).toBe("unknown");
  expect(out.whitespaceCode.diagnostics).toEqual([]);
  expect(JSON.stringify(out.whitespaceCode.blocks[1])).toContain("   \\n");

  // Mixed recovered text + genuine omission: empty-message diag clears, button omission stays incomplete
  expect(out.mixedRealAndOmitted.coverage).toBe("incomplete");
  expect(hasEmptyMsgDiag(out.mixedRealAndOmitted)).toBe(false);
  expect(out.mixedRealAndOmitted.diagnostics.map((d) => d.code)).toContain(
    "unsupported-content",
  );
});

test("M2-08D-OMF-H03 (H03 / HARDEN-07–09): rejects hidden-until-animated and materially animation-dependent SVGs while keeping safe static fallbacks and sanitizer non-bypass", async ({
  page,
}) => {
  await page.route(`${origin}/**`, (route) => {
    const url = new URL(route.request().url());
    if (bundle.has(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: bundle.get(url.pathname),
      });
    }
    if (url.pathname === "/c/omf-h03") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>OMF-H03 Suite</title></head><body><main><div id="scroller" style="height: 460px; overflow-y: auto;"></div></main></body></html>`,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.goto(`${origin}/c/omf-h03`);
  const out = await page.evaluate(async () => {
    const scroller = document.getElementById("scroller");
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");
    const run = async (svgHtml) => {
      scroller.innerHTML = `<article data-testid="conversation-turn-1"><div data-message-author-role="assistant" data-message-id="h3-1">${svgHtml}</div></article>`;
      scroller.scrollTop = 0;
      const svgTexts = [];
      let assets = 0;
      window.__h03Exec = 0;
      const res = await dyn.captureDynamicChatGPT(document, {
        collectAssets: true,
        allowDetailsExpansion: false,
        limits: { sampleMs: 15, waitMs: 500, timeMs: 6000, steps: 20 },
        async onPersistBlock(e) {
          assets += e.assets.length;
          for (const a of e.assets) {
            if (a.blob.type === "image/svg+xml") {
              svgTexts.push(await a.blob.text());
            }
          }
        },
      });
      return {
        coverage: res.coverage,
        codes: res.diagnostics.map((d) => d.code),
        assets,
        svgTexts,
        executed: Boolean(window.__h03Exec),
      };
    };

    const manyAnims = Array.from(
      { length: 2055 },
      () =>
        `<animateTransform attributeName="transform" type="rotate" from="0" to="360"/>`,
    ).join("");

    return {
      validStaticSvg: await run(
        `<svg width="32" height="32" viewBox="0 0 32 32"><circle cx="16" cy="16" r="10"/></svg>`,
      ),
      safeDecorativeAnim: await run(
        `<svg width="40" height="40" viewBox="0 0 40 40"><circle cx="20" cy="20" r="12"><animateTransform attributeName="transform" type="rotate" from="0 20 20" to="360 20 20" dur="2s"/></circle></svg>`,
      ),
      animOnlyNoStatic: await run(
        `<svg width="20" height="20"><animate attributeName="opacity" from="0" to="1"/></svg>`,
      ),
      hiddenOpacityZero: await run(
        `<svg width="40" height="40"><rect opacity="0" width="20" height="20"><animate attributeName="opacity" to="1"/></rect></svg>`,
      ),
      hiddenAncestorDisplayNone: await run(
        `<svg width="40" height="40"><g display="none"><rect width="20" height="20"/><set attributeName="display" to="inline"/></g></svg>`,
      ),
      hiddenVisibility: await run(
        `<svg width="40" height="40"><circle cx="15" cy="15" r="10" visibility="hidden"><set attributeName="visibility" to="visible"/></circle></svg>`,
      ),
      hiddenStyleOpacity: await run(
        `<svg width="40" height="40"><rect width="20" height="20" style="opacity: 0"><animate attributeName="opacity" to="1"/></rect></svg>`,
      ),
      animDependentChart: await run(
        `<svg width="120" height="40"><rect width="0" height="20"><animate attributeName="width" from="0" to="100"/></rect></svg>`,
      ),
      staticWithHiddenAnimLabel: await run(
        `<svg width="120" height="40"><rect width="80" height="30"/><text x="5" y="20" opacity="0">Revenue: $5M<animate attributeName="opacity" to="1"/></text></svg>`,
      ),
      maliciousHandlerInAnim: await run(
        `<svg width="20" height="20"><circle cx="10" cy="10" r="6"><animate attributeName="r" begin="indefinite" onbegin="window.__h03Exec=1" from="4" to="8"/></circle></svg>`,
      ),
      externalRefInAnim: await run(
        `<svg width="20" height="20"><circle cx="10" cy="10" r="6"><animate href="https://evil.example/track" attributeName="r" from="4" to="8"/></circle></svg>`,
      ),
      unsupportedStyleTag: await run(
        `<svg width="30" height="30"><style>.c{fill:red}</style><circle cx="15" cy="15" r="10"/></svg>`,
      ),
      overBudgetPreStrip: await run(
        `<svg width="40" height="40"><circle cx="20" cy="20" r="10">${manyAnims}</circle></svg>`,
      ),
    };
  });

  // Valid static SVG -> 0 warnings, unknown coverage
  expect(out.validStaticSvg.coverage).toBe("unknown");
  expect(out.validStaticSvg.codes).toEqual([]);
  expect(out.validStaticSvg.assets).toBe(1);
  expect(out.validStaticSvg.svgTexts[0]).toContain("<circle");

  // HARDEN-08: Safe decorative animation fallback preserves visible static SVG
  expect(out.safeDecorativeAnim.coverage).toBe("unknown");
  expect(out.safeDecorativeAnim.codes).toEqual([
    "asset-svg-animation-stripped",
  ]);
  expect(out.safeDecorativeAnim.assets).toBe(1);
  expect(out.safeDecorativeAnim.svgTexts[0]).toContain("<circle");
  expect(out.safeDecorativeAnim.svgTexts[0]).not.toContain("animateTransform");

  // HARDEN-07: Hidden-until-animated and materially animation-dependent SVGs MUST be rejected (NOT asset-svg-animation-stripped)
  for (const key of [
    "animOnlyNoStatic",
    "hiddenOpacityZero",
    "hiddenAncestorDisplayNone",
    "hiddenVisibility",
    "hiddenStyleOpacity",
    "animDependentChart",
    "staticWithHiddenAnimLabel",
  ]) {
    expect(out[key].coverage, key).toBe("incomplete");
    expect(out[key].assets, key).toBe(0);
    expect(out[key].codes, key).toContain("asset-svg-unsupported-feature");
    expect(out[key].codes, key).not.toContain("asset-svg-animation-stripped");
  }

  // HARDEN-09: Security, unsupported features, and pre-strip resource limits cannot be bypassed
  expect(out.maliciousHandlerInAnim.coverage).toBe("incomplete");
  expect(out.maliciousHandlerInAnim.codes).toContain(
    "asset-svg-active-or-external",
  );
  expect(out.maliciousHandlerInAnim.executed).toBe(false);

  expect(out.externalRefInAnim.coverage).toBe("incomplete");
  expect(out.externalRefInAnim.codes).toContain("asset-svg-active-or-external");

  expect(out.unsupportedStyleTag.coverage).toBe("incomplete");
  expect(out.unsupportedStyleTag.codes).toContain(
    "asset-svg-unsupported-feature",
  );

  expect(out.overBudgetPreStrip.coverage).toBe("incomplete");
  expect(out.overBudgetPreStrip.codes).toContain("asset-svg-over-budget");
  expect(out.overBudgetPreStrip.assets).toBe(0);
});

test("M2-08D-OMF-H05 (H05 / HARDEN-12–13): directly measures bounded diagnostic retention and nonzero retained-blob release across recurring warnings, distinct omissions, cancellation, incomplete gap, and fatal conflict", async ({
  page,
}) => {
  await page.route(`${origin}/**`, (route) => {
    const url = new URL(route.request().url());
    if (bundle.has(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: bundle.get(url.pathname),
      });
    }
    if (url.pathname === "/c/omf-h05") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>OMF-H05 Suite</title></head><body><main><div id="scroller" style="height: 460px; overflow-y: auto;"></div></main></body></html>`,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.goto(`${origin}/c/omf-h05`);
  const metrics = await page.evaluate(async () => {
    const scroller = document.getElementById("scroller");
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");

    const summarize = (res) => ({
      reason: res.reason,
      coverage: res.coverage,
      observedCount: res.observedCount,
      acknowledgedCount: res.persistedCount,
      peakRetainedBlocks: res.peakRetainedBlocks,
      peakRetainedBlobs: res.peakRetainedBlobs,
      peakRetainedRecordDiagnostics:
        res.traversalMetrics.peakRetainedRecordDiagnostics,
      acknowledgedDiagnosticCount:
        res.traversalMetrics.acknowledgedDiagnosticCount,
      jobDiagnosticCount: res.diagnostics.length,
      finalRetainedBlobs: res.traversalMetrics.finalRetainedBlobs,
      finalRetainedRecordDiagnostics:
        res.traversalMetrics.finalRetainedRecordDiagnostics,
      serializedBytes: res.totalSerializedBytes,
      elapsedMs: res.traversalMetrics.elapsedMs,
      codes: res.diagnostics.map((d) => d.code),
    });

    // 1. Long 60-msg conversation with recurring identical warning (<kbd>) in every assistant turn
    scroller.innerHTML = Array.from({ length: 60 }, (_, i) =>
      i % 2 === 0
        ? `<article data-testid="conversation-turn-${i + 1}" style="min-height: 120px;"><div data-message-author-role="user" data-message-id="rec-u-${i}"><p>Question ${i}</p></div></article>`
        : `<article data-testid="conversation-turn-${i + 1}" style="min-height: 120px;"><div data-message-author-role="assistant" data-message-id="rec-a-${i}"><p>Press <kbd>Ctrl+C</kbd> in step ${i}.</p></div></article>`,
    ).join("");
    scroller.scrollTop = 0;
    const recurringRes = await dyn.captureDynamicChatGPT(document, {
      collectAssets: true,
      allowDetailsExpansion: false,
      limits: { sampleMs: 15, waitMs: 500, timeMs: 12_000, steps: 200 },
      async onPersistBlock() {},
    });

    // 2. Long 40-msg conversation with genuine distinct omission warnings across turns
    scroller.innerHTML = Array.from({ length: 40 }, (_, i) => {
      const extra =
        i % 3 === 0
          ? `<svg width="20" height="20"><style>.s{fill:red}</style><circle cx="10" cy="10" r="6"/></svg>`
          : i % 3 === 1
            ? `<img src="https://cdn.example.org/img-${i}.png" alt="Plot ${i}">`
            : `<button type="button">Action ${i}</button>`;
      return `<article data-testid="conversation-turn-${i + 1}" style="min-height: 120px;"><div data-message-author-role="assistant" data-message-id="dist-${i}"><p>Turn ${i}</p>${extra}</div></article>`;
    }).join("");
    scroller.scrollTop = 0;
    const distinctRes = await dyn.captureDynamicChatGPT(document, {
      collectAssets: true,
      allowDetailsExpansion: false,
      limits: { sampleMs: 15, waitMs: 500, timeMs: 12_000, steps: 200 },
      async onPersistBlock() {},
    });

    // 3. Cancellation while at least one retained SVG blob exists (before initial confirmation flushes it)
    scroller.innerHTML =
      `<article data-testid="conversation-turn-1" style="min-height: 260px;"><div data-message-author-role="assistant" data-message-id="can-1"><svg width="32" height="32"><circle cx="16" cy="16" r="10"/></svg></div></article>` +
      `<article data-testid="conversation-turn-2" style="min-height: 260px;"><div data-message-author-role="assistant" data-message-id="can-2"><svg width="32" height="32"><rect width="20" height="20"/></svg></div></article>` +
      `<div style="height: 1200px;"></div>`;
    scroller.scrollTop = 0;
    const cancelCtrl = new AbortController();
    const onCancelScroll = () => {
      if (scroller.scrollTop > 0 && !cancelCtrl.signal.aborted) {
        cancelCtrl.abort();
      }
    };
    scroller.addEventListener("scroll", onCancelScroll);
    const cancelRes = await dyn.captureDynamicChatGPT(document, {
      collectAssets: true,
      allowDetailsExpansion: false,
      signal: cancelCtrl.signal,
      limits: { sampleMs: 15, waitMs: 500, timeMs: 6000, steps: 40 },
      async onPersistBlock() {},
    });
    scroller.removeEventListener("scroll", onCancelScroll);

    // 4. Incomplete capture (window-gap) while retained SVG blob exists
    scroller.innerHTML = `<div id="h05-gap-list"></div><div style="height: 1800px;"></div>`;
    const gapList = document.getElementById("h05-gap-list");
    const makeSvgTurn = (n) =>
      `<article data-testid="conversation-turn-${n}" style="min-height: 220px;"><div data-message-author-role="assistant" data-message-id="gap-${n}"><p>Turn ${n}</p><svg width="32" height="32"><circle cx="${n}" cy="16" r="8"/></svg></div></article>`;
    gapList.innerHTML = [1, 2, 3, 4].map(makeSvgTurn).join("");
    scroller.scrollTop = 0;
    let gapJumped = false;
    const onGapScroll = () => {
      if (!gapJumped && scroller.scrollTop >= 400) {
        gapJumped = true;
        gapList.innerHTML = [8, 9].map(makeSvgTurn).join("");
      }
    };
    scroller.addEventListener("scroll", onGapScroll);
    const gapRes = await dyn.captureDynamicChatGPT(document, {
      collectAssets: true,
      allowDetailsExpansion: false,
      limits: { sampleMs: 15, waitMs: 500, timeMs: 8000, steps: 60 },
      async onPersistBlock() {},
    });
    scroller.removeEventListener("scroll", onGapScroll);

    // 5. Fatal ordering conflict while retained SVG blob exists
    scroller.innerHTML =
      makeSvgTurn(1) +
      makeSvgTurn(2) +
      makeSvgTurn(3) +
      makeSvgTurn(4) +
      makeSvgTurn(5) +
      makeSvgTurn(6) +
      `<div style="height: 1400px;"></div>`;
    scroller.scrollTop = 0;
    let conflictMutated = false;
    const conflictRes = await dyn.captureDynamicChatGPT(document, {
      collectAssets: true,
      allowDetailsExpansion: false,
      limits: { sampleMs: 15, waitMs: 500, timeMs: 8000, steps: 60 },
      async onPersistBlock(e) {
        if (!conflictMutated && e.block.provenance.sourceId === "gap-1") {
          conflictMutated = true;
          const first = scroller.querySelector('[data-message-id="gap-1"] p');
          if (first) first.textContent = "MUTATED AFTER ACK";
        }
      },
    });

    return {
      recurring: summarize(recurringRes),
      distinct: summarize(distinctRes),
      cancel: summarize(cancelRes),
      gap: summarize(gapRes),
      conflict: summarize(conflictRes),
    };
  });

  console.log("M2-08D-OMF-H05_METRICS", JSON.stringify(metrics));

  // Recurring identical warnings: deduplicated & bounded
  expect(metrics.recurring.observedCount).toBe(60);
  expect(metrics.recurring.acknowledgedCount).toBe(60);
  expect(metrics.recurring.peakRetainedBlocks).toBeLessThanOrEqual(8);
  expect(metrics.recurring.peakRetainedRecordDiagnostics).toBeLessThanOrEqual(
    8,
  );
  expect(metrics.recurring.acknowledgedDiagnosticCount).toBe(1);
  expect(metrics.recurring.finalRetainedRecordDiagnostics).toBe(0);
  expect(metrics.recurring.finalRetainedBlobs).toBe(0);

  // Distinct genuine omissions: all 3 omission categories preserved, bounded peak, 0 final retained
  expect(metrics.distinct.coverage).toBe("incomplete");
  expect(metrics.distinct.observedCount).toBe(40);
  expect(metrics.distinct.acknowledgedCount).toBe(40);
  expect(metrics.distinct.codes).toEqual(
    expect.arrayContaining([
      "asset-svg-unsupported-feature",
      "asset-cross-origin-inaccessible",
      "unsupported-content",
    ]),
  );
  expect(metrics.distinct.finalRetainedRecordDiagnostics).toBe(0);
  expect(metrics.distinct.finalRetainedBlobs).toBe(0);

  // Nonzero pre-cleanup retained blobs MUST be released to 0 on cancel, window-gap, and fatal conflict!
  expect(metrics.cancel.reason).toBe("cancelled");
  expect(metrics.cancel.peakRetainedBlobs).toBeGreaterThanOrEqual(1);
  expect(metrics.cancel.finalRetainedBlobs).toBe(0);
  expect(metrics.cancel.finalRetainedRecordDiagnostics).toBe(0);

  expect(metrics.gap.reason).toBe("window-gap");
  expect(metrics.gap.peakRetainedBlobs).toBeGreaterThanOrEqual(1);
  expect(metrics.gap.finalRetainedBlobs).toBe(0);
  expect(metrics.gap.finalRetainedRecordDiagnostics).toBe(0);

  expect(metrics.conflict.reason).toBe("ordering-conflict");
  expect(metrics.conflict.peakRetainedBlobs).toBeGreaterThanOrEqual(1);
  expect(metrics.conflict.finalRetainedBlobs).toBe(0);
  expect(metrics.conflict.finalRetainedRecordDiagnostics).toBe(0);
});

test("M4-01E (E-AC-05–12): excludes confirmed h4[data-final-response] interface headings while preserving authored headings, genuine final-response containers, multi-message turns, and strict missing-identity/duplicate rejection", async ({
  page,
}) => {
  const pngDataUrl =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

  const positiveHtml = `
    <style>.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;}</style>
    <div data-virtualized-turn="true">
      <div data-turn-key="tk-1">
        <div data-content-search-turn-key="cstk-1">
          <div data-accepted-prompt-id="u-1" data-chatgpt-search-message-ids="u-search-1">
            <div data-content-search-unit-key="u-unit-1">
              <div data-user-message-bubble="true" data-user-message-has-prompt="true">
                <p>Generate a red cube and blue sphere.</p>
              </div>
            </div>
          </div>
          <div data-talvt-turn-state="complete">
            <div>
              <div>
                <h4 class="sr-only" data-final-response="true">ChatGPT said:</h4>
                <div data-response-body="true" data-chatgpt-search-message-ids="a-img-1">
                  <h4>Authored Diagram Heading</h4>
                  <button type="button" aria-label="View image">
                    <img src="${pngDataUrl}" alt="Red cube and blue sphere" width="256" height="256" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div data-virtualized-turn="true" data-turn-key="tk-2">
      <div data-dil-response="true" data-dil-message-id="a-multi-1"><p>First assistant block</p></div>
      <div data-final-response="true" data-dil-message-id="a-multi-2"><p>Second genuine final-response container</p></div>
    </div>
  `;

  await mountFixture(page, positiveHtml);
  const posResult = await page.evaluate(async () => {
    const { captureDynamicChatGPT } =
      await import("https://chatgpt.com/bundle/dynamic.js");
    const out = await captureDynamicChatGPT(document, {
      collectAssets: true,
      limits: { maxSteps: 10, maxTimeMs: 5_000 },
    });
    return {
      stopReason: out.reason ?? out.snapshot?.header.stopReason,
      coverage: out.coverage,
      messages: out.snapshot?.blocks.map((b) => ({
        role: b.role,
        sourceId: b.provenance?.sourceId,
        childTypes: b.children.map((c) => c.type),
        text: JSON.stringify(b),
      })),
      assetCount: out.snapshot?.assets.length ?? 0,
      diagCodes: out.snapshot?.diagnostics.map((d) => d.code) ?? [],
    };
  });

  expect(posResult.stopReason).toBe("unproven-edge");
  expect(posResult.diagCodes).not.toContain("missing-identity");
  expect(posResult.messages).toHaveLength(4);
  expect(posResult.messages.map((m) => [m.role, m.sourceId])).toEqual([
    ["user", "u-1"],
    ["assistant", "a-img-1"],
    ["assistant", "a-multi-1"],
    ["assistant", "a-multi-2"],
  ]);
  expect(posResult.messages[1].childTypes).toEqual(["heading", "image"]);
  expect(posResult.messages[1].text).toContain("Authored Diagram Heading");
  expect(posResult.messages[1].text).toContain("Red cube and blue sphere");
  expect(posResult.assetCount).toBe(1);

  // Negative cases: MUST still fail safely with missing-identity or duplicate-identity
  const negativeCases = [
    // 1. Genuine identity-less div[data-final-response]
    `<div data-virtualized-turn="true" data-turn-key="n-1"><div data-final-response="true"><p>No identity container</p></div></div>`,
    // 2. Visible authored h4[data-final-response] (not a known interface label and not sr-only)
    `<div data-virtualized-turn="true" data-turn-key="n-2">
       <h4 data-final-response="true">Authored Section Details</h4>
       <div data-response-body="true" data-chatgpt-search-message-ids="a-2"><p>Body</p></div>
     </div>`,
    // 3. Interface heading WITHOUT an associated valid following response
    `<div data-virtualized-turn="true" data-turn-key="n-3">
       <h4 class="sr-only" data-final-response="true">ChatGPT said:</h4>
     </div>`,
    // 4. Interface heading followed only by a HIDDEN response (must not supply false evidence)
    `<div data-virtualized-turn="true" data-turn-key="n-4">
       <h4 class="sr-only" data-final-response="true">ChatGPT said:</h4>
       <div data-response-body="true" data-chatgpt-search-message-ids="a-hidden" hidden><p>Hidden</p></div>
     </div>`,
    // 5. Interface heading followed only by an AMBIGUOUS multi-token response ID
    `<div data-virtualized-turn="true" data-turn-key="n-5">
       <h4 class="sr-only" data-final-response="true">ChatGPT said:</h4>
       <div data-response-body="true" data-chatgpt-search-message-ids="a-x a-y"><p>Ambiguous</p></div>
     </div>`,
  ];

  for (const negHtml of negativeCases) {
    await mountFixture(page, negHtml);
    const negRes = await page.evaluate(async () => {
      const { observeChatGPT } =
        await import("https://chatgpt.com/bundle/static.js");
      const obs = observeChatGPT(document);
      return {
        diags: obs.diagnostics.map((d) => d.code),
      };
    });
    expect(negRes.diags).toContain("missing-identity");
  }

  // 6. Duplicate message identities still rejected
  await mountFixture(
    page,
    `<div data-virtualized-turn="true" data-turn-key="d-1">
       <div data-response-body="true" data-chatgpt-search-message-ids="dup-1"><p>A</p></div>
       <div data-response-body="true" data-chatgpt-search-message-ids="dup-1"><p>B</p></div>
     </div>`,
  );
  const dupRes = await page.evaluate(async () => {
    const { observeChatGPT } =
      await import("https://chatgpt.com/bundle/static.js");
    return observeChatGPT(document).diagnostics.map((d) => d.code);
  });
  expect(dupRes).toContain("duplicate-identity");
});

test("ADR 083: single-message DOM-node fallback covers legacy, virtualized, and transcript layouts while preserving 200,000 cap, unbatched 20,000 cap, and turn-discovery 20,000 cap", async ({
  page,
}) => {
  await mountFixture(page, "");

  const outcome = await page.evaluate(async () => {
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");
    const { observeChatGPT } =
      await import("https://chatgpt.com/bundle/static.js");

    const tokens12k = Array.from(
      { length: 12_000 },
      (_, i) =>
        `<span class="tok">${i === 0 ? "HEAD_TOK" : i === 11_999 ? "TAIL_TOK" : "x"}</span>`,
    ).join("");
    const codeHtml = `<pre><code class="language-python">${tokens12k}</code></pre>`;

    const layouts = [
      {
        name: "legacy",
        html: `<main>
          <article data-testid="conversation-turn-1">
            <div data-message-author-role="user" data-message-id="n83-leg-u1"><p>Explain dense code</p></div>
          </article>
          <article data-testid="conversation-turn-2">
            <div data-message-author-role="assistant" data-message-id="n83-leg-a1">${codeHtml}</div>
          </article>
        </main>`,
      },
      {
        name: "virtualized",
        html: `<main>
          <div data-virtualized-turn="" data-turn-key="n83-vt-1" data-talvt-turn-state="idle">
            <div data-accepted-prompt-id="n83-vt-u1">
              <div data-user-message-bubble="" data-user-message-has-prompt="true">
                <div data-thread-reading-passage=""><p>Explain dense code</p></div>
              </div>
            </div>
            <div data-final-response="">
              <div data-response-body="">
                <div data-dil-response="" data-dil-message-id="n83-vt-a1">${codeHtml}</div>
              </div>
            </div>
          </div>
        </main>`,
      },
      {
        name: "transcript",
        html: `<main>
          <ol data-conversation-transcript="">
            <li id="n83-tr-u1" data-message-role="user">
              <div data-user-message-bubble=""><div data-user-message-copy=""><p>Explain dense code</p></div></div>
            </li>
            <li id="n83-tr-a1" data-message-role="assistant" data-message-complete="">
              <div data-assistant-markdown-root=""><div data-assistant-markdown="">${codeHtml}</div></div>
            </li>
          </ol>
        </main>`,
      },
    ];

    const layoutResults = {};
    for (const layout of layouts) {
      document.body.innerHTML = layout.html;
      const unbatched = observeChatGPT(document);
      const persistedBlocks = [];
      const incrementalOk = await dyn.captureDynamicChatGPT(document, {
        allowDetailsExpansion: false,
        limits: { sampleMs: 20, waitMs: 500, timeMs: 10_000, steps: 10 },
        async onPersistBlock(entry) {
          persistedBlocks.push(entry.block);
        },
      });
      const codeBlock = persistedBlocks
        .flatMap((b) => b.children ?? [])
        .find((b) => b.type === "code");
      layoutResults[layout.name] = {
        unbatchedDiag: unbatched.diagnostics.at(-1)?.message ?? "",
        unbatchedMessages: unbatched.messages.length,
        okReason: incrementalOk.reason,
        okPersistedCount: incrementalOk.persistedCount,
        codeHasHead: codeBlock?.value?.startsWith("HEAD_TOK") ?? false,
        codeHasTail: codeBlock?.value?.endsWith("TAIL_TOK") ?? false,
      };
    }

    // Turn discovery with >20,000 sibling nodes outside turns still rejects at 20,000.
    document.body.innerHTML = `<main>
      ${"<span></span>".repeat(20_500)}
      <article data-testid="conversation-turn-1">
        <div data-message-author-role="user" data-message-id="n83-td-1"><p>After bloat</p></div>
      </article>
    </main>`;
    const turnDiscoveryFail = await dyn.captureDynamicChatGPT(document, {
      allowDetailsExpansion: false,
      limits: { sampleMs: 20, waitMs: 500, timeMs: 5_000, steps: 10 },
      async onPersistBlock() {},
    });

    // Single message exceeding 200,000 DOM nodes (~210,000 nodes) still rejects cleanly at 200,000.
    const tokens105k = '<span class="tok">x</span>'.repeat(105_000);
    document.body.innerHTML = `<main>
      <div data-virtualized-turn="" data-turn-key="n83-over-1" data-talvt-turn-state="idle">
        <div data-final-response="">
          <div data-response-body="">
            <div data-dil-response="" data-dil-message-id="n83-over-a1">
              <pre><code class="language-python">${tokens105k}</code></pre>
            </div>
          </div>
        </div>
      </div>
    </main>`;
    const overCeiling = await dyn.captureDynamicChatGPT(document, {
      allowDetailsExpansion: false,
      limits: { sampleMs: 20, waitMs: 500, timeMs: 10_000, steps: 10 },
      async onPersistBlock() {},
    });

    return {
      layoutResults,
      turnDiscoveryReason: turnDiscoveryFail.reason,
      turnDiscoveryDiag:
        turnDiscoveryFail.diagnostics.find((d) => d.code === "static-limit")
          ?.message ?? "",
      overReason: overCeiling.reason,
      overDiag:
        overCeiling.diagnostics.find((d) => d.code === "static-limit")
          ?.message ?? "",
    };
  });

  // Legacy <article> walks turn subtree in turn-inspection; virtualized and transcript fail in message-read.
  expect(outcome.layoutResults.legacy.unbatchedMessages).toBe(0);
  expect(outcome.layoutResults.legacy.unbatchedDiag).toMatch(
    /Static observation exceeded nodes limit \(20001 > 20000\) during turn-inspection\./u,
  );
  expect(outcome.layoutResults.virtualized.unbatchedMessages).toBe(0);
  expect(outcome.layoutResults.virtualized.unbatchedDiag).toMatch(
    /Static observation exceeded nodes limit \(20001 > 20000\) during message-read\./u,
  );
  expect(outcome.layoutResults.transcript.unbatchedMessages).toBe(0);
  expect(outcome.layoutResults.transcript.unbatchedDiag).toMatch(
    /Static observation exceeded nodes limit \(20001 > 20000\) during message-read\./u,
  );

  for (const name of ["legacy", "virtualized", "transcript"]) {
    expect(outcome.layoutResults[name].okReason).toBe("unproven-edge");
    expect(outcome.layoutResults[name].okPersistedCount).toBe(2);
    expect(outcome.layoutResults[name].codeHasHead).toBe(true);
    expect(outcome.layoutResults[name].codeHasTail).toBe(true);
  }

  expect(outcome.turnDiscoveryReason).toBe("data-limit");
  expect(outcome.turnDiscoveryDiag).toMatch(
    /Static observation exceeded nodes limit \(20001 > 20000\) during turn-discovery\./u,
  );
  expect(outcome.overReason).toBe("data-limit");
  expect(outcome.overDiag).toMatch(
    /Static observation exceeded nodes limit \(200001 > 200000\) during message-read\./u,
  );
});
