import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";

test.use({ launchOptions: { chromiumSandbox: true } });

let staticBundle = "";
let semanticBundle = "";
let dynamicBundle = "";

test.beforeAll(async () => {
  const resolve = createRequire(import.meta.resolve("wxt"));
  const { build } = await import(pathToFileURL(resolve.resolve("vite")).href);
  const bundleEntry = async (relPath) => {
    const output = await build({
      configFile: false,
      logLevel: "silent",
      build: {
        write: false,
        target: "chrome130",
        lib: {
          entry: fileURLToPath(new URL(relPath, import.meta.url)),
          formats: ["es"],
        },
      },
    });
    return output[0].output[0].code;
  };
  staticBundle = await bundleEntry("../../src/adapters/chatgpt/static.ts");
  semanticBundle = await bundleEntry("../../src/adapters/chatgpt/semantic.ts");
  dynamicBundle = await bundleEntry("../../src/adapters/chatgpt/dynamic.ts");
});

function transcriptUser(id, bodyHtml) {
  return `<li id="${id}" data-message-role="user">
    <div data-message-attribution="">You said:</div>
    <div data-user-message-bubble="">
      <div data-user-message-copy="">${bodyHtml}</div>
    </div>
    <div data-message-actions=""><button type="button">Copy</button></div>
  </li>`;
}

function transcriptAssistant(
  id,
  bodyHtml,
  extraAttrs = 'data-message-complete=""',
) {
  return `<li id="${id}" data-message-role="assistant" ${extraAttrs}>
    <div data-message-attribution="">ChatGPT said:</div>
    <div data-assistant-placeholder-slot="">Placeholder</div>
    <div data-assistant-markdown-root="">
      <div data-assistant-markdown="">${bodyHtml}</div>
    </div>
    <div data-message-intervention="">Safety notice banner</div>
    <div data-message-actions=""><button type="button">Copy</button></div>
  </li>`;
}

