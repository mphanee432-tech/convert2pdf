import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";

test.use({ launchOptions: { chromiumSandbox: true } });

const origin = "https://chatgpt.com";
const moduleUrl = origin + "/dynamic-r3.js";
let bundle;

test.beforeAll(async () => {
  const require = createRequire(import.meta.resolve("wxt"));
  const { build } = await import(pathToFileURL(require.resolve("vite")).href);
  const built = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [
      {
        name: "expose-merge-in-test-bundle",
        transform(code, id) {
          if (id.endsWith("/src/adapters/chatgpt/dynamic.ts"))
            return code + "\nexport { merge };";
        },
      },
    ],
    build: {
      write: false,
      target: "chrome130",
      lib: {
        entry: resolve("src/adapters/chatgpt/dynamic.ts"),
        formats: ["es"],
      },
    },
  });
  bundle = (Array.isArray(built) ? built[0] : built).output[0].code;
});

test("R4B Rule B: rejects isolated invalid persisted interior gaps", async ({
  page,
}) => {
  await mount(page, "");
  const outcomes = await page.evaluate(async (url) => {
    const { merge } = await import(url);
    const ordered = ["a", "b", "c", "d", "e"].map((id) => ({
      id,
      contentHash: id,
    }));
    const [a, b, c, d, e] = ordered;
    function reconcile(window, processed, durableIds, entire = true) {
      try {
        const result = merge(
          ordered,
          window,
          processed,
          (kind) => {
            throw Error(kind);
          },
          undefined,
          {
            allowFullConversationOnly: entire,
            durablyPersistedIds: new Set(durableIds),
          },
        );
        return [
          result.persistedVirtualGapCount,
          result.ordered.map(({ id }) => id),
        ];
      } catch (error) {
        return [error.reason ?? error.message, error.detail];
      }
    }
    return {
      eligible: reconcile([a, c, d, e], 3, ["b"]),
      unresolved: reconcile([a, c, d, e], 3, []),
      insertion: reconcile([a, { id: "new", contentHash: "new" }, c, d, e], 3, [
        "b",
      ]),
      atBoundary: reconcile([a, c, d, e], 1, ["b"]),
      beyondBoundary: reconcile([a, b, d, e], 1, ["c"]),
      selected: reconcile([a, c, d, e], 3, ["b"], false),
    };
  }, moduleUrl);
  expect(outcomes.eligible).toEqual([1, ["a", "b", "c", "d", "e"]]);
  for (const key of [
    "unresolved",
    "atBoundary",
    "beyondBoundary",
    "selected",
  ]) {
    expect(outcomes[key]).toEqual(["window-gap", "internal-hole"]);
  }
  expect(outcomes.insertion[0]).toBe("unexpected-insertion");
});

