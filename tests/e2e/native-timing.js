import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";

// Attach to an isolated, normally scheduled browser without Playwright's focus overrides.
export async function usingNativeTiming(profile, build, use) {
  const child = spawn(
    chromium.executablePath(),
    [
      "--remote-debugging-port=0",
      "--user-data-dir=" + profile,
      "--disable-extensions-except=" + build,
      "--load-extension=" + build,
      "--no-first-run",
      "--no-default-browser-check",
      // Prevent OS-level desktop window occlusion from marking the active Chromium tab "hidden"
      // while preserving genuine background-tab visibility and timer throttling.
      "--disable-features=CalculateNativeWinOcclusion",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  let spawnError;
  const exited = new Promise((resolve) => {
    child.once("exit", resolve);
    child.once("error", (error) => {
      spawnError = error;
      resolve();
    });
  });
  let browser;
  try {
    let endpoint = "";
    await expect
      .poll(
        async () => {
          if (spawnError) throw spawnError;
          const portFile = await readFile(
            path.join(profile, "DevToolsActivePort"),
            "utf8",
          ).catch(() => "");
          const [port, wsPath] = portFile.trim().split(/\r?\n/u);
          endpoint = port && wsPath ? "ws://127.0.0.1:" + port + wsPath : "";
          return endpoint;
        },
        { timeout: 30_000 },
      )
      .toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\//u);
    browser = await chromium.connectOverCDP(endpoint, {
      noDefaults: true,
    });
    await use(browser.contexts()[0]);
  } finally {
    if (browser) {
      const session = await browser.newBrowserCDPSession().catch(() => null);
      await session?.send("Browser.close").catch(() => {});
      await browser.close();
    }
    const fallback = setTimeout(() => child.kill(), 5_000);
    try {
      if (!browser) child.kill();
      await exited;
    } finally {
      clearTimeout(fallback);
    }
  }
}
