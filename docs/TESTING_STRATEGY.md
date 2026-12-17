# Testing strategy

Status: planned coverage with executed milestones tracked in PROJECT_STATUS.md and experiment results. All fixtures use synthetic or explicitly approved sanitized material. Private browser profiles and conversations stay outside Git.

## Test layers
Vitest unit tests for pure schema/serializer/ordering/diagnostics; integration DOM→UDM→export; Playwright end-to-end in bundled Chromium persistent isolated profile; manual Windows Chrome action, print dialog and downloads; security, visual regression and performance fixtures. Actual Word manual checks required before asserting native Word editability. LibreOffice may test interoperability but cannot prove Word behavior. Playwright documentation: https://playwright.dev/docs/chrome-extensions.

| Fixture ID | Input and oracle |
|---|---|
| FX-01 | Static HTML with rich formatting, code, lists, links, table; expected semantic blocks and exact UTF-8/code |
| FX-02 | ChatGPT-like conversation with known IDs/roles/order and active branch; exclude sidebar/buttons/thinking |
| FX-03 | Virtualized list recycling DOM nodes; authoritative ordered IDs, repeated text, overlap anchors |
| FX-04 | Infinite/nested scroll and lazy assets; bounded stop, explicit incomplete/unknown coverage |
| FX-05 | Simulated streaming; delayed completion, timeout, source mutation, cancel and scroll restore |
| FX-06 | Safe expand plus destructive control traps; only allowlisted expansion performed |
| FX-07 | Inline/block LaTeX, MathML, KaTeX, MathJax, fractions, matrices, accents, integrals, aligned/cases, malformed macros; exact source and structural math oracle |
| FX-08 | English, Telugu, Hindi, Sanskrit, Tamil, Arabic, mixed RTL/LTR, Chinese, Japanese, Korean, Greek, emoji ZWJ, combining accents, variation selectors, mathematical alphabets; codepoint and visual oracle |
| FX-09 | Merged/nested/wide tables and wide code; all cells/lines preserved; visual no clipping |
| FX-10 | Planned IMG-01–18 fixtures cover raster formats and transparency, SVG safety, responsive/CSS/data/Blob images, generated and lazy-loaded images, charts/canvas/widgets, authorized and denied assets, animation/WebGL static fallback, accessible frame/shadow DOM, large images, math fallbacks and unavailable-content diagnostics. Assert order, captions, alt text, genuine repetitions, aspect ratio and bounded local handling. |
| FX-11 | Hostile HTML/SVG, unsafe URLs, malformed messages/ZIP names; no script execution, traversal or unintended network |
| FX-12 | Worker restart, popup closure, tab close/navigation, cancel, storage quota, expiry and re-export |
| FX-13 | 100/500/1000 actual PDF-page benchmark fixtures and equivalent source for all exporters |

## Assertions
Compare semantic output to independent fixture truth, not solely to serializer snapshots. Validate source order and counts, exact codepoints, source math, table spans, links/asset references. Inspect Markdown AST, ZIP entries, DOCX XML including OMML, PDF text extraction and visual pages. For native print, record manual save and inspect actual file; page.pdf in test harness does not prove automatic browser-extension export. Verify cancellation and cleanup after failure. Preserve expected outputs in regression fixtures only after review.

## Performance protocol
Generate text-heavy, mixed math/table and image-heavy corpora with deterministic seeds. Record hardware/RAM, OS/Chrome, versions, message/block counts, equation counts, asset sizes, actual PDF page counts, elapsed capture/export, peak memory measurement method, temp disk, output size, cancellation latency and warnings. Separate per-format results; no inference from a smaller fixture. Measure at 100, 500, 1000 pages, note resource limits and segmentation outcomes. Numeric memory/time budgets remain to be chosen from baseline evidence and owner review; do not present fabricated results.

## Change-based verification

For subsequent tasks, classify the change before implementation based on its actual runtime impact. Use the stricter category when uncertain.

| Category | Required verification |
| --- | --- |
| Isolated components | Typecheck, lint, unit tests, integration tests, production build, and relevant E2E tests where applicable. |
| Integrated functionality | All checks, including full E2E. |
| Milestone closure | All checks, full E2E, applicable acceptance criteria, and required manual verification. |

Record failed required checks and never retrospectively exclude them to claim success. Existing security, privacy, fidelity, and release gates continue to apply (ADR 043).

## Native toolbar timing cases

