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
