# POC-01 — First static capture and Markdown


Read root `AGENTS.md`, `docs/GUARDRAILS.md`, relevant requirements/architecture, `docs/ACCEPTANCE_CRITERIA.md` and `docs/PROJECT_STATUS.md` before changing files. Inspect repository and existing changes; work inside it. Local-only runtime, free/open-source dependencies, no unapproved permissions, no captured private data or real browser profile, no scope creep. Use Windows-compatible commands. Follow the standing commit and push approval in AGENTS.md. Publishing requires explicit owner approval. If blocked, report it and continue independent safe work only. Do not mark unexecuted checks passed.


## Objective
Prove user-triggered HTML → draft UDM → local Markdown end-to-end on synthetic localhost HTTP fixture. AC-04/10/14/17 subset.

Implement minimal versioned typed runtime schema and DOM extraction for headings, paragraph/marks, lists, code, links, simple table, mathematical Unicode and multilingual text. Fixture contains known expected data including Telugu/Hindi/Arabic/Chinese and repeated text. Preserve code whitespace and code points; serialize robust fences/escaping. Inject only on user action with activeTab/scripting; add download capability only if justified. Download UTF-8 MD, safe filename. Use a local dev-only fixture server; no runtime backend. Verify expected blocks and Markdown AST or independent expected text, no unauthorized requests. Do not hardcode outputs to fixture. Test invalid URL and basic unsupported-content warning. Leave PDF/DOCX/scrolling and real-site support out. If browser testing unavailable distinguish unit/integration from manual proof.

## Acceptance
Build/checks pass, exact fixture oracle, user-action local download verified or explicitly pending manual, no new broad permissions. Record schema gaps for later experiments.


## Completion report
Record files changed, commands and actual results, manual checks still needed, limitations and guardrail review. Update `docs/PROJECT_STATUS.md` with evidence paths. For experiments write a small report in `experiments/<experiment>/RESULTS.md` including versions, input fixture, actual outcomes, failed approaches, recommendation and next decision. No production claims from a prototype. Stop after this task for owner review.