The hidden- and visible-source cases exercise the installed action and genuine Chromium document visibility with normal timer scheduling. A successful `Extensions.triggerAction` response can precede popup materialization. Check actual popup target readiness, and verify renderer visibility independently of target focus and tab-strip selection. The M2-08D2 resize probe loaded the same pending popup target, but both documents then reported visible even though only one was active. A native minimize request did not recover the expected document states. Preserve both visibility assertions and record the failed focused cases. The combined D1/D2 verification requires three consecutive focused passes, followed by the ADR 043 suite. Keep the 1,024 MiB browser RAM preflight and run build and browser commands sequentially.


## Commands and evidence
Configure `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm test:e2e`, `pnpm build` in foundation. Later add manifest/privacy/license checks. CI if repository hosting approved, synthetic data only. Log exact commands, exit status, counts, fixture versions, manual checks and unexecuted checks in status/experiment report. No skipping failing tests to claim completion.

M2-08D-FIX regression additions cover acknowledged semantic continuity vs. visual occurrence descriptors (SVG attribute/ID drift, responsive `srcset`, genuine post-acknowledgment image/`alt`/text replacement, zero extra asset-budget consumption), `capture:progress` heartbeat validation (active vs. unauthorized/stale/terminal), and tab-switch/popup-close lifecycle with action badge state (`...`, `OK`, `!`, cleared) and cross-tab popup rehydration.

M2-08D-ST-FIX regression additions verify `63,144 px` tall 9-message bottom-start completion within the original `300`-step budget (`phaseASteps <= 12`), fractional `1.6 px` bottom-clamp edge convergence (`noProgressCount === 0`), mid-page obstruction rejection (`5` consecutive no-progress attempts → `step-limit`, `edgeReached === false`), >300-step workload completion under the expanded `3,000`-step / `900 s` ceilings (ADR 048), and explicit `time-limit` termination without deadline reset.

M2-08D-ST-FIX3 regression additions cover `FIX3-AC-01–FIX3-AC-14`: 4-to-7 delayed prepend (`P2`) and 4-to-7 interior materialization (`P3`) with `0` pre-materialization acknowledgments, 6-message initial window confirmation, ambiguous unacknowledged order-reversal rejection, event-driven genuine post-acknowledgment conflict rejection, short 1/2/4-message finalization, retained-tail SVG + KaTeX fidelity, cancellation during deferred acknowledgment and during gap recovery with SW/IndexedDB cleanup, incomplete `window-gap` with retained asset exclusion, and installed-extension E2E explicit partial-export confirmation (`Download partial export anyway`).

## Retired M0 POC E2E tests (Option A)

**Retirement rationale:** Public Beta 1.0.0 removed development-only controls (`"Capture synthetic conversation"` and `"Capture fixture and download Markdown"`) from `entrypoints/popup/App.tsx`. To keep the production extension free of dev controls and avoid introducing a separate test-only build mode, the 13 obsolete M0 POC popup-button E2E tests are retired from the active `pnpm test:e2e` run in `playwright.config.js` (`testIgnore: ["**/conversation.spec.js"]` and `grepInvert: /the installed toolbar action grants access and requests a local Markdown download$/`). Their historical source files (`tests/e2e/conversation.spec.js` and `tests/e2e/fixture.spec.js`) are preserved verbatim.

**Retained active `tests/e2e/fixture.spec.js` tests (3):**
- `tests/e2e/fixture.spec.js:56` — `"extracts the independent fixture truth and serializes exact UTF-8 Markdown"`
- `tests/e2e/fixture.spec.js:299` — `"rejects unmatched or unmarked source documents and aborts bounded capture without truncation"`
- `tests/e2e/fixture.spec.js:343` — `"the native toolbar binds an isolated sender and persists the exact fixture through MV3"`

### Coverage mapping for retired M0 POC E2E tests

