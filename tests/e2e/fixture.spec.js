import { chromium, expect, test as base } from "@playwright/test";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { serveFixture } from "../../experiments/poc-01/serve-fixture.mjs";
import { attachPopup } from "./chrome-action.js";
import { extractFixture } from "../../src/poc-01/extract.ts";
import { toMarkdown } from "../../src/poc-01/markdown.ts";
import { parseCapture } from "../../src/poc-01/udm.ts";

const code = "  if (x) {\n    keep();  \n  }\n  \x60\x60\x60\n";
const languages = "తెలుగు हिन्दी العربية 中文 e\u0301 ∀x ∈ ℝ ⇒ x² ≥ 0";

const test = base.extend({
  profile: async ({}, use) => {
    const profiles = "D:/DevCache/Playwright/gpt-to-pdf-profiles";
    await mkdir(profiles, { recursive: true });
    const profile = await mkdtemp(path.join(profiles, "poc-01-"));
    try {
      await use(profile);
    } finally {
      await rm(profile, { recursive: true, force: true, maxRetries: 4 });
    }
  },
  context: async ({ profile }, use) => {
    const build = path.resolve(".output/chrome-mv3");
    const context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      headless: false,
      timeout: 45_000,
      chromiumSandbox: true,
      acceptDownloads: true,
      downloadsPath: profile,
      args: [
        `--disable-extensions-except=${build}`,
        `--load-extension=${build}`,
      ],
    });
    try {
      await use(context);
    } finally {
      await context.close();
    }
  },
});

let fixture;
test.beforeAll(async () => {
  fixture = await serveFixture();
});
test.afterAll(async () => {
  await new Promise((resolve, reject) =>
    fixture.server.close((error) => (error ? reject(error) : resolve())),
  );
});

test("extracts the independent fixture truth and serializes exact UTF-8 Markdown", async ({
  page,
}) => {
  await page.goto(fixture.url);
  const result = parseCapture(await page.evaluate(extractFixture, fixture.url));
  expect(result.ok).toBe(true);
  const { document } = result;
  const { blocks } = document;
  expect(
    blocks.map(({ type, provenance }) => [type, provenance.sourceOrder]),
  ).toEqual([
    ["heading", 0],
    ["paragraph", 1],
    ["heading", 2],
    ["paragraph", 3],
    ["paragraph", 4],
    ["paragraph", 5],
    ["list", 6],
    ["list", 11],
    ["code", 13],
    ["paragraph", 14],
    ["table", 15],
    ["paragraph", 16],
  ]);
  expect(blocks[2]).toMatchObject({
    level: 2,
    children: [{ type: "text", value: "Languages and mathematics" }],
  });
  expect(blocks[3].children).toEqual([{ type: "text", value: languages }]);
  const repeated = [{ type: "text", value: "Genuine repeat." }];
  expect(blocks[4].children).toEqual(repeated);
  expect(blocks[5].children).toEqual(repeated);
  expect(blocks[4].id).not.toBe(blocks[5].id);
  expect(blocks[6]).toMatchObject({
    ordered: true,
    start: 3,
    items: [
      [
        { type: "paragraph", children: [{ value: " Third " }] },
        {
          type: "list",
          ordered: false,
          items: [
            [
              {
                type: "paragraph",
                children: [
                  { value: "Nested " },
                  { type: "inline-code", value: "a\x60b" },
                ],
              },
            ],
          ],
        },
      ],
      [{ type: "paragraph", children: [{ value: "Fourth" }] }],
    ],
  });
  expect(blocks[8].value).toBe(code);
  expect(
    blocks[9].children.filter(
      (node) => node.type !== "text" || node.value !== " ",
    ),
  ).toEqual([
    {
      type: "link",
      href: fixture.url + "#safe",
      children: [{ type: "text", value: "Local reference" }],
    },
    { type: "text", value: " and " },
    { type: "text", value: "Blocked link" },
    { type: "text", value: ". " },
  ]);
  expect(
    blocks[10].rows.map((row) => row.map((cell) => cell[0].value)),
  ).toEqual([
    ["Symbol", "Meaning"],
    ["∑", "sum | total"],
    ["π", "constant"],
  ]);
  expect(document.header.coverage).toBe("incomplete");
  expect(document.diagnostics.map(({ code }) => code)).toEqual([
    "unsafe-link",
    "unsupported-content",
    "unsupported-content",
  ]);

  expect(toMarkdown(document)).toBe(expectedMarkdown(fixture.url));
});

