import katex from "katex";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import {
  ChunkTransferAssembler,
  encodeChunkToSegments,
} from "../../src/application/chunk-transfer";
import { createDocumentReader } from "../../src/document";
import { serializeDocumentToMarkdown } from "../../src/exporters/markdown";
import { reconstructDocumentToPrintHtml } from "../../src/exporters/pdf";

test.use({ launchOptions: { chromiumSandbox: true } });

const origin = "https://chatgpt.com";
const conversation = origin + "/g/g-p-math/c/poly-budget-fixture";
const entryUrl = origin + "/fixture-math-budget.js";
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

test("Math fidelity: preserves 120 dense KaTeX equations (inline, display, and tables) beyond previous .katex-html budget cliff through ADR 076, PDF, and Markdown while keeping semantic math-limit enforcement", async ({
  page,
}) => {
  const eqParts = [];
  for (let i = 1; i <= 115; i++) {
    const tex = `P_{${i}}(x) = \\frac{x^2 - ${i * i}}{x - ${i}} + \\sqrt{x^2 + ${i}}`;
    const rendered = katex.renderToString(tex, {
      displayMode: i % 2 === 0,
      throwOnError: true,
    });
    eqParts.push(`<p>Step ${i}: ${rendered}</p>`);
  }
  const tableRows = Array.from({ length: 5 }, (_, i) => {
    const tex = `r_{${i + 1}} = \\frac{${i + 1}}{2}`;
    return `<tr><td>Q${i + 1}</td><td>${katex.renderToString(tex, { displayMode: false, throwOnError: true })}</td></tr>`;
  }).join("");

  const html = `<!doctype html>
  <html lang="en">
    <head><meta charset="utf-8"><title>Polynomials Questions Answers</title></head>
    <body>
      <main>
        <article data-testid="conversation-turn-1">
          <div data-message-author-role="user" data-message-id="u1">
            <p>Give 20 polynomial questions with worked solutions.</p>
          </div>
        </article>
        <article data-testid="conversation-turn-2">
          <div data-message-author-role="assistant" data-message-id="a1">
            <h3>Worked Solutions</h3>
            ${eqParts.join("\n")}
            <table><thead><tr><th>Q</th><th>Root</th></tr></thead><tbody>${tableRows}</tbody></table>
          </div>
        </article>
      </main>
    </body>
  </html>`;

  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url === conversation) {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: html,
      });
    }
    if (url === entryUrl) {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: bundle,
      });
    }
    return route.abort();
  });

  await page.goto(conversation, { waitUntil: "load" });
  const captured = await page.evaluate(async (modUrl) => {
    const { captureChatGPTDocument } = await import(modUrl);
    return captureChatGPTDocument(document);
  }, entryUrl);

  expect(captured.snapshot).not.toBeNull();
  expect(captured.diagnostics.some((d) => d.code === "math-limit")).toBe(false);
  expect(captured.snapshot.blocks).toHaveLength(2);

  // Verify ADR 076 segmented chunk transfer preserves the dense math block losslessly
  const assistantBlock = captured.snapshot.blocks[1];
  const chunk = { chunkIndex: 1, blocks: [assistantBlock] };
  const encoded = await encodeChunkToSegments({
    sessionId: "sess-math-1",
    jobId: "job-math-1",
    documentId: captured.snapshot.header.id,
    sequence: 1,
    chunk,
  });
  expect(encoded.ok).toBe(true);
  if (encoded.ok) {
    const assembler = new ChunkTransferAssembler();
    let rebuilt;
    for (const seg of encoded.segments) {
      const step = await assembler.receive(seg);
      expect(step.ok).toBe(true);
      if (step.ok && step.complete) rebuilt = step.chunk;
    }
    expect(rebuilt).toEqual(chunk);
  }

  // Verify PDF & Markdown export have ZERO [Unavailable equation] placeholders
  const reader = createDocumentReader(captured.snapshot);
  const pdfOut = await reconstructDocumentToPrintHtml(reader);
  expect(pdfOut.html).not.toContain("[Unavailable equation]");
  expect(pdfOut.html).toContain("P_{1}(x)");
  expect(pdfOut.html).toContain("P_{115}(x)");
  expect(pdfOut.html).toContain("r_{5}");

  const mdOut = await serializeDocumentToMarkdown(reader);
  expect(mdOut.markdown).not.toContain("[Unavailable equation]");
  expect(mdOut.markdown).toContain("P_{1}(x)");
  expect(mdOut.markdown).toContain("P_{115}(x)");
  expect(mdOut.markdown).toContain("r_{5}");
});