| Retired M0 POC E2E test | Replacement production coverage (file & test name) | Covered assertions |
|---|---|---|
| `tests/e2e/conversation.spec.js:190` — `"production toolbar capture preserves the full oracle through virtualization and restores nested scroll"` | `tests/e2e/chatgpt-markdown.spec.js:256` (`M2-07 integrated E2E`), `:652` (`M2-BUG-001 E2E`), `:1458` (`M2-08D-OMISSION-FIX E2E`); `tests/integration/chatgpt-dynamic.spec.js:268` (`recovers rich, repeated messages in source order across lazy virtual windows`); `tests/unit/conversation.test.ts:45` | Virtualized traversal, message order and full oracle recovery, safe UI exclusion, nested scroll restoration, and Markdown export. |
| `tests/e2e/conversation.spec.js:274` — `"reports missing IDs, unproven coverage and a recoverable ordering conflict"` | `tests/e2e/chatgpt-markdown.spec.js:1023` (`M2-08D-ST-FIX3 E2E`), `:1283` (`M2-08D-COV-FIX E2E`), `:2234` (`M4-01E E2E`), `:2831` (`shows safe failure diagnostics for the ${layout} layout`); `tests/integration/chatgpt-dynamic.spec.js:400` (`empty completeness evidence, missing identity, disjoint windows and ordering conflicts stay explicit`), `:556`; `tests/unit/conversation.test.ts:70`, `:96` | Missing source IDs rejection, explicit unknown/incomplete coverage reporting, and ordering conflict detection/recovery. |
| `tests/e2e/conversation.spec.js:320` — `"bounds infinite scrolling and stalled streaming with distinct failure evidence"` | `tests/integration/chatgpt-dynamic.spec.js:362` (`waits for streaming completion and terminates a stalled stream`), `:384` (`reports a bounded timeout when loading never clears`), `:439` (`bounds infinite scrolling and message, character and elapsed-time use`); `tests/integration/chatgpt-transcript-layout.spec.js` (`stream-timeout`); `tests/integration/scalability-2m-1000p.spec.js` (`data-limit`); `tests/unit/conversation.test.ts:111`, `:225` | Bounded traversal step/time/data ceilings and distinct stalled-streaming vs. loading-timeout failure diagnostics. |
| `tests/e2e/conversation.spec.js:359` — `"reopening the toolbar keeps the original job and cancellation releases the job"` | `tests/e2e/chatgpt-markdown.spec.js:460` (`M2-07 integrated E2E: survives popup closure...`), `:915` (`M2-08D-FIX E2E`), `:1991` (`M4-01A E2E`), `:2407` (`IMG-12B E2E`) | Active job persistence across popup close/reopen via SW + IndexedDB, idempotent cancellation, and clean subsequent capture. |
| `tests/e2e/conversation.spec.js:406` — `"cancellation after scroll movement restores the original inner offset"` | `tests/integration/chatgpt-dynamic.spec.js:456` (`cancellation restores scroll and source changes invalidate the result`); `tests/e2e/chatgpt-markdown.spec.js:460`, `:2407`; `tests/unit/conversation.test.ts:172` | Mid-capture cancellation stops traversal, discards partial output, and restores the original scroll offset. |
| `tests/e2e/conversation.spec.js:438` (4 tests) — `"source same-URL reload / navigation to a different fixture / conversation identity replacement / tab closure stops capture without mixing content"` | `tests/e2e/chatgpt-markdown.spec.js:460` (`M2-07 integrated E2E`), `:807` (`M2-08D3 E2E`); `tests/integration/chatgpt-dynamic.spec.js:456`; `tests/integration/chatgpt-virtualized-layout.spec.js` (SPA `source-lost`); `tests/unit/conversation.test.ts:201`; `tests/unit/lifecycle-cleanup.test.ts:170` | Source reload, navigation, conversation identity change, and tab closure abort capture (`source-lost`) with zero mixed content. |
| `tests/e2e/conversation.spec.js:460` (2 tests) — `"terminates missing and unknown captures with the source hidden"` & `"...with the source visible"` (`normalTimerScheduling: true`) | `tests/e2e/chatgpt-markdown.spec.js` (`with Chromium background timer throttling enabled` → `"terminates missing-identity and unknown-coverage captures with the source hidden"` & `"...with the source visible"`, `normalTimerScheduling: true` via `usingNativeTiming`) | Native toolbar `Extensions.triggerAction`, genuine Chromium background timer throttling (`normalTimerScheduling: true`), independent `document.visibilityState` checks on source and foreground/background tabs, bounded termination of virtualized `missing-identity` (`incomplete`, zero downloads) and `unknown` (`unproven-edge`, all 6 messages exported) captures, and nested scroll restoration. |
| `tests/e2e/conversation.spec.js:524` — `"a committed fixture render wakes the sampler while its timer is delayed"` | `tests/integration/m4-01j-adaptive-readiness.spec.js` (scoped `MutationObserver` + adaptive wait watchdog); `tests/integration/chatgpt-dynamic.spec.js:362`; `tests/unit/conversation.test.ts:111` | DOM mutation / render completion wakes capture progression without relying solely on timer polling. |
| `tests/e2e/fixture.spec.js:184` — `"the installed toolbar action grants access and requests a local Markdown download"` | `tests/e2e/chatgpt-markdown.spec.js:256` (`M2-07 integrated E2E: exports entire, main, selected messages and selected text...`), `:1611` (`M4-01 E2E`); `tests/e2e/fixture.spec.js:343` (`the native toolbar binds an isolated sender and persists the exact fixture through MV3`) | Native toolbar `activeTab` grant, isolated sender binding, IndexedDB snapshot persistence, and local Markdown/ZIP download with unsafe-link warning. |

