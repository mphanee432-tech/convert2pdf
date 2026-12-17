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
    ["/bundle/static.js", "src/adapters/chatgpt/static.ts"],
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

async function mountShell(page, routePath = "/c/adr085-scale") {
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
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>ADR 085 Scale</title></head><body><main><div id="scroller" style="height:600px;overflow-y:auto;overflow-anchor:none"><div id="turns"></div></div></main></body></html>`,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });
  await page.goto(`${origin}${routePath}`);
}

test("ADR 085: captures 151, 500, and 2,000 mounted non-virtualized turns while keeping 150-turn unbatched and 2,001-turn rejection", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await mountShell(page, "/c/adr085-turns");

  const results = await page.evaluate(async () => {
    const { captureDynamicChatGPT } =
      await import("https://chatgpt.com/bundle/dynamic.js");
    const { observeChatGPT } =
      await import("https://chatgpt.com/bundle/static.js");

    function mountTurns(count) {
      const container = document.getElementById("turns");
      const frag = document.createDocumentFragment();
      for (let i = 0; i < count; i++) {
        const article = document.createElement("article");
        article.setAttribute("data-testid", `conversation-turn-${i + 1}`);
        const msg = document.createElement("div");
        msg.setAttribute(
          "data-message-author-role",
          i % 2 === 0 ? "user" : "assistant",
        );
        msg.setAttribute("data-message-id", `m-${i}`);
        const p = document.createElement("p");
        p.textContent = `Turn ${i} verified body text.`;
        msg.appendChild(p);
        article.appendChild(msg);
        frag.appendChild(article);
      }
      container.replaceChildren(frag);
      document.getElementById("scroller").scrollTop = 0;
    }

    // 1. Unbatched static capture must still reject 151 mounted turns.
    mountTurns(151);
    const unbatched151 = observeChatGPT(document);

    // 2. Incremental capture must succeed for 151, 500, and 2,000 mounted turns.
    const incrementalRuns = [];
    for (const count of [151, 500, 2_000]) {
      mountTurns(count);
      const persistedIds = [];
      const t0 = performance.now();
      const res = await captureDynamicChatGPT(document, {
        limits: { sampleMs: 10, waitMs: 500, timeMs: 60_000 },
        async onPersistBlock({ block }) {
          const firstChild = block.children?.[0];
          const text =
            firstChild?.type === "paragraph"
              ? firstChild.children?.[0]?.value
              : "";
          persistedIds.push(text);
        },
      });
      incrementalRuns.push({
        count,
        durationMs: Math.round(performance.now() - t0),
        reason: res.reason,
        coverage: res.coverage,
        persistedCount: res.persistedCount,
        peakRetainedBlocks: res.peakRetainedBlocks,
        firstText: persistedIds[0],
        lastText: persistedIds[persistedIds.length - 1],
      });
    }

    // 3. 2,001 mounted turns must be rejected cleanly with data-limit / static-limit.
    mountTurns(2_001);
    const overLimit = await captureDynamicChatGPT(document, {
      limits: { sampleMs: 10, waitMs: 500, timeMs: 30_000 },
      async onPersistBlock() {},
    });

    return {
      unbatched151: {
        detection: unbatched151.detection,
        messages: unbatched151.messages.length,
        diagnostics: unbatched151.diagnostics,
      },
      incrementalRuns,
      overLimit: {
        reason: overLimit.reason,
        coverage: overLimit.coverage,
        diagnostics: overLimit.diagnostics,
      },
    };
  });

  // Unbatched 151 turns still rejected cleanly.
  expect(results.unbatched151.messages).toBe(0);
  expect(
    results.unbatched151.diagnostics.some(
      (d) =>
        d.code === "static-limit" &&
        d.message.includes("turns limit (151 > 150)"),
    ),
  ).toBe(true);

  // Incremental 151, 500, and 2,000 mounted turns all succeed in exact order with bounded retained blocks.
  for (const run of results.incrementalRuns) {
    expect(run.persistedCount, `count=${run.count}`).toBe(run.count);
    expect(run.reason, `count=${run.count}`).toBe("unproven-edge");
    expect(run.coverage, `count=${run.count}`).toBe("unknown");
    expect(run.peakRetainedBlocks, `count=${run.count}`).toBeLessThanOrEqual(8);
    expect(run.firstText, `count=${run.count}`).toBe(
      "Turn 0 verified body text.",
    );
    expect(run.lastText, `count=${run.count}`).toBe(
      `Turn ${run.count - 1} verified body text.`,
    );
  }

  // 2,001 mounted turns rejected safely.
  expect(results.overLimit.reason).toBe("data-limit");
  expect(results.overLimit.coverage).toBe("incomplete");
  expect(
    results.overLimit.diagnostics.some(
      (d) =>
        d.code === "static-limit" &&
        d.message.includes("turns limit (2001 > 2000)"),
    ),
  ).toBe(true);
});

test("ADR 085: recovers virtualized CodeMirror blocks exceeding 120,000 and 200,000 characters with exact indentation and endings, and honors cancellation", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await mountShell(page, "/c/adr085-codemirror");

  const result = await page.evaluate(async () => {
    const { captureDynamicChatGPT } =
      await import("https://chatgpt.com/bundle/dynamic.js");

    async function runCodeMirrorCase(
      lineCount,
      linePadLen,
      cancelMidway = false,
    ) {
      const lines = Array.from({ length: lineCount }, (_, i) => {
        const indent = i % 3 === 0 ? "    " : i % 3 === 1 ? "\t" : "";
        if (i === 0) return `${indent}def start_marker_0(): # begin`;
        if (i === lineCount - 1)
          return `${indent}return "FINAL_EXACT_END_MARKER_${lineCount}"`;
        return `${indent}line_${String(i).padStart(5, "0")} = "${"a".repeat(linePadLen)}"`;
      });
      const expectedCode = lines.join("\n");

      const container = document.getElementById("turns");
      container.innerHTML = `<article data-testid="conversation-turn-1">
        <div data-message-author-role="assistant" data-message-id="cm-msg">
          <div class="cm-editor">
            <div class="cm-scroller" style="height:240px;overflow-y:auto;overflow-anchor:none">
              <div class="cm-content"></div>
            </div>
          </div>
        </div>
      </article>`;

      const scroller = container.querySelector(".cm-scroller");
      const content = container.querySelector(".cm-content");
      const windowSize = 30;
      const lineHeight = 20;

      const ac = new AbortController();
      let scrollCalls = 0;

      function render() {
        const first = Math.max(
          0,
          Math.min(
            lines.length - windowSize,
            Math.floor(scroller.scrollTop / lineHeight),
          ),
        );
        const mounted = lines.slice(first, first + windowSize);
        const frag = document.createDocumentFragment();
        if (first > 0) {
          const topGap = document.createElement("div");
          topGap.className = "cm-gap";
          topGap.style.height = `${first * lineHeight}px`;
          frag.append(topGap);
        }
        for (let idx = 0; idx < mounted.length; idx++) {
          const el = document.createElement("div");
          el.className = "cm-line";
          el.dataset.lineNumber = String(first + idx + 1);
          el.style.cssText = `height:${lineHeight}px;overflow:hidden;white-space:pre`;
          el.textContent = mounted[idx];
          frag.append(el);
        }
        const trailing = lines.length - first - mounted.length;
        if (trailing > 0) {
          const botGap = document.createElement("div");
          botGap.className = "cm-gap";
          botGap.style.height = `${trailing * lineHeight}px`;
          frag.append(botGap);
        }
        content.replaceChildren(frag);
      }

      const nativeScrollTo = scroller.scrollTo.bind(scroller);
      scroller.scrollTo = (opts) => {
        nativeScrollTo(opts);
        scrollCalls++;
        if (cancelMidway && scrollCalls === 3) {
          ac.abort();
        }
        render();
      };
      render();

      const persisted = [];
      const res = await captureDynamicChatGPT(document, {
        signal: ac.signal,
        limits: { sampleMs: 20, waitMs: 1_000, timeMs: 60_000 },
        async onPersistBlock({ block }) {
          persisted.push(block);
        },
      });

      const codeBlock = persisted[0]?.children?.find((c) => c.type === "code");
      return {
        reason: res.reason,
        coverage: res.coverage,
        diagnostics: res.diagnostics,
        expectedLength: expectedCode.length,
        actualLength: codeBlock?.value?.length ?? 0,
        exactMatch: codeBlock?.value === expectedCode,
        endsWithMarker: Boolean(
          codeBlock?.value?.endsWith(
            `return "FINAL_EXACT_END_MARKER_${lineCount}"`,
          ),
        ),
        restoredTop: scroller.scrollTop,
      };
    }

    // >120,000 chars (~150k chars: 600 lines × ~250 chars)
    const over120k = await runCodeMirrorCase(600, 235, false);
    // >200,000 chars (~260k chars: 1,000 lines × ~260 chars)
    const over200k = await runCodeMirrorCase(1_000, 245, false);
    // Cancellation midway during large recovery cleans up and restores scrollTop.
    const cancelled = await runCodeMirrorCase(1_000, 245, true);

    return { over120k, over200k, cancelled };
  });

  expect(result.over120k.expectedLength).toBeGreaterThan(120_000);
  expect(result.over120k, JSON.stringify(result.over120k)).toMatchObject({
    exactMatch: true,
    endsWithMarker: true,
    coverage: "unknown",
    restoredTop: 0,
  });

  expect(result.over200k.expectedLength).toBeGreaterThan(200_000);
  expect(result.over200k.exactMatch).toBe(true);
  expect(result.over200k.endsWithMarker).toBe(true);
  expect(result.over200k.coverage).toBe("unknown");
  expect(result.over200k.restoredTop).toBe(0);

  expect(result.cancelled.reason).toBe("cancelled");
  expect(result.cancelled.restoredTop).toBe(0);
});
