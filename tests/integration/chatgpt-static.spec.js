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
      <button>feedback</button><div data-testid="thought-summary">reasoning</div>`,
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
