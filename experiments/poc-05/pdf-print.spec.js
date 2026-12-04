import os from "node:os";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { chromium, expect, test } from "@playwright/test";
import { buildFidelityDocument } from "./fixtures.ts";
import { parsePdfDocument } from "./pdf-udm.ts";
import { renderPdfHtml } from "./render-html.ts";
import {
  buildExtension,
  extensionName,
  extensionPath,
  pageName,
  pngBytes,
  variants,
} from "./build-extension.mjs";

const oracle = JSON.parse(
  readFileSync(new URL("../poc-04-07/oracle.json", import.meta.url), "utf8"),
);

// Structural PDF inspection using only built-in Node Buffer parsing (no external PDF deps).
function inspectPdfBuffer(pdfBuffer) {
  const latin1 = pdfBuffer.toString("latin1");
  const hasHeader = latin1.startsWith("%PDF-1.");
  const hasEof = latin1.trimEnd().endsWith("%%EOF");
  const pageMatches = latin1.match(/\/Type\s*\/Page\b/gu) ?? [];
  const mediaBoxMatch =
    /\/MediaBox\s*\[\s*0\s+0\s+([0-9.]+)\s+([0-9.]+)\s*\]/u.exec(latin1);
  const widthPt = mediaBoxMatch ? Number(mediaBoxMatch[1]) : null;
  const heightPt = mediaBoxMatch ? Number(mediaBoxMatch[2]) : null;
  const hasFonts = /\/Type\s*\/Font\b/u.test(latin1);
  const hasToUnicode = /\/ToUnicode\b/u.test(latin1);
  return {
    bytes: pdfBuffer.length,
    hasHeader,
    hasEof,
    pageCount: pageMatches.length,
    widthPt,
    heightPt,
    hasFonts,
    hasToUnicode,
  };
}

function visitBlocks(blocks) {
  return blocks.flatMap((block) => [
    block,
    ...visitBlocks(
      block.type === "list"
        ? block.items.flat()
        : block.type === "table"
          ? block.rows.flat().flatMap((cell) => cell.children)
          : [],
    ),
  ]);
}

