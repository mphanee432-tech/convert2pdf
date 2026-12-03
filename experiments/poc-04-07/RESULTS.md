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

## POC-04/07-02 — Accessible math extraction, 2026-12-03

The experiment reads the existing synthetic HTML in Chromium. Each marked math section supplies its ID and one source container. The fixture explicitly pairs a hidden visual with a marked source inside the same container and uses a literal placeholder to identify unavailable source. These conventions limit the findings to this fixture. Only the Playwright test reads the independent oracle.

| Cases | Source-recovery criterion | Limitation |
|---|---|---|
| `inline`, `display`, `fraction`, `radical`, `scripts`, `calculus`, `matrix`, `aligned`, `cases`, `greek` | Literal DOM text matches the oracle, including delimiters, backslashes and decoded ampersands | TeX syntax and rendering unvalidated |
| `native` | Browser XML serialization parses to the oracle's MathML tree, including namespace and ordered fraction operands | Original markup bytes unavailable from DOM |
| `duplicate` | One literal source from the explicitly paired representations | Separate sections retain independent identities |
| `macro`, `broken-tex` | Both literal strings retained with `syntax-unvalidated` | No macro expansion or TeX syntax validation. The malformed label comes from the oracle |
| `broken-mathml`, `unsafe` | Both escaped strings retained with `markup-text-only` | Neither supplies a native equation tree. No parsing, repair or activation |
| `missing` | Null source with `source-unavailable` | No equation recovered |

Traversal budgets for this experiment are 1,024 body nodes, 32 attributes per element and 65,536 UTF-16 units of text, element names and attribute names/values. A limit returns a distinct error and an empty case list. The extractor only reads the DOM. Serialized markup is untrusted data and has no rendering path in this experiment.

This exercises the source-recovery portions of AC-04 and AC-07 and the local resource and script checks relevant to AC-17. Renderer recognition, visual fallback, shaping, PDF and Word fidelity remain open. The next proposed experiment is a separately approved synthetic renderer fixture that checks whether an explicit association between a visual and its accessible source survives real renderer markup.

### Focused verification

On Windows with Node.js 26.8.1, pnpm 12.6.0 and Playwright 1.65.1, the three focused Chromium tests passed. The oracle comparison found **12 supported cases, 5 limited or unavailable cases, 0 unexpected case failures**. All 17 IDs appeared once in source order. The 14 recovered equation sources comprise 13 exact DOM TeX strings (including the macro and broken TeX) and one structurally equivalent MathML serialization. The remaining three records preserve two inert strings and one null source.

The fixture DOM was identical before and after extraction. The test observed zero resource requests, script dialogs, page errors or console errors, and found no active image, script or error-handler element. A separate test preserved two unrelated equations with identical source, including tabs, boundary whitespace, a newline and distinct composed/decomposed accents. Each of the three traversal limits returned its expected diagnostic.

| Verification command | Result |
|---|---|
| `pnpm exec playwright test -c experiments/poc-04-07 --workers=1 --output=test-results/math-focused` | Exit 0, 3 passed. Set `PLAYWRIGHT_BROWSERS_PATH=D:/DevCache/Playwright` to use the existing browser cache |
| `pnpm typecheck` | Exit 0 |
| `pnpm lint` | Exit 0. Explicit ESLint and Prettier checks on both new source files also passed |
| `pnpm test` | Exit 0, 19 tests in 4 files |
| `pnpm build` | Exit 0, Chrome MV3 output 340.26 kB. Manifest permissions are `activeTab` and `scripting` |
| `pnpm test:e2e` | Exit 1 on both runs. First run 14 passed, 3 failed (4.0 min). Isolated rerun 15 passed, 2 failed (2.8 min) |
| `git diff --check` | Exit 0 |

Both runs reproduced E2E-001 in the hidden-source and visible-source cases at `conversation.spec.js:96`. Each timed out after five seconds waiting for the popup target, before capture assertions. The first run overlapped other checks, including a production build, and also failed the missing IDs / unproven coverage / ordering conflict test at line 168 while waiting 18 seconds for the conversation page. That test passed on the isolated rerun. Its initial timeout has no confirmed cause. Only the isolated rerun's failures were exclusively E2E-001.

Diff and scope review found two experimental source/test files and two evidence documents. The original fixture, oracle, acceptance criteria, production code and E2E harness are unchanged. At the initial checkpoint, work remained local pending owner guidance. On 2026-12-03 the owner approved Option B: a one-time verification exception for POC-04/07-02 only, permitting commit and push while preserving both E2E outcomes (the first-run 14 passed / 3 failed result with its unexplained timeout and the isolated 15 passed / 2 failed rerun). The additional first-run timeout remains unexplained and is not claimed fixed; the two known E2E-001 failures remain open and deferred, and no full-suite green result is claimed. This exception does not waive future test gates or authorize POC-04/07-03.
