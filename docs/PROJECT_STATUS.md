# Project status and evidence ledger

The original planning baseline was recorded on 2026-12-01. Initialization evidence follows below.

| Area | State | Evidence / next action |
|---|---|---|
| Product and architecture decisions | Defined | PRODUCT_REQUIREMENTS, ARCHITECTURE_DECISIONS |
| V1 scope and exclusions | Defined | FEATURE_SPECIFICATION |
| Guardrails | Written | AGENTS.md and docs/GUARDRAILS.md (unchanged) |
| Engineering design | Draft | SYSTEM_ARCHITECTURE, DOCUMENT_MODEL, TECHNOLOGY_STACK |
| Test and release criteria | Defined, unverified | TESTING_STRATEGY, ACCEPTANCE_CRITERIA |
| Windows development tools | Inspected | See dated toolchain below |
| INIT-001 | Verified and completed | Automated checks and owner Windows Chrome verification passed. See evidence below. |
| POC-01 | Verified and completed | Fixture acceptance passed in automation and owner Windows Chrome checks. See experiments/poc-01/RESULTS.md. |
| POC-02/03 | Verified and completed | Owner-approved closure on 2026-12-03; E2E harness blocker remains open. See experiments/poc-02-03/RESULTS.md. |
| POC-04/07 | Closed by owner approval (with documented experimental limitations) | Automated (literal TeX, native MathML, 16 Unicode, KaTeX 0.19.1, MathJax 4.1.3 CHTML) and owner manual visual evidence recorded; production math and V1 gates unverified. See [experiment results](../experiments/poc-04-07/RESULTS.md). |
| POC-05 | Prepared, not authorized for implementation | PDF feasibility (`prompts/04-PDF-POC.md`); awaits separate owner approval. |
| POC-06/08/09 | Not started | Roadmap/prompt files |
| M1–M8 | Not started | Roadmap |

## Current next task
POC-04/07 is formally closed by owner approval with documented experimental limitations. Next roadmap item: **POC-05 — PDF feasibility** (prepared, not authorized for implementation). E2E-001 and the earlier POC-04/07-02 timeout remain open and deferred.

## Open technical risks
Direct browser-only PDF without debugger; virtualized ordering/completeness; MathML-to-OMML coverage and actual Word editing; Indic/CJK/RTL shaping; 1000-page performance; arbitrary original styling; widgets/cross-origin capture; dependency license/bundle compatibility. Strict unknown coverage policy, timers and exact resource budgets need evidence. No validated release date.

## Task log template
- Task ID / date / status (not started, in progress, blocked, implemented-unverified, verified)
- Requirement IDs and acceptance criteria
- Files changed
- Commands executed and actual results (exit status, counts)
- Manual verification and unexecuted checks
- Evidence paths / measurements / known limitations
- Guardrail review and owner decisions needed
- Next task; commit identifier if owner approved

No status may be marked verified solely from code inspection or agent assertion.

## INIT-001 evidence — 2026-12-02

Scope covers the toolbar shell (UI-001), local operation and minimum permissions (SEC-001–003, SEC-009), and the initialization portion of AC-16, AC-17 and AC-20. The V1 release gates remain open.

