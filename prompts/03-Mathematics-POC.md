# POC-04/07 — Math extraction and multilingual corpus


Read root `AGENTS.md`, `docs/GUARDRAILS.md`, relevant requirements/architecture, `docs/ACCEPTANCE_CRITERIA.md` and `docs/PROJECT_STATUS.md` before changing files. Inspect repository and existing changes; work inside it. Local-only runtime, free/open-source dependencies, no unapproved permissions, no captured private data or real browser profile, no scope creep. Use Windows-compatible commands. Follow the standing commit and push approval in AGENTS.md. Publishing requires explicit owner approval. If blocked, report it and continue independent safe work only. Do not mark unexecuted checks passed.


## Objective
Validate math representations and source fidelity before freezing UDM. AC-04/07/08 subset.

Build fixtures with raw LaTeX, MathML, KaTeX and MathJax output, inline/display, scripts, nested fractions, roots, matrices, aligned/cases, sums, integrals, custom macros and malformed expressions. Preserve exact source LaTeX/MathML when accessible, avoid duplicate visual/hidden math, do not guess. Compare KaTeX and MathJax locally where justified; produce structured extraction and safe visual fallbacks, warning codes. Add multilingual exact codepoint corpus: Telugu, Hindi, Sanskrit, Tamil, Arabic/mixed bidi, Chinese/Japanese/Korean, Greek, combining marks, ZWJ emoji, variation selectors and mathematical alphabets. Check visual shaping in browser and report font coverage; do not download external fonts at runtime. Audit licenses. Test unsupported structures and unsafe TeX/MathML settings. Markdown LaTeX output must retain recoverable source.

## Acceptance
Independent expected equation counts and source strings preserved, no duplicate nodes, fallbacks diagnosed, codepoints unchanged. Record visual differences and renderer support. No claims of full PDF/Word math until their experiments.


## Completion report
Record files changed, commands and actual results, manual checks still needed, limitations and guardrail review. Update `docs/PROJECT_STATUS.md` with evidence paths. For experiments write a small report in `experiments/<experiment>/RESULTS.md` including versions, input fixture, actual outcomes, failed approaches, recommendation and next decision. No production claims from a prototype. Stop after this task for owner review.
