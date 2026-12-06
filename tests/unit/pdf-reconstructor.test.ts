import { expect, test } from "vitest";
import oracle from "../../experiments/poc-04-07/oracle.json";
import { UDM_SCHEMA_VERSION, createDocumentReader } from "../../src/document";
import type { Block, DocumentSnapshot } from "../../src/document";
import {
  normalizePdfPrintOptions,
  reconstructDocumentToPrintHtml,
  sanitizePresentationMathML,
} from "../../src/exporters/pdf";

function makeSnapshot(
  blocks: Block[],
  overrides: Partial<DocumentSnapshot> = {},
): DocumentSnapshot {
  return {
    header: {
      schemaVersion: UDM_SCHEMA_VERSION,
      id: "123e4567-e89b-42d3-a456-426614174511",
      metadata: {
        title: "PDF Export <Test>",
        lang: "en",
        dir: "ltr",
        capturedAt: "2026-12-06T12:00:00.000Z",
      },
      source: {
        adapterId: "chatgpt",
        safeUrl: "https://chatgpt.com/c/pdf-test-1",
        scope: "entire",
      },
      coverage: "unknown",
      stopReason: "unproven-edge",
    },
    blocks,
    assets: [],
    diagnostics: [],
    ...overrides,
  };
}

test("M4-01-AC-01/02: reconstructs all UDM structures, 16-case Unicode corpus, native lang/dir, spans, and code whitespace without mutating UDM", async () => {
  let order = 0;
  const p = (sourceId?: string) => ({
    sourceOrder: order++,
    ...(sourceId ? { sourceId } : {}),
  });

  const snapshot = makeSnapshot([
    {
      id: "m-user",
      provenance: p("u-1"),
      type: "conversation-message",
      role: "user",
      sourceTimestamp: "2026-12-06T11:50:00Z",
      children: [
        {
          id: "h-1",
          provenance: p(),
          type: "heading",
          level: 2,
          children: [{ type: "text", value: "Overview" }],
        },
        {
          id: "p-1",
          provenance: p(),
          type: "paragraph",
          lang: "te",
          dir: "ltr",
          children: [
            { type: "text", value: "Bold ", marks: ["bold"] },
            { type: "text", value: "Italic ", marks: ["italic"] },
            { type: "text", value: "Under ", marks: ["underline"] },
            { type: "text", value: "Strike ", marks: ["strike"] },
            { type: "text", value: "2", marks: ["sup"] },
            { type: "text", value: "i", marks: ["sub"] },
            { type: "text", value: " " },
            { type: "text", value: "مرحبا", lang: "ar", dir: "auto" },
            { type: "break" },
            {
              type: "link",
              href: "https://example.org/spec",
              children: [{ type: "text", value: "Spec" }],
            },
            { type: "text", value: " " },
            {
              type: "citation",
              label: "[1]",
              href: "https://example.org/cite",
            },
          ],
        },
      ],
    },
    {
      id: "m-asst",
      provenance: p("a-1"),
      type: "conversation-message",
      role: "assistant",
      children: [
        {
          id: "code-1",
          provenance: p(),
          type: "code",
          language: "typescript",
          value: "  function keep(x: number) {\n\treturn x + 1;  \n  }\n",
        },
        {
          id: "list-1",
          provenance: p(),
          type: "list",
          ordered: true,
          start: 3,
          items: [
            [
              {
                id: "li-1",
                provenance: p(),
                type: "paragraph",
                children: [{ type: "text", value: "Item three" }],
              },
            ],
          ],
        },
        {
          id: "tbl-1",
          provenance: p(),
          type: "table",
          caption: [{ type: "text", value: "Summary table" }],
          rows: [
            [
              {
                header: true,
                colSpan: 2,
                children: [
                  {
                    id: "tc-1",
                    provenance: p(),
                    type: "paragraph",
                    children: [{ type: "text", value: "Merged header" }],
                  },
                ],
              },
            ],
          ],
        },
        ...(oracle.unicode as { id: string; text: string }[]).map(
          (entry): Block => ({
            id: `u-${entry.id}`,
            provenance: p(),
            type: "paragraph",
            children: [{ type: "text", value: entry.text }],
          }),
        ),
      ],
    },
  ]);

  const before = JSON.stringify(snapshot);
  const res = await reconstructDocumentToPrintHtml(
    createDocumentReader(snapshot),
    { paperSize: "Letter", orientation: "landscape", marginMm: 20 },
  );

  // UDM immutable
  expect(JSON.stringify(snapshot)).toBe(before);
  expect(res.options).toEqual({
    paperSize: "Letter",
    orientation: "landscape",
    marginMm: 20,
    includeMetadataHeader: true,
  });
  expect(res.css).toContain("size: Letter landscape;");
  expect(res.css).toContain("margin: 20mm;");

  // Native lang/dir preserved without synthetic bidi injection
  expect(res.html).toContain('lang="te" dir="ltr"');
  expect(res.html).toContain('<span lang="ar" dir="auto">مرحبا</span>');
  expect(/[\u2066-\u2069\u202A-\u202E]/u.test(res.html)).toBe(false);

  // Exact formatting, spans, citations, links, and code whitespace
  expect(res.html).toContain("<strong>Bold </strong>");
  expect(res.html).toContain("<em>Italic </em>");
  expect(res.html).toContain("<u>Under </u>");
  expect(res.html).toContain("<del>Strike </del>");
  expect(res.html).toContain("<sup>2</sup>");
  expect(res.html).toContain("<sub>i</sub>");
  expect(res.html).toContain('start="3"');
  expect(res.html).toContain('<th colspan="2">');
  expect(res.html).toContain(
    "  function keep(x: number) {\n\treturn x + 1;  \n  }\n",
  );
  expect(res.html).toContain('href="https://example.org/spec"');
  expect(res.html).toContain('href="https://example.org/cite"');
  expect(res.html).toContain("Generated metadata (not part of source content)");
  expect(res.html).toContain("PDF Export &lt;Test&gt;");

  // All 16 Unicode oracle strings preserved verbatim
  for (const entry of oracle.unicode as { id: string; text: string }[]) {
    expect(res.html, entry.id).toContain(entry.text);
  }
});

