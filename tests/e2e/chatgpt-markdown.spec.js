import { chromium, expect, test as base } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { attachPopup } from "./chrome-action.js";
import { usingNativeTiming } from "./native-timing.js";

// Valid 1x1 transparent PNG (67 bytes), padded with a valid PNG ancillary tEXt chunk to ~135 KiB
// (>90 KiB single-message IPC bound) so multi-segment asset transfer is exercised end-to-end.
function buildLargeValidPng() {
  const basePng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    "base64",
  );
  // Insert a valid tEXt chunk right before the 12-byte IEND trailer.
  const head = basePng.subarray(0, basePng.length - 12);
  const iend = basePng.subarray(basePng.length - 12);
  const payload = Buffer.concat([
    Buffer.from("Comment\0"),
    Buffer.alloc(135 * 1024, 0x41),
  ]);
  const type = Buffer.from("tEXt");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(payload.length, 0);
  // Compute IEEE CRC32 for type + payload.
  let crc = 0xffffffff;
  for (const byte of Buffer.concat([type, payload])) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0);
  return Buffer.concat([head, len, type, payload, crcBuf, iend]);
}

const LARGE_PNG = buildLargeValidPng();

const CHAT_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>M2-07 Integrated Test Chat</title></head>
<body>
  <main>
    <article data-testid="conversation-turn-1">
      <div data-message-author-role="user" data-message-id="turn-1">
        <p>First user prompt with <span id="sel-target">selected snippet text</span>.</p>
      </div>
    </article>
    <article data-testid="conversation-turn-2">
      <div data-message-author-role="assistant" data-message-id="turn-2">
        <p>Second assistant answer with inline math <span class="katex"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><annotation encoding="application/x-tex">E = mc^2</annotation></semantics></math></span></span>.</p>
        <pre><code class="language-ts">const x = 42;\n</code></pre>
        <figure>
          <img src="/sample.png" alt="Sample diagram" width="1" height="1" />
          <figcaption>Figure 1: Sample diagram</figcaption>
        </figure>
      </div>
    </article>
    <article data-testid="conversation-turn-3">
      <div data-message-author-role="user" data-message-id="turn-3">
        <p>Third closing message.</p>
        <img src="/sample.png" alt="Repeated sample diagram" width="1" height="1" />
      </div>
    </article>
  </main>
</body>
</html>`;

const STREAMING_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Streaming Chat</title></head>
<body>
  <main>
    <article data-testid="conversation-turn-1">
      <div data-message-author-role="assistant" data-message-id="stream-1">
        <p>Partial streaming text…</p>
      </div>
    </article>
    <button data-testid="stop-button" type="button">Stop generating</button>
  </main>
</body>
</html>`;

const UNSUPPORTED_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Plain Web Page</title></head>
<body>
  <h1>Not a ChatGPT conversation</h1>
  <p>Just a regular static page.</p>
</body>
</html>`;

function startFixtureServer() {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      if (req.url === "/chat") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(CHAT_HTML);
        return;
      }
      if (req.url === "/sample.png") {
        res.writeHead(200, { "content-type": "image/png" });
        res.end(LARGE_PNG);
        return;
      }
      if (req.url === "/streaming") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(STREAMING_HTML);
        return;
      }
      if (req.url === "/unsupported" || req.url === "/other") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(UNSUPPORTED_HTML);
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({
        server,
        base: `http://127.0.0.1:${address.port}`,
      });
    });
  });
}

const test = base.extend({
  normalTimerScheduling: [false, { option: true }],
  profile: async ({}, use) => {
    const profiles = "D:/DevCache/Playwright/gpt-to-pdf-profiles";
    await mkdir(profiles, { recursive: true });
    const profile = await mkdtemp(path.join(profiles, "m2-07-"));
    try {
      await use(profile);
    } finally {
      await rm(profile, { recursive: true, force: true, maxRetries: 4 });
    }
  },
  context: async ({ normalTimerScheduling, profile }, use) => {
    const build = path.resolve(".output/chrome-mv3");
    if (normalTimerScheduling) {
      await usingNativeTiming(profile, build, use);
      return;
    }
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
  fixture = await startFixtureServer();
});
test.afterAll(async () => {
  await new Promise((resolve, reject) =>
    fixture.server.close((error) => (error ? reject(error) : resolve())),
  );
});

async function createPopupHelper(context, page, profile, { extensionId } = {}) {
  let id = extensionId;
  if (!id) {
    const worker =
      context
        .serviceWorkers()
        .find((item) => item.url().endsWith("/background.js")) ??
      (await context.waitForEvent("serviceworker"));
    id = new URL(worker.url()).hostname;
  }
  const popupUrl = `chrome-extension://${id}/popup.html`;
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

  async function findPopup() {
    const result = await session.send("Target.getTargets", {
      filter: [{ type: "page" }],
    });
    return result.targetInfos.find((target) => target.url === popupUrl);
  }

  async function closePopup() {
    const existing = await findPopup();
    if (!existing) return;
    await session
      .send("Target.closeTarget", { targetId: existing.targetId })
      .catch(() => undefined);
    await expect
      .poll(async () => (await findPopup())?.targetId)
      .toBeUndefined();
  }

  async function openPopup() {
    await closePopup();
    await page.bringToFront();
    const { targetInfos } = await session.send("Target.getTargets", {
      filter: [{ type: "tab" }],
    });
    const tab = targetInfos.find((target) => target.url === page.url());
    expect(tab).toBeDefined();
    await session.send("Extensions.triggerAction", {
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
    const command = await attachPopup(session, popup.targetId);
    const evaluate = async (expression) => {
      const result = await command("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      expect(result.exceptionDetails).toBeUndefined();
      return result.result.value;
    };
    await expect
      .poll(() =>
        evaluate(
          "Boolean([...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF'))",
        ),
      )
      .toBe(true);
    return { evaluate, targetId: popup.targetId };
  }

  return { id, session, downloads, completed, openPopup, closePopup };
}

test("M2-07 integrated E2E: exports entire, main, selected messages and selected text via SW + IndexedDB with placeholders and zero unauthorized requests", async ({
  page,
  context,
  profile,
}) => {
  await context.route("https://chatgpt.com/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/c/m2-07-chat") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: CHAT_HTML,
      });
    }
    if (url.pathname === "/sample.png") {
      return route.fulfill({
        status: 200,
        contentType: "image/png",
        body: LARGE_PNG,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });
  const requests = [];
  context.on("request", (request) => requests.push(request.url()));

  await page.goto("https://chatgpt.com/c/m2-07-chat");
  const helper = await createPopupHelper(context, page, profile);
  let { evaluate } = await helper.openPopup();

  // 1. Entire conversation (contains >90 KiB PNG repeated twice -> downloads valid .zip)
  await evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect.poll(() => helper.completed.length, { timeout: 20_000 }).toBe(1);
  expect(helper.downloads[0].suggestedFilename).toBe(
    "M2-07-Integrated-Test-Chat.zip",
  );
  const entireZipBytes = await readFile(
    path.join(profile, helper.completed[0]),
  );
  const entireZip = unzipSync(new Uint8Array(entireZipBytes));
  const zipEntries = Object.keys(entireZip).sort();
  expect(zipEntries).toHaveLength(2); // Single deduplicated PNG + Markdown
  const mdEntryName = zipEntries.find((name) => name.endsWith(".md"));
  const pngEntryName = zipEntries.find((name) => name.endsWith(".png"));
  expect(mdEntryName).toBe("M2-07-Integrated-Test-Chat.md");
  expect(pngEntryName).toMatch(/^assets\/.+\.png$/u);
  const entireMd = strFromU8(entireZip[mdEntryName]);
  expect(entireMd).toContain("First user prompt");
  expect(entireMd).toContain("E = mc^2");
  expect(entireMd).toContain("const x = 42;");
  expect(entireMd).toContain("Third closing message.");
  expect(
    entireMd.slice(entireMd.indexOf("<!-- Generated speaker label -->")),
  ).toBe(
    [
      "<!-- Generated speaker label -->\n## User",
      "First user prompt with selected snippet text.",
      "<!-- Generated speaker label -->\n## Assistant",
      "Second assistant answer with inline math $E = mc^2$.",
      "```ts\nconst x = 42;\n```",
      `![Sample diagram](<${pngEntryName}>)\n\n*Figure 1: Sample diagram*`,
      "<!-- Generated speaker label -->\n## User",
      "Third closing message.",
      `![Repeated sample diagram](<${pngEntryName}>)\n`,
    ].join("\n\n"),
  );
  // Both repeated occurrences reference the exact deduplicated relative asset path.
  expect(entireMd).toContain(`![Sample diagram](<${pngEntryName}>)`);
  expect(entireMd).toContain(`![Repeated sample diagram](<${pngEntryName}>)`);
  // Exact >90 KiB binary preserved byte-for-byte through multi-segment SW transfer + IndexedDB + ZIP.
  expect(Buffer.compare(entireZip[pngEntryName], LARGE_PNG)).toBe(0);

  // 2. Main content (also contains local asset -> downloads valid .zip)
  await evaluate(`
    (() => {
      const sel = document.querySelector('select[aria-label="Capture scope"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      setter.call(sel, 'main');
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()
  `);
  await evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect.poll(() => helper.completed.length, { timeout: 20_000 }).toBe(2);
  expect(helper.downloads[1].suggestedFilename).toBe(
    "M2-07-Integrated-Test-Chat.zip",
  );
  const mainZip = unzipSync(
    new Uint8Array(await readFile(path.join(profile, helper.completed[1]))),
  );
  expect(strFromU8(mainZip["M2-07-Integrated-Test-Chat.md"])).toContain(
    "Second assistant answer",
  );

  // 3. Selected messages (message 1 only -> text-only -> downloads .md directly, NOT .zip)
  await evaluate(`
    (() => {
      const sel = document.querySelector('select[aria-label="Capture scope"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      setter.call(sel, 'messages');
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()
  `);
  await expect
    .poll(() =>
      evaluate(
        "Boolean(document.querySelector('input[aria-label=\"Message numbers\"]'))",
      ),
    )
    .toBe(true);
  await evaluate(`
    (() => {
      const inp = document.querySelector('input[aria-label="Message numbers"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(inp, '1');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
    })()
  `);
  await evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect.poll(() => helper.completed.length, { timeout: 20_000 }).toBe(3);
  expect(helper.downloads[2].suggestedFilename).toBe(
    "M2-07-Integrated-Test-Chat.md",
  );
  const selectedMsgMd = await readFile(
    path.join(profile, helper.completed[2]),
    "utf8",
  );
  expect(selectedMsgMd).toContain("First user prompt");
  expect(selectedMsgMd).not.toContain("Second assistant answer");
  expect(selectedMsgMd).not.toContain("Third closing message.");

  // 4. Selected text
  await page.evaluate(() => {
    const el = document.getElementById("sel-target");
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });
  await evaluate(`
    (() => {
      const sel = document.querySelector('select[aria-label="Capture scope"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      setter.call(sel, 'selection');
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()
  `);
  await evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect.poll(() => helper.completed.length, { timeout: 20_000 }).toBe(4);
  const selectionMd = await readFile(
    path.join(profile, helper.completed[3]),
    "utf8",
  );
  expect(selectionMd).toContain("selected snippet text");
  expect(selectionMd).not.toContain("Third closing message.");

  // 5. Session cleanup via Clear session button (reacquire native popup after downloads)
  ({ evaluate } = await helper.openPopup());
  await expect
    .poll(() =>
      evaluate(
        "Boolean([...document.querySelectorAll('button')].find(b => b.textContent === 'Clear session'))",
      ),
    )
    .toBe(true);
  await evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Clear session');
      btn.click();
    })()
  `);
  await expect
    .poll(() =>
      evaluate("document.querySelector('[role=status]')?.textContent"),
    )
    .toBe("Local capture session cleared.");
  expect(
    await evaluate("chrome.runtime.sendMessage({ type: 'capture:status' })"),
  ).toEqual({ ok: true, status: "idle" });

  // Zero unauthorized network requests (only routed chatgpt.com fixture + same-origin PNG + extension blob/assets)
  const unexpected = requests.filter(
    (url) =>
      !url.startsWith("https://chatgpt.com/c/m2-07-chat") &&
      !url.startsWith("https://chatgpt.com/sample.png") &&
      !url.startsWith(`chrome-extension://${helper.id}/`) &&
      !url.startsWith(`blob:chrome-extension://${helper.id}/`),
  );
  expect(unexpected).toEqual([]);
});