test("prints the isolated MV3 fixture and verifies source and PDF structure", async () => {
  const documents = await buildExtension();
  const profile = await mkdtemp(path.join(os.tmpdir(), "poc-05-chromium-"));
  try {
    const context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      chromiumSandbox: true,
      timeout: 45000,
      args: [
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`,
      ],
    });
    try {
      const page = await context.newPage();
      await page.goto("chrome://extensions/");
      const item = page
        .locator("extensions-item")
        .filter({ hasText: extensionName });
      await expect(item).toHaveCount(1);
      const id = await item.getAttribute("id");
      expect(id).toMatch(/^[a-p]{32}$/);
      const origin = `chrome-extension://${id}/`;
      const unexpectedRequests = [];
      await context.route("**/*", async (route) => {
        if (route.request().url().startsWith(origin)) await route.continue();
        else {
          unexpectedRequests.push(route.request().url());
          await route.abort();
        }
      });
      const errors = [];
      const styles = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (event) => {
        if (event.type() === "error") errors.push(event.text());
      });
      page.on("dialog", async (dialog) => {
        errors.push(dialog.type());
        await dialog.dismiss();
      });
      await page.emulateMedia({ media: "print" });

      const evidenceDir = process.env.POC05_PDF_EVIDENCE;
      if (evidenceDir) await mkdir(evidenceDir, { recursive: true });
      const metrics = [];
      for (const variant of variants) {
        const name = pageName(variant);
        await page.goto(origin + name);
        await page.evaluate(() => document.fonts.ready);
        const blocks = visitBlocks(
          parsePdfDocument(documents[variant.fixture]).blocks,
        );
        expect(
          await page
            .locator("[data-source-block]")
            .evaluateAll((elements) => elements.map((element) => element.id)),
        ).toEqual(blocks.map((block) => block.id));
        expect(
          await page.locator("script, [onerror], iframe, object").count(),
        ).toBe(0);
        const images = blocks.filter((block) => block.type === "image");
        expect(pngBytes.readUInt32BE(16)).toBe(320);
        expect(pngBytes.readUInt32BE(20)).toBe(240);
        await expect(page.locator("img")).toHaveCount(images.length);
        for (const image of images) {
          const figure = page.locator(`figure#${image.id}`);
          const raster = figure.locator("img");
          await expect(figure.locator("figcaption")).toHaveText(image.alt);
          await expect(raster).toHaveAttribute("alt", image.alt);
          await expect(raster).toHaveAttribute("src", image.assetPath);
          await expect(raster).toHaveAttribute("width", "320");
          await expect(raster).toHaveAttribute("height", "240");
          const decoded = await raster.evaluate(async (element) => {
            await element.decode();
            const box = element.getBoundingClientRect();
            return {
              width: element.naturalWidth,
              height: element.naturalHeight,
              ratio: box.width / box.height,
            };
          });
          expect(decoded.width).toBe(320);
          expect(decoded.height).toBe(240);
          expect(decoded.ratio).toBeCloseTo(4 / 3, 2);
        }

        const report = JSON.parse(
          readFileSync(
            path.join(
              extensionPath,
              name.replace(".html", ".diagnostics.json"),
            ),
            "utf8",
          ),
        );
        expect(report.udmDiagnostics).toEqual(
          documents[variant.fixture].diagnostics,
        );
        expect(report.renderDiagnostics).toEqual(
          variant.fixture === "fidelity"
            ? ["math-oversized-rule: math-size-clamped"]
            : [],
        );
        if (variant.fixture === "mixed") {
          const table = page.locator("#mp-sec-9-table > table");
          await expect(table.locator(":scope > thead > tr")).toHaveCount(1);
          await expect(table.locator(":scope > tbody > tr")).toHaveCount(6);
        }
        if (variant.fixture === "fidelity") {
          for (const entry of oracle.unicode) {
            const block = blocks.find(({ id }) => id === `unicode-${entry.id}`);
            expect(block.children[0].value).toBe(entry.text);
            const text = await page
              .locator(`#unicode-${entry.id}`)
              .textContent();
            expect(Array.from(text, (char) => char.codePointAt(0))).toEqual(
              entry.codePoints,
            );
          }
          const inlineWhitespace = "const  x =\t1;";
          const inlineCode = blocks
            .find(({ id }) => id === "intro-p")
            .children.find(({ type }) => type === "inline-code");
          expect(inlineCode.value).toBe(inlineWhitespace);
          const inline = page.locator("#intro-p code");
          expect(await inline.textContent()).toBe(inlineWhitespace);
          await expect(inline).toHaveCSS("white-space", "break-spaces");
          await expect(inline).toHaveCSS("overflow-wrap", "anywhere");
          await expect(
            page.locator("#math-oversized-rule [data-math-diagnostic]"),
          ).toHaveAttribute("data-math-diagnostic", "math-size-clamped");
          await expect(page.locator("#math-oversized-rule math")).toHaveCount(
            0,
          );
          const whitespace =
            "  function keepWhitespace(x: number) {\n\treturn x + 1;  \n  }\n";
          expect(blocks.find(({ id }) => id === "code-whitespace").value).toBe(
            whitespace,
          );
          expect(
            await page.locator("#code-whitespace code").textContent(),
          ).toBe(whitespace);
          expect(await page.locator("main [data-math-kind] math").count()).toBe(
            14,
          );
          expect(
            await page.locator("main [data-math-diagnostic]").count(),
          ).toBe(5);
          for (const block of blocks.filter(
            ({ type }) => type === "equation",
          )) {
            expect(
              await page
                .locator(`#${block.id} [data-math-source]`)
                .getAttribute("data-math-source"),
            ).toBe(block.source);
          }
          await expect(page.locator("#unicode-arabic")).toHaveCSS(
            "direction",
            "rtl",
          );
          await expect(page.locator("#unicode-mixed-bidi")).toHaveCSS(
            "direction",
            "rtl",
          );
          await expect(
            page.locator("#table-standard [colspan]"),
          ).toHaveAttribute("colspan", "2");
          await expect(
            page.locator("#table-standard [rowspan]"),
          ).toHaveAttribute("rowspan", "2");
        }
        styles.push(
          ...(await page
            .locator("main .pdf-table-wrap, main pre, main math, main img")
            .evaluateAll((elements) => {
              const pageWidth = document.documentElement.clientWidth;
              return elements
                .filter((el) => {
                  const rect = el.getBoundingClientRect();
                  return (
                    rect.right > pageWidth + 1 ||
                    el.scrollWidth > el.clientWidth + 1
                  );
                })
                .map((el) => el.closest("[data-source-block]")?.id);
            })),
        );
        const start = performance.now();
        const buffer = await page.pdf({
          preferCSSPageSize: true,
          printBackground: true,
          ...(evidenceDir && {
            path: path.join(evidenceDir, name.replace(".html", ".pdf")),
          }),
        });
        const elapsedMs = Math.round(performance.now() - start);
        const info = inspectPdfBuffer(buffer);
        expect(info).toMatchObject({
          hasHeader: true,
          hasEof: true,
          hasFonts: true,
          hasToUnicode: true,
        });
        expect(info.pageCount).toBeGreaterThan(
          variant.fixture === "fidelity" ? 0 : 2,
        );
        expect(Math.abs(info.widthPt - variant.width)).toBeLessThanOrEqual(2);
        expect(Math.abs(info.heightPt - variant.height)).toBeLessThanOrEqual(2);
        const count = (type) =>
          blocks.filter((block) => block.type === type).length;
        metrics.push({
          name,
          blocks: blocks.length,
          equations:
            count("equation") +
            (await page.locator(".pdf-paragraph [data-math-kind]").count()),
          diagnostics: count("unsupported"),
          tables: count("table"),
          code: count("code"),
          images: count("image"),
          imageAssetBytes: count("image") ? pngBytes.length : 0,
          elapsedMs,
          ...info,
        });
      }
      console.log(
        JSON.stringify({
          browser: await page.evaluate(() => navigator.userAgent),
          os: os.release(),
          node: process.version,
          metrics,
          overflow: styles,
        }),
      );
      expect(styles).toEqual([]);
      expect(unexpectedRequests).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 4 });
  }
});

