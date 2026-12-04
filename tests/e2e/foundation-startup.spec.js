import { chromium, expect, test } from "@playwright/test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";

const build = path.resolve(".output/chrome-mv3");
const profileRoot = "D:/DevCache/Playwright/gpt-to-pdf-profiles";

test("browser startup sweeps expired sessions and retains eligible finalized jobs", async () => {
  await mkdir(profileRoot, { recursive: true });
  const profile = await mkdtemp(path.join(profileRoot, "foundation-startup-"));
  const launch = () =>
    chromium.launchPersistentContext(profile, {
      channel: "chromium",
      timeout: 45_000,
      chromiumSandbox: true,
      args: [
        `--disable-extensions-except=${build}`,
        `--load-extension=${build}`,
      ],
    });
  const getWorker = async (context) =>
    context
      .serviceWorkers()
      .find((worker) => worker.url().endsWith("/background.js")) ??
    context.waitForEvent("serviceworker", {
      predicate: (worker) => worker.url().endsWith("/background.js"),
      timeout: 15_000,
    });
  let context;
  try {
    context = await launch();
    const first = await getWorker(context);
    await expect
      .poll(() =>
        first.evaluate(async () =>
          (await indexedDB.databases()).some(
            ({ name }) => name === "gpt-to-pdf-storage",
          ),
        ),
      )
      .toBe(true);
    await first.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open("gpt-to-pdf-storage");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        const tx = db.transaction(["sessions", "jobs"], "readwrite");
        const committed = new Promise((resolve, reject) => {
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
        });
        const now = Date.now();
        for (const [sessionId, updatedAt] of [
          ["expired-at-startup", now - 24 * 60 * 60 * 1000],
          ["eligible-at-startup", now],
        ]) {
          tx.objectStore("sessions").add({
            sessionId,
            ownerId: chrome.runtime.id,
            state: "active",
            createdAt: updatedAt,
            updatedAt,
          });
          tx.objectStore("jobs").add({
            sessionId,
            jobId: "startup-job",
            documentId: crypto.randomUUID(),
            captureState: "ready",
            createdAt: updatedAt,
            updatedAt,
          });
        }
        await committed;
      } finally {
        db.close();
      }
    });
    const readDecisions = (worker) =>
      worker.evaluate(async () => {
        const db = await new Promise((resolve, reject) => {
          const req = indexedDB.open("gpt-to-pdf-storage");
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        try {
          const tx = db.transaction(["sessions", "jobs"]);
          const counts = [
            tx.objectStore("sessions").count("expired-at-startup"),
            tx
              .objectStore("jobs")
              .index("bySession")
              .count("expired-at-startup"),
            tx.objectStore("sessions").count("eligible-at-startup"),
            tx
              .objectStore("jobs")
              .index("bySession")
              .count("eligible-at-startup"),
          ];
          return await Promise.all(
            counts.map(
              (req) =>
                new Promise((resolve, reject) => {
                  req.onsuccess = () => resolve(req.result);
                  req.onerror = () => reject(req.error);
                }),
            ),
          );
        } finally {
          db.close();
        }
      });
    expect(await readDecisions(first)).toEqual([1, 1, 1, 1]);
    await context.close();

    context = await launch();
    const second = await getWorker(context);
    expect(second.url()).toBe(first.url());
    await expect.poll(() => readDecisions(second)).toEqual([0, 0, 1, 1]);
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 4 });
  }
});