function expectedMarkdown(url) {
  // Golden Markdown is independently authored from the fixture semantics.
  return [
    "# Static capture",
    "",
    "<strong>Bold</strong>, <em>italic</em>, and <del>removed</del>. Literal \\* \\[x\\] \\<tag\\> \\| \\# \\$.",
    "",
    "## Languages and mathematics",
    "",
    languages,
    "",
    "Genuine repeat.",
    "",
    "Genuine repeat.",
    "",
    "3. Third",
    "",
    "   - Nested \x60\x60a\x60b\x60\x60",
    "4. Fourth",
    "",
    "- Separate list",
    "",
    "\x60\x60\x60\x60",
    ...code.slice(0, -1).split("\n"),
    "\x60\x60\x60\x60",
    "",
    "[Local reference](<" + url + "#safe>) and Blocked link.",
    "",
    "| Symbol | Meaning |",
    "| --- | --- |",
    "| ∑ | sum \\| total |",
    "| π | constant |",
    "",
    "Unsupported  and subscript.",
    "",
  ].join("\n");
}

test("the installed toolbar action grants access and requests a local Markdown download", async ({
  page,
  context,
  profile,
}) => {
  await page.goto("chrome://extensions/");
  const id = await page
    .locator("extensions-item")
    .filter({ hasText: "GPT to PDF" })
    .getAttribute("id");
  expect(id).toMatch(/^[a-p]{32}$/u);
  const requests = [];
  context.on("request", (request) => requests.push(request.url()));
  await page.goto(fixture.url);
  await page.bringToFront();

  const session = await context.browser().newBrowserCDPSession();
  await session.send("Browser.setDownloadBehavior", {
    behavior: "allowAndName",
    downloadPath: profile,
    eventsEnabled: true,
  });
  const downloads = [];
  const completed = [];
  session.on("Browser.downloadWillBegin", (event) => downloads.push(event));
  session.on("Browser.downloadProgress", (event) => {
    if (event.state === "completed") completed.push(event.guid);
  });

  const { targetInfos } = await session.send("Target.getTargets", {
    filter: [{ type: "tab" }],
  });
  const tab = targetInfos.find((target) => target.url === fixture.url);
  expect(tab).toBeDefined();
  await session.send("Extensions.triggerAction", {
    id,
    targetId: tab.targetId,
  });
  const popupUrl = "chrome-extension://" + id + "/popup.html";
  let popup;
  await expect
    .poll(async () => {
      const result = await session.send("Target.getTargets", {
        filter: [{ type: "page" }],
      });
      popup = result.targetInfos.find((target) => target.url === popupUrl);
      return popup?.url;
    })
    .toBe(popupUrl);

  const command = await attachPopup(session, popup.targetId);
  session.on("Target.receivedMessageFromTarget", ({ message }) => {
    const event = JSON.parse(message);
    if (event.method === "Network.requestWillBeSent")
      requests.push(event.params.request.url);
  });
  await command("Network.enable");
  const evaluate = async (expression) => {
    const result = await command("Runtime.evaluate", {
      expression,
      returnByValue: true,
    });
    return result.result.value;
  };
  const button =
    "Array.from(document.querySelectorAll('button')).find((el) => el.textContent?.trim() === 'Capture fixture and download Markdown')";
  await expect
    .poll(() => evaluate(button + "?.textContent"))
    .toBe("Capture fixture and download Markdown");
  const center = await evaluate(
    "(() => { const r = " +
      button +
      ".getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()",
  );
  for (const type of ["mousePressed", "mouseReleased"]) {
    await command("Input.dispatchMouseEvent", {
      type,
      ...center,
      button: "left",
      clickCount: 1,
    });
  }

  await expect
    .poll(() =>
      evaluate("document.querySelector('[role=status]')?.textContent"),
    )
    .toBe(
      "Download requested with omissions or fallbacks. Check Chrome Downloads.",
    );
  expect(
    await evaluate(
      "document.querySelector('[aria-label=\"Export warnings\"]').textContent",
    ),
  ).toContain("unsafe or invalid link destination was omitted");
  await expect.poll(() => completed.length).toBe(1);
  expect(downloads).toHaveLength(1);
  expect(downloads[0]).toMatchObject({
    guid: completed[0],
    suggestedFilename: "gpt-to-pdf-poc-01.md",
  });
  expect(
    downloads[0].url.startsWith("blob:chrome-extension://" + id + "/"),
  ).toBe(true);
  expect(completed[0]).toMatch(/^[0-9a-f-]{36}$/u);
  expect(await readFile(path.join(profile, completed[0]))).toEqual(
    Buffer.from(expectedMarkdown(fixture.url), "utf8"),
  );
  expect(
    requests.filter(
      (url) => !url.startsWith("blob:chrome-extension://" + id + "/"),
    ),
  ).toEqual([fixture.url]);
});

