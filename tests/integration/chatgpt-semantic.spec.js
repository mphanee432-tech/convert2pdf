import { readFileSync } from "node:fs";
import katex from "katex";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { createDocumentReader } from "../../src/document";
import { reconstructDocumentToPrintHtml } from "../../src/exporters/pdf";
import { serializeDocumentToMarkdown } from "../../src/exporters/markdown";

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

const mathOracle = JSON.parse(
  readFileSync(
    new URL("../../experiments/poc-04-07/oracle.json", import.meta.url),
    "utf8",
  ),
);
const nativeMath = mathOracle.math.find(({ id }) => id === "native").source;
const escape = (value) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

function renderTex(tex, displayMode = false) {
  return katex.renderToString(tex, {
    output: "htmlAndMathml",
    displayMode,
    trust: false,
    maxExpand: 1000,
    maxSize: 10,
    throwOnError: false,
  });
}

test("recovers exact KaTeX corpus source and keeps equation placement and repeated roots", async ({
  page,
}) => {
  const cases = mathOracle.math.filter(
    ({ representation }) => representation === "literal-tex",
  );
  const display = new Set([
    "display",
    "matrix",
    "aligned",
    "cases",
    "calculus",
  ]);
  const formulas = cases.map(({ id, source }) => ({
    id,
    tex: id === "display" ? source.slice(2, -2) : source,
    displayMode: display.has(id),
  }));
  const markup = formulas
    .map(
      ({ tex, displayMode }) =>
        `<p>Before ${displayMode ? renderTex(tex, true) : `<strong>${renderTex(tex)}</strong>`} after.</p>`,
    )
    .join("");
  const repeated = renderTex("x^2");
  const exact = "  \\text{Cafe\u0301 తెలుగు} \\alpha\n";
  await open(
    page,
    turn(
      1,
      "assistant",
      "math",
      markup +
        `<p>${repeated} then ${repeated}</p><p><span data-math data-latex="${escape(exact)}"></span>${renderTex(exact)}</p>`,
    ),
  );
  const { snapshot, diagnostics } = await extract(page);
  const [message] = snapshot.blocks;
  const expected = [];
  for (const { tex, id, displayMode } of formulas) {
    if (displayMode) {
      expected.push(
        ["paragraph", ["Before "]],
        ["equation", tex, true, "latex"],
        ["paragraph", [" after."]],
      );
    } else {
      expected.push([
        "paragraph",
        ["Before ", [tex, false, ["bold"], "latex"], " after."],
      ]);
    }
    // The existing renderer is the only syntax check, in the fixture.
    if (id === "broken-tex")
      expect(diagnostics.some(({ code }) => code === "math-malformed")).toBe(
        true,
      );
  }
  expected.push(
    [
      "paragraph",
      [["x^2", false, [], "latex"], " then ", ["x^2", false, [], "latex"]],
    ],
    [
      "paragraph",
      [
        [exact, false, [], "latex"],
        [exact, false, [], "latex"],
      ],
    ],
  );
  expect(
    message.children.map((block) =>
      block.type === "equation"
        ? [
            "equation",
            block.math.originalLatex,
            block.math.displayMode,
            block.math.sourceKind,
          ]
        : [
            block.type,
            block.children.map((item) =>
              item.type === "text"
                ? item.value
                : [
                    item.math.originalLatex,
                    item.math.displayMode,
                    item.marks ?? [],
                    item.math.sourceKind,
                  ],
            ),
          ],
    ),
  ).toEqual(expected);
  expect(message.children[0].children[1].math.derivedMathml).toContain(
    "<msup>",
  );
  expect(diagnostics.map(({ code }) => code)).toEqual(["math-malformed"]);
  expect(
    message.children.map(({ provenance }) => provenance.sourceOrder),
  ).toEqual(message.children.map((_, i) => i + 1));
  createDocumentReader(snapshot);
});

