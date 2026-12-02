# POC-05 — PDF quality and direct download feasibility


Read root `AGENTS.md`, `docs/GUARDRAILS.md`, relevant requirements/architecture, `docs/ACCEPTANCE_CRITERIA.md` and `docs/PROJECT_STATUS.md` before changing files. Inspect repository and existing changes; work inside it. Local-only runtime, free/open-source dependencies, no unapproved permissions, no captured private data or real browser profile, no scope creep. Use Windows-compatible commands. Follow the standing commit and push approval in AGENTS.md. Publishing requires explicit owner approval. If blocked, report it and continue independent safe work only. Do not mark unexecuted checks passed.


## Objective
Find high-fidelity local PDF path under least privilege. AC-11/15 subset.

Generate reconstructed HTML from draft UDM with safe local fonts/math/assets; print CSS for A4/A3/Letter, margins and pagination; representative wide tables/code, long text, equations and multilingual fixtures. Test browser print via manual save in actual extension context; automated Playwright page.pdf may inspect print rendering in development only, not prove product direct download. Compare a browser-compatible FOSS direct PDF candidate (PDFKit/fontkit or justified alternative) in isolated experiment; no debugger permission, remote backend or screenshot-only main path. Verify PDF text selection/extraction, visual shape, clipping, page count and resource use. Record per-format limitations and actual output samples (synthetic only). Distinguish print dialog opened from PDF saved; export-all may require separate print.

## Acceptance
Quality path demonstrates searchable ordinary text, readable math and no unexpected clipping on supported fixtures, or reports failure. Direct path accepted only with comparable fidelity/permissions; otherwise retain print fallback. Identify pagination and multilingual limitations; no guarantee of automatic download.


## Completion report
Record files changed, commands and actual results, manual checks still needed, limitations and guardrail review. Update `docs/PROJECT_STATUS.md` with evidence paths. For experiments write a small report in `experiments/<experiment>/RESULTS.md` including versions, input fixture, actual outcomes, failed approaches, recommendation and next decision. No production claims from a prototype. Stop after this task for owner review.
