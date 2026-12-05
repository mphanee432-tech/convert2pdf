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
          "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'",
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

    function render() {
      let first = Math.min(Math.floor(viewport.scrollTop / 60), count - 3);
      if (mode === "gap" && first > 0) first = 5;
      const values = Array.from(
        { length: Math.min(4, count - first) },
        (_, i) => first + i,
      );
      if (mode === "order" && first > 0)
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
            : `data-message-id="m${index}"`;
        const text = index === 0 || index === 6 ? "Repeat" : "Message " + index;
        const markup =
          index === 3
            ? '<p><strong>Café</strong><br><code>  x\t </code><math><mi>x</mi></math></p><details><summary>More</summary><p>Expanded payload</p></details><button>Never click</button><div data-testid="thought-summary"><details><summary>Thinking</summary>Ignored</details></div>'
            : `<p>${index === 1 && !final ? "Draft" : text}</p>`;
        turn.innerHTML = `<div data-message-author-role="${role}" ${id}>${markup}</div>`;
        if (index === 1 && !final) turn.setAttribute("aria-busy", "true");
        else turn.removeAttribute("aria-busy");
        return turn;
      });
      track.replaceChildren(...nodes);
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
      const result = await captureDynamicChatGPT(document, {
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
