# POC-09 — Privacy and storage lifecycle feasibility

**Milestone:** M0 · **Date:** 2026-12-04 · **Status:** Isolated prototype and focused browser verification passed; production storage/lifecycle and V1 gates (`AC-17`, `AC-18`) remain open.

## 1. Prototype scope and architecture

Implemented a minimal, isolated, permissionless MV3 extension prototype under `experiments/poc-09/` using **native extension-origin IndexedDB** (`poc09-lifecycle`, version 1) with zero new dependencies (no Dexie or external storage library):

- `storage.ts`: Native IndexedDB store (`sessions`, `chunks`, `assets`, `diagnostics`) with single-transaction atomic chunk+checkpoint writes, session ownership (`ownerToken` + `jobId`), logical tab locks, separate Blob asset storage with MIME allowlist + byte length + SHA-256 verification, immutable `ready` snapshots, privacy-safe diagnostics, idempotent cleanup (with object-URL revocation), deterministic fault injection (`QuotaExceededError` / `AbortError`), and injectable-clock 24-hour (`86,400,000 ms`) expiry sweep.
- `messages.ts`: Zod-validated message boundary reusing `safeHttpUrl` from `src/poc-01/udm.ts`.
- `page.ts`, `index.html`, `build.mjs`: Isolated Vite-built MV3 page (`.output/poc-09-lifecycle`, `102.29 kB` JS + `1.50 kB` PNG + `0.48 kB` HTML) under strict CSP (`default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'`), reusing `parseCapture` (`src/poc-01/udm.ts`) and `toMarkdown` (`src/poc-01/markdown.ts`).
- `lifecycle.spec.js`: Sequential Playwright test in bundled Chromium (`159.0.8154.6`) with isolated temp profile and conservative `384 MiB` available-RAM preflight (`644 MiB` observed).

Chunk sizes, storage quotas, and the 24-hour expiry policy remain **provisional** pending M1 design and owner approval.

## 2. LIFE-01–20 acceptance matrix