test("M2-07 integrated E2E: survives popup closure via SW + IndexedDB, handles cancellation, source navigation, and unsupported-page rejection", async ({
  page,
  context,
  profile,
}) => {
  await context.route("https://chatgpt.com/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/c/m2-07-chat") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: CHAT_HTML,
      });
    }
    if (url.pathname === "/sample.png") {
      return route.fulfill({
        status: 200,
        contentType: "image/png",
        body: LARGE_PNG,
      });
    }
    if (url.pathname === "/c/m2-07-streaming") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: STREAMING_HTML,
      });
    }
    if (url.pathname === "/c/m2-07-other") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: UNSUPPORTED_HTML,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });
  const requests = [];
  context.on("request", (request) => requests.push(request.url()));

  await page.goto("https://chatgpt.com/c/m2-07-chat");
  const helper = await createPopupHelper(context, page, profile);

  // 1. Popup closure resilience: start capture, immediately close popup, reopen and download from IndexedDB.
  let popup = await helper.openPopup();
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await helper.closePopup();

  // Wait for SW + IndexedDB to finalize without popup open, then reopen popup.
  popup = await helper.openPopup();
  await expect
    .poll(
      () =>
        popup.evaluate(
          "chrome.runtime.sendMessage({ type: 'capture:status' }).then(r => r?.status)",
        ),
      { timeout: 20_000 },
    )
    .toBe("finalized");
  // Reopen cleanly so mount rehydrates finalized session UI.
  popup = await helper.openPopup();
  await expect
    .poll(() =>
      popup.evaluate(
        "Boolean([...document.querySelectorAll('button')].find(b => b.textContent === 'Download Markdown'))",
      ),
    )
    .toBe(true);
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Download Markdown');
      btn.click();
    })()
  `);
  await expect.poll(() => helper.completed.length, { timeout: 15_000 }).toBe(1);
  expect(helper.downloads[0].suggestedFilename).toBe(
    "M2-07-Integrated-Test-Chat.zip",
  );
  const rehydratedZip = unzipSync(
    new Uint8Array(await readFile(path.join(profile, helper.completed[0]))),
  );
  expect(strFromU8(rehydratedZip["M2-07-Integrated-Test-Chat.md"])).toContain(
    "First user prompt",
  );
  popup = await helper.openPopup();
  await expect
    .poll(() =>
      popup.evaluate(
        "Boolean([...document.querySelectorAll('button')].find(b => b.textContent === 'Clear session'))",
      ),
    )
    .toBe(true);
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Clear session');
      btn.click();
    })()
  `);

  // 2. Cancellation during active streaming capture
  await page.goto("https://chatgpt.com/c/m2-07-streaming");
  popup = await helper.openPopup();
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect
    .poll(() =>
      popup.evaluate(
        "Boolean([...document.querySelectorAll('button')].find(b => b.textContent === 'Cancel'))",
      ),
    )
    .toBe(true);
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Cancel');
      btn.click();
    })()
  `);
  await expect
    .poll(() =>
      popup.evaluate("document.querySelector('[role=status]')?.textContent"),
    )
    .toBe("Capture cancelled.");
  expect(
    await popup.evaluate(
      "chrome.runtime.sendMessage({ type: 'capture:status' })",
    ),
  ).toEqual({ ok: true, status: "idle" });

  // 3. Source navigation stops active capture and cleans up session
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect
    .poll(() =>
      popup.evaluate(
        "chrome.runtime.sendMessage({ type: 'capture:status' }).then(r => r?.status)",
      ),
    )
    .toBe("active");
  await page.goto("https://chatgpt.com/c/m2-07-other");
  popup = await helper.openPopup();
  await expect
    .poll(() =>
      popup.evaluate("chrome.runtime.sendMessage({ type: 'capture:status' })"),
    )
    .toMatchObject({ ok: true, status: "failed", code: "source-navigated" });

  // 4. Unsupported page rejection (no download produced)
  await page.goto(`${fixture.base}/unsupported`);
  popup = await helper.openPopup();
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect
    .poll(
      () =>
        popup.evaluate("document.querySelector('[role=status]')?.textContent"),
      { timeout: 15_000 },
    )
    .toBe("No supported ChatGPT conversation found on this page.");
  expect(helper.completed.length).toBe(1);

  const unexpected = requests.filter(
    (url) =>
      !url.startsWith(fixture.base) &&
      !url.startsWith("https://chatgpt.com/c/m2-07-") &&
      !url.startsWith("https://chatgpt.com/sample.png") &&
      !url.startsWith(`chrome-extension://${helper.id}/`) &&
      !url.startsWith(`blob:chrome-extension://${helper.id}/`),
  );
  expect(unexpected).toEqual([]);
});

async function expectPersistedPrefix(popup, count) {
  // The service worker publishes this count after appendChunkAtomic commits.
  await expect
    .poll(() =>
      popup.evaluate("chrome.runtime.sendMessage({ type: 'capture:status' })"),
    )
    .toMatchObject({
      status: "active",
      progress: { chunksPersisted: count },
    });
}

test("M2-BUG-001 E2E: installed extension exports Markdown from observed virtualized ChatGPT DOM without legacy attributes", async ({
  page,
  context,
  profile,
}) => {
  const virtualizedHtml = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Virtualized Live Layout Chat</title></head>
<body>
  <section aria-label="Unrelated heavy sidebar">${"<span>history</span>".repeat(21_000)}${"<div>".repeat(52)}<span>Deep shell</span>${"</div>".repeat(52)}</section>
  <main>
    <div data-virtualized-turn="" data-turn-key="live-tk-1" data-content-search-turn-key="live-cstk-1" data-talvt-turn-state="idle">
      <div data-accepted-prompt-id="live-u1" data-chatgpt-search-message-ids="live-u1">
        <div data-content-search-unit-key="live-unit-1">
          <div data-user-message-bubble="" data-user-message-has-prompt="true">
            <div data-search-result-target="">
              <div data-thread-reading-passage="">
                <p>Explain Euler's identity cleanly.</p>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div data-final-response="" data-chatgpt-search-message-ids="live-a1">
        <div data-response-body="">
          <div data-chatgpt-selection-message-id="live-sel-1">
            <div data-dil-source-message-id="live-src-1">
              <div data-dil-response="" data-dil-message-id="live-a1">
                <p>Euler's identity is <span class="katex"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><annotation encoding="application/x-tex">e^{i\\pi} + 1 = 0</annotation></semantics></math></span></span>.</p>
                <pre><code class="language-py">print("hello")\n</code></pre>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </main>
</body>
</html>`;

  await context.route("https://chatgpt.com/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/c/m2-bug-001-live") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: virtualizedHtml,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });
  const requests = [];
  context.on("request", (request) => requests.push(request.url()));

  await page.goto("https://chatgpt.com/c/m2-bug-001-live");
  const helper = await createPopupHelper(context, page, profile);
  const { evaluate } = await helper.openPopup();

  await evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect.poll(() => helper.completed.length, { timeout: 20_000 }).toBe(1);
  expect(helper.downloads[0].suggestedFilename).toBe(
    "Virtualized-Live-Layout-Chat.md",
  );
  const md = await readFile(path.join(profile, helper.completed[0]), "utf8");
  expect(md).toContain("## User");
  expect(md).toContain("Explain Euler's identity cleanly.");
  expect(md).toContain("## Assistant");
  expect(md).toContain("e^{i\\pi} + 1 = 0");
  expect(md).toContain('print("hello")');

  await page.evaluate(() => {
    const main = document.querySelector("main");
    const scroller = document.createElement("div");
    scroller.style.cssText = "height: 200px; overflow-y: auto";
    const track = document.createElement("div");
    track.style.height = "12000px";
    const firstTurn = main.firstElementChild;
    track.append(firstTurn);
    // Three observed turns provide six messages, so Rule A can confirm during traversal.
    for (const suffix of ["-second", "-third"]) {
      const turn = firstTurn.cloneNode(true);
      for (const element of [turn, ...turn.querySelectorAll("*")]) {
        for (const { name, value } of [...element.attributes]) {
          if (value.startsWith("live-"))
            element.setAttribute(name, value + suffix);
        }
      }
      track.append(turn);
    }
    scroller.append(track);
    main.append(scroller);
  });

  const retry = await helper.openPopup();
  await expect
    .poll(() =>
      retry.evaluate(
        "Boolean([...document.querySelectorAll('button')].find(b => b.textContent === 'Clear session'))",
      ),
    )
    .toBe(true);
  await retry.evaluate(`[...document.querySelectorAll('button')]
    .find(b => b.textContent === 'Export ChatGPT to Markdown/PDF').click()`);
  const status = () =>
    retry.evaluate("chrome.runtime.sendMessage({ type: 'capture:status' })");
  // The six-message window holds back only its last message.
  await expectPersistedPrefix(retry, 5);
  await page.evaluate(() => {
    document.querySelector(
      '[data-accepted-prompt-id="live-u1"] p',
    ).textContent = "Mutated fixture prompt";
  });
  await expect.poll(status).toMatchObject({
    status: "failed",
    code: "ordering-conflict",
    message: expect.stringMatching(/\backnowledged 5\b/u),
  });
  const failure = await status();
  expect(failure.message).toContain("content-changed");
  expect(failure.message).not.toContain("Mutated fixture prompt");
  expect(helper.downloads).toHaveLength(1);
  const counts = await retry.evaluate(`
    new Promise((resolve, reject) => {
      const request = indexedDB.open('gpt-to-pdf-storage');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const stores = ['chunks', 'assets', 'documents'];
        const tx = db.transaction(stores);
        const counts = stores.map(store => tx.objectStore(store).index('bySession')
          .count(${JSON.stringify(failure.sessionId)}));
        tx.oncomplete = () => {
          db.close();
          resolve(counts.map(request => request.result));
        };
        tx.onerror = () => reject(tx.error);
      };
    })
  `);
  expect(counts).toEqual([0, 0, 0]);

  const unexpected = requests.filter(
    (url) =>
      !url.startsWith("https://chatgpt.com/c/m2-bug-001-live") &&
      !url.startsWith(`chrome-extension://${helper.id}/`) &&
      !url.startsWith(`blob:chrome-extension://${helper.id}/`),
  );
  expect(unexpected).toEqual([]);
});

test("M2-08D3 E2E: installed extension exports Markdown from a ChatGPT Project conversation and rejects Project landing pages", async ({
  page,
  context,
  profile,
}) => {
  const projectChatHtml = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Project Route Chat</title></head>
<body>
  <main>
    <div data-virtualized-turn="" data-turn-key="proj-tk-1" data-talvt-turn-state="idle">
      <div data-accepted-prompt-id="proj-u1">
        <div data-user-message-bubble="" data-user-message-has-prompt="true">
          <div data-thread-reading-passage=""><p>Summarize project milestone goals.</p></div>
        </div>
      </div>
      <div data-final-response="">
        <div data-response-body="">
          <div data-dil-response="" data-dil-message-id="proj-a1">
            <p>Project milestone summary with <strong>verified</strong> route support.</p>
          </div>
        </div>
      </div>
    </div>
  </main>
</body>
</html>`;

  const projectUrl =
    "https://chatgpt.com/g/g-p-67ab12cd-demo_project/c/m2-08d3-project-chat";
  const landingUrl = "https://chatgpt.com/g/g-p-67ab12cd-demo_project/project";

  await context.route("https://chatgpt.com/**", (route) => {
    const url = new URL(route.request().url());
    if (
      url.pathname === "/g/g-p-67ab12cd-demo_project/c/m2-08d3-project-chat"
    ) {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: projectChatHtml,
      });
    }
    if (url.pathname === "/g/g-p-67ab12cd-demo_project/project") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: UNSUPPORTED_HTML,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });
  const requests = [];
  context.on("request", (request) => requests.push(request.url()));

  await page.goto(projectUrl);
  const helper = await createPopupHelper(context, page, profile);
  let popup = await helper.openPopup();
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect.poll(() => helper.completed.length, { timeout: 20_000 }).toBe(1);
  expect(helper.downloads[0].suggestedFilename).toBe("Project-Route-Chat.md");
  const md = await readFile(path.join(profile, helper.completed[0]), "utf8");
  expect(md).toContain(projectUrl);
  expect(md).toContain("Summarize project milestone goals.");
  expect(md).toContain(
    "Project milestone summary with <strong>verified</strong> route support.",
  );

  // Clear session, navigate to Project landing page, and confirm safe rejection without download.
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Clear session');
      btn.click();
    })()
  `);
  await page.goto(landingUrl);
  popup = await helper.openPopup();
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect
    .poll(
      () =>
        popup.evaluate("document.querySelector('[role=status]')?.textContent"),
      { timeout: 15_000 },
    )
    .toBe(
      "No supported ChatGPT conversation found on this page (conversation-boundary).",
    );
  expect(helper.completed.length).toBe(1);

  const unexpected = requests.filter(
    (url) =>
      !url.startsWith("https://chatgpt.com/g/g-p-67ab12cd-demo_project/") &&
      !url.startsWith(`chrome-extension://${helper.id}/`) &&
      !url.startsWith(`blob:chrome-extension://${helper.id}/`),
  );
  expect(unexpected).toEqual([]);
});

