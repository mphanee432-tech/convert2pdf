# POC-02/03 — Dynamic and virtualized capture


Read root `AGENTS.md`, `docs/GUARDRAILS.md`, relevant requirements/architecture, `docs/ACCEPTANCE_CRITERIA.md` and `docs/PROJECT_STATUS.md` before changing files. Inspect repository and existing changes; work inside it. Local-only runtime, free/open-source dependencies, no unapproved permissions, no captured private data or real browser profile, no scope creep. Use Windows-compatible commands. Follow the standing commit and push approval in AGENTS.md. Publishing requires explicit owner approval. If blocked, report it and continue independent safe work only. Do not mark unexecuted checks passed.


## Objective
Prove reliable capture order, deduplication and safe termination before full site adapter. AC-01–03/09/18 subset.

Create deterministic ChatGPT-like fixtures with known message IDs, active branch, identical repeated prompts, virtualized/recycled elements, nested scroll, lazy loading, streaming and expansion traps. Capture both directions as needed, stabilize using bounded observations, preserve ordering with stable IDs/anchors; hashes alone cannot identify a unique message. Detect scroll limit and uncertain coverage, cancel and restore scroll; test navigation and tab closure. Preserve scope and source-tab ownership. Use allowed expansion only, never submit. Record exact known vs captured IDs; test missing count, overlap and repeated text. Optional manual test on a user-approved non-sensitive ChatGPT conversation only; never upload or commit captures. No undocumented private API dependence. Do not claim comprehensive real ChatGPT support from synthetic fixtures.

## Acceptance
All expected IDs exactly once and in order on supported synthetic fixtures; legitimate repeated text retained; infinite/timeout warning, cancellation, scroll restoration where possible; explicit blockers for unknown coverage. Document adapter assumptions and failure modes.


## Completion report
Record files changed, commands and actual results, manual checks still needed, limitations and guardrail review. Update `docs/PROJECT_STATUS.md` with evidence paths. For experiments write a small report in `experiments/<experiment>/RESULTS.md` including versions, input fixture, actual outcomes, failed approaches, recommendation and next decision. No production claims from a prototype. Stop after this task for owner review.