| ID | Criterion | Status | Evidence / limitation |
|---|---|---|---|
| LIFE-01 | Existing checkpoint preserved | **Pass** | `POC-06B-before-08` (30/30 SHA-256) preserved untouched; extended to `POC-08-before-09` (35/35 SHA-256 verified). |
| LIFE-02 | POC-08 reporting corrected | **Pass** | All 8 corrections applied in `experiments/poc-08/RESULTS.md` and `docs/PROJECT_STATUS.md`; `mixed-100.docx` inspection confirmed 100/100 trailing-`\n` code blocks vs. `verify-artifact.py` `CODE` constant. |
| LIFE-03 | Native extension-origin IndexedDB demonstrated | **Pass** | Executed directly inside `chrome-extension://<id>/index.html` using browser-native `indexedDB` with zero external libraries. |
| LIFE-04 | Ordered chunks and binary assets preserved exactly | **Pass** | Ordered chunks `0..1` preserved exact Unicode (`తెలుగు हिन्दी العربية 中文 e\u0301 é 👩‍💻 ♥️ 𝔸𝑥`) and exact code whitespace; PNG Blob (`1,500 B`, `image/png`) verified by SHA-256 (`e11d5b83...21ac0`). |
| LIFE-05 | Session isolation and ownership verified | **Pass** | Two independent sessions (`sess-alpha`, `sess-beta`); cross-session read, write, and delete with wrong `ownerToken` all rejected (`unauthorized-session-access`). Does not claim OS/browser compromise protection. |
| LIFE-06 | Atomic writes and duplicate prevention verified | **Pass** | Single `readwrite` transaction updated `sessions` + `chunks`; duplicate sequence `0`, out-of-order sequence `5`, and duplicate tab lock (`tab-lock-active`) rejected. |
| LIFE-07 | Immutable snapshot and re-export demonstrated | **Pass** | Finalized `ready` snapshot rejected subsequent writes (`snapshot-immutable-or-closed`) and produced byte-identical repeated Markdown exports (`190 B`). |
| LIFE-08 | Cancellation and session-end cleanup verified | **Pass** | `cleanupSession` purged all chunks, assets, diagnostics, and session record (`counts: 0/0/0/0`), revoked tracked object URL (`revokedUrls: 1`), released logical tab lock, and was idempotent on repeat (`deleted: false`). |
| LIFE-09 | Quota/transaction failure handled safely | **Pass** | Simulated `QuotaExceededError` at the IndexedDB transaction boundary rolled back atomically (`chunkCount` remained 2, zero partial commit) and recorded privacy-safe diagnostic (`simulated-quota-exceeded`). Simulated fault — distinct from genuine browser disk-quota exhaustion. |
| LIFE-10 | Restart and transient-context behavior assessed | **Partial** | Real extension page reload (`page.reload()`) destroyed transient JS memory while persisted IndexedDB session/chunks/verified asset survived intact. **Limitation:** Real MV3 background service-worker suspension/restart was not exercised because this permissionless prototype has no background worker. |
| LIFE-11 | Source-tab closure/navigation handled safely | **Pass** | Real synthetic loopback source tab navigated (`/source-a` -> `/source-b`, rejected with `source-url-mismatch`) and closed (`isClosed() === true`); session cleaned up and tab lock released without mixing content. |
| LIFE-12 | Proposed expiry boundaries and sweep verified | **Pass** | Injectable clock (`86,400,000 ms` provisional 24 h policy): active (`23h59m`) retained, exact boundary (`24h00m00s`) retained, expired (`24h00m01s`) purged with all child records. Does not claim continuous cleanup while Chrome is closed. |
| LIFE-13 | Hostile markup remains inert | **Pass** | `<script>`, `<img onerror>`, `<svg onload>`, and `<iframe src=javascript:>` rendered strictly inert (`activeTags: 0`, zero dialogs/errors/requests). |
| LIFE-14 | Invalid and unauthorized messages rejected | **Pass** | `validateCaptureMessage` rejected oversized payload (`200,000 B`), wrong `senderTabId`, non-zero `senderFrameId`, wrong `ownerToken`, stale sequence, and `javascript:` URL. |
| LIFE-15 | No unauthorized requests observed in tested scenarios | **Pass** | Network monitor observed 3 extension-origin requests, 2 expected loopback source requests, and **0** unauthorized external requests. |
| LIFE-16 | Offline conversion demonstrated | **Pass** | **Markdown (`toMarkdown`) only** verified offline from persisted IndexedDB snapshot with all non-extension network aborted. PDF and DOCX offline conversion from IndexedDB were not tested in POC-09. |
| LIFE-17 | Persistent settings and diagnostics checked for unintended content | **Pass** | Synthetic canary (`CANARY_POC09_PRIVATE_98765`) absent from `localStorage` persistent settings, IndexedDB `diagnostics`, and all recorded request URLs. |
| LIFE-18 | Built permissions and CSP remain compliant | **Pass** | Experimental manifest has zero permissions + strict CSP; production `.output/chrome-mv3/manifest.json` unchanged (`activeTab` and `scripting` only, `340.26 kB` in 9 files). |
| LIFE-19 | Intentional downloads preserved | **Pass** | Downloaded `poc-09-synthetic.md` (`190 B`) remained intact on disk after `cleanupSession` purged IndexedDB and revoked object URLs. |
| LIFE-20 | Relevant checks, limitations and blockers accurately documented | **Pass** | Recorded here and in `docs/PROJECT_STATUS.md`, preserving all open blockers and failed production E2E gate. |

## 3. Verification results — 2026-12-04

- `node experiments/poc-09/build.mjs`: **exit 0** (built `.output/poc-09-lifecycle` in 865 ms; `assetsInlineLimit: 0` ensured local PNG asset served from `'self'` under strict `connect-src 'self'`).
- `pnpm exec playwright test --config experiments/poc-09/playwright.config.js --output test-results/poc-09-focused`: **exit 0** (**1 passed** in 21.5 s; `freeMiB: 644`, `unauthorizedRequestCount: 0`).
- Root verification checks (`pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, experiment ESLint/Prettier, `git diff --check`): recorded after final run below.
- Production `pnpm test:e2e`: **Not rerun** (per Section 10; known `E2E-001/002` regression gate remains blocked and unresolved).

## 4. Proposed M1 storage and lifecycle decisions (proposals only)

1. **Adopt native extension-origin IndexedDB** (no Dexie dependency) for M1 temporary capture storage, using explicit `sessions`, `chunks`, `assets`, and `diagnostics` object stores with composite `[sessionId, sequence]` keys and atomic chunk+checkpoint transactions.
2. **Enforce capability/token session ownership** (`sessionId` + `jobId` + `ownerToken` + `tabId` + `frameId === 0`) on all capture messages and storage mutations.
3. **Keep 24-hour inactivity expiry sweep on activation/startup** as provisional M1 baseline, with explicit user-facing disclosure that cleanup runs at next Chrome/extension opportunity rather than continuously while Chrome is closed.
4. **Test real MV3 service-worker suspension/restart and genuine browser quota pressure** during M1 when the service-worker job controller is implemented.