test("M2-08D-FIX E2E: capture survives tab switch and popup closure, shows ready state from another tab, updates badge, and downloads without recapturing", async ({
  page,
  context,
  profile,
}) => {
  await context.route("https://chatgpt.com/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/c/m2-08d-fix-tab") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: CHAT_HTML,
      });
    }
    if (url.pathname === "/sample.png") {
      return route.fulfill({
        status: 200,
        contentType: "image/png",
        body: LARGE_PNG,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.goto("https://chatgpt.com/c/m2-08d-fix-tab");
  const otherTab = await context.newPage();
  await otherTab.setContent("<h1>Unrelated Tab</h1>");
  await page.bringToFront();

  const helper = await createPopupHelper(context, page, profile);
  let popup = await helper.openPopup();
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  // Wait for capture:start to be accepted by the SW before closing popup and switching tabs.
  await expect
    .poll(
      () =>
        popup.evaluate(
          "chrome.runtime.sendMessage({ type: 'capture:status' }).then(r => r?.status)",
        ),
      { timeout: 10_000 },
    )
    .toMatch(/^(active|finalized)$/);
  await helper.closePopup();
  await otherTab.bringToFront();

  // Reopen popup while on the other tab: must show existing finalized capture without starting a new job or mixing tabs.
  const otherHelper = await createPopupHelper(context, otherTab, profile);
  popup = await otherHelper.openPopup();
  await expect
    .poll(
      () =>
        popup.evaluate(
          "chrome.runtime.sendMessage({ type: 'capture:status' }).then(r => r?.status)",
        ),
      { timeout: 20_000 },
    )
    .toBe("finalized");

  // Reopen cleanly so UI mounts in finalized state and badge is "OK".
  popup = await otherHelper.openPopup();
  const badgeReady = await popup.evaluate("chrome.action.getBadgeText({})");
  expect(badgeReady).toBe("OK");
  await expect
    .poll(() =>
      popup.evaluate(
        "Boolean([...document.querySelectorAll('button')].find(b => b.textContent === 'Download Markdown'))",
      ),
    )
    .toBe(true);

  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Download Markdown');
      btn.click();
    })()
  `);
  await expect
    .poll(() => otherHelper.completed.length, { timeout: 15_000 })
    .toBe(1);
  expect(otherHelper.downloads[0].suggestedFilename).toBe(
    "M2-07-Integrated-Test-Chat.zip",
  );
  const zip = unzipSync(
    new Uint8Array(
      await readFile(path.join(profile, otherHelper.completed[0])),
    ),
  );
  expect(strFromU8(zip["M2-07-Integrated-Test-Chat.md"])).toContain(
    "First user prompt",
  );

  // Clear session and verify badge clears.
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Clear session');
      btn.click();
    })()
  `);
  await expect
    .poll(() => popup.evaluate("chrome.action.getBadgeText({})"))
    .toBe("");
});

test("M2-08D-ST-FIX3 E2E (FIX3-AC-10 & FIX3-AC-12): incomplete window-gap requires explicit partial confirmation, and cancellation during recovery cleans SW/IndexedDB for subsequent capture", async ({
  page,
  context,
  profile,
}) => {
  const gapHtml = `<!doctype html>
  <html lang="en"><head><meta charset="utf-8"><title>Partial Gap Chat</title></head>
  <body><main><div id="scroller" style="height: 360px; overflow-y: auto; overflow-anchor: none;">
    <div id="list">
      <article data-testid="conversation-turn-1" style="min-height: 220px;"><div data-message-author-role="user" data-message-id="g-1"><p>First verified prompt</p></div></article>
      <article data-testid="conversation-turn-2" style="min-height: 220px;"><div data-message-author-role="assistant" data-message-id="g-2"><p>First verified reply</p></div></article>
      <article data-testid="conversation-turn-3" style="min-height: 220px;"><div data-message-author-role="user" data-message-id="g-3"><p>Second verified prompt</p></div></article>
      <article data-testid="conversation-turn-4" style="min-height: 220px;"><div data-message-author-role="assistant" data-message-id="g-4"><p>Second verified reply</p></div></article>
      <article data-testid="conversation-turn-5" style="min-height: 220px;"><div data-message-author-role="user" data-message-id="g-5"><p>Held back tail</p></div></article>
    </div>
    <div style="height: 12000px;"></div>
  </div></main>
  <script>
    const sc = document.getElementById('scroller');
    const list = document.getElementById('list');
    window.showDisjointWindow = () => {
      list.innerHTML = '<article data-testid="conversation-turn-9" style="min-height: 220px;"><div data-message-author-role="user" data-message-id="g-9"><p>Unverified post-gap message</p></div></article>';
    };
    if (new URL(location.href).searchParams.has('before-persistence')) {
      sc.addEventListener('scroll', () => {
        if (sc.scrollTop > 0) window.showDisjointWindow();
      });
    }
  </script></body></html>`;

  await context.route("https://chatgpt.com/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/c/fix3-gap") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: gapHtml,
      });
    }
    if (url.pathname === "/c/fix3-clean") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: CHAT_HTML,
      });
    }
    if (url.pathname === "/sample.png") {
      return route.fulfill({
        status: 200,
        contentType: "image/png",
        body: LARGE_PNG,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  // A disjoint window before acknowledgment has no eligible partial export.
  await page.goto("https://chatgpt.com/c/fix3-gap?before-persistence");
  const helper = await createPopupHelper(context, page, profile);
  let popup = await helper.openPopup();
  const startCapture = () =>
    popup.evaluate(`
    [...document.querySelectorAll('button')]
      .find(b => b.textContent === 'Export ChatGPT to Markdown/PDF').click()
  `);
  await startCapture();
  await expect
    .poll(
      () =>
        popup.evaluate(
          "chrome.runtime.sendMessage({ type: 'capture:status' })",
        ),
      { timeout: 25_000 },
    )
    .toMatchObject({ status: "failed", code: "window-gap" });
  expect(
    await popup.evaluate(
      "chrome.runtime.sendMessage({ type: 'capture:trace' }).then(r => r.trace.summary.acknowledgedCount)",
    ),
  ).toBe(0);
  expect(helper.downloads).toHaveLength(0);
  expect(
    await popup.evaluate(
      "[...document.querySelectorAll('button')].some(b => b.textContent === 'Download partial export anyway')",
    ),
  ).toBe(false);

  // 1. FIX3-AC-12: A durable prefix remains eligible for explicitly confirmed partial export.
  await page.goto("https://chatgpt.com/c/fix3-gap");
  popup = await helper.openPopup();
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expectPersistedPrefix(popup, 4);
  await page.evaluate(() => window.showDisjointWindow());
  await expect
    .poll(
      () =>
        popup.evaluate(
          "document.querySelector('[role=status]')?.textContent ?? ''",
        ),
      { timeout: 25_000 },
    )
    .toContain("Partial capture — stopped early: window-gap.");

  // COV-10: Relevant omission diagnostics must be visible BEFORE partial-download confirmation.
  const preConfirmWarnings = await popup.evaluate(
    "[...document.querySelectorAll('ul[aria-label=\"Export warnings\"] li')].map(li => li.textContent)",
  );
  expect(preConfirmWarnings.length).toBeGreaterThan(0);
  expect(preConfirmWarnings.join(" ")).toContain("window continuity");

  // Reopen popup before confirmation and confirm status + warnings remain visible.
  await helper.closePopup();
  popup = await helper.openPopup();
  await expect
    .poll(() =>
      popup.evaluate(
        "document.querySelector('[role=status]')?.textContent ?? ''",
      ),
    )
    .toContain("Partial capture — stopped early: window-gap.");
  const reopenedWarnings = await popup.evaluate(
    "[...document.querySelectorAll('ul[aria-label=\"Export warnings\"] li')].map(li => li.textContent)",
  );
  expect(reopenedWarnings.length).toBeGreaterThan(0);

  // Must NOT auto-download partial export.
  expect(helper.completed.length).toBe(0);
  expect(await popup.evaluate("chrome.action.getBadgeText({})")).toBe("!");
  expect(
    await popup.evaluate(
      "Boolean([...document.querySelectorAll('button')].find(b => b.textContent === 'Download partial export anyway'))",
    ),
  ).toBe(true);

  // DIAG-LIVE-04 & DIAG-LIVE-06 E2E: Volatile diagnostic trace is retrievable after incomplete window-gap with zero source leakage.
  const e2eTraceRes = await popup.evaluate(
    "chrome.runtime.sendMessage({ type: 'capture:trace' })",
  );
  expect(e2eTraceRes?.ok).toBe(true);
  expect(e2eTraceRes?.trace?.header?.buildId).toBe("M2-08D-LIVE-DIAG");
  expect(e2eTraceRes?.trace?.summary?.stopReason).toBe("window-gap");
  expect(e2eTraceRes?.trace?.summary?.acknowledgedCount).toBe(4);
  expect(e2eTraceRes?.trace?.summary?.firstUnresolvedGap?.gapKind).toBe(
    "disjoint",
  );
  expect(e2eTraceRes?.trace?.summary?.finalRecovery?.outcome).toBe("exhausted");
  const e2eTraceJson = JSON.stringify(e2eTraceRes.trace);
  for (const forbidden of [
    "Partial Gap Chat",
    "First verified prompt",
    "Unverified post-gap message",
    "g-1",
    "fix3-gap",
  ]) {
    expect(e2eTraceJson).not.toContain(forbidden);
  }

  // Explicit user confirmation downloads permitted partial snapshot without post-gap content.
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Download partial export anyway');
      btn.click();
    })()
  `);
  await expect.poll(() => helper.completed.length, { timeout: 15_000 }).toBe(1);
  const partialMd = await readFile(
    path.join(profile, helper.completed[0]),
    "utf8",
  );
  expect(partialMd).toContain("First verified prompt");
  expect(partialMd).not.toContain("Unverified post-gap message");

  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Clear session');
      btn.click();
    })()
  `);
  await expect
    .poll(() => popup.evaluate("chrome.action.getBadgeText({})"))
    .toBe("");
  // Session end clears volatile diagnostic trace.
  expect(
    await popup.evaluate(
      "chrome.runtime.sendMessage({ type: 'capture:trace' }).then(r => r?.trace)",
    ),
  ).toBeNull();

  // 2. FIX3-AC-10: Cancel during active capture/recovery cleans SW + IndexedDB + tab lock so a subsequent capture succeeds.
  await page.goto("https://chatgpt.com/c/fix3-gap");
  popup = await helper.openPopup();
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect
    .poll(() =>
      popup.evaluate(
        "Boolean([...document.querySelectorAll('button')].find(b => b.textContent === 'Cancel'))",
      ),
    )
    .toBe(true);
  await expectPersistedPrefix(popup, 4);
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        const scroller = document.getElementById("scroller");
        let previous = scroller.scrollTop;
        const onScroll = () => {
          const position = scroller.scrollTop;
          // Ordinary downward traversal cannot move backward in this fixture.
          if (position < previous) {
            scroller.removeEventListener("scroll", onScroll);
            resolve();
          }
          previous = position;
        };
        scroller.addEventListener("scroll", onScroll);
        window.showDisjointWindow();
      }),
  );
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Cancel');
      btn.click();
    })()
  `);
  await expect
    .poll(() =>
      popup.evaluate(
        "document.querySelector('[role=status]')?.textContent ?? ''",
      ),
    )
    .toBe("Capture cancelled.");
  expect(
    await popup.evaluate(
      "chrome.runtime.sendMessage({ type: 'capture:status' }).then(r => r?.status)",
    ),
  ).toBe("idle");
  expect(await popup.evaluate("chrome.action.getBadgeText({})")).toBe("");

  // Subsequent capture on clean page succeeds immediately (proves tab lock & SW state released).
  await page.goto("https://chatgpt.com/c/fix3-clean");
  popup = await helper.openPopup();
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect.poll(() => helper.completed.length, { timeout: 20_000 }).toBe(2);
});

test("M2-08D-COV-FIX E2E (COV-10): distinguishes ready-with-warnings, ready-with-unknown-coverage, and completed-with-omissions in popup and on reopen", async ({
  page,
  context,
  profile,
}) => {
  const readyWithWarningsHtml = `<!doctype html>
  <html lang="en"><head><meta charset="utf-8"><title>Copy And Wrapper Chat</title></head>
  <body><main><div id="scroller" style="height: 480px; overflow-y: auto;">
    <article data-testid="conversation-turn-1"><div data-message-author-role="user" data-message-id="cw-1"><p>Show Python snippet</p></div></article>
    <article data-testid="conversation-turn-2"><div data-message-author-role="assistant" data-message-id="cw-2"><p>Press <kbd>Ctrl+C</kbd> after running:</p><div class="code-header"><button type="button" aria-label="Copy code">Copy code</button></div><pre><code class="language-python">print("ok")\n</code></pre></div></article>
  </div></main></body></html>`;

  const cleanHtml = `<!doctype html>
  <html lang="en"><head><meta charset="utf-8"><title>Clean Unknown Chat</title></head>
  <body><main><div id="scroller" style="height: 480px; overflow-y: auto;">
    <article data-testid="conversation-turn-1"><div data-message-author-role="user" data-message-id="cl-1"><p>Hello clean world</p></div></article>
    <article data-testid="conversation-turn-2"><div data-message-author-role="assistant" data-message-id="cl-2"><p>Clean reply with zero warnings</p></div></article>
  </div></main></body></html>`;

  const omittedAssetHtml = `<!doctype html>
  <html lang="en"><head><meta charset="utf-8"><title>Omitted Asset Chat</title></head>
  <body><main><div id="scroller" style="height: 480px; overflow-y: auto;">
    <article data-testid="conversation-turn-1"><div data-message-author-role="user" data-message-id="oa-1"><p>Render unsafe SVG</p></div></article>
    <article data-testid="conversation-turn-2"><div data-message-author-role="assistant" data-message-id="oa-2"><p>Text kept</p><svg width="16" height="16"><style>.x{fill:red}</style><circle cx="8" cy="8" r="6"/></svg></div></article>
  </div></main></body></html>`;

  await context.route("https://chatgpt.com/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/c/cov-ready-warn") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: readyWithWarningsHtml,
      });
    }
    if (url.pathname === "/c/cov-clean") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: cleanHtml,
      });
    }
    if (url.pathname === "/c/cov-omitted") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: omittedAssetHtml,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  // 1. Ready with accepted non-omission warning + Copy-code exclusion -> auto-downloads, badge OK, warnings visible on reopen.
  await page.goto("https://chatgpt.com/c/cov-ready-warn");
  const helper = await createPopupHelper(context, page, profile);
  let popup = await helper.openPopup();
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect.poll(() => helper.completed.length, { timeout: 20_000 }).toBe(1);
  expect(await popup.evaluate("chrome.action.getBadgeText({})")).toBe("OK");
  expect(
    await popup.evaluate(
      "document.querySelector('[role=status]')?.textContent ?? ''",
    ),
  ).toContain("with warnings (unknown)");
  const warnMd = await readFile(
    path.join(profile, helper.completed[0]),
    "utf8",
  );
  expect(warnMd).toContain("Ctrl+C");
  expect(warnMd).toContain('print("ok")');
  expect(warnMd).toContain("Capture coverage is `unknown` (`unproven-edge`)");

  // Reopen popup -> retains "Capture ready with warnings." and warning list.
  await helper.closePopup();
  popup = await helper.openPopup();
  await expect
    .poll(() =>
      popup.evaluate(
        "document.querySelector('[role=status]')?.textContent ?? ''",
      ),
    )
    .toContain("Capture ready with warnings.");
  const reopenedWarnList = await popup.evaluate(
    "[...document.querySelectorAll('ul[aria-label=\"Export warnings\"] li')].map(li => li.textContent)",
  );
  expect(reopenedWarnList.join(" ")).toContain("reduced to its supported text");

  // 2. Clean capture with 0 diagnostics -> auto-downloads and still discloses unknown coverage in popup & on reopen.
  await page.goto("https://chatgpt.com/c/cov-clean");
  popup = await helper.openPopup();
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect.poll(() => helper.completed.length, { timeout: 20_000 }).toBe(2);
  expect(
    await popup.evaluate(
      "document.querySelector('[role=status]')?.textContent ?? ''",
    ),
  ).toContain(
    "Full conversation coverage could not be independently verified.",
  );
  await helper.closePopup();
  popup = await helper.openPopup();
  await expect
    .poll(() =>
      popup.evaluate(
        "document.querySelector('[role=status]')?.textContent ?? ''",
      ),
    )
    .toContain(
      "Capture ready. Full conversation coverage could not be independently verified.",
    );

  // 3. Reached physical boundaries but omitted unsafe SVG -> blocks auto-download, shows omission warning before confirmation.
  await page.goto("https://chatgpt.com/c/cov-omitted");
  popup = await helper.openPopup();
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect
    .poll(
      () =>
        popup.evaluate(
          "document.querySelector('[role=status]')?.textContent ?? ''",
        ),
      { timeout: 20_000 },
    )
    .toContain(
      "Capture finished with omitted content. Review before downloading.",
    );
  expect(helper.completed.length).toBe(2);
  expect(await popup.evaluate("chrome.action.getBadgeText({})")).toBe("!");
  const omissionWarnings = await popup.evaluate(
    "[...document.querySelectorAll('ul[aria-label=\"Export warnings\"] li')].map(li => li.textContent)",
  );
  expect(omissionWarnings.join(" ")).toContain("Inline SVG");

  // Reopen popup -> retains incomplete status and omission warning, explicit download still works.
  await helper.closePopup();
  popup = await helper.openPopup();
  await expect
    .poll(() =>
      popup.evaluate(
        "document.querySelector('[role=status]')?.textContent ?? ''",
      ),
    )
    .toContain(
      "Capture finished with omitted content. Review before downloading.",
    );
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Download partial export anyway');
      btn.click();
    })()
  `);
  await expect.poll(() => helper.completed.length, { timeout: 15_000 }).toBe(3);
  const partialOmitMd = await readFile(
    path.join(profile, helper.completed[2]),
    "utf8",
  );
  expect(partialOmitMd).toContain("Text kept");
  expect(partialOmitMd).toContain("Unsupported content");
});

