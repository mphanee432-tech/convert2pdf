import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";

test.use({ launchOptions: { chromiumSandbox: true } });

let staticBundle = "";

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
          new URL("../../src/adapters/chatgpt/static.ts", import.meta.url),
        ),
        formats: ["iife"],
        name: "__gptToPdfStatic",
      },
    },
  });
  staticBundle = output[0].output[0].code;
});

function observe(target) {
  return target.evaluate(
    `(() => {\n${staticBundle}\nreturn __gptToPdfStatic.observeChatGPT();\n})()`,
  );
}

const url = "https://chatgpt.com/c/synthetic-test";
const pre = "  const café = 1;\n\tprint(café);  \n";
const unicode = "Cafe\u0301 తెలుగు العربية 日本語 👩‍💻";

async function open(page, markup, target = url) {
  await page.route(target, (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      headers: {
        "content-security-policy":
          "default-src 'none'; style-src 'unsafe-inline'",
      },
      body: "<!doctype html>" + markup,
    }),
  );
  await page.goto(target);
}

function turn(index, id, role, body, metadata = "") {
  return `<article data-testid="conversation-turn-${index}">
    <div data-message-author-role="${role}" ${id ? `data-message-id="${id}"` : ""}>${body}</div>
    ${metadata}
  </article>`;
}

test("T01 T04 T05 T06 T08 T10 T11 T12 T13 T14 T19: ordered active source", async ({
  page,
}) => {
  const prompt = turn(1, "first", "user", "Copy");
  await open(
    page,
    `<title>Synthetic title</title><nav>${turn(9, "nav", "assistant", "sidebar")}</nav>
    <main>${prompt}
    <div style="display:none">${prompt}</div>
    ${turn(
      2,
      "reply",
      "assistant",
      `<p>${unicode}<br>Thinking</p><p><br></p><pre><code>${pre}</code></pre>
      <button data-testid="good-response-turn-action-button">feedback</button><button data-testid="copy-turn-action-button">Copy action</button><div data-testid="thought-summary">reasoning</div>`,
      '<time datetime="2026-12-05T01:02:03Z">Displayed time</time>',
    )}
    <div aria-hidden="true">${turn(2, "inactive", "assistant", "alternative")}</div>
    ${turn(3, "repeat", "user", "Copy")}
    <form>${turn(10, "composer", "user", "draft")}</form></main>`,
  );
  const result = await observe(page);
  expect(result).toEqual({
    detection: "conversation",
    title: "Synthetic title",
    coverage: "unknown",
    diagnostics: [],
    messages: [
      {
        sourceId: "first",
        role: "user",
        parts: [{ kind: "text", value: "Copy" }],
      },
      {
        sourceId: "reply",
        role: "assistant",
        sourceTimestamp: "2026-12-05T01:02:03Z",
        parts: [
          { kind: "text", value: unicode + "\nThinking" },
          { kind: "text", value: "\n" },
          { kind: "preformatted", value: pre },
        ],
      },
      {
        sourceId: "repeat",
        role: "user",
        parts: [{ kind: "text", value: "Copy" }],
      },
    ],
  });
  expect(await observe(page)).toEqual(result);
});

test("T02: unsupported sources, categories and frames", async ({ page }) => {
  for (const target of [
    "https://chatgpt.com.example.test/c/example",
    "https://example.test/chatgpt.com/c/example",
    "http://chatgpt.com/c/example",
    "https://chatgpt.com:8443/c/example",
  ]) {
    await open(page, "<main></main>", target);
    expect((await observe(page)).detection).toBe("unsupported-source");
  }
  await page.goto("about:blank");
  expect((await observe(page)).detection).toBe("unsupported-source");
  await open(page, "<main></main>", "https://chatgpt.com/");
  const emptyRoot = await observe(page);
  expect(emptyRoot.detection).toBe("non-conversation");
  expect(emptyRoot.diagnostics.map(({ code }) => code)).toContain(
    "non-conversation",
  );
  await page.setContent('<iframe srcdoc="<main></main>"></iframe>');
  const frame = page.frames()[1];
  expect((await observe(frame)).detection).toBe("unsupported-source");
});

