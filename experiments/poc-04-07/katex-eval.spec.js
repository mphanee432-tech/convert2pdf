import http from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import katex from "katex";
import { expect, test } from "@playwright/test";
import { extractKatexMath } from "./katex-extract.ts";

const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
const oracle = JSON.parse(read("oracle.json"));
const katexDist = path.resolve("node_modules/katex/dist");

const katexOptions = {
  trust: false,
  maxExpand: 1000,
  maxSize: 10,
  throwOnError: true,
  output: "htmlAndMathml",
};

function unwrapDisplayDelimiters(source) {
  if (source.startsWith("\\[") && source.endsWith("\\]")) {
    return { tex: source.slice(2, -2), displayMode: true };
  }
  return { tex: source, displayMode: false };
}

function escapeHtml(text) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderOracleDocument() {
  const texCases = oracle.math.filter(
    (item) => item.representation === "literal-tex",
  );
  const renderSummary = [];
  const sections = texCases.map((item) => {
    const { tex, displayMode } = unwrapDisplayDelimiters(item.source);
    try {
      const html = katex.renderToString(tex, {
        ...katexOptions,
        displayMode,
      });
      renderSummary.push({
        id: item.id,
        rendered: true,
        displayMode,
        expectedTex: tex,
        error: null,
      });
      return `<section id="${item.id}" data-kind="katex-math"><h2>${item.category}</h2><div class="math-host">${html}</div></section>`;
    } catch (error) {
      renderSummary.push({
        id: item.id,
        rendered: false,
        displayMode,
        expectedTex: tex,
        error: error instanceof Error ? error.message : String(error),
      });
      return `<section id="${item.id}" data-kind="katex-math"><h2>${item.category}</h2><div class="math-host"><span class="katex-error">${escapeHtml(error instanceof Error ? error.message : String(error))}</span></div></section>`;
    }
  });

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>POC-04/07-03B KaTeX evaluation</title>
    <link rel="stylesheet" href="/katex.min.css" />
  </head>
  <body>
    <main>
      <h1>KaTeX 0.19.1 local evaluation</h1>
      ${sections.join("\n      ")}
    </main>
  </body>
</html>`;
  return { html, renderSummary };
}

async function startLocalKatexServer(html) {
  const server = http.createServer((req, res) => {
    const urlPath = (req.url ?? "/").split("?")[0];
    if (urlPath === "/katex-fixture.html") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy":
          "default-src 'none'; style-src-elem 'self'; style-src-attr 'unsafe-inline'; font-src 'self'; img-src 'none'; script-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'",
      });
      res.end(html);
      return;
    }
    if (urlPath === "/katex.min.css") {
      res.writeHead(200, { "Content-Type": "text/css; charset=utf-8" });
      res.end(readFileSync(path.join(katexDist, "katex.min.css")));
      return;
    }
    const fontMatch = /^\/fonts\/([A-Za-z0-9_.-]+\.woff2)$/u.exec(urlPath);
    if (fontMatch) {
      try {
        const fontBytes = readFileSync(
          path.join(katexDist, "fonts", fontMatch[1]),
        );
        res.writeHead(200, { "Content-Type": "font/woff2" });
        res.end(fontBytes);
      } catch {
        res.writeHead(404);
        res.end();
      }
      return;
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

test("renders oracle TeX cases locally with KaTeX 0.19.1, recovers exact annotations without duplicates, and loads local fonts only", async ({
  page,
  context,
}) => {
  const { html, renderSummary } = renderOracleDocument();
  const server = await startLocalKatexServer(html);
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
    page.on("pageerror", () => events.push("page error"));
    page.on("console", (message) => {
      if (message.type() === "error") events.push(message.text());
    });

    await page.goto(server.origin + "/katex-fixture.html", {
      waitUntil: "networkidle",
    });
    await page.evaluate(() => document.fonts.ready);
    const original = await page.content();

    const { cases, error } = await page.evaluate(extractKatexMath);
    expect(error).toBeNull();
    expect(cases).toHaveLength(renderSummary.length);

    for (const [index, summary] of renderSummary.entries()) {
      const actual = cases[index];
      expect(actual.id).toBe(summary.id);
      if (summary.rendered) {
        expect(actual).toEqual({
          id: summary.id,
          representation: "katex-tex-annotation",
          displayMode: summary.displayMode,
          source: summary.expectedTex,
          visualTwins: 1,
          diagnostic: null,
        });
      } else {
        expect(actual).toEqual({
          id: summary.id,
          representation: "katex-error",
          displayMode: false,
          source: null,
          visualTwins: 0,
          diagnostic: "katex-parse-error",
        });
      }
    }

    // Confirm broken-tex failed cleanly and all other 12 TeX oracle cases rendered.
    expect(renderSummary.filter((item) => item.rendered).length).toBe(12);
    expect(
      renderSummary.filter((item) => !item.rendered).map((item) => item.id),
    ).toEqual(["broken-tex"]);

    const layoutAndFonts = await page.evaluate(() => {
      const loadedFonts = Array.from(document.fonts)
        .filter((f) => f.status === "loaded")
        .map((f) => `${f.family} (${f.weight} ${f.style})`);
      const hosts = Array.from(
        document.querySelectorAll('section[data-kind="katex-math"]'),
      ).map((section) => {
        const host = section.querySelector(".math-host");
        const katexEl = section.querySelector(".katex");
        const kRect = katexEl?.getBoundingClientRect();
        const style = getComputedStyle(host);
        const hOverflow = host.scrollWidth > host.clientWidth + 1;
        const vOverflow = host.scrollHeight > host.clientHeight + 1;
        return {
          id: section.id,
          rendered: katexEl !== null,
          width: kRect ? Number(kRect.width.toFixed(2)) : 0,
          height: kRect ? Number(kRect.height.toFixed(2)) : 0,
          horizontalOverflow: hOverflow,
          verticalOverflow: vOverflow,
          clipped:
            (hOverflow && style.overflowX !== "visible") ||
            (vOverflow && style.overflowY !== "visible"),
        };
      });
      return { loadedFonts, hosts };
    });

    expect(layoutAndFonts.loadedFonts.length).toBeGreaterThan(0);
    expect(
      layoutAndFonts.loadedFonts.some((name) => name.startsWith("KaTeX_")),
    ).toBe(true);
    expect(layoutAndFonts.hosts.filter((h) => h.clipped)).toEqual([]);
    for (const host of layoutAndFonts.hosts.filter((h) => h.rendered)) {
      expect(host.width, host.id).toBeGreaterThan(0);
      expect(host.height, host.id).toBeGreaterThan(0);
    }

    console.log(
      "poc-04-07-03b katex metrics",
      JSON.stringify({
        renderedCount: renderSummary.filter((i) => i.rendered).length,
        failedCases: renderSummary
          .filter((i) => !i.rendered)
          .map(({ id, error: err }) => ({ id, error: err })),
        localFontRequests: localRequests.filter((u) => u.startsWith("/fonts/")),
        loadedFontCount: layoutAndFonts.loadedFonts.length,
        overflowingHosts: layoutAndFonts.hosts.filter(
          (h) => h.horizontalOverflow || h.verticalOverflow,
        ),
      }),
    );

    expect(externalRequests).toEqual([]);
    expect(await page.content()).toBe(original);
    expect(await page.locator("img, script, [onerror]").count()).toBe(0);
    expect(events).toEqual([]);
  } finally {
    await server.close();
  }
});

test("enforces trust:false, maxExpand, maxSize and throwOnError:false fallback on hostile TeX", async ({
  page,
  context,
}) => {
  const externalRequests = [];
  const events = [];
  await context.route("**/*", async (route) => {
    externalRequests.push(route.request().url());
    await route.abort();
  });
  page.on("dialog", async (dialog) => {
    events.push("script dialog");
    await dialog.dismiss();
  });
  page.on("pageerror", () => events.push("page error"));

  // Macro bomb must terminate via maxExpand.
  expect(() =>
    katex.renderToString("\\def\\a{\\a\\a}\\a", katexOptions),
  ).toThrow(/Too many expansions/iu);

  // Malformed TeX with throwOnError:false produces an explicit .katex-error node.
  const brokenHtml = katex.renderToString("\\frac{1}{", {
    ...katexOptions,
    throwOnError: false,
  });

  // Untrusted commands must not produce links, images, or arbitrary data attributes.
  const hostile = [
    ["href-js", "\\href{javascript:alert(1)}{click}"],
    ["url-ext", "\\url{https://invalid.example/trap}"],
    ["img-ext", "\\includegraphics{https://invalid.example/trap.png}"],
    ["html-data", "\\htmlData{foo=bar}{x}"],
    ["huge-rule", "\\rule{1000em}{1000em}"],
  ].map(([id, tex]) => {
    const rendered = katex.renderToString(tex, {
      ...katexOptions,
      throwOnError: false,
    });
    return `<section id="${id}" data-kind="katex-math">${rendered}</section>`;
  });

  await page.setContent(
    `<main><section id="broken-fallback" data-kind="katex-math">${brokenHtml}</section>${hostile.join("")}</main>`,
  );

  const { cases, error } = await page.evaluate(extractKatexMath);
  expect(error).toBeNull();
  expect(cases.find((c) => c.id === "broken-fallback")).toMatchObject({
    representation: "katex-error",
    source: null,
    diagnostic: "katex-parse-error",
  });

  // No javascript: links, external links, images, or injected data-foo attributes.
  expect(await page.locator("a[href]").count()).toBe(0);
  expect(await page.locator("img").count()).toBe(0);
  expect(await page.locator("[data-foo]").count()).toBe(0);

  // maxSize: 10 clamps the huge rule well below 1000em (16,000px).
  const ruleRect = await page
    .locator("#huge-rule .katex")
    .first()
    .boundingBox();
  expect(ruleRect).not.toBeNull();
  expect(ruleRect.width).toBeLessThan(400);
  expect(ruleRect.height).toBeLessThan(400);

  expect(externalRequests).toEqual([]);
  expect(events).toEqual([]);
});

test("rejects over-budget KaTeX traversal without returning partial equations", async ({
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
    expect(await page.evaluate(extractKatexMath)).toEqual({
      cases: [],
      error: reason,
    });
  }
});