test("M2-08D-OMISSION-FIX E2E (OMF-AC-15): verifies semantic recovery, nested copy-toolbar exclusion, thinking-only sibling skip, alt preservation, typed SVG rejection, partial confirmation, and session cleanup", async ({
  page,
  context,
  profile,
}) => {
  const omfCleanHtml = `<!doctype html>
  <html lang="en"><head><meta charset="utf-8"><title>OMF Clean Recovery Chat</title></head>
  <body><main><div id="scroller" style="height: 480px; overflow-y: auto;">
    <article data-testid="conversation-turn-1"><div data-message-author-role="user" data-message-id="omf-u1"><p>Explain Agentic AI cleanly</p></div></article>
    <article data-testid="conversation-turn-2">
      <div data-dil-response="true" data-message-id="omf-think"><div data-testid="thought-summary">Thinking for 2s</div></div>
      <div data-message-author-role="assistant" data-message-id="omf-a1">
        <p>Agentic systems plan and act <button type="button" data-testid="citation-pill">Source [1]</button> (<span lang="te">తెలుగు</span> / <bdi>مرحبا</bdi>).</p>
        <div class="code-card"><div class="code-bar"><div role="toolbar" aria-label="Code actions"><button type="button" aria-label="Copy">Copy</button></div></div><pre><code class="language-python">x = "  kept  "\n</code></pre></div>
        <dl><dt>Agentic AI</dt><dd>Goal-directed autonomous systems</dd></dl>
        <svg width="40" height="40" viewBox="0 0 40 40"><circle cx="20" cy="20" r="12"><animateTransform attributeName="transform" type="rotate" from="0 20 20" to="360 20 20" dur="2s"/></circle></svg>
      </div>
    </article>
  </div></main></body></html>`;

  const omfPartialHtml = `<!doctype html>
  <html lang="en"><head><meta charset="utf-8"><title>OMF Partial Truthfulness Chat</title></head>
  <body><main><div id="scroller" style="height: 480px; overflow-y: auto;">
    <article data-testid="conversation-turn-1"><div data-message-author-role="user" data-message-id="omf-u2"><p>Show diagram</p></div></article>
    <article data-testid="conversation-turn-2"><div data-message-author-role="assistant" data-message-id="omf-a2">
      <p>Architecture: <img src="https://cdn.example.org/arch.png" alt="Agentic Loop Diagram"></p>
      <svg width="24" height="24"><style>.n{fill:blue}</style><rect width="12" height="12"/></svg>
    </div></article>
  </div></main></body></html>`;

  await context.route("https://chatgpt.com/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/c/omf-clean") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: omfCleanHtml,
      });
    }
    if (url.pathname === "/c/omf-partial") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: omfPartialHtml,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  // 1. Clean semantic recovery + safe static SVG animation stripping -> auto-downloads ZIP with badge OK & non-omission disclosure
  await page.goto("https://chatgpt.com/c/omf-clean");
  const helper = await createPopupHelper(context, page, profile);
  let popup = await helper.openPopup();
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect.poll(() => helper.completed.length, { timeout: 20_000 }).toBe(1);
  expect(await popup.evaluate("chrome.action.getBadgeText({})")).toBe("OK");
  expect(
    await popup.evaluate(
      "document.querySelector('[role=status]')?.textContent ?? ''",
    ),
  ).toContain("with warnings (unknown)");

  const zipBytes = new Uint8Array(
    await readFile(path.join(profile, helper.completed[0])),
  );
  const files = unzipSync(zipBytes);
  const mdName = Object.keys(files).find((k) => k.endsWith(".md"));
  const svgName = Object.keys(files).find((k) => k.endsWith(".svg"));
  expect(mdName).toBeTruthy();
  expect(svgName).toBeTruthy();
  const cleanMd = strFromU8(files[mdName]);
  const cleanSvg = strFromU8(files[svgName]);
  expect(cleanMd).toContain("Source \\[1\\]");
  expect(cleanMd).toContain("తెలుగు");
  expect(cleanMd).toContain("مرحبا");
  expect(cleanMd).toContain('x = "  kept  "');
  expect(cleanMd).toContain("- Agentic AI");
  expect(cleanMd).toContain("Goal-directed autonomous systems");
  expect(cleanMd).not.toContain("Thinking for 2s");
  expect(cleanSvg).toContain("<circle");
  expect(cleanSvg).not.toContain("animateTransform");
  const cleanWarnings = await popup.evaluate(
    "[...document.querySelectorAll('ul[aria-label=\"Export warnings\"] li')].map(li => li.textContent)",
  );
  expect(cleanWarnings.join(" ")).toContain("Explicit language metadata");
  expect(cleanWarnings.join(" ")).toContain(
    "Explicit text directionality metadata",
  );

  // 2. Genuine visual omissions -> auto-download blocked, specific warnings visible before confirmation, alt text preserved on explicit download, Clear session cleans up
  await page.goto("https://chatgpt.com/c/omf-partial");
  await helper.closePopup();
  popup = await helper.openPopup();
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect
    .poll(
      () =>
        popup.evaluate(
          "document.querySelector('[role=status]')?.textContent ?? ''",
        ),
      { timeout: 20_000 },
    )
    .toContain(
      "Capture finished with omitted content. Review before downloading.",
    );
  expect(helper.completed.length).toBe(1);
  expect(await popup.evaluate("chrome.action.getBadgeText({})")).toBe("!");
  const warnings = await popup.evaluate(
    "[...document.querySelectorAll('ul[aria-label=\"Export warnings\"] li')].map(li => li.textContent)",
  );
  expect(warnings.join(" ")).toContain("unsupported markup");
  expect(warnings.join(" ")).toContain("Cross-origin");

  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Download partial export anyway');
      btn.click();
    })()
  `);
  await expect.poll(() => helper.completed.length, { timeout: 15_000 }).toBe(2);
  const partialMd = await readFile(
    path.join(profile, helper.completed[1]),
    "utf8",
  );
  expect(partialMd).toContain("Agentic Loop Diagram");
  expect(partialMd).toContain("Inline SVG uses unsupported markup");

  // Clear session cleanup
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Clear session');
      btn.click();
    })()
  `);
  await expect
    .poll(() =>
      popup.evaluate(
        "document.querySelector('[role=status]')?.textContent ?? ''",
      ),
    )
    .toContain("Local capture session cleared.");
});

