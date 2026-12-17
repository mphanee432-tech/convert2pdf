import { expect, test } from "@playwright/test";
import { execSync } from "node:child_process";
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
    ["/bundle/storage.js", "src/infrastructure/storage/index.ts"],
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

/**
 * Samples browser-inclusive OS memory (all Chromium/headless-shell processes)
 * plus Node runner RSS so reports distinguish Node memory from browser memory.
 */
function sampleProcessMemoryMiB() {
  const nodeRssMiB = Math.round(process.memoryUsage().rss / (1024 * 1024));
  let chromiumWorkingSetMiB = null;
  let chromiumProcessCount = 0;
  try {
    const raw = execSync(
      "powershell -NoProfile -Command \"$p = Get-Process -Name chrome,chrome-headless-shell,chromium -ErrorAction SilentlyContinue; if ($p) { $sum = ($p | Measure-Object WorkingSet64 -Sum).Sum; Write-Output ($p.Count.ToString() + ',' + [math]::Round($sum / 1MB, 1)) } else { Write-Output '0,0' }\"",
      { encoding: "utf8", timeout: 5_000 },
    ).trim();
    const [cnt, mib] = raw.split(",");
    chromiumProcessCount = Number(cnt) || 0;
    chromiumWorkingSetMiB = Number(mib) || 0;
  } catch {
    chromiumWorkingSetMiB = null;
  }
  return { nodeRssMiB, chromiumWorkingSetMiB, chromiumProcessCount };
}

async function sampleJsHeapMiB(cdp) {
  try {
    const { metrics } = await cdp.send("Performance.getMetrics");
    const used = metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? 0;
    return Number((used / (1024 * 1024)).toFixed(1));
  } catch {
    return null;
  }
}

