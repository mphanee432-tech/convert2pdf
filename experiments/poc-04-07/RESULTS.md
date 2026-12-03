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

## POC-04/07-03A — Browser math and multilingual visual fidelity, 2026-12-03

Evaluated browser-native MathML rendering and all 16 Unicode cases from the existing `fixture.html` and independent `oracle.json` without adding renderer libraries, fonts, production code changes or external network requests.

### Environment and computed font measurements

- **Browser:** Bundled Chromium `159.0.8154.6` (Playwright `1.65.1`)
- **Viewport:** `1280 × 720`
- **OS / runtime:** `Windows_NT 10.0.26300 (win32)`, Node.js `26.8.1`, pnpm `12.6.0`
- **Computed fonts:**
  - `#native math`: `fontFamily: "math"`, `fontSize: "16px"`
  - `#native pre`: `fontFamily: "monospace"`, `fontSize: "13px"`
  - All 16 `p[data-kind="unicode"]` elements: `fontFamily: "\"Times New Roman\""`, `fontSize: "16px"` (OS/browser font fallback renders non-Latin, emoji and mathematical alphanumeric glyphs; computed CSS `fontFamily` does not expose which system fallback font was selected)

### Mathematics rendering and layout findings

- **Native MathML (`#native`):** Verified `<math>` in the MathML namespace containing `<mfrac><mi>a</mi><mi>b</mi></mfrac>`. The numerator (`6.34 × 5 px`, bottom `1115.78`) rendered vertically above the denominator (`6.13 × 8 px`, top `1118.13`, `2.35 px` separation for the fraction bar) inside a `8.34 × 15.34 px` `<mfrac>` box, confirming stacked native fraction layout.
- **Confirmed layout/fidelity issues:**
  1. **Vertical box overflow on `#native`:** The stacked MathML fraction inside unstyled `<pre>` measured `scrollHeight: 22 px` vs. `clientHeight: 18 px` (`height: 17.59 px`), a **4 px vertical overflow**. Because `overflowY` is `visible`, nothing was clipped in the raw fixture, but production PDF/HTML containers with `overflow: hidden` or tight line-height would clip stacked native MathML vertically.
  2. **Compact inline sizing:** At default `<pre>` styling, the stacked fraction glyphs measured `5 px` (numerator) and `8 px` (denominator) tall, indicating that reconstructed HTML/PDF needs explicit math font sizing and line-height headroom for legibility.
  3. **No TeX renderer:** The 13 literal TeX strings render as raw text in browser-native HTML. Native MathML support does not prove KaTeX or MathJax compatibility.
- **Source integrity and fallback diagnostics:** All 17 math IDs matched `oracle.json` in order. `#duplicate` yielded exactly one logical equation (`x^2`) without double counting its hidden visual span. `#missing` remained `source: null` (`source-unavailable`); `#broken-mathml` and `#unsafe` remained `inert-text` (`markup-text-only`); `#macro` and `#broken-tex` remained `literal-tex` (`syntax-unvalidated`). Zero DOM mutations, zero resource requests, zero script dialogs/errors, and zero active `img`, `script`, or `[onerror]` elements were observed.

### Multilingual and Unicode findings

