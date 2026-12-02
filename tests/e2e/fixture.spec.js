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
  const button = "document.querySelector('button')";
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
