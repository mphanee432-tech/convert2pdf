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
    document.body.innerHTML = `
      <main>
        <div data-virtualized-turn="" data-turn-key="big-1">
          <div data-accepted-prompt-id="big-u1">
            <div data-user-message-bubble=""><p>${"x".repeat(120_005)}</p></div>
          </div>
        </div>
      </main>
    `;
    const overChars = stat.observeChatGPT(document);
    const overCharsDyn = await dyn.captureDynamicChatGPT(document, {
      allowDetailsExpansion: false,
      limits: { sampleMs: 30, waitMs: 500, timeMs: 3000, steps: 5 },
    });

    return {
      detection: obs.detection,
      ids: obs.messages.map((m) => m.sourceId),
      dynBlockCount: captured.snapshot?.blocks.length ?? 0,
      dynJson: JSON.stringify(captured.snapshot),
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
  expect(outcome.overCharsCode).toBe("static-limit");
  expect(outcome.overCharsMsg).toMatch(
    /characters limit \(\d+ > 120000\) during message-read/u,
  );
  expect(outcome.overCharsDynReason).toBe("data-limit");
  expect(outcome.overCharsDynDiag).toMatch(
    /characters limit \(\d+ > 120000\) during message-read/u,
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
