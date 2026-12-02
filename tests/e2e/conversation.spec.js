import { chromium, expect, test as base } from "@playwright/test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { serveConversation } from "../../experiments/poc-02-03/serve-fixture.mjs";
import { attachPopup } from "./chrome-action.js";
import { expectedMessages } from "./conversation-oracle.js";

const build = path.resolve(".output/chrome-mv3");
const test = base.extend({
  context: async ({}, use) => {
    const profiles = "D:/DevCache/Playwright/gpt-to-pdf-profiles";
    await mkdir(profiles, { recursive: true });
    const profile = await mkdtemp(path.join(profiles, "poc-02-03-"));
    try {
      const context = await chromium.launchPersistentContext(profile, {
        channel: "chromium",
        headless: false,
        timeout: 45000,
        chromiumSandbox: true,
        args: [
          "--disable-extensions-except=" + build,
          "--load-extension=" + build,
        ],
      });
      try {
        await use(context);
      } finally {
        await context.close();
      }
    } finally {
      await rm(profile, { recursive: true, force: true, maxRetries: 4 });
    }
  },
  harness: async ({ context }, use) => {
    const source = await context.newPage();
    await source.goto("chrome://extensions/");
    const id = await source
      .locator("extensions-item")
      .filter({ hasText: "GPT to PDF" })
      .getAttribute("id");
    expect(id).toMatch(/^[a-p]{32}$/u);
    const session = await context.browser().newBrowserCDPSession();
    await use({ context, source, id, session });
  },
});
let fixture;
test.beforeAll(async () => {
  fixture = await serveConversation();
});
test.afterAll(async () => {
  if (fixture)
    await new Promise((resolve, reject) =>
      fixture.server.close((error) => (error ? reject(error) : resolve())),
    );
});

const fixtureRoot = "[data-conversation-fixture]";
async function positions(page) {
  return page.evaluate(() => [
    [scrollX, scrollY],
    ...["[data-poc-outer]", "[data-poc-view]"].map((selector) => {
      const element = document.querySelector(selector);
      return [element.scrollLeft, element.scrollTop];
    }),
  ]);
}

async function nativePopup({ session, id, source }) {
  await source.bringToFront();
  const { targetInfos } = await session.send("Target.getTargets", {
    filter: [{ type: "tab" }],
  });
  const tab = targetInfos.find((target) => target.url === source.url());
  expect(tab).toBeDefined();
  await session.send("Extensions.triggerAction", {
    id,
    targetId: tab.targetId,
  });
  const url = "chrome-extension://" + id + "/popup.html";
  let popup;
  await expect
    .poll(async () => {
      const result = await session.send("Target.getTargets", {
        filter: [{ type: "page" }],
      });
      popup = result.targetInfos.find((target) => target.url === url);
      return popup?.url;
    })
    .toBe(url);
  return { url, command: await attachPopup(session, popup.targetId) };
}

async function start(harness) {
  const { context } = harness;
  const { command, url } = await nativePopup(harness);
  async function evaluate(expression) {
    return (
      await command("Runtime.evaluate", { expression, returnByValue: true })
    ).result.value;
  }
  const button =
    "Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === 'Capture synthetic conversation')";
  await expect
    .poll(
      () =>
        evaluate(
          "Array.from(document.querySelectorAll('button')).map(b => b.textContent.trim())",
        ),
      { timeout: 12_000 },
    )
    .toContain("Capture synthetic conversation");
  const center = await evaluate(
    "(() => { const r = (" +
      button +
      ").getBoundingClientRect(); return { x:r.left+r.width/2, y:r.top+r.height/2 }; })()",
  );

  const before = new Set(context.pages());
  for (const type of ["mousePressed", "mouseReleased"]) {
    await command("Input.dispatchMouseEvent", {
      type,
      ...center,
      button: "left",
      clickCount: 1,
    });
  }
  let report;
  await expect
    .poll(
      async () => {
        report = context
          .pages()
          .find(
            (page) =>
              page
                .url()
                .startsWith(
                  "chrome-extension://" + harness.id + "/conversation.html",
                ) && !before.has(page),
          );
        return (
          report?.url().split("#")[0] ??
          (await (async () => {
            try {
              return await evaluate(
                "document.querySelector('[role=status]')?.textContent",
              );
            } catch {
              return undefined;
            }
          })())
        );
      },
      { timeout: 18_000 },
    )
    .toBe("chrome-extension://" + harness.id + "/conversation.html");
  await expect(
    report.getByRole("heading", { name: "Synthetic conversation capture" }),
  ).toBeVisible();
  return { report, popupUrl: url };
}

