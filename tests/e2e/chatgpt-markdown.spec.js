import { chromium, expect, test as base } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { attachPopup } from "./chrome-action.js";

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
  fixture = await startFixtureServer();
});
test.afterAll(async () => {
  await new Promise((resolve, reject) =>
    fixture.server.close((error) => (error ? reject(error) : resolve())),
  );
});

async function createPopupHelper(context, page, profile) {
  const worker =
    context
      .serviceWorkers()
      .find((item) => item.url().endsWith("/background.js")) ??
    (await context.waitForEvent("serviceworker"));
  const id = new URL(worker.url()).hostname;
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
          "Boolean([...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown'))",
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
  const { evaluate } = await helper.openPopup();

  // 1. Entire conversation (contains >90 KiB PNG repeated twice -> downloads valid .zip)
  await evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown');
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
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown');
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
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown');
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
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown');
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

  // 5. Session cleanup via Clear session button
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
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown');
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
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown');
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
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown');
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
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown');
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
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export ChatGPT to Markdown');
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

  const unexpected = requests.filter(
    (url) =>
      !url.startsWith("https://chatgpt.com/c/m2-bug-001-live") &&
      !url.startsWith(`chrome-extension://${helper.id}/`) &&
      !url.startsWith(`blob:chrome-extension://${helper.id}/`),
  );
  expect(unexpected).toEqual([]);
});