test("serializes native MathML and distinguishes MathJax assistive MathML from original source", async ({
  page,
}) => {
  const ns = 'xmlns="http://www.w3.org/1998/Math/MathML"';
  const assistive = `<math ${ns}><msqrt><mi>α</mi></msqrt></math>`;
  const annotated = `<math ${ns}><semantics><mi>x</mi><annotation encoding="application/x-tex"> x </annotation></semantics></math>`;
  await open(
    page,
    turn(
      1,
      "assistant",
      "markup",
      `<p>A${nativeMath}B</p>
     <mjx-container jax="CHTML" display="true"><mjx-math>visual copy</mjx-math><mjx-assistive-mml aria-hidden="true">${assistive}</mjx-assistive-mml></mjx-container>
     <p><mjx-container jax="CHTML"><mjx-math>visual copy</mjx-math><mjx-assistive-mml>${annotated}</mjx-assistive-mml></mjx-container></p>`,
    ),
  );
  const { snapshot, diagnostics } = await extract(page);
  const [native, display, inline] = snapshot.blocks[0].children;
  expect(native.children).toEqual([
    { type: "text", value: "A", lang: "en", dir: "ltr" },
    {
      type: "inline-math",
      math: {
        sourceKind: "mathml",
        displayMode: false,
        originalMathml: nativeMath,
        diagnostic: "dom-serialized-mathml",
      },
    },
    { type: "text", value: "B", lang: "en", dir: "ltr" },
  ]);
  expect(display).toMatchObject({
    type: "equation",
    math: {
      sourceKind: "unavailable",
      displayMode: true,
      derivedMathml: assistive,
      diagnostic: "math-original-unavailable",
    },
  });
  expect(display.math).not.toHaveProperty("originalMathml");
  expect(display.math).not.toHaveProperty("originalLatex");
  expect(inline.children).toEqual([
    {
      type: "inline-math",
      math: {
        sourceKind: "latex",
        displayMode: false,
        originalLatex: " x ",
        derivedMathml: annotated,
      },
    },
  ]);
  expect(diagnostics.map(({ code }) => code)).toEqual([
    "math-original-unavailable",
  ]);
  createDocumentReader(snapshot);
});

test("keeps unavailable equations positioned and diagnoses unsafe, malformed, ambiguous and bounded data", async ({
  page,
}) => {
  const requests = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.route("https://invalid.example/**", (route) => route.abort());
  const malformed = mathOracle.math.find(
    ({ id }) => id === "broken-mathml",
  ).source;
  const unsafe = mathOracle.math.find(({ id }) => id === "unsafe").source;
  const duplicate = mathOracle.math.find(({ id }) => id === "duplicate").source;
  const oversize = Array.from(
    { length: 33 },
    (_, index) => `data-x${index}=""`,
  ).join(" ");
  await open(
    page,
    turn(
      1,
      "assistant",
      "limited",
      `<p>
    <span data-math>visual only</span>
    ${malformed}
    <math href="https://invalid.example/trap" onclick="globalThis.executed=true"><mi>x</mi></math>
    <span class="katex-display">${renderTex(duplicate)}${renderTex(duplicate)}</span>
    <math ${oversize}><mi>x</mi></math>
    <span data-math data-latex="${escape(unsafe)}"></span>
    <mjx-container jax="SVG"><svg></svg></mjx-container>
    <math><semantics><mi>x</mi><annotation encoding="application/x-tex">x</annotation><annotation encoding="application/x-tex">y</annotation></semantics></math>
  </p>`,
    ),
  );

  const before = requests.slice();
  const { snapshot, diagnostics } = await extract(page);
  expect(snapshot.header.coverage).toBe("incomplete");
  const equations = snapshot.blocks[0].children.flatMap((block) =>
    block.type === "equation"
      ? [block.math]
      : block.children
          .filter((item) => item.type === "inline-math")
          .map((item) => item.math),
  );
  expect(
    equations.map(({ sourceKind, diagnostic }) => [sourceKind, diagnostic]),
  ).toEqual([
    ["unavailable", "math-source-unavailable"],
    ["mathml", "math-malformed"],
    ["unavailable", "math-unsafe-mathml"],
    ["unavailable", "math-ambiguous"],
    ["unavailable", "math-limit"],
    ["latex", undefined],
    ["unavailable", "math-source-unavailable"],
    ["mathml", "math-ambiguous"],
  ]);
  expect(equations[2]).not.toHaveProperty("originalMathml");
  expect(equations[5].originalLatex).toBe(unsafe);
  expect(equations[7]).not.toHaveProperty("originalLatex");
  expect(diagnostics.map(({ code }) => code)).toEqual([
    "math-source-unavailable",
    "math-malformed",
    "math-unsafe-mathml",
    "math-ambiguous",
    "math-limit",
    "math-source-unavailable",
    "math-ambiguous",
  ]);
  expect(requests).toEqual([...before, entryUrl]);
  expect(await page.evaluate(() => globalThis.executed)).toBeUndefined();
  const reader = createDocumentReader(snapshot);
  const exported = await serializeDocumentToMarkdown(reader);
  expect(exported.coverage).toBe("incomplete");
  expect(exported.hasWarnings).toBe(true);
  expect(exported.markdown).not.toContain("<script>");
  expect(exported.markdown).toContain("Unavailable");
});