async function load({ source }, route) {
  await source.goto(fixture.base + route);
  await expect(source.locator(fixtureRoot)).toHaveAttribute(
    "data-ready",
    "yes",
  );
  return positions(source);
}

async function finished(page) {
  const result = page.getByLabel("Synthetic capture report");
  await expect(result).not.toHaveText("", { timeout: 22_000 });
  return JSON.parse(await result.textContent());
}

test("production toolbar capture preserves the full oracle through virtualization and restores nested scroll", async ({
  harness,
}) => {
  const { source, context, session } = harness;
  const http = [];
  context.on("request", (request) => {
    if (/^https?:/u.test(request.url()))
      http.push([request.method(), request.url()]);
  });
  const original = await load(harness, "complete");
  expect(original[1][1]).toBeGreaterThan(0);
  expect(original[2][1]).toBeGreaterThan(0);
  const initial = await source
    .locator("[data-poc-track] article[data-branch='active']:not([hidden])")
    .count();
  expect(initial).toBeLessThan(expectedMessages.length);
  const { report, popupUrl } = await start(harness);
  await expect
    .poll(async () =>
      (
        await session.send("Target.getTargets", { filter: [{ type: "page" }] })
      ).targetInfos.some(({ url }) => url === popupUrl),
    )
    .toBe(false);
  await expect(report.getByRole("status")).toContainText(
    /Capture (streaming|up|down|loading)/u,
  );
  const result = await finished(report);
  expect(result).toMatchObject({
    outcome: "known-complete",
    scope: "active-branch",
    expectedCount: 12,
    capturedCount: 12,
    missing: [],
    extra: [],
    gaps: [],
    orderingErrors: 0,
    windowsWithoutOverlap: 0,
    reason: "edges",
    restoration: "restored",
    origins: original,
    expansions: 1,
    messages: expectedMessages,
  });
  expect(result.messages).toHaveLength(12);
  expect(result.duplicateObservations).toBeGreaterThan(0);
  expect(result.overlapTransitions).toBeGreaterThan(0);
  expect(result.recycledSlots).toBeGreaterThan(0);
  expect(result.streamingUpdates).toBeGreaterThan(0);
  console.log(
    "complete fixture metrics",
    JSON.stringify({
      observed: result.observedCount,
      duplicateObservations: result.duplicateObservations,
      overlapTransitions: result.overlapTransitions,
      recycledSlots: result.recycledSlots,
      streamingUpdates: result.streamingUpdates,
      origins: result.origins,
    }),
  );
  await expect(source.locator(fixtureRoot)).toHaveAttribute(
    "data-trapped",
    "0",
  );
  await expect(source.locator(fixtureRoot)).toHaveAttribute(
    "data-expansions",
    "1",
  );
  for (const direction of ["older", "newer"]) {
    await expect(source.locator(fixtureRoot)).toHaveAttribute(
      "data-" + direction + "-loads",
      /^[1-9]\d*$/u,
    );
  }
  expect(await positions(source)).toEqual(original);
  expect(http.sort()).toEqual(
    ["complete", "fixture.css", "fixture.mjs"]
      .map((route) => ["GET", fixture.base + route])
      .sort(),
  );
  await report.getByRole("button", { name: "Clear report" }).click();
  await expect(report.getByLabel("Synthetic capture report")).toBeEmpty();
});

test("reports missing IDs, unproven coverage and a recoverable ordering conflict", async ({
  harness,
}) => {
  for (const [route, expected] of [
    [
      "missing",
      {
        outcome: "incomplete",
        reason: "edges",
        missing: ["m03"],
        expectedCount: 12,
        capturedCount: 11,
        gaps: [[1, 3]],
      },
    ],
    [
      "unknown",
      {
        outcome: "unknown",
        reason: "unproven-edge",
        missing: null,
        expectedCount: null,
        capturedCount: 12,
      },
    ],
    [
      "conflict",
      {
        outcome: "failed",
        reason: "ordering-conflict",
        messages: [],
        orderingErrors: 1,
      },
    ],
  ]) {
    const original = await load(harness, route);
    const { report } = await start(harness);
    expect(await finished(report)).toMatchObject({
      ...expected,
      restoration: "restored",
    });
    expect(await positions(harness.source)).toEqual(original);
    await report.close();
  }
});

