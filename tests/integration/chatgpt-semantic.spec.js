import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { createDocumentReader } from "../../src/document";

test.use({ launchOptions: { chromiumSandbox: true } });

const origin = "https://chatgpt.com";
const conversation = origin + "/c/semantic-fixture";
const entryUrl = origin + "/fixture-semantic.js";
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
          new URL("../../src/adapters/chatgpt/semantic.ts", import.meta.url),
        ),
        formats: ["es"],
      },
    },
  });
  bundle = output[0].output[0].code;
});

function turn(index, role, id, markup, time = "") {
  return `<article data-testid="conversation-turn-${index}"><div data-message-author-role="${role}" ${id ? `data-message-id="${id}"` : ""}>${markup}</div>${time}</article>`;
}

async function open(page, markup, title = "<title>Semantic fixture</title>") {
  await page.route(conversation, (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      headers: {
        "content-security-policy":
          "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'",
      },
      body: `<!doctype html><html lang="en" dir="ltr">${title}<main>${markup}</main></html>`,
    }),
  );
  await page.route(entryUrl, (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: bundle,
    }),
  );
  await page.goto(conversation);
}

function extract(page) {
  return page.evaluate(async (url) => {
    const { captureChatGPTDocument } = await import(url);
    return captureChatGPTDocument();
  }, entryUrl);
}

test("semantic fixture maps exact production UDM with ordered provenance", async ({
  page,
}) => {
  const source = "Cafe\u0301 తెలుగు العربية 👩‍💻";
  const whitespace = "  one\n\t two  \n";
  await open(
    page,
    [
      turn(20, "user", "one", "<p>Repeat</p>"),
      turn(
        3,
        "assistant",
        "two",
        [
          "<h2>Structure</h2>",
          `<p lang="ar" dir="rtl"><strong><em><u><del><sup><sub>${source}</sub></sup></del></u></em></strong><br><code>  x\t y </code> <a href="/reference"><em>Reference</em></a></p>`,
          "<ol start='3'><li>First<ul><li><p>Nested</p></li></ul></li><li><p>Second</p></li></ol>",
          "<blockquote><p>Quote</p></blockquote><hr>",
          `<pre><code class="language-typescript"><span>${whitespace}</span></code></pre>`,
          "<table><caption>Grid</caption><tbody><tr><th rowspan='2'>A</th><th colspan='2'>B</th></tr><tr><td>C</td><td>D</td></tr></tbody></table>",
          '<button data-testid="copy-turn-action-button">Copy</button><p hidden>Excluded</p>',
        ].join(""),
        '<time datetime="2026-12-05T01:02:03Z">Time</time>',
      ),
      turn(80, "user", "three", "<p>Repeat</p>"),
    ].join(""),
  );

  const { snapshot, diagnostics } = await extract(page);
  expect(diagnostics).toEqual([]);
  const { id, metadata } = snapshot.header;
  expect(metadata.title).toBe("Semantic fixture");
  expect(metadata.lang).toBe("en");
  expect(metadata.dir).toBe("ltr");
  expect(metadata.capturedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/u);
  expect(snapshot.header).toMatchObject({
    schemaVersion: "1.0.0-draft.1",
    source: { adapterId: "chatgpt", scope: "messages" },
    coverage: "unknown",
  });
  const base = (n, provenance = {}, attributes = {}) => ({
    id: `b-${id}-${n}`,
    provenance: { sourceOrder: n, ...provenance },
    lang: "en",
    dir: "ltr",
    ...attributes,
  });
  const text = (value, extras = {}) => ({
    type: "text",
    value,
    lang: "en",
    dir: "ltr",
    ...extras,
  });
  const paragraph = (n, value, generated) => ({
    ...base(n, generated ? { generated: true } : {}),
    type: "paragraph",
    children: [text(value)],
  });
  const arabic = { lang: "ar", dir: "rtl" };
  const expected = [
    {
      ...base(0, { sourceId: "one" }),
      type: "conversation-message",
      role: "user",
      children: [paragraph(1, "Repeat")],
    },
    {
      ...base(2, { sourceId: "two" }),
      type: "conversation-message",
      role: "assistant",
      sourceTimestamp: "2026-12-05T01:02:03Z",
      children: [
        {
          ...base(3),
          type: "heading",
          level: 2,
          children: [text("Structure")],
        },
        {
          ...base(4, {}, arabic),
          type: "paragraph",
          children: [
            text(source, {
              ...arabic,
              marks: ["bold", "italic", "underline", "strike", "sup", "sub"],
            }),
            { type: "break" },
            { type: "inline-code", value: "  x\t y " },
            text(" ", arabic),
            {
              type: "link",
              href: origin + "/reference",
              children: [text("Reference", { ...arabic, marks: ["italic"] })],
            },
          ],
        },
        {
          ...base(5),
          type: "list",
          ordered: true,
          start: 3,
          items: [
            [
              paragraph(6, "First", true),
              {
                ...base(7),
                type: "list",
                ordered: false,
                start: 1,
                items: [[paragraph(8, "Nested")]],
              },
            ],
            [paragraph(9, "Second")],
          ],
        },
        { ...base(10), type: "blockquote", children: [paragraph(11, "Quote")] },
        { ...base(12), type: "horizontal-rule" },
        {
          ...base(13),
          type: "code",
          language: "typescript",
          value: whitespace,
        },
        {
          ...base(14),
          type: "table",
          caption: [text("Grid")],
          rows: [
            [
              {
                header: true,
                rowSpan: 2,
                children: [paragraph(15, "A", true)],
              },
              {
                header: true,
                colSpan: 2,
                children: [paragraph(16, "B", true)],
              },
            ],
            [
              { children: [paragraph(17, "C", true)] },
              { children: [paragraph(18, "D", true)] },
            ],
          ],
        },
      ],
    },
    {
      ...base(19, { sourceId: "three" }),
      type: "conversation-message",
      role: "user",
      children: [paragraph(20, "Repeat")],
    },
  ];
  expect(snapshot.blocks).toEqual(expected);
  const reader = createDocumentReader(snapshot);
  const blocks = [];
  for await (const block of reader.blocks()) blocks.push(block);
  expect(blocks).toEqual(expected);
});

