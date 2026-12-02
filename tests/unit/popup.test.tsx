import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import App from "../../entrypoints/popup/App";

test("shows the fixture scope and a user-triggered export action", () => {
  const markup = renderToStaticMarkup(<App />);
  expect(markup).toContain("<h1>GPT to PDF</h1>");
  expect(markup).toContain("POC-01 localhost fixture");
  expect(markup).toContain(
    '<button type="button">Capture fixture and download Markdown</button>',
  );
  expect(markup).toContain('role="status"');
  expect(markup).not.toMatch(/<(input|a)\b/u);
});
