import { defineConfig } from "@playwright/test";
process.env.PLAYWRIGHT_BROWSERS_PATH = "D:/DevCache/Playwright";
export default defineConfig({
  testDir: "./tests/e2e",
  // Retire obsolete M0 POC popup-button E2E specs while preserving historical source (Option A).
  testIgnore: ["**/conversation.spec.js"],
  grepInvert:
    /the installed toolbar action grants access and requests a local Markdown download$/,
  workers: 1,
  timeout: 90000,
  retries: 0,
});
