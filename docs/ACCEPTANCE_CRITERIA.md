# Acceptance criteria and release gates

Status: agreed qualitative targets, proposed verification mapping; all unverified. Requirement IDs refer to FEATURE_SPECIFICATION.md. Use guardrails G12 as release authority.

| Gate | Required evidence | Requirements / fixture |
|---|---|---|
| AC-01 | Four capture scopes return correct ordered selected content, no unintended extras | CAP-001–004, GPT-009 / FX-01–03 |
| AC-02 | Known accessible messages all captured once; genuine repeated prompts remain distinct | CAP-005–009,013–014 / FX-02–04 |
| AC-03 | Streaming wait/timeout, safe expand, cancel, progress and scroll restoration exercised | CAP-008–012,015–017 / FX-04–06 |
| AC-04 | Source text and meaningful Unicode sequences exact; code whitespace exact | CNT-001–009,018–019 / FX-01,08 |
| AC-05 | All known table rows/cells retained; spans supported or explicitly diagnosed | CNT-010–012 / FX-09 |
| AC-06 | Accessible meaningful static visual content (including AI-generated images, user-uploaded images, diagrams, charts, and mathematical graphics), source order, captions, alternative text, aspect ratio and repeated occurrences are preserved where feasible. Supplementary external web-search and recommendation-card thumbnails are excluded from V1 scope (ADR 063; associated titles, descriptions, citations, links, and truthful omission diagnostics remain required; externally hosted images are not excluded indiscriminately). Unsupported or inaccessible content produces explicit diagnostics. | CNT-013–017, IMG-01–18 / FX-10 |
| AC-07 | Original LaTeX/MathML recovered, no duplicate renderer representations, correct math or explicit fallback | MAT-001–011,013–014 / FX-07 |
| AC-08 | Native OMML verified structurally and editable in Word for supported equations; fallback visible/warned | MAT-012–014 / FX-07 |
| AC-09 | ChatGPT active branch, roles, title, accessible timestamps, citations and images; excluded UI/branches absent | GPT-001–012 / FX-02 |
| AC-10 | UTF-8 GFM/LaTeX, safe online links and local ZIP; correct asset resolution | EXP-003,007–008 / FX-01,07,10 |
| AC-11 | Readable paginated PDF, ordinary text searchable/selectable, no unexpected clipping, math/RTL verified | EXP-001,013–014 / FX-07–09 |
| AC-12 | Valid DOCX opens without repair and native text/table editability | EXP-002 / FX-01,07–09 |
| AC-13 | Export-all shares immutable snapshot; per-format outcome truthful; re-export no new capture | EXP-004,010 / FX-12 |
| AC-14 | Custom/auto filename, manual JSON and report valid and safe | EXP-005–006,009,012 / FX-01,11 |
| AC-15 | Applicable page/theme/font settings, TOC/header/footer correct and viewer limitations reported | FMT-001–011 / FX-07–09 |
| AC-16 | Popup/settings/full-page preview, one-click and advanced workflow, keyboard accessible controls, warnings/strict mode | UI-001–012 / E2E/manual |
| AC-17 | No unauthorized captured-content egress, no scripts in preview, least-privilege built manifest | SEC-001–009,013 / FX-11 |
| AC-18 | Cleanup after end/cancel/error/expiry; safe restart and source-tab failure | SEC-010–012 / FX-12 |
| AC-19 | Document 100/500/1000-page results with actual pages, hardware, peak resources; segmentation consent or clear failure | EXP-011 / FX-13 |
| AC-20 | FOSS dependency/font license inventory, locked installs, no unauthorized scope changes | G10/G12 / audit |

Release requires all approved release-critical workflows, actual test/build evidence, Windows Chrome manual validation, security/privacy and dependency review. Unknown coverage is not guaranteed complete. Direct PDF if not feasible must use quality print fallback; no claim of automated download. If 1000-page target or other required behavior is unmet, obtain explicit owner approval for revised release scope before release. Do not reduce criteria silently. Record evidence references and unresolved issues in PROJECT_STATUS.md.

## First PDF Release Acceptance Reconciliation (ADR 064)

Categories: **A** = Applicable to first PDF release; **B** = Applicable with explicitly identified PDF/ChatGPT-specific scope; **C** = Deferred to a subsequent release (exclusively DOCX, generic websites, or multi-format workflows); **D** = Requires an additional owner decision.

No deferred criterion is marked passed, and no historical acceptance criterion is deleted. Confirmed silent content-loss defects, security failures, cleanup failures, or other applicable release blockers are never waived. Documented unsupported-content limitations remain distinct from silent omissions, and strict-mode semantics / completeness classification are unchanged.