- **Oracle comparison:** All 16 Unicode cases (`english`, `telugu`, `hindi`, `sanskrit`, `tamil`, `arabic`, `mixed-bidi`, `chinese`, `japanese`, `korean`, `greek-text`, `decomposed`, `precomposed`, `zwj`, `variation`, `math-alphabet`) preserved their exact DOM strings and exact Unicode scalar sequences (`codePoints`) from `oracle.json`.
- **Normalization and bidi checks:** `decomposed` (`[101, 769]`) remained strictly distinct from `precomposed` (`[233]`), while both measured `7.11 × 17 px`. Under `dir="auto"`, `arabic` and `mixed-bidi` resolved to `computedDirection: "rtl"`, and LTR scripts resolved to `"ltr"`.
- **Layout overflow:** All 16 cases had non-zero bounding boxes (`textWidth: 7.11–99.47 px`, `textHeight: 17 px`) with zero horizontal or vertical overflow (`horizontalOverflow: false`, `verticalOverflow: false`).
- **Unverified glyph-shaping cases:** DOM code-point equality, non-zero bounding boxes, and temporary local screenshots (written under gitignored `test-results/math-focused/` and not committed) do **not** prove correct glyph shaping. Telugu, Hindi, Sanskrit, Tamil conjuncts/matras, Arabic contextual shaping, mixed RTL/LTR visual order, CJK, Greek, combining-accent placement (`é` vs `é`), ZWJ emoji (`👩‍💻`), heart variation selector (`♥️`), and mathematical alphanumerics (`𝔸𝑥`) all remain unverified for visual glyph shaping pending owner review in Windows Chrome.

### Manual visual review instructions (Windows Chrome)

1. Open `G:\AI Tools and Resources\Gpt To PDF\Projects\experiments\poc-04-07\fixture.html` directly in regular Windows Chrome (no server or network access required; CSP blocks external resources and scripts).
2. Inspect `#native` (`native-mathml`): confirm `a/b` renders as a legible stacked fraction without clipping, and note whether the small default size is readable.
3. Inspect `#duplicate`, `#missing`, `#broken-mathml`, and `#unsafe`: confirm no broken image icon or alert dialog appears and raw escaped markup stays literal text.
4. Inspect the 16 multilingual lines at the bottom:
   - Check Telugu (`తెలుగు`), Hindi (`हिन्दी`), Sanskrit (`संस्कृतम्`), and Tamil (`தமிழ்`) for proper conjuncts/vowel signs (no detached dotted circles or tofu boxes).
   - Check Arabic (`العربية`) and mixed bidi (`العربية ABC 123`) for connected right-to-left Arabic glyphs and expected visual order.
   - Check Chinese (`中文`), Japanese (`日本語`), Korean (`한국어`), and Greek (`Ελληνικά`) for missing glyphs.
   - Compare `decomposed` (`é`) and `precomposed` (`é`) visually for proper accent alignment.
   - Check ZWJ emoji (`👩‍💻` renders as one woman technologist glyph, not two separate emoji), variation selector (`♥️` renders as red emoji heart rather than plain monochrome symbol, or note whichever Windows Chrome shows), and mathematical alphanumerics (`𝔸𝑥` renders blackboard-bold A and italic x, not tofu).
5. Record the Windows Chrome version and any visual defects observed.

### Owner manual visual verification (Windows Chrome) — 2026-12-03

Recorded separately from the automated Chromium measurements above:

- **Status:** **Passed** (POC-04/07-03A manual visual verification completed by the product owner on 2026-12-03).
- **MathML:** The native MathML fraction (`#native`) was stacked correctly and readable in regular Windows Chrome.
- **Multilingual / Unicode:** All 16 multilingual/Unicode samples appeared visually correct.
- **Reported defects:** No specific visual defects were reported.
- **Preserved caveats:** The regular Windows Chrome version string was not supplied. The automated 4 px vertical box overflow on `#native <pre>` (`scrollHeight: 22 px` vs. `clientHeight: 18 px`, unclipped when `overflowY: visible`) remains documented for future container styling.

### Remaining renderer-specific evaluation needs

- Separate renderer-specific evaluation (KaTeX and/or MathJax) for TeX rendering, visual-to-source pairing in real renderer DOM, macro/error fallbacks, and local font bundling.
- PDF print pagination/sizing and DOCX/OMML editability remain separate milestones (POC-05, POC-06). POC-04/07 is **not** complete.

### POC-04/07-03A verification — 2026-12-03

