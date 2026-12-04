import { chromium, expect, test } from "@playwright/test";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import path from "node:path";
const build = path.resolve(".output/chrome-mv3");

test("production manifest declares only activeTab and scripting for a local MV3 popup", async () => {
  const manifest = JSON.parse(
    await readFile(path.join(build, "manifest.json"), "utf8"),
  );
  expect(manifest.manifest_version).toBe(3);
  expect(manifest.name).toBe("GPT to PDF");
  expect(manifest.action.default_popup).toBe("popup.html");
  expect(manifest.permissions).toEqual(["activeTab", "scripting"]);
  expect(manifest.background.service_worker).toBe("background.js");
  for (const key of [
    "host_permissions",
    "optional_permissions",
    "optional_host_permissions",
    "content_scripts",
    "web_accessible_resources",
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
        page.getByText(
          "Capture is available for the POC-01 localhost fixture.",
        ),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Capture fixture and download Markdown" })
        .click();
      await expect(page.getByRole("status")).toHaveText(
        "Open the POC-01 localhost fixture before capturing.",
      );
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 4 });
  }
});