- Root and nested Git repositories had no commits or refs. Root branch was main with the approved origin. Nested master had no remote and only untracked starter files. The owner approved moving the intact starter repository to the sibling GPT-to-PDF-INIT-001-backup directory. The working application now has one root package and lockfile.
- Changes cover the root package, lockfile, pnpm cache configuration, gitignore, WXT/TypeScript/ESLint/Prettier/Vitest/Playwright setup, popup entrypoint, unit and E2E tests, dependency inventory and bundled notices. See README for manual load steps and ADRs 021–023 for decisions. The template counter, logos, background and all-site content script are absent from the application.
- Observed Node 26.8.1, npm 11.19.0, pnpm 12.6.0 and Git 2.55.0.windows.5. The design baseline is Node 24 LTS. This run covers Node 26.8.1 only. WXT 0.21.5 declares Node >=22. The existing template was reused.
- Root direct dependency versions: React and React DOM 19.3.1 (popup), Zod 4.6.7 (pre-existing, unused), WXT 0.21.5 and React module 1.2.2 (build), TypeScript 5.9.3, React types 19.3.3 and React DOM types 19.3.0 (type checks), ESLint 10.16.0 with @typescript-eslint/parser 8.74.0, Prettier 3.10.1, Vitest 5.1.2 and Playwright Test 1.65.1. The approved parser's peer ranges cover the installed ESLint and TypeScript. Dexie 4.4.7 was installed without project approval and removed from the root manifest, installation and lockfile. Its candidate status is unchanged.
- Frozen install succeeded. The license inventory at INIT-001-licenses.json records 226 installed records plus 41 additional lockfile records from registry metadata. License families: MIT, Apache-2.0, BlueOak-1.0.0, ISC, BSD-2-Clause, BSD-3-Clause and MPL-2.0. The three bundled React-family packages share the same MIT notice, copied to public/THIRD-PARTY-NOTICES.txt. No external fonts. The project distribution license remains undecided.
- pnpm audit --json returned zero known advisories across 280 reported dependencies. This is a dated registry check. Audit status and inventory require review when the lockfile changes.
- pnpm typecheck exited 0. pnpm lint exited 0 (ESLint plus Prettier). pnpm test exited 0 (one Vitest assertion group covering status, heading and absence of controls). pnpm build exited 0 with WXT 0.21.5 and Vite 8.4.0. Unpacked production output is .output/chrome-mv3, approximately 221 kB, including one local JavaScript chunk.
- Inspected .output/chrome-mv3/manifest.json: manifest_version 3, name GPT to PDF, version 0.0.1, action.default_popup popup.html. No API, host or optional permissions, content scripts, background worker or custom CSP. The popup displays “Capture and export are not available yet.”
- Playwright uses bundled Chromium revision 1255 (Chrome for Testing 159.0.8154.6) and newly created profiles under D:/DevCache/Playwright. The first full run passed the manifest assertion and exceeded the default 30-second browser-test timeout. The isolated rerun passed. Chromium launch now has a 45-second limit within a 90-second test budget. The abandoned test profile was removed.
- At the initial automated checkpoint, manual Windows Chrome verification awaited owner evidence. No capture or exports were attempted. No files were needed in D:/Exports.
- Final pnpm test:e2e exited 0 after rebuilding production output; two tests passed in 31.2 seconds, with zero retries. One checks the built manifest and one opens the registered extension popup in Chromium. The five unpacked files total 221,018 bytes. The public GitHub origin was checked before staging.
- A lint rerun also traversed generated vendor output through the local command wrapper. ESLint now excludes generated directories. The configured lint command checks the application, tests and configurations. Registry metadata dates parser 8.74.0 to 2026-11-23.

## INIT-001 owner verification — 2026-12-02

- The owner reported screenshot evidence from regular Windows Chrome. The production extension installed, was pinned to the toolbar, and opened its toolbar popup. The heading “GPT to PDF” and message “Capture and export are not available yet.” rendered correctly.
- The owner reran both Playwright tests interactively. The production manifest test passed in 43 ms, and the installed popup test passed in 7.6 seconds.
- Closure checks at scaffold commit b05883c679ba956f935846494b9e29a51e90e09e confirmed local and remote main matched. The generated manifest still declares MV3 and zero permissions. The lint and formatting checks passed, and the Vitest smoke test passed again.
- The owner verified the popup in Windows Chrome Version 158.0.8127.108 (Official Build) (64-bit). Closing and reopening the popup passed. Reloading the extension and verifying the popup again passed. The owner observed no unexpected errors and provided no additional observations.
- INIT-001 acceptance is satisfied by the preserved documentation, passing build, strict TypeScript and lint checks, unit and Playwright smoke tests, inspected MV3 manifest, and verified Windows Chrome toolbar popup. Node.js 24 LTS remains untested. The V1 release gates remain open.

## POC-01 evidence — 2026-12-02

- M0 experiment covering the fixture portions of AC-04, AC-10, AC-14 and AC-17. The marked loopback fixture flows through DOM extraction, a bounded Zod-validated draft UDM and the local Markdown serializer. See [results and manual steps](../experiments/poc-01/RESULTS.md) and ADRs 024–027.
- All requested commands exited 0 on Node.js 26.8.1. Typecheck and lint passed, 7 Vitest tests passed, production build succeeded and all 5 Playwright tests passed with zero retries against a fresh build. Node.js 24 LTS remains untested.
- Bundled Chromium opened the production toolbar popup and confirmed a completed Blob download with the expected safe filename and exact UTF-8 fixture bytes. The fixture load was the only HTTP request in the monitored capture/download run. The built manifest declares activeTab and scripting only. Isolated test profiles and downloads were cleaned up.
- At the implementation checkpoint, the owner Chrome check was pending. The fixture reports unsafe URLs and unsupported content, and aborts over-limit capture. Schema gaps and representation limits remain documented. The full V1 release gates remain open.

