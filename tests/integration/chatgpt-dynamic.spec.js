import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { parseDocumentSnapshot } from "../../src/document";

test.use({ launchOptions: { chromiumSandbox: true } });

const url = "https://chatgpt.com/c/dynamic-fixture";
const entry = "https://chatgpt.com/dynamic-fixture.js";
let bundle;

test.beforeAll(async () => {
  const resolve = createRequire(import.meta.resolve("wxt"));
  const { build } = await import(pathToFileURL(resolve.resolve("vite")).href);
  const output = await build({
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
      },
    },
  });
  bundle = output[0].output[0].code;
});

async function setup(page, scenario = "complete") {
  await page.route(url, (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      headers: {
        "content-security-policy":
          "default-src 'none'; script-src 'self'; img-src data:; style-src 'unsafe-inline'",
      },
      body: `<!doctype html><title>Dynamic oracle</title><main>
      <div id="viewport" style="height:180px;overflow:auto;overflow-anchor:none">
        <div id="track" style="position:relative;height:540px"></div>
      </div>
    </main>`,
    }),
  );
  await page.route(entry, (route) =>
    route.fulfill({ contentType: "text/javascript", body: bundle }),
  );
  await page.goto(url);

  await page.evaluate((mode) => {
    const viewport = document.querySelector("#viewport");
    const track = document.querySelector("#track");
    const main = document.querySelector("main");
    let latest = 0;
    let count = mode === "complete" ? 6 : 9;
    track.style.height = count * 60 + "px";
    let timer;
    let final = mode !== "stream" && mode !== "stall";
    const top =
      mode === "complete" ||
      mode === "cancel" ||
      mode === "source" ||
      mode === "replacement"
        ? 180
        : 0;
    let clicks = 0;
    let expansions = 0;
    let recycled = 0;
    const slots = Array.from({ length: 4 }, (_, slot) => {
      const turn = document.createElement("article");
      turn.dataset.testid = "conversation-turn-" + [20, 3, 97, 8][slot];
      turn.style.position = "absolute";
      turn.style.height = "60px";
      return turn;
    });
    document.addEventListener("click", () => clicks++);
    main.addEventListener(
      "toggle",
      ({ target }) => {
        if (target.open) expansions++;
      },
      true,
    );

    window.__ackReady = false;
    function render() {
      let first = Math.min(Math.floor(viewport.scrollTop / 60), count - 3);
      if (mode === "gap" && first > 0) first = 5;
      const values = Array.from(
        { length: Math.min(4, count - first) },
        (_, i) => first + i,
      );
      const postAckModes = [
        "mutation",
        "duplicate",
        "insert",
        "prepend",
        "persisted-order",
      ];
      const revisiting = postAckModes.includes(mode)
        ? Boolean(window.__ackReady)
        : first > 0;
      if (revisiting && mode === "insert") {
        // Insert m99 between two already-acknowledged messages (m0 and m1) so unexpected-insertion affects processed prefix.
        values.splice(0, values.length, 0, 99, 1, 2);
      }
      if (revisiting && mode === "prepend")
        values.splice(0, values.length, 99, 0, 1, 2);
      if ((mode === "order" || mode === "persisted-order") && revisiting)
        [values[0], values[1]] = [values[1], values[0]];
      const nodes = values.map((index, slot) => {
        const turn = slots[slot];
        if (
          turn.firstElementChild?.dataset.messageId !== "m" + index &&
          turn.isConnected
        )
          recycled++;
        turn.style.top = index * 60 + "px";
        const role = index % 2 ? "assistant" : "user";
        const id =
          mode === "missing" && index === 5
            ? ""
            : `data-message-id="m${mode === "duplicate" && revisiting && slot === 1 ? values[0] : index}"`;
        const text = index === 0 || index === 6 ? "Repeat" : "Message " + index;
        const markup =
          index === 2 && mode === "representation"
            ? revisiting
              ? "<p>తెలు<span>గు हिंदी 中文 👩‍💻</span></p>"
              : "<p>తెలుగు हिंदी 中文 👩‍💻</p>"
            : index === values[0] && mode === "mutation" && revisiting
              ? "<p>Different source text</p>"
              : (index === 2 && mode === "asset") ||
                  ([0, 6].includes(index) && mode === "asset-selected")
                ? '<p>Picture <img alt="Fixture pixel"></p>'
                : index === 3
                  ? '<p><strong>Café</strong><br><code>  x\t </code><math><mi>x</mi></math></p><details><summary>More</summary><p>Expanded payload</p></details><button>Never click</button><div data-testid="thought-summary"><details><summary>Thinking</summary>Ignored</details></div>'
                  : `<p>${index === 1 && !final ? "Draft" : text}</p>`;
        turn.innerHTML = `<div data-message-author-role="${role}" ${id}>${markup}</div>`;
        if (index === 1 && !final) turn.setAttribute("aria-busy", "true");
        else turn.removeAttribute("aria-busy");
        return turn;
      });
      track.replaceChildren(...nodes);
      const image = track.querySelector("img");
      if (image) {
        setTimeout(() => {
          image.src =
            "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
        }, 140);
      }
    }

    viewport.scrollTop = top;
    latest = viewport.scrollTop;
    render();
    viewport.addEventListener("scroll", () => {
      if (latest === viewport.scrollTop) return;
      latest = viewport.scrollTop;
      main.setAttribute("aria-busy", "true");
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (
          (mode === "infinite" || (mode === "complete" && count === 6)) &&
          latest + viewport.clientHeight >= track.clientHeight - 1
        ) {
          count += 3;
          track.style.height = count * 60 + "px";
        }
        render();
        main.removeAttribute("aria-busy");
      }, 70);
    });
    window.finishStream = () => {
      final = true;
      render();
    };
    window.observeFixture = () => ({
      top: viewport.scrollTop,
      expansions,
      clicks,
      recycled,
      count,
      open: viewport.querySelectorAll("details[open]").length,
    });
  }, scenario);
}

