import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";

test.use({ launchOptions: { chromiumSandbox: true } });

const pngBytes = readFileSync(
  new URL("../../experiments/poc-05/synthetic-chart.png", import.meta.url),
);

let dynamicBundle;

test.beforeAll(async () => {
  const resolve = createRequire(import.meta.resolve("wxt"));
  const { build } = await import(pathToFileURL(resolve.resolve("vite")).href);
  const out = await build({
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
  dynamicBundle = out[0].output[0].code;
});

async function mountPage(page, title = "M4-01J Adaptive Readiness") {
  await page.route("https://chatgpt.com/**", (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/c/m4-01j-readiness") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html>
        <html lang="en">
          <head><meta charset="utf-8"><title>${title}</title></head>
          <body style="margin:0">
            <main>
              <header id="sticky-hdr"><span>Header</span></header>
              <div id="scroller" style="height:420px;overflow-y:auto">
                <div id="win"></div>
              </div>
              <div role="status" id="live-status">Idle</div>
              <div role="tooltip" id="tip">Tooltip</div>
              <form data-testid="composer-form"><textarea></textarea><button type="button" id="composer-btn">Send</button></form>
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
    if (u.pathname.startsWith("/media/")) {
      return route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBytes,
      });
    }
    return route.abort();
  });
  await page.goto("https://chatgpt.com/c/m4-01j-readiness");
}

