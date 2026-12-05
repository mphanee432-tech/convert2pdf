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

## Owner decisions (2026-12-04)

| ADR | Owner-approved decision | Scope and trade-off |
|---|---|---|
| 032 | Clarify V1 static visual-content coverage using IMG-01–18. | Prefer accessible original assets and safe vector representations with explicit fallbacks and diagnostics. Existing architecture, permissions, dependencies, strict-mode policy and limits apply. Proposed draft UDM questions include intrinsic dimensions, chosen responsive rendition, accessibility/quality metadata and fallback provenance. Schema changes require separate review. |
| 033 | Approve controlled deferral of E2E-001 and proposed E2E-002 while independent M0 PDF feasibility continues. | The previous sequence required resolution before final POC-05-01A acceptance and advancement. Diminishing diagnostic returns and successful interactive capture justify sequencing independent PDF work first. Both issues remain unresolved and blocking before applicable milestone closure and release. PDF-A12 and the required regression gate remain blocked. No waiver, commit exception, architecture change or release authorization. |
| 034 | Approve exact dev pins pdfkit 0.21.0 and fontkit 3.0.0 for POC-05-02 Phase B. | Isolated browser-only feasibility probe against the native-print reference. No additional package or font acquisition, new permissions, production adoption, or change to release gates. |

## ADR 035 — Native Chrome print is the primary V1 PDF architecture

**Accepted by the owner on December 4, 2026.** Refines ADR 009 for V1 and retains the fidelity priority of ADR 008. ADRs 032–034 remain historical decisions.

Validated UDM → safe reconstructed HTML → isolated local print preview → native Chrome print dialog → user-confirmed PDF save.

- **Native print, selected.** The six headless variants established searchable ordinary text, 10/16 exact Unicode samples per fidelity variant, and ordered structured-content evidence. It reuses browser layout and keeps one supported PDF rendering path. The user must complete the save step.
- **Further browser-only direct research, deferred.** The isolated PDFKit/fontkit probe saved directly and extracted its smoke title exactly. Its A4 probe reached 6/16 exact samples, lacked coverage for nine in the selected font and stopped before structured layout. This result applies to the tested bundle, font and scope.
- **Hybrid renderer, deferred.** Mixing a direct layout engine with browser print or raster fragments would add orchestration, consistency and fidelity checks. There is no measured benefit for V1 that justifies maintaining both paths.

Capture once and export from the same immutable validated UDM. Preserve searchable ordinary text, source order and fidelity, original math and diagnosed fallbacks, meaningful visuals, and applicable page settings. Keep reconstruction and print local and isolated under existing permissions and security rules. Opening the print dialog does not establish that a file was saved. Export-all must disclose the separate PDF print/save step and represent each format's outcome accurately.

Reconsider a direct or hybrid approach only after owner approval and evidence on redistribution and embedding rights, multilingual shaping and exact extraction, representative structured content, pagination and resource use. Phase B remains replayable in a verified local archive. Neither its scoped shortfall nor this decision closes native-print fidelity, large-document, privacy or release gates.