async function capture(page, scenario, limits = {}) {
  return page.evaluate(
    async ({ entry, scenario, limits }) => {
      const { captureDynamicChatGPT } = await import(entry);
      const progress = [];
      const controller = new AbortController();
      let changed = false;
      let streamingObserved = false;
      const original = window.observeFixture().top;
      const persisted = [];
      const result = await captureDynamicChatGPT(document, {
        ...(scenario.startsWith("asset") ? { collectAssets: true } : {}),
        ...(scenario === "asset-selected"
          ? { selectedMessageIndices: new Set([7]) }
          : {}),
        ...([
          "asset",
          "asset-selected",
          "mutation",
          "insert",
          "prepend",
          "duplicate",
          "persisted-order",
        ].includes(scenario) && {
          async onPersistBlock({ block, assets, sequence }) {
            persisted.push({
              id: block.provenance.sourceId,
              sequence,
              assets: await Promise.all(
                assets.map(async ({ blob, ref }) => ({
                  bytes: Array.from(new Uint8Array(await blob.arrayBuffer())),
                  mime: ref.mime,
                })),
              ),
            });
            if (persisted.length >= 3) window.__ackReady = true;
          },
        }),
        signal: controller.signal,
        limits: { sampleMs: 35, waitMs: 900, timeMs: 6500, ...limits },
        onProgress(event) {
          progress.push(event);
          if (
            !streamingObserved &&
            scenario === "stream" &&
            event.phase === "waiting"
          ) {
            streamingObserved = true;
            setTimeout(window.finishStream, 120);
          }
          if (changed || window.observeFixture().top === original) return;
          if (scenario === "cancel") {
            changed = true;
            controller.abort();
          }
          if (scenario === "source") {
            changed = true;
            history.replaceState(null, "", "/c/replaced");
          }
          if (scenario === "replacement") {
            changed = true;
            const root = document.querySelector("main");
            root.replaceWith(root.cloneNode(true));
          }
        },
      });
      return {
        ...result,
        persisted,
        progress,
        fixture: window.observeFixture(),
        original,
      };
    },
    { entry, scenario, limits },
  );
}

