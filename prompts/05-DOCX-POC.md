# POC-06 — DOCX and native equation feasibility


Read root `AGENTS.md`, `docs/GUARDRAILS.md`, relevant requirements/architecture, `docs/ACCEPTANCE_CRITERIA.md` and `docs/PROJECT_STATUS.md` before changing files. Inspect repository and existing changes; work inside it. Local-only runtime, free/open-source dependencies, no unapproved permissions, no captured private data or real browser profile, no scope creep. Use Windows-compatible commands. Follow the standing commit and push approval in AGENTS.md. Publishing requires explicit owner approval. If blocked, report it and continue independent safe work only. Do not mark unexecuted checks passed.


## Objective
Validate OOXML native editing and recoverable math before final schema. AC-08/12/15 subset.

Use reviewed FOSS docx.js candidate to generate headings, formatted runs, nested lists, tables with spans, hyperlinks, images, mixed script text and native OMML math. Map supported MathML/LaTeX structures without guessing; use safe visual fallback and structured warning for unsupported cases. Include fractions, roots, scripts, matrices, accents and arrays. Validate ZIP/XML package, relationships, no active content; check expected OMML structures and ordinary text. Test LibreOffice interoperability if available; actual Word manual editability/open-without-repair must be verified separately by owner if no licensed Word environment exists. Do not introduce a paid dependency or Word automation runtime. Document TOC/field refresh limitations.

## Acceptance
Valid DOCX with native structures on supported fixture; math fallback explicitly diagnosed. Report structural vs actual Word verification distinctly. Record mapping coverage and UDM changes needed; no unverified native equation claim.


## Completion report
Record files changed, commands and actual results, manual checks still needed, limitations and guardrail review. Update `docs/PROJECT_STATUS.md` with evidence paths. For experiments write a small report in `experiments/<experiment>/RESULTS.md` including versions, input fixture, actual outcomes, failed approaches, recommendation and next decision. No production claims from a prototype. Stop after this task for owner review.