test("M4-01 E2E (M4-01-AC-06/07/08/09/10): exports Markdown and PDF Print Preview from same stored session, enforces incomplete confirmation, rejects invalid/cleared sessions, and invokes native print truthfully", async ({
  page,
  context,
  profile,
}) => {
  const pdfChatHtml = `<!doctype html>
  <html lang="en"><head><meta charset="utf-8"><title>M4 PDF Preview Chat</title></head>
  <body><main><div id="scroller" style="height: 480px; overflow-y: auto;">
    <article data-testid="conversation-turn-1"><div data-message-author-role="user" data-message-id="pdf-u1"><p>Explain PDF export</p></div></article>
    <article data-testid="conversation-turn-2"><div data-message-author-role="assistant" data-message-id="pdf-a1">
      <p>Supports <span lang="te">తెలుగు</span> and <bdi>مرحبا</bdi> with <span class="katex"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><annotation encoding="application/x-tex">E = mc^2</annotation></semantics></math></span></span>.</p>
      <pre><code class="language-ts">  const keep = "  exact  ";\n</code></pre>
      <figure><img src="/pdf-chart.png" alt="Local PDF Chart" width="1" height="1" /><figcaption>Chart caption</figcaption></figure>
      <table><thead><tr><th>Table heading</th></tr></thead><tbody>
        <tr><td>Ordinary preview row</td></tr>
        <tr><td>${Array.from({ length: 25 }, (_, i) => `<p>Size-sensitive row line ${i + 1}</p>`).join("")}</td></tr>
      </tbody></table>
    </div></article>
  </div></main></body></html>`;

  const pdfIncompleteHtml = `<!doctype html>
  <html lang="en"><head><meta charset="utf-8"><title>M4 Partial PDF Chat</title></head>
  <body><main><div id="scroller" style="height: 480px; overflow-y: auto;">
    <article data-testid="conversation-turn-1"><div data-message-author-role="assistant" data-message-id="pdf-inc-1">
      <p>Kept partial text</p>
      <svg width="20" height="20"><style>.x{fill:red}</style><rect width="10" height="10"/></svg>
    </div></article>
  </div></main></body></html>`;

  await context.route("https://chatgpt.com/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/c/m4-pdf-chat") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: pdfChatHtml,
      });
    }
    if (url.pathname === "/pdf-chart.png") {
      return route.fulfill({
        status: 200,
        contentType: "image/png",
        body: LARGE_PNG,
      });
    }
    if (url.pathname === "/c/m4-pdf-partial") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: pdfIncompleteHtml,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  // 1. Capture once -> auto-downloads ZIP, then open PDF Print Preview from the SAME session without recapturing
  await page.goto("https://chatgpt.com/c/m4-pdf-chat");
  const helper = await createPopupHelper(context, page, profile);
  let popup = await helper.openPopup();
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect.poll(() => helper.completed.length, { timeout: 20_000 }).toBe(1);

  const previewPagePromise = context.waitForEvent("page");
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export PDF (Print Preview)');
      btn.click();
    })()
  `);
  const previewPage = await previewPagePromise;
  await previewPage.waitForLoadState("load");

  await expect
    .poll(() =>
      previewPage.evaluate(
        "document.querySelector('[role=status]')?.textContent ?? ''",
      ),
    )
    .toContain("Preview ready");

  const previewInfo = await previewPage.evaluate(() => {
    const img = document.querySelector("img.pdf-image");
    const styleText =
      document.querySelector("style[data-pdf-print-style]")?.textContent ?? "";
    return {
      text: document.body.innerText,
      imgLoaded: Boolean(img && img.complete && img.naturalWidth > 0),
      imgIsBlob: Boolean(img && img.src.startsWith("blob:")),
      hasA4: styleText.includes("size: A4;"),
    };
  });
  expect(previewInfo.text).toContain("తెలుగు");
  expect(previewInfo.text).toContain("مرحبا");
  expect(previewInfo.text).toContain('  const keep = "  exact  ";');
  expect(previewInfo.text).toContain("Chart caption");
  expect(previewInfo.imgLoaded).toBe(true);
  expect(previewInfo.imgIsBlob).toBe(true);
  expect(previewInfo.hasA4).toBe(true);
  const measuredRow = previewPage
    .locator("tbody > tr")
    .filter({ hasText: "Size-sensitive row line 25" });
  await expect(measuredRow).toBeVisible();
  expect(await measuredRow.getAttribute("data-pdf-oversized-row")).toBeNull();

  // Change paper/orientation controls -> print CSS updates dynamically
  await previewPage.selectOption('select[aria-label="Paper size"]', "Letter");
  await previewPage.selectOption(
    'select[aria-label="Orientation"]',
    "landscape",
  );
  await expect
    .poll(() =>
      previewPage.evaluate(
        "document.querySelector('style[data-pdf-print-style]')?.textContent ?? ''",
      ),
    )
    .toContain("size: Letter landscape;");
  await expect(measuredRow).toHaveAttribute("data-pdf-oversized-row", "");
  await previewPage.selectOption('select[aria-label="Margins"]', "20");
  await expect
    .poll(() =>
      previewPage.evaluate(
        "document.querySelector('style[data-pdf-print-style]')?.textContent ?? ''",
      ),
    )
    .toContain("margin: 20mm;");
  await expect(measuredRow).toHaveAttribute("data-pdf-oversized-row", "");
  expect(
    await previewPage
      .locator("tbody > tr")
      .filter({ hasText: "Ordinary preview row" })
      .getAttribute("data-pdf-oversized-row"),
  ).toBeNull();

  // M4-01I: Default theme is light; repeated Light <-> Dark switches preserve paper/orientation,
  // update print CSS & preview shell, hide toolbar under @media print, and keep blob images intact
  expect(
    await previewPage.locator('select[aria-label="Theme"]').inputValue(),
  ).toBe("light");
  await previewPage.selectOption('select[aria-label="Theme"]', "dark");
  await expect
    .poll(() =>
      previewPage.evaluate(
        "document.querySelector('style[data-pdf-print-style]')?.textContent ?? ''",
      ),
    )
    .toContain("color-scheme: dark;");
  const darkCheck = await previewPage.evaluate(() => {
    const css =
      document.querySelector("style[data-pdf-print-style]")?.textContent ?? "";
    const img = document.querySelector(".preview-sheet img");
    return {
      shellTheme:
        document.querySelector(".preview-shell")?.getAttribute("data-theme") ??
        "",
      hasLetterLandscape: css.includes("size: Letter landscape;"),
      hasDarkPageBg: css.includes("background: #0f172a;"),
      tipText: document.querySelector(".preview-print-tip")?.textContent ?? "",
      imgLoaded: Boolean(img && img.complete && img.naturalWidth > 0),
      imgIsBlob: Boolean(img && img.src.startsWith("blob:")),
    };
  });
  expect(darkCheck.shellTheme).toBe("dark");
  expect(darkCheck.hasLetterLandscape).toBe(true);
  expect(darkCheck.hasDarkPageBg).toBe(true);
  expect(darkCheck.tipText).toContain("Background graphics");
  expect(darkCheck.imgLoaded).toBe(true);
  expect(darkCheck.imgIsBlob).toBe(true);

  await previewPage.emulateMedia({ media: "print" });
  const toolbarDisplayInPrint = await previewPage.evaluate(
    () => getComputedStyle(document.querySelector(".preview-toolbar")).display,
  );
  expect(toolbarDisplayInPrint).toBe("none");
  await previewPage.emulateMedia({ media: "screen" });

  // Switch back to light and then dark again to verify repeated theme switching stability
  await previewPage.selectOption('select[aria-label="Theme"]', "light");
  await expect
    .poll(() =>
      previewPage.evaluate(
        "document.querySelector('style[data-pdf-print-style]')?.textContent ?? ''",
      ),
    )
    .toContain("color-scheme: light;");
  await previewPage.selectOption('select[aria-label="Theme"]', "dark");
  await expect
    .poll(() =>
      previewPage.evaluate(
        "document.querySelector('style[data-pdf-print-style]')?.textContent ?? ''",
      ),
    )
    .toContain("color-scheme: dark;");

  // M7-01: Test A3, Font family, Font size, and custom sanitized Filename -> document.title before print
  await previewPage.selectOption('select[aria-label="Paper size"]', "A3");
  await previewPage.selectOption('select[aria-label="Font family"]', "serif");
  await previewPage.selectOption('select[aria-label="Font size"]', "12");
  await expect
    .poll(() =>
      previewPage.evaluate(
        "document.querySelector('style[data-pdf-print-style]')?.textContent ?? ''",
      ),
    )
    .toContain("size: A3 landscape;");
  const styledCss = await previewPage.evaluate(
    "document.querySelector('style[data-pdf-print-style]')?.textContent ?? ''",
  );
  expect(styledCss).toContain("Georgia");
  expect(styledCss).toContain("font-size: 12pt;");

  const filenameInput = previewPage.locator('input[aria-label="PDF filename"]');
  expect(await filenameInput.inputValue()).toBe("M4 PDF Preview Chat");
  await filenameInput.fill("../Custom: Report?.pdf");

  // Stub window.print() -> verify native print invoked with sanitized document.title and original H1 preserved
  await previewPage.evaluate(() => {
    window.__printCalls = 0;
    window.__titleAtPrint = "";
    window.print = () => {
      window.__printCalls += 1;
      window.__titleAtPrint = document.title;
    };
  });
  await previewPage.click('button:has-text("Print / Save as PDF")');
  await expect
    .poll(() => previewPage.evaluate(() => window.__printCalls))
    .toBe(1);
  expect(await previewPage.evaluate(() => window.__titleAtPrint)).toBe(
    "Custom Report",
  );
  expect(
    await previewPage.evaluate(
      "document.querySelector('.pdf-generated-header h1')?.textContent ?? ''",
    ),
  ).toBe("M4 PDF Preview Chat");
  expect(
    await previewPage.evaluate(
      "document.querySelector('[role=status]')?.textContent ?? ''",
    ),
  ).toContain("Complete Save as PDF in Chrome");

  // M7-02: Verify non-printing statistics summary and strict-mode blocking on unknown coverage
  const statsText = await previewPage.evaluate(
    "document.querySelector('[aria-label=\"Conversion statistics\"]')?.textContent ?? ''",
  );
  expect(statsText).toContain("Messages: 2");
  expect(statsText).toContain("source total unknown");
  const strictBox = previewPage.locator('input[aria-label="Strict mode"]');
  expect(await strictBox.isChecked()).toBe(false);
  await strictBox.check();
  await expect
    .poll(() =>
      previewPage.evaluate(
        "document.querySelector('.preview-strict-block[role=alert]')?.textContent ?? ''",
      ),
    )
    .toContain("Export blocked by strict mode");
  expect(
    await previewPage
      .locator('button:has-text("Print / Save as PDF")')
      .isDisabled(),
  ).toBe(true);
  // Attempt to bypass disabled button via DOM -> React suppresses click & no additional window.print() call occurs
  await previewPage.evaluate(() => {
    const btn = [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Print / Save as PDF"),
    );
    if (btn) {
      btn.disabled = false;
      btn.click();
    }
  });
  expect(await previewPage.evaluate(() => window.__printCalls)).toBe(1);
  await strictBox.uncheck();
  expect(
    await previewPage
      .locator('button:has-text("Print / Save as PDF")')
      .isDisabled(),
  ).toBe(false);

  // 2. Reopen popup (opening preview tab closes transient popup in Chrome) and Clear session -> preview detects cleared session on print & clears rendered content
  popup = await helper.openPopup();
  await expect
    .poll(() =>
      popup.evaluate(
        "Boolean([...document.querySelectorAll('button')].find(b => b.textContent === 'Clear session'))",
      ),
    )
    .toBe(true);
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Clear session');
      btn.click();
    })()
  `);
  await expect
    .poll(() =>
      popup.evaluate(
        "document.querySelector('[role=status]')?.textContent ?? ''",
      ),
    )
    .toContain("Local capture session cleared.");

  await previewPage.click('button:has-text("Print / Save as PDF")');
  await expect
    .poll(() =>
      previewPage.evaluate(
        "document.querySelector('[role=alert]')?.textContent ?? ''",
      ),
    )
    .toContain("no longer active");
  expect(
    await previewPage.evaluate(
      "document.querySelector('.preview-sheet')?.childElementCount ?? -1",
    ),
  ).toBe(0);
  const parsedPreviewUrl = new URL(previewPage.url());
  const extOrigin = `${parsedPreviewUrl.protocol}//${parsedPreviewUrl.host}`;
  await previewPage.close();

  // 3. Invalid session URL fails safely with alert
  const badPreview = await context.newPage();
  await badPreview.goto(
    `${extOrigin}/print-preview.html?sessionId=invalid-s&documentId=invalid-d&jobId=invalid-j`,
  );
  await expect
    .poll(() =>
      badPreview.evaluate(
        "document.querySelector('[role=alert]')?.textContent ?? ''",
      ),
    )
    .toContain("no longer active");
  await badPreview.close();

  // 4. Incomplete capture requires explicit user confirmation before partial PDF preview
  await page.goto("https://chatgpt.com/c/m4-pdf-partial");
  await helper.closePopup();
  popup = await helper.openPopup();
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect
    .poll(
      () =>
        popup.evaluate(
          "document.querySelector('[role=status]')?.textContent ?? ''",
        ),
      { timeout: 20_000 },
    )
    .toContain("Capture finished with omitted content");
  expect(helper.completed.length).toBe(1);

  const partialPreviewPromise = context.waitForEvent("page");
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Preview partial PDF anyway');
      btn.click();
    })()
  `);
  const partialPreview = await partialPreviewPromise;
  await partialPreview.waitForLoadState("load");
  await expect
    .poll(() =>
      partialPreview.evaluate(
        "document.querySelector('[role=status]')?.textContent ?? ''",
      ),
    )
    .toContain("Partial capture preview ready (incomplete)");
  await partialPreview.close();
});

test("M4-01A E2E (R01/R02/R03/R06/R09/R10/R12): reopened popup Markdown download preserves session for repeated PDF previews, rejects mismatched IDs and cancelled sessions", async ({
  page,
  context,
  profile,
}) => {
  const minimalChatHtml = `<!doctype html>
  <html lang="en"><head><meta charset="utf-8"><title>Minimal Three Sentence Chat</title></head>
  <body><main><div id="scroller" style="height: 480px; overflow-y: auto;">
    <article data-testid="conversation-turn-1"><div data-message-author-role="user" data-message-id="min-u1"><p>Summarize photosynthesis in three sentences.</p></div></article>
    <article data-testid="conversation-turn-2"><div data-message-author-role="assistant" data-message-id="min-a1"><p>Plants convert sunlight into chemical energy. Chlorophyll absorbs light inside leaf chloroplasts. Oxygen is released as a vital byproduct.</p></div></article>
  </div></main></body></html>`;

  const slowCancelHtml = `<!doctype html>
  <html lang="en"><head><meta charset="utf-8"><title>Cancel PDF Chat</title></head>
  <body><main><div id="scroller" style="height: 300px; overflow-y: auto;">
    <div style="height: 2400px;">
      <article data-testid="conversation-turn-1"><div data-message-author-role="user" data-message-id="can-u1"><p>Long loading chat</p></div></article>
    </div>
    <div role="progressbar" aria-busy="true">Loading...</div>
  </div></main></body></html>`;

  await context.route("https://chatgpt.com/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/c/m4-01a-minimal") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: minimalChatHtml,
      });
    }
    if (url.pathname === "/c/m4-01a-cancel") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: slowCancelHtml,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  // 1. Minimal capture (R01/R02) -> auto-downloads Markdown with unknown coverage disclosure
  await page.goto("https://chatgpt.com/c/m4-01a-minimal");
  const helper = await createPopupHelper(context, page, profile);
  let popup = await helper.openPopup();
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect.poll(() => helper.completed.length, { timeout: 20_000 }).toBe(1);

  // 2. Close and reopen popup (R03) -> verify ready-with-unknown-coverage state
  await helper.closePopup();
  popup = await helper.openPopup();
  await expect
    .poll(() =>
      popup.evaluate(
        "document.querySelector('[role=status]')?.textContent ?? ''",
      ),
    )
    .toContain(
      "Capture ready. Full conversation coverage could not be independently verified.",
    );

  // 3. Download Markdown explicitly from reopened popup (R06) -> session must remain active
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Download Markdown');
      btn.click();
    })()
  `);
  await expect.poll(() => helper.completed.length, { timeout: 15_000 }).toBe(2);

  // 4. Open PDF Print Preview from the same reopened popup without recapture (R01/R02/R03/R06)
  const firstPreviewPromise = context.waitForEvent("page");
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export PDF (Print Preview)');
      btn.click();
    })()
  `);
  const firstPreview = await firstPreviewPromise;
  await firstPreview.waitForLoadState("load");
  await expect
    .poll(() =>
      firstPreview.evaluate(
        "document.querySelector('[role=status]')?.textContent ?? ''",
      ),
    )
    .toContain("Preview ready");
  const firstState = await firstPreview.evaluate(() => ({
    text: document.body.innerText,
    printDisabled: Boolean(
      [...document.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Print / Save as PDF"),
      )?.disabled,
    ),
    alert: document.querySelector("[role=alert]")?.textContent ?? "",
    href: window.location.href,
    hasPrintTipInNoPrint: Boolean(
      document.querySelector(".pdf-no-print .preview-print-tip"),
    ),
    historySession: window.history.state?.previewSession ?? null,
  }));
  expect(firstState.text).toContain(
    "Plants convert sunlight into chemical energy.",
  );
  expect(firstState.text).toContain("Oxygen is released as a vital byproduct.");
  expect(firstState.printDisabled).toBe(false);
  expect(firstState.alert).toBe("");
  expect(firstState.href).not.toContain("sessionId=");
  expect(firstState.href).not.toContain("documentId=");
  expect(firstState.href).not.toContain("jobId=");
  expect(firstState.hasPrintTipInNoPrint).toBe(true);
  expect(firstState.historySession?.sessionId).toBeTruthy();

  // C06: Browser reload preserves active session via per-tab history state without exposing query IDs
  await firstPreview.reload({ waitUntil: "load" });
  await expect
    .poll(() =>
      firstPreview.evaluate(
        "document.querySelector('[role=status]')?.textContent ?? ''",
      ),
    )
    .toContain("Preview ready");
  expect(
    await firstPreview.evaluate(
      "Boolean([...document.querySelectorAll('button')].find(b => b.textContent?.includes('Print / Save as PDF'))?.disabled)",
    ),
  ).toBe(false);

  const previewUrl = new URL(firstPreview.url());
  const activeSessionId = firstState.historySession.sessionId;
  const activeDocumentId = firstState.historySession.documentId;
  const activeJobId = firstState.historySession.jobId;
  const extOrigin = `${previewUrl.protocol}//${previewUrl.host}`;
  const fullQueryPreviewUrl = `${extOrigin}/print-preview.html?sessionId=${encodeURIComponent(activeSessionId)}&documentId=${encodeURIComponent(activeDocumentId)}&jobId=${encodeURIComponent(activeJobId)}`;
  await firstPreview.close();

  // 5. Reopen popup and open PDF Print Preview a second time from the same active session (R12)
  popup = await helper.openPopup();
  await expect
    .poll(() =>
      popup.evaluate(
        "Boolean([...document.querySelectorAll('button')].find(b => b.textContent === 'Export PDF (Print Preview)'))",
      ),
    )
    .toBe(true);
  const secondPreviewPromise = context.waitForEvent("page");
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export PDF (Print Preview)');
      btn.click();
    })()
  `);
  const secondPreview = await secondPreviewPromise;
  await secondPreview.waitForLoadState("load");
  await expect
    .poll(() =>
      secondPreview.evaluate(
        "document.querySelector('[role=status]')?.textContent ?? ''",
      ),
    )
    .toContain("Preview ready");
  expect(
    await secondPreview.evaluate(
      "Boolean([...document.querySelectorAll('button')].find(b => b.textContent?.includes('Print / Save as PDF'))?.disabled)",
    ),
  ).toBe(false);
  await secondPreview.close();

  // 6. Mismatched documentId with otherwise valid active sessionId/jobId is rejected safely (R10)
  const mismatchedPreview = await context.newPage();
  await mismatchedPreview.goto(
    `${extOrigin}/print-preview.html?sessionId=${encodeURIComponent(activeSessionId ?? "")}&documentId=mismatched-doc-id&jobId=${encodeURIComponent(activeJobId ?? "")}`,
  );
  await expect
    .poll(() =>
      mismatchedPreview.evaluate(
        "document.querySelector('[role=alert]')?.textContent ?? ''",
      ),
    )
    .toContain("no longer active");
  expect(
    await mismatchedPreview.evaluate(
      "Boolean([...document.querySelectorAll('button')].find(b => b.textContent?.includes('Print / Save as PDF'))?.disabled)",
    ),
  ).toBe(true);
  await mismatchedPreview.close();

  // 7. Cancelled capture clears session and cannot be opened in preview (R09)
  await page.goto("https://chatgpt.com/c/m4-01a-cancel");
  popup = await helper.openPopup();
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect
    .poll(() =>
      popup.evaluate(
        "Boolean([...document.querySelectorAll('button')].find(b => b.textContent === 'Cancel'))",
      ),
    )
    .toBe(true);
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Cancel');
      btn.click();
    })()
  `);
  await expect
    .poll(() =>
      popup.evaluate(
        "document.querySelector('[role=status]')?.textContent ?? ''",
      ),
    )
    .toBe("Capture cancelled.");
  expect(
    await popup.evaluate(
      "Boolean([...document.querySelectorAll('button')].find(b => b.textContent === 'Export PDF (Print Preview)' || b.textContent === 'Preview partial PDF anyway'))",
    ),
  ).toBe(false);

  const cancelledPreview = await context.newPage();
  await cancelledPreview.goto(fullQueryPreviewUrl);
  await expect
    .poll(() =>
      cancelledPreview.evaluate(
        "document.querySelector('[role=alert]')?.textContent ?? ''",
      ),
    )
    .toContain("no longer active");
  expect(
    await cancelledPreview.evaluate(
      "Boolean([...document.querySelectorAll('button')].find(b => b.textContent?.includes('Print / Save as PDF'))?.disabled)",
    ),
  ).toBe(true);
  await cancelledPreview.close();
});