test("rejects invalid UDM payloads, unsafe URLs, and unsafe MathML", () => {
  const valid = buildFidelityDocument();
  expect(() => parsePdfDocument(valid)).not.toThrow();

  // Rejects wrong schema version.
  expect(() =>
    parsePdfDocument({
      ...valid,
      header: { ...valid.header, schemaVersion: "poc-99/1" },
    }),
  ).toThrow();

  // Rejects javascript: link.
  expect(() =>
    parsePdfDocument({
      ...valid,
      blocks: [
        {
          id: "bad-link",
          provenance: { sourceOrder: 0 },
          type: "paragraph",
          children: [
            {
              type: "link",
              href: "javascript:alert(1)",
              children: [{ type: "text", value: "x" }],
            },
          ],
        },
      ],
    }),
  ).toThrow();

  // Rejects external image URL.
  expect(() =>
    parsePdfDocument({
      ...valid,
      blocks: [
        {
          id: "bad-img",
          provenance: { sourceOrder: 0 },
          type: "image",
          assetPath: "https://invalid.example/pic.png",
          alt: "x",
          width: 10,
          height: 10,
        },
      ],
    }),
  ).toThrow();

  // Unsafe MathML is rejected during rendering without emitting active markup.
  const unsafeMathDoc = {
    ...valid,
    blocks: [
      {
        id: "unsafe-mml",
        provenance: { sourceOrder: 0 },
        type: "equation",
        sourceKind: "mathml",
        source:
          '<math xmlns="http://www.w3.org/1998/Math/MathML"><script>alert(1)</script></math>',
        displayMode: true,
      },
    ],
  };
  const texBlock = {
    ...unsafeMathDoc.blocks[0],
    sourceKind: "latex",
    source: String.raw`\href{https://invalid.example/math}{x}`,
  };
  const unsafeTex = renderPdfHtml({ ...valid, blocks: [texBlock] });
  expect(unsafeTex.renderDiagnostics).toEqual([
    "unsafe-mml: unsafe-tex-rejected",
  ]);
  expect(unsafeTex.html).not.toContain('href="https://invalid.example/math"');

  const bounded = renderPdfHtml({
    ...valid,
    blocks: [{ ...texBlock, source: String.raw`\rule{1000em}{1000em}` }],
  });
  expect(bounded.renderDiagnostics).toEqual(["unsafe-mml: math-size-clamped"]);
  expect(bounded.html).not.toContain("<mspace");
  for (const size of [2, 10]) {
    const normal = renderPdfHtml({
      ...valid,
      blocks: [{ ...texBlock, source: `\\rule{${size}em}{1em}` }],
    });
    expect(normal.html).toContain(`width="${size}em" height="1em"`);
    expect(normal.renderDiagnostics).toEqual([]);
  }
  expect(bounded.html).toContain(String.raw`\rule{1000em}{1000em}`);

  const rendered = renderPdfHtml(unsafeMathDoc);
  expect(rendered.renderDiagnostics).toContain(
    "unsafe-mml: unsafe-mathml-rejected",
  );
  expect(rendered.html).not.toContain("<script>");
  expect(rendered.html).toContain(
    'data-math-diagnostic="unsafe-mathml-rejected"',
  );
});