## POC-01 closure — 2026-12-02

- Implementation commit 3d46a037ce98351da062133d8e428168fdb5ad1f passed typecheck, lint, 7 Vitest tests, the 323,364-byte production build and 5 Playwright tests in the final 23.7-second run. The toolbar download matched the fixture oracle, and the monitored run observed only the fixture HTTP request.
- The owner verified the production build and reload in regular Windows Chrome on the server-generated fixture URL, with successful and repeatable downloads, all three expected warnings, and no unexpected extension errors. Capture was rejected on ChatGPT and on the fixture URL with `#other`, with no file produced during rejection. Removing `#other` restored export. The exact server-generated URL also resolved a stale port and a query-parameter HTTP 404.
- ChatGPT independently compared two owner-uploaded synthetic exports. Both matched the expected 571-byte UTF-8 output exactly. The filenames, shared SHA-256, warning details and Chrome version caveat are in the [experiment results](../experiments/poc-01/RESULTS.md).
- The fixture portions of AC-04, AC-10, AC-14 and AC-17 passed. Node.js 24 LTS remains untested. The UDM is provisional. Renderer compatibility, complex HTML, semantic equations, dynamic capture and virtualized conversations need further verification. The route and marker restrict experiment scope. Full V1 release gates remain open.

## POC-02/03 evidence — 2026-12-02

- M0 fixture portions of AC-01, AC-02, AC-03, AC-09 and AC-18. The production toolbar launched a dedicated capture tab with bounded in-memory work, progress, cancellation and local report inspection. ADRs 028–031 record the approved prototype decisions.
- The complete fixture captured 12/12 IDs in order, with exact roles and supported text, 100% fixture recall and precision, no duplicate output IDs, and no missing, extra or inactive-branch records. Delayed loading, slot recycling, final streaming text, safe expansion and zero trap activations were observed. The monitored requests were the three expected localhost fixture resources. MV3 still declares activeTab and scripting only.
- Automated evidence includes 14 passing Vitest and 14 passing Playwright tests, including the prior static export. Separate cases checked missing and unknown coverage, ordering conflict, step and stream limits, toolbar reopen and job exclusion, cancellation, source navigation and loss, and scroll restoration when the original document remained available.
- Owner Windows Chrome verification is pending. The [experiment results](../experiments/poc-02-03/RESULTS.md) record exact test evidence, local fixture commands and prototype limits. Node.js 24 LTS remains untested. The UDM and capture budgets remain provisional, and full V1 release gates remain open.

## POC-02/03 manual termination follow-up — 2026-12-03

- In regular Windows Chrome (2026-12-02), the complete fixture returned all 12 IDs with reason edges and restored scroll. Missing returned 11 with m03 missing but repeatedly hit time-limit. Unknown returned m01–m09 with expected count null and hit time-limit. Both reported incomplete and restored scroll.
- A controlled comparison with timer delivery withheld showed that the previous sampler stayed pending after an acknowledged render. The corrected sampler settles immediately on that acknowledgement via MutationObserver and clears its 180 ms watchdog. Chromium's hidden-tab scheduling amplifies that timer dependency. The owner machine's exact scheduling sequence was not recorded.
- Automated verification on 2026-12-03 exited 0 across `pnpm typecheck`, `pnpm lint`, `pnpm test` (14 Vitest tests), `pnpm build` (340.26 kB, `activeTab` and `scripting` only) and `pnpm test:e2e` (17 Playwright tests in 2.9 m, including normal-scheduling hidden/visible source tests and the delayed-timer sampler test). The correction keeps the 15-second traversal budget and existing permissions. The [follow-up evidence and retest steps](../experiments/poc-02-03/RESULTS.md) cover the fixture outcomes. Regular Windows Chrome owner retest remains pending.

## POC-02/03 manual acceptance reconciliation — 2026-12-03