async function mountPage(page, url, bodyHtml, title = "Transcript Chat") {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.route("**/*", (route) => {
    const reqUrl = route.request().url();
    if (reqUrl === "https://chatgpt.com/bundle/static.js") {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: staticBundle,
      });
    }
    if (reqUrl === "https://chatgpt.com/bundle/semantic.js") {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: semanticBundle,
      });
    }
    if (reqUrl === "https://chatgpt.com/bundle/dynamic.js") {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: dynamicBundle,
      });
    }
    if (reqUrl === url) {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${bodyHtml}</body></html>`,
      });
    }
    return route.abort();
  });
  await page.goto(url);
}

test("ADR 080: supports transcript, article, and virtualized layouts across unfamiliar URLs without duplicate extraction or excluded chrome", async ({
  page,
}) => {
  const transcriptHtml = `<main data-mobile-thread-content="" data-octane-server-owned-transcript="">
    <ol data-conversation-transcript="">
      ${transcriptUser("msg-u1", "<p>Explain <strong>recursion</strong>.</p>")}
      <li data-conversation-ads-supplement="">Sponsored ad card</li>
      <li data-conversation-inline-beacon-slot="">Beacon slot</li>
      ${transcriptAssistant(
        "msg-a1",
        '<h2>Overview</h2><p>Recursion calls itself.</p><pre><code class="language-python">def fact(n):\n    return 1 if n &lt;= 1 else n * fact(n - 1)</code></pre><table><thead><tr><th>n</th><th>n!</th></tr></thead><tbody><tr><td>3</td><td>6</td></tr></tbody></table>',
      )}
      ${transcriptUser("msg-u2", "<p>Explain <strong>recursion</strong>.</p>")}
      ${transcriptAssistant("msg-a2", "<p>Repeated prompts remain distinct.</p>")}
    </ol>
  </main>`;

  for (const url of [
    "https://chatgpt.com/uc/67f12345-abcd-4321-9876-abcdef123456",
    "https://chatgpt.com/c/67f12345-abcd",
    "https://chatgpt.com/g/g-p-123-proj/c/67f12345-abcd",
    "https://chatgpt.com/share/unfamiliar-thread-99",
    "https://chatgpt.com/",
  ]) {
    await mountPage(page, url, transcriptHtml);
    const out = await page.evaluate(async () => {
      const sem = await import("https://chatgpt.com/bundle/semantic.js");
      const res = sem.captureChatGPTDocument(document);
      const blocks = res.snapshot?.blocks ?? [];
      return {
        detection: res.detection,
        count: blocks.length,
        roles: blocks.map((b) => b.role),
        ids: blocks.map((b) => b.provenance?.sourceId),
        json: JSON.stringify(blocks),
      };
    });
    expect(out.detection).toBe("conversation");
    // Exact 4 messages (no duplicate extraction from [data-user-message-bubble] + [data-user-message-copy]; repeated prompt preserved)
    expect(out.count).toBe(4);
    expect(out.roles).toEqual(["user", "assistant", "user", "assistant"]);
    expect(out.ids).toEqual(["msg-u1", "msg-a1", "msg-u2", "msg-a2"]);
    expect(out.json).toContain(
      "def fact(n):\\n    return 1 if n <= 1 else n * fact(n - 1)",
    );
    // Excluded UI markers must never leak into extracted UDM
    for (const forbidden of [
      "You said:",
      "ChatGPT said:",
      "Placeholder",
      "Safety notice banner",
      "Sponsored ad card",
      "Beacon slot",
    ]) {
      expect(out.json).not.toContain(forbidden);
    }
  }
});

test("ADR 080: dynamic scrolling on HTML document scroll host, long transcript, and message selection", async ({
  page,
}) => {
  const items = [];
  for (let i = 1; i <= 12; i++) {
    items.push(
      transcriptUser(
        `long-u-${i}`,
        `<p style="min-height: 220px;">Question ${i}</p>`,
      ),
    );
    items.push(
      transcriptAssistant(
        `long-a-${i}`,
        `<p style="min-height: 220px;">Answer ${i}</p>`,
      ),
    );
  }
  const html = `<main><ol data-conversation-transcript="">${items.join("")}</ol></main>`;
  await mountPage(page, "https://chatgpt.com/uc/long-transcript-24", html);

  const fullResult = await page.evaluate(async () => {
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");
    const res = await dyn.captureDynamicChatGPT(document, {
      allowDetailsExpansion: false,
      limits: { sampleMs: 40, waitMs: 1000, timeMs: 10_000, steps: 42 },
    });
    return {
      reason: res.reason,
      count: res.snapshot?.blocks.length ?? 0,
      firstId: res.snapshot?.blocks[0]?.provenance?.sourceId,
      lastId: res.snapshot?.blocks.at(-1)?.provenance?.sourceId,
    };
  });
  expect(fullResult.count).toBe(24);
  expect(fullResult.firstId).toBe("long-u-1");
  expect(fullResult.lastId).toBe("long-a-12");

  // Selected messages (1-based indices 2 and 5 -> long-a-1 and long-u-3)
  const selectedResult = await page.evaluate(async () => {
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");
    const persisted = [];
    const res = await dyn.captureDynamicChatGPT(document, {
      scope: "messages",
      selectedMessageIndices: new Set([2, 5]),
      allowDetailsExpansion: false,
      limits: { sampleMs: 40, waitMs: 1000, timeMs: 10_000, steps: 42 },
      async onPersistBlock(entry) {
        persisted.push(entry.block.provenance?.sourceId);
      },
    });
    return { reason: res.reason, persisted };
  });
  expect(selectedResult.persisted).toEqual(["long-a-1", "long-u-3"]);
});

test("ADR 080: streaming detection and bounded stream-timeout on transcript layout", async ({
  page,
}) => {
  const streamingHtml = `<main>
    <ol data-conversation-transcript="">
      ${transcriptUser("stream-u1", "<p>Write a poem</p>")}
      ${transcriptAssistant("stream-a1", "<p>Partial output...</p>", 'data-message-complete="false"')}
    </ol>
  </main>`;
  await mountPage(
    page,
    "https://chatgpt.com/uc/streaming-incomplete",
    streamingHtml,
  );

  const res = await page.evaluate(async () => {
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");
    const out = await dyn.captureDynamicChatGPT(document, {
      allowDetailsExpansion: false,
      limits: { sampleMs: 40, waitMs: 200, timeMs: 2000, steps: 10 },
    });
    return { reason: out.reason, snapshot: out.snapshot };
  });
  expect(res.reason).toBe("stream-timeout");
  expect(res.snapshot).toBeNull();
});

test("ADR 080: rejects duplicate IDs, missing IDs, unsupported roles, orphan items, multiple transcripts, and non-conversation pages", async ({
  page,
}) => {
  // 1. Duplicate IDs rejected
  await mountPage(
    page,
    "https://chatgpt.com/uc/dup-ids",
    `<main><ol data-conversation-transcript="">
      ${transcriptUser("dup-1", "<p>First</p>")}
      ${transcriptAssistant("dup-1", "<p>Second</p>")}
    </ol></main>`,
  );
  let obs = await page.evaluate(async () => {
    const stat = await import("https://chatgpt.com/bundle/static.js");
    return stat.observeChatGPT(document);
  });
  expect(obs.messages).toEqual([]);
  expect(obs.diagnostics.map((d) => d.code)).toContain("ambiguous-order");

  // 2. Missing ID rejected
  await mountPage(
    page,
    "https://chatgpt.com/uc/missing-id",
    `<main><ol data-conversation-transcript="">
      <li data-message-role="user"><div data-user-message-bubble=""><div data-user-message-copy=""><p>No ID</p></div></div></li>
    </ol></main>`,
  );
  obs = await page.evaluate(async () => {
    const stat = await import("https://chatgpt.com/bundle/static.js");
    return stat.observeChatGPT(document);
  });
  expect(obs.messages).toEqual([]);
  expect(obs.diagnostics.map((d) => d.code)).toContain("ambiguous-order");

  // 3. Unsupported role rejected with ambiguous-message
  await mountPage(
    page,
    "https://chatgpt.com/uc/bad-role",
    `<main><ol data-conversation-transcript="">
      <li id="sys-1" data-message-role="system"><div data-assistant-markdown-root=""><p>System</p></div></li>
    </ol></main>`,
  );
  obs = await page.evaluate(async () => {
    const stat = await import("https://chatgpt.com/bundle/static.js");
    return stat.observeChatGPT(document);
  });
  expect(obs.messages).toEqual([]);
  expect(obs.diagnostics.map((d) => d.code)).toContain("ambiguous-message");

  // 4. Orphan li[data-message-role] outside ol[data-conversation-transcript] rejected
  await mountPage(
    page,
    "https://chatgpt.com/uc/orphan-li",
    `<main><ul><li id="orph-1" data-message-role="user"><p>Orphan</p></li></ul></main>`,
  );
  obs = await page.evaluate(async () => {
    const stat = await import("https://chatgpt.com/bundle/static.js");
    return stat.observeChatGPT(document);
  });
  expect(obs.detection).toBe("ambiguous-markup");
  expect(obs.diagnostics.map((d) => d.code)).toContain("conversation-turns");

  // 5. Multiple visible ol[data-conversation-transcript] rejected with conversation-boundary
  await mountPage(
    page,
    "https://chatgpt.com/uc/multi-transcript",
    `<main>
      <ol data-conversation-transcript="">${transcriptUser("m1", "<p>One</p>")}</ol>
      <ol data-conversation-transcript="">${transcriptUser("m2", "<p>Two</p>")}</ol>
    </main>`,
  );
  obs = await page.evaluate(async () => {
    const stat = await import("https://chatgpt.com/bundle/static.js");
    return stat.observeChatGPT(document);
  });
  expect(obs.detection).toBe("ambiguous-markup");
  expect(obs.diagnostics.map((d) => d.code)).toContain("conversation-boundary");

  // 6. Non-conversation ChatGPT page rejected cleanly
  await mountPage(
    page,
    "https://chatgpt.com/pricing",
    `<main><h1>Plans</h1><p>Compare options.</p></main>`,
  );
  obs = await page.evaluate(async () => {
    const stat = await import("https://chatgpt.com/bundle/static.js");
    return stat.observeChatGPT(document);
  });
  expect(obs.detection).toBe("non-conversation");
  expect(obs.diagnostics.map((d) => d.code)).toContain("non-conversation");
});

test("ADR 080: waits boundedly when transcript assistant placeholder hydrates, and fails with loading-timeout if stalled", async ({
  page,
}) => {
  // 1. Assistant turn starts with only [data-assistant-placeholder-slot] and hydrates [data-assistant-markdown-root] after 120ms -> succeeds on first attempt.
  await mountPage(
    page,
    "https://chatgpt.com/uc/hydrate-succeeds",
    `<main>
      <ol data-conversation-transcript="">
        ${transcriptUser("hyd-u1", "<p>Hello transcript</p>")}
        <li id="hyd-a1" data-message-role="assistant">
          <div data-message-attribution="">ChatGPT said:</div>
          <div data-assistant-placeholder-slot="">Loading...</div>
        </li>
      </ol>
    </main>`,
  );

  const hydratedResult = await page.evaluate(async () => {
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");
    const timer = setTimeout(() => {
      const li = document.getElementById("hyd-a1");
      if (!li) return;
      const root = document.createElement("div");
      root.setAttribute("data-assistant-markdown-root", "");
      root.innerHTML =
        '<div data-assistant-markdown=""><p>Hydrated answer ready.</p></div>';
      li.appendChild(root);
      li.setAttribute("data-message-complete", "");
    }, 120);
    try {
      const res = await dyn.captureDynamicChatGPT(document, {
        allowDetailsExpansion: false,
        limits: { sampleMs: 40, waitMs: 1500, timeMs: 5000, steps: 20 },
      });
      return {
        reason: res.reason,
        ids: res.snapshot?.blocks.map((b) => b.provenance?.sourceId) ?? [],
        text: JSON.stringify(res.snapshot?.blocks ?? []),
      };
    } finally {
      clearTimeout(timer);
    }
  });
  expect(hydratedResult.ids).toEqual(["hyd-u1", "hyd-a1"]);
  expect(hydratedResult.text).toContain("Hydrated answer ready.");

  // 2. Assistant turn stuck with only [data-assistant-placeholder-slot] fails safely with loading-timeout (no false ambiguous-message or silent empty turn).
  await mountPage(
    page,
    "https://chatgpt.com/uc/hydrate-stalled",
    `<main>
      <ol data-conversation-transcript="">
        ${transcriptUser("stall-u1", "<p>Stalled test</p>")}
        <li id="stall-a1" data-message-role="assistant">
          <div data-assistant-placeholder-slot="">Still loading...</div>
        </li>
      </ol>
    </main>`,
  );

  const stalledResult = await page.evaluate(async () => {
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");
    const res = await dyn.captureDynamicChatGPT(document, {
      allowDetailsExpansion: false,
      limits: { sampleMs: 40, waitMs: 200, timeMs: 2000, steps: 10 },
    });
    return { reason: res.reason, snapshot: res.snapshot };
  });
  expect(stalledResult.reason).toBe("loading-timeout");
  expect(stalledResult.snapshot).toBeNull();
});
