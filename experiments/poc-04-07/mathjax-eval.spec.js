import http from "node:http";
import { createRequire } from "node:module";
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { extractMathJaxMath } from "./mathjax-extract.ts";

const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
const oracle = JSON.parse(read("oracle.json"));

const mathjaxDir = realpathSync(path.resolve("node_modules/mathjax"));
const mathjaxRequire = createRequire(path.join(mathjaxDir, "package.json"));
const newcmDir = path.dirname(
  mathjaxRequire.resolve("@mathjax/mathjax-newcm-font/package.json"),
);

function escapeHtml(text) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function wrapTeX(source) {
  if (source.startsWith("\\[") && source.endsWith("\\]")) {
    return { markup: escapeHtml(source), displayMode: true };
  }
  return { markup: `\\(${escapeHtml(source)}\\)`, displayMode: false };
}

function buildOracleHtml() {
  const sections = [];
  const expected = [];
  for (const item of oracle.math) {
    if (item.representation === "literal-tex") {
      const { markup, displayMode } = wrapTeX(item.source);
      sections.push(
        `<section id="${item.id}" data-kind="mathjax-math"><h2>${item.category}</h2><div class="math-host">${markup}</div></section>`,
      );
      expected.push({
        id: item.id,
        kind: item.id === "broken-tex" ? "unrendered" : "tex",
        displayMode,
        source: item.source,
      });
    } else if (
      item.representation === "literal-mathml" &&
      item.expectedDisposition === "preserve"
    ) {
      sections.push(
        `<section id="${item.id}" data-kind="mathjax-math"><h2>${item.category}</h2><div class="math-host">${item.source}</div></section>`,
      );
      expected.push({
        id: item.id,
        kind: "mathml",
        displayMode: false,
        source: item.source,
      });
    } else if (item.id === "missing") {
      sections.push(
        `<section id="${item.id}" data-kind="mathjax-math"><h2>${item.category}</h2><div class="math-host">[visual equation; original source unavailable]</div></section>`,
      );
      expected.push({
        id: item.id,
        kind: "missing",
        displayMode: false,
        source: null,
      });
    }
  }
  // Add an independent repeated equation to verify order and distinct retention.
  sections.push(
    `<section id="repeat-inline" data-kind="mathjax-math"><h2>repeated-inline</h2><div class="math-host">\\(${escapeHtml("x^2 + y_1")}\\)</div></section>`,
  );
  expected.push({
    id: "repeat-inline",
    kind: "tex",
    displayMode: false,
    source: "x^2 + y_1",
  });

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>POC-04/07-03C MathJax 4 evaluation</title>
    <script src="/mathjax-config.js"></script>
    <script src="/mathjax/tex-mml-chtml.js"></script>
  </head>
  <body>
    <main>
      <h1>MathJax 4.1.3 local CHTML evaluation</h1>
      ${sections.join("\n      ")}
    </main>
  </body>
</html>`;
  return { html, expected };
}

const mathjaxConfigScript = `window.MathJax = {
  loader: {
    paths: {
      mathjax: "/mathjax",
      "mathjax-newcm": "/mathjax-newcm"
    },
    load: ["ui/safe"]
  },
  tex: {
    inlineMath: [["\\\\(", "\\\\)"]],
    displayMath: [["\\\\[", "\\\\]"]],
    maxMacros: 1000,
    maxBuffer: 5120
  },
  chtml: {
    fontURL: "/mathjax-newcm/chtml/woff2"
  },
  options: {
    enableMenu: false,
    enableExplorer: false,
    enableSpeech: false,
    enableBraille: false,
    enableEnrichment: false,
    enableAssistiveMml: true,
    menuOptions: {
      settings: {
        enrich: false,
        assistiveMml: true
      }
    },
    safeOptions: {
      allow: {
        URLs: "none",
        classes: "safe",
        cssIDs: "safe",
        styles: "safe"
      }
    }
  }
};`;

function contentType(filePath) {
  if (filePath.endsWith(".js") || filePath.endsWith(".mjs"))
    return "application/javascript; charset=utf-8";
  if (filePath.endsWith(".woff2")) return "font/woff2";
  if (filePath.endsWith(".css")) return "text/css; charset=utf-8";
  return "application/octet-stream";
}

function resolveUnder(rootDir, relativePath) {
  const safeRel = relativePath.replace(/^\/+/u, "");
  const resolved = path.resolve(rootDir, safeRel);
  if (!resolved.startsWith(rootDir + path.sep)) return null;
  return resolved;
}

async function startLocalMathJaxServer(pages) {
  const server = http.createServer((req, res) => {
    const urlPath = (req.url ?? "/").split("?")[0];
    if (Object.hasOwn(pages, urlPath)) {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        // Isolated test-only CSP: script-src stays 'self', while MathJax CHTML injects <style> and inline styles.
        "Content-Security-Policy":
          "default-src 'none'; script-src 'self'; style-src-elem 'self' 'unsafe-inline'; style-src-attr 'unsafe-inline'; font-src 'self'; img-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'",
      });
      res.end(pages[urlPath]);
      return;
    }
    if (urlPath === "/mathjax-config.js") {
      res.writeHead(200, {
        "Content-Type": "application/javascript; charset=utf-8",
      });
      res.end(mathjaxConfigScript);
      return;
    }
    let filePath = null;
    if (urlPath.startsWith("/mathjax/")) {
      filePath = resolveUnder(mathjaxDir, urlPath.slice("/mathjax/".length));
    } else if (urlPath.startsWith("/mathjax-newcm/")) {
      filePath = resolveUnder(
        newcmDir,
        urlPath.slice("/mathjax-newcm/".length),
      );
    }
    if (filePath) {
      try {
        const bytes = readFileSync(filePath);
        res.writeHead(200, { "Content-Type": contentType(filePath) });
        res.end(bytes);
        return;
      } catch {
        // Fall through to 404.
      }
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const origin = `http://127.0.0.1:${address.port}`;
  return {
    origin,
    close: () =>
      new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}

test("renders MathJax 4.1.3 CHTML locally, suppresses visual/assistive duplicates, and reports MathML-only TeX recovery honestly", async ({
  page,
  context,
}) => {
  const { html, expected } = buildOracleHtml();
  const server = await startLocalMathJaxServer({
    "/mathjax-fixture.html": html,
  });
  const localRequests = [];
  const externalRequests = [];
  const events = [];

  try {
    await context.route("**/*", async (route) => {
      const url = route.request().url();
      if (url.startsWith(server.origin + "/")) {
        localRequests.push(url.slice(server.origin.length));
        await route.continue();
      } else {
        externalRequests.push(url);
        await route.abort();
      }
    });
    page.on("dialog", async (dialog) => {
      events.push("script dialog");
      await dialog.dismiss();
    });
    page.on("pageerror", (err) => events.push("pageerror: " + err.message));
    page.on("console", (message) => {
      if (message.type() === "error") events.push("console: " + message.text());
    });

    await page.goto(server.origin + "/mathjax-fixture.html", {
      waitUntil: "networkidle",
    });
    await page.evaluate(async () => {
      await window.MathJax.startup.promise;
      await document.fonts.ready;
    });

    const original = await page.content();
    const { cases, error } = await page.evaluate(extractMathJaxMath);
    expect(error).toBeNull();
    expect(cases).toHaveLength(expected.length);
    expect(cases.map((c) => c.id)).toEqual(expected.map((e) => e.id));

    for (const [index, exp] of expected.entries()) {
      const actual = cases[index];
      if (exp.kind === "missing" || exp.kind === "unrendered") {
        expect(actual).toEqual({
          id: exp.id,
          representation: "none",
          displayMode: false,
          source: null,
          visualTwins: 0,
          diagnostic: "source-unavailable",
        });
      } else if (exp.kind === "error") {
        expect(actual).toEqual({
          id: exp.id,
          representation: "mathjax-error",
          displayMode: false,
          source: null,
          visualTwins: 1,
          diagnostic: "mathjax-tex-error",
        });
      } else if (exp.kind === "mathml") {
        expect(actual.representation).toBe("mathjax-assistive-mathml");
        expect(actual.visualTwins).toBe(1);
        expect(actual.diagnostic).toBe("tex-source-unavailable-mathml-only");
        const sameTree = await page.evaluate(
          ([serialized, reference]) => {
            const parse = (xml) =>
              new DOMParser().parseFromString(xml, "application/xml")
                .documentElement;
            const tree = parse(serialized);
            return (
              tree.localName === "math" &&
              tree
                .querySelector("mfrac")
                ?.isEqualNode(parse(reference).querySelector("mfrac")) === true
            );
          },
          [actual.source, exp.source],
        );
        expect(sameTree).toBe(true);
      } else {
        // MathJax 4 CHTML does not expose original TeX <annotation> in DOM by default.
        expect(actual.representation, exp.id).toBe("mathjax-assistive-mathml");
        expect(actual.displayMode, exp.id).toBe(exp.displayMode);
        expect(actual.visualTwins, exp.id).toBe(1);
        expect(actual.diagnostic, exp.id).toBe(
          "tex-source-unavailable-mathml-only",
        );
        expect(actual.source, exp.id).toContain(
          'xmlns="http://www.w3.org/1998/Math/MathML"',
        );
      }
    }

    const layoutAndFonts = await page.evaluate(() => {
      const loadedFonts = Array.from(document.fonts)
        .filter((f) => f.status === "loaded")
        .map((f) => `${f.family} (${f.weight} ${f.style})`);
      const hosts = Array.from(
        document.querySelectorAll('section[data-kind="mathjax-math"]'),
      ).map((section) => {
        const host = section.querySelector(".math-host");
        const mjx = section.querySelector("mjx-container");
        const r = mjx?.getBoundingClientRect();
        const style = getComputedStyle(host);
        const hOverflow = host.scrollWidth > host.clientWidth + 1;
        const vOverflow = host.scrollHeight > host.clientHeight + 1;
        return {
          id: section.id,
          rendered: mjx !== null,
          width: r ? Number(r.width.toFixed(2)) : 0,
          height: r ? Number(r.height.toFixed(2)) : 0,
          horizontalOverflow: hOverflow,
          verticalOverflow: vOverflow,
          clipped:
            (hOverflow && style.overflowX !== "visible") ||
            (vOverflow && style.overflowY !== "visible"),
        };
      });
      return { loadedFonts, hosts };
    });

    expect(layoutAndFonts.hosts.filter((h) => h.clipped)).toEqual([]);
    for (const host of layoutAndFonts.hosts.filter((h) => h.rendered)) {
      expect(host.width, host.id).toBeGreaterThan(0);
      expect(host.height, host.id).toBeGreaterThan(0);
    }

    console.log(
      "poc-04-07-03c mathjax metrics",
      JSON.stringify({
        totalCases: cases.length,
        assistiveMathmlCount: cases.filter(
          (c) => c.representation === "mathjax-assistive-mathml",
        ).length,
        texAnnotationCount: cases.filter(
          (c) => c.representation === "mathjax-tex-annotation",
        ).length,
        errorCount: cases.filter((c) => c.representation === "mathjax-error")
          .length,
        missingCount: cases.filter((c) => c.representation === "none").length,
        localFontRequests: localRequests.filter((u) => u.endsWith(".woff2")),
        loadedFontCount: layoutAndFonts.loadedFonts.length,
        overflowingHosts: layoutAndFonts.hosts.filter(
          (h) => h.horizontalOverflow || h.verticalOverflow,
        ),
      }),
    );

    expect(externalRequests).toEqual([]);
    expect(await page.content()).toBe(original);
    expect(await page.locator("img, [onerror]").count()).toBe(0);
    expect(events).toEqual([]);
  } finally {
    await server.close();
  }
});

test("enforces ui/safe, maxMacros, maxBuffer and zero external requests on hostile TeX", async ({
  page,
  context,
}) => {
  const hostileCases = [
    ["macro-bomb", "\\(\\def\\a{\\a\\a}\\a\\)"],
    ["href-js", "\\(\\href{javascript:alert(1)}{click}\\)"],
    ["url-ext", "\\(\\url{https://invalid.example/trap}\\)"],
    ["require-ext", "\\(\\require{https://invalid.example/evil.js}x\\)"],
    ["huge-rule", "\\(\\rule{1000em}{1000em}\\)"],
  ];
  const hostileHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>POC-04/07-03C hostile MathJax</title>
    <script src="/mathjax-config.js"></script>
    <script src="/mathjax/tex-mml-chtml.js"></script>
  </head>
  <body>
    <main>
      ${hostileCases.map(([id, tex]) => `<section id="${id}" data-kind="mathjax-math"><div class="math-host">${tex}</div></section>`).join("\n      ")}
    </main>
  </body>
</html>`;

  const server = await startLocalMathJaxServer({
    "/hostile.html": hostileHtml,
  });
  const externalRequests = [];
  const events = [];

  try {
    await context.route("**/*", async (route) => {
      const url = route.request().url();
      if (url.startsWith(server.origin + "/")) {
        await route.continue();
      } else {
        externalRequests.push(url);
        await route.abort();
      }
    });
    page.on("dialog", async (dialog) => {
      events.push("script dialog");
      await dialog.dismiss();
    });
    page.on("pageerror", (err) => events.push("pageerror: " + err.message));

    await page.goto(server.origin + "/hostile.html", {
      waitUntil: "networkidle",
    });
    await page.evaluate(() => window.MathJax.startup.promise);

    const { cases, error } = await page.evaluate(extractMathJaxMath);
    expect(error).toBeNull();
    expect(cases.find((c) => c.id === "macro-bomb")).toMatchObject({
      representation: "mathjax-error",
      source: null,
      diagnostic: "mathjax-tex-error",
    });

    // No active javascript: links, external links, or images.
    expect(await page.locator('a[href^="javascript:"]').count()).toBe(0);
    expect(await page.locator('a[href^="http"]').count()).toBe(0);
    expect(await page.locator("img").count()).toBe(0);

    // Confirmed finding: MathJax 4 ui/safe does NOT clamp \rule{1000em}{1000em} (unlike KaTeX maxSize).
    const ruleRect = await page
      .locator("#huge-rule mjx-container")
      .first()
      .boundingBox();
    expect(ruleRect).not.toBeNull();
    console.log(
      "poc-04-07-03c hostile rule finding",
      JSON.stringify({
        width: Number(ruleRect.width.toFixed(2)),
        height: Number(ruleRect.height.toFixed(2)),
      }),
    );
    expect(ruleRect.width).toBeGreaterThan(1000);

    expect(externalRequests).toEqual([]);
    expect(events).toEqual([]);
  } finally {
    await server.close();
  }
});

test("rejects over-budget MathJax traversal without returning partial equations", async ({
  page,
}) => {
  for (const [html, reason] of [
    ["<i></i>".repeat(16384), "node-limit"],
    ["a".repeat(262145), "size-limit"],
    [
      `<i ${Array.from({ length: 33 }, (_, i) => `a${i}`).join(" ")}></i>`,
      "attribute-limit",
    ],
  ]) {
    await page.setContent(html);
    expect(await page.evaluate(extractMathJaxMath)).toEqual({
      cases: [],
      error: reason,
    });
  }
});