test("M4-01-AC-03/04/09: enforces strict HTML escaping, URL/asset validation, MathML allowlist, and LaTeX fallback diagnostics", async () => {
  let order = 0;
  const p = () => ({ sourceOrder: order++ });

  const snapshot = makeSnapshot(
    [
      {
        id: "m-sec",
        provenance: p(),
        type: "conversation-message",
        role: "assistant",
        children: [
          {
            id: "p-xss",
            provenance: p(),
            type: "paragraph",
            children: [
              { type: "text", value: '<script>alert("xss")</script>' },
              {
                type: "link",
                href: "javascript:alert(1)",
                children: [{ type: "text", value: "Click me" }],
              },
              {
                type: "citation",
                label: "[bad]",
                href: "data:text/html,<script>1</script>",
              },
            ],
          },
          {
            id: "eq-safe-mml",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "mathml",
              originalMathml:
                '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><mfrac><mi>a</mi><mi>b</mi></mfrac></math>',
              displayMode: true,
            },
          },
          {
            id: "eq-unsafe-mml",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "mathml",
              originalMathml:
                '<math xmlns="http://www.w3.org/1998/Math/MathML"><mi onclick="alert(1)">x</mi><script>alert(2)</script></math>',
              displayMode: true,
            },
          },
          {
            id: "eq-latex-only",
            provenance: p(),
            type: "equation",
            math: {
              sourceKind: "latex",
              originalLatex: "\\int_0^1 x^2\\,dx = \\frac{1}{3}",
              displayMode: true,
            },
          },
          {
            id: "img-ok",
            provenance: p(),
            type: "image",
            assetId: "asset-png",
            alt: "Safe Chart",
            caption: [{ type: "text", value: "Figure 1" }],
          },
          {
            id: "img-remote-blocked",
            provenance: p(),
            type: "image",
            assetId: "asset-remote",
            alt: "Remote Blocked",
          },
          {
            id: "unsup-1",
            provenance: p(),
            type: "unsupported",
            reason: "Cross-origin image omitted.",
            inertText: "Alt: Architecture diagram",
          },
        ],
      },
    ],
    {
      assets: [
        {
          id: "asset-png",
          kind: "raster",
          mime: "image/png",
          bytes: 67,
          width: 100,
          height: 50,
        },
        {
          id: "asset-remote",
          kind: "raster",
          mime: "image/png",
          bytes: 67,
        },
      ],
    },
  );

  const defenseInDepthReader = {
    header: snapshot.header,
    assets: snapshot.assets,
    diagnostics: snapshot.diagnostics,
    styles: [],
    async *blocks() {
      for (const b of snapshot.blocks) yield b;
    },
    async getAsset() {
      return undefined;
    },
  };

  const res = await reconstructDocumentToPrintHtml(defenseInDepthReader, {
    resolveAssetSrc: (id) => {
      if (id === "asset-png") return "blob:chrome-extension://abc123/img-1";
      if (id === "asset-remote") return "https://evil.example/leak.png";
      return undefined;
    },
  });

  // Hostile markup strictly escaped; zero raw <script> or onclick or javascript:
  expect(res.html).not.toContain("<script>");
  expect(res.html).toContain(
    "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;",
  );
  expect(res.html).not.toContain("javascript:alert");
  expect(res.html).not.toContain("<mi onclick=");
  expect(res.html).toContain("&lt;mi onclick=&quot;alert(1)&quot;&gt;");
  expect(res.html).not.toContain("https://evil.example/leak.png");

  // Safe MathML preserved; unsafe MathML rejected; LaTeX-only fallback preserved + diagnosed
  expect(res.html).toContain("<mfrac><mi>a</mi><mi>b</mi></mfrac>");
  expect(res.html).toContain("\\int_0^1 x^2\\,dx = \\frac{1}{3}");
  expect(res.html).toContain('src="blob:chrome-extension://abc123/img-1"');
  expect(res.html).toContain('alt="Safe Chart"');
  expect(res.html).toContain("Figure 1");
  expect(res.html).toContain("Unavailable image: Remote Blocked");
  expect(res.html).toContain("Alt: Architecture diagram");
  expect(res.referencedAssetIds).toEqual(["asset-png"]);

  const codes = res.diagnostics.map((d) => d.code);
  expect(codes).toContain("pdf-unsafe-link");
  expect(codes).toContain("pdf-unsafe-mathml");
  expect(codes).toContain("pdf-latex-fallback");
  expect(codes).toContain("pdf-asset-unavailable");
  expect(codes).toContain("pdf-unsupported-block");

  // Options clamp bounds safely
  expect(normalizePdfPrintOptions({ marginMm: 999 }).marginMm).toBe(40);
  expect(normalizePdfPrintOptions({ marginMm: -5 }).marginMm).toBe(5);
  expect(
    sanitizePresentationMathML(
      '<math xmlns="http://www.w3.org/1998/Math/MathML"><annotation-xml><svg onload="alert(1)"/></annotation-xml></math>',
    ),
  ).toBeNull();
});