test("M4-01E E2E: captures live-like virtualized generated-image turn with h4[data-final-response] heading into Markdown ZIP and PDF Preview, and rejects genuine missing-identity turns", async ({
  page,
  context,
  profile,
}) => {
  const liveLikeImgHtml = `<!doctype html>
  <html lang="en"><head><meta charset="utf-8"><title>Red Cube Blue Sphere</title>
  <style>.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;}</style>
  </head><body><main><div id="scroller" style="height: 480px; overflow-y: auto;">
    <div data-virtualized-turn="true">
      <div data-turn-key="e-tk-1">
        <div data-content-search-turn-key="e-cstk-1">
          <div data-accepted-prompt-id="e-prompt-u1" data-chatgpt-search-message-ids="e-search-u1">
            <div data-content-search-unit-key="e-unit-u1">
              <div data-user-message-bubble="true" data-user-message-has-prompt="true">
                <p>Generate a photorealistic image of a red cube and a blue sphere.</p>
              </div>
            </div>
          </div>
          <div data-talvt-turn-state="complete">
            <div>
              <div>
                <h4 class="sr-only" data-final-response="true">ChatGPT said:</h4>
                <div data-response-body="true" data-chatgpt-search-message-ids="e-msg-a1">
                  <button type="button" aria-label="View generated image">
                    <img src="/m4e-cube.png" alt="Red cube and blue sphere" width="256" height="256" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div></main></body></html>`;

  const missingIdHtml = `<!doctype html>
  <html lang="en"><head><meta charset="utf-8"><title>Genuine Missing Identity</title></head>
  <body><main><div id="scroller" style="height: 480px; overflow-y: auto;">
    <div data-virtualized-turn="true" data-turn-key="miss-tk-1">
      <div data-final-response="true"><p>Assistant message with no identity</p></div>
    </div>
  </div></main></body></html>`;

  await context.route("https://chatgpt.com/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/c/m4-01e-live-like") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: liveLikeImgHtml,
      });
    }
    if (url.pathname === "/m4e-cube.png") {
      return route.fulfill({
        status: 200,
        contentType: "image/png",
        body: LARGE_PNG,
      });
    }
    if (url.pathname === "/c/m4-01e-missing-id") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: missingIdHtml,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  // 1. Live-like virtualized turn -> captures cleanly without missing-identity, downloads Markdown ZIP with raster asset
  await page.goto("https://chatgpt.com/c/m4-01e-live-like");
  const helper = await createPopupHelper(context, page, profile);
  let popup = await helper.openPopup();
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect.poll(() => helper.completed.length, { timeout: 20_000 }).toBe(1);

  const zipBytes = new Uint8Array(
    await readFile(path.join(profile, helper.completed[0])),
  );
  const files = unzipSync(zipBytes);
  const mdName = Object.keys(files).find((k) => k.endsWith(".md"));
  const pngName = Object.keys(files).find((k) => k.endsWith(".png"));
  expect(mdName).toBeTruthy();
  expect(pngName).toBeTruthy();
  const mdText = strFromU8(files[mdName]);
  expect(mdText).toContain("Generate a photorealistic image of a red cube");
  expect(mdText).toContain("Red cube and blue sphere");
  expect(mdText).not.toContain("ChatGPT said:");

  // 2. Same session -> PDF Print Preview displays the captured raster image
  const previewPromise = context.waitForEvent("page");
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export PDF (Print Preview)');
      btn.click();
    })()
  `);
  const previewPage = await previewPromise;
  await previewPage.waitForLoadState("load");
  await expect
    .poll(() =>
      previewPage.evaluate(
        "document.querySelector('[role=status]')?.textContent ?? ''",
      ),
    )
    .toContain("Preview ready");
  const imgInfo = await previewPage.evaluate(() => {
    const img = document.querySelector("img.pdf-image");
    return {
      found: Boolean(img),
      complete: Boolean(img?.complete),
      naturalWidth: img?.naturalWidth ?? 0,
      isBlob: Boolean(img?.src.startsWith("blob:")),
      alt: img?.alt ?? "",
    };
  });
  expect(imgInfo.found).toBe(true);
  expect(imgInfo.complete).toBe(true);
  expect(imgInfo.naturalWidth).toBeGreaterThan(0);
  expect(imgInfo.isBlob).toBe(true);
  expect(imgInfo.alt).toBe("Red cube and blue sphere");
  await previewPage.close();

  // 3. Clear session
  popup = await helper.openPopup();
  await expect
    .poll(() =>
      popup.evaluate(
        "Boolean([...document.querySelectorAll('button')].find(b => b.textContent === 'Clear session'))",
      ),
    )
    .toBe(true);
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Clear session');
      btn.click();
    })()
  `);
  await expect
    .poll(() =>
      popup.evaluate(
        "document.querySelector('[role=status]')?.textContent ?? ''",
      ),
    )
    .toContain("Local capture session cleared.");

  // 4. Negative: genuine identity-less assistant turn still stops with missing-identity
  await page.goto("https://chatgpt.com/c/m4-01e-missing-id");
  await helper.closePopup();
  popup = await helper.openPopup();
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect
    .poll(
      () =>
        popup.evaluate(
          "document.querySelector('[role=status]')?.textContent ?? ''",
        ),
      { timeout: 20_000 },
    )
    .toContain("missing stable source identities");
});