test("bounds infinite scrolling and stalled streaming with distinct failure evidence", async ({
  harness,
}) => {
  for (const [route, reason] of [
    ["infinite", "step-limit"],
    ["stall", "stream-timeout"],
  ]) {
    const original = await load(harness, route);
    const { report } = await start(harness);
    const result = await finished(report);
    expect(result).toMatchObject({
      outcome: "incomplete",
      reason,
      restoration: "restored",
    });
    if (route === "stall") {
      expect(result.missing).toContain("m07");
      expect(result.messages.map(({ id }) => id)).not.toContain("m07");
      expect(result.streamingUpdates).toBeGreaterThan(0);
      console.log(
        "stalled fixture metrics",
        JSON.stringify({
          observed: result.observedCount,
          duplicateObservations: result.duplicateObservations,
          overlapTransitions: result.overlapTransitions,
          recycledSlots: result.recycledSlots,
          streamingUpdates: result.streamingUpdates,
          origins: result.origins,
        }),
      );
    } else {
      expect(result.expectedCount).toBeNull();
      expect(result.capturedCount).toBeGreaterThan(12);
    }
    expect(await positions(harness.source)).toEqual(original);
    await report.close();
  }
});

test("reopening the toolbar keeps the original job and cancellation releases the job", async ({
  harness,
}) => {
  const original = await load(harness, "stall");
  const { report, popupUrl } = await start(harness);
  await expect(report.getByRole("status")).toContainText("Capture streaming");
  await expect
    .poll(async () =>
      (
        await harness.session.send("Target.getTargets", {
          filter: [{ type: "page" }],
        })
      ).targetInfos.some(({ url }) => url === popupUrl),
    )
    .toBe(false);
  const { report: competing } = await start(harness);
  await expect(competing.getByRole("status")).toHaveText(
    "A synthetic capture is already running.",
  );
  await competing.close();
  await report.getByRole("button", { name: "Cancel capture" }).click();
  const result = await finished(report);
  expect(result).toMatchObject({
    outcome: "cancelled",
    reason: "cancelled",
    restoration: "restored",
    messages: [],
  });
  expect(await positions(harness.source)).toEqual(original);
  const scroll = await harness.source
    .locator(fixtureRoot)
    .getAttribute("data-scroll-events");
  await expect
    .poll(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return harness.source
        .locator(fixtureRoot)
        .getAttribute("data-scroll-events");
    })
    .toBe(scroll);
  await report.close();

  await load(harness, "complete");
  const { report: retry } = await start(harness);
  expect(await finished(retry)).toMatchObject({ outcome: "known-complete" });
});

test("cancellation after scroll movement restores the original inner offset", async ({
  harness,
}) => {
  const original = await load(harness, "infinite");
  const { report } = await start(harness);
  await expect
    .poll(async () => (await positions(harness.source))[2][1])
    .not.toBe(original[2][1]);
  await report.getByRole("button", { name: "Cancel capture" }).click();
  expect(await finished(report)).toMatchObject({
    outcome: "cancelled",
    restoration: "restored",
    messages: [],
  });
  expect(await positions(harness.source)).toEqual(original);
});

for (const [event, disrupt] of [
  ["same-URL reload", async ({ source }) => source.reload()],
  [
    "navigation to a different fixture",
    async ({ source }) => source.goto(fixture.base + "complete"),
  ],
  [
    "conversation identity replacement",
    async ({ source }) =>
      source.locator(fixtureRoot).evaluate((root) => {
        root.dataset.conversation = "replacement";
      }),
  ],
  ["tab closure", async ({ source }) => source.close()],
]) {
  test(
    "source " + event + " stops capture without mixing content",
    async ({ harness }) => {
      await load(harness, "stall");
      const { report } = await start(harness);
      await expect(report.getByRole("status")).toContainText(
        "Capture streaming",
      );
      await disrupt(harness);
      expect(await finished(report)).toMatchObject({
        outcome: "failed",
        reason: "source-lost",
        restoration: "unavailable",
        messages: [],
      });
    },
  );
}
