import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { chromium, expect, test } from "@playwright/test";
import { extensionName, extensionPath, policy } from "./build.mjs";

test("downloads one synthetic DOCX locally under MV3 CSP", async ({}, info) => {
  expect(
    JSON.parse(
      await readFile(path.join(extensionPath, "manifest.json"), "utf8"),
    ),
  ).toEqual({
    manifest_version: 3,
    name: extensionName,
    version: "0.0.1",
    content_security_policy: { extension_pages: policy },
  });
  const profile = await mkdtemp(path.join(os.tmpdir(), "poc-06-browser-"));
  try {
    const context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      chromiumSandbox: true,
      acceptDownloads: true,
      args: [
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`,
      ],
    });
    try {
      const page = await context.newPage();
      await page.goto("chrome://extensions/");
      const card = page
        .locator("extensions-item")
        .filter({ hasText: extensionName });
      await expect(card).toHaveCount(1);
      const id = await card.getAttribute("id");
      expect(id).toMatch(/^[a-p]{32}$/u);
      const origin = `chrome-extension://${id}/`;
      const requests = [];
      const errors = [];
      await context.route("**/*", (route) =>
        route.request().url().startsWith(origin)
          ? route.continue()
          : route.abort(),
      );
      context.on("request", (request) => requests.push(request.url()));
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      await page.goto(origin + "index.html");
      const pending = page.waitForEvent("download", { timeout: 15000 });
      await page
        .getByRole("button", { name: "Download synthetic DOCX" })
        .click();
      await expect(page.getByRole("status")).toHaveText("Download requested");
      const download = await pending;
      expect(download.suggestedFilename()).toBe("poc-06b-synthetic.docx");
      const directory = process.env.POC06_EVIDENCE ?? info.outputDir;
      await mkdir(directory, { recursive: true });
      const destination = path.join(directory, download.suggestedFilename());
      await download.saveAs(destination);
      expect(await download.failure()).toBeNull();
      const bytes = await readFile(destination);
      expect(bytes.subarray(0, 4).toString("hex")).toBe("504b0304");
      const evidence = JSON.parse(
        await page.locator("#evidence").textContent(),
      );
      expect(evidence.bytes).toBe(bytes.length);
      expect(evidence.math).toHaveLength(17);
      expect(
        evidence.math.some((item) => item.disposition === "native-omml"),
      ).toBe(true);
      await writeFile(
        path.join(directory, "generation.json"),
        JSON.stringify(evidence, null, 2),
      );
      expect(requests.some((url) => /synthetic-chart.*\.png$/u.test(url))).toBe(
        true,
      );
      expect(requests.every((url) => url.startsWith(origin))).toBe(true);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 4 });
  }
});