test("recovers rich, repeated messages in source order across lazy virtual windows", async ({
  page,
}) => {
  const requests = [];
  page.on("request", (request) => requests.push(request.url()));
  await setup(page);
  const result = await capture(page, "complete");
  expect(result.reason).toBe("unproven-edge");
  expect(result.coverage).toBe("incomplete"); // The unrecognized author button is diagnosed.
  expect(result.diagnostics.map(({ code }) => code)).toEqual([
    "unsupported-content",
  ]);
  expect(result.restoration.status).toBe("restored");
  expect(result.fixture.top).toBe(result.original);
  expect(result.fixture.open).toBe(0);
  expect(result.fixture.clicks).toBe(0);
  expect(result.fixture.expansions).toBeGreaterThan(0);
  expect(
    result.fixture.recycled,
    JSON.stringify({
      fixture: result.fixture,
      progress: result.progress,
      ids: result.snapshot?.blocks.map(({ provenance }) => provenance.sourceId),
    }),
  ).toBeGreaterThan(0);
  expect(result.fixture.count).toBe(9);
  expect(result.duplicateObservations).toBeGreaterThan(0);
  expect(
    result.progress.some(
      ({ phase, capturedUnits }) => phase === "waiting" && capturedUnits > 0,
    ),
  ).toBe(true);
  expect(
    result.progress.every(({ estimatedTotal }) => estimatedTotal === null),
  ).toBe(true);
  const snapshot = parseDocumentSnapshot(result.snapshot);
  expect(
    snapshot.blocks.map(({ provenance, role }) => [provenance.sourceId, role]),
  ).toEqual([
    ["m0", "user"],
    ["m1", "assistant"],
    ["m2", "user"],
    ["m3", "assistant"],
    ["m4", "user"],
    ["m5", "assistant"],
    ["m6", "user"],
    ["m7", "assistant"],
    ["m8", "user"],
  ]);
  const text = (value) => ({ type: "text", value });
  expect(
    snapshot.blocks.map(({ children }) =>
      children.map((child) => child.children),
    ),
  ).toEqual([
    [[text("Repeat")]],
    [[text("Message 1")]],
    [[text("Message 2")]],
    [
      [
        { ...text("Cafe\u0301"), marks: ["bold"] },
        { type: "break" },
        { type: "inline-code", value: "  x\t " },
        {
          type: "inline-math",
          math: {
            sourceKind: "mathml",
            displayMode: false,
            originalMathml:
              '<math xmlns="http://www.w3.org/1998/Math/MathML"><mi>x</mi></math>',
            diagnostic: "dom-serialized-mathml",
          },
        },
      ],
      [text("More")],
      [text("Expanded payload")],
    ],
    [[text("Message 4")]],
    [[text("Message 5")]],
    [[text("Repeat")]],
    [[text("Message 7")]],
    [[text("Message 8")]],
  ]);
  const preorder = snapshot.blocks.flatMap(({ children, ...parent }) => [
    parent,
    ...children,
  ]);
  expect(preorder.map((block) => block.provenance.sourceOrder)).toEqual(
    preorder.map((_, i) => i),
  );
  expect(new Set(preorder.map(({ id }) => id)).size).toBe(preorder.length);
  expect(requests).toEqual([url, entry]);
});

test("waits for streaming completion and terminates a stalled stream", async ({
  page,
}) => {
  await setup(page, "stream");
  const completed = await capture(page, "stream");
  expect(completed.reason).toBe("unproven-edge");
  expect(completed.snapshot.blocks[1].children[0].children[0].value).toBe(
    "Message 1",
  );
  expect(completed.progress.some(({ phase }) => phase === "waiting")).toBe(
    true,
  );
  await setup(page, "stall");
  const stalled = await capture(page, "stall", { waitMs: 140 });
  expect(stalled).toMatchObject({
    reason: "stream-timeout",
    snapshot: null,
    coverage: "incomplete",
    restoration: { status: "restored" },
  });
});

