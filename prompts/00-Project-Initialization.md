# INIT-001 — Initialize the repository


Read root `AGENTS.md`, `docs/GUARDRAILS.md`, relevant requirements/architecture, `docs/ACCEPTANCE_CRITERIA.md` and `docs/PROJECT_STATUS.md` before changing files. Inspect repository and existing changes; work inside it. Local-only runtime, free/open-source dependencies, no unapproved permissions, no captured private data or real browser profile, no scope creep. Use Windows-compatible commands. Follow the standing commit and push approval in AGENTS.md. Publishing requires explicit owner approval. If blocked, report it and continue independent safe work only. Do not mark unexecuted checks passed.


## Objective
Create a minimal buildable MV3 WXT React/TypeScript extension on Windows, not a full converter.

## Tasks
1. Inspect installed Node, npm, pnpm, Git; report missing prerequisites. If needed guide owner to official installers, do not change system security or install outside repo without approval.
2. Inspect existing repo. Initialize Git only if absent. Use documented WXT initializer (https://wxt.dev/guide/installation); if nonempty directory prevents scaffolding, use temporary sibling after approval or safe in-repo staging, merge reviewed files without overwriting docs. Pin dependencies via lockfile. Use React/TS, pnpm, MV3; minimal popup with placeholder status, no false export claim.
3. Configure TypeScript strict, lint, formatter, Vitest, and a small deterministic test. Set up Playwright testing configuration if feasible, using isolated profile/bundled Chromium. Add scripts typecheck/lint/test/test:e2e/build as supported; report missing checks. Add gitignore for node_modules, build artifacts, private output and test profiles. Record dependencies/license notices; do not choose a project license.
4. Build and report actual unpacked extension directory and manual load steps. Avoid unnecessary manifest permissions; no persistent all-site content scripts, debugger or remote code.

## Acceptance
Build succeeds; strict type check/lint/unit test executed; docs preserved; minimal popup loadable (manual Chrome evidence if owner tests, otherwise unverified); manifest inspected. No PDF/DOCX, real ChatGPT capture, advanced UI or scrolling in this task. Next prompt 01 after review.


## Completion report
Record files changed, commands and actual results, manual checks still needed, limitations and guardrail review. Update `docs/PROJECT_STATUS.md` with evidence paths. For experiments write a small report in `experiments/<experiment>/RESULTS.md` including versions, input fixture, actual outcomes, failed approaches, recommendation and next decision. No production claims from a prototype. Stop after this task for owner review.
