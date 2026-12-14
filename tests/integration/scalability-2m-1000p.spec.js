import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const origin = "https://chatgpt.com";
const bundle = new Map();

test.beforeAll(async () => {
  const resolve = createRequire(import.meta.resolve("wxt"));
  const { build } = await import(pathToFileURL(resolve.resolve("vite")).href);
  const entries = [
    ["/bundle/dynamic.js", "src/adapters/chatgpt/dynamic.ts"],
    ["/bundle/pdf.js", "src/exporters/pdf/index.ts"],
  ];
  for (const [routePath, entry] of entries) {
    const output = await build({
      configFile: false,
      logLevel: "silent",
      build: {
        write: false,
        target: "chrome130",
        lib: {
          entry: path.resolve(root, entry),
          formats: ["es"],
        },
        rollupOptions: {
          output: { inlineDynamicImports: true },
        },
      },
    });
    bundle.set(routePath, output[0].output[0].code);
  }
});

function countPdfPages(pdfBuffer) {
  const latin1 = pdfBuffer.toString("latin1");
  const matches = latin1.match(/\/Type\s*\/Page\b(?!s)/gu);
  return matches ? matches.length : 0;
}

test("Scalability: 200k baseline, 1,999,999 / 2,000,000 accepted, 2,000,001 bounded in incremental capture", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.route(`${origin}/**`, (route) => {
    const url = new URL(route.request().url());
    if (bundle.has(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: bundle.get(url.pathname),
      });
    }
    if (url.pathname === "/c/scale-2m") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Scale 2M</title></head><body><main><div id="scroller" style="height:600px;overflow-y:auto;overflow-anchor:none"><div id="top-spacer"></div><div id="turns"></div><div id="bot-spacer"></div></div></main></body></html>`,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.goto(`${origin}/c/scale-2m`);

  const results = await page.evaluate(async () => {
    const dyn = await import("https://chatgpt.com/bundle/dynamic.js");
    const scroller = document.getElementById("scroller");
    const topSpacer = document.getElementById("top-spacer");
    const turnsEl = document.getElementById("turns");
    const botSpacer = document.getElementById("bot-spacer");

    async function runVirtualizedCharTarget(totalTargetChars, msgCount) {
      const baseLen = Math.floor(totalTargetChars / msgCount);
      const remainder = totalTargetChars - baseLen * msgCount;
      const itemHeight = 120;
      const windowSize = 6;
      const messages = Array.from({ length: msgCount }, (_, i) => {
        const target = baseLen + (i === msgCount - 1 ? remainder : 0);
        const prefix = `M${i}_START `;
        const suffix = ` M${i}_END`;
        const pad = "x".repeat(
          Math.max(0, target - prefix.length - suffix.length),
        );
        return {
          id: `sc-${msgCount}-${i}`,
          role: i % 2 === 0 ? "user" : "assistant",
          text: `${prefix}${pad}${suffix}`,
        };
      });

      const render = () => {
        const first = Math.max(
          0,
          Math.min(
            msgCount - windowSize,
            Math.floor(scroller.scrollTop / itemHeight),
          ),
        );
        const slice = messages.slice(first, first + windowSize);
        topSpacer.style.height = `${first * itemHeight}px`;
        botSpacer.style.height = `${Math.max(0, msgCount - first - slice.length) * itemHeight}px`;
        turnsEl.innerHTML = slice
          .map(
            (m) =>
              `<article data-testid="conversation-turn-${m.id}" style="height:${itemHeight}px;overflow:hidden"><div data-message-author-role="${m.role}" data-message-id="${m.id}"><p>${m.text}</p></div></article>`,
          )
          .join("");
      };

      scroller.scrollTop = 0;
      render();
      scroller.addEventListener("scroll", render);
      const persistedIds = [];
      let firstText = "";
      let lastText = "";
      const t0 = performance.now();
      const cap = await dyn.captureDynamicChatGPT(document, {
        allowDetailsExpansion: false,
        limits: { sampleMs: 15, waitMs: 1_500, timeMs: 60_000, steps: 300 },
        async onPersistBlock({ block }) {
          const sid = block.provenance.sourceId;
          persistedIds.push(sid);
          const pText = block.children?.[0]?.children?.[0]?.value ?? "";
          if (persistedIds.length === 1) firstText = pText.slice(0, 20);
          lastText = pText.slice(-20);
        },
      });
      const elapsedMs = Math.round(performance.now() - t0);
      scroller.removeEventListener("scroll", render);
      return {
        target: totalTargetChars,
        reason: cap.reason,
        persistedCount: persistedIds.length,
        uniqueCount: new Set(persistedIds).size,
        firstId: persistedIds[0] ?? null,
        lastId: persistedIds.at(-1) ?? null,
        firstText,
        lastText,
        peakRetainedBlocks: cap.peakRetainedBlocks,
        elapsedMs,
        limitDiag:
          cap.diagnostics.find((d) => d.code === "dynamic-limit")?.message ??
          null,
      };
    }

    const r200k = await runVirtualizedCharTarget(200_000, 10);
    const r1999999 = await runVirtualizedCharTarget(1_999_999, 40);
    const r2000000 = await runVirtualizedCharTarget(2_000_000, 40);
    const r2000001 = await runVirtualizedCharTarget(2_000_001, 40);
    return { r200k, r1999999, r2000000, r2000001 };
  });

  console.log("SCALABILITY_CHAR_RESULTS " + JSON.stringify(results));

  expect(results.r200k.reason).toBe("unproven-edge");
  expect(results.r200k.persistedCount).toBe(10);
  expect(results.r200k.uniqueCount).toBe(10);

  expect(results.r1999999.reason).toBe("unproven-edge");
  expect(results.r1999999.persistedCount).toBe(40);
  expect(results.r1999999.uniqueCount).toBe(40);
  expect(results.r1999999.firstText).toContain("M0_START");
  expect(results.r1999999.lastText).toContain("M39_END");
  expect(results.r1999999.peakRetainedBlocks).toBeLessThanOrEqual(8);

  expect(results.r2000000.reason).toBe("unproven-edge");
  expect(results.r2000000.persistedCount).toBe(40);
  expect(results.r2000000.uniqueCount).toBe(40);
  expect(results.r2000000.firstText).toContain("M0_START");
  expect(results.r2000000.lastText).toContain("M39_END");

  expect(results.r2000001.reason).toBe("data-limit");
  expect(results.r2000001.limitDiag).toContain(
    "total-conversation characters limit (2000001 > 2000000)",
  );
});

test("Scalability: actual Chromium PDF exports of 100, 500, and 1,000 pages with mixed math, code, tables, and multilingual content", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await page.route(`${origin}/**`, (route) => {
    const url = new URL(route.request().url());
    if (bundle.has(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: bundle.get(url.pathname),
      });
    }
    if (url.pathname === "/c/scale-pdf") {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Scale PDF</title></head><body></body></html>`,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.goto(`${origin}/c/scale-pdf`);

  const tiers = [
    { label: "100p", messages: 160, minPages: 100 },
    { label: "500p", messages: 760, minPages: 500 },
    { label: "1000p", messages: 1520, minPages: 1000 },
  ];

  const metrics = [];

  for (const tier of tiers) {
    const recon = await page.evaluate(async ({ messages }) => {
      const pdf = await import("https://chatgpt.com/bundle/pdf.js");
      const filler =
        "Deterministic long-form content తెలుగు हिंदी 中文 العربية 👩‍💻 — ".repeat(
          28,
        );
      const reader = {
        header: {
          schemaVersion: "1.0.0-draft.1",
          id: `doc-pdf-${messages}`,
          source: {
            adapterId: "chatgpt",
            safeUrl: "https://chatgpt.com/c/scale-pdf",
            scope: "entire",
          },
          metadata: {
            title: `Scale PDF ${messages}`,
            capturedAt: "2026-12-13T00:00:00.000Z",
            lang: "en",
            dir: "ltr",
          },
          coverage: "known-complete",
          stopReason: "known-complete",
        },
        assets: [],
        diagnostics: [],
        styles: [],
        async *blocks() {
          for (let i = 0; i < messages; i++) {
            yield {
              id: `b-p-${i}`,
              type: "conversation-message",
              role: i % 2 === 0 ? "user" : "assistant",
              provenance: { sourceOrder: i, sourceId: `p-msg-${i}` },
              children: [
                {
                  id: `p-${i}`,
                  type: "paragraph",
                  provenance: { sourceOrder: i * 10 + 1 },
                  children: [
                    {
                      type: "text",
                      value: `PDF_MSG_${i}_START ${filler} PDF_MSG_${i}_END`,
                    },
                  ],
                },
                {
                  id: `c-${i}`,
                  type: "code",
                  language: "python",
                  value: `def step_${i}(x):\n    return x * ${i} + 1\n`,
                  provenance: { sourceOrder: i * 10 + 2 },
                },
                {
                  id: `m-${i}`,
                  type: "equation",
                  math: {
                    sourceKind: "mathml",
                    originalLatex: `a_${i} + b_${i} = c_${i}`,
                    originalMathml: `<math xmlns="http://www.w3.org/1998/Math/MathML"><mrow><msub><mi>a</mi><mn>${i}</mn></msub><mo>+</mo><msub><mi>b</mi><mn>${i}</mn></msub><mo>=</mo><msub><mi>c</mi><mn>${i}</mn></msub></mrow></math>`,
                    displayMode: true,
                  },
                  provenance: { sourceOrder: i * 10 + 3 },
                },
                {
                  id: `t-${i}`,
                  type: "table",
                  rows: [
                    [
                      {
                        header: true,
                        children: [
                          {
                            id: `th-${i}`,
                            type: "paragraph",
                            provenance: { sourceOrder: i * 10 + 4 },
                            children: [{ type: "text", value: `Col ${i}` }],
                          },
                        ],
                      },
                    ],
                    [
                      {
                        header: false,
                        children: [
                          {
                            id: `td-${i}`,
                            type: "paragraph",
                            provenance: { sourceOrder: i * 10 + 5 },
                            children: [
                              { type: "text", value: `Val ${i} తెలుగు` },
                            ],
                          },
                        ],
                      },
                    ],
                  ],
                  provenance: { sourceOrder: i * 10 + 6 },
                },
              ],
            };
          }
        },
        async getAsset() {
          return undefined;
        },
      };

      const t0 = performance.now();
      const out = await pdf.reconstructDocumentToPrintHtml(reader, {
        paperSize: "A4",
        orientation: "portrait",
        marginMm: 15,
        theme: "light",
      });
      const reconMs = Math.round(performance.now() - t0);
      document.head.innerHTML = `<meta charset="utf-8"><style>${out.css}</style>`;
      document.body.innerHTML = out.bodyHtml;
      const hasFirst = document.body.textContent.includes("PDF_MSG_0_START");
      const hasLast = document.body.textContent.includes(
        `PDF_MSG_${messages - 1}_END`,
      );
      return {
        reconMs,
        htmlBytes: out.html.length,
        totalMessages: out.statistics.totalMessages,
        hasFirst,
        hasLast,
      };
    }, tier);

    const tPdf = performance.now();
    const pdfBuf = await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
    });
    const pdfMs = Math.round(performance.now() - tPdf);
    const actualPages = countPdfPages(pdfBuf);
    const rssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));

    metrics.push({
      label: tier.label,
      messages: tier.messages,
      actualPages,
      reconMs: recon.reconMs,
      pdfMs,
      pdfBytes: pdfBuf.byteLength,
      htmlBytes: recon.htmlBytes,
      rssMb,
      hasFirst: recon.hasFirst,
      hasLast: recon.hasLast,
    });

    expect(recon.totalMessages).toBe(tier.messages);
    expect(recon.hasFirst).toBe(true);
    expect(recon.hasLast).toBe(true);
    expect(actualPages).toBeGreaterThanOrEqual(tier.minPages);
  }

  console.log("SCALABILITY_PDF_RESULTS " + JSON.stringify(metrics));
});