test("rejects balanced malformed MathML with inert source and preserves valid operands", () => {
  const doc = buildFidelityDocument();
  const equation = doc.blocks.find(
    ({ type, sourceKind }) => type === "equation" && sourceKind === "mathml",
  );
  const root = (body) =>
    `<math xmlns="http://www.w3.org/1998/Math/MathML">${body}</math>`;
  const operand = "<mi>x</mi>";
  for (const [tag, arity] of [
    ["mfrac", 2],
    ["mroot", 2],
    ["msup", 2],
    ["msub", 2],
    ["msubsup", 3],
  ]) {
    for (const count of [arity - 1, arity, arity + 1]) {
      const source = root(`<${tag}>${operand.repeat(count)}</${tag}>`);
      const result = renderPdfHtml({
        ...doc,
        blocks: [{ ...equation, source }],
      });
      expect(result.renderDiagnostics).toEqual(
        count === arity ? [] : [`${equation.id}: malformed-mathml-rejected`],
      );
      expect(result.html.includes(source)).toBe(count === arity);
      if (count !== arity) expect(result.html).toContain(`&lt;${tag}&gt;`);
    }
  }
  const nested = renderPdfHtml({
    ...doc,
    blocks: [{ ...equation, source: root("<mi><mn>1</mn></mi>") }],
  });
  expect(nested.renderDiagnostics).toEqual([
    `${equation.id}: malformed-mathml-rejected`,
  ]);
});

test("retains a crossing rowspan and leaves row headers in the body", () => {
  const doc = buildFidelityDocument();
  const table = doc.blocks.find(({ id }) => id === "table-standard");
  table.rows[1][0].header = true;
  const bodyHeader = renderPdfHtml({ ...doc, blocks: [table] });
  expect(bodyHeader.html).toMatch(/<\/thead><tbody>\s*<tr><th rowspan="2">/u);
  table.rows[0][0].rowSpan = 2;
  const crossing = renderPdfHtml({ ...doc, blocks: [table] });
  expect(crossing.html).not.toContain("<thead>");
  expect(crossing.html).toContain('<th colspan="2" rowspan="2">');
  expect(crossing.renderDiagnostics).toEqual([
    "table-standard: table-header-rowspan-crosses-body",
  ]);
});

test("built MV3 manifests stay within the approved permission baseline", async () => {
  await buildExtension();
  const manifest = JSON.parse(
    readFileSync(path.resolve(".output/chrome-mv3/manifest.json"), "utf8"),
  );
  expect(manifest.manifest_version).toBe(3);
  expect(manifest.permissions).toEqual(["activeTab", "scripting"]);
  expect(manifest.host_permissions).toBeUndefined();
  expect(manifest.optional_permissions).toBeUndefined();
  expect(manifest.optional_host_permissions).toBeUndefined();
  expect(manifest.content_security_policy).toBeUndefined();
  const experiment = JSON.parse(
    readFileSync(path.join(extensionPath, "manifest.json"), "utf8"),
  );
  for (const key of [
    "permissions",
    "host_permissions",
    "optional_permissions",
    "optional_host_permissions",
    "background",
    "content_scripts",
  ]) {
    expect(experiment).not.toHaveProperty(key);
  }
  expect(experiment.content_security_policy.extension_pages).not.toContain(
    "unsafe-inline",
  );
});