- Against the corrected build at commit `aa4c5f944dc3ad9cd9adfc57fb38e3649d0591a0` (synthetic fixture server on localhost port `52967`), regular Windows Chrome passed complete (`known-complete`, `edges`, 12/12, scroll restored; also succeeded fresh after source loss), repeated missing (`incomplete`, `edges`, 11/12, `m03` missing, scroll restored), unknown (`unknown`, `unproven-edge`, 12/12 `m01`–`m12`, expected count `null`, scroll restored), stall (`incomplete`, `stream-timeout`, unfinished `m07` excluded, scroll restored), ordering conflict (`failed`, `ordering-conflict`, 1 error, `messages: []`, scroll restored), cancellation (`cancelled`, `messages: []`, scroll restored), source loss (`failed`, `source-lost`, `messages: []`, `unavailable` with restoration warning) and concurrent-capture rejection (`A synthetic capture is already running.`).
- Infinite scrolling terminated safely with `outcome: incomplete`, `reason: time-limit`, `capturedCount: 18`, `orderingErrors: 0`, `restoration: restored` and warning `Capture is incomplete.`. The product owner approved **Option B**: accepting either `step-limit` or `time-limit` for manual infinite-scroll verification when safe termination, `incomplete` coverage, warnings and scroll restoration hold. Both configured safety limits (42 steps and 15 s) remain unchanged; Playwright retains deterministic `step-limit` coverage and Vitest adds a deterministic `time-limit` unit test.
- Residual limitations: exact Chrome version string was not included in the manual summary; original-job continuation during concurrent rejection and regular-Chrome tab visibility were not independently verified/instrumented; Node.js 24 LTS, real ChatGPT capture, persistence/restart recovery and full V1 release gates remain open. See [experiment results](../experiments/poc-02-03/RESULTS.md). POC-02/03 is ready for owner closure; POC-04/07 awaits separate approval.

## POC-02/03 owner-approved closure — 2026-12-03

The product owner approved formal closure on 2026-12-03. Manual Windows Chrome verification was reconciled under approved Option B. Deterministic step-limit and time-limit tests are retained. Verified evidence is recorded in [experiment results](../experiments/poc-02-03/RESULTS.md). Earlier pending-verification and ready-for-closure statements above describe historical status. Production limitations and future validation requirements remain open.

The latest closure verification passed typecheck, lint, 15/15 Vitest tests and the production build. The latest full Playwright run returned **15 passed, 2 failed**. The native Chromium hidden-source and visible-source tests remain unreliable during popup discovery, navigation or visibility handling; root cause is unconfirmed. Earlier 17/17 E2E success is historical evidence, not the latest result. There is no current full-suite green claim.

For POC-02/03-CLOSE-FINAL, the owner approved Option B on 2026-12-03: stop harness investigation and commit these two closure documents despite the known E2E failures. This is a one-time documentation-only verification exception, separate from the earlier Option B synthetic infinite-scroll acceptance clarification. Standing verification rules and V1 release criteria remain unchanged. The harness issue stays open for future investigation. Real ChatGPT compatibility and V1 release criteria remain unverified. POC-04/07 requires separate owner approval and has not started.

## POC-04/07-01 — 2026-12-03

The owner authorized synthetic corpus and acceptance-oracle preparation only. Added 17 math/fallback and 16 Unicode cases plus Vitest integrity checks. Typecheck, lint, 19/19 Vitest tests and build passed (exit 0). Full Playwright returned 15 passed, 2 failed (exit 1), with both existing E2E-001 hidden/visible tests failing at popup discovery before capture assertions. Diff and corpus formatting checks passed. No production or harness changes. The owner approved Option A on 2026-12-03: a one-time baseline-aware verification exception for POC-04/07-01 only, permitting commit and push despite the two confirmed pre-existing E2E-001 failures. The blocker remains open; this is not a full-suite green claim or approval for future tasks. Extraction requires separate owner approval. See experiments/poc-04-07/RESULTS.md. Earlier statements that POC-04/07 had not started are historical. POC-02/03 closure and its unresolved E2E-001 blocker are preserved; its one-time documentation exception does not authorize pushing this new work with failing verification.

## POC-04/07-02 — 2026-12-03