| Gate | Category | Linked requirements | First-release reconciliation & open obligations |
|---|---|---|---|
| AC-01 | **B** | `CAP-001–004`, `GPT-009` / `FX-01–03` | Applicable to ChatGPT entire conversation, main content, selected text, and selected messages; generic-website capture deferred (M3). Selection accuracy remains open for M6/M7 verification. |
| AC-02 | **A** | `CAP-005–009, 013–014` / `FX-02–04` | Full gate applies. Unproven coverage, exact source-to-export equivalence, and virtualized capture stability remain open. |
| AC-03 | **A** | `CAP-008–012, 015–017` / `FX-04–06` | Full gate applies. Streaming wait, cancellation, progress, and manual scroll restoration remain open for full manual/E2E closure. |
| AC-04 | **A** | `CNT-001–009, 018–019` / `FX-01, 08` | Full gate applies. Suspected `verify_gemini.py` truncation, M4-01N overlap/reuse hardening, and multilingual/Unicode visual verification remain open. |
| AC-05 | **A** | `CNT-010–012` / `FX-09` | Full gate applies. Complex/merged/nested/wide tables remain open (`M6-02`). |
| AC-06 | **B** | `CNT-013–017`, `IMG-01–18` / `FX-10` | Applicable to meaningful accessible static visual content (AI-generated images, user-uploaded images, diagrams, charts, mathematical graphics) with ADR 063 exclusion of supplementary external search/recommendation thumbnails (associated text/links/diagnostics required). Unsupported SVG bar chart, Dark-mode visibility, raster regression monitoring, and widget values remain open. |
| AC-07 | **A** | `MAT-001–011, 013–014` / `FX-07` | Full gate applies and **remains open** (`M4-02A / DEF-01` page-14 combined 3×3 matrix + column vector, determinant delimiter, KaTeX strictness, rendering budgets). |
| AC-08 | **C** | `MAT-012–014` / `FX-07` | Deferred to M5 (DOCX native OMML & Word editability). Not passed; retained in full for DOCX release. |
| AC-09 | **A** | `GPT-001–012` / `FX-02` | Full gate applies. Inline citations/entity labels (`OBS-03`), `OBS-01`–`OBS-05`, and live ChatGPT verification remain open. |
| AC-10 | **D** | `EXP-003, 007–008` / `FX-01, 07, 10` | Existing Markdown implementation & tests are preserved; PDF-only public positioning is recommended. Owner decision required on whether Markdown remains visible in the first-release UI. |
| AC-11 | **A** | `EXP-001, 013–014` / `FX-07–09` | Full gate applies (native Chrome print path per ADR 035; direct PDF `EXP-014` remains deferred). Pagination/whitespace, multilingual/RTL PDF rendering, and Windows Chrome manual acceptance (`PDF-A10`/`PDF-A12`) remain open. |
| AC-12 | **C** | `EXP-002` / `FX-01, 07–09` | Deferred to M5 (DOCX generation & Word validation). Not passed; retained in full for DOCX release. |
| AC-13 | **B** | `EXP-004, 010` / `FX-12` | Same-session PDF re-export without recapture (`EXP-010`) applies to first release; multi-format export-all (`EXP-004`) deferred to M5. |
| AC-14 | **D** | `EXP-005–006, 009, 012` / `FX-01, 11` | Safe PDF filename/title handling (`EXP-005–006`) applies; owner decision required on whether manual JSON (`EXP-009`) and downloadable report (`EXP-012`) are included in the first PDF release or deferred. |
| AC-15 | **B / D** | `FMT-001–011` / `FX-07–09` | Essential PDF settings (`FMT-001–007`, `FMT-011` paper/orientation/margins/light-dark/typography) apply (**B**); native-print page numbers/headers/footers/TOC (`FMT-008–010`) require owner confirmation (**D**) for first release. |
| AC-16 | **B / D** | `UI-001–012` / E2E/manual | Popup, print preview, progress, cancellation, warnings, and keyboard accessibility apply (**B**); standalone Settings page (`UI-002`) and strict-mode unknown-coverage blocking policy (`UI-011`) require owner confirmation (**D**). |
| AC-17 | **A** | `SEC-001–009, 013` / `FX-11` | Full gate applies with zero relaxation (local processing, zero unauthorized egress, preview safety, `activeTab` + `scripting` only). |
| AC-18 | **A** | `SEC-010–012` / `FX-12` | Full gate applies with zero relaxation (cleanup on end/cancel/error/expiry, SW restart, tab navigation/close, `R09`/`R14` lifecycle verification). |
| AC-19 | **B** | `EXP-011` / `FX-13` | Applicable to ChatGPT-to-PDF: 100/500/1,000 actual PDF-page benchmark target retained pending actual M8 validation on Windows hardware, plus segmentation consent or clear failure; DOCX/generic benchmarks deferred. |
| AC-20 | **A** | `G10 / G12` / audit | Full gate applies (FOSS dependency/font license inventory, locked installs, security audit, Chrome Web Store policy compliance, no unauthorized scope changes). |

## Public Beta Owner Acceptance Decision (17 December 2026)

**Live Functional and Fidelity Acceptance: PARTIAL PASS**

- **Verified:**
  - Latest 82-page live PDF successfully generated.
  - Previously missing `Python Agent` and `verify_gemini.py` code endings are present.
  - Representative tables, mathematics, multilingual content, code, and SVG diagrams rendered successfully.
- **Outstanding (retained in known-issues backlog; not marked passed):**
  - Shared-conversation `unproven-edge` incomplete-coverage warning.
  - Cross-origin image capture limitations (ADR 063).
  - Live interactive 1,000-page Chrome export verification.
  - Remaining live compatibility and completeness acceptance tests.

**Owner decision (17 December 2026):** The owner accepts the documented partial fidelity and performance status for **Public Beta distribution**. Do not reopen development for these limitations at this stage; prioritize remediation based on actual user feedback, except for critical security, privacy, or confirmed content-loss defects requiring immediate attention. All outstanding items remain in the known-issues backlog, no unverified acceptance criterion is marked passed, and no guaranteed complete capture or 1,000-page live export support is claimed. This approval applies to Public Beta, not unconditional full production acceptance.
