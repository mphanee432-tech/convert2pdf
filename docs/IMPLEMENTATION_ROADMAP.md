# Implementation roadmap

No calendar estimates or claims of completed code. M0 experiments and minimal setup may overlap M1 bootstrap; full exporters in Markdown → PDF → DOCX order. Each gate is reviewable by owner before advancing.

| Milestone | Work | Exit gate |
|---|---|---|
| M0 | Static capture, dynamic capture, math, PDF/DOCX/multilingual feasibility, resource/privacy experiments | Evidence matrix of alternatives, failures and recommendations |
| M1 | WXT setup, strict TS, lint/test scripts, UDM/adapter contracts, typed messaging, job/session storage, diagnostics | Build + fixture capture + tests, architecture review |
| M2 | ChatGPT specialized adapter, active branch ordering, roles, math, Markdown, assets and selection | Known fixture order/contents exact; local Markdown download |
| M3 | Generic adapter, article/main and full-page capture, nested scroll, safe expansion and limits | Generic fixtures and honest coverage reports |
| M4 | Implement the approved reconstructed HTML and native Chrome print path with page settings. Direct PDF is deferred. | Searchable readable PDF, math/layout tests, user-confirmed save |
| M5 | DOCX native text/tables/math, formatting and fallbacks | Valid OOXML, native Word checks, diagnosed unsupported math |
| M6 | Complex tables, multilingual, visual fallbacks/widgets, best-effort styling | Advanced fixtures and explicit format limits |
| M7 | Full UX, selected messages, settings, optional preview, export-all, JSON/report/re-export | All confirmed workflows with truthful results |
| M8 | Security, privacy, performance, licensing, regression and Windows Chrome release validation | Acceptance criteria + owner release approval |

## Immediate work queue
| Task | Deliverable | Prompt |
|---|---|---|
| INIT-001 | Minimal extension scaffolding, tests and docs | prompts/00-Project-Initialization.md |
| POC-01 | Static fixture → UDM → local Markdown | prompts/01-Static-Capture-POC.md |
| POC-02/03 | Conversation and virtualized capture | prompts/02-Dynamic-Capture-POC.md |
| POC-04/07 | Math extraction and multilingual corpus | prompts/03-Mathematics-POC.md |
| POC-05 | PDF feasibility and primary V1 architecture decision recorded. Acceptance blockers remain. | prompts/04-PDF-POC.md |
| POC-06 | DOCX/OMML proof | prompts/05-DOCX-POC.md |
| POC-08/09 | Performance and privacy experiments | prompts/06-Performance-POC.md |
| M1 follow-up | Review findings; finalize schema and foundations | Draft next task from evidence, not speculation |

Use one prompt per reviewed task. Prototype code stays isolated until reviewed; no production claims. After each: run relevant checks, record actual outcomes, update status/ADR when appropriate, review the diff, and follow the standing commit and push approval in AGENTS.md. Do not scaffold dozens of unused files.

### Approved M0 sequencing deviation (2026-12-04)

The owner approved continuing independent native-print PDF feasibility before resolving E2E-001 and the separately tracked E2E-002 cancellation failure. Alternatives were to continue browser diagnosis or pause PDF work. The owner chose controlled deferral because further browser diagnostics had diminishing returns and delayed independent work. This changes sequencing only and adds no dependencies, permissions or acceptance changes. The trade-off is that unattended native-toolbar and visibility coverage remains unreliable. Both issues stay in the blocking-work register before applicable milestone closure or release. PDF-A12 remains Blocked and POC-05-01A awaits final acceptance. See ADR 033.

### Approved incremental delivery checkpoints (2026-12-04)

To deliver usable value early without reducing V1 scope, the owner approved three incremental delivery checkpoints:
- **M2:** First usable ChatGPT-to-Markdown extension.
- **M4:** Usable ChatGPT/website-to-PDF product.
- **M8:** Complete validated V1 release.

These are delivery checkpoints, not scope reductions. Milestones **M3** and **M5–M7**, all existing V1 acceptance criteria, and the **1,000-page benchmark target** remain retained in full. M1 prioritizes the minimum reliable foundation required to reach M2.