test("M4-01J (READY-01/02/04/05): completes slow forward-progress loading (>2.5x waitMs), delayed initial conversation window, slow images, and ignores persistent unrelated UI churn", async ({
  page,
}) => {
  await mountPage(page, "M4-01J Forward Progress & UI Churn");

  const out = await page.evaluate(async () => {
    const { captureDynamicChatGPT } =
      await import("https://chatgpt.com/bundle/dynamic.js");
    const main = document.querySelector("main");
    const scroller = document.getElementById("scroller");
    const win = document.getElementById("win");
    const statusEl = document.getElementById("live-status");
    const tipEl = document.getElementById("tip");
    const hdrEl = document.getElementById("sticky-hdr");
    const composerBtn = document.getElementById("composer-btn");

    // 1. READY-01 & READY-02: Delayed initial conversation window + forward progress lasting > 2.5x waitMs (waitMs=260ms, total ~720ms)
    win.innerHTML = `<div role="progressbar" aria-label="Loading conversation">Loading…</div>`;
    main.setAttribute("aria-busy", "true");
    scroller.scrollTop = 0;

    setTimeout(() => {
      win.innerHTML = `
        <article data-testid="conversation-turn-1"><div data-message-author-role="user" data-message-id="j-u1"><p>Explain adaptive readiness.</p></div></article>
      `;
    }, 150);
    setTimeout(() => {
      win.insertAdjacentHTML(
        "beforeend",
        `<article data-testid="conversation-turn-2"><div data-message-author-role="assistant" data-message-id="j-a1"><p id="j-stream">Part 1</p></div></article>`,
      );
    }, 310);
    setTimeout(() => {
      const p = document.getElementById("j-stream");
      if (p) p.textContent = "Part 1 — Part 2 growing monotonically";
    }, 460);
    setTimeout(() => {
      const p = document.getElementById("j-stream");
      if (p) {
        p.textContent =
          "Part 1 — Part 2 growing monotonically — Part 3 complete.";
      }
      win
        .querySelector('[data-message-id="j-a1"]')
        ?.insertAdjacentHTML(
          "beforeend",
          `<img id="j-img" alt="Delayed diagram" width="240" height="120" />`,
        );
    }, 600);
    setTimeout(() => {
      const img = document.getElementById("j-img");
      if (img) img.setAttribute("src", "/media/delayed-1.png");
      main.removeAttribute("aria-busy");
    }, 740);

    const blocks1 = [];
    const assets1 = [];
    const t0 = performance.now();
    const res1 = await captureDynamicChatGPT(document, {
      collectAssets: true,
      limits: { sampleMs: 40, waitMs: 260, timeMs: 6_000, steps: 40 },
      onPersistBlock: async ({ block, assets }) => {
        blocks1.push(block);
        for (const a of assets ?? []) assets1.push(a.ref);
      },
    });
    const elapsed1 = Math.round(performance.now() - t0);

    // 2. READY-05: Persistent unrelated UI churn (composer, tooltip, status, header, non-turn class/style toggles every 20ms)
    win.innerHTML = `
      <article data-testid="conversation-turn-1"><div data-message-author-role="user" data-message-id="churn-u1"><p>UI churn resilience check</p></div></article>
      <article data-testid="conversation-turn-2"><div data-message-author-role="assistant" data-message-id="churn-a1"><p>Exact assistant content preserved despite UI noise.</p></div></article>
    `;
    scroller.scrollTop = 0;
    let tick = 0;
    const churnTimer = setInterval(() => {
      tick++;
      statusEl.textContent = `Tick ${tick}`;
      tipEl.setAttribute("data-state", tick % 2 ? "open" : "closed");
      hdrEl.setAttribute("class", `hdr-${tick}`);
      composerBtn.setAttribute("aria-pressed", tick % 2 ? "true" : "false");
      scroller.setAttribute("data-hover-tick", String(tick));
    }, 20);

    const blocks2 = [];
    const t1 = performance.now();
    const res2 = await captureDynamicChatGPT(document, {
      limits: { sampleMs: 40, waitMs: 260, timeMs: 5_000, steps: 40 },
      onPersistBlock: async ({ block }) => {
        blocks2.push(block);
      },
    });
    clearInterval(churnTimer);
    const elapsed2 = Math.round(performance.now() - t1);

    return {
      res1: {
        reason: res1.reason,
        coverage: res1.coverage,
        elapsedMs: elapsed1,
        ids: blocks1.map((b) => b.provenance.sourceId),
        asstText: blocks1[1]?.children?.[0]?.children?.[0]?.value ?? "",
        assetCount: assets1.length,
        diagCodes: res1.diagnostics.map((d) => d.code),
      },
      res2: {
        reason: res2.reason,
        coverage: res2.coverage,
        elapsedMs: elapsed2,
        ids: blocks2.map((b) => b.provenance.sourceId),
        churnTicks: tick,
      },
    };
  });

  // READY-01/02/04: Succeeded past 260ms waitMs (~740ms+) with both turns and delayed image
  expect(out.res1.reason).toBe("unproven-edge");
  expect(out.res1.elapsedMs).toBeGreaterThanOrEqual(650);
  expect(out.res1.ids).toEqual(["j-u1", "j-a1"]);
  expect(out.res1.asstText).toBe(
    "Part 1 — Part 2 growing monotonically — Part 3 complete.",
  );
  expect(out.res1.assetCount).toBe(1);
  expect(out.res1.diagCodes).not.toContain("readiness-stalled");

  // READY-05: Completed promptly despite continuous 20ms unrelated UI mutations
  expect(out.res2.reason).toBe("unproven-edge");
  expect(out.res2.ids).toEqual(["churn-u1", "churn-a1"]);
  expect(out.res2.churnTicks).toBeGreaterThanOrEqual(3);
  expect(out.res2.elapsedMs).toBeLessThan(1_500);
});

