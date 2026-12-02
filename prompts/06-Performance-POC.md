# POC-08/09 — Large documents, lifecycle and privacy


Read root `AGENTS.md`, `docs/GUARDRAILS.md`, relevant requirements/architecture, `docs/ACCEPTANCE_CRITERIA.md` and `docs/PROJECT_STATUS.md` before changing files. Inspect repository and existing changes; work inside it. Local-only runtime, free/open-source dependencies, no unapproved permissions, no captured private data or real browser profile, no scope creep. Use Windows-compatible commands. Follow the standing commit and push approval in AGENTS.md. Publishing requires explicit owner approval. If blocked, report it and continue independent safe work only. Do not mark unexecuted checks passed.


## Objective
Measure scalability and test privacy/lifecycle guardrails; no unconditional 1000-page claim. AC-17–20 subset.

Create deterministic text-heavy, mixed math/table and image-heavy fixtures targeting actual 100/500/1000 PDF pages. Measure capture and each available exporter separately; record hardware/OS/browser, versions, message/block/equation counts, asset bytes, actual PDF pages, elapsed time, peak memory measurement method, temp storage, output size and diagnostics. Ramp size safely; stop at resource limits rather than crash user browser. Test chunk persistence, cancellation, quota failure, worker restart, tab closure and cleanup/expiry/re-export. Simulate unavailable asset origins and hostile HTML/SVG/messages; verify built manifest and extension network requests using synthetic fixtures; distinguish normal source page traffic. Confirm offline conversion after capture. Segmentation only after user approval, no silent truncation. For unimplemented exporters record not run. Propose measurable resource budgets based on evidence; no fabricated benchmarks.

## Acceptance
Reproducible measurements and honest pass/fail/blocked table, documented resource bounds and cleanup/privacy evidence. Report any unmet target and remediation options; owner must approve release criterion changes. Recommend stack/schema decisions for M1 review, not automatic feature removal.


## Completion report
Record files changed, commands and actual results, manual checks still needed, limitations and guardrail review. Update `docs/PROJECT_STATUS.md` with evidence paths. For experiments write a small report in `experiments/<experiment>/RESULTS.md` including versions, input fixture, actual outcomes, failed approaches, recommendation and next decision. No production claims from a prototype. Stop after this task for owner review.