test("M4-01C (C01 & C03): preserves code variants with exact whitespace and accessible widget states while excluding sensitive inputs", async ({
  page,
}) => {
  const expectedPython = [
    "class Agent:",
    "    def __init__(self, name):",
    "        self.name = name  ",
    "",
    "    def execute(self, task):",
    "\tif task:",
    '            return f"తెలుగు: {task} — π"',
    "        return None",
  ].join("\n");

  const pyHighlighted = [
    '<span class="kw">class</span> <span class="cls">Agent</span>:',
    '    <span class="kw">def</span> <span class="fn">__init__</span>(self, name):',
    "        self.name = name  ",
    "",
    '    <span class="kw">def</span> <span class="fn">execute</span>(self, task):',
    '\t<span class="kw">if</span> task:',
    '            <span class="kw">return</span> f"తెలుగు: {task} — π"',
    '        <span class="kw">return</span> None',
  ].join("\n");

  const cmLines = expectedPython
    .split("\n")
    .map((line) => `<div class="cm-line">${escape(line) || "<br>"}</div>`)
    .join("");

  await open(
    page,
    turn(
      1,
      "assistant",
      "c01-c03",
      `
      <pre><code class="language-python">${pyHighlighted}</code></pre>
      <pre><div class="code-card"><div class="code-header"><span>python</span><button type="button" aria-label="Copy code">Copy code</button></div><div class="code-body"><code class="language-python">${pyHighlighted}</code></div></div></pre>
      <div class="cm-editor" data-language="python"><div class="cm-content">${cmLines}</div></div>
      <div class="code-wrap"><code class="language-python">${pyHighlighted}</code></div>
      <p>Inline <code>foo()</code> stays inline.</p>
      <div class="monospace-note" style="font-family: monospace">Ordinary prose line one\nstill prose</div>
      <pre><table><tr><td>unsupported inside pre</td></tr></table></pre>
      <p><label><input type="checkbox" checked /> Enable tools</label> <label><input type="checkbox" /> Dry run</label></p>
      <p><label><input type="radio" name="tier" checked /> Pro</label> <select><option>Alpha</option><option selected>Beta</option></select></p>
      <p><label>Steps: <input type="number" value="42" /></label> <label>Temp: <input type="range" min="0" max="100" value="75" /></label></p>
      <p>Progress: <progress value="70" max="100">70%</progress> Meter: <meter value="3" max="5">3/5</meter> <span role="checkbox" aria-checked="true">ARIA OK</span></p>
      <form action="/trap" onsubmit="window.trapped=true">
        <label>Tokens: <input type="number" value="1000" /></label>
        <output>Cost: $0.05</output>
        <input type="password" value="SECRET_PW_999" />
        <input type="hidden" value="SECRET_HID_999" />
        <input type="text" value="SECRET_TXT_999" />
        <input value="SECRET_BARE_999" />
        <textarea>SECRET_AREA_999</textarea>
        <button type="submit" onclick="window.trapped=true">Submit Trap</button>
      </form>
      <table>
        <thead><tr><th>Check</th><th>Status</th><th>Score</th></tr></thead>
        <tbody><tr><td>Unit</td><td><input type="checkbox" checked aria-label="Passed" /></td><td><input type="number" value="99" /></td></tr></tbody>
      </table>`,
    ),
  );

  const { snapshot, diagnostics } = await extract(page);
  expect(await page.evaluate(() => window.trapped)).toBeUndefined();

  const blocks = snapshot.blocks[0].children;
  const codeBlocks = blocks.filter((b) => b.type === "code");
  expect(codeBlocks).toHaveLength(4);
  for (const cb of codeBlocks) {
    expect(cb.language).toBe("python");
    expect(cb.value).toBe(expectedPython);
  }

  // Ordinary inline code and prose remain paragraphs
  const paragraphs = blocks.filter((b) => b.type === "paragraph");
  expect(
    paragraphs.some((p) =>
      p.children.some((c) => c.type === "inline-code" && c.value === "foo()"),
    ),
  ).toBe(true);
  expect(
    paragraphs.some((p) =>
      p.children.some(
        (c) => c.type === "text" && c.value.includes("Ordinary prose line one"),
      ),
    ),
  ).toBe(true);

  // Unsupported nested table inside <pre> emits unsupported block, never silent empty code
  expect(blocks.some((b) => b.type === "unsupported")).toBe(true);

  // Export to Markdown and verify accessible widget states + zero secret leakage
  const reader = createDocumentReader(snapshot);
  const md = await serializeDocumentToMarkdown(reader);
  expect(md.markdown).toContain(expectedPython);
  expect(md.markdown).toContain("\\[x\\]");
  expect(md.markdown).toContain("\\[ \\]");
  expect(md.markdown).toContain("(x)");
  expect(md.markdown).toContain("Beta");
  expect(md.markdown).toContain("42");
  expect(md.markdown).toContain("75 (0–100)");
  expect(md.markdown).toContain("70/100");
  expect(md.markdown).toContain("3/5");
  expect(md.markdown).toContain("ARIA OK");
  expect(md.markdown).toContain("1000");
  expect(md.markdown).toContain("Cost: \\$0.05");
  expect(md.markdown).toContain("99");

  const serializedAll = JSON.stringify({
    snapshot,
    diagnostics,
    md: md.markdown,
  });
  for (const secret of [
    "SECRET_PW_999",
    "SECRET_HID_999",
    "SECRET_TXT_999",
    "SECRET_BARE_999",
    "SECRET_AREA_999",
  ]) {
    expect(serializedAll).not.toContain(secret);
  }
});