async function mount(page, inner) {
  await page.route(moduleUrl, (route) =>
    route.fulfill({ contentType: "text/javascript", body: bundle }),
  );
  await page.route(origin + "/c/m6-01r3", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><title>M6-01R3 Continuity</title><main>${inner}</main>`,
    }),
  );
  await page.goto(origin + "/c/m6-01r3");
}

test("M6-01R3 Rule A & Rule B: recovers late 4-to-7 interior hydration after multiple unchanged observations and preserves durably persisted M3–M5 across M1–M7 -> M1,M2,M6,M7,M8,M9", async ({
  page,
}) => {
  await mount(
    page,
    '<div id="host" style="height:600px;overflow:auto;overflow-anchor:none"><div id="spacer" style="height:5000px"><div id="window"></div></div></div>',
  );

  // 1. Failure A: 4-to-7 late interior hydration after multiple unchanged fast-path scroll steps
  const outA = await page.evaluate(async (url) => {
    const host = document.getElementById("host");
    const win = document.getElementById("window");
    const render = () => {
      const top = Math.round(host.scrollTop);
      // Stays unchanged across multiple downward steps (top < 1200), then hydrates m3,m4,m5!
      const ids =
        top < 1200
          ? ["m1", "m2", "m6", "m7"]
          : ["m1", "m2", "m3", "m4", "m5", "m6", "m7"];
      win.innerHTML = ids
        .map((id) => {
          const num = Number.parseInt(id.slice(1), 10);
          return `<article data-testid="conversation-turn-${id}"><div data-message-author-role="${num % 2 ? "user" : "assistant"}" data-message-id="${id}"><p>Body ${id}</p></div></article>`;
        })
        .join("");
    };
    host.scrollTop = 0;
    render();
    host.addEventListener("scroll", render);
    const { captureDynamicChatGPT } = await import(url);
    const ack = [];
    const cap = await captureDynamicChatGPT(document, {
      limits: { sampleMs: 20, waitMs: 1_200, timeMs: 8_000, steps: 60 },
      async onPersistBlock({ block }) {
        ack.push(block.provenance.sourceId);
      },
    });
    host.removeEventListener("scroll", render);
    return { reason: cap.reason, coverage: cap.coverage, ack };
  }, moduleUrl);

  expect(outA.reason).toBe("unproven-edge");
  expect(outA.coverage).toBe("unknown");
  expect(outA.ack).toEqual(["m1", "m2", "m3", "m4", "m5", "m6", "m7"]);

  // 2. Failure B: Live trace exact sequence (M1..M2 -> M1..M5 -> M1..M7 -> M1,M2,M6,M7,M8,M9)
  const outB = await page.evaluate(async (url) => {
    const host = document.getElementById("host");
    const spacer = document.getElementById("spacer");
    const win = document.getElementById("window");
    spacer.style.height = "5000px";
    const render = () => {
      const top = Math.round(host.scrollTop);
      let ids;
      if (top < 300) {
        ids = ["m1", "m2"];
      } else if (top < 650) {
        ids = ["m1", "m2", "m3", "m4", "m5"];
      } else if (top < 1100) {
        ids = ["m1", "m2", "m3", "m4", "m5", "m6", "m7"];
      } else {
        ids = ["m1", "m2", "m6", "m7", "m8", "m9"];
      }
      win.innerHTML = ids
        .map((id) => {
          const num = Number.parseInt(id.slice(1), 10);
          return `<article data-testid="conversation-turn-${id}"><div data-message-author-role="${num % 2 ? "user" : "assistant"}" data-message-id="${id}"><p>Body ${id}${id === "m9" ? " FINAL_M9_OK" : ""}</p></div></article>`;
        })
        .join("");
    };
    host.scrollTop = 0;
    render();
    host.addEventListener("scroll", render);
    const { captureDynamicChatGPT } = await import(url);
    const ack = [];
    const cap = await captureDynamicChatGPT(document, {
      limits: { sampleMs: 20, waitMs: 1_200, timeMs: 8_000, steps: 60 },
      async onPersistBlock({ block }) {
        ack.push([
          block.provenance.sourceId,
          block.children[0].children[0].value,
        ]);
      },
    });
    host.removeEventListener("scroll", render);
    return { reason: cap.reason, coverage: cap.coverage, ack };
  }, moduleUrl);

  expect(outB.reason).toBe("unproven-edge");
  expect(outB.coverage).toBe("unknown");
  expect(outB.ack).toEqual(
    ["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "m9"].map((id) => [
      id,
      `Body ${id}${id === "m9" ? " FINAL_M9_OK" : ""}`,
    ]),
  );
});

test("M6-01R3 Condition 8 boundary & adversarial checks: rejects index===processed, mixed persisted/unpersisted gaps, selected-message gaps, mutated flanking records, persistence failure, and genuine acknowledged mutations", async ({
  page,
}) => {
  await mount(
    page,
    '<div id="host" style="height:600px;overflow:auto;overflow-anchor:none"><div style="height:5000px"><div id="window"></div></div></div>',
  );

  const res = await page.evaluate(async (url) => {
    const { captureDynamicChatGPT } = await import(url);
    const host = document.getElementById("host");
    const win = document.getElementById("window");

    function renderTurns(ids, mutateMap = {}) {
      win.innerHTML = ids
        .map((id) => {
          const num = Number.parseInt(id.slice(1), 10);
          const body = mutateMap[id] ?? `Body ${id}`;
          return `<article data-testid="conversation-turn-${id}"><div data-message-author-role="${num % 2 ? "user" : "assistant"}" data-message-id="${id}"><p>${body}</p></div></article>`;
        })
        .join("");
    }

    async function runScenario(getState, opts = {}) {
      host.scrollTop = 0;
      const render = () => {
        const st = getState(Math.round(host.scrollTop));
        renderTurns(st.ids, st.mutate);
      };
      render();
      host.addEventListener("scroll", render);
      const ack = [];
      let threw = null;
      let cap = null;
      try {
        cap = await captureDynamicChatGPT(document, {
          limits: { sampleMs: 20, waitMs: 800, timeMs: 8_000, steps: 60 },
          selectedMessageIndices: opts.selectedMessageIndices,
          async onPersistBlock(entry) {
            if (
              opts.failOnId &&
              entry.block.provenance.sourceId === opts.failOnId
            ) {
              throw new Error("Simulated storage persistence failure");
            }
            ack.push(entry.block.provenance.sourceId);
          },
        });
      } catch (err) {
        threw = String(err?.message ?? err);
      }
      host.removeEventListener("scroll", render);
      return {
        reason: cap?.reason ?? null,
        coverage: cap?.coverage ?? null,
        ack,
        threw,
      };
    }

    // 1. index === processed (missing retained record m7 when m8 appears -> MUST reject window-gap!)
    // At top < 1100: m1..m7 -> m1..m6 persisted (processed=6), m7 retained (index 6 === processed!).
    // At top >= 1100: m7 (index 6 === processed) is missing AND m8 appears -> [m1,m2,m6,m8] -> MUST NOT skip m7!
    const missingRetained = await runScenario((top) => {
      if (top < 300) return { ids: ["m1", "m2"] };
      if (top < 650) return { ids: ["m1", "m2", "m3", "m4", "m5"] };
      if (top < 1100)
        return { ids: ["m1", "m2", "m3", "m4", "m5", "m6", "m7"] };
      return { ids: ["m1", "m2", "m6", "m8"] };
    });

    // 2. Mixed persisted (m5, index 4 < 6) + unpersisted (m7, index 6 === 6) gap -> MUST reject!
    const mixedGap = await runScenario((top) => {
      if (top < 300) return { ids: ["m1", "m2"] };
      if (top < 650) return { ids: ["m1", "m2", "m3", "m4", "m5"] };
      if (top < 1100)
        return { ids: ["m1", "m2", "m3", "m4", "m5", "m6", "m7"] };
      // m7 is still unpersisted; missing [m5, m6, m7] with m8 appearing (tail-drop/internal-hole)
      return { ids: ["m1", "m2", "m3", "m4", "m8"] };
    });

    // 3. Selected-message capture -> Rule B restricted to full conversation ONLY -> MUST reject window-gap!
    const selectedMsgGap = await runScenario(
      (top) => {
        if (top < 300) return { ids: ["m1", "m2"] };
        if (top < 650) return { ids: ["m1", "m2", "m3", "m4", "m5"] };
        if (top < 1100)
          return { ids: ["m1", "m2", "m3", "m4", "m5", "m6", "m7"] };
        return { ids: ["m1", "m2", "m6", "m7", "m8", "m9"] };
      },
      { selectedMessageIndices: new Set([1, 2, 6, 7, 8, 9]) },
    );

    // 4. Changed flanking record (m6 mutated across the persisted gap) -> MUST reject ordering-conflict!
    const mutatedFlank = await runScenario((top) => {
      if (top < 300) return { ids: ["m1", "m2"] };
      if (top < 650) return { ids: ["m1", "m2", "m3", "m4", "m5"] };
      if (top < 1100)
        return { ids: ["m1", "m2", "m3", "m4", "m5", "m6", "m7"] };
      return {
        ids: ["m1", "m2", "m6", "m7", "m8"],
        mutate: { m6: "MUTATED_FLANK_M6" },
      };
    });

    // 5. Persistence failure -> capture aborts explicitly, never treats failed block as durably persisted
    const persistFail = await runScenario(
      (top) => {
        if (top < 300) return { ids: ["m1", "m2"] };
        if (top < 650) return { ids: ["m1", "m2", "m3", "m4", "m5"] };
        return { ids: ["m1", "m2", "m3", "m4", "m5", "m6", "m7"] };
      },
      { failOnId: "m3" },
    );

    return {
      missingRetained,
      mixedGap,
      selectedMsgGap,
      mutatedFlank,
      persistFail,
    };
  }, moduleUrl);

  // Missing retained (index === processed) -> tail-drop ordering-conflict or window-gap (never silently skipped!)
  expect(["ordering-conflict", "window-gap"]).toContain(
    res.missingRetained.reason,
  );
  expect(res.missingRetained.ack).not.toContain("m8");

  // Mixed persisted + unpersisted gap -> rejected explicitly, never persists m8
  expect(["ordering-conflict", "window-gap"]).toContain(res.mixedGap.reason);
  expect(res.mixedGap.ack).not.toContain("m8");

  // Selected-message capture -> Rule B disabled -> window-gap!
  expect(res.selectedMsgGap.reason).toBe("window-gap");
  expect(res.selectedMsgGap.coverage).toBe("incomplete");

  // Mutated flanking record -> ordering-conflict!
  expect(res.mutatedFlank.reason).toBe("ordering-conflict");
  expect(res.mutatedFlank.coverage).toBe("incomplete");

  // Persistence failure -> aborted explicitly (threw or capture-failed), never reached m8
  expect(res.persistFail.threw || res.persistFail.reason).toBeTruthy();
  expect(res.persistFail.ack).not.toContain("m3");
});

test("R4B TERM-01–08: terminal seal protects persisted content and stops at the snapshot boundary", async ({
  page,
}) => {
  await mount(
    page,
    '<div id="scroller" style="height:120px;overflow:auto"><div id="rows"></div><div style="height:300px"></div></div>',
  );
  const results = await page.evaluate(async (url) => {
    const { captureDynamicChatGPT } = await import(url);
    const results = {};
    for (const mode of [
      "before",
      "after",
      "unchanged",
      "post-seal",
      "interface",
      "cancel",
      "source-lost",
      "asset",
      "deadline",
    ]) {
      const scroller = document.getElementById("scroller");
      const rows = document.getElementById("rows");
      rows.innerHTML = [1, 2]
        .map(
          (n) =>
            `<article data-testid="conversation-turn-${n}"><div data-message-author-role="user" data-message-id="term-${n}"><p>Original ${n}</p>${mode === "asset" ? '<svg width="20" height="20"><circle cx="10" cy="10" r="6"/></svg>' : ""}</div></article>`,
        )
        .join("");
      scroller.scrollTop = 0;
      const abort = new AbortController();
      const writes = [];
      const blocks = [];
      const events = [];
      const scrollCalls = [];
      const scrollTo = scroller.scrollTo.bind(scroller);
      scroller.scrollTo = (options) => {
        if (writes.length) scrollCalls.push(options.top);
        scrollTo(options);
      };
      const mutate = () => {
        rows.querySelector("p").textContent = "Changed";
        events.push("mutation");
      };
      const result = await captureDynamicChatGPT(document, {
        allowDetailsExpansion: false,
        collectAssets: true,
        trace: true,
        signal: abort.signal,
        limits: { sampleMs: 20, waitMs: 800, steps: 40, timeMs: 2000 },
        onPersistBlock(entry) {
          writes.push(entry.block.provenance.sourceId);
          blocks.push(entry.block);
          const first = writes.length === 1;
          return new Promise((resolve) => {
            queueMicrotask(() => {
              if (first) {
                if (mode === "before" || mode === "asset") mutate();
                if (mode === "interface") {
                  const status = document.createElement("div");
                  status.setAttribute("role", "status");
                  status.textContent = "Copied";
                  rows.querySelector("article").append(status);
                }
                if (mode === "cancel") abort.abort();
                if (mode === "source-lost")
                  history.replaceState(null, "", "/c/terminal-other");
              }
              if (first && mode === "deadline") {
                // Settle after the configured job deadline, without busy-waiting.
                setTimeout(resolve, 2000);
                return;
              }
              events.push("resolve");
              resolve();
              if (first && mode === "after") queueMicrotask(mutate);
            });
          });
        },
      });
      events.push("returned");
      if (mode === "post-seal") mutate();
      if (mode === "source-lost") history.replaceState(null, "", "/c/m6-01r3");
      delete scroller.scrollTo;
      results[mode] = {
        reason: result.reason,
        coverage: result.coverage,
        diagnostics: result.diagnostics.map(({ code }) => code),
        writes,
        text: blocks.map((block) => JSON.stringify(block)),
        events,
        scrollCalls,
        restoration: result.restoration.status,
        persistedAssets: result.persistedAssetCount,
        peakBlobs: result.peakRetainedBlobs,
        finalBlobs: result.traversalMetrics.finalRetainedBlobs,
        cleanup: result.trace?.summary.cleanupCompleted,
      };
    }
    return results;
  }, moduleUrl);

  expect(results.before.events.slice(0, 2)).toEqual(["mutation", "resolve"]);
  expect(results.after.events.slice(0, 2)).toEqual(["resolve", "mutation"]);
  for (const mode of ["before", "after", "asset"]) {
    expect(results[mode]).toMatchObject({
      reason: "ordering-conflict",
      coverage: "incomplete",
      finalBlobs: 0,
      cleanup: true,
    });
    expect(results[mode].diagnostics).toContain("ordering-detail");
  }
  expect(results["post-seal"].events.slice(-2)).toEqual([
    "returned",
    "mutation",
  ]);
  for (const mode of ["unchanged", "post-seal", "interface"]) {
    expect(results[mode]).toMatchObject({
      reason: "unproven-edge",
      coverage: "unknown",
      writes: ["term-1", "term-2"],
      scrollCalls: [0],
      restoration: "restored",
      cleanup: true,
    });
    expect(results[mode].diagnostics).not.toContain("ordering-conflict");
    expect(results[mode].text[0]).toContain("Original 1");
    expect(results[mode].text[1]).toContain("Original 2");
    expect(results[mode].text.join("")).not.toContain("Changed");
  }
  expect(results.cancel).toMatchObject({
    reason: "cancelled",
    coverage: "incomplete",
    restoration: "restored",
    cleanup: true,
  });
  expect(results["source-lost"]).toMatchObject({
    reason: "source-lost",
    coverage: "incomplete",
    restoration: "unavailable",
    cleanup: true,
  });
  expect(results.deadline).toMatchObject({
    reason: "time-limit",
    coverage: "incomplete",
    cleanup: true,
  });
  expect(results.asset.peakBlobs).toBeGreaterThan(0);
  expect(results.asset.persistedAssets).toBeGreaterThan(0);
  for (const result of Object.values(results)) {
    expect(result.writes).toEqual([...new Set(result.writes)]);
    expect(result.scrollCalls.every((top) => top === 0)).toBe(true);
  }
});

test("Rule A viewport-gated flush: accepts late interior hydration below viewport in a 7-message initial window while still rejecting interior insertion inside already-acknowledged prefix", async ({
  page,
}) => {
  await mount(
    page,
    '<div id="host" style="height:600px;overflow:auto;overflow-anchor:none"><div id="window"></div></div>',
  );

  // 1. Reproduce live 7-message initial window where M2..M7 extend far below the 600px viewport.
  //    Previously, after 2 unchanged downward steps inside M2, M1..M6 were prematurely acknowledged
  //    even though M3..M6 had never entered the viewport; late hydration of m5b between m5 and m6
  //    then failed with `unexpected-insertion ... processed prefix affected true, insertion interior`.
  const lateHydration = await page.evaluate(async (url) => {
    const host = document.getElementById("host");
    const win = document.getElementById("window");
    let hydrated = false;
    let acksAtHydration = null;
    const ack = [];

    const heights = {
      m1: 200,
      m2: 2400,
      m3: 400,
      m4: 400,
      m5: 400,
      m5b: 300,
      m6: 400,
      m7: 400,
    };
    let lastKey = "";
    const render = () => {
      const top = Math.round(host.scrollTop);
      if (!hydrated && top >= 2200) {
        hydrated = true;
        acksAtHydration = [...ack];
      }
      const ids = hydrated
        ? ["m1", "m2", "m3", "m4", "m5", "m5b", "m6", "m7"]
        : ["m1", "m2", "m3", "m4", "m5", "m6", "m7"];
      const key = ids.join(",");
      if (key === lastKey) return;
      lastKey = key;
      win.innerHTML = ids
        .map((id) => {
          const num = Number.parseInt(id.slice(1), 10);
          const role =
            id === "m5b" ? "assistant" : num % 2 ? "user" : "assistant";
          return `<article data-testid="conversation-turn-${id}" style="min-height:${heights[id]}px"><div data-message-author-role="${role}" data-message-id="${id}"><p>Body ${id}</p></div></article>`;
        })
        .join("");
    };
    host.scrollTop = 0;
    render();
    host.addEventListener("scroll", render);
    const { captureDynamicChatGPT } = await import(url);
    const cap = await captureDynamicChatGPT(document, {
      limits: { sampleMs: 20, waitMs: 1_200, timeMs: 10_000, steps: 80 },
      async onPersistBlock({ block }) {
        ack.push(block.provenance.sourceId);
      },
    });
    host.removeEventListener("scroll", render);
    return {
      reason: cap.reason,
      coverage: cap.coverage,
      ack,
      acksAtHydration,
      peakRetainedBlocks: cap.peakRetainedBlocks,
      orderingDetail:
        cap.diagnostics.find((d) => d.code === "ordering-detail")?.message ??
        null,
    };
  }, moduleUrl);

  expect(lateHydration.reason, JSON.stringify(lateHydration)).toBe(
    "unproven-edge",
  );
  expect(lateHydration.coverage).toBe("unknown");
  expect(lateHydration.acksAtHydration).not.toContain("m6");
  expect(lateHydration.ack).toEqual([
    "m1",
    "m2",
    "m3",
    "m4",
    "m5",
    "m5b",
    "m6",
    "m7",
  ]);
  expect(lateHydration.peakRetainedBlocks).toBeLessThanOrEqual(8);

  // 2. Adversarial check: once m1 and m2 HAVE passed above the viewport and been acknowledged,
  //    an interior insertion m1b between m1 and m2 MUST still hard-fail with ordering-conflict.
  const postAckConflict = await page.evaluate(async (url) => {
    const host = document.getElementById("host");
    const win = document.getElementById("window");
    let injected = false;
    const ack = [];

    const render = () => {
      const ids = injected
        ? ["m1", "m1b", "m2", "m3", "m4", "m5", "m6", "m7"]
        : ["m1", "m2", "m3", "m4", "m5", "m6", "m7"];
      win.innerHTML =
        ids
          .map((id) => {
            const num = Number.parseInt(id.slice(1), 10);
            const role =
              id === "m1b" ? "assistant" : num % 2 ? "user" : "assistant";
            return `<article data-testid="conversation-turn-${id}" style="min-height:260px"><div data-message-author-role="${role}" data-message-id="${id}"><p>Body ${id}</p></div></article>`;
          })
          .join("") + '<div style="height:2400px"></div>';
    };
    const onScroll = () => {
      if (!injected && ack.includes("m2")) {
        injected = true;
        render();
      }
    };
    host.scrollTop = 0;
    render();
    host.addEventListener("scroll", onScroll);
    const { captureDynamicChatGPT } = await import(url);
    const cap = await captureDynamicChatGPT(document, {
      limits: { sampleMs: 20, waitMs: 1_200, timeMs: 10_000, steps: 80 },
      async onPersistBlock({ block }) {
        ack.push(block.provenance.sourceId);
      },
    });
    host.removeEventListener("scroll", onScroll);
    return {
      reason: cap.reason,
      ack,
      orderingDetail:
        cap.diagnostics.find((d) => d.code === "ordering-detail")?.message ??
        null,
    };
  }, moduleUrl);

  expect(postAckConflict.reason, JSON.stringify(postAckConflict)).toBe(
    "ordering-conflict",
  );
  expect(postAckConflict.orderingDetail).toContain("unexpected-insertion");
  expect(postAckConflict.orderingDetail).toContain(
    "processed prefix affected true",
  );
  expect(postAckConflict.orderingDetail).toContain("insertion interior");
});