| Verification command | Exit | Result |
|---|---:|---|
| `pnpm exec playwright test -c experiments/poc-04-07 --workers=1 --output=test-results/math-focused` | 0 | 5 passed in 25.4 s (3 extraction + 2 visual/Unicode fidelity tests; `PLAYWRIGHT_BROWSERS_PATH=D:/DevCache/Playwright`) |
| `pnpm typecheck` | 0 | Strict TypeScript and WXT preparation passed (8.4 s) |
| `pnpm lint` | 0 | ESLint and Prettier passed; explicit ESLint and Prettier checks on `visual-fidelity.spec.js` also passed |
| `pnpm test` | 0 | 19 Vitest tests passed in 4 files (7.8 s) |
| `pnpm build` | 0 | Unchanged Chrome MV3 production build, 340.26 kB in 9 files (`activeTab` and `scripting` only) |
| `pnpm test:e2e` | 0 | Rebuilt Chrome MV3 and passed 17/17 Playwright tests in 2.8 m with zero retries |
| `git diff --check` | 0 | Passed |

Note: Although all 17 Playwright E2E tests passed in this run, **E2E-001** (intermittent hidden/visible-source popup-discovery failures) and the earlier unexplained POC-04/07-02 first-run timeout remain **open** because neither root cause has been fixed. Temporary screenshots were written under gitignored `test-results/math-focused/` and were not committed. POC-04/07-03A automated and owner manual visual verification both passed (with the regular Chrome version unsupplied and the 4 px `#native` overflow preserved); POC-04/07 overall remains in progress pending separately approved renderer evaluation.

## POC-04/07-03B — KaTeX 0.19.1 local renderer evaluation, 2026-12-03

Approved by the product owner (Option A, confirmed 2026-12-03: retain `katex@0.19.1` as an experimental-only `devDependency`; this does not authorize production integration, production CSP relaxation, or future dependency additions). Evaluates actual KaTeX DOM output, `<annotation encoding="application/x-tex">` source recovery, visual duplicate suppression, offline font loading, CSP behavior, and hostile-TeX safeguards against the independent `oracle.json`. Experimental measurements below are not production guarantees.

### Dependency, license and asset audit

- **Installed devDependency:** `katex@0.19.1` (`MIT`, `node_modules/katex/LICENSE` verified). Transitive dependency: `commander@15.1.0` (`MIT`, CLI-only, not bundled in browser).
- **Security audit:** `pnpm audit --json` reported **0 vulnerabilities** across 282 reported dependencies.
- **Measured Chrome-relevant local runtime assets:** `katex.min.js` (273,081 B), `katex.min.css` (24,793 B), and 20 `.woff2` font files (259,792 B) = **557,666 B (~545 kB)** total. Production MV3 bundle remains unchanged (`340.26 kB`, `activeTab` and `scripting` only) because `katex` is dev-only.

### Rendering, extraction, CSP and security findings

- **Oracle TeX rendering (13 `literal-tex` cases, `trust: false`, `maxExpand: 1000`, `maxSize: 10`, `throwOnError: true`):**
  - **12/13 rendered cleanly** (`inline`, `display`, `fraction`, `radical`, `scripts`, `calculus`, `matrix`, `aligned`, `cases`, `greek`, `macro`, `duplicate`). `#display` (`\[E=mc^2\]`) required stripping outer `\[...\]` delimiters and passing `displayMode: true`. `#macro` (`\newcommand{\RR}{\mathbb{R}}\RR`) rendered cleanly in KaTeX `0.19.1`.
  - **Exact source recovery & duplicate suppression:** `extractKatexMath()` recovered exact TeX from `.katex-mathml math annotation[encoding="application/x-tex"]` for all 12 rendered cases, confirmed `visualTwins: 1` (`.katex-html[aria-hidden="true"]`) with zero double counting, and left the DOM unchanged.
  - **1/13 expected parse failure:** `#broken-tex` (`\frac{1}{`) threw `KaTeX parse error: Unexpected end of input in a macro argument, expected '}' at end of input: \frac{1}{` under `throwOnError: true` and produced an explicit `.katex-error` node under `throwOnError: false` without fabricating an equation.
