import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { createDocumentReader } from "../../src/document";
import { serializeDocumentToMarkdown } from "../../src/exporters/markdown";
import { reconstructDocumentToPrintHtml } from "../../src/exporters/pdf";

test.use({ launchOptions: { chromiumSandbox: true } });

const pngBytes = readFileSync(
  new URL("../../experiments/poc-05/synthetic-chart.png", import.meta.url),
);

let dynamicBundle;

test.beforeAll(async () => {
  const resolve = createRequire(import.meta.resolve("wxt"));
  const { build } = await import(pathToFileURL(resolve.resolve("vite")).href);
  const built = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      lib: {
        entry: path.resolve("src/adapters/chatgpt/dynamic.ts"),
        formats: ["es"],
        fileName: () => "dynamic.js",
      },
      rollupOptions: {
        output: { inlineDynamicImports: true },
      },
    },
  });
  dynamicBundle = built[0].output[0].code;
});

function sha256(str) {
  return createHash("sha256").update(str, "utf8").digest("hex");
}

function build78LinePythonFixture() {
  return [
    "import os",
    "def verify():",
    "    try:",
    ...Array.from({ length: 36 }, (_, i) => `        # setup line ${i + 1}`),
    "        if model_id not in available:",
    '            print("FAIL: Model is not in the discovered list.")',
    "            return",
    ...Array.from(
      { length: 30 },
      (_, i) => `        # generation line ${i + 1}`,
    ),
    "    except Exception as exc:",
    '        print(f"ERROR: {exc}")',
    "    finally:",
    "        client.close()",
    'if __name__ == "__main__":',
    "    verify()  # FINAL_MARKER_OK",
  ];
}

