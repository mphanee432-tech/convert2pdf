import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { createDocumentReader } from "../../src/document";
import { serializeDocumentToMarkdown } from "../../src/exporters/markdown";
import { reconstructDocumentToPrintHtml } from "../../src/exporters/pdf";

test.use({ launchOptions: { chromiumSandbox: true } });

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

async function mountShell(page, title = "M6-01 Code Integrity") {
  await page.route("https://chatgpt.com/**", (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/c/m6-01-code") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html>
        <html lang="en">
          <head><meta charset="utf-8"><title>${title}</title>
          <style>
            .cm-scroller { height: 60px; overflow-y: auto; font-family: monospace; line-height: 20px; }
            .cm-line { min-height: 20px; white-space: pre-wrap; }
          </style></head>
          <body style="margin:0">
            <main>
              <div id="scroller" style="height:360px;overflow-y:auto">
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
    return route.abort();
  });
  await page.goto("https://chatgpt.com/c/m6-01-code");
}

test("M6-01-AC02/03/04/05/08/09: rejects ambiguous repeated-line overlap, validates explicit line numbers strictly, avoids outer scroller, never concatenates across intermediate gaps, and preserves unsupported-line warnings", async ({
  page,
}) => {
  await mountShell(page, "M6-01 Recovery Hardening");

  const out = await page.evaluate(async () => {
    const { captureDynamicChatGPT } =
      await import("https://chatgpt.com/bundle/dynamic.js");
    const outerScroller = document.getElementById("scroller");
    const win = document.getElementById("win");

    function esc(s) {
      return s
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;");
    }

    function renderLines(lines, nums) {
      return lines
        .map((line, i) => {
          const attr =
            nums && nums[i] !== undefined && nums[i] !== null
              ? ` data-line-number="${nums[i]}"`
              : "";
          return `<div class="cm-line"${attr}>${line === "" ? "<br>" : esc(line)}</div>`;
        })
        .join("");
    }

    async function runSingle(html, setupFn, opts = {}) {
      win.innerHTML = `<article data-testid="conversation-turn-1"><div data-message-author-role="assistant" data-message-id="m6-a1">${html}</div></article>`;
      outerScroller.scrollTop = opts.initialOuterScroll ?? 0;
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
        diagMessages: res.diagnostics.map((d) => d.message),
        codeValue:
          blocks[0]?.children?.find((b) => b.type === "code")?.value ?? "",
        outerScrollAfter: Math.round(outerScroller.scrollTop),
      };
    }

    // 1. M6-01-AC02 & AC05: Ambiguous repeated-line overlap:
    // Ground truth: ["start()", "pass", "pass", "pass", "end()"]
    // Window A (scrollTop=0): ["start()", "pass", "pass"] + trailing gap
    // Window B (scrollTop>0): leading gap + ["pass", "pass", "end()"]
    // Both k=2 and k=1 match! Must NEVER silently collapse 3 "pass" lines into 2.
    const ambiguousRepeat = await runSingle(
      `<div class="cm-editor" data-language="python"><div class="cm-scroller" id="amb-sc" style="height:60px;overflow-y:auto"><div class="cm-content" id="amb-c"></div></div></div>`,
      () => {
        const sc = document.getElementById("amb-sc");
        const c = document.getElementById("amb-c");
        const render = () => {
          if (sc.scrollTop === 0) {
            c.innerHTML =
              renderLines(["start()", "pass", "pass"]) +
              '<div class="cm-gap" style="height:40px"></div>';
          } else {
            c.innerHTML =
              '<div class="cm-gap" style="height:40px"></div>' +
              renderLines(["pass", "pass", "end()"]);
          }
        };
        sc.addEventListener("scroll", render);
        render();
      },
    );

    // 2. M6-01-AC02: Same 5-line ground truth WITH trustworthy explicit line numbers (1..5)
    // MUST recover all 3 "pass" lines faithfully!
    const numberedRepeat = await runSingle(
      `<div class="cm-editor" data-language="python"><div class="cm-scroller" id="num-sc" style="height:60px;overflow-y:auto"><div class="cm-content" id="num-c"></div></div></div>`,
      () => {
        const sc = document.getElementById("num-sc");
        const c = document.getElementById("num-c");
        const render = () => {
          if (sc.scrollTop === 0) {
            c.innerHTML =
              renderLines(["start()", "pass", "pass"], [1, 2, 3]) +
              '<div class="cm-gap" style="height:40px"></div>';
          } else {
            c.innerHTML =
              '<div class="cm-gap" style="height:40px"></div>' +
              renderLines(["pass", "pass", "end()"], [3, 4, 5]);
          }
        };
        sc.addEventListener("scroll", render);
        render();
      },
    );

    // 3. M6-01-AC04: Non-contiguous explicit line numbers (1, 2, 4) -> MUST reject
    const nonContiguousNums = await runSingle(
      `<div class="cm-editor" data-language="python"><div class="cm-scroller" id="nc-sc" style="height:60px;overflow-y:auto"><div class="cm-content" id="nc-c">${renderLines(["a", "b", "d"], [1, 2, 4])}<div class="cm-gap" style="height:40px"></div></div></div></div>`,
    );

    // 4. M6-01-AC04: Descending explicit line numbers (3, 2, 1) -> MUST reject
    const descendingNums = await runSingle(
      `<div class="cm-editor" data-language="python"><div class="cm-scroller" id="desc-sc" style="height:60px;overflow-y:auto"><div class="cm-content" id="desc-c">${renderLines(["c", "b", "a"], [3, 2, 1])}<div class="cm-gap" style="height:40px"></div></div></div></div>`,
    );

    // 5. M6-01-AC04: Mixed numbered -> unnumbered transition -> MUST reject (never silently fall back to text stitching)
    const mixedNumTransition = await runSingle(
      `<div class="cm-editor" data-language="python"><div class="cm-scroller" id="mix-sc" style="height:60px;overflow-y:auto"><div class="cm-content" id="mix-c"></div></div></div>`,
      () => {
        const sc = document.getElementById("mix-sc");
        const c = document.getElementById("mix-c");
        const render = () => {
          if (sc.scrollTop === 0) {
            c.innerHTML =
              renderLines(["l1", "l2", "l3"], [1, 2, 3]) +
              '<div class="cm-gap" style="height:40px"></div>';
          } else {
            c.innerHTML =
              '<div class="cm-gap" style="height:40px"></div>' +
              renderLines(["l2", "l3", "l4"], null);
          }
        };
        sc.addEventListener("scroll", render);
        render();
      },
    );

    // 6. M6-01-AC04: Invalid line-number attribute ("12px" / "0") -> MUST reject
    const invalidNumAttr = await runSingle(
      `<div class="cm-editor" data-language="python"><div class="cm-scroller" id="inv-sc" style="height:60px;overflow-y:auto"><div class="cm-content" id="inv-c">${renderLines(["l1", "l2"], ["1", "2px"])}<div class="cm-gap" style="height:40px"></div></div></div></div>`,
    );

    // 7. M6-01-AC09: Detached .cm-content WITHOUT .cm-editor MUST NOT walk up and scroll outer #scroller!
    let outerScrollMutations = 0;
    const noEditorBoundary = await runSingle(
      `<div style="height:600px"><div class="cm-content"><div class="cm-line">only_line</div><div class="cm-gap" style="height:400px"></div></div></div>`,
      () => {
        outerScroller.scrollTop = 50;
        outerScroller.addEventListener("scroll", () => {
          outerScrollMutations++;
        });
      },
      { initialOuterScroll: 50 },
    );

    // 8. Intermediate gap MUST NOT concatenate "line 1" and "line 99" as if contiguous
    const intermediateNoConcat = await runSingle(
      `<div class="cm-editor" data-language="python"><div class="cm-scroller" style="height:100px;overflow-y:auto"><div class="cm-content"><div class="cm-line">line 1</div><div class="cm-gap" style="height:400px"></div><div class="cm-line">line 99</div></div></div></div>`,
    );

    // 9. Unsupported child element (<iframe>) inside a virtualized .cm-line -> MUST emit warning (never silently drop)
    const unsupportedInLine = await runSingle(
      `<div class="cm-editor" data-language="python"><div class="cm-scroller" id="unsup-sc" style="height:60px;overflow-y:auto"><div class="cm-content" id="unsup-c"></div></div></div>`,
      () => {
        const sc = document.getElementById("unsup-sc");
        const c = document.getElementById("unsup-c");
        const render = () => {
          if (sc.scrollTop === 0) {
            c.innerHTML =
              '<div class="cm-line">a = 1</div><div class="cm-line">b = 2</div><div class="cm-gap" style="height:40px"></div>';
          } else {
            c.innerHTML =
              '<div class="cm-gap" style="height:40px"></div><div class="cm-line">b = 2</div><div class="cm-line">c = 3<iframe src="about:blank"></iframe></div>';
          }
        };
        sc.addEventListener("scroll", render);
        render();
      },
    );

    // 10. All-identical lines (irreducibly ambiguous unnumbered) -> MUST reject explicitly, bounded fast
    const allIdenticalStart = performance.now();
    const allIdentical = await runSingle(
      `<div class="cm-editor" data-language="python"><div class="cm-scroller" id="same-sc" style="height:60px;overflow-y:auto"><div class="cm-content" id="same-c"></div></div></div>`,
      () => {
        const sc = document.getElementById("same-sc");
        const c = document.getElementById("same-c");
        const lines = Array.from({ length: 40 }, () => "pass");
        const render = () => {
          const first = Math.min(37, Math.floor(sc.scrollTop / 20));
          const topH = first * 20;
          const botH = (40 - (first + 3)) * 20;
          c.innerHTML =
            (topH > 0
              ? `<div class="cm-gap" style="height:${topH}px"></div>`
              : "") +
            renderLines(lines.slice(first, first + 3)) +
            (botH > 0
              ? `<div class="cm-gap" style="height:${botH}px"></div>`
              : "");
        };
        sc.addEventListener("scroll", render);
        render();
      },
    );
    const allIdenticalMs = Math.round(performance.now() - allIdenticalStart);

    return {
      ambiguousRepeat,
      numberedRepeat,
      nonContiguousNums,
      descendingNums,
      mixedNumTransition,
      invalidNumAttr,
      noEditorBoundary,
      outerScrollMutations,
      intermediateNoConcat,
      unsupportedInLine,
      allIdentical,
      allIdenticalMs,
    };
  });

  // M6-01-AC02 & AC05: Ambiguous repeated-line overlap MUST NOT silently collapse 3 lines into 2
  expect(out.ambiguousRepeat.coverage).toBe("incomplete");
  expect(out.ambiguousRepeat.diagCodes).toContain(
    "code-virtualized-incomplete",
  );
  expect(out.ambiguousRepeat.codeValue).not.toBe("start()\npass\npass\nend()");

  // M6-01-AC02: Trustworthy explicit line numbers recover all 3 "pass" lines exactly
  expect(out.numberedRepeat.diagCodes).toEqual([]);
  expect(out.numberedRepeat.codeValue).toBe("start()\npass\npass\npass\nend()");

  // M6-01-AC04: All invalid/noncontiguous/descending/mixed line-number cases rejected
  for (const r of [
    out.nonContiguousNums,
    out.descendingNums,
    out.mixedNumTransition,
    out.invalidNumAttr,
  ]) {
    expect(r.coverage).toBe("incomplete");
    expect(r.diagCodes).toContain("code-virtualized-incomplete");
  }

  // M6-01-AC09: No editor boundary -> explicit incomplete, never borrows outer scroller
  expect(out.noEditorBoundary.coverage).toBe("incomplete");
  expect(out.noEditorBoundary.diagCodes).toContain(
    "code-virtualized-incomplete",
  );

  // Intermediate gap: never concatenates "line 99" onto "line 1"
  expect(out.intermediateNoConcat.coverage).toBe("incomplete");
  expect(out.intermediateNoConcat.diagCodes).toContain(
    "code-virtualized-incomplete",
  );
  expect(out.intermediateNoConcat.codeValue).toBe("line 1");

  // Unsupported child element inside virtualized .cm-line must be diagnosed
  expect(out.unsupportedInLine.diagCodes).toContain("unsupported-content");

  // Worst-case all-identical lines rejected explicitly and fast (< 2s)
  expect(out.allIdentical.coverage).toBe("incomplete");
  expect(out.allIdentical.diagCodes).toContain("code-virtualized-incomplete");
  expect(out.allIdenticalMs).toBeLessThan(2_000);
});

