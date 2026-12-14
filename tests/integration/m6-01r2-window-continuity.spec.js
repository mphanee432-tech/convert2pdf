import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";

test.use({ launchOptions: { chromiumSandbox: true } });

const origin = "https://chatgpt.com";
const moduleUrl = origin + "/dynamic-r2.js";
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
        entry: resolve("src/adapters/chatgpt/dynamic.ts"),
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
  await page.route(origin + "/c/m6-01r2", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><title>M6-01R2 Continuity</title><main>${inner}</main>`,
    }),
  );
  await page.goto(origin + "/c/m6-01r2");
}

test("M6-01R2 (Scenarios 1–4, 10): retains original failed-window interval across return-to-validated and scrollHeight shifts to recover all 9 messages (6 ack, 1 retained + 2 tail)", async ({
  page,
}) => {
  await mount(
    page,
    '<div id="host" style="height:600px;overflow:auto;overflow-anchor:none"><div id="spacer" style="height:3600px"><div id="window"></div></div></div>',
  );

  // Scenario A: 9-message position-dependent virtualization with 6 acknowledged + 1 retained (known 7).
  // At scrollTop 0..360: turns [0..6] visible -> 6 acknowledged, 1 retained (turn-6).
  // At scrollTop >= 600: virtualizer drops turn-5 -> [0..4, 6, 7] (internal-hole!).
  // Once triggered, returning to anchor (Attempt 2) STILL sees the hole (simulating layout drift /
  // unrematerialized anchor), and ONLY revisiting the midpoint inside (anchor, failedTop) bridges
  // and reveals [0..8] including CareerPilot tail + FINAL_MARKER_R2!
  const resInterval = await page.evaluate(async (url) => {
    const host = document.getElementById("host");
    const win = document.getElementById("window");
    let holeTriggered = false;
    let bridged = false;
    const visited = [];
    const render = () => {
      const top = Math.round(host.scrollTop);
      visited.push(top);
      if (top >= 600 && !bridged) holeTriggered = true;
      // Bridge opens strictly inside the interval (anchor + 40 .. failedTop - 40)
      if (holeTriggered && top >= 420 && top <= 640) {
        bridged = true;
      }
      let ids;
      if (bridged) {
        ids = [0, 1, 2, 3, 4, 5, 6, 7, 8];
      } else if (!holeTriggered) {
        ids = top < 200 ? [0, 1, 2, 3] : [0, 1, 2, 3, 4, 5, 6];
      } else {
        // After hole triggers, even returning to anchor (360) or jumping backward (< 360)
        // still lacks turn-5 until the midpoint interval (420..640) is visited!
        ids = [0, 1, 2, 3, 4, 6, 7];
      }
      win.innerHTML = ids
        .map(
          (i) =>
            `<article data-testid="conversation-turn-${i}"><div data-message-author-role="${i % 2 ? "user" : "assistant"}" data-message-id="r2-turn-${i}"><p>Turn ${i} body${i === 8 ? " FINAL_MARKER_R2" : ""}</p></div></article>`,
        )
        .join("");
    };
    host.scrollTop = 0;
    render();
    host.addEventListener("scroll", render);

    const { captureDynamicChatGPT } = await import(url);
    const ack = [];
    const cap = await captureDynamicChatGPT(document, {
      limits: { sampleMs: 25, waitMs: 1_200, timeMs: 10_000, steps: 80 },
      async onPersistBlock({ block }) {
        ack.push([
          block.provenance.sourceId,
          block.children[0].children[0].value,
        ]);
      },
    });
    return {
      reason: cap.reason,
      coverage: cap.coverage,
      ack,
      visited,
    };
  }, moduleUrl);

  expect(resInterval.reason).toBe("unproven-edge");
  expect(resInterval.coverage).toBe("unknown");
  expect(resInterval.ack).toEqual(
    Array.from({ length: 9 }, (_, i) => [
      `r2-turn-${i}`,
      `Turn ${i} body${i === 8 ? " FINAL_MARKER_R2" : ""}`,
    ]),
  );

  // Scenario B: scrollHeight contraction during internal-hole recovery + backward re-observation
  // MUST NOT overwrite the episode anchor with a far-backward position and exhaust 5/5 retries!
  const resHeightShift = await page.evaluate(async (url) => {
    const host = document.getElementById("host");
    const spacer = document.getElementById("spacer");
    const win = document.getElementById("window");
    spacer.style.height = "4800px";
    host.scrollTop = 0;
    let holeTriggered = false;
    let bridged = false;
    const render = () => {
      const top = Math.round(host.scrollTop);
      if (top >= 700 && !bridged) {
        holeTriggered = true;
        // Contract scrollHeight significantly when virtualizer recycles
        spacer.style.height = "3000px";
      }
      // Bridge opens when returning near the original validated interval (400..650)
      if (holeTriggered && top >= 420 && top <= 650) {
        bridged = true;
        spacer.style.height = "4800px";
      }
      let ids;
      if (bridged) {
        ids = [0, 1, 2, 3, 4, 5, 6, 7, 8];
      } else if (!holeTriggered) {
        ids = top < 250 ? [0, 1, 2, 3] : [0, 1, 2, 3, 4, 5, 6];
      } else if (top < 350) {
        // Far backward shows old turns [0..4] (merges without advancing ordered.length!)
        ids = [0, 1, 2, 3, 4];
      } else {
        // Recycled, already-persisted turn 5 is absent while the pinned head and the live tail
        // (turns 6-8) stay mounted. M6-01R3 Rule B must preserve the durably persisted record,
        // never skip turn 8, and keep exact order across the scrollHeight contraction.
        ids = [0, 1, 2, 3, 4, 6, 7, 8];
      }
      win.innerHTML = ids
        .map(
          (i) =>
            `<article data-testid="conversation-turn-${i}"><div data-message-author-role="${i % 2 ? "user" : "assistant"}" data-message-id="hs-turn-${i}"><p>HeightTurn ${i}${i === 8 ? " FINAL_HS_OK" : ""}</p></div></article>`,
        )
        .join("");
    };
    render();
    host.addEventListener("scroll", render);

    const { captureDynamicChatGPT } = await import(url);
    const ack = [];
    const cap = await captureDynamicChatGPT(document, {
      limits: { sampleMs: 25, waitMs: 1_200, timeMs: 10_000, steps: 80 },
      async onPersistBlock({ block }) {
        ack.push([
          block.provenance.sourceId,
          block.children[0].children[0].value,
        ]);
      },
    });
    return {
      reason: cap.reason,
      coverage: cap.coverage,
      ack,
    };
  }, moduleUrl);

  expect(resHeightShift.reason).toBe("unproven-edge");
  expect(resHeightShift.ack).toHaveLength(9);
  expect(resHeightShift.ack[8]).toEqual([
    "hs-turn-8",
    "HeightTurn 8 FINAL_HS_OK",
  ]);
});

test("M6-01R2 (Scenarios 5–9): handles delayed materialization, rejects permanent holes and genuine acknowledged mutations, bounds retries, and restores scroll on cancel", async ({
  page,
}) => {
  await mount(
    page,
    '<div id="host" style="height:400px;overflow:auto;overflow-anchor:none"><div id="spacer" style="height:2400px"><div id="window"></div></div></div>',
  );

  const results = await page.evaluate(async (url) => {
    const { captureDynamicChatGPT } = await import(url);
    const host = document.getElementById("host");
    const win = document.getElementById("window");

    // Scenario 5: Delayed materialization of missing intermediate message during Attempt 1 in-place settle
    host.scrollTop = 0;
    let delayedSeenHole = false;
    let delayedReady = false;
    const renderDelayed = () => {
      const top = Math.round(host.scrollTop);
      if (top >= 240 && !delayedSeenHole) {
        delayedSeenHole = true;
        setTimeout(() => {
          delayedReady = true;
          renderDelayed();
        }, 40);
      }
      const ids =
        top < 240
          ? [0, 1, 2, 3, 4, 5, 6]
          : delayedReady
            ? [0, 1, 2, 3, 4, 5, 6, 7, 8]
            : [0, 1, 2, 3, 4, 6, 7];
      win.innerHTML = ids
        .map(
          (i) =>
            `<article data-testid="conversation-turn-${i}"><div data-message-author-role="${i % 2 ? "user" : "assistant"}" data-message-id="del-turn-${i}"><p>Delayed ${i}</p></div></article>`,
        )
        .join("");
    };
    renderDelayed();
    host.addEventListener("scroll", renderDelayed);
    const delayedAck = [];
    const delayedRes = await captureDynamicChatGPT(document, {
      limits: { sampleMs: 25, waitMs: 1_200, timeMs: 8_000, steps: 60 },
      async onPersistBlock({ block }) {
        delayedAck.push(block.provenance.sourceId);
      },
    });
    host.removeEventListener("scroll", renderDelayed);

    // Scenario 6 & 8: Permanently unavailable intermediate message -> MUST fail explicitly with window-gap after 5/5 retries
    host.scrollTop = 0;
    const renderPerm = () => {
      const top = Math.round(host.scrollTop);
      const ids = top === 0 ? [0, 1, 2, 3, 4, 5, 6] : [0, 1, 2, 3, 4, 6, 7];
      win.innerHTML = ids
        .map(
          (i) =>
            `<article data-testid="conversation-turn-${i}"><div data-message-author-role="${i % 2 ? "user" : "assistant"}" data-message-id="perm-turn-${i}"><p>Perm ${i}</p></div></article>`,
        )
        .join("");
    };
    renderPerm();
    host.addEventListener("scroll", renderPerm);
    const permRes = await captureDynamicChatGPT(document, {
      limits: { sampleMs: 20, waitMs: 800, timeMs: 8_000, steps: 60 },
      async onPersistBlock() {},
    });
    host.removeEventListener("scroll", renderPerm);

    // Scenario 7: Genuine mutation affecting acknowledged prefix -> MUST fail with ordering-conflict
    host.scrollTop = 0;
    let mutatedAck = false;
    const renderMut = () => {
      const ids = [0, 1, 2, 3, 4, 5];
      win.innerHTML = ids
        .map(
          (i) =>
            `<article data-testid="conversation-turn-${i}"><div data-message-author-role="${i % 2 ? "user" : "assistant"}" data-message-id="mut-turn-${i}"><p>${mutatedAck && i === 1 ? "MUTATED_BODY" : `Orig ${i}`}</p></div></article>`,
        )
        .join("");
    };
    renderMut();
    host.addEventListener("scroll", renderMut);
    const mutRes = await captureDynamicChatGPT(document, {
      limits: { sampleMs: 20, waitMs: 800, timeMs: 8_000, steps: 60 },
      async onPersistBlock({ block }) {
        if (block.provenance.sourceId === "mut-turn-1" && !mutatedAck) {
          mutatedAck = true;
          renderMut();
        }
      },
    });
    host.removeEventListener("scroll", renderMut);

    // Scenario 9: Cancellation during recovery restores outer scrollTop
    host.scrollTop = 180;
    const cancelCtrl = new AbortController();
    const renderCancel = () => {
      const top = Math.round(host.scrollTop);
      const ids = top === 0 ? [0, 1, 2, 3] : [0, 2, 3, 4];
      win.innerHTML = ids
        .map(
          (i) =>
            `<article data-testid="conversation-turn-${i}"><div data-message-author-role="${i % 2 ? "user" : "assistant"}" data-message-id="can-turn-${i}"><p>Cancel ${i}</p></div></article>`,
        )
        .join("");
      if (top > 0 && top !== 180 && !cancelCtrl.signal.aborted) {
        cancelCtrl.abort();
      }
    };
    renderCancel();
    host.addEventListener("scroll", renderCancel);
    const cancelRes = await captureDynamicChatGPT(document, {
      signal: cancelCtrl.signal,
      limits: { sampleMs: 20, waitMs: 800, timeMs: 8_000, steps: 60 },
      async onPersistBlock() {},
    });
    host.removeEventListener("scroll", renderCancel);
    const restoredScroll = Math.round(host.scrollTop);

    return {
      delayed: { reason: delayedRes.reason, count: delayedAck.length },
      perm: {
        reason: permRes.reason,
        coverage: permRes.coverage,
        diagMsgs: permRes.diagnostics.map((d) => d.message),
      },
      mut: { reason: mutRes.reason, coverage: mutRes.coverage },
      cancel: {
        reason: cancelRes.reason,
        restoration: cancelRes.restoration.status,
        restoredScroll,
      },
    };
  }, moduleUrl);

  expect(results.delayed.reason).toBe("unproven-edge");
  expect(results.delayed.count).toBe(9);

  expect(results.perm.reason).toBe("window-gap");
  expect(results.perm.coverage).toBe("incomplete");
  expect(results.perm.diagMsgs.some((m) => m.includes("5/5"))).toBe(true);

  expect(results.mut.reason).toBe("ordering-conflict");
  expect(results.mut.coverage).toBe("incomplete");

  expect(results.cancel.reason).toBe("cancelled");
  expect(results.cancel.restoration).toBe("restored");
  expect(results.cancel.restoredScroll).toBe(180);
});