test("IMG-12B E2E (B-R14/B-R15/B-R16): cancelling during stalled image retrieval leaves no persisted assets and a fresh capture exports Markdown ZIP and PDF Preview", async ({
  page,
  context,
  profile,
}) => {
  const html = `<!doctype html>
  <html lang="en"><head><meta charset="utf-8"><title>IMG-12B E2E Cancel Recovery</title></head>
  <body><main><div id="scroller" style="height: 480px; overflow-y: auto;">
    <article data-testid="conversation-turn-1">
      <div data-message-author-role="assistant" data-message-id="img12b-a1">
        <p>Cancel and recovery image check.</p>
        <img src="/img12b-asset.png" alt="IMG-12B verified raster" width="64" height="64" />
      </div>
    </article>
  </div></main></body></html>`;

  let delayImage = true;
  let imageFetchStarted = false;
  let releaseDelayedImage = () => {};

  await context.route("https://chatgpt.com/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/c/img-12b-e2e") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: html,
      });
    }
    if (url.pathname === "/img12b-asset.png") {
      if (delayImage) {
        // First request (initial page <img> load) returns PNG immediately so DOM is settled;
        // subsequent capture fetch() stalls until released after cancellation.
        if (!imageFetchStarted) {
          imageFetchStarted = true;
          return route.fulfill({
            status: 200,
            contentType: "image/png",
            body: LARGE_PNG,
          });
        }
        await new Promise((resolve) => {
          releaseDelayedImage = resolve;
          setTimeout(resolve, 6_000);
        });
        return route.abort("failed");
      }
      return route.fulfill({
        status: 200,
        contentType: "image/png",
        body: LARGE_PNG,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.goto("https://chatgpt.com/c/img-12b-e2e");
  const helper = await createPopupHelper(context, page, profile);

  // 1. Start capture while image fetch is stalled, then cancel promptly (B-R14)
  let popup = await helper.openPopup();
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect
    .poll(() =>
      popup.evaluate(
        "Boolean([...document.querySelectorAll('button')].find(b => b.textContent === 'Cancel'))",
      ),
    )
    .toBe(true);
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Cancel');
      btn.click();
    })()
  `);
  await expect
    .poll(
      () =>
        popup.evaluate(
          "document.querySelector('[role=status]')?.textContent ?? ''",
        ),
      { timeout: 15_000 },
    )
    .toMatch(/cancel|idle/iu);
  releaseDelayedImage();
  expect(helper.completed.length).toBe(0);

  // 2. Fresh capture with healthy image succeeds into Markdown ZIP + PDF Preview (B-R15/B-R16)
  delayImage = false;
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect.poll(() => helper.completed.length, { timeout: 20_000 }).toBe(1);
  const zipBytes = new Uint8Array(
    await readFile(path.join(profile, helper.completed[0])),
  );
  const files = unzipSync(zipBytes);
  const pngName = Object.keys(files).find((k) => k.endsWith(".png"));
  expect(pngName).toBeTruthy();
  expect(files[pngName].byteLength).toBe(LARGE_PNG.byteLength);

  const previewPromise = context.waitForEvent("page");
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export PDF (Print Preview)');
      btn.click();
    })()
  `);
  const previewPage = await previewPromise;
  await previewPage.waitForLoadState("load");
  await expect
    .poll(() =>
      previewPage.evaluate(
        "document.querySelector('[role=status]')?.textContent ?? ''",
      ),
    )
    .toContain("Preview ready");
  const hasBlobImg = await previewPage.evaluate(() => {
    const img = document.querySelector("img.pdf-image");
    return Boolean(
      img &&
      img.complete &&
      img.naturalWidth > 0 &&
      img.src.startsWith("blob:"),
    );
  });
  expect(hasBlobImg).toBe(true);
  await previewPage.close();
});

test("M7-03 E2E: validates message ranges, exports selected messages and selected text to PDF Preview, enforces R09 focus invalidation and R14 concurrency/print guards", async ({
  page,
  context,
  profile,
}) => {
  const helper = await createPopupHelper(context, page, profile);

  await context.route("https://chatgpt.com/c/m703-selection*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html>
      <html lang="en">
        <head><meta charset="utf-8"><title>M7-03 Selection Chat</title></head>
        <body>
          <main><div id="scroller" style="height: 480px; overflow-y: auto;">
            <article data-testid="conversation-turn-1">
              <div data-message-author-role="user" data-message-id="m1"><p>Message One Alpha</p></div>
            </article>
            <article data-testid="conversation-turn-2">
              <div data-message-author-role="assistant" data-message-id="m2"><p>Message Two Bravo SelectedSnippetHere</p></div>
            </article>
            <article data-testid="conversation-turn-3">
              <div data-message-author-role="user" data-message-id="m3"><p>Message Three Charlie</p></div>
            </article>
            <article data-testid="conversation-turn-4">
              <div data-message-author-role="assistant" data-message-id="m4"><p>Message Four Delta</p></div>
            </article>
          </div></main>
        </body>
      </html>`,
    }),
  );

  await page.goto("https://chatgpt.com/c/m703-selection");
  let popup = await helper.openPopup();

  // 1. Invalid message range rejected before capture starts (never falls back to entire conversation)
  await popup.evaluate(`
    (() => {
      const sel = document.querySelector('select[aria-label="Capture scope"]');
      const setVal = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      setVal.call(sel, 'messages');
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()
  `);
  await expect
    .poll(() =>
      popup.evaluate(
        "Boolean(document.querySelector('input[aria-label=\"Message numbers\"]'))",
      ),
    )
    .toBe(true);
  await popup.evaluate(`
    (() => {
      const input = document.querySelector('input[aria-label="Message numbers"]');
      const setVal = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setVal.call(input, '5-3');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()
  `);
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect
    .poll(() =>
      popup.evaluate(
        "document.querySelector('[role=status]')?.textContent ?? ''",
      ),
    )
    .toContain("reversed");
  expect(helper.completed.length).toBe(0);

  // 2. Valid range "1, 3-4" exports ONLY messages 1, 3, 4 in order to PDF Print Preview
  await popup.evaluate(`
    (() => {
      const input = document.querySelector('input[aria-label="Message numbers"]');
      const setVal = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setVal.call(input, '1, 3-4');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()
  `);
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect.poll(() => helper.completed.length, { timeout: 20_000 }).toBe(1);

  const previewPromise = context.waitForEvent("page");
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export PDF (Print Preview)');
      btn.click();
    })()
  `);
  const previewPage = await previewPromise;
  await previewPage.waitForLoadState("load");
  await expect
    .poll(() =>
      previewPage.evaluate(
        "document.querySelector('[role=status]')?.textContent ?? ''",
      ),
    )
    .toContain("Preview ready");

  const previewText = await previewPage.evaluate(
    "document.querySelector('.pdf-document')?.textContent ?? ''",
  );
  expect(previewText).toContain("Message One Alpha");
  expect(previewText).not.toContain("Message Two Bravo");
  expect(previewText).toContain("Message Three Charlie");
  expect(previewText).toContain("Message Four Delta");
  expect(previewText.indexOf("Message One Alpha")).toBeLessThan(
    previewText.indexOf("Message Three Charlie"),
  );
  expect(previewText.indexOf("Message Three Charlie")).toBeLessThan(
    previewText.indexOf("Message Four Delta"),
  );

  // 3. Rapid settings changes (R14) settle on the latest requested settings without recapture
  await previewPage.selectOption('select[aria-label="Paper size"]', "A3");
  await previewPage.selectOption('select[aria-label="Theme"]', "dark");
  await previewPage.selectOption('select[aria-label="Paper size"]', "Letter");
  await previewPage.selectOption('select[aria-label="Theme"]', "light");
  await expect
    .poll(() =>
      previewPage.evaluate(() => ({
        hasLetter: (
          document.querySelector("style[data-pdf-print-style]")?.textContent ??
          ""
        ).includes("size: Letter;"),
        theme:
          document.querySelector(".pdf-document")?.getAttribute("data-theme") ??
          null,
      })),
    )
    .toEqual({ hasLetter: true, theme: "light" });

  // 4. Duplicate rapid print requests (R14) trigger at most 1 window.print() while verification is pending
  await previewPage.evaluate(() => {
    window.__printCalls = 0;
    window.print = () => {
      window.__printCalls += 1;
    };
    const btn = [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Print / Save as PDF"),
    );
    btn?.click();
    btn?.click();
  });
  await expect
    .poll(() => previewPage.evaluate(() => window.__printCalls))
    .toBe(1);

  // 5. Clear session in popup -> returning focus to open Print Preview automatically invalidates it (R09)
  popup = await helper.openPopup();
  await expect
    .poll(() =>
      popup.evaluate(
        "Boolean([...document.querySelectorAll('button')].find(b => b.textContent === 'Clear session'))",
      ),
    )
    .toBe(true);
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Clear session');
      btn.click();
    })()
  `);
  await expect
    .poll(() =>
      popup.evaluate(
        "document.querySelector('[role=status]')?.textContent ?? ''",
      ),
    )
    .toContain("Local capture session cleared.");

  await previewPage.bringToFront();
  await previewPage.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect
    .poll(() =>
      previewPage.evaluate(
        "document.querySelector('.preview-error[role=alert]')?.textContent ?? ''",
      ),
    )
    .toContain("no longer active");
  expect(
    await previewPage.evaluate(
      "document.querySelector('.preview-sheet')?.children.length ?? -1",
    ),
  ).toBe(0);
  expect(
    await previewPage
      .locator('button:has-text("Print / Save as PDF")')
      .isDisabled(),
  ).toBe(true);
  await previewPage.close();

  // 6. Selected-text scope -> PDF Print Preview exports only selected text and works under Strict mode ON
  await page.bringToFront();
  await page.evaluate(() => {
    const p = document.querySelector('[data-message-id="m2"] p');
    const range = document.createRange();
    range.selectNodeContents(p);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  });
  popup = await helper.openPopup();
  await popup.evaluate(`
    (() => {
      const sel = document.querySelector('select[aria-label="Capture scope"]');
      const setVal = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      setVal.call(sel, 'selection');
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()
  `);
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
      btn.click();
    })()
  `);
  await expect.poll(() => helper.completed.length, { timeout: 20_000 }).toBe(2);

  const selPreviewPromise = context.waitForEvent("page");
  await popup.evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export PDF (Print Preview)');
      btn.click();
    })()
  `);
  const selPreviewPage = await selPreviewPromise;
  await selPreviewPage.waitForLoadState("load");
  await expect
    .poll(() =>
      selPreviewPage.evaluate(
        "document.querySelector('[role=status]')?.textContent ?? ''",
      ),
    )
    .toContain("Preview ready");
  const selText = await selPreviewPage.evaluate(
    "document.querySelector('.pdf-document')?.textContent ?? ''",
  );
  expect(selText).toContain("SelectedSnippetHere");
  expect(selText).not.toContain("Message One Alpha");
  // ADR 075: selection scope with zero omissions remains exportable in Strict mode
  await selPreviewPage.locator('input[aria-label="Strict mode"]').check();
  expect(
    await selPreviewPage
      .locator('button:has-text("Print / Save as PDF")')
      .isDisabled(),
  ).toBe(false);
  await selPreviewPage.close();
});

const FAILURE_DIAGNOSTIC_LAYOUTS = {
  article: `<article data-testid="conversation-turn-1">
    <div data-message-author-role="user" data-message-id="private-fixture-id">
      <p>Private fixture text.</p>
    </div>
  </article>`,
  virtualized: `<div data-virtualized-turn="" data-turn-key="tk-1" data-talvt-turn-state="idle">
    <div data-accepted-prompt-id="private-fixture-id">
      <div data-user-message-bubble="" data-user-message-has-prompt="true">
        <div data-thread-reading-passage=""><p>Private fixture text.</p></div>
      </div>
    </div>
  </div>`,
  transcript: `<ol data-conversation-transcript="">
    <li id="private-fixture-id" data-message-role="user">
      <div data-user-message-bubble="">
        <div data-user-message-copy=""><p>Private fixture text.</p></div>
      </div>
    </li>
  </ol>`,
};

for (const [layout, turns] of Object.entries(FAILURE_DIAGNOSTIC_LAYOUTS)) {
  test(`shows safe failure diagnostics for the ${layout} layout`, async ({
    context,
    page,
    profile,
  }) => {
    const url = "https://chatgpt.com/uc/private-fixture-url";
    await page.route(url, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><title>Diagnostic fixture</title><main>${turns}</main>`,
      }),
    );
    await page.goto(url);
    const helper = await createPopupHelper(context, page, profile);
    const popup = await helper.openPopup();

    // Inject into the extension's isolated world using the fixture's activeTab grant.
    await popup.evaluate(`
      (async () => {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => {
            crypto.subtle.digest = () => {
              const error = new TypeError("private-fixture-message <p>private</p>");
              error.name = "private-fixture-name";
              error.stack = "private-fixture-stack";
              throw error;
            };
          },
        });
        [...document.querySelectorAll('button')]
          .find(b => b.textContent === 'Export ChatGPT to Markdown/PDF').click();
      })()
    `);

    const code = "capture-failed-unexpected-exception";
    const stage = "fingerprint-message";
    const exceptionType = "TypeError";
    const statusText = () =>
      popup.evaluate("document.querySelector('[role=status]').textContent");
    await expect
      .poll(statusText)
      .toContain(`${code}, stage ${stage}, ${exceptionType}`);
    const failure = await popup.evaluate(
      "chrome.runtime.sendMessage({ type: 'capture:status' })",
    );
    expect(failure).toMatchObject({ status: "failed", code });
    expect(failure.message).toBe(await statusText());

    const { trace } = await popup.evaluate(
      "chrome.runtime.sendMessage({ type: 'capture:trace' })",
    );
    expect(trace.summary).toMatchObject({
      stopReason: "capture-failed",
      failure: { code, stage, exceptionType },
      coverage: "incomplete",
      cleanupCompleted: true,
    });
    expect(JSON.stringify([failure.message, trace])).not.toMatch(
      /private-fixture|Private fixture text|<p>|https:\/\//u,
    );
    expect(helper.downloads).toHaveLength(0);
  });
}