test("enforces aggregate PDF UDM limits at inclusive boundaries", () => {
  const { header } = buildFidelityDocument();
  const origin = (order) => ({
    id: `block-${order}`,
    provenance: { sourceOrder: order },
  });
  const document = (blocks) => ({ header, blocks, diagnostics: [] });
  const list = (items) => ({
    ...origin(0),
    type: "list",
    ordered: false,
    start: 1,
    items,
  });
  // The bound counts each JSON value and each object key as one node.
  function size(value) {
    if (Array.isArray(value))
      return 1 + value.reduce((total, child) => total + size(child), 0);
    if (value !== null && typeof value === "object")
      return (
        1 +
        Object.values(value).reduce(
          (total, child) => total + 1 + size(child),
          0,
        )
      );
    return 1;
  }
  function nodeDocument(limit) {
    const item = (order, count) => [
      {
        ...origin(order),
        type: "paragraph",
        children: Array.from({ length: count }, () => ({
          type: "text",
          value: "",
        })),
      },
    ];
    const items = Array.from({ length: 6 }, (_, i) => item(i + 1, 1900));
    const result = document([list(items)]);
    const remaining = limit - size(result) - size(item(7, 0));
    items.push(item(7, Math.floor(remaining / 5)));
    while (size(result) < limit) items.push([]);
    expect(size(result)).toBe(limit);
    return result;
  }

  function depthDocument(depth) {
    const nested = depth % 2 === 0;
    // Text value is at depth 5 at the root, or 8 inside one list item.
    let inline = { type: "text", value: "deep" };
    for (let level = nested ? 8 : 5; level < depth; level += 2)
      inline = { type: "mark", mark: "bold", children: [inline] };
    const paragraph = {
      ...origin(1),
      type: "paragraph",
      children: [inline],
    };
    return document(nested ? [list([[paragraph]])] : [paragraph]);
  }

  function characterDocument(limit) {
    const blocks = Array.from({ length: 9 }, (_, i) => ({
      ...origin(i + 1),
      type: "code",
      value: "",
    }));
    const result = document([list([blocks])]);
    let characters =
      limit -
      [...JSON.stringify(result).matchAll(/"([^"]*)"/gu)].reduce(
        (total, [, text]) => total + text.length,
        0,
      );
    for (const block of blocks) {
      block.value = "x".repeat(Math.min(characters, 90_000));
      characters -= block.value.length;
    }
    expect(characters).toBe(0);
    return result;
  }

  for (const [make, limit, diagnostic] of [
    [nodeDocument, 60_000, "validation limits"],
    [depthDocument, 120, "validation limits"],
    [characterDocument, 800_000, "character limits"],
  ]) {
    expect(() => parsePdfDocument(make(limit - 1))).not.toThrow();
    expect(() => parsePdfDocument(make(limit))).not.toThrow();
    expect(() => parsePdfDocument(make(limit + 1))).toThrow(diagnostic);
  }
});

test("rejects duplicate nested IDs and decreasing or equal source orders", () => {
  const duplicate = buildFidelityDocument();
  duplicate.blocks[2].items[0][0].id = duplicate.blocks[0].id;
  expect(() => parsePdfDocument(duplicate)).toThrow("Duplicate block id");

  for (const order of [0, 1]) {
    const invalid = buildFidelityDocument();
    invalid.blocks[2].provenance.sourceOrder = order;
    expect(() => parsePdfDocument(invalid)).toThrow(
      "Non-monotonic block provenance order",
    );
  }
  expect(() => parsePdfDocument(buildFidelityDocument())).not.toThrow();
});
