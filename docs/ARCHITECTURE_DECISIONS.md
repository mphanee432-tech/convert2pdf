# Architecture decision record index

## Accepted owner decisions
| ADR | Decision | Rationale |
|---|---|---|
| 001 | Chrome Manifest V3 | Access current browser pages |
| 002 | Standalone operation | Simple local install |
| 003 | Modular universal engine/adapters | Reuse exporters and isolate site changes |
| 004 | Specialized ChatGPT | Primary V1 target |
| 005 | Generic best-effort | Avoid universal fidelity claims |
| 006 | DOM, incremental scrolling, authorized sources | Dynamic content completeness |
| 007 | Shared UDM | One snapshot across formats |
| 008 | PDF quality first | Fidelity over convenience |
| 009 | Direct PDF where feasible, print fallback | Maintain high-quality path |
| 010 | Local processing | Privacy |
| 011 | No remote conversion backend | No content uploads |
| 012 | Local companion only in future | Extensibility without remote processing |
| 013 | Minimum default permissions | Least privilege |
| 014 | Narrow extra permissions if needed | Authorized asset access |
| 015 | 1000-page engineering target | Large-document goal, not validated |
| 016 | Consent before segmentation | User controls output |
| 017 | Temporary IndexedDB + cleanup | Large captures without permanent history |
| 018 | Warnings + optional strict mode | No silent loss |
| 019 | Reserve source tab during capture | Avoid interference; other tabs usable |
| 020 | Distribution deferred | Preserve future choices |

## Proposed engineering decisions (not owner approvals or verified)
| ID | Proposal | Validation |
|---|---|---|
| ENG-01 | WXT/React/TS/pnpm, one package | Bootstrap/build and dependency audit |
| ENG-02 | Dedicated processing page, worker where useful | Job lifecycle/benchmark |
| ENG-03 | No production debugger permission | PDF feasibility and least privilege |
| ENG-04 | Versioned recursive typed UDM + chunk reader | All format POCs |
| ENG-05 | 24h abandoned session expiry, proposed timers | Privacy/lifecycle and performance tests |
| ENG-06 | Local assets default, clean light PDF defaults | UX and fidelity review |
| ENG-07 | Strict mode unknown-coverage rule | Define supported fixtures and policy |
| ENG-08 | Export-all may require separate PDF print | PDF POC |

Future ADR entries: ID/date/status, context, alternatives, decision, rationale, consequences, test evidence, owner approval if required, superseded ADR. Never rewrite historical decisions silently. No dependency or release claims without evidence.

## INIT-001 development decisions (2026-12-02)

| ADR | Owner-approved decision | Consequence |
|---|---|---|
| 021 | Adopt ENG-01 for initialization. Consolidate the existing WXT React/TypeScript starter into one root pnpm package. Preserve the nested repository in an intact sibling backup. | The production build and tests use the root package and lockfile. |
| 022 | Use Playwright's bundled Chromium and fresh isolated profiles on D: for automated extension tests. | The toolbar interaction in installed Windows Chrome has a separate manual evidence gate. |
| 023 | Allow `@typescript-eslint/parser` as development tooling for ESLint. | ESLint can parse TS and TSX. The parser stays outside the popup bundle. |

## POC-01 experiment decisions (2026-12-02)

| ADR | Owner-approved decision | Scope and trade-off |
|---|---|---|
| 024 | Use native DOM extraction, existing Zod and a small custom Markdown serializer. | Applies to the marked synthetic localhost fixture. The draft schema is versioned for this experiment. Broader GFM fidelity and schema design require separate evidence. |
| 025 | Use activeTab and scripting only, with a user-invoked isolated top-frame injection. Test native Blob download first. | Chrome grants temporary tab access through its extension action. The popup reports a download request and warnings. Chrome provides the download completion evidence. |
| 026 | Keep bounded experimental data in memory. Defer production IndexedDB to M1. | Capture, validation and conversion occur within one popup operation. The Blob URL is revoked after the download handoff window or on popup teardown. |
| 027 | Apply the existing standing approval for reviewed, locally tested, in-scope commits and pushes to the approved origin/main. | AGENTS.md defines the workflow. Existing approval boundaries for other actions still apply. |

## POC-02/03 experiment decisions (2026-12-02)

| ADR | Owner-approved decision | Scope and trade-off |
|---|---|---|
| 028 | Combine MutationObserver with bounded sampling, loading and streaming signals, and explicit edge evidence. | The fixture acknowledges a rendered scroll position. Timings are experimental. A quiet DOM or physical edge alone leaves coverage uncertain. |
| 029 | Merge overlapping windows by stable message identity and ordinal in a bounded bidirectional traversal. | The report records duplicate observations, recycled slots, gaps and contradictions. Known-complete coverage requires both authoritative edges and the expected IDs in order. |
| 030 | Hand off the user-initiated capture to a dedicated extension progress tab. Keep one active job, cancellation and bounded state in memory. | Web Locks serialize jobs. Chromium document IDs scope isolated operations. The prototype restores available scroll offsets on reported terminal paths. Production persistence and restart recovery are deferred to M1. |
| 031 | Keep the existing activeTab and scripting grants and existing dependencies. Exercise static export and dynamic capture against production builds. | Captures and inspectable reports are local. The fixtures are development tooling. |
