import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import App from "../../entrypoints/popup/App";

test("shows the PDF-first ChatGPT workflow ahead of developer fixtures with accessible controls", () => {
  const markup = renderToStaticMarkup(<App />);
  expect(markup).toContain("<h1>GPT to PDF</h1>");
  expect(markup).toContain('aria-label="ChatGPT PDF export"');
  expect(markup).toContain('aria-label="Capture scope"');
  expect(markup).toContain("POC-01 localhost fixture");
  expect(markup).toContain(
    '<button type="button">Capture fixture and download Markdown</button>',
  );
  expect(markup).toContain('role="status"');
  expect(markup).toContain('aria-label="Strict mode"');
  expect(markup).not.toMatch(/<a\b/u);
  expect(markup).not.toContain('type="text"');
  expect(markup.indexOf('aria-label="ChatGPT PDF export"')).toBeLessThan(
    markup.indexOf('aria-label="Developer fixtures"'),
  );
});