test("reports a bounded timeout when loading never clears", async ({
  page,
}) => {
  await setup(page, "loading-stall");
  await page
    .locator("main")
    .evaluate((main) => main.setAttribute("aria-busy", "true"));
  const result = await capture(page, "loading-stall", { waitMs: 140 });
  expect(result).toMatchObject({
    reason: "loading-timeout",
    coverage: "incomplete",
    snapshot: null,
    restoration: { status: "restored" },
  });
});

test("empty completeness evidence, missing identity, disjoint windows and ordering conflicts stay explicit", async ({
  page,
}) => {
  for (const [scenario, reason] of [
    ["missing", "missing-identity"],
    ["gap", "window-gap"],
    ["order", "ordering-conflict"],
  ]) {
    await setup(page, scenario);
    const result = await capture(page, scenario);
    expect(result.reason, scenario).toBe(reason);
    expect(result.coverage).toBe("incomplete");
    expect(result.restoration.status).toBe("restored");
    if (scenario === "order") expect(result.snapshot).toBeNull();
    else
      expect(
        parseDocumentSnapshot(result.snapshot).blocks.map(
          ({ provenance }) => provenance.sourceId,
        ),
      ).toEqual(
        scenario === "missing"
          ? ["m0", "m1", "m2", "m3", "m4"]
          : ["m0", "m1", "m2", "m3"],
      );
  }
  await setup(page, "unknown");
  // The single non-scrollable window supplies no total or terminal markers.
  await page.evaluate(() => {
    document.querySelector("#viewport").remove();
    document.querySelector("main").innerHTML =
      '<article data-testid="conversation-turn-10"><div data-message-author-role="user" data-message-id="known"><p>Only seen</p></div></article>';
  });
  const unknown = await capture(page, "unknown");
  expect(unknown).toMatchObject({
    reason: "unproven-edge",
    coverage: "unknown",
  });
});

test("bounds infinite scrolling and message, character and elapsed-time use", async ({
  page,
}) => {
  for (const [limits, reason] of [
    [{ steps: 9 }, "step-limit"],
    [{ messages: 6 }, "data-limit"],
    [{ characters: 5 }, "data-limit"],
    [{ timeMs: 5 }, "time-limit"],
  ]) {
    await setup(page, "infinite");
    const result = await capture(page, "infinite", limits);
    expect(result.reason).toBe(reason);
    expect(result.coverage).toBe("incomplete");
    expect(result.restoration.status).toBe("restored");
  }
});

test("cancellation restores scroll and source changes invalidate the result", async ({
  page,
}) => {
  for (const scenario of ["cancel", "source", "replacement"]) {
    await setup(page, scenario);
    const result = await capture(page, scenario);
    expect(result.snapshot).toBeNull();
    expect(result.reason).toBe(
      scenario === "cancel" ? "cancelled" : "source-lost",
    );
    expect(result.restoration.status).toBe(
      scenario === "cancel" ? "restored" : "unavailable",
    );
    if (scenario === "cancel") expect(result.fixture.top).toBe(result.original);
  }
});

test("compares equivalent rendering and measures exact Unicode UTF-8 bytes", async ({
  page,
}) => {
  await setup(page, "representation");
  const result = await capture(page, "representation");
  expect(result.reason).toBe("unproven-edge");
  const blocks = result.snapshot.blocks;
  expect(blocks.map((block) => block.provenance.sourceId)).toEqual(
    Array.from({ length: 9 }, (_, index) => "m" + index),
  );
  expect(blocks[2].children[0].children).toEqual([
    { type: "text", value: "తెలుగు हिंदी 中文 👩‍💻" },
  ]);
  expect(result.totalSerializedBytes).toBe(
    blocks.reduce(
      (sum, block) =>
        sum +
        Buffer.byteLength(
          JSON.stringify(block, (key, value) =>
            key === "id" || key === "sourceOrder" ? undefined : value,
          ),
          "utf8",
        ),
      0,
    ),
  );
});

