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
        expect(
          await page
            .locator("img")
            .evaluateAll((images) =>
              images.every((img) => img.complete && img.naturalWidth === 1),
            ),
        ).toBe(true);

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
          ).toBe(4);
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
  expect(bounded.html).toContain('width="10em" height="10em"');
  expect(bounded.html).toContain(String.raw`\rule{1000em}{1000em}`);

  const rendered = renderPdfHtml(unsafeMathDoc);
  expect(rendered.renderDiagnostics).toContain(
    "unsafe-mml: rejected-unsafe-mathml",
  );
  expect(rendered.html).not.toContain("<script>");
  expect(rendered.html).toContain(
    'data-math-diagnostic="unsafe-mathml-rejected"',
  );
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