async function mountShell(page, routePath = "/c/final-acceptance") {
  await page.route(`${origin}/**`, (route) => {
    const url = new URL(route.request().url());
    if (bundle.has(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: bundle.get(url.pathname),
      });
    }
    if (url.pathname === routePath) {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Final Scalability Acceptance</title></head><body><main><div id="scroller" style="height:600px;overflow-y:auto;overflow-anchor:none"><div id="turns"></div></div></main></body></html>`,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });
  await page.goto(`${origin}${routePath}`);
}

test("Final Acceptance A: mixed-content 100p end-to-end pipeline (DOM -> capture -> IndexedDB -> PDF) and 500p / 1,000p actual mixed-content A4 PDFs with browser-inclusive memory", async ({
  page,
}) => {
  test.setTimeout(360_000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  await mountShell(page, "/c/final-mixed");

  // ---------------------------------------------------------------------------
  // Part 1: Full End-to-End Pipeline (~100 actual PDF pages)
  // Live DOM -> captureDynamicChatGPT -> NativeDocumentStore (IndexedDB)
  // -> openPersistentDocumentReader -> reconstructDocumentToPrintHtml -> page.pdf()
  // ---------------------------------------------------------------------------
  const e2eMemBefore = sampleProcessMemoryMiB();
  const e2e100 = await page.evaluate(async () => {
    const { captureDynamicChatGPT } =
      await import("https://chatgpt.com/bundle/dynamic.js");
    const { NativeDocumentStore, openPersistentDocumentReader } =
      await import("https://chatgpt.com/bundle/storage.js");
    const { reconstructDocumentToPrintHtml } =
      await import("https://chatgpt.com/bundle/pdf.js");

    // Generate realistic 640x360 raster PNGs with gradient, gridlines, bars, and labels (~15-25 KiB each).
    function makeRealisticRasterDataUrl(seed) {
      const c = document.createElement("canvas");
      c.width = 640;
      c.height = 360;
      const ctx = c.getContext("2d");
      const grad = ctx.createLinearGradient(0, 0, 640, 360);
      grad.addColorStop(0, `hsl(${(seed * 41) % 360}, 35%, 94%)`);
      grad.addColorStop(1, `hsl(${(seed * 41 + 120) % 360}, 30%, 86%)`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 640, 360);
      ctx.strokeStyle = "#cbd5e1";
      for (let y = 60; y < 320; y += 40) {
        ctx.beginPath();
        ctx.moveTo(40, y);
        ctx.lineTo(600, y);
        ctx.stroke();
      }
      for (let b = 0; b < 8; b++) {
        const h = 40 + (((seed + 1) * (b + 3) * 29) % 200);
        ctx.fillStyle = `hsl(${(seed * 37 + b * 40) % 360}, 65%, 48%)`;
        ctx.fillRect(60 + b * 66, 320 - h, 44, h);
      }
      ctx.fillStyle = "#0f172a";
      ctx.font = "bold 20px sans-serif";
      ctx.fillText(`Benchmark Telemetry Chart #${seed}`, 40, 36);
      return c.toDataURL("image/png");
    }

    // 98 rich mixed-content turns (~100 actual A4 pages) including:
    // headings, lists, tables, long code, 1 virtualized CodeMirror block,
    // inline & display math, Telugu/Hindi/CJK/Arabic/emoji, realistic raster PNGs, SVGs, citations.
    const turnCount = 98;
    const cmLines = Array.from({ length: 120 }, (_, i) => {
      if (i === 0) return "def verify_mixed_pipeline():";
      if (i === 119) return '    return "CM_MIXED_FINAL_LINE_OK"';
      return `    step_${String(i).padStart(3, "0")} = "payload_${i}_తెలుగు_中文"`;
    });
    const expectedCmCode = cmLines.join("\n");

    const container = document.getElementById("turns");
    const frag = document.createDocumentFragment();
    for (let t = 0; t < turnCount; t++) {
      const article = document.createElement("article");
      article.setAttribute("data-testid", `conversation-turn-${t + 1}`);
      const msg = document.createElement("div");
      msg.setAttribute(
        "data-message-author-role",
        t % 2 === 0 ? "user" : "assistant",
      );
      msg.setAttribute("data-message-id", `mixed-turn-${t}`);

      const h = document.createElement("h3");
      h.textContent =
        t === 0
          ? "MIXED_E2E_FIRST_MARKER Section 1"
          : t === turnCount - 1
            ? `MIXED_E2E_LAST_MARKER Section ${turnCount}`
            : `Mixed Technical Section ${t + 1}`;
      msg.appendChild(h);

      const p = document.createElement("p");
      p.innerHTML = `Multilingual verification ${t}: తెలుగు (Telugu) · हिन्दी (Hindi) · 中文 (CJK) · <span dir="rtl">العربية (RTL)</span> · 🧮🚀✅ <a href="https://example.com/cite/${t}">[Citation ${t}]</a>`;
      msg.appendChild(p);

      // List + Table
      const ol = document.createElement("ol");
      ol.innerHTML = `<li>Ordered item A-${t}</li><li>Ordered item B-${t}</li>`;
      msg.appendChild(ol);

      const table = document.createElement("table");
      table.innerHTML = `<thead><tr><th>Metric</th><th>Value</th><th>Status</th></tr></thead><tbody><tr><td>Turn ${t}</td><td>${(t + 1) * 12.5}</td><td>CELL_OK_${t}</td></tr></tbody>`;
      msg.appendChild(table);

      // Inline & Display LaTeX math (KaTeX annotation DOM)
      const mathP = document.createElement("p");
      mathP.innerHTML = `Inline equation: <span class="katex"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mrow><msup><mi>x</mi><mn>2</mn></msup><mo>+</mo><mn>${t}</mn></mrow><annotation encoding="application/x-tex">x^2 + ${t}</annotation></semantics></math></span><span class="katex-html">x^2+${t}</span></span>`;
      msg.appendChild(mathP);

      const dispEq = document.createElement("div");
      dispEq.className = "katex-display";
      dispEq.innerHTML = `<span class="katex"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><semantics><mrow><msubsup><mo>∫</mo><mn>0</mn><mn>1</mn></msubsup><msup><mi>t</mi><mn>${t + 1}</mn></msup><mi>d</mi><mi>t</mi></mrow><annotation encoding="application/x-tex">\\int_0^1 t^{${t + 1}}\\,dt = \\frac{1}{${t + 2}}</annotation></semantics></math></span><span class="katex-html">int</span></span>`;
      msg.appendChild(dispEq);

      // Code block (turn 1 uses virtualized CodeMirror 6; other turns use standard <pre><code>)
      if (t === 1) {
        const cm = document.createElement("div");
        cm.className = "cm-editor";
        cm.innerHTML = `<div class="cm-scroller" style="height:200px;overflow-y:auto;overflow-anchor:none"><div class="cm-content"></div></div>`;
        msg.appendChild(cm);
      } else {
        const pre = document.createElement("pre");
        const code = document.createElement("code");
        code.className = "language-python";
        code.textContent = `def compute_turn_${t}(values):\n    total = sum(v * 2 for v in values)\n    return f"CODE_END_TURN_${t}:{total}"`;
        pre.appendChild(code);
        msg.appendChild(pre);
      }

      // Alternate realistic 640x360 raster PNG and unique SVG diagram
      if (t % 2 === 0) {
        const img = document.createElement("img");
        img.src = makeRealisticRasterDataUrl(t);
        img.alt = `Realistic Raster Chart ${t}`;
        img.width = 640;
        img.height = 360;
        msg.appendChild(img);
      } else {
        const svgNS = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(svgNS, "svg");
        svg.setAttribute("viewBox", "0 0 480 200");
        svg.setAttribute("width", "480");
        svg.setAttribute("height", "200");
        svg.setAttribute("role", "img");
        svg.setAttribute("aria-label", `Mixed SVG Diagram ${t}`);
        svg.innerHTML = `<rect x="4" y="4" width="472" height="192" rx="8" fill="#f8fafc" stroke="#334155" stroke-width="2"/><rect x="24" y="56" width="${100 + ((t * 7) % 240)}" height="100" fill="#0284c7" opacity="0.25"/><text x="24" y="38" fill="#0f172a" font-size="16">Mixed Architecture Diagram ${t}</text>`;
        msg.appendChild(svg);
      }

      article.appendChild(msg);
      frag.appendChild(article);
    }
    container.replaceChildren(frag);
    document.getElementById("scroller").scrollTop = 0;

    // Wire virtualized CodeMirror 6 on turn 1
    const cmScroller = container.querySelector(".cm-scroller");
    const cmContent = container.querySelector(".cm-content");
    const cmWindow = 20;
    const cmLineH = 20;
    function renderCm() {
      const first = Math.max(
        0,
        Math.min(
          cmLines.length - cmWindow,
          Math.floor(cmScroller.scrollTop / cmLineH),
        ),
      );
      const slice = cmLines.slice(first, first + cmWindow);
      const f = document.createDocumentFragment();
      if (first > 0) {
        const g = document.createElement("div");
        g.className = "cm-gap";
        g.style.height = `${first * cmLineH}px`;
        f.append(g);
      }
      slice.forEach((line, idx) => {
        const el = document.createElement("div");
        el.className = "cm-line";
        el.dataset.lineNumber = String(first + idx + 1);
        el.style.cssText = `height:${cmLineH}px;overflow:hidden;white-space:pre`;
        el.textContent = line;
        f.append(el);
      });
      const trailing = cmLines.length - first - slice.length;
      if (trailing > 0) {
        const g = document.createElement("div");
        g.className = "cm-gap";
        g.style.height = `${trailing * cmLineH}px`;
        f.append(g);
      }
      cmContent.replaceChildren(f);
    }
    const nativeCmScrollTo = cmScroller.scrollTo.bind(cmScroller);
    cmScroller.scrollTo = (opts) => {
      nativeCmScrollTo(opts);
      renderCm();
    };
    renderCm();

    // Real IndexedDB persistence via NativeDocumentStore
    const dbName = `adr-final-acc-${Date.now()}`;
    const store = new NativeDocumentStore(dbName);
    await store.open();
    const sessionId = "11111111-1111-4111-8111-111111111111";
    const jobId = "22222222-2222-4222-8222-222222222222";
    const docId = "33333333-3333-4333-8333-333333333333";
    const ownerId = "acceptance-owner";

    await store.createSessionAndJob({
      sessionId,
      ownerId,
      jobId,
      documentId: docId,
      now: Date.now(),
    });

    const tCap = performance.now();
    let seq = 0;
    const cap = await captureDynamicChatGPT(document, {
      collectAssets: true,
      documentId: docId,
      limits: { sampleMs: 15, waitMs: 1_000, timeMs: 60_000 },
      async onPersistBlock({ block, assets }) {
        for (const { ref, blob } of assets) {
          await store.storeAsset({
            sessionId,
            ownerId,
            jobId,
            documentId: docId,
            ref,
            blob,
            now: Date.now(),
          });
        }
        await store.appendChunkAtomic({
          sessionId,
          ownerId,
          jobId,
          documentId: docId,
          sequence: seq++,
          chunk: { chunkIndex: seq - 1, blocks: [block] },
          now: Date.now(),
        });
      },
    });
    const capMs = Math.round(performance.now() - tCap);

    await store.finalizeDocument({
      sessionId,
      ownerId,
      jobId,
      documentId: docId,
      finalSequence: seq - 1,
      header: {
        schemaVersion: "1.0.0-draft.1",
        id: docId,
        metadata: {
          title: "Mixed Content 100p End-to-End",
          capturedAt: new Date().toISOString(),
        },
        source: {
          adapterId: "chatgpt",
          safeUrl: location.href,
          scope: "entire",
        },
        coverage: cap.coverage,
        stopReason: cap.reason,
      },
      diagnostics: cap.diagnostics,
      targetState: cap.coverage === "incomplete" ? "incomplete" : "ready",
      now: Date.now(),
    });

    // Read back through production openPersistentDocumentReader
    const reader = await openPersistentDocumentReader(store, {
      sessionId,
      ownerId,
      documentId: docId,
    });
    const blobUrls = new Map();
    for (const ref of reader.assets) {
      const b = await reader.getAsset(ref.id);
      if (b) blobUrls.set(ref.id, URL.createObjectURL(b));
    }

    // Strict mode on unknown coverage ("unproven-edge") must block on scope="entire"
    let strictBlockedUnknown = false;
    try {
      await reconstructDocumentToPrintHtml(reader, {
        strictMode: true,
        resolveAssetSrc: (id) => blobUrls.get(id),
      });
    } catch {
      strictBlockedUnknown = true;
    }

    // Non-strict mode reconstructs cleanly with 0 omissions
    const tRecon = performance.now();
    const recon = await reconstructDocumentToPrintHtml(reader, {
      strictMode: false,
      paperSize: "A4",
      orientation: "portrait",
      marginMm: 15,
      resolveAssetSrc: (id) => blobUrls.get(id),
    });
    const reconMs = Math.round(performance.now() - tRecon);

    // Render into live page and verify all images decode cleanly
    const styleEl = document.createElement("style");
    styleEl.textContent = recon.css;
    document.head.replaceChildren(styleEl);
    document.body.innerHTML = recon.bodyHtml;
    const imgs = [...document.querySelectorAll("img")];
    await Promise.all(
      imgs.map((img) =>
        img.complete
          ? Promise.resolve()
          : new Promise((resolve) => {
              img.addEventListener("load", resolve, { once: true });
              img.addEventListener("error", resolve, { once: true });
            }),
      ),
    );
    await Promise.all(
      imgs.map((img) =>
        typeof img.decode === "function"
          ? img.decode().catch(() => undefined)
          : Promise.resolve(),
      ),
    );
    const failedDecode = imgs.filter(
      (img) => !img.complete || img.naturalWidth === 0,
    ).length;

    // Verify cleanup removes session data from IndexedDB
    await store.deleteSession({ sessionId, ownerId });
    const afterCleanup = await store.getSessionJob(sessionId, ownerId);
    store.close();
    indexedDB.deleteDatabase(dbName);

    return {
      capMs,
      reconMs,
      persistedChunks: seq,
      persistedAssets: reader.assets.length,
      finalRetainedBlobs: cap.traversalMetrics.finalRetainedBlobs,
      capDiagnostics: cap.diagnostics,
      reconDiagnostics: recon.diagnostics,
      strictBlockedUnknown,
      totalImgs: imgs.length,
      failedDecode,
      hasFirst: recon.html.includes("MIXED_E2E_FIRST_MARKER"),
      hasLast: recon.html.includes("MIXED_E2E_LAST_MARKER"),
      hasCmExactEnd: recon.html.includes("CM_MIXED_FINAL_LINE_OK"),
      hasCodeEndLast: recon.html.includes(`CODE_END_TURN_${turnCount - 1}`),
      hasTableCellLast: recon.html.includes(`CELL_OK_${turnCount - 1}`),
      hasTelugu: recon.html.includes("తెలుగు"),
      hasHindi: recon.html.includes("हिन्दी"),
      hasCjk: recon.html.includes("中文"),
      hasArabic: recon.html.includes("العربية"),
      hasEmoji: recon.html.includes("🧮🚀✅"),
      hasExpectedCmCode: recon.html.includes(expectedCmCode.slice(-40)),
      cleanedUp: afterCleanup === undefined,
    };
  });

  const tPdf100 = performance.now();
  const pdf100 = await page.pdf({
    format: "A4",
    printBackground: true,
    preferCSSPageSize: true,
  });
  const pdf100Ms = Math.round(performance.now() - tPdf100);
  const pages100 = countPdfPages(pdf100);
  const e2eMemAfter = sampleProcessMemoryMiB();
  const e2eJsHeap = await sampleJsHeapMiB(cdp);

  console.log(
    "FINAL_ACC_MIXED_100P_E2E:",
    JSON.stringify({
      actualPages: pages100,
      persistedChunks: e2e100.persistedChunks,
      persistedAssets: e2e100.persistedAssets,
      capMs: e2e100.capMs,
      reconMs: e2e100.reconMs,
      pdfMs: pdf100Ms,
      pdfBytes: pdf100.byteLength,
      nodeRssMiB: e2eMemAfter.nodeRssMiB,
      chromiumWorkingSetMiB: e2eMemAfter.chromiumWorkingSetMiB,
      chromiumBeforeMiB: e2eMemBefore.chromiumWorkingSetMiB,
      rendererJsHeapMiB: e2eJsHeap,
    }),
  );

  expect(e2e100.persistedChunks).toBe(98);
  expect(e2e100.persistedAssets).toBe(98);
  expect(e2e100.finalRetainedBlobs).toBe(0);
  // ADR 069 truthfully warns when an already-acknowledged virtualized CodeMirror
  // editor remains mounted in a non-virtualized DOM on later batch observations.
  expect(
    e2e100.capDiagnostics.every(
      (d) =>
        d.code === "code-virtualized-incomplete" &&
        d.message.includes("previously captured code block"),
    ),
  ).toBe(true);
  expect(
    e2e100.reconDiagnostics.every(
      (d) =>
        d.code === "code-virtualized-incomplete" &&
        d.message.includes("previously captured code block"),
    ),
  ).toBe(true);
  expect(e2e100.strictBlockedUnknown).toBe(true);
  expect(e2e100.totalImgs).toBe(98);
  expect(e2e100.failedDecode).toBe(0);
  expect(e2e100.hasFirst).toBe(true);
  expect(e2e100.hasLast).toBe(true);
  expect(e2e100.hasCmExactEnd).toBe(true);
  expect(e2e100.hasCodeEndLast).toBe(true);
  expect(e2e100.hasTableCellLast).toBe(true);
  expect(e2e100.hasTelugu).toBe(true);
  expect(e2e100.hasHindi).toBe(true);
  expect(e2e100.hasCjk).toBe(true);
  expect(e2e100.hasArabic).toBe(true);
  expect(e2e100.hasEmoji).toBe(true);
  expect(e2e100.cleanedUp).toBe(true);
  expect(pages100).toBeGreaterThanOrEqual(95);

  // ---------------------------------------------------------------------------
  // Part 2: 500p and 1,000p Mixed-Content Actual A4 PDF Benchmarks
  // (realistic 640x360 raster PNGs + SVGs + tables + code + LaTeX math + multilingual)
  // ---------------------------------------------------------------------------
  const largeWorkloads = [
    { label: "500p-mixed", sections: 505, uniqueAssets: 120, minPages: 490 },
    { label: "1000p-mixed", sections: 1_005, uniqueAssets: 200, minPages: 980 },
  ];

  for (const w of largeWorkloads) {
    await page.goto(`${origin}/c/final-mixed`);
    const built = await page.evaluate(
      async ({ label, sections, uniqueAssets }) => {
        const { reconstructDocumentToPrintHtml } =
          await import("https://chatgpt.com/bundle/pdf.js");

        const assets = [];
        const blobUrls = new Map();
        const blobs = new Map();

        for (let i = 0; i < uniqueAssets; i++) {
          const id = `mix-vis-${i}`;
          if (i % 2 === 0) {
            const c = document.createElement("canvas");
            c.width = 640;
            c.height = 360;
            const ctx = c.getContext("2d");
            const grad = ctx.createLinearGradient(0, 0, 640, 360);
            grad.addColorStop(0, `hsl(${(i * 31) % 360}, 35%, 94%)`);
            grad.addColorStop(1, `hsl(${(i * 31 + 90) % 360}, 30%, 86%)`);
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, 640, 360);
            for (let b = 0; b < 6; b++) {
              const h = 50 + (((i + 1) * (b + 2) * 37) % 190);
              ctx.fillStyle = `hsl(${(i * 23 + b * 50) % 360}, 65%, 46%)`;
              ctx.fillRect(60 + b * 88, 320 - h, 56, h);
            }
            ctx.fillStyle = "#0f172a";
            ctx.font = "bold 18px sans-serif";
            ctx.fillText(`Mixed Raster Chart #${i}`, 40, 34);
            const url = c.toDataURL("image/png");
            const bin = atob(url.split(",")[1]);
            const bytes = new Uint8Array(bin.length);
            for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
            const blob = new Blob([bytes], { type: "image/png" });
            blobs.set(id, blob);
            blobUrls.set(id, URL.createObjectURL(blob));
            assets.push({
              id,
              kind: "raster",
              mime: "image/png",
              bytes: blob.size,
            });
          } else {
            const xml = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 220" width="480" height="220"><rect x="4" y="4" width="472" height="212" rx="8" fill="#f8fafc" stroke="#334155" stroke-width="2"/><rect x="28" y="60" width="${100 + ((i * 11) % 240)}" height="110" fill="#0284c7" opacity="0.25"/><text x="28" y="40" fill="#0f172a" font-size="16">Mixed SVG Diagram ${i}</text></svg>`;
            const blob = new Blob([xml], { type: "image/svg+xml" });
            blobs.set(id, blob);
            blobUrls.set(id, URL.createObjectURL(blob));
            assets.push({
              id,
              kind: "svg",
              mime: "image/svg+xml",
              bytes: blob.size,
            });
          }
        }

        const blocks = [];
        let order = 0;
        for (let s = 0; s < sections; s++) {
          blocks.push({
            id: `m-${s}`,
            type: "conversation-message",
            role: s % 2 === 0 ? "user" : "assistant",
            provenance: { sourceOrder: order++ },
            children: [
              {
                id: `h-${s}`,
                type: "heading",
                level: 3,
                provenance: { sourceOrder: order++ },
                children: [
                  {
                    type: "text",
                    value:
                      s === 0
                        ? `FIRST_MIXED_MARKER ${label}`
                        : s === sections - 1
                          ? `LAST_MIXED_MARKER ${label}`
                          : `Mixed Section ${s + 1}`,
                  },
                ],
              },
              {
                id: `p-${s}`,
                type: "paragraph",
                provenance: { sourceOrder: order++ },
                children: [
                  {
                    type: "text",
                    value: `Section ${s + 1}: తెలుగు · हिन्दी · 中文 · العربية · 🧮🚀 `,
                  },
                  {
                    type: "inline-math",
                    math: {
                      sourceKind: "latex",
                      displayMode: false,
                      originalLatex: `P_{${s + 1}}(x) = \\frac{x^2 + ${s}}{\\sqrt{x^2 + 1}}`,
                    },
                  },
                  { type: "text", value: " " },
                  {
                    type: "citation",
                    label: `Ref ${s + 1}`,
                    href: `https://example.com/ref/${s + 1}`,
                  },
                ],
              },
              {
                id: `eq-${s}`,
                type: "equation",
                provenance: { sourceOrder: order++ },
                math: {
                  sourceKind: "latex",
                  displayMode: true,
                  originalLatex: `\\int_0^{\\infty} e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2},\\quad A = \\begin{bmatrix} 1 & ${s} \\\\ 0 & 1 \\end{bmatrix}`,
                },
              },
              {
                id: `tbl-${s}`,
                type: "table",
                provenance: { sourceOrder: order++ },
                rows: [
                  [
                    {
                      header: true,
                      children: [
                        {
                          id: `th1-${s}`,
                          type: "paragraph",
                          provenance: { sourceOrder: order++ },
                          children: [{ type: "text", value: "Item" }],
                        },
                      ],
                    },
                    {
                      header: true,
                      children: [
                        {
                          id: `th2-${s}`,
                          type: "paragraph",
                          provenance: { sourceOrder: order++ },
                          children: [{ type: "text", value: "Metric" }],
                        },
                      ],
                    },
                  ],
                  [
                    {
                      children: [
                        {
                          id: `td1-${s}`,
                          type: "paragraph",
                          provenance: { sourceOrder: order++ },
                          children: [{ type: "text", value: `Row ${s + 1}` }],
                        },
                      ],
                    },
                    {
                      children: [
                        {
                          id: `td2-${s}`,
                          type: "paragraph",
                          provenance: { sourceOrder: order++ },
                          children: [
                            { type: "text", value: `TABLE_CELL_OK_${s}` },
                          ],
                        },
                      ],
                    },
                  ],
                ],
              },
              {
                id: `code-${s}`,
                type: "code",
                language: "python",
                value: `def mixed_fn_${s}(xs):\n    return [x * ${s + 1} for x in xs] # CODE_END_${s}`,
                provenance: { sourceOrder: order++ },
              },
              {
                id: `img-${s}`,
                type: "image",
                assetId: `mix-vis-${s % uniqueAssets}`,
                alt: `Mixed Visual ${s}`,
                provenance: { sourceOrder: order++ },
              },
            ],
          });
        }

        const reader = {
          header: {
            schemaVersion: "1.0.0-draft.1",
            id: "44444444-4444-4444-8444-444444444444",
            metadata: {
              title: `Final Acceptance ${label}`,
              capturedAt: new Date().toISOString(),
            },
            source: {
              adapterId: "chatgpt",
              safeUrl: location.href,
              scope: "entire",
            },
            coverage: "known-complete",
            stopReason: "complete",
          },
          assets,
          styles: [],
          diagnostics: [],
          async *blocks() {
            for (const b of blocks) yield b;
          },
          async getAsset(id) {
            return blobs.get(id);
          },
        };

        const tRecon = performance.now();
        const res = await reconstructDocumentToPrintHtml(reader, {
          strictMode: true,
          paperSize: "A4",
          orientation: "portrait",
          marginMm: 15,
          resolveAssetSrc: (id) => blobUrls.get(id),
        });
        const reconMs = Math.round(performance.now() - tRecon);

        const styleEl = document.createElement("style");
        styleEl.textContent = res.css;
        document.head.replaceChildren(styleEl);
        document.body.innerHTML = res.bodyHtml;
        const imgs = [...document.querySelectorAll("img")];
        await Promise.all(
          imgs.map((img) =>
            img.complete
              ? Promise.resolve()
              : new Promise((resolve) => {
                  img.addEventListener("load", resolve, { once: true });
                  img.addEventListener("error", resolve, { once: true });
                }),
          ),
        );
        await Promise.all(
          imgs.map((img) =>
            typeof img.decode === "function"
              ? img.decode().catch(() => undefined)
              : Promise.resolve(),
          ),
        );
        const failedDecode = imgs.filter(
          (img) => !img.complete || img.naturalWidth === 0,
        ).length;

        return {
          reconMs,
          totalAssetBytes: assets.reduce((sum, a) => sum + a.bytes, 0),
          diagnostics: res.diagnostics,
          totalImgs: imgs.length,
          failedDecode,
          hasFirst: res.html.includes(`FIRST_MIXED_MARKER ${label}`),
          hasLast: res.html.includes(`LAST_MIXED_MARKER ${label}`),
          hasLastCode: res.html.includes(`CODE_END_${sections - 1}`),
          hasLastCell: res.html.includes(`TABLE_CELL_OK_${sections - 1}`),
        };
      },
      w,
    );

    const tPdf = performance.now();
    const pdfBuf = await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
    });
    const pdfMs = Math.round(performance.now() - tPdf);
    const actualPages = countPdfPages(pdfBuf);
    const mem = sampleProcessMemoryMiB();
    const jsHeapMiB = await sampleJsHeapMiB(cdp);

    console.log(
      "FINAL_ACC_MIXED_PDF:",
      JSON.stringify({
        label: w.label,
        sections: w.sections,
        uniqueAssets: w.uniqueAssets,
        totalAssetBytes: built.totalAssetBytes,
        actualPages,
        reconMs: built.reconMs,
        pdfMs,
        pdfBytes: pdfBuf.byteLength,
        nodeRssMiB: mem.nodeRssMiB,
        chromiumWorkingSetMiB: mem.chromiumWorkingSetMiB,
        rendererJsHeapMiB: jsHeapMiB,
      }),
    );

    expect(built.diagnostics, w.label).toEqual([]);
    expect(built.failedDecode, w.label).toBe(0);
    expect(built.totalImgs, w.label).toBe(w.sections);
    expect(built.hasFirst, w.label).toBe(true);
    expect(built.hasLast, w.label).toBe(true);
    expect(built.hasLastCode, w.label).toBe(true);
    expect(built.hasLastCell, w.label).toBe(true);
    expect(actualPages, w.label).toBeGreaterThanOrEqual(w.minPages);
  }
});