| ADR | Owner-approved decision | Scope and trade-off |
| --- | --- | --- |
| 036 | Approve exact dev pin docx 9.16.2 for POC-06B. | One local MV3 prototype using existing fixture truth and bounded source-to-OMML mapping, followed by OOXML and actual Word review. Production adoption and the V1 release gates remain separate. |
| 037 | Close POC-06 with documented limitations and retain `docx@9.16.2` as the experimental dependency and preferred DOCX production candidate. | Not a fully qualified production library. Retains DOCX-01 (aligned-equation rendering defect), DOCX-02 (missing verified visual math fallbacks), DOCX-03 (TOC refresh verification outstanding), DOCX-04 (math content/source pagination separation), and unverified actual Microsoft Word opening/rendering/editability. `AC-08`, `AC-12`, and `AC-15` remain Partial. |
| 038 | Complete M0 evidence collection at review checkpoint `e508123` (published under a one-time, now-expired owner-approved review-checkpoint exception), close POC-09 feasibility with documented limitations, and progress to independent M1 foundation work on `feature/m1-foundation`. | Does not merge into `main`, does not waive deferred `E2E-001/002`, `PDF-A10`/`PDF-A12`, `POC-05-01A`, `DOCX-01–04`, actual Word verification, `AC-08/12/15/17/18/19`, real MV3 service-worker restart/quota verification, Node.js 24 LTS verification, or any V1 release gate. Standing verification rules apply to M1 work. |
| 039 | Approve five UDM contract decisions (flat inline marks with allowlisted non-CSS styles, document-wide strictly increasing `sourceOrder`, optional source asset metadata with M1-03 binary SHA-256 verification, chunk-local plus M1-03 incremental document-wide validation, and SemVer schema versioning retaining `1.0.0-draft.1` until freeze) and standing commit/push approval for eligible M1 tasks to `origin/feature/m1-foundation`. | Retains `1.0.0-draft.1` (not frozen yet); unknown versions rejected explicitly without a speculative migration framework. In-memory `DocumentReader` kept for small fixtures; bounded persistent chunk reading and binary checksum verification are explicit M1-03 requirements. No merges into `main` and no waiver of verification gates. |
| 040 | Approve provisional session expiry at 24 hours of inactivity or later, including the exact boundary. | Protect active work and sweep at supported startup, activation and interaction opportunities. Chrome shutdown prevents a wall-clock deletion guarantee. Retain eligible finalized snapshots until session end or expiry. |
| 041 | Formally close Milestone M1 (Production foundation) and M1-05B with documented limitations; advance next milestone pointer to **M2 — ChatGPT-to-Markdown** (awaiting separate implementation approval). | Verified on `feature/m1-foundation` (`38/38` unit tests, `19/19` full production E2E, `3/3` M1-05B diagnostic tests, actual MV3 service-worker restart recovery, zero added dependencies or permissions). M1-05B closes as an investigation with limitations, not permanent defect resolution; `E2E-001/002`, all other open blockers, the 1,000-page target, M2→M4→M8 delivery checkpoints, and all V1 release gates remain preserved unchanged. |
| 042 | Approve incremental production integration of proven prototype capabilities for M2 on `feature/m2-chatgpt-markdown`, based on M1 closure `76543f2214bfc68c2cbfaeace17d9cc0ac3a6078`. Authorize commits and pushes of successfully locally tested, in-scope M2 tasks to `origin/feature/m2-chatgpt-markdown`. | Implementation authorization covers M2-01. Production static observation precedes semantic mapping and orchestration. Verification gates, existing blockers and delivery checkpoints remain in force. Later tasks require separate scope authorization. No merge into main. |
| 043 | Approve prospective change-based verification: isolated components require typecheck, lint, unit and integration tests, production build and relevant E2E where applicable. Integrated functionality requires all checks including full E2E. Milestone closure also requires applicable acceptance criteria and required manual verification. Separately approve one-time publication of the M2-01A review checkpoint and its policy and investigation record to `origin/feature/m2-chatgpt-markdown`. | Classify before implementation by runtime impact, using the stricter category when uncertain. Preserve failed required checks as failures. The checkpoint publishes component evidence with the full E2E failures disclosed and milestone acceptance pending. The publication exception expires immediately upon publication and authorizes no future failed-task publications. Security, privacy, fidelity and release gates remain in force. |
| 044 | Approve exact `fflate@0.8.3` (MIT, 0 transitive dependencies) for local export-only Markdown ZIP packaging (`src/exporters/markdown/zip.ts`). | Production code uses ZIP creation APIs only (`Zip`, `ZipDeflate`, `ZipPassThrough`, `strToU8`) and never calls archive extraction APIs (`unzip`, `unzipSync`, `Unzip`, `z64e`). Known advisories (`CVE-2026-45820`/`GHSA-px8p-9vwx-vf98` patched in `0.8.3`; `CVE-2026-142183` and `CVE-2026-122146` in `unzip`/`unzipSync`) affect extraction only; production bundle inspection verifies zero extraction symbols in `.output/chrome-mv3/**/*.js`. Text-only exports download `.md`; exports with local assets download `.zip` with safe relative paths and bounded 5 MiB / 25 MiB asset transfer through the MV3 service worker and IndexedDB. |
| 045 | Bring forward scalable incremental capture into M2 (`M2-08C` diagnosis + `M2-08D` incremental window persistence) using existing validated messaging, `NativeDocumentStore` (IndexedDB), and `DocumentReader`. | Unblocks rich and long live ChatGPT conversations without adding new storage systems, dependencies, or permissions, and establishes one reusable scalable capture foundation for Markdown, PDF, and DOCX. Retains final 100/500/1,000 actual PDF-page benchmarks, `AC-19`, all subsequent milestones (`M3–M8`), and all V1 release gates without premature 1,000-page capacity claims. |