function buildBackgroundTimerChatHtml({
  missingLastId,
  messageCount = 6,
  disableBackgroundFallback = false,
}) {
  const messages = Array.from({ length: messageCount }, (_, index) => {
    const num = index + 1;
    const isLast = num === messageCount;
    return {
      id: missingLastId && isLast ? null : `bt-${num}`,
      role: num % 2 === 1 ? "user" : "assistant",
      text:
        num % 2 === 1
          ? `Background timer prompt ${num}.`
          : `Background timer answer ${num}.`,
    };
  });
  const title = disableBackgroundFallback
    ? "Background Timer Stale Virtualizer Chat"
    : missingLastId
      ? "Background Timer Missing ID Chat"
      : "Background Timer Unknown Coverage Chat";
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>${title}</title></head>
<body>
  <main>
    <div id="scroller" style="height: 360px; overflow-y: auto; overflow-anchor: none;">
      <div id="top-spacer" style="height: 0px;"></div>
      <div id="window"></div>
      <div id="bottom-spacer" style="height: 0px;"></div>
    </div>
  </main>
  <script>
    const MESSAGES = ${JSON.stringify(messages)};
    const DISABLE_BG_FALLBACK = ${JSON.stringify(disableBackgroundFallback)};
    const ITEM_HEIGHT = 240;
    const WINDOW_SIZE = 4;
    const sc = document.getElementById("scroller");
    const topSpacer = document.getElementById("top-spacer");
    const win = document.getElementById("window");
    const bottomSpacer = document.getElementById("bottom-spacer");
    let renderedStart = -1;
    let lastScrollTop = -1;

    function render() {
      const maxStart = MESSAGES.length - WINDOW_SIZE;
      const start = Math.max(0, Math.min(maxStart, Math.floor(sc.scrollTop / ITEM_HEIGHT)));
      if (start === renderedStart) return;
      renderedStart = start;
      topSpacer.style.height = (start * ITEM_HEIGHT) + "px";
      bottomSpacer.style.height = ((MESSAGES.length - start - WINDOW_SIZE) * ITEM_HEIGHT) + "px";
      win.innerHTML = MESSAGES.slice(start, start + WINDOW_SIZE)
        .map((m, offset) => {
          const idAttr = m.id ? ' data-message-id="' + m.id + '"' : "";
          return '<article data-testid="conversation-turn-' + (start + offset + 1) + '" style="height:' + ITEM_HEIGHT + 'px;box-sizing:border-box;">' +
            '<div data-message-author-role="' + m.role + '"' + idAttr + '><p>' + m.text + "</p></div>" +
          "</article>";
        })
        .join("");
    }

    function onScroll() {
      if (lastScrollTop === sc.scrollTop) return;
      lastScrollTop = sc.scrollTop;
      render();
    }

    sc.addEventListener("scroll", onScroll);
    // Match experiments/poc-02-03/fixture.mjs: a background fixture may defer paint-driven scroll events.
    if (!DISABLE_BG_FALLBACK) {
      setInterval(onScroll, 45);
    }
    render();
    sc.scrollTop = ITEM_HEIGHT;
    lastScrollTop = sc.scrollTop;
    render();
    document.documentElement.dataset.ready = "yes";
  </script>
</body>
</html>`;
}

test.describe("with Chromium background timer throttling enabled", () => {
  test.use({ normalTimerScheduling: true });
  for (const visibility of ["hidden", "visible"]) {
    test(
      "terminates missing-identity and unknown-coverage captures with the source " +
        visibility,
      async ({ context, page, profile }) => {
        const otherTab = await context.newPage();
        await otherTab.goto("chrome://extensions/");
        const extensionId = await otherTab
          .locator("extensions-item")
          .filter({ hasText: "GPT to PDF" })
          .getAttribute("id");
        expect(extensionId).toMatch(/^[a-p]{32}$/u);
        await otherTab.goto(
          `chrome-extension://${extensionId}/print-preview.html`,
        );

        await context.route("https://chatgpt.com/**", (route) => {
          const url = new URL(route.request().url());
          if (url.pathname === "/c/native-timing-missing") {
            return route.fulfill({
              status: 200,
              contentType: "text/html; charset=utf-8",
              body: buildBackgroundTimerChatHtml({ missingLastId: true }),
            });
          }
          if (url.pathname === "/c/native-timing-unknown") {
            return route.fulfill({
              status: 200,
              contentType: "text/html; charset=utf-8",
              body: buildBackgroundTimerChatHtml({ missingLastId: false }),
            });
          }
          return route.fulfill({ status: 404, body: "Not found" });
        });

        const helper = await createPopupHelper(context, page, profile, {
          extensionId,
        });
        const actual = [];

        for (const scenario of [
          {
            route: "missing",
            url: "https://chatgpt.com/c/native-timing-missing",
          },
          {
            route: "unknown",
            url: "https://chatgpt.com/c/native-timing-unknown",
          },
        ]) {
          await page.goto(scenario.url);
          await expect(page.locator("html")).toHaveAttribute(
            "data-ready",
            "yes",
          );
          const originalScrollTop = await page.evaluate(
            () => document.getElementById("scroller").scrollTop,
          );
          expect(originalScrollTop).toBe(240);

          let popup = await helper.openPopup();
          await popup.evaluate(`
            (() => {
              const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
              btn.click();
            })()
          `);
          await expect
            .poll(
              () =>
                popup.evaluate(
                  "chrome.runtime.sendMessage({ type: 'capture:status' }).then(r => r?.status)",
                ),
              { timeout: 10_000 },
            )
            .toMatch(/^(active|finalized|failed)$/);
          await helper.closePopup();

          await (visibility === "visible" ? page : otherTab).bringToFront();
          await expect
            .poll(() => page.evaluate(() => document.visibilityState))
            .toBe(visibility);
          await expect
            .poll(() => otherTab.evaluate(() => document.visibilityState))
            .toBe(visibility === "visible" ? "hidden" : "visible");

          let terminalStatus;
          await expect
            .poll(
              async () => {
                terminalStatus = await otherTab.evaluate(() =>
                  chrome.runtime.sendMessage({ type: "capture:status" }),
                );
                return terminalStatus?.status;
              },
              { timeout: 35_000 },
            )
            .toMatch(/^(finalized|failed)$/);

          expect(await page.evaluate(() => document.visibilityState)).toBe(
            visibility,
          );
          expect(await otherTab.evaluate(() => document.visibilityState)).toBe(
            visibility === "visible" ? "hidden" : "visible",
          );
          expect(
            await page.evaluate(
              () => document.getElementById("scroller").scrollTop,
            ),
          ).toBe(originalScrollTop);

          popup = await helper.openPopup();
          const { trace } = await popup.evaluate(
            "chrome.runtime.sendMessage({ type: 'capture:trace' })",
          );
          actual.push({
            route: scenario.route,
            status: terminalStatus.status,
            code: terminalStatus.code ?? null,
            stopReason: trace.summary.stopReason,
            coverage: trace.summary.coverage,
            restoration: trace.summary.restoration,
            cleanupCompleted: trace.summary.cleanupCompleted,
            knownCount: trace.summary.knownCount,
            acknowledgedCount: trace.summary.acknowledgedCount,
          });

          if (scenario.route === "missing") {
            expect(helper.downloads).toHaveLength(0);
          } else {
            await expect
              .poll(() =>
                popup.evaluate(
                  "Boolean([...document.querySelectorAll('button')].find(b => b.textContent === 'Download Markdown'))",
                ),
              )
              .toBe(true);
            await popup.evaluate(`
              (() => {
                const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Download Markdown');
                btn.click();
              })()
            `);
            await expect
              .poll(() => helper.completed.length, { timeout: 15_000 })
              .toBe(1);
            const md = await readFile(
              path.join(profile, helper.completed[0]),
              "utf8",
            );
            for (let i = 1; i <= 6; i++) {
              const marker =
                i % 2 === 1
                  ? `Background timer prompt ${i}.`
                  : `Background timer answer ${i}.`;
              expect(md).toContain(marker);
            }
            expect(md).toContain(
              "Capture coverage is `unknown` (`unproven-edge`)",
            );
            await popup.evaluate(`
              (() => {
                const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Clear session');
                btn.click();
              })()
            `);
            await expect
              .poll(() =>
                popup.evaluate(
                  "document.querySelector('[role=status]')?.textContent ?? ''",
                ),
              )
              .toContain("Local capture session cleared.");
          }
          await helper.closePopup();
        }

        expect(actual).toEqual([
          {
            route: "missing",
            status: "failed",
            code: "missing-identity",
            stopReason: "missing-identity",
            coverage: "incomplete",
            restoration: "restored",
            cleanupCompleted: true,
            knownCount: 5,
            acknowledgedCount: expect.any(Number),
          },
          {
            route: "unknown",
            status: "finalized",
            code: null,
            stopReason: "unproven-edge",
            coverage: "unknown",
            restoration: "restored",
            cleanupCompleted: true,
            knownCount: 6,
            acknowledgedCount: 6,
          },
        ]);
        await otherTab.close();
      },
    );
  }

  test("terminates safely with incomplete coverage when hidden virtualized content fails to update", async ({
    context,
    page,
    profile,
  }) => {
    const otherTab = await context.newPage();
    await otherTab.goto("chrome://extensions/");
    const extensionId = await otherTab
      .locator("extensions-item")
      .filter({ hasText: "GPT to PDF" })
      .getAttribute("id");
    expect(extensionId).toMatch(/^[a-p]{32}$/u);
    await otherTab.goto(`chrome-extension://${extensionId}/print-preview.html`);

    await context.route("https://chatgpt.com/**", (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/c/native-timing-stale") {
        return route.fulfill({
          status: 200,
          contentType: "text/html; charset=utf-8",
          body: buildBackgroundTimerChatHtml({
            missingLastId: false,
            messageCount: 8,
            disableBackgroundFallback: true,
          }),
        });
      }
      return route.fulfill({ status: 404, body: "Not found" });
    });

    await page.goto("https://chatgpt.com/c/native-timing-stale");
    await expect(page.locator("html")).toHaveAttribute("data-ready", "yes");
    const originalScrollTop = await page.evaluate(
      () => document.getElementById("scroller").scrollTop,
    );
    expect(originalScrollTop).toBe(240);

    const helper = await createPopupHelper(context, page, profile, {
      extensionId,
    });
    let popup = await helper.openPopup();
    await popup.evaluate(`
      (() => {
        const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown/PDF');
        btn.click();
      })()
    `);
    await expect
      .poll(
        () =>
          popup.evaluate(
            "chrome.runtime.sendMessage({ type: 'capture:status' }).then(r => r?.status)",
          ),
        { timeout: 10_000 },
      )
      .toMatch(/^(active|finalized|failed)$/);
    await helper.closePopup();

    await otherTab.bringToFront();
    await expect
      .poll(() => page.evaluate(() => document.visibilityState))
      .toBe("hidden");
    await expect
      .poll(() => otherTab.evaluate(() => document.visibilityState))
      .toBe("visible");

    let terminalStatus;
    await expect
      .poll(
        async () => {
          terminalStatus = await otherTab.evaluate(() =>
            chrome.runtime.sendMessage({ type: "capture:status" }),
          );
          return terminalStatus?.status;
        },
        { timeout: 35_000 },
      )
      .toMatch(/^(finalized|failed)$/);

    expect(await page.evaluate(() => document.visibilityState)).toBe("hidden");
    expect(await otherTab.evaluate(() => document.visibilityState)).toBe(
      "visible",
    );
    expect(
      await page.evaluate(() => document.getElementById("scroller").scrollTop),
    ).toBe(originalScrollTop);

    popup = await helper.openPopup();
    const { trace } = await popup.evaluate(
      "chrome.runtime.sendMessage({ type: 'capture:trace' })",
    );
    expect(trace.summary).toMatchObject({
      stopReason: "loading-timeout",
      coverage: "incomplete",
      restoration: "restored",
      cleanupCompleted: true,
    });
    expect(
      trace.summary.diagnosticCodeCounts?.["readiness-stalled"] ?? 0,
    ).toBeGreaterThan(0);
    expect(helper.downloads).toHaveLength(0);
    await helper.closePopup();
    await otherTab.close();
  });
});
