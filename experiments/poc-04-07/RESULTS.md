# POC-04/07-01 — Synthetic mathematics and Unicode corpus

Prepared on 2026-12-03. Corpus integrity verified; full verification blocked by pre-existing E2E-001. No extraction implementation.

The static fixture and separately stored oracle.json define 17 mathematical/fallback cases and 16 multilingual cases. The oracle is not computed from the HTML during tests. It records source strings, representation provenance, intended future disposition and Unicode scalar values. Counts describe corpus records, not extraction results.

Math covers inline/display TeX, nested fractions, radicals, scripts, integral/limit/sum, matrices, aligned expressions, cases, Greek/operators, custom macros, malformed TeX, native MathML, malformed MathML, unavailable source, duplicate visual/semantic representations and unsafe markup. Disposition labels are acceptance expectations for later extraction, not implemented warning codes. Native MathML source is literal fixture markup; browser serialization may differ. TeX is literal text, without a renderer. The unavailable-source record has null source; no equation is inferred. The duplicate record represents one logical equation with two representations. Malformed and unsafe markup is escaped inert text, never active HTML.

Unicode covers English, Telugu, Hindi, Sanskrit, Tamil, Arabic, mixed RTL/LTR, Chinese, Japanese, Korean, Greek, decomposed and precomposed accents, ZWJ emoji, variation selectors and mathematical alphanumeric symbols. oracle.json stores exact strings and independent numeric code-point sequences. The decomposed e + U+0301 must remain distinct from U+00E9.

Vitest checks IDs, counts, source presence, scalar sequences and absence of executable or remote-resource elements. These are corpus integrity checks only. No real conversations, remote resources, fonts, renderer dependencies, networking or extension changes were added. The MathML namespace URI is an identifier, not a fetched asset. The unsafe URL is escaped test text. The restrictive fixture CSP disables resource loading and script execution.

Not tested: extraction, actual KaTeX/MathJax output, browser visual shaping or font coverage, equation rendering fidelity, sanitization implementation, PDF output, OMML or Word editability. No UDM decisions are finalized. Native malformed MathML parsing is not exercised by the escaped case.

The next proposed task, requiring owner review, is bounded extraction of accessible literal TeX and native MathML, with duplicate-representation diagnostics and exact source comparisons. Renderer-specific fixtures and visual shaping need separately approved evaluation. E2E-001 remains open from POC-02/03.

## Actual verification — 2026-12-03

| Command | Exit | Result |
|---|---:|---|
| pnpm typecheck | 0 | WXT preparation and strict TypeScript passed after using existing Vite raw/JSON imports |
| pnpm lint | 0 | ESLint and configured Prettier checks passed |
| pnpm test | 0 | 19 tests passed in 4 files, including 4 corpus tests |
| pnpm build | 0 | Unchanged Chrome MV3 production build, 340.26 kB |
| pnpm test:e2e | 1 | Fresh production rebuild; 15 passed, 2 failed in 3.7 minutes |
| git diff --check | 0 | Passed |

Additional explicit Prettier checks passed for the new HTML and JSON, which are outside the existing configured formatting paths. Initial checks exposed an overbroad security assertion matching escaped text and unavailable Node filesystem type declarations. The assertion now inspects actual tag lexemes; fixture inputs use existing Vite raw/JSON imports. Final checks above passed after these changes.

Both E2E failures were the existing normal-scheduling hidden/visible-source tests at conversation.spec.js:96: the expected popup target was absent after the unchanged five-second discovery window. These match previously recorded E2E-001 symptoms, before capture assertions. All 15 other browser regressions passed. Production code, existing fixtures and browser harnesses are unchanged. No new browser regression was observed; the unresolved cause of E2E-001 prevents claiming a fully green suite. No CDP investigation was reopened.

At the initial checkpoint, work remained local and uncommitted because the full verification gate failed; the prior closure-only exception did not apply. On 2026-12-03 the owner explicitly approved Option A: a one-time baseline-aware verification exception for POC-04/07-01 only, permitting this corpus commit with the latest Playwright result of 15 passed and 2 known E2E-001 failures. Existing error contexts confirm both failures are the unchanged hidden/visible-source popup-discovery tests; no new failure or test behavior change was observed. E2E-001 remains open, and no full-suite green result is claimed. This approval does not extend to future tasks or authorize extraction implementation.