- **Offline font loading & CSP discovery:**
  - Chromium loaded 6 local `.woff2` files (`KaTeX_Main-Regular`, `KaTeX_Math-Italic`, `KaTeX_Size1-Regular`, `KaTeX_Size3-Regular`, `KaTeX_Size4-Regular`, `KaTeX_AMS-Regular`) from `127.0.0.1` with **zero external requests**.
  - **Confirmed CSP requirement (experimental test server only):** KaTeX's `.katex-html` output uses inline `style="..."` attributes for box positioning; `style-src 'self'` blocked them with CSP violations. Using `style-src-elem 'self'; style-src-attr 'unsafe-inline'` (keeping `script-src 'none'`, `img-src 'none'`, `connect-src 'none'`, `font-src 'self'`) rendered cleanly with zero CSP errors in the isolated test server. No production CSP relaxation is authorized; any future production KaTeX preview/PDF rendering would require explicit CSP and sanitization review.
  - **Layout note:** Six inline KaTeX hosts (`inline`, `fraction`, `radical`, `scripts`, `calculus`, `macro`) showed unclipped vertical box overflow (`verticalOverflow: true`, `clipped: false`) out of default unstyled `<div>` line boxes, confirming that future reconstructed HTML/PDF math containers must avoid `overflow: hidden` and provide vertical headroom.
- **Hostile TeX & DoS safeguards:** Macro bomb (`\def\a{\a\a}\a`) terminated via `maxExpand: 1000`; `\href{javascript:alert(1)}`, `\url{...}`, `\includegraphics{...}`, and `\htmlData{foo=bar}{x}` produced zero `a[href]`, zero `img`, zero `[data-foo]`, zero external requests, and zero script dialogs/errors; `\rule{1000em}{1000em}` was clamped by `maxSize: 10`. Over-budget extractor traversal (`16,384` nodes, `262,144` UTF-16 units, `32` attributes) returned empty case lists.
- **Remaining open scope:** MathJax 4 (`<mjx-container>`) remains unevaluated (deferred per Option A); PDF pagination/print (POC-05) and DOCX/OMML (POC-06) remain separate milestones.

### POC-04/07-03B verification — 2026-12-03

| Verification command | Exit | Result |
|---|---:|---|
| `pnpm typecheck` | 0 | Strict TypeScript and WXT preparation passed |
| `pnpm lint` | 0 | ESLint and Prettier passed; explicit ESLint and Prettier checks on `katex-extract.ts` and `katex-eval.spec.js` also passed |
| `pnpm test` | 0 | 19 Vitest tests passed in 4 files (3.7 s) |
| `pnpm exec playwright test -c experiments/poc-04-07 --workers=1 --output=test-results/math-focused` | 0 | 8 passed (3 extraction + 3 KaTeX evaluation + 2 visual/Unicode fidelity; `PLAYWRIGHT_BROWSERS_PATH=D:/DevCache/Playwright`) |
| `pnpm build` | 0 | Unchanged Chrome MV3 production build, 340.26 kB in 9 files (`activeTab` and `scripting` only) |
| `pnpm test:e2e` (initial run) | 1 | Rebuilt Chrome MV3; **16 passed, 1 failed** in 2.9 m (known intermittent E2E-001 visibility failure in `conversation.spec.js:472`, `source visible` test: `Expected: "visible", Received: "hidden"`) |
| `pnpm test:e2e` (isolated rerun, Option B) | 0 | Rebuilt Chrome MV3 (`340.26 kB`); **17 passed, 0 failed** in 3.0 m with zero retries |
| `pnpm audit --json` | 0 | 0 vulnerabilities across 282 reported dependencies |
| `git diff --cached --check` | 0 | Passed |