test("M6-04 FX-08 preserves exact Unicode through capture and Light/Dark PDFs", async ({
  page,
  context,
}, info) => {
  const fixture = (name) =>
    readFileSync(
      new URL(`../../experiments/poc-04-07/${name}`, import.meta.url),
      "utf8",
    );
  const oracle = JSON.parse(fixture("oracle.json"));
  const corpus = await page.evaluate(
    (markup) =>
      [
        ...new DOMParser()
          .parseFromString(markup, "text/html")
          .querySelectorAll('p[data-kind="unicode"]'),
      ].map(({ id, outerHTML }) => ({ id, outerHTML })),
    fixture("fixture.html"),
  );
  expect(corpus).toHaveLength(16);
  expect(corpus.map(({ id }) => id)).toEqual(
    oracle.unicode.map(({ id }) => id),
  );
  const supplemental = [
    {
      id: "joiners-whitespace",
      html: '<p lang="hi" dir="ltr">क्‌ष क्‍ष&nbsp; &amp; &lt;  x</p>',
      text: "क्‌ष क्‍ष\u00a0 & <  x",
    },
    {
      id: "punctuation",
      html: '<p lang="ar" dir="rtl">العربية (ABC 123)، نعم.</p>',
      text: "العربية (ABC 123)، نعم.",
    },
  ];
  const languages = {
    english: "en",
    telugu: "te",
    hindi: "hi",
    sanskrit: "sa",
    tamil: "ta",
    arabic: "ar",
    "mixed-bidi": "ar",
    chinese: "zh",
    japanese: "ja",
    korean: "ko",
    "greek-text": "el",
  };
  const checks = [...oracle.unicode, ...supplemental];
  await open(
    page,
    turn(
      1,
      "assistant",
      "unicode",
      [
        ...corpus.map(
          ({ id, outerHTML }) =>
            `<h2>${id}</h2>${outerHTML.replace("<p ", `<p lang="${languages[id] ?? "en"}" `)}`,
        ),
        ...supplemental.map(({ id, html }) => `<h2>${id}</h2>${html}`),
      ].join(""),
    ),
  );
  const { snapshot } = await extract(page);
  expect(snapshot).toBeTruthy();
  const paragraphs = snapshot.blocks
    .flatMap(({ children }) => children ?? [])
    .filter(({ type }) => type === "paragraph");
  expect(paragraphs).toHaveLength(checks.length);
  function exact(actual, expected) {
    expect(Buffer.from(actual, "utf8"), expected.id).toEqual(
      Buffer.from(expected.text, "utf8"),
    );
    expect(
      Array.from(actual, (char) => char.codePointAt(0)),
      expected.id,
    ).toEqual(
      expected.codePoints ??
        Array.from(expected.text, (char) => char.codePointAt(0)),
    );
  }
  for (const [i, block] of paragraphs.entries()) {
    const expected = checks[i];
    expect(block.lang).toBe(
      languages[expected.id] ??
        (i < corpus.length ? "en" : i === corpus.length ? "hi" : "ar"),
    );
    expect(block.dir).toBe(
      i < corpus.length ? "auto" : i === corpus.length ? "ltr" : "rtl",
    );
    exact(block.children.map(({ value }) => value).join(""), expected);
  }

  const print = await context.newPage();
  const requests = [];
  await print.route("**/*", (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  await print.setViewportSize({ width: 794, height: 1123 });
  for (const theme of ["light", "dark"]) {
    const output = await reconstructDocumentToPrintHtml(
      createDocumentReader(snapshot),
      { paperSize: "A4", theme, marginMm: 15 },
    );
    await print.setContent(output.html);
    await print.emulateMedia({ media: "print" });
    await print.evaluate(() => document.fonts.ready.then(() => undefined));
    const values = await print
      .locator("p[data-block-id]")
      .evaluateAll((elements) =>
        elements.map((el) => ({
          value: el.textContent,
          lang: el.lang,
          dir: el.dir,
          direction: getComputedStyle(el).direction,
          overflow: el.scrollWidth - el.clientWidth,
        })),
      );
    expect(values).toHaveLength(checks.length);
    for (const [i, value] of values.entries()) {
      exact(value.value, checks[i]);
      expect(value.lang).toBe(paragraphs[i].lang);
      expect(value.dir).toBe(paragraphs[i].dir);
      const expectedDirection = [
        "arabic",
        "mixed-bidi",
        "punctuation",
      ].includes(checks[i].id)
        ? "rtl"
        : "ltr";
      expect(value.direction, checks[i].id).toBe(expectedDirection);
      expect(value.overflow).toBe(0);
    }
    await print.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
      path: info.outputPath(`fx-08-${theme}.pdf`),
    });
  }
  expect(requests).toEqual([]);
  await print.close();
});

