import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import App from "../../entrypoints/popup/App";

test("describes the unavailable workflow without offering an action", () => {
  const markup = renderToStaticMarkup(<App />);
  expect(markup).toContain("<h1>GPT to PDF</h1>");
  expect(markup).toContain("Capture and export are not available yet.");
  expect(markup).not.toMatch(/<(button|input|a)\b/);
});