Both E2E runs are preserved above. Passing the isolated rerun satisfies the POC-04/07-03B verification gate, but **E2E-001** and the earlier unexplained POC-04/07-02 first-run timeout remain **open and deferred**. No production code, manifest permissions, production CSP, or E2E harness files were modified. POC-04/07 overall remains in progress.

## POC-04/07-03C — MathJax 4.1.3 CHTML recognition and source recovery, 2026-12-03

The product owner reversed the earlier MathJax deferral and explicitly approved installing `mathjax@4.1.3` (and its single transitive font package `@mathjax/mathjax-newcm-font@4.1.3`) as an experimental-only `devDependency` to validate `MAT-006`. SVG output was not evaluated in this experiment and remains unverified. Experimental measurements below are not production guarantees.

### Dependency, license and resource evidence

- **Installed devDependencies:** `mathjax@4.1.3` (`Apache-2.0`, `node_modules/mathjax/LICENSE` verified; 19.97 MB unpacked, 106 files) and transitive `@mathjax/mathjax-newcm-font@4.1.3` (`Apache-2.0` declared in `package.json`, New Computer Modern / GUST font heritage; 49.25 MB unpacked, 1,124 files; **no top-level LICENSE file shipped inside the font package**, a G10 notice gap if ever considered for production bundling).
- **Security audit:** `pnpm audit --json` reported **0 vulnerabilities** across 284 reported dependencies.
- **Measured CHTML asset footprint:** `tex-chtml.js` (997,445 B), `tex-mml-chtml.js` (997,558 B), `ui/safe.js` (6,375 B), and 105 `.woff2` font files in `@mathjax/mathjax-newcm-font/chtml/woff2/` (1,623,040 B / ~1.55 MB), plus dynamic JS font chunks (e.g. `chtml/dynamic/double-struck.js`). Production MV3 bundle remains unchanged (`340.26 kB`, `activeTab` and `scripting` only).

### Source-recovery, duplicate suppression, offline and security findings

- **DOM-only extraction (`extractMathJaxMath()`):** Never accesses `window.MathJax` or page JS globals, never reconstructs TeX from glyphs, and bounds traversal (`16,384` nodes, `262,144` UTF-16 units, `32` attributes).
- **Key MathJax vs. KaTeX source-recovery difference:** Across 16 evaluated sections (13 `literal-tex` cases + `native` MathML + `missing` + 1 independent repeated `inline` equation):
  - **0/16 exposed `<annotation encoding="application/x-tex">` in the DOM.** Standard MathJax 4.1.3 CHTML does **not** expose original TeX source in `<mjx-container>`; only `<mjx-assistive-mml>` MathML is accessible in the DOM.
  - **14/16 recovered assistive MathML** (`inline`, `display`, `fraction`, `radical`, `scripts`, `calculus`, `matrix`, `aligned`, `cases`, `greek`, `macro`, `native`, `duplicate`, `repeat-inline`) with explicit diagnostic `tex-source-unavailable-mathml-only`, `visualTwins: 1` (`:scope > mjx-math`) suppressed (zero double counting), order and repeated independent equations preserved, and `native` `<mfrac>` structurally matching `oracle.json`.
  - **2/16 had no container (`none` / `source-unavailable`):** `missing` (unavailable source) and `broken-tex` (`\frac{1}{`), because MathJax's TeX delimiter scanner skips unbalanced `{` inside `\(...\)` and leaves raw text untouched rather than emitting `<mjx-merror>` (unlike KaTeX's direct `renderToString` parse error).