async function mountShell(page, title = "M4-01N CodeMirror Recovery") {
  await page.route("https://chatgpt.com/**", (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/c/m4-01n-code") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html>
        <html lang="en">
          <head><meta charset="utf-8"><title>${title}</title>
          <style>
            .cm-scroller { height: 220px; overflow-y: auto; font-family: monospace; line-height: 20px; }
            .cm-line { min-height: 20px; white-space: pre-wrap; }
          </style></head>
          <body style="margin:0">
            <main>
              <div id="scroller" style="height:520px;overflow-y:auto">
                <div id="win"></div>
              </div>
            </main>
          </body>
        </html>`,
      });
    }
    if (u.pathname === "/bundle/dynamic.js") {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: dynamicBundle,
      });
    }
    if (u.pathname === "/media/chart.png") {
      return route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBytes,
      });
    }
    return route.abort();
  });
  await page.goto("https://chatgpt.com/c/m4-01n-code");
}

test("M4-01N (N01–N10, N15–N17, N20 / CODE-REG-02–07): recovers 78-line dynamically virtualized CodeMirror 6 with exact SHA-256, duplicate lines, whitespace, Unicode, pre-wrapped editor, overflowing non-virtualized editor, scroll restoration, and MD+PDF export", async ({
  page,
  context,
}, info) => {
  await mountShell(page, "M4-01N Full Recovery");

  const expected78Lines = build78LinePythonFixture();
  const expected78Code = expected78Lines.join("\n");

  const richLines = [
    "# Duplicate & whitespace & Unicode test",
    "def helper():",
    "    return True",
    "",
    "\t# Telugu: తెలుగు | Arabic: مرحبا | Emoji: 🚀",
    "    trailing_spaces = 'keep'   ",
    "    return True",
    "    wrapped_line = '" + "x".repeat(160) + "'",
    "    return True",
    "    # RICH_FINAL_OK",
  ];
  const expectedRichCode = richLines.join("\n");

  const out = await page.evaluate(
    async ({ pyLines, richLinesInput }) => {
      const { captureDynamicChatGPT } =
        await import("https://chatgpt.com/bundle/dynamic.js");
      const scroller = document.getElementById("scroller");
      const win = document.getElementById("win");

      function esc(s) {
        return s
          .replaceAll("&", "&amp;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;");
      }

      function renderCmLines(lines, startIdx = 0, withLineNums = false) {
        return lines
          .map((line, i) => {
            const numAttr = withLineNums
              ? ` data-line-number="${startIdx + i + 1}"`
              : "";
            return `<div class="cm-line"${numAttr}>${line === "" ? "<br>" : esc(line)}</div>`;
          })
          .join("");
      }

      // Mount a mixed-content conversation:
      // Turn 1: Standard <pre><code> (N01) + Full non-virtualized overflowing CodeMirror 6 (N02, N09)
      // Turn 2: Dynamically virtualized 78-line CodeMirror 6 (N03, N04) + pre-wrapped virtualized rich CodeMirror 6 (N05-N08, N10, N20)
      // Turn 3: Mixed raster image + SVG + table + math (N16)
      win.innerHTML = `
        <article data-testid="conversation-turn-1" style="min-height:280px">
          <div data-message-author-role="user" data-message-id="n-u1">
            <pre><code class="language-python">print("std_pre_ok")\n    indented = 1</code></pre>
            <div class="cm-editor" data-language="python" id="cm-full-overflow">
              <div class="cm-scroller" style="height:120px;overflow-y:auto">
                <div class="cm-content">${renderCmLines(richLinesInput)}</div>
              </div>
            </div>
          </div>
        </article>
        <article data-testid="conversation-turn-2" style="min-height:420px">
          <div data-message-author-role="assistant" data-message-id="n-a1">
            <p>Step 6 — verify_gemini.py</p>
            <div class="cm-editor" data-language="python" id="cm-virt-78">
              <div class="cm-scroller" id="cm-scroller-78">
                <div class="cm-content" id="cm-content-78"></div>
              </div>
            </div>
            <p>Rich pre-wrapped virtualized editor:</p>
            <pre><div class="cm-editor" data-language="python" id="cm-virt-rich">
              <div class="cm-scroller" id="cm-scroller-rich" style="height:80px;overflow-y:auto">
                <div class="cm-content" id="cm-content-rich"></div>
              </div>
            </div></pre>
          </div>
        </article>
        <article data-testid="conversation-turn-3" style="min-height:280px">
          <div data-message-author-role="assistant" data-message-id="n-a2">
            <p>Mixed content check</p>
            <img src="/media/chart.png" alt="Baseline raster" width="320" height="180" />
            <svg viewBox="0 0 360 100" width="360" height="100" xmlns="http://www.w3.org/2000/svg">
              <rect x="0" y="0" width="360" height="100" fill="rgb(24, 35, 51)" />
              <text x="180" y="55" fill="#EDEDED" text-anchor="middle">Diagram</text>
            </svg>
            <table><thead><tr><th>Key</th><th>Val</th></tr></thead><tbody><tr><td>Code</td><td>78 lines</td></tr></tbody></table>
          </div>
        </article>
      `;

      // Real dynamic CodeMirror 6 virtualizer helper: mounts only visible window + leading/trailing .cm-gap
      function attachVirtualizer(
        scrollerEl,
        contentEl,
        allLines,
        windowCount,
        lineH = 20,
      ) {
        const render = () => {
          const firstIdx = Math.max(
            0,
            Math.min(
              allLines.length - windowCount,
              Math.floor(scrollerEl.scrollTop / lineH),
            ),
          );
          const endIdx = Math.min(allLines.length, firstIdx + windowCount);
          const topGapH = firstIdx * lineH;
          const botGapH = (allLines.length - endIdx) * lineH;
          contentEl.innerHTML =
            (topGapH > 0
              ? `<div class="cm-gap" style="height:${topGapH}px"></div>`
              : "") +
            renderCmLines(allLines.slice(firstIdx, endIdx), firstIdx, false) +
            (botGapH > 0
              ? `<div class="cm-gap" style="height:${botGapH}px"></div>`
              : "");
        };
        scrollerEl.addEventListener("scroll", render);
        render();
        return render;
      }

      const scroller78 = document.getElementById("cm-scroller-78");
      const content78 = document.getElementById("cm-content-78");
      attachVirtualizer(scroller78, content78, pyLines, 22, 20);
      // Start mid-scroll to exercise leading + trailing gaps AND verify nested scroll restoration (N03, N15)
      scroller78.scrollTop = 240;
      scroller78.dispatchEvent(new Event("scroll"));

      const scrollerRich = document.getElementById("cm-scroller-rich");
      const contentRich = document.getElementById("cm-content-rich");
      attachVirtualizer(scrollerRich, contentRich, richLinesInput, 6, 20);
      scrollerRich.scrollTop = 40;
      scrollerRich.dispatchEvent(new Event("scroll"));

      // Start outer scroller at non-zero offset to verify outer scroll restoration (N15)
      scroller.scrollTop = 120;

      const blocks = [];
      const assets = [];
      const blobs = {};
      const res = await captureDynamicChatGPT(document, {
        collectAssets: true,
        allowDetailsExpansion: false,
        limits: { sampleMs: 40, waitMs: 2_000, timeMs: 15_000, steps: 60 },
        async onPersistBlock(entry) {
          blocks.push(entry.block);
          for (const { ref, blob } of entry.assets) {
            assets.push(ref);
            const buf = new Uint8Array(await blob.arrayBuffer());
            let bin = "";
            for (let i = 0; i < buf.length; i++)
              bin += String.fromCharCode(buf[i]);
            blobs[ref.id] = { mime: blob.type, b64: btoa(bin) };
          }
        },
      });

      return {
        header: res.header,
        reason: res.reason,
        coverage: res.coverage,
        diagnostics: res.diagnostics,
        restoration: res.restoration,
        outerScrollAfter: Math.round(scroller.scrollTop),
        nested78ScrollAfter: Math.round(scroller78.scrollTop),
        nestedRichScrollAfter: Math.round(scrollerRich.scrollTop),
        blocks,
        assets,
        blobs,
      };
    },
    { pyLines: expected78Lines, richLinesInput: richLines },
  );

  expect(out.reason).toBe("unproven-edge");
  expect(out.coverage).toBe("unknown");
  expect(out.diagnostics).toEqual([]);
  expect(out.restoration.status).toBe("restored");
  expect(out.outerScrollAfter).toBe(120);
  expect(out.nested78ScrollAfter).toBe(240);
  expect(out.nestedRichScrollAfter).toBe(40);

  // Extract all code blocks across the 3 messages
  const codeBlocks = [];
  for (const msg of out.blocks) {
    for (const child of msg.children ?? []) {
      if (child.type === "code") codeBlocks.push(child);
    }
  }
  expect(codeBlocks).toHaveLength(4);
  // N01: Standard pre/code
  expect(codeBlocks[0].value).toBe('print("std_pre_ok")\n    indented = 1');
  // N02 & N09: Fully materialized overflowing CodeMirror 6 (no false omission)
  expect(codeBlocks[1].value).toBe(expectedRichCode);
  // N03 & N04: 78-line dynamically virtualized CodeMirror 6 -> EXACT SHA-256 & byte match!
  expect(codeBlocks[2].value).toBe(expected78Code);
  expect(sha256(codeBlocks[2].value)).toBe(sha256(expected78Code));
  expect(Buffer.byteLength(codeBlocks[2].value, "utf8")).toBe(2024);
  // N05–N08 & N10: Pre-wrapped virtualized rich CodeMirror 6 (duplicates, tabs, trailing spaces, Unicode, wrapped line)
  expect(codeBlocks[3].value).toBe(expectedRichCode);
  expect(sha256(codeBlocks[3].value)).toBe(sha256(expectedRichCode));

  // N16: Raster image & SVG preserved alongside recovered code
  expect(out.assets.some((a) => a.kind === "raster")).toBe(true);
  expect(out.assets.some((a) => a.kind === "svg")).toBe(true);

  // N17 & CODE-REG-03–05: Same immutable UDM exported to Markdown and actual Chromium A4 PDF
  const blobMap = new Map(
    Object.entries(out.blobs).map(([id, info]) => [
      id,
      new Blob([Buffer.from(info.b64, "base64")], { type: info.mime }),
    ]),
  );
  const reader = createDocumentReader(
    {
      header: { ...out.header, coverage: out.coverage, stopReason: out.reason },
      blocks: out.blocks,
      assets: out.assets,
      diagnostics: out.diagnostics,
    },
    blobMap,
  );
  const md = await serializeDocumentToMarkdown(reader, {
    assetMode: "local-files",
  });
  expect(md.markdown).toContain(expected78Code);
  expect(md.markdown).toContain(expectedRichCode);

  const pdfOut = await reconstructDocumentToPrintHtml(reader, {
    paperSize: "A4",
    orientation: "portrait",
    marginMm: 15,
    theme: "light",
    resolveAssetSrc: (id) => `assets/${id}`,
  });
  expect(pdfOut.html).toContain("FINAL_MARKER_OK");
  expect(pdfOut.html).toContain("RICH_FINAL_OK");

  let renderedHtml = pdfOut.html;
  for (const ref of out.assets) {
    const themedSvg = pdfOut.adaptedSvgs[ref.id];
    const dataUrl = themedSvg
      ? `data:image/svg+xml;base64,${Buffer.from(themedSvg).toString("base64")}`
      : `data:${ref.mime};base64,${out.blobs[ref.id].b64}`;
    renderedHtml = renderedHtml.replaceAll(`assets/${ref.id}`, dataUrl);
  }
  const printPage = await context.newPage();
  await printPage.setViewportSize({ width: 794, height: 1123 });
  await printPage.setContent(renderedHtml, { waitUntil: "load" });
  await printPage.emulateMedia({ media: "print" });
  const overflowPx = await printPage.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflowPx).toBeLessThanOrEqual(1);
  const pdfBuf = await printPage.pdf({ format: "A4", printBackground: true });
  const latin1 = pdfBuf.toString("latin1");
  expect(latin1.startsWith("%PDF-")).toBe(true);
  expect(latin1.includes("%%EOF")).toBe(true);
  expect(
    (latin1.match(/\/Subtype\s*\/Image\b/gu) ?? []).length,
  ).toBeGreaterThanOrEqual(1);
  await printPage.screenshot({
    path: info.outputPath("m4-01n-recovered-code-print.png"),
    fullPage: true,
  });
  await printPage.close();
});

test("M4-01N (N11–N14, N18 / CODE-REG-08–10): explicitly diagnoses unrecoverable gaps, intermediate holes, editor detachment, conflicting lines, cancellation, and character limits without silent truncation", async ({
  page,
}) => {
  await mountShell(page, "M4-01N Failure & Bound Paths");

  const out = await page.evaluate(async () => {
    const { captureDynamicChatGPT } =
      await import("https://chatgpt.com/bundle/dynamic.js");
    const scroller = document.getElementById("scroller");
    const win = document.getElementById("win");

    const runCase = async (html, setupFn, opts = {}) => {
      win.innerHTML = `<article data-testid="conversation-turn-1"><div data-message-author-role="assistant" data-message-id="fail-a1">${html}</div></article>`;
      scroller.scrollTop = 0;
      setupFn?.();
      const blocks = [];
      const res = await captureDynamicChatGPT(document, {
        allowDetailsExpansion: false,
        limits: {
          sampleMs: 30,
          waitMs: 1_500,
          timeMs: 6_000,
          steps: 30,
          ...opts.limits,
        },
        signal: opts.signal,
        onPersistBlock: async ({ block }) => blocks.push(block),
      });
      return {
        reason: res.reason,
        coverage: res.coverage,
        diagCodes: res.diagnostics.map((d) => d.code),
        codeValue:
          blocks[0]?.children?.find((b) => b.type === "code")?.value ?? "",
      };
    };

    // 1. N11: Permanent unrecoverable .cm-gap (non-scrollable container)
    const unrecoverableStatic = await runCase(
      `<div class="cm-editor" data-language="python"><div class="cm-scroller" style="height:auto;overflow:visible"><div class="cm-content"><div class="cm-line">line 1</div><div class="cm-gap" style="height:800px"></div></div></div></div>`,
    );

    // 2. N11: Intermediate hole inside mounted window (never silently concatenate!)
    const intermediateHole = await runCase(
      `<div class="cm-editor" data-language="python"><div class="cm-scroller" style="height:100px;overflow-y:auto"><div class="cm-content"><div class="cm-line">line 1</div><div class="cm-gap" style="height:400px"></div><div class="cm-line">line 99</div></div></div></div>`,
    );

    // 3. N12: Conflicting line mutation during numbered nested scroll
    const conflict = await runCase(
      `<div class="cm-editor" data-language="python"><div class="cm-scroller" id="conf-sc" style="height:80px;overflow-y:auto"><div class="cm-content" id="conf-c"><div class="cm-line" data-line-number="1">orig_1</div><div class="cm-line" data-line-number="2">orig_2</div><div class="cm-gap" style="height:400px"></div></div></div></div>`,
      () => {
        const sc = document.getElementById("conf-sc");
        const c = document.getElementById("conf-c");
        sc.addEventListener("scroll", () => {
          if (sc.scrollTop > 0) {
            c.innerHTML =
              '<div class="cm-line" data-line-number="2">MUTATED_2</div><div class="cm-line" data-line-number="3">line_3</div>';
          }
        });
      },
    );

    // 4. N13: Cancellation during nested scroll recovery
    const cancelCtrl = new AbortController();
    let nestedScrollAfterCancel = -1;
    const cancelled = await runCase(
      `<div class="cm-editor" data-language="python"><div class="cm-scroller" id="can-sc" style="height:80px;overflow-y:auto"><div class="cm-content" id="can-c"><div class="cm-line">line 1</div><div class="cm-gap" style="height:800px"></div></div></div></div>`,
      () => {
        const sc = document.getElementById("can-sc");
        sc.scrollTop = 20;
        sc.addEventListener("scroll", () => {
          if (!cancelCtrl.signal.aborted) cancelCtrl.abort();
        });
      },
      { signal: cancelCtrl.signal },
    );
    nestedScrollAfterCancel = Math.round(
      document.getElementById("can-sc")?.scrollTop ?? -1,
    );

    return {
      unrecoverableStatic,
      intermediateHole,
      conflict,
      cancelled,
      nestedScrollAfterCancel,
    };
  });

  // N11 & N18: Unrecoverable gaps MUST produce explicit omission & incomplete coverage (never silent success!)
  expect(out.unrecoverableStatic.coverage).toBe("incomplete");
  expect(out.unrecoverableStatic.diagCodes).toContain(
    "code-virtualized-incomplete",
  );
  expect(out.intermediateHole.coverage).toBe("incomplete");
  expect(out.intermediateHole.diagCodes).toContain(
    "code-virtualized-incomplete",
  );

  // N12: Conflicting line mutation rejected explicitly
  expect(out.conflict.coverage).toBe("incomplete");
  expect(out.conflict.diagCodes).toContain("code-virtualized-incomplete");

  // N13: Cancellation honored cleanly & nested scroll restored
  expect(out.cancelled.reason).toBe("cancelled");
  expect(out.cancelled.coverage).toBe("incomplete");
  expect(out.nestedScrollAfterCancel).toBe(20);
});

async function captureBudgetFixture(page, { layout, lines, scenario }) {
  await mountShell(page);
  return page.evaluate(
    async ({ layout, lines, scenario }) => {
      const { captureDynamicChatGPT } =
        await import("https://chatgpt.com/bundle/dynamic.js");
      const ordinary = "\tordinary  \n\n  code\t";
      const editor = `<div class="cm-editor">
        <div class="cm-scroller" style="overflow-anchor:none">
          <div class="cm-content"></div>
        </div>
      </div>`;
      const filler =
        scenario === "isolation" ? "x".repeat(185_000) : "Plain prose.";
      const prose = `<p style="height:20px;overflow:hidden;white-space:nowrap">${filler}</p>`;
      const code = `<pre><code>${ordinary}</code></pre>${editor}`;
      const wrappers = {
        article: `<article data-testid="conversation-turn-1">
          <div data-message-author-role="user" data-message-id="prose">${prose}</div>
        </article><article data-testid="conversation-turn-2">
          <div data-message-author-role="assistant" data-message-id="code">${code}</div>
        </article>`,
        virtualized: `<div data-virtualized-turn="" data-turn-key="v1">
          <div data-accepted-prompt-id="prose">
            <div data-user-message-bubble="">${prose}</div>
          </div>
          <div data-final-response="">
            <div data-dil-response="" data-dil-message-id="code">${code}</div>
          </div>
        </div>`,
        transcript: `<ol data-conversation-transcript="">
          <li data-message-role="user" id="prose">
            <div data-user-message-bubble=""><div data-user-message-copy="">${prose}</div></div>
          </li>
          <li data-message-role="assistant" id="code">
            <div data-assistant-markdown-root="">${code}</div>
          </li>
        </ol>`,
      };
      const win = document.querySelector("#win");
      win.innerHTML = wrappers[layout];
      const scroller = win.querySelector(".cm-scroller");
      const content = win.querySelector(".cm-content");
      const windowSize = 14;
      let scrollReads = 0;
      function render() {
        const top = scroller.scrollTop;
        const first =
          scenario === "isolation"
            ? Math.min(lines.length - windowSize, Math.floor(top / 20))
            : 0;
        const mounted = lines.slice(first, first + windowSize);
        if (top > 0 && scenario === "snapshot-limit") {
          mounted[0] = "x".repeat(200_001);
        }
        const fragment = document.createDocumentFragment();
        function gap(height) {
          const spacer = document.createElement("div");
          spacer.className = "cm-gap";
          spacer.style.height = `${height}px`;
          fragment.append(spacer);
        }
        if (first > 0) gap(first * 20);
        for (const [index, text] of mounted.entries()) {
          const line = document.createElement("div");
          line.className = "cm-line";
          line.dataset.lineNumber = String(first + index + 1);
          line.style.cssText = "height:20px;overflow:hidden;white-space:pre";
          line.append(text || document.createElement("br"));
          fragment.append(line);
        }
        const trailing =
          scenario === "isolation"
            ? lines.length - first - mounted.length
            : 500;
        if (trailing > 0) gap(trailing * 20);
        content.replaceChildren(fragment);
      }
      const scrollTo = scroller.scrollTo.bind(scroller);
      scroller.scrollTo = (options) => {
        scrollTo(options);
        if (scroller.scrollTop > 0) scrollReads++;
        render();
      };
      render();

      const persisted = [];
      const res = await captureDynamicChatGPT(document, {
        collectAssets: true,
        trace: true,
        allowDetailsExpansion: false,
        limits: { sampleMs: 40, timeMs: 15_000 },
        async onPersistBlock({ block }) {
          persisted.push(block);
        },
      });
      return {
        reason: res.reason,
        coverage: res.coverage,
        diagnostics: res.diagnostics,
        traceFailure: res.trace.summary.failure,
        observedBatchSizes: res.trace.events
          .filter(
            (event) => event.kind === "observation" && event.extractedTurns,
          )
          .map((event) => event.batchSize),
        recoveredCode: persisted.flatMap(({ children }) =>
          children
            .filter(({ type }) => type === "code")
            .map(({ value }) => value),
        ),
        prosePreserved:
          persisted[0]?.children[0]?.children[0]?.value === filler,
        scrollReads,
        restoredTop: scroller.scrollTop,
      };
    },
    { layout, lines, scenario },
  );
}

for (const layout of ["article", "virtualized", "transcript"]) {
  test(`isolates overlapping CodeMirror reads from the static batch in the ${layout} layout`, async ({
    page,
  }) => {
    // Fourteen mounted lines leave less than one additional window in the
    // static budget. Recovery must read that window twice, then stitch overlaps.
    const lines = Array.from({ length: 36 }, (_, index) =>
      index === 5 || index === 22 ? "" : `\t${index} ${"a".repeat(800)}  `,
    );
    const result = await captureBudgetFixture(page, {
      layout,
      lines,
      scenario: "isolation",
    });

    expect(result.reason).toBe("unproven-edge");
    expect(result.diagnostics).toEqual([]);
    expect(result.observedBatchSizes).toContain(8);
    expect(result.observedBatchSizes).not.toContain(1);
    expect(result.scrollReads).toBeGreaterThan(1);
    expect(result.recoveredCode).toEqual([
      "\tordinary  \n\n  code\t",
      lines.join("\n"),
    ]);
    expect(result.prosePreserved).toBe(true);
    expect(result.restoredTop).toBe(0);
  });
}

for (const [scenario, limit] of [
  ["snapshot-limit", "snapshot characters"],
  ["cumulative-limit", "cumulative characters"],
]) {
  test(`reports an incomplete code block on exhaustion of the ${limit} budget`, async ({
    page,
  }) => {
    // The cumulative case rereads the same numbered window under an advancing
    // scroller, keeping the stitched output below its own independent limit.
    const lines = Array.from({ length: 14 }, (_, index) =>
      scenario === "cumulative-limit"
        ? `${index} ${"x".repeat(7_000)}`
        : `line ${index}`,
    );
    const result = await captureBudgetFixture(page, {
      layout: "article",
      lines,
      scenario,
    });

    expect(result.traceFailure).toBeUndefined();
    expect(result.coverage).toBe("incomplete");
    expect(result.diagnostics).toContainEqual({
      code: "code-virtualized-incomplete",
      message: `Virtualized code recovery exceeded its ${limit} read limit.`,
      severity: "warning",
    });
    expect(result.scrollReads).toBeGreaterThan(0);
    expect(result.restoredTop).toBe(0);
  });
}
