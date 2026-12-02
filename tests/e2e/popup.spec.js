import { chromium, expect, test } from "@playwright/test";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import path from "node:path";
const build = path.resolve(".output/chrome-mv3");

test("production manifest exposes only a local MV3 popup", async () => {
  const manifest = JSON.parse(
    await readFile(path.join(build, "manifest.json"), "utf8"),
  );
  expect(manifest.manifest_version).toBe(3);
  expect(manifest.name).toBe("GPT to PDF");
  expect(manifest.action.default_popup).toBe("popup.html");
  for (const key of [
    "permissions",
    "host_permissions",
    "optional_permissions",
    "optional_host_permissions",
    "content_scripts",
    "background",
    "externally_connectable",
    "content_security_policy",
  ]) {
    expect(manifest).not.toHaveProperty(key);
  }
});

test("installed popup renders in an isolated bundled Chromium profile", async () => {
  const profiles = "D:/DevCache/Playwright/gpt-to-pdf-profiles";
  await mkdir(profiles, { recursive: true });
  const profile = await mkdtemp(path.join(profiles, "init-"));
  try {
    const context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      timeout: 45000,
      chromiumSandbox: true,
      args: [
        `--disable-extensions-except=${build}`,
        `--load-extension=${build}`,
      ],
    });
    try {
      const page = await context.newPage();
      await page.goto("chrome://extensions/");
      const item = page
        .locator("extensions-item")
        .filter({ hasText: "GPT to PDF" });
      await expect(item).toHaveCount(1);
      const id = await item.getAttribute("id");
      expect(id).toMatch(/^[a-p]{32}$/);
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`chrome-extension://${id}/popup.html`);
      await expect(
        page.getByRole("heading", { name: "GPT to PDF" }),
      ).toBeVisible();
      await expect(
        page.getByText("Capture and export are not available yet."),
      ).toBeVisible();
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 4 });
  }
});
