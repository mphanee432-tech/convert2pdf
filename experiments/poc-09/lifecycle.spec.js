import http from "node:http";
import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { chromium, expect, test } from "@playwright/test";
import { extensionName, extensionPath, policy } from "./build.mjs";

const CANARY = "CANARY_POC09_PRIVATE_98765";
const UNICODE_SAMPLE = "తెలుగు हिन्दी العربية 中文 e\u0301 é 👩‍💻 ♥️ 𝔸𝑥";
const CODE_SAMPLE = "  function keep() {\n\treturn 1;  \n  }\n";

async function startSyntheticSourceServer() {
  const server = http.createServer((req, res) => {
    const urlPath = (req.url ?? "/").split("?")[0];
    if (urlPath === "/source-a") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<!doctype html><html><body><h1>Source A</h1></body></html>");
      return;
    }
    if (urlPath === "/source-b") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<!doctype html><html><body><h1>Source B</h1></body></html>");
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}

test("validates native IndexedDB lifecycle, isolation, faults, expiry, privacy, offline export and manifests", async ({}, info) => {
  const freeMiB = Math.round(os.freemem() / (1024 * 1024));
  expect(
    freeMiB,
    "Available RAM must exceed conservative 384 MiB floor",
  ).toBeGreaterThanOrEqual(384);

  // LIFE-18: Audit built experimental and production manifests.
  const expManifest = JSON.parse(
    await readFile(path.join(extensionPath, "manifest.json"), "utf8"),
  );
  expect(expManifest).toEqual({
    manifest_version: 3,
    name: extensionName,
    version: "0.0.1",
    content_security_policy: { extension_pages: policy },
  });
  const prodManifest = JSON.parse(
    await readFile(path.resolve(".output/chrome-mv3/manifest.json"), "utf8"),
  );
  expect(prodManifest.manifest_version).toBe(3);
  expect(prodManifest.permissions).toEqual(["activeTab", "scripting"]);
  expect(prodManifest.host_permissions).toBeUndefined();
  expect(prodManifest.optional_permissions).toBeUndefined();

  const sourceServer = await startSyntheticSourceServer();
  const profile = await mkdtemp(path.join(os.tmpdir(), "poc-09-browser-"));
  const evidenceDir = path.join(info.outputDir, "downloads");
  await mkdir(evidenceDir, { recursive: true });

  const extensionRequests = [];
  const sourceRequests = [];
  const unauthorizedRequests = [];
  const errors = [];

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

      await context.route("**/*", (route) => {
        const url = route.request().url();
        if (url.startsWith(origin)) {
          extensionRequests.push(url);
          return route.continue();
        }
        if (url.startsWith(sourceServer.origin + "/")) {
          sourceRequests.push(url);
          return route.continue();
        }
        unauthorizedRequests.push(url);
        return route.abort();
      });
      page.on("dialog", async (dialog) => {
        errors.push("dialog:" + dialog.message());
        await dialog.dismiss();
      });
      page.on("pageerror", (error) =>
        errors.push("pageerror:" + error.message),
      );
      page.on("console", (message) => {
        if (message.type() === "error")
          errors.push("console:" + message.text());
      });

      await page.goto(origin + "index.html");
      await expect(page.getByRole("status")).toHaveText("Store ready");

      // LIFE-03, LIFE-04, LIFE-05, LIFE-06: Native IndexedDB, ordered chunks, binary asset SHA-256, session isolation, atomic duplicate rejection.
      const coreResult = await page.evaluate(
        async ({ canary, unicodeSample, codeSample }) => {
          const api = window.__poc09;
          const t0 = 1_700_000_000_000;

          await api.createSession({
            sessionId: "sess-alpha",
            jobId: "job-alpha-1",
            tabId: 101,
            ownerToken: "owner-alpha-token",
            now: t0,
          });
          await api.createSession({
            sessionId: "sess-beta",
            jobId: "job-beta-1",
            tabId: 102,
            ownerToken: "owner-beta-token",
            now: t0,
          });

          // Duplicate tab lock rejected.
          let lockError = null;
          try {
            await api.createSession({
              sessionId: "sess-dup-lock",
              jobId: "job-dup-1",
              tabId: 101,
              ownerToken: "owner-dup-token",
              now: t0,
            });
          } catch (e) {
            lockError = e.message;
          }

          await api.appendChunkAtomic({
            sessionId: "sess-alpha",
            jobId: "job-alpha-1",
            ownerToken: "owner-alpha-token",
            sequence: 0,
            blocks: [
              {
                id: "b0",
                provenance: { sourceOrder: 0 },
                type: "heading",
                level: 1,
                children: [
                  { type: "text", value: "Synthetic Title " + canary },
                ],
              },
              {
                id: "b1",
                provenance: { sourceOrder: 1 },
                type: "paragraph",
                children: [{ type: "text", value: unicodeSample }],
              },
            ],
            now: t0 + 10,
          });

          // Duplicate sequence 0 rejected; out-of-order sequence 5 rejected.
          let dupSeqError = null;
          try {
            await api.appendChunkAtomic({
              sessionId: "sess-alpha",
              jobId: "job-alpha-1",
              ownerToken: "owner-alpha-token",
              sequence: 0,
              blocks: [],
              now: t0 + 15,
            });
          } catch (e) {
            dupSeqError = e.message;
          }
          let oooSeqError = null;
          try {
            await api.appendChunkAtomic({
              sessionId: "sess-alpha",
              jobId: "job-alpha-1",
              ownerToken: "owner-alpha-token",
              sequence: 5,
              blocks: [],
              now: t0 + 16,
            });
          } catch (e) {
            oooSeqError = e.message;
          }

          // Cross-session isolation: sess-beta token cannot read, write, or delete sess-alpha.
          const isolationErrors = [];
          for (const op of [
            () => api.readSnapshotSummary("sess-alpha", "owner-beta-token"),
            () =>
              api.appendChunkAtomic({
                sessionId: "sess-alpha",
                jobId: "job-alpha-1",
                ownerToken: "owner-beta-token",
                sequence: 1,
                blocks: [],
                now: t0 + 20,
              }),
            () => api.cleanupSession("sess-alpha", "owner-beta-token"),
          ]) {
            try {
              await op();
            } catch (e) {
              isolationErrors.push(e.message);
            }
          }

          // Append chunk 1 with exact code whitespace & store local PNG asset.
          await api.appendChunkAtomic({
            sessionId: "sess-alpha",
            jobId: "job-alpha-1",
            ownerToken: "owner-alpha-token",
            sequence: 1,
            blocks: [
              {
                id: "b2",
                provenance: { sourceOrder: 2 },
                type: "code",
                value: codeSample,
              },
            ],
            now: t0 + 25,
          });
          const assetMeta = await api.storeLocalPngAsset({
            sessionId: "sess-alpha",
            ownerToken: "owner-alpha-token",
            assetId: "chart-1",
            now: t0 + 30,
          });

          // LIFE-09: Simulated QuotaExceededError rolls back atomically with zero partial commit.
          let quotaErrorName = null;
          try {
            await api.appendChunkAtomic({
              sessionId: "sess-alpha",
              jobId: "job-alpha-1",
              ownerToken: "owner-alpha-token",
              sequence: 2,
              blocks: [
                {
                  id: "b3",
                  provenance: { sourceOrder: 3 },
                  type: "paragraph",
                  children: [{ type: "text", value: "Should roll back" }],
                },
              ],
              now: t0 + 35,
              injectFault: "QuotaExceededError",
            });
          } catch (e) {
            quotaErrorName = e.name;
          }
          const diagAfterQuota = await api.getDiagnostics(
            "sess-alpha",
            "owner-alpha-token",
          );
          const snapBeforeFreeze = await api.readSnapshotSummary(
            "sess-alpha",
            "owner-alpha-token",
          );

          // LIFE-07: Freeze ready snapshot; further writes rejected.
          await api.finalizeSession({
            sessionId: "sess-alpha",
            ownerToken: "owner-alpha-token",
            now: t0 + 40,
          });
          let frozenWriteError = null;
          try {
            await api.appendChunkAtomic({
              sessionId: "sess-alpha",
              jobId: "job-alpha-1",
              ownerToken: "owner-alpha-token",
              sequence: 2,
              blocks: [],
              now: t0 + 45,
            });
          } catch (e) {
            frozenWriteError = e.message;
          }

          return {
            lockError,
            dupSeqError,
            oooSeqError,
            isolationErrors,
            assetMeta,
            quotaErrorName,
            diagAfterQuota,
            snapBeforeFreeze,
            frozenWriteError,
          };
        },
        {
          canary: CANARY,
          unicodeSample: UNICODE_SAMPLE,
          codeSample: CODE_SAMPLE,
        },
      );

      expect(coreResult.lockError).toBe("tab-lock-active");
      expect(coreResult.dupSeqError).toBe("duplicate-or-out-of-order-sequence");
      expect(coreResult.oooSeqError).toBe("duplicate-or-out-of-order-sequence");
      expect(coreResult.isolationErrors).toEqual([
        "unauthorized-session-access",
        "unauthorized-session-access",
        "unauthorized-session-access",
      ]);
      expect(coreResult.assetMeta.bytes).toBe(1500);
      expect(coreResult.assetMeta.sha256).toMatch(/^[0-9a-f]{64}$/u);
      expect(coreResult.quotaErrorName).toBe("QuotaExceededError");
      expect(coreResult.snapBeforeFreeze.session.chunkCount).toBe(2);
      expect(coreResult.snapBeforeFreeze.chunks).toHaveLength(2);
      expect(coreResult.snapBeforeFreeze.assets[0].verified).toBe(true);
      expect(coreResult.diagAfterQuota).toHaveLength(1);
      expect(coreResult.diagAfterQuota[0].code).toBe(
        "simulated-quota-exceeded",
      );
      expect(coreResult.frozenWriteError).toBe("snapshot-immutable-or-closed");

      // LIFE-10: Reload extension page (transient context loss) and verify IndexedDB state survives.
      await page.reload();
      await expect(page.getByRole("status")).toHaveText("Store ready");
      const postReload = await page.evaluate(async () => {
        const snap = await window.__poc09.readSnapshotSummary(
          "sess-alpha",
          "owner-alpha-token",
        );
        return {
          state: snap.session.state,
          chunkCount: snap.chunks.length,
          assetVerified: snap.assets[0]?.verified,
          unicode: snap.chunks[0]?.blocks[1]?.children?.[0]?.value,
          code: snap.chunks[1]?.blocks[0]?.value,
        };
      });
      expect(postReload).toEqual({
        state: "ready",
        chunkCount: 2,
        assetVerified: true,
        unicode: UNICODE_SAMPLE,
        code: CODE_SAMPLE,
      });

      // LIFE-07, LIFE-16, LIFE-19: Repeated offline Markdown export + intentional download preserved after cleanup.
      const export1 = await page.evaluate(() =>
        window.__poc09.exportMarkdownFromSnapshot(
          "sess-alpha",
          "owner-alpha-token",
        ),
      );
      const export2 = await page.evaluate(() =>
        window.__poc09.exportMarkdownFromSnapshot(
          "sess-alpha",
          "owner-alpha-token",
        ),
      );
      expect(export1).toBe(export2);
      expect(export1).toContain(UNICODE_SAMPLE);
      expect(export1).toContain(CODE_SAMPLE);

      const pendingDownload = page.waitForEvent("download", {
        timeout: 10_000,
      });
      await page.evaluate(
        (md) => window.__poc09.triggerDownload(md, "poc-09-synthetic.md"),
        export1,
      );
      const download = await pendingDownload;
      const savedPath = path.join(evidenceDir, download.suggestedFilename());
      await download.saveAs(savedPath);
      expect(await download.failure()).toBeNull();

      // LIFE-08: Cleanup removes session chunks/assets/diagnostics, revokes URLs, is idempotent, and leaves download intact.
      const cleanupResult = await page.evaluate(async () => {
        const first = await window.__poc09.cleanupSession(
          "sess-alpha",
          "owner-alpha-token",
        );
        const second = await window.__poc09.cleanupSession(
          "sess-alpha",
          "owner-alpha-token",
        );
        const betaCleanup = await window.__poc09.cleanupSession(
          "sess-beta",
          "owner-beta-token",
        );
        const counts = await window.__poc09.counts();
        return {
          first,
          second,
          betaCleanup,
          counts,
          lock101: window.__poc09.hasLock(101),
        };
      });
      expect(cleanupResult.first).toEqual({ deleted: true, revokedUrls: 1 });
      expect(cleanupResult.second).toEqual({ deleted: false, revokedUrls: 0 });
      expect(cleanupResult.betaCleanup.deleted).toBe(true);
      expect(cleanupResult.counts).toEqual({
        sessions: 0,
        chunks: 0,
        assets: 0,
        diagnostics: 0,
      });
      expect(cleanupResult.lock101).toBe(false);
      // Intentional download preserved on disk after session cleanup.
      expect(await readFile(savedPath, "utf8")).toBe(export1);

      // LIFE-11: Real synthetic source-tab navigation and closure terminates capture safely without mixing content.
      const sourcePage = await context.newPage();
      const sourceUrlA = sourceServer.origin + "/source-a";
      const sourceUrlB = sourceServer.origin + "/source-b";
      await sourcePage.goto(sourceUrlA);
      await page.evaluate(async () => {
        await window.__poc09.createSession({
          sessionId: "sess-tab",
          jobId: "job-tab-1",
          tabId: 201,
          ownerToken: "owner-tab-token",
          now: 1_700_000_000_000,
        });
      });
      await sourcePage.goto(sourceUrlB);
      const navRejected = await page.evaluate(
        ({ urlA, urlB }) =>
          window.__poc09.validateCaptureMessage(
            {
              type: "chunk",
              sessionId: "sess-tab",
              jobId: "job-tab-1",
              tabId: 201,
              senderTabId: 201,
              senderFrameId: 0,
              ownerToken: "owner-tab-token",
              sequence: 0,
              sourceUrl: urlB,
              payloadBytes: 120,
            },
            {
              sessionId: "sess-tab",
              jobId: "job-tab-1",
              tabId: 201,
              ownerToken: "owner-tab-token",
              lastSequence: -1,
              sourceUrl: urlA,
            },
          ),
        { urlA: sourceUrlA, urlB: sourceUrlB },
      );
      expect(navRejected).toEqual({ ok: false, code: "source-url-mismatch" });
      await sourcePage.close();
      expect(sourcePage.isClosed()).toBe(true);
      const tabCleanup = await page.evaluate(async () => {
        const res = await window.__poc09.cleanupSession(
          "sess-tab",
          "owner-tab-token",
        );
        return { res, lock201: window.__poc09.hasLock(201) };
      });
      expect(tabCleanup.res.deleted).toBe(true);
      expect(tabCleanup.lock201).toBe(false);

      // LIFE-12: 24-hour abandoned-session expiry sweep (active < 24h, boundary === 24h, expired > 24h).
      const expiryResult = await page.evaluate(async () => {
        const api = window.__poc09;
        const base = 1_700_000_000_000;
        const day = api.DEFAULT_EXPIRY_MS;
        await api.createSession({
          sessionId: "sess-active",
          jobId: "job-1",
          tabId: 301,
          ownerToken: "owner-active-tok",
          now: base - (day - 60_000),
        });
        await api.createSession({
          sessionId: "sess-boundary",
          jobId: "job-2",
          tabId: 302,
          ownerToken: "owner-bound-tok",
          now: base - day,
        });
        await api.createSession({
          sessionId: "sess-expired",
          jobId: "job-3",
          tabId: 303,
          ownerToken: "owner-expire-tok",
          now: base - (day + 1_000),
        });
        const swept = await api.sweepExpired(base);
        const remainingCounts = await api.counts();
        await api.cleanupSession("sess-active", "owner-active-tok");
        await api.cleanupSession("sess-boundary", "owner-bound-tok");
        return { swept, remainingCounts };
      });
      expect(expiryResult.swept.swept).toEqual(["sess-expired"]);
      expect(expiryResult.swept.remaining.sort()).toEqual([
        "sess-active",
        "sess-boundary",
      ]);
      expect(expiryResult.remainingCounts.sessions).toBe(2);

      // LIFE-13 & LIFE-14: Hostile markup stays inert; invalid/unauthorized messages rejected.
      const securityResult = await page.evaluate(() => {
        const api = window.__poc09;
        api.renderHostileInert([
          '<script>alert("xss")</script>',
          '<img src="https://invalid.example/x.png" onerror="alert(1)">',
          '<svg onload="alert(1)"><script>alert(2)</script></svg>',
          '<iframe src="javascript:alert(3)"></iframe>',
        ]);
        const expected = {
          sessionId: "sess-sec",
          jobId: "job-sec-1",
          tabId: 401,
          ownerToken: "owner-sec-token",
          lastSequence: 2,
          sourceUrl: "https://example.org/chat",
        };
        const baseMsg = {
          type: "chunk",
          sessionId: "sess-sec",
          jobId: "job-sec-1",
          tabId: 401,
          senderTabId: 401,
          senderFrameId: 0,
          ownerToken: "owner-sec-token",
          sequence: 3,
          sourceUrl: "https://example.org/chat",
          payloadBytes: 500,
        };
        const rejections = {
          oversized: api.validateCaptureMessage(
            { ...baseMsg, payloadBytes: 200_000 },
            expected,
          ),
          wrongTab: api.validateCaptureMessage(
            { ...baseMsg, senderTabId: 999 },
            expected,
          ),
          wrongFrame: api.validateCaptureMessage(
            { ...baseMsg, senderFrameId: 2 },
            expected,
          ),
          wrongOwner: api.validateCaptureMessage(
            { ...baseMsg, ownerToken: "wrong-owner-tok" },
            expected,
          ),
          staleSeq: api.validateCaptureMessage(
            { ...baseMsg, sequence: 2 },
            expected,
          ),
          jsUrl: api.validateCaptureMessage(
            { ...baseMsg, sourceUrl: "javascript:alert(1)" },
            expected,
          ),
        };
        return {
          activeTags: document.querySelectorAll(
            "#hostile-preview script, #hostile-preview img, #hostile-preview svg, #hostile-preview iframe, #hostile-preview [onerror], #hostile-preview [onload]",
          ).length,
          settingsRaw: api.readSettingsRaw(),
          rejections,
        };
      });
      expect(securityResult.activeTags).toBe(0);
      for (const res of Object.values(securityResult.rejections)) {
        expect(res.ok).toBe(false);
      }

      // LIFE-17: Canary absent from persistent settings, diagnostics, and all network URLs.
      expect(securityResult.settingsRaw).not.toContain(CANARY);
      expect(JSON.stringify(coreResult.diagAfterQuota)).not.toContain(CANARY);
      expect(
        [...extensionRequests, ...sourceRequests, ...unauthorizedRequests].some(
          (u) => u.includes(CANARY),
        ),
      ).toBe(false);

      // LIFE-15: Zero unauthorized external requests and zero page/console/dialog errors.
      expect(unauthorizedRequests).toEqual([]);
      expect(errors).toEqual([]);

      console.log(
        "poc-09 lifecycle evidence",
        JSON.stringify({
          freeMiB,
          extensionRequestCount: extensionRequests.length,
          sourceRequestCount: sourceRequests.length,
          unauthorizedRequestCount: unauthorizedRequests.length,
          assetSha256: coreResult.assetMeta.sha256,
          exportBytes: Buffer.byteLength(export1),
        }),
      );
    } finally {
      await context.close();
    }
  } finally {
    await sourceServer.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 4 });
  }
});
