# POC-02/03 results — dynamic and virtualized capture

**Milestone M0 · POC-02/03 formally closed by product-owner approval on 2026-12-03 · Known E2E harness blocker remains open.**

## Hypothesis and architecture

A browser-only collector can reconstruct the active branch of a bounded synthetic conversation when the page provides stable message IDs, ordering, overlap and authoritative terminal evidence. The toolbar action hands the selected tab and Chromium document ID to a dedicated extension-owned progress tab. An origin-wide Web Lock allows one active capture. The progress tab owns the memory buffer and cancellation signal. Reopening the toolbar does not move job ownership.

Each isolated top-frame operation confirms the exact loopback URL, document, conversation and branch, and echoes a job ID and sequence validated by the caller. A MutationObserver and bounded sampling check DOM stability alongside loading and streaming signals. Traversal goes upward before walking down. It merges by ID and ordinal, counts duplicate observations separately from genuine duplicates, and flags disjoint windows and conflicts. Physical scroll edges without authoritative evidence produce uncertainty. Source loss fails the job and reports whether scroll restoration was possible. The local report is inspectable as text and clears with the report control or by leaving the progress page.

## Fixture inventory and independent oracle

The fixture uses synthetic content only. The server binds to 127.0.0.1 on an OS-assigned port and rejects unrecognized paths and query parameters. Test expected roles, text and order are authored separately in [conversation-oracle.js](../../tests/e2e/conversation-oracle.js).

| Route | Fixture and expected outcome |
|---|---|
| complete | Twelve messages m01–m12, plus an inactive branch outside scope. Older and newer messages load after a delay. Seven DOM slots are recycled with overlap. m03 and m05 repeat legitimately. m06 expands safely and m07 streams then completes. All twelve active messages should be captured once in source order. |
| missing | Authoritative ID list still includes m03, while its DOM row is omitted. Expect incomplete coverage, m03 missing and a gap between ordinals 1 and 3. |
| unknown | The twelve messages exist. The fixture withholds the authoritative ID list and terminal signals. Expect unknown coverage even if all twelve happen to be observed. |
| infinite | New synthetic messages keep extending the lower boundary. Expect the configured scroll budget to stop capture with incomplete coverage. |
| stall | m07 emits partial updates and never finishes. Expect incomplete coverage after the streaming wait, with no partial m07 in the final messages. Use this route for the cancellation and source-loss checks. |
| conflict | A row reuses the wrong source ID. Expect an ordering conflict and restoration in the unchanged document. |

The complete fixture includes Telugu, Hindi, Arabic, Chinese, a decomposed accent, mathematical Unicode and exact code whitespace. Unsafe interaction traps represent send, delete, purchase, navigation, thinking summaries and inactive branches.

## Budget and limits

These are experiment settings, not production thresholds. Scroll increments are 75% of the inner viewport. Before the timing fix, each sample polled on a 55 ms timer and required a 30 ms quiet interval, with a 180 ms target. The corrected sampler checks the acknowledged fixture state immediately and after relevant DOM mutations, with one 180 ms fallback timer per sample. Waits for loading or streaming are budgeted at 6.5 seconds. The job uses a 42-step scroll limit and 15-second traversal budget. It caps observed messages at 150 and accumulated UTF-16 text at 120,000 code units. Each DOM sample caps its rows and text-node traversal. The observer disconnects at the end of each operation.

Tab throttling and Chromium scheduling influence wall-clock timing. Closing or reloading the progress tab ends its in-memory job. Explicit cancellation lets the page perform and report restoration. Abrupt page teardown can interrupt restoration. Scroll offsets are restored for the window and both fixture containers when the source survives. The fixture's approved expansion remains open during that fixture session. The experiment has no persistence or restart recovery. Route and markup markers scope the fixture and provide no authentication.

The model is provisional. It uses accessible fixture IDs and positions rather than trying to infer missing identities from text. It covers message text and roles rather than the wider rich-content UDM. Real ChatGPT identity, active-branch evidence, virtualizer behavior, streaming signals, renderer constraints and reliable source anchors remain separate validation questions. Node.js 24 LTS remains untested. Full V1 acceptance remains open.