test("M4-01J (READY-06/07/11/12): rejects cyclic oscillations, terminates permanently stalled content with actionable diagnostics, honors cancellation during wait, and enforces overall timeMs ceiling", async ({
  page,
}) => {
  await mountPage(page, "M4-01J Watchdog & Limits");

  const out = await page.evaluate(async () => {
    const { captureDynamicChatGPT } =
      await import("https://chatgpt.com/bundle/dynamic.js");
    const main = document.querySelector("main");
    const scroller = document.getElementById("scroller");
    const win = document.getElementById("win");

    // 1. READY-07: Cyclic A <-> B oscillation during busy state MUST NOT reset stall watchdog indefinitely
    win.innerHTML = `
      <article data-testid="conversation-turn-1"><div data-message-author-role="assistant" data-message-id="cyc-a1"><p id="cyc-p">State A</p></div></article>
    `;
    main.setAttribute("aria-busy", "true");
    scroller.scrollTop = 0;
    let cyc = 0;
    const cycTimer = setInterval(() => {
      cyc++;
      const p = document.getElementById("cyc-p");
      if (p) p.textContent = cyc % 2 ? "State B" : "State A";
    }, 45);
    const tCyc = performance.now();
    const resCyclic = await captureDynamicChatGPT(document, {
      limits: { sampleMs: 40, waitMs: 240, timeMs: 4_000, steps: 20 },
      onPersistBlock: async () => {},
    });
    clearInterval(cycTimer);
    main.removeAttribute("aria-busy");
    const cyclicElapsed = Math.round(performance.now() - tCyc);

    // 2. READY-11: Cancellation while waiting terminates promptly and restores scroll
    win.innerHTML = `
      <article data-testid="conversation-turn-1" style="min-height:900px"><div data-message-author-role="assistant" data-message-id="can-a1"><p>Waiting turn</p></div></article>
    `;
    scroller.scrollTop = 180;
    main.setAttribute("aria-busy", "true");
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 110);
    const tCan = performance.now();
    const resCancel = await captureDynamicChatGPT(document, {
      signal: ctrl.signal,
      limits: { sampleMs: 40, waitMs: 3_000, timeMs: 6_000, steps: 20 },
      onPersistBlock: async () => {},
    });
    main.removeAttribute("aria-busy");
    const cancelElapsed = Math.round(performance.now() - tCan);

    // 3. READY-12: Continuous genuine forward progress still respects overall timeMs ceiling
    win.innerHTML = `
      <article data-testid="conversation-turn-1"><div data-message-author-role="assistant" data-message-id="lim-a1"><p id="lim-p">Start</p></div></article>
    `;
    main.setAttribute("aria-busy", "true");
    scroller.scrollTop = 0;
    let grow = 0;
    const growTimer = setInterval(() => {
      grow++;
      const p = document.getElementById("lim-p");
      if (p) p.textContent += ` chunk${grow}`;
    }, 60);
    const tLim = performance.now();
    const resTimeLimit = await captureDynamicChatGPT(document, {
      limits: { sampleMs: 40, waitMs: 260, timeMs: 520, steps: 40 },
      onPersistBlock: async () => {},
    });
    clearInterval(growTimer);
    main.removeAttribute("aria-busy");
    const timeLimitElapsed = Math.round(performance.now() - tLim);

    return {
      cyclic: {
        reason: resCyclic.reason,
        coverage: resCyclic.coverage,
        elapsedMs: cyclicElapsed,
        diagCodes: resCyclic.diagnostics.map((d) => d.code),
        stallMsg:
          resCyclic.diagnostics.find((d) => d.code === "readiness-stalled")
            ?.message ?? "",
      },
      cancel: {
        reason: resCancel.reason,
        coverage: resCancel.coverage,
        elapsedMs: cancelElapsed,
        restoration: resCancel.restoration.status,
      },
      timeLimit: {
        reason: resTimeLimit.reason,
        coverage: resTimeLimit.coverage,
        elapsedMs: timeLimitElapsed,
      },
    };
  });

  // READY-06/07: Cyclic oscillation timed out safely with actionable readiness-stalled diagnostic
  expect(out.cyclic.reason).toBe("loading-timeout");
  expect(out.cyclic.coverage).toBe("incomplete");
  expect(out.cyclic.elapsedMs).toBeLessThan(1_200);
  expect(out.cyclic.diagCodes).toContain("readiness-stalled");
  expect(out.cyclic.stallMsg).toContain("waiting for busy indicator to clear");

  // READY-11: Cancelled promptly & restored scroll
  expect(out.cancel.reason).toBe("cancelled");
  expect(out.cancel.coverage).toBe("incomplete");
  expect(out.cancel.elapsedMs).toBeLessThan(1_000);
  expect(out.cancel.restoration).toBe("restored");

  // READY-12: Continuous forward progress still terminated by overall timeMs ceiling
  expect(out.timeLimit.reason).toBe("time-limit");
  expect(out.timeLimit.coverage).toBe("incomplete");
  expect(out.timeLimit.elapsedMs).toBeLessThan(1_500);
});