test("M6-05: preserves citations, entity labels, static widget states, table cells, and privacy exclusions through Light/Dark A4 PDFs", async ({
  page,
}, info) => {
  await open(
    page,
    turn(
      1,
      "assistant",
      "m6-05-widgets-citations",
      `
      <p>
        See <a data-testid="webpage-citation-pill" href="https://docs.example.org/overview">Overview [1]</a>,
        <button type="button" data-testid="citation-pill" data-href="https://docs.example.org/spec" onclick="window.trapped=true">[2]</button>,
        <span role="button" data-testid="citation-marker" aria-label="Source: Architecture Guide" data-href="https://docs.example.org/arch"></span>,
        <button type="button" data-testid="footnote-1" data-href="javascript:alert(1)">Note [3]</button>, and
        <span data-citation-id="cit-5"><a href="https://research.example.org/paper">Paper [5]</a></span>.
      </p>
      <p>
        Competitors include
        <button type="button" data-testid="entity-chip" data-entity="company" onclick="window.trapped=true">Acme Robotics</button>,
        <span role="button" data-entity-name="NovaCloud" data-href="https://novacloud.example.com">NovaCloud</span>, and
        <span data-entity-id="ent-3" aria-label="OpenModel Labs"></span>.
        <button type="button" data-testid="copy-turn-action-button">Copy</button>
        <span hidden>Hidden tooltip</span>
        <span aria-hidden="true">Decorative icon</span>
        <button type="button" onclick="window.trapped=true">Share</button>
      </p>
      <form action="/trap" onsubmit="window.trapped=true">
        <label><input type="checkbox" checked onchange="window.trapped=true" /><span>Enable caching</span><span>Reduces latency</span></label>
        <label><input type="checkbox" onchange="window.trapped=true" /><span>Strict mode</span><span>Stops on omissions</span></label>
        <fieldset>
          <legend>Deployment tier</legend>
          <label><input type="radio" name="tier" checked /><span>Standard</span><span>Single region</span></label>
          <label><input type="radio" name="tier" /><span>Enterprise</span><span>Multi-region</span></label>
        </fieldset>
        <div class="calc">
          <label>Monthly budget<input type="range" min="0" max="1000" value="500" aria-valuetext="$500/mo" /></label>
          <input type="range" aria-label="Confidence threshold" min="0" max="100" value="85" />
          <label>Estimated savings</label><output>$180/mo</output>
        </div>
        <input id="secret-pw" type="password" value="SENSITIVE_PW_01" aria-label="Password" />
        <input type="hidden" value="SENSITIVE_HIDDEN_02" />
        <input id="secret-txt" type="text" value="SENSITIVE_TEXT_03" />
        <input type="email" value="secret@private.example" />
        <textarea>SENSITIVE_TEXTAREA_04</textarea>
        <input type="checkbox" aria-labelledby="secret-txt" checked />
        <button type="submit" onclick="window.trapped=true">Submit</button>
      </form>
      <table>
        <thead>
          <tr><th>Metric</th><th>Progress</th><th>Feasibility</th><th>Confidence</th><th>Review</th><th>Approved</th><th>Priority</th><th>Count</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>Launch readiness</td>
            <td><div role="progressbar" aria-valuenow="80" aria-valuemax="100"></div></td>
            <td><div role="meter" aria-valuenow="82" aria-valuemin="0" aria-valuemax="100" aria-valuetext="82% Feasible"></div></td>
            <td><div role="slider" aria-valuenow="4" aria-valuemin="1" aria-valuemax="5" aria-valuetext="4/5 High"></div></td>
            <td><div role="checkbox" aria-checked="mixed">Partial</div></td>
            <td><button type="button" role="switch" aria-checked="true" aria-label="Approved" onclick="window.trapped=true"></button></td>
            <td><select aria-label="Priority"><option label="P0 Critical" selected></option></select></td>
            <td><div role="spinbutton" aria-valuenow="12"></div></td>
          </tr>
        </tbody>
      </table>`,
    ),
  );

  const { snapshot, diagnostics } = await extract(page);
  expect(await page.evaluate(() => window.trapped)).toBeUndefined();

  // Citations and order (AC01, AC02)
  const allInlines = [];
  const collectInlines = (blocks) => {
    for (const b of blocks) {
      if (b.children && Array.isArray(b.children)) {
        if (b.type === "paragraph" || b.type === "heading") {
          allInlines.push(...b.children);
        } else {
          collectInlines(b.children);
        }
      }
      if (b.type === "table") {
        for (const row of b.rows) {
          for (const cell of row) collectInlines(cell.children);
        }
      }
    }
  };
  collectInlines(snapshot.blocks);

  const citations = allInlines.filter((i) => i.type === "citation");
  expect(citations.map((c) => c.label)).toEqual([
    "Overview [1]",
    "[2]",
    "Source: Architecture Guide",
    "Note [3]",
    "Paper [5]",
  ]);
  expect(citations[0].href).toBe("https://docs.example.org/overview");
  expect(citations[1].href).toBe("https://docs.example.org/spec");
  expect(citations[2].href).toBe("https://docs.example.org/arch");
  expect(citations[3].href).toBeUndefined();
  expect(citations[4].href).toBe("https://research.example.org/paper");
  expect(diagnostics.some((d) => d.code === "unsafe-link")).toBe(true);

  const reader = createDocumentReader(snapshot);
  const md = await serializeDocumentToMarkdown(reader);

  // Entity labels retained, UI chrome excluded (AC03)
  expect(md.markdown).toContain("Acme Robotics");
  expect(md.markdown).toContain(
    "[NovaCloud](<https://novacloud.example.com/>)",
  );
  expect(md.markdown).toContain("OpenModel Labs");
  expect(md.markdown).not.toContain("Hidden tooltip");
  expect(md.markdown).not.toContain("Decorative icon");
  expect(md.markdown).not.toContain("Share");

  // Checkbox, radio, slider, output separation without concatenation (AC04, AC05, AC07)
  expect(md.markdown).toContain("\\[x\\] Enable caching Reduces latency");
  expect(md.markdown).toContain("\\[ \\] Strict mode Stops on omissions");
  expect(md.markdown).toContain("Deployment tier");
  expect(md.markdown).toContain("(x) Standard Single region");
  expect(md.markdown).toContain("( ) Enterprise Multi-region");
  expect(md.markdown).toContain("Monthly budget \\$500/mo");
  expect(md.markdown).toContain("Confidence threshold: 85 (0–100)");
  expect(md.markdown).toContain("Estimated savings \\$180/mo");

  // Table cell widget states preserved without empty cells (AC05, AC06)
  const tableBlock = snapshot.blocks[0].children.find(
    (b) => b.type === "table",
  );
  expect(tableBlock).toBeDefined();
  const dataRow = tableBlock.rows[1];
  const cellText = (cell) =>
    cell.children
      .flatMap((b) => (b.children ?? []).map((i) => i.value ?? i.label ?? ""))
      .join(" ")
      .trim();
  expect(cellText(dataRow[0])).toBe("Launch readiness");
  expect(cellText(dataRow[1])).toBe("80/100");
  expect(cellText(dataRow[2])).toContain("82% Feasible");
  expect(cellText(dataRow[3])).toContain("4/5 High");
  expect(cellText(dataRow[4])).toBe("[-] Partial");
  expect(cellText(dataRow[5])).toBe("[x] Approved");
  expect(cellText(dataRow[6])).toContain("P0 Critical");
  expect(cellText(dataRow[7])).toBe("12");

  // Sensitive fields zero leakage (AC08)
  const serialized = JSON.stringify({ snapshot, diagnostics, md: md.markdown });
  for (const secret of [
    "SENSITIVE_PW_01",
    "SENSITIVE_HIDDEN_02",
    "SENSITIVE_TEXT_03",
    "secret@private.example",
    "SENSITIVE_TEXTAREA_04",
  ]) {
    expect(serialized).not.toContain(secret);
  }

  // Light and Dark A4 PDF rendering + clickable safe links (AC02, AC12)
  const print = await page.context().newPage();
  const outbound = [];
  await print.route("**/*", (route) => {
    outbound.push(route.request().url());
    return route.abort();
  });
  for (const theme of ["light", "dark"]) {
    const { html } = await reconstructDocumentToPrintHtml(
      createDocumentReader(snapshot),
      { paperSize: "A4", orientation: "portrait", marginMm: 15, theme },
    );
    await print.setContent(html, { waitUntil: "load" });
    const overflow = await print.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow, theme).toBe(0);
    const pdfBytes = await print.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
      path: info.outputPath(`m6-05-${theme}.pdf`),
    });
    const pdfLatin1 = pdfBytes.toString("latin1");
    expect(pdfLatin1).toContain("https://docs.example.org/overview");
    expect(pdfLatin1).toContain("https://docs.example.org/spec");
    expect(pdfLatin1).toContain("https://docs.example.org/arch");
    expect(pdfLatin1).toContain("https://research.example.org/paper");
    expect(pdfLatin1).toContain("https://novacloud.example.com/");
    expect(pdfLatin1).not.toContain("javascript:alert");
    for (const secret of [
      "SENSITIVE_PW_01",
      "SENSITIVE_HIDDEN_02",
      "SENSITIVE_TEXT_03",
      "secret@private.example",
      "SENSITIVE_TEXTAREA_04",
    ]) {
      expect(pdfLatin1).not.toContain(secret);
    }
  }
  expect(outbound).toEqual([]);
  await print.close();
});