### Approved M2 scalability sequencing update (2026-12-05, ADR 045)

The owner approved bringing forward scalable incremental capture into **M2** (`M2-08C` diagnosis and `M2-08D` incremental window persistence) reusing the existing validated messaging, `NativeDocumentStore` (IndexedDB), and `DocumentReader` architecture. This sequencing change resolves rich-conversation resource-budget bottlenecks early for Markdown, PDF, and DOCX while retaining the final 100/500/1,000 actual PDF-page benchmarks, `AC-19`, all subsequent milestones (`M3–M8`), and all V1 release gates.

### Approved M4-01 sequencing update (2026-12-06, ADR 053)

The owner approved beginning **M4-01** (Integrated Production PDF Export Foundation under ADR 035 native Chrome print) on `feature/m4-pdf-export` (from M2 checkpoint `cafbf9f`) ahead of **M3** (generic adapter) and formal **M2** live-acceptance closure. M2 engineering implementation is retained; M2 live acceptance (`OBS-01`–`OBS-05`, `M2-BUG-001/002`), M3, M5–M8, native Chrome print acceptance gates, `AC-19` / 100–1,000-page benchmarks, and all V1 release criteria remain retained in full without merging M2 into `main`.

### Approved V1 scope exclusion for supplementary external thumbnails (2026-12-08, ADR 063)

The owner approved excluding supplementary external web-search and recommendation-card thumbnail images from V1 scope and removing **`IMG-12C`** from the active implementation queue. **`IMG-12A`** investigation evidence and **`IMG-12B`** bounded asset-streaming/cancellation implementation are preserved intact. V1 continues supporting AI-generated images, user-uploaded images, diagrams, charts, mathematical graphics, and other meaningful accessible visual content, preserves titles, descriptions, citations, and links associated with excluded thumbnails, retains truthful omission diagnostics, adds no origin permissions or cross-origin retrieval mechanisms, and does not exclude all externally hosted images indiscriminately. Working Checkpoint **B02** (`bf64b7e`), Protected Baseline **B01** (`3d7f0e2d`), deferred P1 **`M4-02A / DEF-01`**, `M3`, `M5–M8`, and all V1 release gates remain retained.

## PDF-First Release Reconciliation & M6–M8 Plan (2026-12-08, ADR 064)

The owner approved prioritizing a standalone, privacy-first **ChatGPT-to-PDF first public release** before implementing **M3** (generic website capture), **M5** (DOCX exporter), and multi-format export-all workflows. The UDM, modular adapter/exporter architecture, capture-once/export-many design, existing Markdown implementation + regression tests, ADR 063 thumbnail exclusion (`IMG-12C` stays removed), Protected Baseline **B01** (`3d7f0e2d`), Working Checkpoint **B02** (`bf64b7e`), `activeTab` + `scripting` permissions, and the 1,000-page PDF benchmark target remain retained.

### PDF-focused M6 tasks