test("rejects unmatched or unmarked source documents and aborts bounded capture without truncation", async ({
  page,
}) => {
  await page.goto(fixture.url);
  const wrong = await page.evaluate(extractFixture, fixture.url + "#stale");
  expect(wrong).toMatchObject({
    ok: false,
    diagnostic: { code: "fixture-required", severity: "error" },
  });
  await page
    .locator("main")
    .evaluate((main) => main.removeAttribute("data-gpt-to-pdf-fixture"));
  expect(await page.evaluate(extractFixture, fixture.url)).toMatchObject({
    ok: false,
    diagnostic: { code: "fixture-required" },
  });
  await page.reload();
  for (const limit of ["text", "depth", "nodes"]) {
    await page.locator("main").evaluate((main, limit) => {
      const section = document.createElement("section");
      if (limit === "text") section.textContent = "x".repeat(100_001);
      if (limit === "nodes")
        for (let i = 0; i < 2_001; i++)
          section.append(document.createElement("span"));
      if (limit === "depth") {
        let nested = section;
        for (let i = 0; i < 25; i++) {
          const child = document.createElement("div");
          nested.append(child);
          nested = child;
        }
      }
      main.append(section);
    }, limit);
    expect(
      parseCapture(await page.evaluate(extractFixture, fixture.url)),
    ).toMatchObject({
      ok: false,
      diagnostic: { code: "capture-limit", severity: "error" },
    });
    await page.reload();
  }
});

