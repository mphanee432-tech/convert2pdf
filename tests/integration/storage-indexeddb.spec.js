import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { chromium, expect, test } from "@playwright/test";
import {
  buildStorageHarness,
  harnessName,
  harnessPath,
} from "./storage-harness/build.mjs";

const CHART_PNG_PATH = path.resolve("experiments/poc-05/synthetic-chart.png");

test("verifies native extension-origin IndexedDB storage, atomicity, integrity, bounded reader, reopen and isolation", async () => {
  const freeMiB = Math.round(os.freemem() / (1024 * 1024));
  expect(
    freeMiB,
    "Available RAM must exceed conservative 384 MiB floor",
  ).toBeGreaterThanOrEqual(384);

  await buildStorageHarness();
  const pngBytes = Array.from(await readFile(CHART_PNG_PATH));
  const profile = await mkdtemp(path.join(os.tmpdir(), "m1-03-storage-"));

  try {
    const context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      chromiumSandbox: true,
      args: [
        `--disable-extensions-except=${harnessPath}`,
        `--load-extension=${harnessPath}`,
      ],
    });
    try {
      const page = await context.newPage();
      await page.goto("chrome://extensions/");
      const card = page
        .locator("extensions-item")
        .filter({ hasText: harnessName });
      await expect(card).toHaveCount(1);
      const id = await card.getAttribute("id");
      expect(id).toMatch(/^[a-p]{32}$/u);

      await page.goto(`chrome-extension://${id}/index.html`);
      await page.waitForFunction(() => Boolean(window.__storageHarness));

      const results = await page.evaluate(async (rawPngBytes) => {
        const {
          UDM_SCHEMA_VERSION,
          NativeDocumentStore,
          StorageError,
          openPersistentDocumentReader,
        } = window.__storageHarness;

        const expectErrorCode = async (fn, expectedCode) => {
          try {
            await fn();
            throw new Error(`Expected StorageError(${expectedCode})`);
          } catch (err) {
            if (!(err instanceof StorageError) || err.code !== expectedCode) {
              throw new Error(
                `Expected ${expectedCode}, got ${err?.code ?? err?.message}`,
              );
            }
          }
        };

        const dbName = `m1-03-test-${Date.now()}`;
        const store = new NativeDocumentStore({ dbName });
        await store.open();

        const DOC_A = "123e4567-e89b-42d3-a456-426614174301";
        const DOC_B = "123e4567-e89b-42d3-a456-426614174302";
        const UNICODE = "తెలుగు हिन्दी العربية 中文 e\u0301 é 👩‍💻 ♥️ 𝔸𝑥";
        const CODE = "  function keep() {\n\treturn 42;  \n  }\n";

        // 1. Create two isolated sessions.
        await store.createSessionAndJob({
          sessionId: "sess-a",
          ownerId: "owner-a",
          jobId: "job-a",
          documentId: DOC_A,
          now: 1000,
        });
        await store.createSessionAndJob({
          sessionId: "sess-b",
          ownerId: "owner-b",
          jobId: "job-b",
          documentId: DOC_B,
          now: 1000,
        });

        // Wrong owner rejected (session isolation).
        await expectErrorCode(
          () =>
            store.getCheckpoint({
              sessionId: "sess-a",
              ownerId: "owner-b",
              documentId: DOC_A,
            }),
          "unauthorized-session-access",
        );

        // 2. Append chunk 0 with pending asset reference + style reference.
        const chunk0 = {
          chunkIndex: 0,
          blocks: [
            {
              id: "b-0",
              provenance: { sourceOrder: 0 },
              styleId: "style-heading",
              type: "paragraph",
              children: [{ type: "text", value: UNICODE }],
            },
            {
              id: "b-1",
              provenance: { sourceOrder: 1 },
              type: "image",
              assetId: "asset-chart",
            },
          ],
        };
        const ack0 = await store.appendChunkAtomic({
          sessionId: "sess-a",
          ownerId: "owner-a",
          jobId: "job-a",
          documentId: DOC_A,
          sequence: 0,
          chunk: chunk0,
          now: 1001,
        });
        if (ack0.stage !== "persisted" || ack0.duplicate !== false) {
          throw new Error("Chunk 0 ack mismatch");
        }

        // Identical retry returns persisted duplicate=true without advancing checkpoint.
        const retry0 = await store.appendChunkAtomic({
          sessionId: "sess-a",
          ownerId: "owner-a",
          jobId: "job-a",
          documentId: DOC_A,
          sequence: 0,
          chunk: chunk0,
          now: 1002,
        });
        if (retry0.stage !== "persisted" || retry0.duplicate !== true) {
          throw new Error("Identical retry ack mismatch");
        }

        // Conflicting retry at sequence 0 rejected.
        await expectErrorCode(
          () =>
            store.appendChunkAtomic({
              sessionId: "sess-a",
              ownerId: "owner-a",
              jobId: "job-a",
              documentId: DOC_A,
              sequence: 0,
              chunk: {
                chunkIndex: 0,
                blocks: [
                  {
                    id: "b-conflict",
                    provenance: { sourceOrder: 0 },
                    type: "horizontal-rule",
                  },
                ],
              },
              now: 1003,
            }),
          "conflicting-or-stale-sequence",
        );

        // Out-of-order gap rejected.
        await expectErrorCode(
          () =>
            store.appendChunkAtomic({
              sessionId: "sess-a",
              ownerId: "owner-a",
              jobId: "job-a",
              documentId: DOC_A,
              sequence: 2,
              chunk: {
                chunkIndex: 2,
                blocks: [
                  {
                    id: "b-gap",
                    provenance: { sourceOrder: 5 },
                    type: "horizontal-rule",
                  },
                ],
              },
              now: 1004,
            }),
          "out-of-order-sequence",
        );

        // Cross-chunk duplicate block ID rejected.
        await expectErrorCode(
          () =>
            store.appendChunkAtomic({
              sessionId: "sess-a",
              ownerId: "owner-a",
              jobId: "job-a",
              documentId: DOC_A,
              sequence: 1,
              chunk: {
                chunkIndex: 1,
                blocks: [
                  {
                    id: "b-0",
                    provenance: { sourceOrder: 2 },
                    type: "horizontal-rule",
                  },
                ],
              },
              now: 1005,
            }),
          "duplicate-block-id",
        );

        // Cross-chunk non-monotonic sourceOrder rejected.
        await expectErrorCode(
          () =>
            store.appendChunkAtomic({
              sessionId: "sess-a",
              ownerId: "owner-a",
              jobId: "job-a",
              documentId: DOC_A,
              sequence: 1,
              chunk: {
                chunkIndex: 1,
                blocks: [
                  {
                    id: "b-nonmono",
                    provenance: { sourceOrder: 1 },
                    type: "horizontal-rule",
                  },
                ],
              },
              now: 1006,
            }),
          "non-monotonic-source-order",
        );

        // Simulated QuotaExceededError rolls back atomically without advancing checkpoint.
        const chunk1 = {
          chunkIndex: 1,
          blocks: [
            {
              id: "b-2",
              provenance: { sourceOrder: 2 },
              type: "code",
              language: "ts",
              value: CODE,
            },
          ],
        };
        await expectErrorCode(
          () =>
            store.appendChunkAtomic({
              sessionId: "sess-a",
              ownerId: "owner-a",
              jobId: "job-a",
              documentId: DOC_A,
              sequence: 1,
              chunk: chunk1,
              now: 1007,
              injectFault: "QuotaExceededError",
            }),
          "quota-exceeded",
        );
        const cpAfterQuota = await store.getCheckpoint({
          sessionId: "sess-a",
          ownerId: "owner-a",
          documentId: DOC_A,
        });
        if (cpAfterQuota.lastSequence !== 0 || cpAfterQuota.chunkCount !== 1) {
          throw new Error("Quota fault advanced checkpoint");
        }

        // Now append chunk 1 cleanly.
        await store.appendChunkAtomic({
          sessionId: "sess-a",
          ownerId: "owner-a",
          jobId: "job-a",
          documentId: DOC_A,
          sequence: 1,
          chunk: chunk1,
          now: 1008,
        });

        const headerA = {
          schemaVersion: UDM_SCHEMA_VERSION,
          id: DOC_A,
          metadata: {
            title: "Session A Document",
            capturedAt: "2026-12-04T12:00:00.000Z",
          },
          source: { adapterId: "chatgpt", scope: "messages" },
          coverage: "known-complete",
          stopReason: "edges",
        };

        // Finalization rejects unresolved pending asset reference.
        await expectErrorCode(
          () =>
            store.finalizeDocument({
              sessionId: "sess-a",
              ownerId: "owner-a",
              jobId: "job-a",
              documentId: DOC_A,
              finalSequence: 1,
              header: headerA,
              styles: [{ id: "style-heading", fontWeight: "bold" }],
              now: 1009,
            }),
          "unresolved-asset-reference",
        );

        // Store binary asset: reject wrong byte length, wrong MIME, and conflicting asset ID.
        const chartBlob = new Blob([new Uint8Array(rawPngBytes)], {
          type: "image/png",
        });
        await expectErrorCode(
          () =>
            store.storeAsset({
              sessionId: "sess-a",
              ownerId: "owner-a",
              jobId: "job-a",
              documentId: DOC_A,
              ref: {
                id: "asset-chart",
                kind: "raster",
                mime: "image/png",
                bytes: chartBlob.size + 10,
              },
              blob: chartBlob,
              now: 1010,
            }),
          "asset-integrity-mismatch",
        );

        const storedAsset = await store.storeAsset({
          sessionId: "sess-a",
          ownerId: "owner-a",
          jobId: "job-a",
          documentId: DOC_A,
          ref: {
            id: "asset-chart",
            kind: "raster",
            mime: "image/png",
            bytes: chartBlob.size,
          },
          blob: chartBlob,
          now: 1011,
        });

        // Conflicting content for same assetId rejected.
        await expectErrorCode(
          () =>
            store.storeAsset({
              sessionId: "sess-a",
              ownerId: "owner-a",
              jobId: "job-a",
              documentId: DOC_A,
              ref: {
                id: "asset-chart",
                kind: "raster",
                mime: "image/png",
                bytes: 4,
              },
              blob: new Blob([new Uint8Array([1, 2, 3, 4])], {
                type: "image/png",
              }),
              now: 1012,
            }),
          "conflicting-asset-id",
        );

        // Finalization rejects unresolved style reference.
        await expectErrorCode(
          () =>
            store.finalizeDocument({
              sessionId: "sess-a",
              ownerId: "owner-a",
              jobId: "job-a",
              documentId: DOC_A,
              finalSequence: 1,
              header: headerA,
              styles: [],
              now: 1013,
            }),
          "unresolved-style-reference",
        );

        // Finalize Session A cleanly.
        await store.finalizeDocument({
          sessionId: "sess-a",
          ownerId: "owner-a",
          jobId: "job-a",
          documentId: DOC_A,
          finalSequence: 1,
          header: headerA,
          styles: [{ id: "style-heading", fontWeight: "bold" }],
          diagnostics: [
            { code: "ok-info", severity: "info", message: "Captured cleanly" },
          ],
          now: 1014,
        });

        // Writes after finalization rejected (immutable snapshot).
        await expectErrorCode(
          () =>
            store.appendChunkAtomic({
              sessionId: "sess-a",
              ownerId: "owner-a",
              jobId: "job-a",
              documentId: DOC_A,
              sequence: 2,
              chunk: {
                chunkIndex: 2,
                blocks: [
                  {
                    id: "b-late",
                    provenance: { sourceOrder: 9 },
                    type: "horizontal-rule",
                  },
                ],
              },
              now: 1015,
            }),
          "snapshot-immutable",
        );

        // Close and reopen DB to verify persistence across close/reopen.
        store.close();
        const reopened = new NativeDocumentStore({ dbName });
        await reopened.open();

        // Bounded incremental DocumentReader with observable stats + repeatable reads.
        const stats = {
          chunksRead: 0,
          maxConcurrentChunksLoaded: 0,
          assetsRead: 0,
          usedGetAll: true,
        };
        const reader = await openPersistentDocumentReader(reopened, {
          sessionId: "sess-a",
          ownerId: "owner-a",
          documentId: DOC_A,
          stats,
        });

        const pass1 = [];
        for await (const b of reader.blocks()) pass1.push(b);
        const pass2 = [];
        for await (const b of reader.blocks()) pass2.push(b);

        const assetBlob = await reader.getAsset("asset-chart");
        if (!assetBlob || assetBlob.size !== rawPngBytes.length) {
          throw new Error("Persisted asset read mismatch");
        }

        // Persist a chunk in session B so we verify session-scoped deletion leaves B intact.
        await reopened.appendChunkAtomic({
          sessionId: "sess-b",
          ownerId: "owner-b",
          jobId: "job-b",
          documentId: DOC_B,
          sequence: 0,
          chunk: {
            chunkIndex: 0,
            blocks: [
              {
                id: "sb-0",
                provenance: { sourceOrder: 0 },
                type: "paragraph",
                children: [{ type: "text", value: "Session B intact" }],
              },
            ],
          },
          now: 1020,
        });

        // Tamper with stored asset checksum directly in IDB to verify read-side corruption detection.
        await new Promise((resolve, reject) => {
          const tx = reopened
            .getDatabase()
            .transaction(["assets"], "readwrite");
          const s = tx.objectStore("assets");
          const getReq = s.get(["sess-a", DOC_A, "asset-chart"]);
          getReq.onsuccess = () => {
            const rec = getReq.result;
            rec.sha256 = "0".repeat(64);
            s.put(rec);
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        await expectErrorCode(
          () => reader.getAsset("asset-chart"),
          "asset-integrity-mismatch",
        );

        // Mid-read session deletion causes reader to stop explicitly with session-unavailable.
        const iter = reader.blocks()[Symbol.asyncIterator]();
        const firstBlock = await iter.next();
        if (firstBlock.done) throw new Error("Expected first block");

        const delA = await reopened.deleteSession({
          sessionId: "sess-a",
          ownerId: "owner-a",
        });
        await expectErrorCode(async () => {
          // Consume remaining blocks until next chunk fetch hits deleted session.
          while (!(await iter.next()).done) {
            // loop until next chunk read
          }
        }, "session-unavailable");

        // Verify Session B survived deletion of Session A untouched.
        const cpB = await reopened.getCheckpoint({
          sessionId: "sess-b",
          ownerId: "owner-b",
          documentId: DOC_B,
        });

        reopened.close();
        return {
          unicodeExact: pass1[0].children[0].value === UNICODE,
          codeExact: pass1[2].value === CODE,
          repeatableExact: JSON.stringify(pass1) === JSON.stringify(pass2),
          blockCount: pass1.length,
          storedSha256: storedAsset.sha256,
          stats,
          deletedA: delA.deleted,
          removedCount: delA.recordsRemoved,
          sessionBChunkCount: cpB.chunkCount,
        };
      }, pngBytes);

      expect(results.unicodeExact).toBe(true);
      expect(results.codeExact).toBe(true);
      expect(results.repeatableExact).toBe(true);
      expect(results.blockCount).toBe(3);
      expect(results.storedSha256).toMatch(/^[0-9a-f]{64}$/u);
      expect(results.stats.usedGetAll).toBe(false);
      expect(results.stats.maxConcurrentChunksLoaded).toBe(1);
      expect(results.stats.chunksRead).toBe(5); // 2 chunks * 2 full passes + 1 chunk before mid-read delete
      expect(results.stats.assetsRead).toBe(1);
      expect(results.deletedA).toBe(true);
      expect(results.removedCount).toBeGreaterThanOrEqual(8);
      expect(results.sessionBChunkCount).toBe(1);
    } finally {
      await context.close();
    }
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
});