test("T02B (ADR 079/082): URL-path-independent conversation detection across regular, Project, custom GPT, shared, and unfamiliar paths", async ({
  page,
}) => {
  const validConversationHtml = `<main>${turn(1, "u1", "user", "<p>Hello</p>")}${turn(2, "a1", "assistant", "<p>World</p>")}</main>`;
  const expectedNoMessagesText =
    "No conversation messages detected. Open a conversation or allow the conversation to finish loading, then try again.";

  // 1. Identical DOM produces identical conversation detection results across all URL paths on https://chatgpt.com
  const conversationPaths = [
    "https://chatgpt.com/c/67f12345-abcd-4321-9876-abcdef123456",
    "https://chatgpt.com/g/g-p-67ab12cd-my_project/c/67f12345-abcd",
    "https://chatgpt.com/g/g-abc123-custom-gpt",
    "https://chatgpt.com/g/g-abc123-custom-gpt/c/67f12345-abcd",
    "https://chatgpt.com/uc/67f12345-abcd-4321-9876-abcdef123456",
    "https://chatgpt.com/share/67f12345-abcd",
    "https://chatgpt.com/?temporary-chat=true",
    "https://chatgpt.com/workspace/custom/thread-42",
  ];
  let baselineConversation;
  for (const target of conversationPaths) {
    await open(page, validConversationHtml, target);
    const obs = await observe(page);
    expect(obs.detection).toBe("conversation");
    expect(obs.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(obs.messages.map((m) => m.sourceId)).toEqual(["u1", "a1"]);
    if (!baselineConversation) baselineConversation = obs;
    else expect(obs).toEqual(baselineConversation);
  }

  // 2. Identical zero-turn DOM produces identical non-conversation diagnostics regardless of pathname
  const emptyPaths = [
    "https://chatgpt.com/",
    "https://chatgpt.com/c/empty-conversation",
    "https://chatgpt.com/g/g-p-67ab12cd-my_project/project",
    "https://chatgpt.com/g/g-abc123-custom-gpt",
    "https://chatgpt.com/uc/empty-landing",
    "https://chatgpt.com/share/empty-share",
    "https://chatgpt.com/workspace/empty",
  ];
  let baselineEmpty;
  for (const target of emptyPaths) {
    await open(
      page,
      "<main><h1>Welcome to ChatGPT</h1><p>Start a new chat.</p></main>",
      target,
    );
    const obs = await observe(page);
    expect(obs).toEqual({
      detection: "non-conversation",
      messages: [],
      coverage: "incomplete",
      diagnostics: [
        {
          code: "non-conversation",
          message: expectedNoMessagesText,
          severity: "warning",
        },
      ],
    });
    if (!baselineEmpty) baselineEmpty = obs;
    else expect(obs).toEqual(baselineEmpty);
  }

  // 3. Untrusted origins with valid conversation markup are still rejected as unsupported-source
  for (const target of [
    "https://chat.openai.com/c/67f12345-abcd",
    "https://chatgpt.com.example.test/uc/67f12345-abcd",
    "https://example.test/c/67f12345-abcd",
    "http://chatgpt.com/uc/67f12345-abcd",
  ]) {
    await open(page, validConversationHtml, target);
    const obs = await observe(page);
    expect(obs.detection).toBe("unsupported-source");
    expect(obs.messages).toEqual([]);
  }

  // 4. Genuine ambiguous markup and unscoped roles remain rejected with structural diagnostics regardless of pathname
  for (const [markup, expectedCode] of [
    ["<section><p>No main landmark</p></section>", "conversation-boundary"],
    [
      `<main>${turn(1, "u1", "user", "<p>One</p>")}</main><main>${turn(2, "a1", "assistant", "<p>Two</p>")}</main>`,
      "conversation-boundary",
    ],
    [
      '<main><div data-message-author-role="user">Unscoped</div></main>',
      "conversation-turns",
    ],
  ]) {
    await open(page, markup, "https://chatgpt.com/uc/ambiguous-1");
    const obs = await observe(page);
    expect(obs.detection).toBe("ambiguous-markup");
    expect(obs.diagnostics.map(({ code }) => code)).toContain(expectedCode);
  }
});

test("T03 T07: uncertain boundaries, branch, identity and order", async ({
  page,
}) => {
  await open(page, "<main></main>");
  const first = turn(1, "same", "user", "one");
  for (const [markup, code] of [
    ["<section></section>", "conversation-boundary"],
    ["<main></main><main></main>", "conversation-boundary"],
    [
      '<main><div data-message-author-role="user">Unscoped</div></main>',
      "conversation-turns",
    ],
    [
      `<main>${first}${turn(2, "same", "assistant", "two")}</main>`,
      "duplicate-identity",
    ],
    [
      `<main>${first}${turn(1, "other", "assistant", "two")}</main>`,
      "ambiguous-order",
    ],
    [
      `<main>${turn(1, "one", "assistant", '<div data-message-author-role="assistant">two</div>')}</main>`,
      "ambiguous-message",
    ],
  ]) {
    await page.setContent(markup);
    const result = await observe(page);
    expect(result.messages).toEqual([]);
    expect(result.coverage).toBe("incomplete");
    expect(result.diagnostics.map(({ code }) => code)).toEqual([code]);
  }
});

test("T09 T15 T16 T17: missing metadata, unsupported content and streaming", async ({
  page,
}) => {
  const requests = [];
  page.on("request", (request) => requests.push(request.url()));
  await open(
    page,
    `<main><form><button data-testid="stop-button">Stop</button></form>
    ${turn(
      1,
      "",
      "assistant",
      `Accessible <table><tr><td>structured</td></tr></table>
     <script>globalThis.executed = true</script><a href="javascript:globalThis.executed=true">link</a>
     <img src="https://example.test/canary" onerror="globalThis.executed=true"><iframe src="https://example.test/frame"></iframe>`,
    )}</main>`,
  );
  const before = requests.slice();
  const result = await observe(page);
  expect(result.coverage).toBe("incomplete");
  expect(result.title).toBeUndefined();
  expect(result.messages).toHaveLength(1);
  expect(result.messages[0]).not.toHaveProperty("sourceTimestamp");
  expect(result.messages[0]).not.toHaveProperty("sourceId");
  expect(result.diagnostics.map(({ code }) => code)).toEqual([
    "streaming",
    "missing-identity",
    "unsupported-content",
  ]);
  expect(requests).toEqual(before);
  expect(await page.evaluate(() => globalThis.executed)).toBeUndefined();
});

test("T18: bounded rejection without a partial message list", async ({
  page,
}) => {
  await open(page, "<main></main>");
  const first = turn(1, "one", "user", "small");
  for (const input of [
    turn(2, "two", "assistant", "a".repeat(200_001)),
    "<div>".repeat(60) + "deep" + "</div>".repeat(60),
    "<span></span>".repeat(21_000),
    Array.from({ length: 150 }, (_, i) =>
      turn(i + 2, `m${i}`, "assistant", "text"),
    ).join(""),
  ]) {
    await page.setContent(`<main>${first}${input}</main>`);
    const result = await observe(page);
    expect(result.coverage).toBe("incomplete");
    expect(result.messages).toEqual([]);
    expect(result.diagnostics.at(-1).code).toBe("static-limit");
  }
});

test("M2-R01: message-authored time remains exact text", async ({ page }) => {
  await open(
    page,
    `<main>
    ${turn(1, "plain", "user", "<p>Meet at <time>10:30 AM</time>.</p>")}
    ${turn(2, "dated", "assistant", '<p>Café at <time datetime="10:30">10:30 AM</time>.</p>')}
  </main>`,
  );
  const result = await observe(page);
  expect(result.messages).toEqual([
    {
      sourceId: "plain",
      role: "user",
      parts: [{ kind: "text", value: "Meet at 10:30 AM." }],
    },
    {
      sourceId: "dated",
      role: "assistant",
      parts: [{ kind: "text", value: "Cafe\u0301 at 10:30 AM." }],
    },
  ]);
  expect(result.coverage).toBe("unknown");
});

test("M2-R01: only turn metadata supplies source timestamps", async ({
  page,
}) => {
  const date = '<time datetime="2026-12-05T01:02:03.000+05:30">Date</time>';
  await open(
    page,
    `<main>
    ${turn(1, "both", "user", '<time datetime="10:30">10:30 AM</time>', date)}
    ${turn(2, "metadata", "assistant", "Reply", date)}
    ${turn(3, "ambiguous", "user", "Question", date + '<time datetime="2026-12-06">Other date</time>')}
  </main>`,
  );
  const result = await observe(page);
  expect(result.messages).toEqual([
    {
      sourceId: "both",
      role: "user",
      sourceTimestamp: "2026-12-05T01:02:03.000+05:30",
      parts: [{ kind: "text", value: "10:30 AM" }],
    },
    {
      sourceId: "metadata",
      role: "assistant",
      sourceTimestamp: "2026-12-05T01:02:03.000+05:30",
      parts: [{ kind: "text", value: "Reply" }],
    },
    {
      sourceId: "ambiguous",
      role: "user",
      parts: [{ kind: "text", value: "Question" }],
    },
  ]);
  expect(result.coverage).toBe("incomplete");
  expect(result.diagnostics.map(({ code }) => code)).toEqual([
    "ambiguous-timestamp",
  ]);
});

test("M2-R02: DOM order survives sparse turn markers and rejects CSS conflicts", async ({
  page,
}) => {
  const first = turn(20, "first", "user", "Repeat");
  const second = turn(3, "second", "assistant", "Reply");
  const third = turn(90, "third", "user", "Repeat");
  await open(
    page,
    `<main style="display:flex; flex-direction:column">${first}${second}${third}</main>`,
  );
  const ordered = await observe(page);
  expect(ordered.messages).toEqual([
    {
      sourceId: "first",
      role: "user",
      parts: [{ kind: "text", value: "Repeat" }],
    },
    {
      sourceId: "second",
      role: "assistant",
      parts: [{ kind: "text", value: "Reply" }],
    },
    {
      sourceId: "third",
      role: "user",
      parts: [{ kind: "text", value: "Repeat" }],
    },
  ]);
  expect(ordered.coverage).toBe("unknown");
  await page
    .locator("article")
    .first()
    .evaluate((article) => {
      article.style.order = "1";
    });
  expect(
    await page
      .locator("article")
      .first()
      .evaluate((article) => article.offsetTop),
  ).toBeGreaterThan(
    await page
      .locator("article")
      .nth(1)
      .evaluate((article) => article.offsetTop),
  );
  const conflict = await observe(page);
  expect(conflict.coverage).toBe("incomplete");
  expect(conflict.messages).toEqual([]);
  expect(conflict.diagnostics.map(({ code }) => code)).toEqual([
    "ambiguous-order",
  ]);
});

test("M2-R03: widget controls produce diagnostics without interaction", async ({
  page,
}) => {
  const requests = [];
  page.on("request", (request) => requests.push(request.url()));
  await open(
    page,
    `<main>${turn(
      1,
      "widget",
      "assistant",
      `
    <p>Copy and Thinking</p><p>Projection: 42</p>
    <button data-testid="copy-turn-action-button">Copy action</button>
    <button data-testid="good-response-turn-action-button">Feedback action</button>
    <form action="/unexpected"><button>Open projection</button><input value="42"></form>
    <button>Unidentified control</button>
    <div role="toolbar"><button>Widget action</button></div>
    <div data-testid="thought-summary">Excluded reasoning</div>
    <div hidden><button>Inactive action</button></div>`,
    )}</main>`,
  );
  const before = requests.slice();
  await page.evaluate(() => {
    window.controlEvents = 0;
    window.mutationCount = 0;
    document.addEventListener("click", () => window.controlEvents++);
    document.addEventListener("submit", () => window.controlEvents++);
    window.extractionMutations = new MutationObserver(
      (records) => (window.mutationCount += records.length),
    );
    window.extractionMutations.observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
  });
  const result = await observe(page);
  expect(result.messages).toEqual([
    {
      sourceId: "widget",
      role: "assistant",
      parts: [
        { kind: "text", value: "Copy and Thinking" },
        { kind: "text", value: "Projection: 42" },
      ],
    },
  ]);
  expect(
    await page.evaluate(() => ({
      events: window.controlEvents,
      mutations:
        window.mutationCount + window.extractionMutations.takeRecords().length,
    })),
  ).toEqual({ events: 0, mutations: 0 });
  expect(requests).toEqual(before);
  expect(result.coverage).toBe("incomplete");
  expect(result.diagnostics.map(({ code }) => code)).toEqual([
    "unsupported-content",
  ]);
});