test("unsafe and unsupported content is diagnosed without executing markup", async ({
  page,
}) => {
  const requests = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.route("https://example.test/**", (route) => route.abort());
  await open(
    page,
    turn(
      1,
      "assistant",
      "",
      [
        '<p><a href="javascript:globalThis.executed=true"><b>Keep</b></a> <a href="https://u:p@example.test">Label</a></p>',
        '<script>globalThis.executed=true</script><iframe src="https://example.test/frame"></iframe><img src="https://example.test/image" onerror="globalThis.executed=true">',
        '<table><thead><tr><th rowspan="2">Cross-group span</th><th>A</th></tr></thead><tbody><tr><td>B</td></tr></tbody></table>',
        "<ol reversed><li>Reversed numbering</li></ol>",
      ].join(""),
    ),
  );
  const before = requests.slice();
  const result = await extract(page);
  expect(result.snapshot.header.coverage).toBe("incomplete");
  const [message] = result.snapshot.blocks;
  expect(message.provenance).not.toHaveProperty("sourceId");
  expect(message).not.toHaveProperty("sourceTimestamp");
  expect(message.children[0].children).toEqual([
    { type: "text", value: "Keep", lang: "en", dir: "ltr", marks: ["bold"] },
    { type: "text", value: " ", lang: "en", dir: "ltr" },
    { type: "text", value: "Label", lang: "en", dir: "ltr" },
  ]);
  expect(message.children.slice(1).map((block) => block.type)).toEqual(
    Array(4).fill("unsupported"),
  );
  expect(result.diagnostics.map(({ code }) => code)).toEqual([
    "missing-identity",
    "unsafe-link",
    "unsafe-link",
    ...Array(4).fill("unsupported-content"),
  ]);
  expect(requests).toEqual([...before, entryUrl]);
  expect(await page.evaluate(() => globalThis.executed)).toBeUndefined();
});

test("missing title, duplicate identity and resource limits reject the snapshot", async ({
  page,
}) => {
  await open(page, turn(1, "user", "one", "<p>Text</p>"), "");
  expect((await extract(page)).diagnostics.map(({ code }) => code)).toEqual([
    "document-title-required",
  ]);
  expect((await extract(page)).snapshot).toBeNull();

  for (const [content, diagnostic] of [
    [
      turn(1, "user", "one", "<p>First</p>") +
        turn(2, "user", "one", "<p>Second</p>"),
      "duplicate-identity",
    ],
    [turn(1, "user", "one", "x".repeat(120_001)), "static-limit"],
    [
      turn(1, "user", "one", "<div>".repeat(55) + "x" + "</div>".repeat(55)),
      "static-limit",
    ],
  ]) {
    await page.setContent(
      `<title>Semantic fixture</title><main>${content}</main>`,
    );
    const result = await extract(page);
    expect(result.snapshot).toBeNull();
    expect(result.diagnostics.at(-1).code).toBe(diagnostic);
  }
});