All 17 fixture IDs were accounted for in order. Twelve supported cases and five limited or unavailable cases matched their source-recovery checks, with zero unexpected math failures (native MathML verified for DOM structural equivalence, not exact original markup bytes). Typecheck, lint, 19 unit tests, build, diff checks and three focused browser tests passed. The first full E2E run returned 14 passed and 3 failed, including an additional unexplained timeout waiting for the conversation page (not claimed fixed). An isolated rerun returned 15 passed and 2 failed, exclusively the known E2E-001 hidden/visible popup discovery cases. On 2026-12-03 the owner approved Option B: a one-time verification exception for POC-04/07-02 only, permitting commit and push while keeping both E2E outcomes recorded and E2E-001 open and deferred. This does not waive future test gates or authorize POC-04/07-03. See the [case inventory, verification commands and proposed next experiment](../experiments/poc-04-07/RESULTS.md).

## POC-04/07-03A — 2026-12-03

Automated evaluation: Evaluated browser-native MathML rendering (`#native`) and all 16 Unicode cases in bundled Chromium `159.0.8154.6` (`1280 × 720`, `Windows_NT 10.0.26300`) against `oracle.json` with no added libraries, fonts, permissions or production code changes. All 17 math IDs and all 16 Unicode code-point sequences matched the oracle; decomposed `e + U+0301` remained distinct from precomposed `U+00E9`; `arabic` and `mixed-bidi` resolved to `rtl` under `dir="auto"`; zero resource requests, script execution or DOM mutations occurred. Confirmed layout finding: stacked native MathML in `#native <pre>` exhibited a 4 px vertical box overflow (`scrollHeight: 22 px` vs. `clientHeight: 18 px`, `overflowY: visible`, unclipped) and compact glyph sizing (`5 px` numerator, `8 px` denominator). All 5 focused POC-04/07 Playwright tests, `pnpm typecheck`, `pnpm lint`, `pnpm test` (19/19), `pnpm build` (340.26 kB), `pnpm test:e2e` (17/17 in 2.8 m, zero retries) and `git diff --check` exited 0. Passing this E2E run does not close E2E-001 or explain the earlier POC-04/07-02 timeout; both remain documented as open.

Owner manual visual verification (2026-12-03): Passed. In regular Windows Chrome, the native MathML fraction was stacked correctly and readable, all 16 multilingual/Unicode samples appeared visually correct, and no specific visual defects were reported. The regular Chrome version was not supplied, and the automated 4 px `#native` overflow remains preserved. POC-04/07 overall remains in progress pending separately approved renderer-specific (KaTeX/MathJax) evaluation. See [experiment results](../experiments/poc-04-07/RESULTS.md).

## POC-04/07-03B — 2026-12-03

Under owner-approved Option A and experimental-only devDependency confirmation, installed `katex@0.19.1` (`MIT`, dev-only; transitive `commander@15.1.0` `MIT`, 0 `pnpm audit` vulnerabilities across 282 deps; ~545 kB Chrome-relevant JS/CSS/WOFF2 assets). Evaluated all 13 `literal-tex` cases from `oracle.json` locally in Chromium: 12/13 rendered cleanly (including `#macro`; `#display` required stripping outer `\[...\]` with `displayMode: true`) with exact TeX recovered from `<annotation encoding="application/x-tex">`, `visualTwins: 1` suppressed, zero duplicate logical equations, 6 local `.woff2` fonts loaded, and zero external requests; `#broken-tex` produced an explicit parse error. Confirmed KaTeX `.katex-html` requires `style-src-attr 'unsafe-inline'` in the isolated test server (with `style-src-elem 'self'` and `script-src 'none'`); no production CSP relaxation is authorized. Verified `trust: false`, `maxExpand: 1000`, `maxSize: 10`, and bounded traversal against hostile TeX and macro bombs. `pnpm typecheck`, `pnpm lint`, `pnpm test` (19/19), focused POC-04/07 Playwright (8/8), `pnpm build` (340.26 kB, `activeTab` + `scripting`), and `git diff --cached --check` exited 0. Initial `pnpm test:e2e` returned **16 passed, 1 failed** (known E2E-001 visibility failure at `conversation.spec.js:472`); the owner-approved single isolated rerun returned **17 passed, 0 failed** (3.0 m, zero retries, exit 0). Experimental measurements are not production guarantees; MathJax 4 remains deferred, POC-04/07 overall remains in progress, and E2E-001 and the earlier POC-04/07-02 timeout remain open and deferred. See [experiment results](../experiments/poc-04-07/RESULTS.md).

## POC-04/07-03C — 2026-12-03