test("resolves delayed assets across recycled windows before acknowledging blocks", async ({
  page,
}) => {
  await setup(page, "asset");
  const result = await capture(page, "asset");
  expect(result.reason).toBe("unproven-edge");
  expect(result.fixture.recycled).toBeGreaterThan(0);
  expect(result.persisted.map(({ id, sequence }) => [id, sequence])).toEqual(
    Array.from({ length: 9 }, (_, index) => ["m" + index, index]),
  );
  expect(result.persisted.flatMap(({ assets }) => assets)).toEqual([
    {
      mime: "image/png",
      bytes: Array.from(
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
          "base64",
        ),
      ),
    },
  ]);
});

test("does not persist unselected assets and can reacquire a shared asset for a later selection", async ({
  page,
}) => {
  await setup(page, "asset-selected");
  const result = await capture(page, "asset-selected");
  expect(result.reason).toBe("unproven-edge");
  expect(result.persisted).toEqual([
    {
      id: "m6",
      sequence: 0,
      assets: [
        {
          mime: "image/png",
          bytes: Array.from(
            Buffer.from(
              "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
              "base64",
            ),
          ),
        },
      ],
    },
  ]);
});

for (const [scenario, category] of [
  ["mutation", "content-changed"],
  ["duplicate", "duplicate-identity"],
  ["insert", "unexpected-insertion"],
  ["prepend", "unexpected-insertion"],
  ["persisted-order", "reversed-order"],
]) {
  test(`rejects ${scenario} after acknowledging the initial window`, async ({
    page,
  }) => {
    await setup(page, scenario);
    const result = await capture(page, scenario);
    expect(result).toMatchObject({
      reason: "ordering-conflict",
      snapshot: null,
    });
    expect(result.persistedCount).toBeGreaterThanOrEqual(3);
    expect(
      result.persisted.slice(0, 3).map(({ id, sequence }) => [id, sequence]),
    ).toEqual([
      ["m0", 0],
      ["m1", 1],
      ["m2", 2],
    ]);
    const detail = result.diagnostics.find(
      ({ code }) => code === "ordering-detail",
    );
    expect(detail.message).toContain(`(${category}) at downward traversal`);
    expect(detail.message).toContain(`acknowledged ${result.persistedCount}`);
    expect(detail.message).not.toMatch(/m[0-9]|Different source text/u);
    if (["prepend", "mutation", "persisted-order"].includes(scenario))
      expect(detail.message).toContain("processed prefix affected true");
  });
}