test("the native toolbar binds an isolated sender and persists the exact fixture through MV3", async ({
  page,
  context,
}) => {
  const requests = [];
  context.on("request", (request) => requests.push(request.url()));
  await page.route(fixture.url, async (route) => {
    const response = await route.fetch();
    const headers = response.headers();
    headers["content-security-policy"] += "; frame-src 'self'";
    await route.fulfill({ response, headers });
  });
  await page.goto(fixture.url);
  await page.bringToFront();
  const browser = await context.browser().newBrowserCDPSession();
  const worker =
    context
      .serviceWorkers()
      .find((item) => item.url().endsWith("/background.js")) ??
    (await context.waitForEvent("serviceworker"));
  const id = new URL(worker.url()).hostname;
  const popupUrl = "chrome-extension://" + id + "/popup.html";
  const driver = await context.newPage();
  await driver.goto("chrome-extension://" + id + "/conversation.html");
  await page.bringToFront();

  async function openPopup() {
    const findPopup = async () => {
      const result = await browser.send("Target.getTargets", {
        filter: [{ type: "page" }],
      });
      return result.targetInfos.find((target) => target.url === popupUrl);
    };
    const previous = await findPopup();
    if (previous) {
      await browser
        .send("Target.closeTarget", { targetId: previous.targetId })
        .catch((error) => {
          if (!String(error).includes("No target with given id found")) {
            throw error;
          }
        });
      await expect
        .poll(async () => (await findPopup())?.targetId)
        .toBeUndefined();
    }
    const { targetInfos } = await browser.send("Target.getTargets", {
      filter: [{ type: "tab" }],
    });
    const tab = targetInfos.find((target) => target.url === page.url());
    expect(tab).toBeDefined();
    await browser.send("Extensions.triggerAction", {
      id,
      targetId: tab.targetId,
    });
    let popup;
    await expect
      .poll(async () => {
        popup = await findPopup();
        return popup?.url;
      })
      .toBe(popupUrl);
    const popupCommand = await attachPopup(browser, popup.targetId);
    return async (expression) => {
      const result = await popupCommand("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      expect(result.exceptionDetails).toBeUndefined();
      return result.result.value;
    };
  }

  let evaluate = await openPopup();
  async function evaluatePopup(expression) {
    try {
      return await evaluate(expression);
    } catch (error) {
      // Chrome rejected delivery to the detached popup target before evaluating.
      if (!String(error).includes("No session with given id")) throw error;
      evaluate = await openPopup();
      return evaluate(expression);
    }
  }
  let targetTabId = await evaluate(
    "chrome.tabs.query({active:true,lastFocusedWindow:true}).then(([tab]) => tab.id)",
  );
  const popupSend = (message) =>
    evaluatePopup(
      "chrome.runtime.sendMessage(" + JSON.stringify(message) + ")",
    );
  const newCapture = () => ({
    type: "capture:start",
    sessionId: crypto.randomUUID(),
    jobId: crypto.randomUUID(),
    documentId: crypto.randomUUID(),
    targetTabId,
    sourceUrl: page.url(),
    scope: "main",
  });
  const capture = newCapture();
  const { documentId, jobId, sessionId } = capture;
  const association = { documentId, jobId, sessionId };
  const started = await popupSend(capture);
  expect(started).toMatchObject({
    ok: true,
    sourceDocumentId: expect.any(String),
  });

  async function inject(fn, args, tabId = targetTabId, allFrames = false) {
    const target = { tabId, allFrames };
    const expression =
      "chrome.scripting.executeScript({target:" +
      JSON.stringify(target) +
      ",func:" +
      fn.toString() +
      ",args:" +
      JSON.stringify(args) +
      "})";
    const results = await driver.evaluate(expression);
    return allFrames ? results : results[0].result;
  }
  const fromSource = (message) =>
    inject((payload) => chrome.runtime.sendMessage(payload), [message]);

  const sourceFailure = {
    type: "capture:fail",
    sessionId,
    jobId,
    code: "fixture",
    message: "Fixture error",
  };
  await page.evaluate(async () => {
    const frame = document.createElement("iframe");
    frame.src = location.pathname;
    await new Promise((resolve) => {
      frame.onload = resolve;
      document.body.append(frame);
    });
  });
  const frameResults = await inject(
    (payload) =>
      window !== window.top ? chrome.runtime.sendMessage(payload) : null,
    [sourceFailure],
    targetTabId,
    true,
  );
  expect(frameResults.find(({ frameId }) => frameId !== 0)?.result).toEqual({
    ok: false,
    code: "frame-mismatch",
  });
  await page.locator("iframe").evaluate((element) => element.remove());

  const boundPage = page;
  const wrongTab = await context.newPage();
  await wrongTab.goto(fixture.url + "#wrong-tab");
  page = wrongTab;
  await page.bringToFront();
  evaluate = await openPopup();
  const wrongTabId = await driver.evaluate(
    "chrome.tabs.query({active:true,lastFocusedWindow:true}).then(([tab]) => tab.id)",
  );
  expect(wrongTabId).not.toBe(targetTabId);
  expect(
    await inject(
      (payload) => chrome.runtime.sendMessage(payload),
      [sourceFailure],
      wrongTabId,
    ),
  ).toEqual({ ok: false, code: "tab-mismatch" });
  await wrongTab.close();
  page = boundPage;
  await page.bringToFront();
  evaluate = await openPopup();

  expect(
    await fromSource({ type: "session:end", sessionId, reason: "user-close" }),
  ).toMatchObject({ ok: false, code: "unauthorized-sender-role" });
  expect(
    await fromSource({
      type: "capture:fail",
      sessionId: "wrong-session",
      jobId,
      code: "fixture",
      message: "Fixture error",
    }),
  ).toMatchObject({ ok: false, code: "session-mismatch" });
  expect(
    await fromSource({
      type: "capture:fail",
      sessionId,
      jobId: "wrong-job",
      code: "fixture",
      message: "Fixture error",
    }),
  ).toMatchObject({ ok: false, code: "job-mismatch" });
  expect(
    await fromSource({
      type: "capture:fail",
      sessionId,
      jobId,
      code: "fixture",
      message: "x".repeat(300_000),
    }),
  ).toMatchObject({ ok: false, code: "message-budget-exceeded" });

  await page.evaluate(() => history.pushState(null, "", "#same-document"));
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==";
  const data = await inject(
    async ({ association, png }) => {
      const main = document.querySelector("main");
      const blocks = Array.from(
        main.querySelectorAll(
          "h2, p:nth-child(4), p:nth-child(5), p:nth-child(6), pre code",
        ),
      ).map((node, sourceOrder) => {
        const base = {
          id: "block-" + sourceOrder,
          provenance: { sourceOrder },
        };
        const value = node.textContent;
        const children = [{ type: "text", value }];
        if (node.tagName === "H2")
          return { ...base, type: "heading", level: 2, children };
        if (node.tagName === "CODE") return { ...base, type: "code", value };
        return { ...base, type: "paragraph", children };
      });
      const img = document.createElement("img");
      img.src = "data:image/png;base64," + png;
      img.alt = "Fixture pixel";
      main.append(img);
      const [metadata, base64] = img.src.split(",");
      const ref = {
        id: "pixel",
        kind: "raster",
        mime: metadata.split(":")[1].split(";")[0],
        bytes: atob(base64).length,
        alt: img.alt,
      };
      blocks.push({
        id: "block-" + blocks.length,
        provenance: { sourceOrder: blocks.length },
        type: "image",
        assetId: ref.id,
        alt: img.alt,
      });
      const asset = await chrome.runtime.sendMessage({
        ...association,
        type: "capture:asset",
        ref,
        base64,
      });
      const chunk = await chrome.runtime.sendMessage({
        ...association,
        type: "capture:chunk",
        sequence: 0,
        chunk: { chunkIndex: 0, blocks },
      });
      const complete = await chrome.runtime.sendMessage({
        ...association,
        type: "capture:complete",
        finalSequence: 0,
        header: {
          schemaVersion: "1.0.0-draft.1",
          id: association.documentId,
          metadata: {
            title: document.title,
            capturedAt: new Date().toISOString(),
          },
          source: { adapterId: "fixture", scope: "main" },
          coverage: "unknown",
          stopReason: "fixture-subset",
        },
        diagnostics: [],
        restoration: { status: "not-needed" },
      });
      return { asset, chunk, complete };
    },
    [{ association, png }],
  );
  expect(data.asset).toMatchObject({ ok: true, asset: { assetId: "pixel" } });
  expect(data.chunk).toMatchObject({
    ok: true,
    ack: { stage: "persisted", sequence: 0 },
  });
  expect(data.complete).toMatchObject({
    ok: true,
    header: { coverage: "unknown" },
  });

  const read = { type: "document:read", sessionId, documentId };
  const oracle = [
    {
      type: "heading",
      level: 2,
      children: [{ type: "text", value: "Languages and mathematics" }],
    },
    { type: "paragraph", children: [{ type: "text", value: languages }] },
    {
      type: "paragraph",
      children: [{ type: "text", value: "Genuine repeat." }],
    },
    {
      type: "paragraph",
      children: [{ type: "text", value: "Genuine repeat." }],
    },
    { type: "code", value: code },
    { type: "image", assetId: "pixel", alt: "Fixture pixel" },
  ];
  for (const [index, block] of oracle.entries()) {
    expect(await popupSend({ ...read, blockIndex: index })).toMatchObject({
      ok: true,
      block: {
        ...block,
        id: "block-" + index,
        provenance: { sourceOrder: index },
      },
    });
  }
  expect(await popupSend({ ...read, blockIndex: oracle.length })).toMatchObject(
    { ok: true, end: true },
  );
  expect(await popupSend({ ...read, assetId: "pixel" })).toMatchObject({
    ok: true,
    mime: "image/png",
    bytes: [...Buffer.from(png, "base64")],
  });
  expect(
    await popupSend({
      type: "export:request",
      format: "markdown",
      exportJobId: "fixture-export",
      sessionId,
      documentId,
    }),
  ).toEqual({ ok: false, code: "unsupported-operation" });

  const interrupted = newCapture();
  expect(await popupSend(interrupted)).toMatchObject({ ok: true });
  expect(
    await fromSource({
      type: "capture:chunk",
      sessionId: interrupted.sessionId,
      jobId: interrupted.jobId,
      documentId: interrupted.documentId,
      sequence: 0,
      chunk: {
        chunkIndex: 0,
        blocks: [
          {
            ...oracle[0],
            id: "interrupted-block",
            provenance: { sourceOrder: 0 },
          },
        ],
      },
    }),
  ).toMatchObject({ ok: true, ack: { stage: "persisted" } });
  const instanceMarker = crypto.randomUUID();
  await worker.evaluate((marker) => {
    globalThis.__m1FixtureWorkerInstance = marker;
  }, instanceMarker);
  const internals = await context.newPage();
  await internals.goto("chrome://serviceworker-internals");
  const registration = internals
    .locator(".serviceworker-registration")
    .filter({ hasText: "chrome-extension://" + id });
  const stop = registration.getByRole("button", { name: "Stop", exact: true });
  await expect(stop).toBeVisible();
  const before = (await browser.send("Target.getTargets")).targetInfos.find(
    (target) => target.url === worker.url(),
  );
  expect(before).toBeDefined();
  await stop.click();
  await expect(
    registration.locator(".serviceworker-running-status"),
  ).toContainText("STOPPED");
  await expect
    .poll(async () =>
      (await browser.send("Target.getTargets")).targetInfos.some(
        (target) => target.targetId === before.targetId,
      ),
    )
    .toBe(false);
  await internals.close();
  await page.bringToFront();
  evaluate = await openPopup();
  expect(await popupSend(read)).toMatchObject({ ok: true, block: oracle[0] });
  const after = (await browser.send("Target.getTargets")).targetInfos.find(
    (target) => target.url === worker.url(),
  );
  expect(after?.targetId).toBeDefined();
  // Chromium can reuse the debugger target ID for the restarted registration.
  const restarted = context
    .serviceWorkers()
    .find((item) => item.url() === worker.url());
  expect(restarted).toBeDefined();
  expect(
    await restarted.evaluate(
      () => globalThis.__m1FixtureWorkerInstance ?? null,
    ),
  ).toBeNull();
  expect(
    await evaluate(
      "(" +
        (async (sessionId) => {
          const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open("gpt-to-pdf-storage");
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          try {
            const stores = ["jobs", "chunks", "checkpoints"];
            const transaction = db.transaction(stores);
            return await Promise.all(
              stores.map(
                (name) =>
                  new Promise((resolve, reject) => {
                    const request = transaction
                      .objectStore(name)
                      .index("bySession")
                      .count(sessionId);
                    request.onsuccess = () => resolve(request.result);
                    request.onerror = () => reject(request.error);
                  }),
              ),
            );
          } finally {
            db.close();
          }
        }).toString() +
        ")(" +
        JSON.stringify(interrupted.sessionId) +
        ")",
    ),
  ).toEqual([0, 0, 0]);
  expect(
    await popupSend({
      type: "capture:cancel",
      sessionId: interrupted.sessionId,
      jobId: interrupted.jobId,
      reason: "user-cancelled",
    }),
  ).toMatchObject({ ok: false, code: "session-mismatch" });

  const cancelled = newCapture();
  expect(await popupSend(cancelled)).toMatchObject({ ok: true });
  const cancel = {
    type: "capture:cancel",
    sessionId: cancelled.sessionId,
    jobId: cancelled.jobId,
    reason: "user-cancelled",
  };
  expect(await popupSend(cancel)).toEqual({ ok: true });
  expect(
    await fromSource({
      ...association,
      sessionId: cancelled.sessionId,
      jobId: cancelled.jobId,
      documentId: cancelled.documentId,
      type: "capture:chunk",
      sequence: 0,
      chunk: {
        chunkIndex: 0,
        blocks: [
          { ...oracle[0], id: "block-stale", provenance: { sourceOrder: 0 } },
        ],
      },
    }),
  ).toMatchObject({ ok: false, code: "session-mismatch" });
  expect(
    await popupSend({ type: "session:end", sessionId, reason: "user-close" }),
  ).toEqual({ ok: true });
  expect(await popupSend(read)).toMatchObject({
    ok: false,
    code: "session-mismatch",
  });

  const replaced = newCapture();
  expect(await popupSend(replaced)).toMatchObject({ ok: true });
  await page.reload();
  await page.bringToFront();
  evaluate = await openPopup();
  const staleDocument = await fromSource({
    ...sourceFailure,
    sessionId: replaced.sessionId,
    jobId: replaced.jobId,
  });
  expect(staleDocument.ok).toBe(false);
  expect(["source-document-mismatch", "session-mismatch"]).toContain(
    staleDocument.code,
  );
  await expect
    .poll(() =>
      popupSend({
        type: "document:read",
        sessionId: replaced.sessionId,
        documentId: replaced.documentId,
      }),
    )
    .toEqual({ ok: false, code: "session-mismatch" });

  const closed = newCapture();
  expect(await popupSend(closed)).toMatchObject({ ok: true });
  const nextSource = await context.newPage();
  await nextSource.goto(fixture.url);
  await page.close();
  page = nextSource;
  await page.bringToFront();
  evaluate = await openPopup();
  targetTabId = await evaluate(
    "chrome.tabs.query({active:true,lastFocusedWindow:true}).then(([tab]) => tab.id)",
  );
  await expect
    .poll(() =>
      popupSend({
        type: "document:read",
        sessionId: closed.sessionId,
        documentId: closed.documentId,
      }),
    )
    .toEqual({ ok: false, code: "session-mismatch" });
  expect(requests.filter((url) => /^https?:/u.test(url))).toEqual([
    fixture.url,
    fixture.url,
    fixture.url,
    fixture.url,
    fixture.url,
  ]);
});