- **Verified, accepted and published:** M6-02B at `0ab635f` under ADR 071. M6-02A/A1 completed as diagnostics under [ADR 070](ARCHITECTURE_DECISIONS.md#adr-070-071). M6-03 verified and accepted within fixture scope (`204/204`, live `DEF-01` and release-level `AC-07` remain open). M6-05 verified within fixture scope (`206/206`) and published at `6943b9d` (live citation/entity/widget defects remain open).
- **Implemented with acceptance still open:** M2 and M4 carry live fidelity and lifecycle obligations into M6-07. M6-01 has a published R4-C engineering checkpoint and remains open (`R3-D06` P0). M6-02 is partially implemented, with D02 improved and D03–D06 open. M6-04 is published as an engineering checkpoint under **ADR 072** (`205/205`); owner-reported native selected-text verification passed under M6-06C while native Dark-theme multilingual acceptance remains deferred. M6-06 passed the automated gate (`209/209`) and is eligible for engineering checkpoint publication under **ADR 073** (not yet published), with native Dark-theme graphical/multilingual acceptance, unconfirmed Light Letter landscape manual acceptance, and remaining excessive whitespace carried for revisit before **M6-07** closure.
- **Pending implementation approval:** Revisit `R3-D06` (P0) and deferred manual acceptance obligations before **M6-07** consolidated acceptance. Earlier work supplies components for M7, whose acceptance work is pending.
- **Deferred:** M3, M5 and multi-format export-all remain deferred under ADR 064.
- **Blocked acceptance:** Revisit R3-D06, an unresolved P0 release blocker, before M6-07. M6-07 and M8 release acceptance remain blocked by applicable outstanding obligations, including live fidelity, security, cleanup, licensing and the 100/500/1,000 actual PDF-page benchmarks.

Each new implementation task requires separate owner approval. The table retains the approved priorities, scope and dependencies.

| Task | Priority | Objective | Linked requirements & issues | Scope | Exclusions | Dependencies | Measurable acceptance criteria |
|---|---|---|---|---|---|---|---|
| **M6-01** | **P0** | Content integrity and virtualized code-recovery hardening | `AC-02`, `AC-04`, `AC-09`, `CAP-005–017`, `CNT-007–008`; `verify_gemini.py`, M4-01N repeated-line overlap & recovered-code reuse identity risks, source-to-export verification, unproven coverage | Resolve M4-01N ambiguous repeated-line overlap stitching and recovered-code cache/identity reuse risks; investigate & fix confirmed `verify_gemini.py` truncation (with owner Copy-vs-DOM evidence if needed); add deterministic source-to-export equivalence checks without weakening `unproven-edge` honesty. | No weakening of completeness classification, no outer-scroll regressions vs B01/B02, no DOCX/generic work. | B02 (`bf64b7e`), ADR 061 | Zero silent code truncation on repeated-line and multi-block virtualized fixtures (exact SHA-256); distinct blocks never cross-reuse cached code; truthful `code-virtualized-incomplete` / `unproven-edge` diagnostics; full ADR 043 suite + live Windows Chrome check. |
| **M6-02** | **P1** | Complex tables and unsupported chart compatibility | `AC-05`, `AC-06`, `CNT-010–012`, `CNT-014–015`, `IMG-03`, `IMG-09`, `IMG-18`; unsupported SVG bar chart, complex/wide tables | Support merged/nested/wide tables cleanly in PDF without clipping; diagnose and safely support the currently rejected ChatGPT SVG bar chart variant (strictly within SVG security/sanitization rules) or preserve explicit truthful fallback. | No CSP weakening, no unsafe SVG `<script>`/`foreignObject`/external refs, no `IMG-12C`. | M6-01 | All `FX-09` table rows/cells/spans preserved with `0 px` horizontal overflow in A4/Letter PDFs; target bar-chart fixture renders safely or diagnoses truthfully; zero SVG XSS regressions. |
| **M6-03** | **P1** | Remaining mathematical rendering and resource safeguards | `AC-07`, `MAT-001–011`, `MAT-013–014`; `M4-02A / DEF-01`, determinant delimiter, KaTeX strictness & rendering budgets | Resolve page-14 combined 3×3 matrix + column vector raw-LaTeX fallback (`M4-02A / DEF-01`); review `vmatrix` delimiter stretching, KaTeX `strict` mode diagnostics, and per-equation/per-document resource budgets (`math-render.ts`). | No MathJax in production, no remote fonts/CDNs, no CSP relaxation, no UDM mutation. | M6-01 (or independent) | Page-14 combined matrix+vector fixture renders cleanly in Light & Dark A4 PDFs with searchable text; `FX-07` corpus + hostile TeX/macro-bomb tests pass; budget exhaustion emits explicit diagnostic. |
| **M6-04** | **P1** | Multilingual rendering and exact Unicode fidelity | `AC-04`, `AC-11`, `CNT-018–019`; `FX-08`, `PDF-A10` | Verify and harden Telugu, Hindi, Sanskrit, Tamil, Arabic/RTL, mixed bidi, CJK, Greek, combining marks, ZWJ emoji, variation selectors, and math alphabets in PDF HTML and actual Chromium/Windows Chrome PDFs (code points + visual shaping). | No Unicode normalization that alters source code points; no external font requests; no unverified font redistribution licenses. | B02 (`bf64b7e`) | 16/16 `FX-08` sequences preserved byte-for-byte in UDM/HTML; visual PDF inspection confirms legibility, RTL direction, and shaping in Windows Chrome; PDF text-extraction limitations documented honestly. |
| **M6-05** | **P1** | Citations, entity labels and meaningful static widget content | `AC-04`, `AC-06`, `AC-09`, `CNT-005–006`, `CNT-017`, `GPT-007`, `IMG-10`; `OBS-03`, `OBS-04`, interactive control values | Recover accessible inline citations and entity labels without capturing UI chrome; harden read-only accessible widget state extraction (checkboxes, radios, selects, sliders, meters) while preserving ADR 063 thumbnail exclusion and associated links/titles/descriptions. | No form submission/interaction, no sensitive input capture, no `IMG-12C`. | M6-01 | Inline citation & entity-label fixtures preserve clickable safe links and labels in PDF; supported widget states render accurately; zero sensitive-field leakage. |
| **M6-06** | **P1** | PDF layout, pagination and visual acceptance | `AC-06`, `AC-11`, `AC-15`, `FMT-001–007`, `FMT-011`; pagination/whitespace, Dark-mode graphical visibility, raster image regression monitoring | Reduce excessive pagination whitespace without splitting equations/short figures awkwardly; harden Dark-mode diagram/chart readability while protecting accepted Light-mode B01/B02 sizing; maintain generated raster image regression monitoring. | No silent clipping, no screenshot-only PDF, no Light-mode diagram sizing regression. | M6-02, M6-03 | Light & Dark A4/Letter PDFs verified visually with `0 px` overflow, clean page breaks, legible dark/light diagrams, preserved generated raster images, and searchable text. |
| **M6-07** | **P0/P1** | Consolidated M2/M4/M6 acceptance review | `AC-01–07`, `AC-09`, `AC-11`, `AC-15`, `OBS-01–05`, `M2-BUG-001/002` | Execute consolidated live Windows Chrome + automated regression review closing open M2/M4/M6 fidelity obligations before UX polish (M7) and release hardening (M8). | No waiver of confirmed P0 content-loss or security blockers; no premature V1 release claim. | M6-01–M6-06 | Documented automated + Windows Chrome manual evidence ledger confirming every applicable M2/M4/M6 criterion or recording explicit owner-approved follow-up. |

### Reconciled M7 & M8 (PDF-first release)

- **M7 (Essential ChatGPT-to-PDF UX & Lifecycle):** Deliver focused ChatGPT-to-PDF user experience — scope/selection controls (entire conversation, selected text, selected messages with verified selection accuracy), essential PDF settings (paper size, orientation, margins, Light/Dark theme, typography, plus owner-confirmed `FMT-008–010` / `UI-002` / `UI-011` / Markdown-UI / JSON / report decisions), clear progress, explicit warnings/incomplete confirmation, reliable cancellation, scroll restoration, and session lifecycle cleanup (`R09`/`R14` and `AC-18`).
- **M8 (Release Validation & Chrome Web Store Readiness):** Execute full applicable release validation with zero reduction in security or content-integrity standards:
  - Content fidelity across all applicable fixtures (`FX-01–FX-13`) and live ChatGPT conversations.
  - Security, privacy, CSP, and least-privilege manifest audit (`activeTab` + `scripting` only, zero unauthorized egress).
  - Dependency and font license inventory + vulnerability audit (`AC-20`).
  - Windows Chrome manual testing (`PDF-A10`, `PDF-A12`, native print/save, cancel, cleanup, restart).
  - Full regression testing and intermittent E2E triage (`E2E-001`, `E2E-002`) + Node.js 24 LTS baseline reconciliation.
  - Performance and resource limits: **100 / 500 / 1,000 actual PDF-page benchmarks** on documented Windows hardware with peak memory, temp storage, and user-approved segmentation or explicit failure (`AC-19` retained pending actual validation).
  - Chrome Web Store package and policy compliance audit.
  - Explicit owner release approval (before any merge to `main`, release tag, or store submission).

### Branch and publication strategy (ADR 064)
- Continue PDF-first `M6–M8` development on **`feature/m4-pdf-export`** (no new branch; no merge into `main` prior to release acceptance and separate owner approval).
- Preserve **B01** (`3d7f0e2d`) and **B02** (`bf64b7e`).
- Standing owner approval (ADR 064) authorizes committing and pushing each successfully locally verified, owner-approved, in-scope `M6–M8` task to `origin/feature/m4-pdf-export`. Never publish untested/failing code, force-push, rewrite history, tag a release, or submit to Chrome Web Store without separate approval.

### Owner-approved M6-02 sequencing (ADR 070)

The owner approved independent M6-02 diagnostics while M6-01 remains open. R3-D06 is deferred and remains an unresolved P0 release blocker. Three 79-page R4-C exports establish traversal repeatability. The Python Agent and verify_gemini.py endings are still missing. Native-source comparison and the earliest differing stage remain unverified. Revisit R3-D06 before M6-07 consolidated acceptance. Preserve Rule A, Rule B, ADR 068, ADR 069, B01/B02, and all content-integrity and release gates.

### Three-Phase Execution Realignment & Formal M6-01 Deferral (ADR 074)

Under **ADR 074**, **M6-01** (`R3-D06` / `R4-D` / `R4-F` / `G3B`) is formally classified **`DEFERRED — UNRESOLVED`** until **Phase B — Stabilization** so remaining approved V1 PDF-first functionality can be completed without blocking on repetitive fidelity diagnostics. All existing regression tests, local improvements, and diagnostic safeguards remain intact; no acceptance criteria or release blockers are reduced or waived.

- **Phase A — Feature completion (immediate priority):** Complete remaining independent approved V1 PDF-first features (M7 UX, popup/preview workflow polish, essential PDF typography/paper/filename controls, owner-confirmed `FMT-008–010` / `UI-002` / `UI-011` / `EXP-009` / `EXP-012` / Markdown-UI decisions, statistics/warnings, and session lifecycle hardening `R09`/`R14`).
- **Phase B — Stabilization:** Resolve formally deferred `M6-01` (`R3-D06`/`R4-D`/`R4-F` code-wrapper scroller truncation), `M6-02` (`D03–D06` mixed headers, `rowspan=0`, `colgroup`, unsupported SVG bar chart), live `DEF-01` (page-14 matrix+vector), live citation/entity/widget defects, deferred ADR 072/073 Dark-theme & Letter landscape manual acceptance, and execute **M6-07** consolidated integration/regression acceptance.
- **Phase C — Public Beta 1.0.0 validation, launch & stable-release path (M8, ADR 077/078):**
  1. **Public Beta preparation (complete locally, 2026-12-14):** `[TEMP-DIAG]` removed, MIT `LICENSE` + `public/LICENSE` added, `public/icon/{16,32,48,128}.png` registered, dev-only popup controls removed, Public Beta metadata (`GPT to PDF — BETA`, `1.0.0`, Beta testing description) and `docs/BETA_RELEASE.md` / `docs/CHROME_WEB_STORE_LISTING.md` / `README.md` integrated, `docs/PRIVACY_POLICY.md` preserved (`activeTab` + `scripting` only, no host permissions).
  2. **Final Beta acceptance (pending):** Owner final PowerShell verification (`pnpm zip`, manifest/icon/license check, affected unit/integration/E2E suites) and Windows Chrome manual validation (live M6-01 Python code endings, math/list/multilingual fidelity, Dark-theme/Letter checks, popup, cancel, strict mode, `PDF-A10`/`PDF-A12`).
  3. **Owner-approved Beta publication (pending):** Synthetic CWS screenshots, public Privacy Policy HTTPS URL, real GitHub Issues/support contact, and explicit owner approval to commit, push, tag, and submit to Chrome Web Store.
  4. **Post-launch feedback & later stable V1 release (future):** Triage voluntary GitHub Issues / CWS review feedback under feature freeze, fix confirmed defects, and require reliability evidence plus explicit owner approval before removing Beta designation.