test("M4-01F (F-R02/F-R03/F-R17): records bounded privacy-safe continuity mismatch details in trace and classifies 0-category hash diffs as unclassified instead of multiple", async ({
  page,
}) => {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>M4-01F Trace Privacy</title></head>
  <body><main><div id="scroller" style="height: 320px; overflow-y: auto;">
    <div id="win" style="height: 1400px;"></div>
  </div></main></body></html>`;

  await page.route("https://chatgpt.com/c/m4-01f-trace", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: html,
    }),
  );
  await page.route("https://chatgpt.com/bundle/dynamic.js", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/javascript; charset=utf-8",
      body: bundle,
    }),
  );

  await page.goto("https://chatgpt.com/c/m4-01f-trace");
  const out = await page.evaluate(async () => {
    const { captureDynamicChatGPT } =
      await import("https://chatgpt.com/bundle/dynamic.js");
    const scroller = document.getElementById("scroller");
    const win = document.getElementById("win");

    async function runScenario(mode) {
      let ackCount = 0;
      let mutated = false;
      function render(mutate) {
        const m0Content =
          mode === "zero-cat"
            ? `<p><span class="katex"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mrow><mi>${mutate ? "y" : "x"}</mi></mrow><annotation encoding="application/x-tex">x</annotation></semantics></math></span></span></p>`
            : `<p>${mutate ? "SECRET_MUTATED_TEXT_XYZ" : "SECRET_ORIGINAL_TEXT_XYZ"}</p>`;
        win.innerHTML = [
          `<article data-testid="conversation-turn-1"><div data-message-author-role="user" data-message-id="raw-secret-id-0">${m0Content}</div></article>`,
          `<article data-testid="conversation-turn-2"><div data-message-author-role="assistant" data-message-id="raw-secret-id-1"><p>Second message</p></div></article>`,
          `<article data-testid="conversation-turn-3"><div data-message-author-role="user" data-message-id="raw-secret-id-2"><p>Third message</p></div></article>`,
          `<article data-testid="conversation-turn-4"><div data-message-author-role="assistant" data-message-id="raw-secret-id-3"><p>Fourth message</p></div></article>`,
          `<article data-testid="conversation-turn-5"><div data-message-author-role="user" data-message-id="raw-secret-id-4"><p>Fifth message</p></div></article>`,
        ].join("");
      }
      scroller.scrollTop = 0;
      render(false);
      const res = await captureDynamicChatGPT(document, {
        trace: true,
        limits: { maxSteps: 20, maxTimeMs: 8_000, waitMs: 500, sampleMs: 25 },
        onPersistBlock: async () => {
          ackCount++;
          if (ackCount >= 1 && !mutated) {
            mutated = true;
            render(true);
          }
        },
      });
      const detail = res.diagnostics.find((d) => d.code === "ordering-detail");
      const traceJson = JSON.stringify(res.trace ?? null);
      const conflictEvents = (res.trace?.events ?? []).filter(
        (e) =>
          e.kind === "reconcile" &&
          (e.outcome === "retry" || e.outcome === "conflict"),
      );
      return {
        reason: res.reason,
        detailMsg: detail?.message ?? "",
        traceBytes: new TextEncoder().encode(traceJson).byteLength,
        traceJson,
        conflictEvents,
      };
    }

    const textMut = await runScenario("text-mut");
    const zeroCat = await runScenario("zero-cat");
    return { textMut, zeroCat };
  });

  // 1. Text mutation records exact changedCategories & alias with zero private leakage
  expect(out.textMut.reason).toBe("ordering-conflict");
  expect(out.textMut.detailMsg).toContain("category text-whitespace");
  expect(out.textMut.traceBytes).toBeLessThanOrEqual(64 * 1024);
  expect(out.textMut.traceJson).not.toContain("SECRET_ORIGINAL_TEXT_XYZ");
  expect(out.textMut.traceJson).not.toContain("SECRET_MUTATED_TEXT_XYZ");
  expect(out.textMut.traceJson).not.toContain("raw-secret-id-");
  const finalTextConflict = out.textMut.conflictEvents.find(
    (e) => e.outcome === "conflict",
  );
  expect(finalTextConflict).toBeTruthy();
  expect(finalTextConflict.conflictAlias).toBe("M1");
  expect(finalTextConflict.conflictAcknowledged).toBe(true);
  expect(finalTextConflict.changedCategories).toEqual(["text-whitespace"]);
  expect(finalTextConflict.changedCategoryCount).toBe(1);
  expect(finalTextConflict.semanticHashEqual).toBe(false);
  expect(finalTextConflict.conflictRetryAttempt).toBe(2);

  // 2. Zero-category overall-hash mismatch reports "unclassified" (never "multiple")
  expect(out.zeroCat.reason).toBe("ordering-conflict");
  expect(out.zeroCat.detailMsg).toContain("category unclassified");
  expect(out.zeroCat.detailMsg).not.toContain("category multiple");
  const finalZeroConflict = out.zeroCat.conflictEvents.find(
    (e) => e.outcome === "conflict",
  );
  expect(finalZeroConflict).toBeTruthy();
  expect(finalZeroConflict.changedCategories).toEqual([]);
  expect(finalZeroConflict.changedCategoryCount).toBe(0);
});
