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
    plugins: [
      {
        name: "expose-recovery-in-test-bundle",
        transform(code, id) {
          if (id.endsWith("/src/adapters/chatgpt/dynamic.ts")) {
            return code + "\nexport { recoverVirtualizedCodeMirror };";
          }
        },
      },
    ],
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
    const { captureDynamicChatGPT, recoverVirtualizedCodeMirror } =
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
    const runAmbiguous = (repeated) =>
      runSingle(
        `<div class="cm-editor" data-language="python"><div class="cm-scroller" id="amb-sc" style="height:60px;overflow-y:auto"><div class="cm-content" id="amb-c"></div></div></div>`,
        () => {
          const sc = document.getElementById("amb-sc");
          const c = document.getElementById("amb-c");
          const render = () => {
            if (sc.scrollTop === 0) {
              c.innerHTML =
                renderLines(["start()", repeated, repeated]) +
                '<div class="cm-gap" style="height:40px"></div>';
            } else {
              c.innerHTML =
                '<div class="cm-gap" style="height:40px"></div>' +
                renderLines([repeated, repeated, "end()"]);
            }
          };
          sc.addEventListener("scroll", render);
          render();
        },
      );

    const ambiguousRepeat = await runAmbiguous("pass");
    const ambiguousBlank = await runAmbiguous("");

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

    const invalidNumbers = [];
    for (const numbers of [
      [1, 1],
      [1, "1.5"],
      [1, "9007199254740992"],
      [2, 3],
    ]) {
      invalidNumbers.push(
        await runSingle(
          `<div class="cm-editor"><div class="cm-scroller"><div class="cm-content">${renderLines(["a", "b"], numbers)}<div class="cm-gap" style="height:40px"></div></div></div></div>`,
        ),
      );
    }

    // Compare direct recovery with capture so ordinary conversation traversal cannot mask an editor scroll.
    const noEditorBoundary = await runSingle(
      `<div style="height:600px"><div class="cm-content"><div class="cm-line">only_line</div><div class="cm-gap" style="height:400px"></div></div></div>`,
      undefined,
      { initialOuterScroll: 50 },
    );
    const originalOuterTop = outerScroller.scrollTop;
    let outerRecoveryScrolls = 0;
    const outerScrollTo = outerScroller.scrollTo.bind(outerScroller);
    outerScroller.scrollTo = (options) => {
      outerRecoveryScrolls++;
      outerScrollTo(options);
    };
    const directNoBoundary = await recoverVirtualizedCodeMirror(
      win.querySelector(".cm-content"),
      (line) => ({ value: line.textContent, hadUnsupported: false }),
    );
    delete outerScroller.scrollTo;
    const outerTopUnchanged = outerScroller.scrollTop === originalOuterTop;

    // 8. Intermediate gap MUST NOT concatenate "line 1" and "line 99" as if contiguous
    const intermediateNoConcat = await runSingle(
      `<div class="cm-editor" data-language="python"><div class="cm-scroller" style="height:100px;overflow-y:auto"><div class="cm-content"><div class="cm-line">line 1</div><div class="cm-gap" style="height:400px"></div><div class="cm-line">line 99</div></div></div></div>`,
    );

    // 9. Unsupported child element (<iframe>) inside a virtualized .cm-line -> MUST emit warning (never silently drop)
    const unsupportedInLine = await runSingle(
      `<div class="cm-editor" data-language="python"><div class="cm-scroller" id="unsup-sc" style="height:40px;overflow-y:auto"><div class="cm-content" id="unsup-c"></div></div></div>`,
      () => {
        const sc = document.getElementById("unsup-sc");
        const c = document.getElementById("unsup-c");
        const render = () => {
          if (sc.scrollTop === 0) {
            c.innerHTML =
              '<div class="cm-line">a = 1</div><div class="cm-line">b = 2</div><div class="cm-gap" style="height:20px"></div>';
          } else {
            c.innerHTML =
              '<div class="cm-gap" style="height:20px"></div><div class="cm-line">b = 2</div><div class="cm-line">c = 3<iframe src="about:blank" style="position:absolute;width:0;height:0;border:0"></iframe></div>';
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
      ambiguousBlank,
      numberedRepeat,
      nonContiguousNums,
      descendingNums,
      mixedNumTransition,
      invalidNumAttr,
      invalidNumbers,
      noEditorBoundary,
      directNoBoundary,
      outerRecoveryScrolls,
      outerTopUnchanged,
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

  expect(out.ambiguousBlank.coverage).toBe("incomplete");
  expect(out.ambiguousBlank.diagCodes).toContain("code-virtualized-incomplete");
  expect(out.ambiguousBlank.codeValue).not.toBe("start()\n\n\nend()");

  // M6-01-AC02: Trustworthy explicit line numbers recover all 3 "pass" lines exactly
  expect(out.numberedRepeat.diagCodes).toEqual([]);
  expect(out.numberedRepeat.codeValue).toBe("start()\npass\npass\npass\nend()");

  // M6-01-AC04: All invalid/noncontiguous/descending/mixed line-number cases rejected
  for (const r of [
    out.nonContiguousNums,
    out.descendingNums,
    out.mixedNumTransition,
    out.invalidNumAttr,
    ...out.invalidNumbers,
  ]) {
    expect(r.coverage).toBe("incomplete");
    expect(r.diagCodes).toContain("code-virtualized-incomplete");
  }

  // M6-01-AC09: No editor boundary -> explicit incomplete, never borrows outer scroller
  expect(out.noEditorBoundary.coverage).toBe("incomplete");
  expect(out.noEditorBoundary.diagCodes).toContain(
    "code-virtualized-incomplete",
  );
  expect(out.directNoBoundary).toMatchObject({ ok: false });
  expect(out.outerRecoveryScrolls).toBe(0);
  expect(out.outerTopUnchanged).toBe(true);

  // Intermediate gap: never concatenates "line 99" onto "line 1"
  expect(out.intermediateNoConcat.coverage).toBe("incomplete");
  expect(out.intermediateNoConcat.diagCodes).toContain(
    "code-virtualized-incomplete",
  );
  expect(out.intermediateNoConcat.codeValue).toBe("line 1");

  // Unsupported child element inside virtualized .cm-line must be diagnosed
  expect(out.unsupportedInLine.diagCodes).toContain("unsupported-content");
  expect(out.unsupportedInLine.codeValue).toBe("a = 1\nb = 2\nc = 3");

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

  // A hidden change must surface uncertainty; a visible change must conflict.
  for (const mode of ["hidden", "visible", "remount"]) {
    const mutationResult = await page.evaluate(async (mode) => {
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
          (botH > 0
            ? `<div class="cm-gap" style="height:${botH}px"></div>`
            : "");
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
      let nestedCallsAfterAcknowledgment = 0;
      const scrollTo = mutSc.scrollTo.bind(mutSc);
      mutSc.scrollTo = (options) => {
        if (mutated) nestedCallsAfterAcknowledgment++;
        scrollTo(options);
      };
      let persistedCode;
      const res = await captureDynamicChatGPT(document, {
        allowDetailsExpansion: false,
        limits: { sampleMs: 40, waitMs: 1_500, timeMs: 8_000, steps: 40 },
        async onPersistBlock(entry) {
          if (entry.block.provenance?.sourceId === "mut-a1" && !mutated) {
            persistedCode = entry.block.children.find(
              (block) => block.type === "code",
            )?.value;
            mutated = true;
            activeLines = [...origLines];
            if (mode === "hidden") activeLines[5] = "    return 'MUTATED__END'";
            if (mode === "visible") activeLines[0] = "def bravo():";
            mutSc.scrollTop = 0;
            renderCm(mutSc, mutC);
            if (mode === "remount") {
              mutC.replaceWith(mutC.cloneNode(true));
            }
          }
        },
      });
      return {
        mutated,
        exactAtAcknowledgment: persistedCode === origLines.join("\n"),
        sameLength:
          activeLines.join("\n").length === origLines.join("\n").length,
        nestedCallsAfterAcknowledgment,
        reason: res.reason,
        coverage: res.coverage,
        diagCodes: res.diagnostics.map((d) => d.code),
      };
    }, mode);

    expect(mutationResult).toMatchObject({
      mutated: true,
      exactAtAcknowledgment: true,
      sameLength: true,
      nestedCallsAfterAcknowledgment: 0,
      reason: mode === "visible" ? "ordering-conflict" : "unproven-edge",
      coverage: "incomplete",
    });
    expect(mutationResult.diagCodes).toContain(
      mode === "visible" ? "ordering-detail" : "code-virtualized-incomplete",
    );
  }

  // Part B: Multiple distinct code blocks with shared prefixes/suffixes + interleaved static block
  // + exact source-to-UDM, source-to-Markdown, and saved Chromium PDF verification (AC06/10/11)
  const block1Lines = [
    "# Shared prefix header",
    "def compute():",
    "    x = 1",
    "    return x + 100  # BLOCK_ONE_UNIQUE π",
    "",
    "# Shared suffix footer",
  ];
  const staticBlock = "static_between = True  # STATIC_MID";
  const block2Lines = [
    "# Shared prefix header",
    "def compute():",
    "    x = 1",
    "    return x + 200  # BLOCK_TWO_UNIQUE β",
    "",
    "# Shared suffix footer",
  ];

  const multiResults = {};
  for (const mode of ["original", "reorder", "replace"]) {
    multiResults[mode] = await page.evaluate(
      async ({ b1, sMid, b2, mode }) => {
        const { captureDynamicChatGPT, recoverVirtualizedCodeMirror } =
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
        const left = document.getElementById("b1-sc");
        const right = document.getElementById("b2-sc");
        attach(left, document.getElementById("b1-c"), b1);
        attach(right, document.getElementById("b2-c"), b2);
        const recovered = [];
        if (mode === "original") {
          for (const scroller of [left, right]) {
            const result = await recoverVirtualizedCodeMirror(
              scroller.querySelector(".cm-content"),
              (line) => ({ value: line.textContent, hadUnsupported: false }),
            );
            recovered.push(result);
          }
        }
        if (mode !== "original") {
          win.insertAdjacentHTML(
            "beforeend",
            [3, 4, 5, 6]
              .map(
                (n) =>
                  `<article data-testid="conversation-turn-${n}" style="min-height:260px"><div data-message-author-role="user" data-message-id="multi-u${n}"><p>Turn ${n}</p></div></article>`,
              )
              .join(""),
          );
        }
        outerScroller.scrollTop = 0;
        let changed = false;
        let nestedCallsAfterAcknowledgment = 0;
        for (const scroller of [left, right]) {
          const scrollTo = scroller.scrollTo.bind(scroller);
          scroller.scrollTo = (options) => {
            if (changed) nestedCallsAfterAcknowledgment++;
            scrollTo(options);
          };
        }
        const blocks = [];
        const res = await captureDynamicChatGPT(document, {
          allowDetailsExpansion: false,
          limits: { sampleMs: 30, waitMs: 1_500, timeMs: 8_000, steps: 40 },
          async onPersistBlock({ block }) {
            blocks.push(block);
            if (
              mode === "original" ||
              changed ||
              block.provenance.sourceId !== "multi-a1"
            )
              return;
            changed = true;
            if (mode === "reorder") {
              const marker = document.createComment("original code slot");
              left.parentElement.before(marker);
              right.parentElement.before(left.parentElement);
              marker.replaceWith(right.parentElement);
            } else {
              const replacement = left.parentElement.cloneNode(true);
              left.parentElement.replaceWith(replacement);
              const scroller = replacement.querySelector(".cm-scroller");
              const replacementLines = [...b2];
              replacementLines[3] = "    return x + 300  # BLOCK_REPLACED";
              attach(
                scroller,
                replacement.querySelector(".cm-content"),
                replacementLines,
              );
              scroller.scrollTo = (options) => {
                nestedCallsAfterAcknowledgment++;
                Element.prototype.scrollTo.call(scroller, options);
              };
            }
          },
        });
        return {
          header: res.header,
          recovered,
          changed,
          nestedCallsAfterAcknowledgment,
          reason: res.reason,
          coverage: res.coverage,
          diagnostics: res.diagnostics,
          blocks,
        };
      },
      { b1: block1Lines, sMid: staticBlock, b2: block2Lines, mode },
    );
  }
  for (const mode of ["reorder", "replace"]) {
    const result = multiResults[mode];
    expect(result).toMatchObject({
      changed: true,
      nestedCallsAfterAcknowledgment: 0,
      reason: "unproven-edge",
      coverage: "incomplete",
    });
    expect(result.diagnostics.map(({ code }) => code)).toContain(
      "code-virtualized-incomplete",
    );
    expect(
      result.blocks[0].children
        .filter(({ type }) => type === "code")
        .map(({ value }) => value),
    ).toEqual([block1Lines.join("\n"), staticBlock, block2Lines.join("\n")]);
    expect(
      result.blocks.filter(
        ({ provenance }) => provenance.sourceId === "multi-a1",
      ),
    ).toHaveLength(1);
  }

  const multiOut = multiResults.original;
  expect(multiOut.diagnostics).toEqual([]);
  expect(multiOut.recovered).toMatchObject(
    [block1Lines, block2Lines].map((lines) => ({
      ok: true,
      value: lines.join("\n"),
      hadUnsupported: false,
      lineCount: lines.length,
    })),
  );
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
  const markdownCode = [
    ...md.markdown.matchAll(
      /^\x60\x60\x60python\n([\s\S]*?)\n\x60\x60\x60$/gmu,
    ),
  ].map((match) => match[1]);
  expect(markdownCode).toEqual(codes);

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
  const htmlCode = await printPage
    .locator("pre.pdf-code > code")
    .allTextContents();
  expect(htmlCode).toEqual(codes);
  for (const values of [markdownCode, htmlCode]) {
    expect(values.map(sha256)).toEqual(codes.map(sha256));
    expect(values.map((value) => Buffer.byteLength(value, "utf8"))).toEqual(
      codes.map((value) => Buffer.byteLength(value, "utf8")),
    );
    expect(values.map((value) => value.split("\n").length)).toEqual(
      codes.map((value) => value.split("\n").length),
    );
  }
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
  console.log(
    "R4C_CODE_FIDELITY",
    JSON.stringify(
      codes.map((value) => ({
        bytes: Buffer.byteLength(value, "utf8"),
        lines: value.split("\n").length,
        sha256: sha256(value),
      })),
    ),
  );
  await printPage.close();
});