- **Offline loading & CSP requirements (isolated test server only):**
  - Mapping `loader.paths` (`mathjax`, `mathjax-newcm`) and `chtml.fontURL` to `127.0.0.1` loaded 6 local `.woff2` files and 1 dynamic font chunk (`double-struck.js`) with **zero external requests**.
  - **Confirmed CSP findings:** MathJax 4 CHTML requires `script-src 'self'`, `style-src-elem 'self' 'unsafe-inline'` (injected `<style>` tags), `style-src-attr 'unsafe-inline'`, and `font-src 'self'`. Additionally, MathJax 4's default speech enrichment attempts to spawn a **`blob:` Web Worker** (blocked by strict `script-src 'self'`); setting `menuOptions.settings.enrich: false` prevented the `blob:` worker cleanly. No production CSP relaxation is authorized.
- **Hostile TeX & security findings (`ui/safe`, `maxMacros: 1000`, `maxBuffer: 5120`, `URLs: "none"`):**
  - Macro bomb (`\def\a{\a\a}\a`) produced bounded `<mjx-merror>` (`mathjax-error` / `mathjax-tex-error`).
  - `\href{javascript:alert(1)}`, `\url{https://invalid.example/trap}`, and `\require{https://invalid.example/evil.js}` produced zero `javascript:`/`http` links, zero `<img>`, zero external requests, and zero script dialogs/errors.
  - **Confirmed `ui/safe` layout limitation:** Unlike KaTeX's `maxSize: 10`, MathJax 4 `ui/safe` did **not** clamp `\rule{1000em}{1000em}`, which rendered at **`16,176 × 17 px`**. Any future host displaying MathJax output must enforce CSS container width/overflow bounds.
  - All 14 rendered CHTML containers also showed unclipped vertical box overflow (`clipped: false`) out of unstyled `<div>` line boxes.
- **Remaining validation:** MathJax SVG output, PDF print/pagination (POC-05), and DOCX/OMML editability (POC-06) remain unverified.

### POC-04/07-03C verification — 2026-12-03

| Verification command | Exit | Result |
|---|---:|---|
| `pnpm exec playwright test -c experiments/poc-04-07 --workers=1 --output=test-results/math-focused` | 0 | **11 passed** in 13.2 s (3 extraction + 3 KaTeX + 3 MathJax + 2 visual/Unicode; `PLAYWRIGHT_BROWSERS_PATH=D:/DevCache/Playwright`) |
| `pnpm typecheck` | 0 | Strict TypeScript and WXT preparation passed (2.8 s) |
| `pnpm lint` | 0 | ESLint and Prettier passed; explicit ESLint and Prettier checks on `mathjax-extract.ts` and `mathjax-eval.spec.js` also passed |
| `pnpm test` | 0 | **19 Vitest tests passed** in 4 files (3.8 s) |
| `pnpm build` | 0 | Unchanged Chrome MV3 production build, 340.26 kB in 9 files (`activeTab` and `scripting` only) |
| `pnpm test:e2e` | 0 | Rebuilt Chrome MV3; **17 passed, 0 failed** in 2.7 m with zero retries |
| `pnpm audit --json` | 0 | 0 vulnerabilities across 284 reported dependencies |
| `git diff --cached --check` | 0 | Passed |

Note: Passing 17/17 E2E on this run satisfies the POC-04/07-03C verification gate, but **E2E-001** and the earlier unexplained POC-04/07-02 first-run timeout remain **open and deferred**. Production implementation, MathJax SVG output, PDF pagination/print (POC-05), and DOCX/OMML editability (POC-06) remain unverified.

## POC-04/07 formal closure — 2026-12-03

**Status:** **Closed by owner approval, with documented experimental limitations.** Production math functionality and V1 acceptance criteria (`AC-07`, `MAT-006`, and all other V1 requirements) remain **unverified and unchanged**.

### Consolidated evidence summary