The owner reversed the MathJax deferral and approved installing `mathjax@4.1.3` (`Apache-2.0`, dev-only) plus transitive `@mathjax/mathjax-newcm-font@4.1.3` (`Apache-2.0` in `package.json`, no top-level LICENSE file; 0 `pnpm audit` vulnerabilities across 284 deps; ~69.2 MB unpacked total, 1.55 MB across 105 `.woff2` files). Evaluated MathJax 4.1.3 CHTML (`mjx-container`, SVG unverified) offline from `127.0.0.1` against the 17-case oracle with a bounded DOM-only extractor (`extractMathJaxMath()`): standard MathJax 4 CHTML exposed **0** TeX `<annotation>` nodes and recovered assistive MathML only for 14 cases (`tex-source-unavailable-mathml-only`, `visualTwins: 1` suppressed, zero double counting, order and repeated equations preserved); unbalanced `broken-tex` was skipped by MathJax's delimiter scanner (`source-unavailable`). Confirmed MathJax 4 loaded 6 local `.woff2` files + 1 dynamic font chunk with zero external requests, required `style-src-elem 'self' 'unsafe-inline'` + `style-src-attr 'unsafe-inline'` in the isolated test server, and required `menuOptions.settings.enrich: false` to avoid a `blob:` worker. Under `ui/safe` + `maxMacros: 1000`, macro bombs, `javascript:`/`http` URLs, and `\require` were blocked, but `\rule{1000em}{1000em}` was **not** clamped (`16,176 px` wide). `pnpm typecheck`, `pnpm lint`, `pnpm test` (19/19), focused POC-04/07 Playwright (11/11 in 13.2 s), `pnpm build` (340.26 kB, `activeTab` + `scripting`), `pnpm test:e2e` (17/17 in 2.7 m, zero retries), `pnpm audit` (0 vulnerabilities), and `git diff --cached --check` all exited 0. Production implementation, MathJax SVG, E2E-001, earlier POC-04/07-02 timeout, PDF (POC-05), and DOCX/OMML (POC-06) remain open. See [experiment results](../experiments/poc-04-07/RESULTS.md).

## POC-04/07 owner-approved closure — 2026-12-03

The product owner formally closed POC-04/07 on 2026-12-03 with documented experimental limitations. Completed automated evidence (at commit `f0ce5c5`: literal TeX, native MathML structural equivalence, 16 Unicode sequences, KaTeX 0.19.1, and MathJax 4.1.3 CHTML) and owner Windows Chrome manual visual verification (POC-04/07-03A, regular Chrome version unsupplied) are recorded in [experiment results](../experiments/poc-04-07/RESULTS.md). Production math functionality, `MAT-006`, `AC-07`, and all V1 release criteria remain unchanged and unverified. Open risks preserved: original TeX unavailable in tested standard MathJax CHTML, MathJax SVG unverified, oversized MathJax output (`16,176 px` unclamped `\rule`), production CSP and sanitization implications, font redistribution license verification, PDF math fidelity (POC-05), DOCX/OMML (POC-06), and E2E-001 plus the earlier unexplained E2E timeout. Earlier in-progress statements above describe historical status. Next roadmap item: **POC-05 — PDF feasibility** (prepared, not authorized for implementation).

## POC-05-01 — 2026-12-03

The owner authorized the native-print experiment, followed by separately reviewed direct PDF feasibility and comparative validation. A permission-free synthetic MV3 fixture reconstructs validated experimental UDM as HTML and uses native MathML and print CSS. Chromium's development-time print test generated six PDFs across A4, A3 and Letter. The mixed and text-heavy runs produced 7 and 10 pages and yielded all 144 numbered paragraph markers in extraction. All 16 Unicode sequences matched before print. Six differed after PDF extraction. Mixed-table header continuation and a Letter page with one sample are documented. See the [results and Windows Chrome procedure](../experiments/poc-05/RESULTS.md).

The focused suite passed 3/3. Regular Windows Chrome print/save and owner verification are pending. POC-04/07 closure and its eight open risks remain in force. All V1 gates remain open. POC-05-02 awaits separate authorization.

Production E2E returned 15 passed and 2 failed. Both E2E-001 cases timed out looking for the toolbar popup before capture assertions. The isolated rerun reproduced both failures. Typecheck, lint, 19 unit tests, build, focused print tests and diff checks passed. The experiment remains local and uncommitted pending owner review.