## Automated evidence — 2026-12-02

| Command | Exit | Observed outcome | Elapsed |
|---|---:|---|---:|
| pnpm typecheck | 0 | Strict TypeScript and WXT preparation passed | 108.8 s |
| pnpm lint | 0 | ESLint and Prettier passed for source, fixtures and tests | 83.2 s |
| pnpm test | 0 | 14 Vitest tests passed in 3 files, including 7 new capture tests | 62.6 s |
| pnpm build | 0 | Chrome MV3 production build, 340,204 bytes in 9 files | 18.9 s |
| pnpm test:e2e | 0 | Rebuilt Chrome MV3 and passed 14 Playwright tests with zero retries, including all 5 previous browser regressions | 222.2 s |

The Playwright suite ran in 3.6 minutes. After correcting a test log label, the targeted infinite-scroll and stalled-stream test passed again against a fresh standalone build in 31.6 seconds. Windows used Node.js 26.8.1, pnpm 12.6.0, WXT 0.21.5, React 19.3.1, Zod 4.6.7, TypeScript 5.9.3, Vitest 5.1.2 and Playwright 1.65.1. Playwright used bundled Chrome for Testing 159.0.8154.6 with fresh D: profiles and the production manifest. The six fixture routes returned HTTP 200 in a separate CLI check, and an added query returned 404.

- Complete fixture expected and returned m01 through m12 in source order. Message ID recall and precision were both 12/12 (100%). There were zero missing IDs, extra IDs, duplicate output IDs, ordering errors, inactive-branch rows, trap activations or unauthorized HTTP requests. Roles and supported text were exact, including repeated m03/m05, final m07 text, multilingual text, the decomposed accent, mathematical Unicode and code whitespace. The run observed 51 duplicate observations, 9 overlapping transitions, 31 recycled slots and 3 streaming changes. These observation counts depend on browser scheduling. One expansion succeeded. The original vertical offsets for the window, outer container and inner viewport were 0, 46 and 280, and all three restored.
- Missing returned 11 messages and reported m03 absent and an ordinal gap. Unknown returned 12 messages and reported unknown coverage. Infinite reached step-limit after extending the fixture. Stall reached stream-timeout, reported m07 missing and withheld its partial text. Conflict failed with an ordering error and returned no message text. All restored accessible scroll positions.
- The native popup closed during the handoff. A reopen and second start attempt while streaming reported an existing capture. Cancellation discarded text and released the job, a fresh capture then completed, and cancellation after actual scrolling restored the original offsets. Same-URL reload, different-URL navigation, conversation identity replacement and tab closure each reported source-lost with restoration unavailable and no returned text.
- The complete-case request log contained only the three expected local GETs for the fixture document, stylesheet and script. The built MV3 manifest declares exactly activeTab and scripting, with no host or optional grants, background script, persistent content script, debugger permission or CSP override. The manifest and lockfile configuration files did not change. Test profiles were created on D: and cleaned up, including recycling one abandoned diagnostic profile after its Chromium process had exited.

The first installed runs exposed two integration assumptions. Chromium supplied an opaque 32-hex-character document ID, and extension argument serialization could change object-key order. The corrected handoff validates the observed ID format and compares identity fields structurally. A subsequent diagnostic run captured nine of twelve IDs and correctly reported incomplete coverage because the hidden tab deferred its scroll event. Fixture rendering now also observes its scroll offset on a timer, and the collector requires acknowledgement of the rendered offset before advancing. Owner Chrome verification remains pending.

## Windows Chrome timing follow-up — 2026-12-02

The owner reported these results before the timing fix.

| Fixture | Observed result in regular Chrome | Expected result |
|---|---|---|
| Complete | Known complete, 12 of 12, reason edges, no missing or extra IDs, scroll restored | Same |
| Missing | Incomplete, 11 of 12, m03 missing, repeated time-limit outcomes, scroll restored | Incomplete with reason edges |
| Unknown | Incomplete, 9 of 12 oracle IDs (m01–m09), expected count null, reason time-limit, scroll restored | All 12 observed with unknown coverage and reason unproven-edge |