- **Automated results (Chromium 159.0.8154.6 / Playwright 1.65.1 / Vitest 5.1.2, at commit `f0ce5c5`):**
  - **Corpus & extraction (POC-04/07-01/02):** 17/17 math cases accounted for against the independent `oracle.json` (12 supported, 5 limited/unavailable, 0 unexpected failures); native MathML verified for DOM structural equivalence only (not exact original markup bytes); 16/16 Unicode scalar sequences exact (`e + U+0301` kept distinct from `U+00E9`).
  - **Browser-native MathML & multilingual layout (POC-04/07-03A):** Stacked native MathML fraction verified with a measured 4 px unclipped vertical overflow in `<pre>` (`scrollHeight: 22 px` vs. `clientHeight: 18 px`); all 16 Unicode cases resolved expected `dir="auto"` direction (`arabic` / `mixed-bidi` -> `rtl`) with zero overflow/clipping.
  - **KaTeX 0.19.1 (POC-04/07-03B, dev-only):** 12/13 TeX cases rendered cleanly offline (`#broken-tex` gave expected parse error), exact TeX recovered from `<annotation encoding="application/x-tex">` with `visualTwins: 1` suppressed, 6 local `.woff2` fonts loaded with zero external requests, and `trust: false` / `maxExpand: 1000` / `maxSize: 10` enforced against hostile TeX.
  - **MathJax 4.1.3 CHTML (POC-04/07-03C, dev-only):** 14 cases recovered assistive MathML (`tex-source-unavailable-mathml-only`) with `visualTwins: 1` suppressed, order and independent repeated equations preserved, 6 local `.woff2` fonts + 1 dynamic font chunk loaded with zero external requests, and `ui/safe` + `maxMacros: 1000` blocking macro bombs, `javascript:`/`http` URLs, and `\require`.
- **Owner manual visual verification (POC-04/07-03A, 2026-12-03):** Passed in regular Windows Chrome — native MathML fraction was stacked and readable, all 16 multilingual/Unicode samples appeared visually correct, and no visual defects were reported (regular Chrome version string was not supplied).
- **Unverified / out-of-scope functionality:** Production math capture/rendering/export pipelines, UDM schema finalization, MathJax SVG output, production CSP/sanitization integration, PDF math fidelity, DOCX/OMML editability, and Node.js 24 LTS.

### Explicitly open risks and limitations

1. **Original TeX unavailable in tested standard MathJax CHTML:** Standard MathJax 4.1.3 CHTML exposed `0` `<annotation encoding="application/x-tex">` nodes; only assistive MathML was accessible in the DOM.
2. **MathJax SVG unverified:** Only CommonHTML (`mjx-container[jax="CHTML"]`) was evaluated.
3. **Oversized MathJax output:** MathJax 4 `ui/safe` did not clamp `\rule{1000em}{1000em}` (`16,176 × 17 px`), unlike KaTeX `maxSize: 10`; future host containers must enforce CSS size/overflow bounds.
4. **Production CSP and sanitization implications:** KaTeX required `style-src-attr 'unsafe-inline'` and MathJax CHTML required `style-src-elem 'self' 'unsafe-inline'`, `style-src-attr 'unsafe-inline'`, and `menuOptions.settings.enrich: false` (to avoid a `blob:` worker) in isolated test servers. No production CSP relaxation is authorized.
5. **Font redistribution license verification:** `@mathjax/mathjax-newcm-font@4.1.3` ships no top-level LICENSE file despite declaring `Apache-2.0` in `package.json`, and KaTeX font notices must be verified before any production bundling (G10).
6. **PDF math fidelity pending POC-05:** Vertical overflow on native MathML / KaTeX / MathJax containers, pagination, font bundling, and searchable text remain to be tested in POC-05.
7. **DOCX/OMML pending POC-06:** MathML-to-OMML conversion and actual Microsoft Word editability remain unverified.
8. **E2E-001 and earlier unexplained E2E timeout:** Both remain open and deferred despite passing 17/17 E2E at `f0ce5c5`.

### Next roadmap item

- **POC-05 — PDF feasibility** (`prompts/04-PDF-POC.md`): **prepared, not authorized for implementation** (awaits separate owner approval).