test("Final Acceptance B: validates 100 MiB aggregate raster asset ceiling (realistic multi-MiB PNGs) and large 500,000-character CodeMirror recovery", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  await mountShell(page, "/c/final-boundaries");

  const boundary = await page.evaluate(async () => {
    const { captureDynamicChatGPT } =
      await import("https://chatgpt.com/bundle/dynamic.js");

    // -------------------------------------------------------------------------
    // 1. 100 MiB Aggregate Asset Ceiling with realistic high-entropy ~3.6 MiB PNGs
    // -------------------------------------------------------------------------
    // Generate 1 base high-entropy 1200x1000 PNG (~3.6 MiB, < 5 MiB individual cap)
    // and vary a pixel row per index so each image has a unique SHA-256 and real PNG bytes.
    const baseCanvas = document.createElement("canvas");
    baseCanvas.width = 1200;
    baseCanvas.height = 1000;
    const baseCtx = baseCanvas.getContext("2d");
    const imgData = baseCtx.createImageData(1200, 1000);
    const buf = imgData.data;
    let rng = 0x12345678;
    for (let i = 0; i < buf.length; i += 4) {
      rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
      buf[i] = rng & 0xff;
      buf[i + 1] = (rng >>> 8) & 0xff;
      buf[i + 2] = (rng >>> 16) & 0xff;
      buf[i + 3] = 255;
    }

    async function makeUniqueMultiMiBPngUrl(seed) {
      // Mutate first 16 pixels uniquely per seed so SHA-256 is distinct.
      for (let p = 0; p < 16; p++) {
        buf[p * 4] = (seed * 37 + p * 13) & 0xff;
        buf[p * 4 + 1] = (seed * 73 + p * 7) & 0xff;
        buf[p * 4 + 2] = (seed * 19 + p * 29) & 0xff;
      }
      baseCtx.putImageData(imgData, 0, 0);
      const blob = await new Promise((resolve) =>
        baseCanvas.toBlob(resolve, "image/png"),
      );
      return { url: URL.createObjectURL(blob), bytes: blob.size };
    }

    const createdUrls = [];
    const sample = await makeUniqueMultiMiBPngUrl(0);
    createdUrls.push(sample.url);
    const singleBytes = sample.bytes;
    // Choose count that sits cleanly at ~90-96 MiB (just below 100 MiB) and +3 images (~104-108 MiB, over 100 MiB)
    const underCount = Math.floor((95 * 1024 * 1024) / singleBytes);
    const overCount = Math.ceil((104 * 1024 * 1024) / singleBytes);

    const pngEntries = [sample];
    for (let i = 1; i < overCount; i++) {
      const entry = await makeUniqueMultiMiBPngUrl(i);
      createdUrls.push(entry.url);
      pngEntries.push(entry);
    }

    function mountRasterBatch(count) {
      const container = document.getElementById("turns");
      const frag = document.createDocumentFragment();
      for (let i = 0; i < count; i++) {
        const article = document.createElement("article");
        article.setAttribute("data-testid", `conversation-turn-${i + 1}`);
        const msg = document.createElement("div");
        msg.setAttribute(
          "data-message-author-role",
          i % 2 === 0 ? "user" : "assistant",
        );
        msg.setAttribute("data-message-id", `big-img-${i}`);
        const img = document.createElement("img");
        img.src = pngEntries[i].url;
        img.alt = `High-res raster ${i}`;
        img.width = 1200;
        img.height = 1000;
        msg.appendChild(img);
        article.appendChild(msg);
        frag.appendChild(article);
      }
      container.replaceChildren(frag);
      document.getElementById("scroller").scrollTop = 0;
    }

    // 1a. Approaching 100 MiB (~95 MiB) -> all assets persisted cleanly, 0 diagnostics, 0 retained blobs.
    mountRasterBatch(underCount);
    let underPersistedCount = 0;
    let underPersistedBytes = 0;
    const tUnder = performance.now();
    const resUnder = await captureDynamicChatGPT(document, {
      collectAssets: true,
      limits: { sampleMs: 10, waitMs: 1_000, timeMs: 120_000 },
      async onPersistBlock({ assets }) {
        for (const { ref } of assets) {
          underPersistedCount++;
          underPersistedBytes += ref.bytes;
        }
      },
    });
    const underMs = Math.round(performance.now() - tUnder);

    // 1b. Exceeding 100 MiB (~104+ MiB) -> clean asset-total-limit diagnostic, 0 retained blobs.
    mountRasterBatch(overCount);
    let overPersistedCount = 0;
    let overPersistedBytes = 0;
    const resOver = await captureDynamicChatGPT(document, {
      collectAssets: true,
      limits: { sampleMs: 10, waitMs: 1_000, timeMs: 120_000 },
      async onPersistBlock({ assets }) {
        for (const { ref } of assets) {
          overPersistedCount++;
          overPersistedBytes += ref.bytes;
        }
      },
    });

    for (const u of createdUrls) URL.revokeObjectURL(u);

    // -------------------------------------------------------------------------
    // 2. Large CodeMirror Recovery (~520,000 characters: 2,000 lines x ~260 chars)
    // -------------------------------------------------------------------------
    const lineCount = 2_000;
    const lines = Array.from({ length: lineCount }, (_, i) => {
      const indent = i % 3 === 0 ? "    " : i % 3 === 1 ? "\t" : "";
      if (i === 0) return `${indent}def large_cm_start_0(): # begin`;
      if (i === lineCount - 1)
        return `${indent}return "LARGE_CM_500K_EXACT_END_MARKER"`;
      return `${indent}row_${String(i).padStart(5, "0")} = "${"z".repeat(245)}"`;
    });
    const expectedCode = lines.join("\n");

    const container = document.getElementById("turns");
    container.innerHTML = `<article data-testid="conversation-turn-1">
      <div data-message-author-role="assistant" data-message-id="cm-500k">
        <div class="cm-editor">
          <div class="cm-scroller" style="height:240px;overflow-y:auto;overflow-anchor:none">
            <div class="cm-content"></div>
          </div>
        </div>
      </div>
    </article>`;
    const scroller = container.querySelector(".cm-scroller");
    const content = container.querySelector(".cm-content");
    const windowSize = 30;
    const lineH = 20;

    function renderCm() {
      const first = Math.max(
        0,
        Math.min(
          lines.length - windowSize,
          Math.floor(scroller.scrollTop / lineH),
        ),
      );
      const mounted = lines.slice(first, first + windowSize);
      const f = document.createDocumentFragment();
      if (first > 0) {
        const g = document.createElement("div");
        g.className = "cm-gap";
        g.style.height = `${first * lineH}px`;
        f.append(g);
      }
      mounted.forEach((txt, idx) => {
        const el = document.createElement("div");
        el.className = "cm-line";
        el.dataset.lineNumber = String(first + idx + 1);
        el.style.cssText = `height:${lineH}px;overflow:hidden;white-space:pre`;
        el.textContent = txt;
        f.append(el);
      });
      const trailing = lines.length - first - mounted.length;
      if (trailing > 0) {
        const g = document.createElement("div");
        g.className = "cm-gap";
        g.style.height = `${trailing * lineH}px`;
        f.append(g);
      }
      content.replaceChildren(f);
    }
    const nativeScrollTo = scroller.scrollTo.bind(scroller);
    scroller.scrollTo = (opts) => {
      nativeScrollTo(opts);
      renderCm();
    };
    renderCm();

    const cmBlocks = [];
    const tCm = performance.now();
    const resCm = await captureDynamicChatGPT(document, {
      limits: { sampleMs: 20, waitMs: 1_000, timeMs: 120_000 },
      async onPersistBlock({ block }) {
        cmBlocks.push(block);
      },
    });
    const cmMs = Math.round(performance.now() - tCm);
    const codeBlock = cmBlocks[0]?.children?.find((c) => c.type === "code");

    return {
      raster100MiB: {
        singlePngBytes: singleBytes,
        underCount,
        underPersistedCount,
        underPersistedMiB: Number(
          (underPersistedBytes / (1024 * 1024)).toFixed(2),
        ),
        underMs,
        underDiagnostics: resUnder.diagnostics,
        underRetainedBlobs: resUnder.traversalMetrics.finalRetainedBlobs,
        overCount,
        overPersistedCount,
        overPersistedMiB: Number(
          (overPersistedBytes / (1024 * 1024)).toFixed(2),
        ),
        overCoverage: resOver.coverage,
        overDiagnostics: resOver.diagnostics,
        overRetainedBlobs: resOver.traversalMetrics.finalRetainedBlobs,
      },
      codeMirror500k: {
        durationMs: cmMs,
        expectedLength: expectedCode.length,
        actualLength: codeBlock?.value?.length ?? 0,
        exactMatch: codeBlock?.value === expectedCode,
        endsWithMarker: Boolean(
          codeBlock?.value?.endsWith('return "LARGE_CM_500K_EXACT_END_MARKER"'),
        ),
        coverage: resCm.coverage,
        diagnostics: resCm.diagnostics,
        restoredTop: scroller.scrollTop,
      },
    };
  });

  const mem = sampleProcessMemoryMiB();
  const jsHeapMiB = await sampleJsHeapMiB(cdp);
  console.log(
    "FINAL_ACC_BOUNDARIES:",
    JSON.stringify({
      ...boundary,
      nodeRssMiB: mem.nodeRssMiB,
      chromiumWorkingSetMiB: mem.chromiumWorkingSetMiB,
      rendererJsHeapMiB: jsHeapMiB,
    }),
  );

  // 100 MiB boundary assertions
  expect(boundary.raster100MiB.singlePngBytes).toBeGreaterThan(2 * 1024 * 1024);
  expect(boundary.raster100MiB.singlePngBytes).toBeLessThan(5 * 1024 * 1024);
  expect(boundary.raster100MiB.underPersistedCount).toBe(
    boundary.raster100MiB.underCount,
  );
  expect(boundary.raster100MiB.underPersistedMiB).toBeGreaterThan(85);
  expect(boundary.raster100MiB.underPersistedMiB).toBeLessThanOrEqual(100);
  expect(boundary.raster100MiB.underDiagnostics).toEqual([]);
  expect(boundary.raster100MiB.underRetainedBlobs).toBe(0);

  expect(boundary.raster100MiB.overCoverage).toBe("incomplete");
  expect(boundary.raster100MiB.overPersistedMiB).toBeLessThanOrEqual(100);
  expect(
    boundary.raster100MiB.overDiagnostics.some(
      (d) => d.code === "asset-total-limit",
    ),
  ).toBe(true);
  expect(boundary.raster100MiB.overRetainedBlobs).toBe(0);

  // Large ~520k-char CodeMirror assertions
  expect(boundary.codeMirror500k.expectedLength).toBeGreaterThan(500_000);
  expect(boundary.codeMirror500k.exactMatch).toBe(true);
  expect(boundary.codeMirror500k.endsWithMarker).toBe(true);
  expect(boundary.codeMirror500k.diagnostics).toEqual([]);
  expect(boundary.codeMirror500k.restoredTop).toBe(0);
});