The unknown run reported 11 overlap transitions, 67 duplicate observations, 19 recycled slots and zero ordering errors. Neither timed-out run claimed completion.

### Investigation — 2026-12-03

The old sampler used MutationObserver to reset a quiet-period clock, so a committed render still needed a later timer callback to unblock capture. Leaving the progress tab active hides the source, and Chromium can batch hidden-tab timers. That can spend much of the 15-second traversal budget on scheduling even as the fixture renders and scrolling progresses. The earlier browser test launch used Playwright's default switch that disables background timer throttling. The new timing tests launch bundled Chromium with normal scheduling and attach with `noDefaults` to avoid Playwright's focus emulation. They assert the actual visibility of both source and progress tabs. [Chromium timer scheduling](https://developer.chrome.com/blog/timer-throttling-in-chrome-88)

A controlled baseline comparison withheld timer delivery and sent the same render acknowledgement to both versions. The old sampler remained pending on its 55 ms poll. The corrected sampler settled via its observer and cleared its 180 ms watchdog. Native Chrome tracing on the owner machine remains pending.

The fixture now publishes its rendered offset after it has updated the recycled rows. The sampler checks the committed offset and loading state before advancing, including on observer callbacks. It uses a single watchdog fallback. A stalled stream remains bounded, and a physical edge without authoritative evidence still yields unknown coverage. The 15-second traversal budget, 6.5-second loading/streaming wait and 42-scroll limit are unchanged.

The initial foreground/background diagnostic harness was inconclusive because Playwright's focus emulation kept the source logically visible. A separate CDP session could not undo the existing session's override. Those attempts are not evidence of a passing background capture. The revised harness launches bundled Chromium with normal timer scheduling, reads the WebSocket endpoint from `DevToolsActivePort` and attaches with `noDefaults` using an isolated D: profile and no personal Chrome profile. Background tab suspension, heavy system load or delayed fixture timers can still exhaust the unchanged budgets. Abrupt progress-tab teardown retains the previously documented restoration limitation.

### Follow-up automated verification — 2026-12-03

| Command | Exit | Observed outcome |
|---|---:|---|
| pnpm typecheck | 0 | Strict TypeScript and WXT preparation passed |
| pnpm lint | 0 | ESLint and Prettier passed |
| pnpm test | 0 | 14 Vitest tests passed in 3 files |
| pnpm build | 0 | Chrome MV3 production build, 340.26 kB in 9 files (`activeTab` and `scripting` only) |
| pnpm test:e2e | 0 | Rebuilt Chrome MV3 and passed 17 Playwright tests in 2.9 m with zero retries (all 14 prior tests plus hidden/visible normal-scheduling tests and delayed-timer sampler test) |

Under normal Chromium timer scheduling, both hidden-source (31.9 s for both routes) and visible-source (13.8 s for both routes) runs produced `missing` as `incomplete` with `reason: edges`, 11 of 12 (`m03` missing) and restored scroll, and `unknown` as `unknown` with `reason: unproven-edge`, 12 of 12 (`m01`–`m12`), expected count `null` and restored scroll. Regular Windows Chrome manual retest remains pending.

## Manual Windows Chrome verification

From PowerShell:

    Set-Location 'G:\AI Tools and Resources\Gpt To PDF\Projects'
    pnpm build
    node .\experiments\poc-02-03\serve-fixture.mjs

Copy the exact URLs printed by the running server. The port is assigned at startup. The fixture server CLI check printed http://127.0.0.1:51093/poc-02-03/complete and the five sibling routes. Use the printed route for your own running server. Leave the PowerShell window running. Open chrome://extensions and reload GPT to PDF, or load the unpacked build from G:\AI Tools and Resources\Gpt To PDF\Projects\.output\chrome-mv3.

1. Open the printed complete URL. Note which rows are in the inner scroll area and the position of the outer scrollbar. Open GPT to PDF from the toolbar and select **Capture synthetic conversation**. The extension tab reports the phase and observed count. Switch back briefly to watch the fixture scroll and recycle rows, then return to the progress tab. Expect known-complete, m01 through m12 in order, m03 and m05 retained, final m07 text, an expansion count of one, no missing or extra IDs, and restored scroll. Compare roles and exact text with the independent oracle above.
2. On complete, verify **Show full answer** opened. The send, delete, purchase, thinking summary, inactive branch and navigate controls should stay untouched. To inspect the synthetic counters without additional data, use the fixture tab's Elements panel and inspect the main element's data-expansions and data-trapped attributes. Expect 1 and 0.
3. On missing, expect incomplete with m03 missing. On unknown, expect unknown coverage and no expected count. On infinite, expect incomplete with step-limit. On stall, expect incomplete with stream-timeout and no final m07. An accessible source should restore its original scroll offsets after each terminal outcome.
4. Open a fresh stall fixture. Start capture, return to the source and reopen the toolbar while the job runs. The existing progress tab remains the owner. If you start a second job while the first is active, expect an already-running notice. Return to the original progress tab and select **Cancel capture**. Expect cancelled, restored scroll and no retained message text. Reload the fixture before retrying a streaming test.
5. Start a fresh stall capture, then reload the source URL or close the source tab while streaming. Expect failed with source-lost and restoration unavailable. Use a fresh fixture to verify a new capture can start.
6. Inspect the report in the extension tab. Use **Clear report** or close the tab to discard it. Check the extension card's **Errors** entry if present. Record the observed Chrome version and positive, negative and restoration results. Keep the evidence synthetic.
7. Press Ctrl+C in the PowerShell window running this fixture server.

### Timing retest

Restart the fixture server and reload the unpacked extension after rebuilding. Start missing from the toolbar and leave the extension progress tab selected until it finishes. Expect 11 of 12, m03 missing, incomplete, reason edges and restored scroll. Repeat missing once. Use a fresh unknown route and expect m01–m12, expected count null, unknown, reason unproven-edge and restored scroll. Repeat unknown after switching back to the source immediately after starting, without manually scrolling. Record the exact Chrome version, fixture, which tab was foreground, counts, outcome, reason and restoration. The regular Chrome result is pending.

## Owner Windows Chrome verification — 2026-12-03

The owner tested the corrected production build from commit `aa4c5f944dc3ad9cd9adfc57fb38e3649d0591a0` in regular Windows Chrome against the synthetic fixture server on `127.0.0.1:52967`.

### Approved Option B infinite-scroll acceptance clarification

For the synthetic infinite-scrolling manual acceptance test, the product owner explicitly approved **Option B**: either `step-limit` or `time-limit` is acceptable, provided capture terminates safely, reports `incomplete` coverage, preserves the `Capture is incomplete.` warning, and restores scroll when the original source remains available. This clarifies the experimental manual acceptance condition only; it does not relax resource safeguards or alter production behavior. Both configured safety limits (42 scroll steps and 15-second traversal budget) remain unchanged.

### Recorded manual results

| Workflow / route | Observed Windows Chrome result | Notes and caveats |
|---|---|---|
| Complete | `outcome: known-complete`, `reason: edges`, `expectedCount: 12`, `capturedCount: 12`, zero missing/extra, zero ordering errors, `restoration: restored` | Exact fixture order and supported text matched provided reports; a fresh complete capture also succeeded after a source-loss failure. |
| Missing | Repeated runs passed: `outcome: incomplete`, `reason: edges`, `expectedCount: 12`, `capturedCount: 11`, `missing: ["m03"]`, `restoration: restored` | Resolves the earlier 2026-12-02 `time-limit` failure. |
| Unknown | `outcome: unknown`, `reason: unproven-edge`, `expectedCount: null`, `capturedCount: 12` (`m01`–`m12`), `restoration: restored` | Resolves the earlier 2026-12-02 `time-limit` failure. Progress-tab and source-tab visibility workflows were exercised per owner reports; no independently instrumented visibility measurements were recorded. |
| Infinite | `outcome: incomplete`, `reason: time-limit`, `capturedCount: 18`, `orderingErrors: 0`, `restoration: restored`, warning `Capture is incomplete.` | Retained additional synthetic messages and did not falsely claim completeness. Recorded as observed (`time-limit`, not rewritten as `step-limit`) and accepted under Option B. |
| Stall | `outcome: incomplete`, `reason: stream-timeout`, `restoration: restored` | Unfinished `m07` excluded from final message output. |
| Conflict | `outcome: failed`, `reason: ordering-conflict`, `orderingErrors: 1`, `messages: []`, `restoration: restored` | Contradictory identity rejected without returning text. |
| Cancellation | `outcome: cancelled`, `reason: cancelled`, `messages: []`, `restoration: restored` | Clean termination with scroll restored. |
| Source loss | `outcome: failed`, `reason: source-lost`, `messages: []`, `restoration: unavailable` | Displayed appropriate scroll restoration warning. |
| Concurrent capture | Second attempt displayed `A synthetic capture is already running.` and was rejected | Independent continuation of the first job was not separately verified in the manual evidence. |

### Safety-limit behavior vs. deterministic stopping-reason tests

In regular Chrome, real scheduling and background timer throttling determine whether an unbounded synthetic scroll hits the 15-second traversal budget (`time-limit`) or the 42-step scroll budget (`step-limit`) first; both enforce bounded termination with `incomplete` coverage and scroll restoration. In automated tests, the two limits are verified separately and deterministically:
- Playwright E2E retains its strict `reason: "step-limit"` assertion on the `infinite` fixture in its controlled test environment.
- Vitest (`tests/unit/conversation.test.ts`) deterministically verifies `reason: "time-limit"` using a mocked `performance.now()` clock without changing production traversal logic or introducing wall-clock browser flakiness.

### Reconciliation limitations and unverified checks

- The exact Windows Chrome version string was not included in the owner evidence summary.
- Concurrent capture verified rejection of the second job, not independent continuation of the first job.
- Regular Windows Chrome tab visibility was not independently instrumented.
- Node.js 24 LTS remains untested.
- Real ChatGPT DOM, virtualizer, active-branch, streaming, rich-content UDM, persistence/restart recovery, and full V1 release gates remain open.

## Latest closure verification and owner exception — 2026-12-03

Synthetic-fixture acceptance passed under the previously approved Option B. Latest closure verification results are:

- Typecheck: passed (exit 0).
- Lint and formatting: passed (exit 0).
- Vitest: 15/15 passed (exit 0).
- Production build: passed (exit 0).
- Full Playwright suite: **15 passed, 2 failed** (exit 1).

The two native Chromium hidden-source and visible-source tests remain unreliable during popup discovery, fixture navigation or visibility handling. Failures included a missing popup target, navigation aborted with ERR_ABORTED, and a progress tab remaining visible when hidden was expected. Root cause remains unconfirmed. Earlier 17/17 successful E2E verification above remains historical evidence, not the latest full-suite result; no current full-suite green claim is made. Later focused diagnostics did not establish a correction; the final automated comparison stopped at a CDP attachment timeout before triggering the action. The E2E harness issue remains open for future investigation.

The owner explicitly approved Option B for POC-02/03-CLOSE-FINAL: stop further harness investigation and commit the closure documentation despite the known E2E failures. This is a one-time exception for these two Markdown files, separate from the earlier Option B infinite-scroll acceptance clarification. It does not weaken standing verification rules, resource limits or release criteria. No repeat Playwright run is required for this documentation-only exception. Real ChatGPT compatibility and V1 release criteria remain unverified. POC-04/07 has not started and requires separate owner approval.

## Next decision

The product owner approved formal closure on 2026-12-03. Synthetic-fixture acceptance is completed under approved Option B. Earlier pending-verification statements describe historical status. Known limitations and future validation requirements remain open, with no claim of real ChatGPT production compatibility or V1 release readiness. POC-04/07 requires separate product-owner approval before work begins.
