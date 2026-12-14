import { defineConfig } from "@playwright/test";

process.env.PLAYWRIGHT_BROWSERS_PATH = "D:/DevCache/Playwright";

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.spec.js",
  workers: 1,
  timeout: 90000,
  retries: 0,
});