**Verification status:** Pending execution of `pnpm test:e2e` (with 1,024 MiB RAM preflight) against the updated `playwright.config.js` to confirm active E2E suites pass with zero production regressions.

## Production scalability acceptance suite (`FX-13` / ADR 084–087)

Against published baseline `e2bd113` (`301/301` automated tests: **`156` unit + `120` integration + `25` E2E**), `tests/integration/scalability-final-acceptance.spec.js` adds `2` synthetic Chromium acceptance tests (`303` total automated tests) validating mixed-content and boundary scalability without modifying production code or resource limits:

- **100-page synthetic capture-to-PDF verification (`Final Acceptance A`, Part 1):** Runs `98` mixed-content turns (headings, lists, tables, Python code, `1` virtualized CodeMirror 6 editor of `120` lines, inline/display LaTeX math, Telugu/Hindi/CJK/Arabic RTL/emojis, citations, `98` realistic `640×360` raster PNGs & SVGs) end-to-end through `captureDynamicChatGPT` → real IndexedDB (`NativeDocumentStore`) → `openPersistentDocumentReader` → `reconstructDocumentToPrintHtml` → `page.pdf({ format: "A4" })` (`100` actual A4 pages, `deleteSession` cleanup verified).
- **Strict-mode blocking of unknown capture coverage:** Explicitly asserts that `reconstructDocumentToPrintHtml(..., { strictMode: true })` rejects the `100`-page `scope: "entire"` capture when DOM-only capture reports `unproven-edge` coverage, while non-strict reconstruction completes cleanly.
- **505-page and 1,005-page reconstruction benchmarks (`Final Acceptance A`, Part 2):** Directly reconstructs synthetic mixed-content UDM readers (`505` sections / `120` unique assets = `11.24 MiB`; `1,005` sections / `200` unique assets = `18.78 MiB`) in `strictMode: true` and renders actual A4 PDFs via `page.pdf()` (`505` and `1,005` actual pages). These are PDF reconstruction + print-rendering benchmarks, distinct from full live capture.
- **Boundary & stress verification (`Final Acceptance B`):** Validates the `100 MiB` aggregate raster asset ceiling using high-entropy `1200×1000` PNGs (`3.46 MiB` each: `93.53 MiB` accepted cleanly, `107.38 MiB` bounded at `96.99 MiB` with `asset-total-limit (x3)` and `0` retained blobs) and large virtualized CodeMirror 6 recovery (`522,886` chars / `2,000` lines, exact match, scroll restoration).
- **Previously verified IPC tests (reused):** `8 MiB` / `92 × 90 KiB` multilingual segmented MV3 IPC transfer (`~1.95M` chars Telugu/Hindi/CJK/Arabic/mixed, `>8 MiB` rejection, mid-transfer cancellation) is covered separately in `tests/integration/adr085-capture-scalability.spec.js`; `scalability-final-acceptance.spec.js` persists directly via `NativeDocumentStore`.
- **Memory attribution & manual acceptance boundary:** Acceptance runs record Playwright Node runner RSS, CDP renderer `JSHeapUsedSize`, and total Windows Chromium OS `WorkingSet64` separately. Headless Chromium `page.pdf()` does not replace live interactive Windows Chrome Save-as-PDF acceptance on real ~1,000-page conversations, which remains a manual verification gate.

### Live Functional and Fidelity Acceptance (17 December 2026): PARTIAL PASS

- **Verified:** Latest 82-page live PDF successfully generated; previously missing `Python Agent` and `verify_gemini.py` code endings are present; representative tables, mathematics, multilingual content, code, and SVG diagrams rendered successfully.
- **Outstanding (retained in backlog; not marked passed):** Shared-conversation `unproven-edge` incomplete-coverage warning, cross-origin image capture limitations, live interactive 1,000-page Chrome export verification, and remaining live compatibility and completeness acceptance tests.
- **Owner decision (17 December 2026):** The owner accepts the documented partial fidelity and performance status for **Public Beta distribution** (not unconditional full production acceptance). Development is not reopened for these limitations at this stage; remediation will be prioritized based on actual user feedback, except for critical security, privacy, or confirmed content-loss defects requiring immediate attention. No unverified acceptance criterion is marked passed, and no guaranteed complete capture or live 1,000-page export support is claimed.