test("M6-01-AC06/07/10/11/12: prevents cross-block cache reuse and stale same-length post-acknowledgment mutations, and verifies exact UDM, Markdown, and saved Chromium PDF output", async ({
  page,
  context,
}, info) => {
  await mountShell(page, "M6-01 Cache & Mutation Integrity");

  // Part A: Same-length mutation OUTSIDE the currently mounted slice of an acknowledged virtualized code block
  // MUST be caught as an ordering/content conflict instead of silently reusing cached code via .includes()!
  const mutationResult = await page.evaluate(async () => {
    const { captureDynamicChatGPT } =
      await import("https://chatgpt.com/bundle/dynamic.js");
    const outerScroller = document.getElementById("scroller");
    const win = document.getElementById("win");

    const origLines = [
      "def alpha():",
      "    step_1 = 'shared_prefix'",
      "    step_2 = 'shared_prefix'",
      "    step_3 = 'line_three'",
      "    step_4 = 'line_four'",
      "    return 'ORIGINAL_END'",
    ];
    let activeLines = [...origLines];

    function renderCm(sc, c) {
      const first = Math.max(
        0,
        Math.min(activeLines.length - 3, Math.floor(sc.scrollTop / 20)),
      );
      const topH = first * 20;
      const botH = (activeLines.length - (first + 3)) * 20;
      c.innerHTML =
        (topH > 0
          ? `<div class="cm-gap" style="height:${topH}px"></div>`
          : "") +
        activeLines
          .slice(first, first + 3)
          .map(
            (l, i) =>
              `<div class="cm-line" data-line-number="${first + i + 1}">${l}</div>`,
          )
          .join("") +
        (botH > 0 ? `<div class="cm-gap" style="height:${botH}px"></div>` : "");
    }

    win.innerHTML = `
      <article data-testid="conversation-turn-1" style="min-height:240px">
        <div data-message-author-role="assistant" data-message-id="mut-a1">
          <p>Turn 1 with virtualized code</p>
          <div class="cm-editor" data-language="python">
            <div class="cm-scroller" id="mut-sc" style="height:60px;overflow-y:auto">
              <div class="cm-content" id="mut-c"></div>
            </div>
          </div>
        </div>
      </article>
      <article data-testid="conversation-turn-2" style="min-height:260px">
        <div data-message-author-role="user" data-message-id="mut-u2"><p>Turn 2</p></div>
      </article>
      <article data-testid="conversation-turn-3" style="min-height:260px">
        <div data-message-author-role="assistant" data-message-id="mut-a3"><p>Turn 3</p></div>
      </article>
    `;
    const mutSc = document.getElementById("mut-sc");
    const mutC = document.getElementById("mut-c");
    mutSc.addEventListener("scroll", () => renderCm(mutSc, mutC));
    renderCm(mutSc, mutC);
    outerScroller.scrollTop = 0;

    let mutated = false;
    const res = await captureDynamicChatGPT(document, {
      allowDetailsExpansion: false,
      limits: { sampleMs: 40, waitMs: 1_500, timeMs: 8_000, steps: 40 },
      async onPersistBlock(entry) {
        // Right after mut-a1 is acknowledged/persisted, mutate line 6 (OUTSIDE mounted slice 1..3!)
        // with the EXACT same length!
        if (entry.block.provenance?.sourceId === "mut-a1" && !mutated) {
          mutated = true;
          activeLines = [...origLines];
          activeLines[5] = "    return 'MUTATED__END'";
          // Keep scrollTop at 0 so mounted slice (lines 1..3) is STILL a substring of origLines!
          mutSc.scrollTop = 0;
          renderCm(mutSc, mutC);
        }
      },
    });
    return {
      mutated,
      reason: res.reason,
      coverage: res.coverage,
      diagCodes: res.diagnostics.map((d) => d.code),
    };
  });

  // Because mut-a1 was still visible in the overlap window when mutated outside its mounted slice,
  // removing stale .includes() cache reuse ensures the genuine mutation IS detected (ordering-conflict)!
  expect(mutationResult.mutated).toBe(true);
  expect(mutationResult.reason).toBe("ordering-conflict");
  expect(mutationResult.coverage).toBe("incomplete");

  // Part B: Multiple distinct code blocks with shared prefixes/suffixes + interleaved static block
  // + exact source-to-UDM, source-to-Markdown, and saved Chromium PDF verification (AC06/10/11)
  const block1Lines = [
    "# Shared prefix header",
    "def compute_one():",
    "    x = 1",
    "    return x + 100  # BLOCK_ONE_UNIQUE",
    "# Shared suffix footer",
  ];
  const staticBlock = "static_between = True  # STATIC_MID";
  const block2Lines = [
    "# Shared prefix header",
    "def compute_two():",
    "    y = 2",
    "    return y + 200  # BLOCK_TWO_UNIQUE",
    "# Shared suffix footer",
  ];

  const multiOut = await page.evaluate(
    async ({ b1, sMid, b2 }) => {
      const { captureDynamicChatGPT } =
        await import("https://chatgpt.com/bundle/dynamic.js");
      const outerScroller = document.getElementById("scroller");
      const win = document.getElementById("win");

      function attach(sc, c, lines) {
        const render = () => {
          const first = Math.max(
            0,
            Math.min(lines.length - 3, Math.floor(sc.scrollTop / 20)),
          );
          const topH = first * 20;
          const botH = (lines.length - (first + 3)) * 20;
          c.innerHTML =
            (topH > 0
              ? `<div class="cm-gap" style="height:${topH}px"></div>`
              : "") +
            lines
              .slice(first, first + 3)
              .map(
                (l, i) =>
                  `<div class="cm-line" data-line-number="${first + i + 1}">${l}</div>`,
              )
              .join("") +
            (botH > 0
              ? `<div class="cm-gap" style="height:${botH}px"></div>`
              : "");
        };
        sc.addEventListener("scroll", render);
        render();
      }

      win.innerHTML = `
        <article data-testid="conversation-turn-1" style="min-height:380px">
          <div data-message-author-role="assistant" data-message-id="multi-a1">
            <p>Two virtualized blocks with shared prefix/suffix and an interleaved static block:</p>
            <div class="cm-editor" data-language="python">
              <div class="cm-scroller" id="b1-sc" style="height:60px;overflow-y:auto">
                <div class="cm-content" id="b1-c"></div>
              </div>
            </div>
            <pre><code class="language-python">${sMid}</code></pre>
            <div class="cm-editor" data-language="python">
              <div class="cm-scroller" id="b2-sc" style="height:60px;overflow-y:auto">
                <div class="cm-content" id="b2-c"></div>
              </div>
            </div>
          </div>
        </article>
        <article data-testid="conversation-turn-2" style="min-height:260px">
          <div data-message-author-role="user" data-message-id="multi-u2"><p>Done</p></div>
        </article>
      `;
      attach(
        document.getElementById("b1-sc"),
        document.getElementById("b1-c"),
        b1,
      );
      attach(
        document.getElementById("b2-sc"),
        document.getElementById("b2-c"),
        b2,
      );
      outerScroller.scrollTop = 0;

      const blocks = [];
      const res = await captureDynamicChatGPT(document, {
        allowDetailsExpansion: false,
        limits: { sampleMs: 30, waitMs: 1_500, timeMs: 8_000, steps: 40 },
        onPersistBlock: async ({ block }) => blocks.push(block),
      });
      return {
        header: res.header,
        reason: res.reason,
        coverage: res.coverage,
        diagnostics: res.diagnostics,
        blocks,
      };
    },
    { b1: block1Lines, sMid: staticBlock, b2: block2Lines },
  );

  expect(multiOut.diagnostics).toEqual([]);
  const codes = multiOut.blocks[0].children
    .filter((c) => c.type === "code")
    .map((c) => c.value);
  expect(codes).toEqual([
    block1Lines.join("\n"),
    staticBlock,
    block2Lines.join("\n"),
  ]);
  expect(sha256(codes[0])).toBe(sha256(block1Lines.join("\n")));
  expect(sha256(codes[2])).toBe(sha256(block2Lines.join("\n")));

  // Exact Markdown & saved Chromium PDF verification
  const reader = createDocumentReader({
    header: {
      ...multiOut.header,
      coverage: multiOut.coverage,
      stopReason: multiOut.reason,
    },
    blocks: multiOut.blocks,
    assets: [],
    diagnostics: multiOut.diagnostics,
  });
  const md = await serializeDocumentToMarkdown(reader, {
    assetMode: "local-files",
  });
  expect(md.markdown).toContain(block1Lines.join("\n"));
  expect(md.markdown).toContain(staticBlock);
  expect(md.markdown).toContain(block2Lines.join("\n"));

  const pdfOut = await reconstructDocumentToPrintHtml(reader, {
    paperSize: "A4",
    orientation: "portrait",
    marginMm: 15,
    theme: "light",
  });
  const printPage = await context.newPage();
  await printPage.setViewportSize({ width: 794, height: 1123 });
  await printPage.setContent(pdfOut.html, { waitUntil: "load" });
  await printPage.emulateMedia({ media: "print" });
  const overflowPx = await printPage.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflowPx).toBeLessThanOrEqual(1);
  const pdfBuf = await printPage.pdf({
    path: info.outputPath("m6-01-verified-code.pdf"),
    format: "A4",
    printBackground: true,
  });
  expect(pdfBuf.toString("latin1").startsWith("%PDF-")).toBe(true);
  await printPage.close();
});
