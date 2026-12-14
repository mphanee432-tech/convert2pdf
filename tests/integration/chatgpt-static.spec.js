import { expect, test } from "@playwright/test";
import { observeChatGPT } from "../../src/adapters/chatgpt/static";

test.use({ launchOptions: { chromiumSandbox: true } });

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
  const result = await page.evaluate(observeChatGPT);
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
  expect(await page.evaluate(observeChatGPT)).toEqual(result);
});

test("T02: unsupported sources, categories and frames", async ({ page }) => {
  for (const target of [
    "https://chatgpt.com.example.test/c/example",
    "https://example.test/chatgpt.com/c/example",
    "http://chatgpt.com/c/example",
    "https://chatgpt.com:8443/c/example",
  ]) {
    await open(page, "<main></main>", target);
    expect((await page.evaluate(observeChatGPT)).detection).toBe(
      "unsupported-source",
    );
  }
  await page.goto("about:blank");
  expect((await page.evaluate(observeChatGPT)).detection).toBe(
    "unsupported-source",
  );
  await open(page, "<main></main>", "https://chatgpt.com/");
  expect((await page.evaluate(observeChatGPT)).detection).toBe(
    "non-conversation",
  );
  await page.setContent('<iframe srcdoc="<main></main>"></iframe>');
  const frame = page.frames()[1];
  expect((await frame.evaluate(observeChatGPT)).detection).toBe(
    "unsupported-source",
  );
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
    const result = await page.evaluate(observeChatGPT);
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
  const result = await page.evaluate(observeChatGPT);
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
    turn(2, "two", "assistant", "a".repeat(120_001)),
    "<div>".repeat(60) + "deep" + "</div>".repeat(60),
    "<span></span>".repeat(21_000),
    Array.from({ length: 150 }, (_, i) =>
      turn(i + 2, `m${i}`, "assistant", "text"),
    ).join(""),
  ]) {
    await page.setContent(`<main>${first}${input}</main>`);
    const result = await page.evaluate(observeChatGPT);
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
  const result = await page.evaluate(observeChatGPT);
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
  const result = await page.evaluate(observeChatGPT);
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
  const ordered = await page.evaluate(observeChatGPT);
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
  const conflict = await page.evaluate(observeChatGPT);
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
  const result = await page.evaluate(observeChatGPT);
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
