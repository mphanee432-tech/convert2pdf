# M4-01B — PDF Source-to-Export Fidelity Evidence Report

Date: 2026-12-07  
Branch: `feature/m4-pdf-export`  
Baseline commit: `8fae654c1d42362aee0d508190b1a7ba6931489d` (M4-01A)  
Task classification: Read-only diagnostic investigation (documentation-only diff; zero production source changes, zero new dependencies, zero manifest/permission changes).

---

## 1. Owner PDF Evidence and Verification Boundaries

Following M4-01A (`8fae654`), the product owner generated an actual **73-page A4 portrait PDF** from the longer *Explain Agentic AI* conversation in Windows Chrome.

**Observed artifact facts (owner review):**
- A4 portrait output with extractable text on all 73 pages.
- 52 PDF link annotations.
- 7 explicit unsupported-content notices (page 7 unsupported assistant message; page 21 SVG unsupported markup; pages 38 & 55 five cross-origin image warnings).
- 0 detected embedded raster images; page 23 contains a generated-image description without a visible raster image.
- All 12 designated long-content checkpoints and end-of-content markers present exactly once.
- Capture coverage declared `incomplete` with `stopReason: unproven-edge`.

**What this does NOT prove (preserved pending):**
- Same-session repeated PDF export in owner Chrome.
- Manual `Clear session` invalidation in owner Chrome.
- Complete source-to-export equivalence (checkpoint presence ≠ proven complete coverage).
- Full release-level PDF acceptance (`PDF-A10`/`PDF-A12`, `AC-11`, `AC-15`, `AC-19`).
- M4-01A review qualifications: `R09` cancelled-session live verification gap, `R14` concurrency verification gap, and retry scope broader than confirmed worker-wake errors.

**Local inspection tooling note:** `pdftotext`, `pdfimages`, `pdfinfo`, `pypdf`, `PyPDF2`, `fitz`, `pdfplumber`, and `pdfminer` are not installed on this Windows host. Synthetic PDF verification below uses raw PDF object inspection (`/Type /Page`, `/Type /Font`, `/Subtype /Image`, `/Subtype /Link`, `/MediaBox`) plus Chromium print-media DOM/layout inspection, and does not claim independent full PDF text extraction.

---

## 2. Same-Snapshot Source-to-UDM-to-Export Comparison Matrix (Investigation F)

Executed via an isolated synthetic Chromium diagnostic probe (`Node 26.8.1`, Playwright `1.65.1`, Chromium `159.0.8154.6`, sandbox enabled) running the exact production `captureChatGPTDocumentWithAssets` → `createDocumentReader` → `serializeDocumentToMarkdown` (`local-files`) AND `reconstructDocumentToPrintHtml` (`A4 portrait`, `15 mm`) on **one immutable captured UDM snapshot**, followed by print-media layout inspection and headless `page.pdf()` (`437,046 B`, `5` pages, `22` font objects, `2` embedded raster images, `2` links, MediaBox `[596, 843]` pt, `0 px` horizontal overflow).

| Content ID | Expected source | Captured representation | UDM node / asset | Markdown result | PDF HTML result | Actual PDF / Print-media result | Earliest divergence | Status |
|---|---|---|---|---|---|---|---|---|
| `F-01` Ordered turns & checkpoints | 5 turns (1 User, 4 Assistant); `[CHK-01]` & `[CHK-02]` once each | 5 turns in exact order | 5 `conversation-message` blocks | `[CHK-01]`=1, `[CHK-02]`=1, exact order | `[CHK-01]`=1, `[CHK-02]`=1, exact order | 5-page A4 PDF, `0 px` overflow | None | **Exact preservation** |
| `F-02` Python code (`<pre><code><span>`) | 276 chars, 9 lines, 4-space/tab indents, blank line, trailing spaces, `తెలుగు`, `π`, 105-char line | `pre` → `codeText()` | `code` (`lang="python"`, 276 chars, exact match) | Exact fenced Python block | `<pre class="pdf-code" data-language="python">` exact match | `white-space: pre-wrap`, exact `textContent` | None | **Exact preservation** |
| `F-03` Python code (`<pre><div><code>`) | Same 276-char Python inside ChatGPT card `<div>` wrapper under `<pre>` | `codeText()` rejects `<div>` inside `<pre>` | `code` with `value: ""` (0 chars), `lang: undefined`, `unsupported-content` diag | Empty fenced block ` ```\n``` ` | `<pre class="pdf-code"><code></code></pre>` | Empty code box | **Extraction (`semantic.ts:350`)** | **Confirmed corruption** |
| `F-04` Python code (CodeMirror `<div class="cm-line">`, no `<pre>`) | Same 276-char Python in 9 line `<div>`s | `body()` unwraps `<div>` into 9 paragraphs | 9 `paragraph` blocks | 9 paragraphs (indentation altered/code-indented) | 9 `<p class="pdf-paragraph">` (HTML collapses leading spaces) | Rendered as unindented ordinary paragraphs | **Extraction (`semantic.ts:612`)** | **Confirmed corruption** |
| `F-05` Python code (`<div><code>`, no `<pre>`) | Same 276-char Python inside `<code>` outside `<pre>` | `inline()` maps `<code>` to `inline-code` | `paragraph` → `inline-code` | Inline backtick span inside paragraph | `<p><code class="pdf-inline-code">` | Rendered inline inside paragraph | **Extraction (`semantic.ts:445`)** | **Confirmed corruption** |
| `F-06` Control JS (`<pre><code>`) | 64 chars, 6 lines | `pre` → `codeText()` | `code` (`lang="javascript"`, 64 chars, exact match) | Exact fenced JS block | Exact `<pre class="pdf-code">` | Exact `pre-wrap` code block | None | **Exact preservation** |
| `F-07` Same-origin PNG + `blob:` PNG + `data:` PNG | 3 identical `320×240` PNGs (`1,500 B`) | `AssetCollector` fetches/decodes & deduplicates by SHA-256 | 1 `asset-1` (`image/png`, `320×240`, `1,500 B`), 3 refs | 1 deduplicated PNG file, 3 refs | 3 `<img src="blob:..." width="320" height="240">` | Loaded `320×240`; embedded in PDF (`imageCount` includes PNG) | None | **Exact preservation** |
| `F-08` Same-origin `<canvas>` | `120×60` painted canvas | `canvas.toBlob("image/png")` | `asset-2` (`canvas-snapshot`, `120×60`, `354 B`) | Exported PNG + ref | `<img width="120" height="60">` | Loaded `120×60`; embedded in PDF (`imageCount: 2` total) | None | **Exact preservation** |
| `F-09` Cross-origin raster PNG | `https://oaidalleapiprodscus.../gen.png` (`alt="Generated cross-origin image"`) | Blocked by `resolved.origin !== sourceOrigin` | `unsupported` block + `Alt:` inert text + `asset-cross-origin-inaccessible` | Placeholder + `Alt:` text | `.pdf-placeholder` + `Alt:` text | Placeholder rendered; 0 cross-origin fetch | Security policy (`assets.ts:969`) | **Explicitly diagnosed fallback** (`IMG-12`) |
| `F-10` 404 PNG & `image/gif` | `/missing.png` (404), `/anim.gif` (`image/gif`) | Rejected by `AssetCollector` | `unsupported` + `asset-inaccessible` / `asset-unsupported-mime` + `Alt:` | Placeholders + `Alt:` | `.pdf-placeholder` + `Alt:` | Placeholders rendered | Expected validation (`assets.ts:981-994`) | **Explicitly diagnosed fallback** |
| `F-11` Inline SVG with `<style>` / `<foreignObject>` | 2 SVGs with unsupported tags | Rejected by `sanitizeSvgTree()` | `unsupported` + `asset-svg-unsupported-feature` + `Alt:` | Placeholders + `Alt:` | `.pdf-placeholder` + `Alt:` | Placeholders rendered | Security policy (`assets.ts:42`) | **Explicitly diagnosed fallback** |
| `F-12` Dark-theme SVG (`fill="#e5e7eb"`) | Light text on dark background (`400×120`) | Serialized verbatim as standalone SVG blob | `asset-3` (`image/svg+xml`, `400×120`, `356 B`) | Local SVG asset | `<img src="blob:..." width="400" height="120">` on `#ffffff` | Contrast `#e5e7eb` on `#ffffff` = `1.24:1` (barely visible) | **Extraction + PDF HTML (`assets.ts:466`, `reconstruct.ts:624`)** | **Meaning preserved with presentation degradation** |
| `F-13` `var(--text-primary)` / `currentColor` SVG | Styled via CSS custom property & inherited color (`400×120`) | Serialized verbatim without computed style resolution | `asset-4` (`image/svg+xml`, `400×120`, `485 B`) | Local SVG asset | `<img src="blob:...">` (CSS-isolated; `var()` unresolved) | `var()` fails to resolve inside `<img>` | **Extraction + PDF HTML (`assets.ts:466`, `reconstruct.ts:624`)** | **Confirmed corruption (visual)** |
| `F-14` Wide SVG (`viewBox="0 0 1400 320"`, no `width`/`height`) | `12 px` labels in `1400`-wide diagram | `readDimensions()` returns `{}` | `asset-5` (`image/svg+xml`, no `width`/`height`, `859 B`) | Local SVG asset | `<img class="pdf-image">` (no `width`/`height`) | `naturalWidth: 300×69`; on A4 (`680 px` width) `12 px` text shrinks to `~5.8 px` (`0.486×`) | **Extraction + PDF CSS (`assets.ts:654`, `reconstruct.ts:486`)** | **Meaning preserved with presentation degradation** |
| `F-15` Interactive widgets (`input`, `select`, `form`, table inputs) | Checkboxes, radio, `<select>Beta</select>`, number `42`, range `75`, `<form>` with `Cost: $0.05`, table result `PASS` | `direct()` skips all `controls` (`input/select/form/button`) | Checked/selected/value states dropped; entire `<form>` dropped; table Status & Result cells empty (`""`) | States, `Beta`, `42`, `75`, `$0.05`, `PASS` missing | Empty table cells; missing states & `<form>` | Empty table cells (`Unit\t\t`); missing states | **Extraction (`static.ts:101`, `semantic.ts:225`)** | **Confirmed omission** |
| `F-16` KPI cards (`div.kpi-grid`) & `<progress>` | Grid of 2 KPI cards (`42 ms`, `98.4%`); `<progress value="70">70%</progress>` | `body()` flattens `div`; `<progress>` emits fallback text + warning | Sequential `paragraph` blocks | Text preserved, layout flattened | Sequential `<p>` blocks | Data preserved; visual card grid lost | **Extraction (`semantic.ts:612`)** | **Meaning preserved with presentation changes** |
| `F-17` KaTeX inline (`E=mc^2`) & display (`\int_0^1 ...`) | KaTeX `.katex-mathml` with `<semantics>...<annotation encoding="application/x-tex">` | `readMath()` captures both `originalLatex` & `derivedMathml` | `inline-math` & `equation` (`sourceKind: "latex"`, exact LaTeX, `derivedMathml` includes `<annotation>`) | Exact `$E = mc^2$` and `$$...$$` | `sanitizePresentationMathML()` rejects `<annotation>` → `pdf-latex-fallback` | Raw LaTeX text rendered in monospace fallback box | **PDF Reconstruction (`reconstruct.ts:70-98`)** | **Explicitly diagnosed fallback** |
| `F-18` Native MathML (`\frac{a}{b}`) & MathJax assistive (`x+y`) | `<math>` without `<annotation>` | `readMath()` captures `originalMathml` / `derivedMathml` | `equation` (`mathml`) & `inline-math` (`unavailable` + `derivedMathml`) | MathML fallback / inert | `data-math-kind="mathml"` & `"derived-mathml"` (native MathML) | Native Chromium MathML rendered | None | **Exact preservation** |
| `F-19` Multilingual + Unicode (`te/hi/ta/ar/ja/zh/ko`, `e\u0301`, `👨‍👩‍👧‍👦`, `∀x∈ℝ`) | Exact Unicode code points + `lang`/`dir` | `attributes()` preserves `lang`/`dir`; text exact | Exact code points + `lang`/`dir` | Exact code points (`markdown-language/direction-omitted` warnings) | Exact code points + `lang="te"`, `dir="rtl"` | Rendered in print media (`22` fonts); visual shaping unverified on PDF bitmap | None (code points) | **Exact preservation** (visual shaping unverified) |
| `F-20` Table (`<thead>` + wide token) | `<thead>` + 2 `<tbody>` rows + long unbroken token | `table()` captures `header: true` on row 0 cells | `table` block | GFM table | `<table><tbody><tr><th>...` (**no `<thead>`**) | `hasThead: false`, `overflowPx: 0` (token wrapped); headers will not repeat across pages | **PDF Reconstruction (`reconstruct.ts:826`)** | **Meaning preserved with presentation degradation** |
| `F-21` Links & citations | `https://example.org/docs`, `[1]` → `https://example.org/cite` | `inline()` validates `http(s)` | `link` & `citation` | Exact Markdown links | `<a href="...">` | `pdfInspect.linkCount: 2` | None | **Exact preservation** |

---

## 3. Detailed Defect Registry (`DEF-01`–`DEF-07`)

### DEF-01 — Raw LaTeX rendered instead of typeset mathematics in PDF
| Field | Details |
|---|---|
| **Defect ID** | `DEF-01` |
| **Symptom** | PDF pages 10–13, 24, 27, 29, 66 display raw LaTeX (`\frac`, `\int`, matrices, aligned equations) in fallback styling instead of typeset mathematics. |
| **Requirement** | `MAT-001–011`, `MAT-013–014`, `EXP-001`, `AC-07`, `AC-11`, `G06`, `G07` |
| **User impact** | High readability degradation for math-heavy conversations; original source is preserved without corruption, so meaning is recoverable but poorly legible. |
| **Reproduction** | Capture any ChatGPT `.katex` / `.katex-display` equation containing `<math><semantics><mrow>...</mrow><annotation encoding="application/x-tex">...</annotation></semantics></math>` and reconstruct via `reconstructDocumentToPrintHtml()`. |
| **Evidence** | Synthetic probe `F-17` vs `F-18`: `readMath()` preserved exact `originalLatex` and `derivedMathml` (0 duplication, 0 loss). Native MathML (`a/b`) and MathJax assistive MathML (`x+y`) rendered natively (`pdf-math-native`), whereas **100% of KaTeX equations** fell back to `data-math-kind="latex-fallback"` with `pdf-latex-fallback` diagnostic. |
| **Earliest failing stage** | PDF Reconstruction (`reconstruct.ts`). |
| **Root cause** | **Confirmed (two-part):** (1) M4-01 intentionally deferred offline KaTeX/MathJax typesetting to M4-02; (2) `SAFE_MATHML_TAGS` in `reconstruct.ts:70-98` omits `annotation`, whereas `math.ts:6-10` includes `annotation` in `derivedMathml`. Thus `sanitizePresentationMathML()` returns `null` for every KaTeX equation, bypassing Chromium's native MathML fallback even for equations Chromium can natively typeset. |
| **Code location** | [src/exporters/pdf/reconstruct.ts](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/exporters/pdf/reconstruct.ts#L70-L98), [reconstruct.ts:648-661](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/exporters/pdf/reconstruct.ts#L648-L661), [src/adapters/chatgpt/math.ts](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/adapters/chatgpt/math.ts#L6-L10) |
| **Existing coverage** | `tests/unit/pdf-reconstructor.test.ts`, `tests/integration/pdf-export.spec.js`, `tests/unit/math-corpus.test.ts` (none tested KaTeX `<semantics><annotation>` through `sanitizePresentationMathML`). |
| **Proposed correction** | Strip `<annotation>` subtrees safely inside `sanitizePresentationMathML()` (low-risk immediate native MathML win) AND proceed with M4-02 offline KaTeX/MathJax rendering for full typography (aligned, matrices, macros). |
| **Complexity** | Low (strip `<annotation>` for native MathML) / Medium (M4-02 offline KaTeX bundle). |
| **Risks** | Must never allow untrusted HTML/scripts inside `<annotation-xml>` or `<annotation>`; keep strict presentation-MathML allowlist. |
| **Confidence** | **High** (directly reproduced on production code). |

### DEF-02 — Python indentation loss and paragraph conversion
| Field | Details |
|---|---|
| **Defect ID** | `DEF-02` |
| **Symptom** | PDF pages 13–14, 24, 26, 61–62 showed certain Python examples losing indentation and rendering as ordinary paragraphs, while JS/JSON/HTML/SQL retained indentation. |
| **Requirement** | `CNT-001`, `CNT-005`, `CNT-006`, `GPT-005`, `AC-04`, `G06` |
| **User impact** | **Critical correctness corruption** — Python semantics depend directly on leading whitespace; broken indentation renders code unrunnable and misleading. |
| **Reproduction** | Run `captureChatGPTDocumentWithAssets()` on fixtures `A1`–`A5` (`<pre><code><span>`, `<pre><div><code>`, CodeMirror `<div class="cm-content"><div class="cm-line">`, `<div><code>`, and control JS `<pre><code>`). |
| **Evidence** | `A1` (`<pre><code><span>`) and `A5` (JS): `276/276` and `64/64` exact match. `A2` (`<pre><div><code>`): **0 chars** (`""`) + `"Structured content inside code was omitted."`. `A3` (`<div class="cm-line">` without `<pre>`): flattened into **9 `<p class="pdf-paragraph">` blocks** where HTML collapses leading whitespace. `A4` (`<div><code>` without `<pre>`): misclassified as `inline-code` inside `<p>`. |
| **Earliest failing stage** | Adapter / Extraction (`semantic.ts`). |
| **Root cause** | **Confirmed in adapter for 3 DOM variants; live ChatGPT DOM variant for pages 13–14/24/26/61–62 unresolved until owner local DOM check.** Specifically: (1) `codeText()` (`semantic.ts:350-367`) rejects `<div>` inside `<pre>`; (2) `body()` (`semantic.ts:612`) flattens non-`<pre>` CodeMirror/editor `<div>` lines into ordinary paragraphs; (3) `inline()` (`semantic.ts:445`) treats standalone `<code>` outside `<pre>` as inline code. |
| **Code location** | [src/adapters/chatgpt/semantic.ts](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/adapters/chatgpt/semantic.ts#L350-L367), [semantic.ts:445-461](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/adapters/chatgpt/semantic.ts#L445-L461), [semantic.ts:606-615](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/adapters/chatgpt/semantic.ts#L606-L615), [semantic.ts:802-833](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/adapters/chatgpt/semantic.ts#L802-L833) |
| **Existing coverage** | `tests/integration/chatgpt-semantic.spec.js` (covers `<pre><code><span>` only; does not cover `<pre><div><code>` or CodeMirror `.cm-content`/`.cm-line`). |
| **Proposed correction** | Support bounded `<pre>` wrapping benign container `<div>`s (excluding copy-toolbar/language header chrome) and recognize explicit code-editor containers (e.g., CodeMirror `.cm-content` / `[data-testid*="code"]` / `pre`-styled monospace blocks) as UDM `code` blocks preserving exact line breaks and whitespace. |
| **Complexity** | Medium (must avoid false-positive code classification on normal prose `<div>`s and preserve copy-button exclusion). |
| **Risks** | Misclassifying prose `<div>`s as code or accidentally capturing code-header UI chrome (`Copy code`, language badge) inside code text. |
| **Confidence** | **High** for confirmed adapter defects `A2`/`A3`/`A4`; **Unresolved** which exact DOM variant ChatGPT emitted on those specific live pages without local DOM inspection. |

### DEF-03 — SVG diagram label readability (contrast, CSS vars, scaling)
| Field | Details |
|---|---|
| **Defect ID** | `DEF-03` |
| **Symptom** | PDF pages 1, 3, 32, 43, 59, 68 show visible SVG shapes with very small or barely visible labels. |
| **Requirement** | `CNT-013`, `CNT-014`, `IMG-02`, `IMG-06`, `EXP-001`, `AC-06`, `AC-11`, `G06` |
| **User impact** | Diagrams become unreadable or partially invisible in printed light-theme PDFs. |
| **Reproduction** | Capture inline SVGs `C1` (dark-theme `#e5e7eb` fill), `C2` (`var(--text-primary)` / `currentColor`), and `C3` (`viewBox="0 0 1400 320"` without explicit `width`/`height`, `font-size="12"`), reconstruct to PDF HTML, and inspect in Chromium print media. |
| **Evidence** | (1) `asset-3` (`#e5e7eb` text) rendered via `<img src="blob:...">` on `#ffffff` → `1.24:1` contrast (barely visible); (2) `asset-4` kept raw `var(--text-primary)` and `currentColor` which cannot resolve inside CSS-isolated `<img>`; (3) `asset-5` had no UDM `width`/`height` (`readDimensions()` ignored `viewBox`), `naturalWidth: 300×69`, and scales `12 px` labels by `680 / 1400 = 0.486×` (`~5.8 px` / `4.4 pt`) on A4 portrait. |
| **Earliest failing stage** | Extraction (`assets.ts`) + PDF Reconstruction (`reconstruct.ts`). |
| **Root cause** | **Confirmed:** `sanitizeSvgTree()` (`assets.ts:466`) serializes raw XML without resolving computed `color`/`fill`/`stroke` or CSS variables; `readDimensions()` (`assets.ts:654`) does not derive dimensions from `viewBox`; and `reconstruct.ts:624` embeds SVGs via CSS-isolated `<img src="blob:...">` on a white background with `max-width: 100%`. |
| **Code location** | [src/adapters/chatgpt/assets.ts](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/adapters/chatgpt/assets.ts#L466), [assets.ts:654-667](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/adapters/chatgpt/assets.ts#L654-L667), [src/exporters/pdf/reconstruct.ts](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/exporters/pdf/reconstruct.ts#L486-L491), [reconstruct.ts:620-625](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/exporters/pdf/reconstruct.ts#L620-L625) |
| **Existing coverage** | `tests/integration/chatgpt-assets.spec.js` (verifies XML validity & security sanitization, not visual contrast/scaling). |
| **Proposed correction** | During safe SVG capture, resolve computed `fill`/`stroke`/`color` for `currentColor` and `var(...)` into explicit safe hex/rgb attributes, derive fallback `width`/`height` from `viewBox`, and optionally apply light-background contrast normalization for light-theme print export (preserving full SVG sanitization). |
| **Complexity** | Medium (must keep SVG sanitizer strict and avoid mutating live DOM). |
| **Risks** | Over-normalizing intentionally colored fills or accidentally weakening SVG attribute sanitization. |
| **Confidence** | **High** (confirmed on production code; live SVG CSS/fill values on pages 1/3/32/43/59/68 can be confirmed via local inspection). |

### DEF-04 — Raster image & SVG omissions (pages 7, 21, 23, 38, 55)
| Field | Details |
|---|---|
| **Defect ID** | `DEF-04` (overlaps `IMG-12`, `OBS-01`, `OBS-02`) |
| **Symptom** | 0 embedded raster images in 73-page PDF; 5 cross-origin image warnings (pages 38, 55); 1 unsupported SVG omission (page 21); 1 unsupported assistant message (page 7); page 23 generated-image description without raster image. |
| **Requirement** | `CNT-013–017`, `IMG-01`, `IMG-02`, `IMG-12`, `GPT-008`, `AC-06`, `AC-09`, `G03`, `G04` |
| **User impact** | External/CDN-hosted images (including ChatGPT generated images hosted on cross-origin CDNs) and `<style>`/`<foreignObject>` SVGs are omitted with placeholders. |
| **Reproduction** | Run `captureChatGPTDocumentWithAssets()` on `B1`–`B10` (same-origin PNG, `blob:`, `data:`, `<canvas>`, cross-origin PNG, 404, GIF, safe SVG, `<style>` SVG, `<foreignObject>` SVG). |
| **Evidence** | Same-origin PNG, `blob:` PNG, `data:` PNG, and `<canvas>` all captured, deduplicated (`asset-1`, `asset-2`), rendered in PDF HTML, and embedded into the generated PDF (`pdfInspect.imageCount: 2`). Cross-origin PNG rejected with `asset-cross-origin-inaccessible` (`Alt:` preserved); `<style>`/`<foreignObject>` SVGs rejected with `asset-svg-unsupported-feature` (`Alt:` preserved). |
| **Earliest failing stage** | Security/origin boundary in `AssetCollector` (`assets.ts:969`, `assets.ts:42`) — **expected behavior under current least-privilege V1 policy**, not a broken same-origin pipeline. |
| **Root cause** | **Confirmed (security-driven expected omission) for cross-origin rasters (`IMG-12`) & unsupported SVG tags; Unresolved live for page 7 (`OBS-01`) & page 23 (`OBS-02`).** ChatGPT serves generated images from cross-origin CDNs (`oaidalleapiprodscus.blob.core.windows.net`, `files.oaiusercontent.com`, etc.), which `assets.ts:969` intentionally blocks without narrow optional origin permission (`IMG-12`). |
| **Code location** | [src/adapters/chatgpt/assets.ts](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/adapters/chatgpt/assets.ts#L42), [assets.ts:969-978](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/adapters/chatgpt/assets.ts#L969-L978) |
| **Existing coverage** | `tests/integration/chatgpt-assets.spec.js`, `tests/e2e/chatgpt-markdown.spec.js` (`M2-08D-OMISSION-FIX E2E`). |
| **Proposed correction** | Do **not** weaken CORS/SVG safety. Address cross-origin images only under a future owner-approved `IMG-12` task using narrow, user-explained optional host permissions (with denial fallback). Keep `OBS-01`/`OBS-02` open pending local DOM check. |
| **Complexity** | Medium–High (`IMG-12` optional permission UX + security review; requires owner approval per `AGENTS.md §5`). |
| **Risks** | Permission scope creep or credential leakage if implemented carelessly; must preserve `credentials: "omit"` and no blanket host grants. |
| **Confidence** | **High** for cross-origin & SVG-tag mechanism; **Unresolved** whether page 23 had an accessible same-origin raster image. |

### DEF-05 — Widget accessible state omission & visual flattening
| Field | Details |
|---|---|
| **Defect ID** | `DEF-05` |
| **Symptom** | PDF pages 10, 27, 35–36, 41–42, 57, 66, 70–72 show empty result columns, missing checkbox indicators, lost selected states, flattened dashboard cards, and calculators losing structure. |
| **Requirement** | `CNT-008`, `CNT-017`, `GPT-011`, `AC-06`, `G01`, `G06` |
| **User impact** | Accessible static values inside form controls/tables are omitted, leaving empty cells and missing selections. |
| **Reproduction** | Run `captureChatGPTDocumentWithAssets()` on `D1`–`D8` (checkboxes, radio, `<select>`, number/range inputs, `<progress>`, `<form>` calculator, KPI card grid, table with `<input>` cells). |
| **Evidence** | `direct()` skipped all `input`, `select`, `form`, and non-copy `button` elements: checked/unchecked states omitted; `<select>` value `"Beta"` omitted; numeric `42` and range `75` omitted; entire `<form>` (including `<output>Cost: $0.05</output>`) dropped; table row rendered as `"Unit\t\t"` (empty Status and Result cells). KPI card text survived (`42 ms`, `98.4%`) flattened into plain `<p>` blocks. `semantic.ts` never emitted a UDM `widget` block. |
| **Earliest failing stage** | Adapter / Extraction (`static.ts`, `semantic.ts`). |
| **Root cause** | **Confirmed:** `static.ts:101-102` classifies `form, button, [role=button], [role=toolbar], input, select, textarea` as omitted controls, and `semantic.ts:225-231` skips them (and entire `<form>` subtrees) without extracting accessible static state (`checked`, `value`, selected option text, `aria-checked`, `aria-valuenow`, `<output>`). |
| **Code location** | [src/adapters/chatgpt/static.ts](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/adapters/chatgpt/static.ts#L101-L102), [src/adapters/chatgpt/semantic.ts](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/adapters/chatgpt/semantic.ts#L225-L231), [src/exporters/pdf/reconstruct.ts](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/exporters/pdf/reconstruct.ts#L838-L849) |
| **Existing coverage** | `tests/integration/chatgpt-static.spec.js` (`M2-R03` verifies controls emit diagnostics without interaction; no accessible-state extraction tests). |
| **Proposed correction** | Extract read-only accessible state from inert form controls (e.g., `[x]`/`[ ]` for checked/unchecked checkboxes & radios, selected `<option>` label, `value` for non-password inputs, `value`/`max` for `<progress>`/`<meter>`, and traverse `<form>` children without submitting) into UDM `widget` or explicit static inline/block fallbacks with diagnostics, while keeping `input[type="password"]` and turn/copy UI controls excluded. |
| **Complexity** | Medium (must strictly exclude `password` inputs and ChatGPT UI chrome, never interact with controls). |
| **Risks** | Accidentally capturing non-content UI controls or sensitive input fields if selectors are too broad. |
| **Confidence** | **High** (directly reproduced on production code). |

### DEF-06 — Chrome print headers/footers with internal extension URL & table header repetition
| Field | Details |
|---|---|
| **Defect ID** | `DEF-06` |
| **Symptom** | Printed PDF contains Chrome-generated headers/footers (date, title, page numbers, and `chrome-extension://<id>/print-preview.html?sessionId=...&documentId=...&jobId=...`); multi-page tables do not repeat header rows. |
| **Requirement** | `EXP-001`, `EXP-013`, `FMT-001–011`, `AC-11`, `AC-15`, `G03`, `G07` |
| **User impact** | Unprofessional footer containing internal extension URL/session IDs unless user manually disables Chrome print headers/footers; multi-page tables lose column context on continuation pages. |
| **Reproduction** | Inspect `@page` CSS in `reconstruct.ts:322-325`, `print-preview/App.tsx` URL query handling, and `reconstruct.ts:816-827` table HTML (`hasThead: false`). |
| **Evidence** | `reconstruct.ts:322-325` sets `@page { size: A4; margin: 15mm; }`; Chrome prints browser-controlled margin headers/footers when enabled by user. `reconstruct.ts:826` wraps all rows in `<tbody>` (`hasThead: false` in probe `F-20`), preventing CSS/Chrome table header repetition across page breaks. |
| **Earliest failing stage** | Native Chrome print settings (headers/footers) + Preview URL hygiene (`print-preview/App.tsx`) + PDF Reconstruction (`reconstruct.ts:826`). |
| **Root cause** | **Confirmed:** (1) MV3 without `debugger` cannot programmatically disable Chrome's native "Headers and footers" print checkbox; (2) `print-preview/App.tsx` leaves `?sessionId=...&documentId=...&jobId=...` in `window.location`; (3) `reconstruct.ts:826` omits `<thead>` for leading header rows. |
| **Code location** | [src/exporters/pdf/reconstruct.ts](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/exporters/pdf/reconstruct.ts#L322-L325), [reconstruct.ts:816-827](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/exporters/pdf/reconstruct.ts#L816-L827), [entrypoints/print-preview/App.tsx](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/entrypoints/print-preview/App.tsx) |
| **Existing coverage** | `tests/integration/pdf-export.spec.js` (checks MediaBox and `0 px` overflow; does not check `<thead>` or URL query stripping). |
| **Proposed correction** | **Current workaround:** uncheck **Headers and footers** under Chrome Print → **More settings**. **Approved-scope improvements:** (1) strip query params via `history.replaceState` after reading session IDs in `print-preview/App.tsx` (note: reload would require re-opening from popup, which is already safe); (2) add explicit toolbar tip in print-preview UI to uncheck Chrome "Headers and footers"; (3) emit `<thead>` for leading all-`th` rows in `reconstruct.ts:826`. |
| **Complexity** | Low. |
| **Risks** | `history.replaceState` means pressing browser Refresh on the preview tab will show session-unavailable instead of reloading (acceptable, already guarded); `@page { margin: 0 }` is **not** recommended as a hack because it breaks multi-page top/bottom page margins. |
| **Confidence** | **High**. |

### DEF-07 — Coverage `incomplete` (`unproven-edge`) & dynamic `loading-timeout`
| Field | Details |
|---|---|
| **Defect ID** | `DEF-07` (overlaps `OBS-01`–`OBS-05`, `M2-BUG-001`/`002`, `unproven-edge`, and Test A `loading-timeout`) |
| **Symptom** | 73-page export declared `Coverage: incomplete`, `stopReason: unproven-edge`; prior Test A attempt hit `loading-timeout`. |
| **Requirement** | `CAP-013`, `CAP-014`, `CAP-017`, `AC-02`, `AC-03`, `G05`, `G09` |
| **User impact** | Users see incomplete coverage notices due to explicit omissions (`DEF-04`) and lack of independent DOM boundary proof (`unproven-edge`), or premature stop on `loading-timeout`. |
| **Reproduction** | Existing `M2-08D-COV-FIX` / `M2-08D-OMISSION-FIX` / `chatgpt-dynamic.spec.js` tests. |
| **Evidence** | Consistent across Explain Agentic AI ZIPs `(12)`, `(13)`, and 73-page PDF (`7` explicit omissions force `coverage: incomplete`, and ChatGPT DOM provides no independent message-count oracle → `stopReason: unproven-edge`). |
| **Earliest failing stage** | Source limitation (`unproven-edge`) + expected omission accounting (`coverage: incomplete`) + unresolved live `loading-timeout` on Test A. |
| **Root cause** | **Preserved as existing open M2/dynamic defects** (out of scope for redesign in M4-01B). |
| **Code location** | [src/adapters/chatgpt/dynamic.ts](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/adapters/chatgpt/dynamic.ts), [src/adapters/chatgpt/diagnostics.ts](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/adapters/chatgpt/diagnostics.ts) |
| **Existing coverage** | `tests/integration/chatgpt-dynamic.spec.js`, `tests/integration/chatgpt-virtualized-layout.spec.js`. |
| **Proposed correction** | Keep explicitly open; do not weaken truthfulness or equate checkpoint presence with complete coverage. Investigate Test A `loading-timeout` in a dedicated future task if it recurs. |
| **Complexity** | High (live dynamic DOM behavior). |
| **Risks** | Prematurely marking unknown/incomplete captures as complete would violate `G05` and `G09`. |
| **Confidence** | **High** for `unproven-edge`/omission classification; **Unresolved** for Test A `loading-timeout` live cause. |

---

## 4. Privacy-Safe Owner Local Diagnostic Procedure (For Unresolved Live DOM Details)

To confirm which exact DOM structure ChatGPT used on pages 13–14/24/26/61–62 (`DEF-02`), page 7 (`OBS-01`), page 23 (`OBS-02`), and dark-theme SVGs (`DEF-03`) **without transmitting any private text**:

1. Open the conversation locally in Windows Chrome and open DevTools Console (`F12`).
2. Run a local structural-only query that prints **only tag/class names, boolean flags, and counts** (zero text content, zero URLs):
   ```js
   (() => {
     const main = document.querySelector("main, [role=main]");
     if (!main) return { error: "no-main" };
     const pres = [...main.querySelectorAll("pre")];
     const preWithDiv = pres.filter((p) => p.querySelector(":scope > div")).length;
     const cmBlocks = main.querySelectorAll(".cm-content, .cm-editor").length;
     const looseCode = [...main.querySelectorAll("code")].filter((c) => !c.closest("pre")).length;
     const imgs = [...main.querySelectorAll("img")].map((i) => ({
       sameOrigin: i.src.startsWith(location.origin) || i.src.startsWith("data:") || i.src.startsWith("blob:"),
       complete: i.complete,
       hasNaturalSize: i.naturalWidth > 0,
       hasAlt: Boolean(i.alt?.trim()),
     }));
     const svgs = [...main.querySelectorAll("svg")].map((s) => ({
       hasStyle: Boolean(s.querySelector("style")),
       hasFO: Boolean(s.querySelector("foreignObject")),
       hasVar: s.outerHTML.includes("var("),
       hasCurrentColor: s.outerHTML.includes("currentColor"),
       hasExplicitWidth: Boolean(s.getAttribute("width")),
       hasViewBox: Boolean(s.getAttribute("viewBox")),
     }));
     return {
       preCount: pres.length,
       preWithDiv,
       cmBlocks,
       looseCode,
       imgSummary: { total: imgs.length, sameOrigin: imgs.filter((x) => x.sameOrigin).length, crossOrigin: imgs.filter((x) => !x.sameOrigin).length },
       svgSummary: { total: svgs.length, withStyle: svgs.filter((x) => x.hasStyle).length, withFO: svgs.filter((x) => x.hasFO).length, withVar: svgs.filter((x) => x.hasVar).length, withCurrentColor: svgs.filter((x) => x.hasCurrentColor).length, withoutExplicitWidth: svgs.filter((x) => !x.hasExplicitWidth).length },
     };
   })();
   ```
3. Share only the returned numeric/boolean summary JSON.

---

## 5. Proposed Corrective Implementation Options (For Owner Selection)

Priority order per M4-01B §17: (1) actual content corruption & omissions (`DEF-02`, `DEF-05`), (2) core PDF math & code fidelity (`DEF-01`, `DEF-02`), (3) accessible visual & widget fidelity (`DEF-03`, `DEF-05`), (4) print presentation (`DEF-06`).

### Option 1 (Recommended): **M4-01C — Targeted Fidelity Hardening (Code, MathML `<annotation>`, SVG Readability, Accessible Widget State, Print Hygiene)** before M4-02
- **Defects addressed:** `DEF-02` (`<pre><div><code>` + CodeMirror/code-wrapper recognition), `DEF-01` Part 1 (strip `<annotation>` in `sanitizePresentationMathML()` so Chromium renders native MathML for KaTeX immediately), `DEF-03` (resolve computed SVG `currentColor`/`var()`/`viewBox` dims + safe light-print contrast), `DEF-05` (extract read-only accessible state from non-password `input`/`select`/`form`/`progress` into UDM `widget`/static fallbacks), `DEF-06` (`<thead>` repetition + `history.replaceState` URL hygiene + toolbar tip).
- **Dependencies:** Zero new npm dependencies, zero new permissions, zero UDM/storage schema breaking changes.
- **User & business value:** Fixes the highest-severity corruption (Python indentation), empty table/widget cells, unreadable SVG labels, and immediately upgrades most KaTeX equations to native MathML without waiting for a third-party math bundle.
- **Complexity:** Medium (well-isolated edits in `semantic.ts`, `assets.ts`, `reconstruct.ts`, `print-preview/App.tsx`).
- **Security & privacy impact:** Neutral/positive (keeps all SVG/MathML/CORS allowlists intact; strips internal query IDs from preview URL; excludes `input[type="password"]`).
- **Regression risks:** Medium on `semantic.ts` (must preserve `M2-08D-OMISSION-FIX` copy-button exclusion and `M2-08D-FIX` visual fingerprinting).
- **Testing requirements:** Full ADR 043 Integrated Functionality suite (`typecheck`, `lint`, Vitest, build, Chromium integration, full E2E) + new regression fixtures for `A1`–`A5`, `C1`–`C5`, `D1`–`D8`, `E1`–`E4`, and `F-20`.
- **Advantages / Disadvantages:** Highest fidelity-per-risk ratio and zero new dependencies; complex LaTeX macros not supported by native Chromium MathML still await M4-02.

### Option 2: **Split — M4-01C (Code + Widget + Print Hygiene) → M4-02 (Offline KaTeX Math Rendering + SVG Readability)**
- **Defects addressed:** First increment fixes `DEF-02`, `DEF-05`, `DEF-06` (zero dependencies); second increment bundles offline KaTeX for `DEF-01` and fixes `DEF-03`.
- **Dependencies:** M4-02 adds `katex` (MIT, requires license/bundle/font review per `G10`).
- **Complexity:** Low–Medium (first increment) + Medium–High (second increment).
- **Advantages / Disadvantages:** Smaller first diff; leaves KaTeX raw-LaTeX fallback and SVG readability unaddressed until M4-02.

### Option 3: **Proceed directly to M4-02 (Offline KaTeX Math Rendering) and defer `DEF-02`/`DEF-03`/`DEF-05`**
- **Defects addressed:** `DEF-01` only.
- **Complexity:** Medium–High (dependency + bundled fonts + CSP).
- **Advantages / Disadvantages:** Matches original M4-02 sequence, but **not recommended** because `DEF-02` (Python indentation corruption) and `DEF-05` (omitted accessible table/widget values) are confirmed upstream data-corruption/omission defects affecting both Markdown and PDF.

**Roadmap note:** Selecting Option 1 or Option 2 adds a focused corrective sub-task (`M4-01C`) inside M4 before `M4-02` without changing V1 milestones, architecture (ADR 035), permissions, or release gates.

---

## 6. M4-01C Implementation Record (Refined Option 2 — ADR 054)

Executed in two verified increments on `feature/m4-pdf-export` with zero new dependencies, zero new permissions, and zero UDM/IndexedDB schema changes:

- **Increment A (Core Content Fidelity):**
  - `C01` ([src/adapters/chatgpt/semantic.ts](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/adapters/chatgpt/semantic.ts)): Added `findWrappedCodeElement()`, `findCodeMirrorContent()`, `extractCodeMirrorText()`, and `isStandaloneBlockCode()` so `pre > div > code` (excluding copy/language chrome), CodeMirror `.cm-editor`/`.cm-content`/`.cm-line`, and standalone multiline `div > code` preserve exact indentation, tabs, blank lines, trailing spaces, and Unicode while keeping inline `<code>` and ordinary prose unchanged and diagnosing unsupported nested structures.
  - `C02` ([src/exporters/pdf/reconstruct.ts](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/exporters/pdf/reconstruct.ts)): Updated `sanitizePresentationMathML()` to safely validate and strip plain-text `<annotation encoding="...">` children inside `<semantics>` (requiring a non-empty presentation branch; rejecting nested annotations, `<annotation-xml>`, unsafe attributes, and malformed nesting), enabling native Chromium MathML for KaTeX equations while keeping immutable UDM `originalLatex` untouched.
  - `C03` ([src/adapters/chatgpt/semantic.ts](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/adapters/chatgpt/semantic.ts)): Added read-only `isSupportedWidgetControl()` / `readAccessibleWidgetState()` for checkboxes, radios, `<select>`, numeric/range inputs, `<progress>`/`<meter>`, ARIA states, `<output>`, and `<form>` traversal without submission/interaction, while continuing to exclude `password`, `hidden`, `file`, unclassified text inputs, `<textarea>`, and action/submit buttons.
  - **Increment A Gate:** `pnpm typecheck` (`0`), `pnpm lint` (`0`), `62/62` Vitest (`0`), `18/18` Chromium integration (`0`, `0` retries).
- **Increment B (Visual & Print Fidelity):**
  - `C04` ([src/adapters/chatgpt/assets.ts](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/adapters/chatgpt/assets.ts)): On inert SVG clones (zero live DOM mutation), resolves safe computed `currentColor`/`var(...)`/inherited `<text>` fills against `SAFE_COMPUTED_COLOR_RE`, derives fallback `width`/`height` from valid `viewBox` (including in `readDimensions()`), preserves a safely determined dark ancestor background rect when light text sits on a transparent dark-mode SVG (without recoloring semantic fills), and re-validates the clone through `inspectTree(clone, false)`.
  - `C05` ([src/exporters/pdf/reconstruct.ts](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/exporters/pdf/reconstruct.ts)): Emits `<thead>` + `<tbody>` with `display: table-header-group` only for valid leading all-`th` rows whose `rowSpan` does not cross into `<tbody>`, preserving mixed, mid-table, and boundary-spanning tables untouched.
  - `C06` ([entrypoints/print-preview/App.tsx](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/entrypoints/print-preview/App.tsx), [style.css](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/entrypoints/print-preview/style.css)): Added concise `.pdf-no-print` toolbar tip for Chrome's "Headers and footers" toggle, and stored validated session parameters in per-tab `window.history.state` while stripping `?sessionId=...&documentId=...&jobId=...` from the visible URL via `history.replaceState` (untrusted reference revalidated against SW `capture:status` on load, reload, and print; preserves paper/orientation/margin rerenders and browser refresh without durable storage; stale restored identifiers fail safely).
  - **Full ADR 043 Verification Gate:** `pnpm typecheck` (`0`, `7.24 s`), `pnpm lint` (`0`), `63/63` Vitest (`5.11 s`), `810.00 kB` build (`permissions: ["activeTab", "scripting"]` only), `62/62` Chromium integration (`1.8 m`, `0` retries), `29/29` `pnpm test:e2e` (`4.4 m`, `0` retries, `FreePhysicalMemory_MiB=1543.5 >= 1,024`, verifying `C-AC-14`/`18`), `git diff --check` (`0`). Total: **`154/154` automated tests passed**.
- **Remaining live-source uncertainty & preserved blockers:** Live ChatGPT DOM variants on pages 13–14/24/26/61–62, page 7 (`OBS-01`), page 23 (`OBS-02`), `IMG-12` cross-origin rasters, Test A `loading-timeout`, M4-01A review qualifications (`R09`/`R14`/retry scope), owner manual Windows Chrome verification, M4-02 offline math, and all V1 release gates remain explicitly open.

---

## 7. M4-01D — Raster Image Capture and Retrieval Record (ADR 055)

### Owner PDF comparison (M4-01A vs M4-01C)
- M4-01C 72-page *Explain Agentic AI* PDF confirmed improvements in Python indentation, native MathML, checkbox/radio states, repeating table headers, and URL query removal, while raster images remained at `0` embedded (`5` cross-origin omissions, `7` unsupported-content notices, `52` links, `coverage: incomplete`). Owner confirmed additional images are visible in the source ChatGPT conversation; generated futuristic workspace image presence remains uncertain.

### Increment A Findings Matrix (`D01`–`D02`)
| Case | Source category | Discovery | Authorization | Retrieval | UDM | Markdown | PDF | Earliest failing stage | Classification & Action |
|---|---|---|---|---|---|---|---|---|---|
| `<button><img></button>` / `<div role="button"><picture>` (image-only & inline) | Same-origin PNG | **Dropped** by `isControl()` (`semantic.ts`) | N/A | Skipped | `unsupported` ("no supported accessible content") | Omitted | Omitted | **Discovery (`semantic.ts`)** | **Confirmed defect** → Fixed in `D04` (`isVisualWrapperControl`, excluding tiny `<= 24×24` decorative icons with empty `alt`) |
| `<picture><source srcset>` / `<img srcset>` without `src` | Same-origin PNG | Discovered | Same-origin | Failed if `currentSrc` empty (`asset-source-missing`) | `unsupported` | Omitted | Omitted | **Source resolution (`assets.ts`)** | **Confirmed defect** → Fixed in `D04` (`firstSrcsetCandidate` fallback) |
| `<a><img></a>`, `data:` PNG, same-origin `blob:` PNG, standard `<img>` | Same-origin / data / blob | Discovered | Authorized | Retrieved & deduplicated | Valid `AssetReference` | Exported | Rendered & embedded | None | Verified working |
| HTTP `401`/`403` same-origin & fetch timeout | Same-origin (auth/timeout) | Discovered | `credentials: "omit"` | Rejected | `unsupported` (generic `asset-inaccessible`; `signal.aborted` swallowed) | Placeholder | Placeholder | **Diagnostics (`assets.ts`)** | **Confirmed defect** → Fixed in `D06` (`asset-auth-unavailable`, `asset-fetch-timeout`, user cancel re-throw) |
| Local `blob:` image decode in print preview | Local stored asset | N/A | Local | Stored | Valid | N/A | `setReady(true)` before decode; silent decode error | **Preview readiness (`App.tsx`)** | **Confirmed defect** → Fixed in `D05` (`waitForPreviewImages` bounded `4 s` wait + decode warning) |
| Cross-origin HTTP(S) raster (`resolved.origin !== sourceOrigin`) | Cross-origin | Discovered | **Blocked by policy** (`assets.ts:1195`) | Not fetched (0 requests) | `unsupported` (`asset-cross-origin-inaccessible`) + `Alt:` | Placeholder | Placeholder | Security boundary | **Expected authorization limitation (`IMG-12`)** — preserved; separate proposal below |

### Increment B Implementation & Verification (`155/155` tests)
- `D04` ([semantic.ts](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/adapters/chatgpt/semantic.ts), [assets.ts](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/adapters/chatgpt/assets.ts)): Narrow `isVisualWrapperControl()` recovers meaningful `img`/`picture`/`canvas` inside `<button>`/`[role="button"]` (including image-only assistant messages) while excluding turn actions, citations, form controls, and tiny `<= 24×24` decorative icons (`getBoundingClientRect`/declared dimensions); added `firstSrcsetCandidate()` fallback.
- `D05` ([entrypoints/print-preview/App.tsx](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/entrypoints/print-preview/App.tsx)): Added bounded, cancellable `waitForPreviewImages(host, 4000)` before `setReady(true)` with truthful decode-failure warnings.
- `D06` ([assets.ts](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/adapters/chatgpt/assets.ts), [diagnostics.ts](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/adapters/chatgpt/diagnostics.ts)): Distinguished `asset-auth-unavailable` (`401`/`403`) and `asset-fetch-timeout` in `KNOWN_OMISSION_DIAGNOSTIC_CODES`, and propagated user `signal.aborted` cleanly.
- **Full ADR 043 gate:** `pnpm typecheck` (`0`, `0.90 s`), `pnpm lint` (`0`), **`63/63`** Vitest (`2.40 s`), **`812.20 kB`** build (`permissions: ["activeTab", "scripting"]` only), **`63/63`** Chromium integration (`1.5 m`, `0` retries; `M4-01D` test verified 4 deduplicated raster occurrences → `1` stored PNG → Markdown + PDF HTML + `/Subtype /Image` in headless PDF + `0` cross-origin requests), **`29/29`** `pnpm test:e2e` (`4.5 m`, `0` retries, `FreePhysicalMemory_MiB=1406.9 >= 1,024`), `git diff --check` (`0`).

### Privacy-Safe Live Image Classification Procedure (`D03`)
Run locally in Chrome DevTools Console on the conversation (prints counts/booleans/dimensions only — zero URLs, zero text, zero network requests):
```js
(() => {
  const main = document.querySelector("main, [role=main]");
  if (!main) return { error: "no-main" };
  const msgs = [...main.querySelectorAll("[data-message-author-role], [data-user-message-bubble], [data-final-response], [data-response-body]")];
  const imgs = msgs.flatMap((m) => [...m.querySelectorAll("img")]);
  const classify = (src) => !src ? "empty" : src.startsWith("data:") ? "data" : src.startsWith("blob:") ? "blob" : src.startsWith(location.origin) ? "same-origin" : "cross-origin";
  const rows = imgs.map((i) => ({
    cat: classify(i.currentSrc || i.getAttribute("src") || ""),
    complete: i.complete, w: i.naturalWidth, h: i.naturalHeight,
    hasSrcset: Boolean(i.getAttribute("srcset")), inPicture: Boolean(i.closest("picture")),
    wrapper: i.closest("button, [role=button]") ? "button" : i.closest("a") ? "a" : i.closest("figure") ? "figure" : "other",
    hasAlt: Boolean(i.alt?.trim()),
  }));
  const imgOnlyMsgs = msgs.filter((m) => m.querySelector("img, picture, canvas") && !m.textContent?.trim()).length;
  return { total: rows.length, loaded: rows.filter((r) => r.complete && r.w > 0).length, imgOnlyMsgs, byCat: rows.reduce((a, r) => ((a[r.cat] = (a[r.cat] || 0) + 1), a), {}), byWrapper: rows.reduce((a, r) => ((a[r.wrapper] = (a[r.wrapper] || 0) + 1), a), {}), dims: rows.map((r) => `${r.w}x${r.h}`) };
})();
```

### Separate Proposal for Cross-Origin Image Access (`IMG-12`, Requires Owner Approval)
- **Option A — Keep current permissions (`activeTab` + `scripting`):** Captures all same-origin, `data:`, `blob:`, and origin-clean canvas assets; emits explicit placeholders with `alt` for cross-origin images. Lowest risk/cost; zero Chrome Web Store permission friction; cross-origin CDN images remain omitted.
- **Option B — Narrow user-initiated `optional_host_permissions`:** Declare `optional_host_permissions: ["https://*/*"]` (or narrow user-confirmed origins discovered during capture), prompt via `chrome.permissions.request({ origins: [specificOrigin] })` only on explicit user gesture with clear explanation, fall back to placeholders on denial, keep `credentials: "omit"` (note: **does NOT solve cookie-authenticated/signed-session CDN images** unless credentials are also authorized), validate redirects/MIME/bytes, and optionally release only newly granted origins on session end without revoking pre-existing grants. Medium–High complexity; requires Chrome Web Store permission justification and privacy review.
- **Option C — Screenshot-based visual fallback (`captureVisibleTab` / viewport stitching):** Not recommended as primary path — requires scrolling/stitching coordination, risks capturing unrelated sensitive UI/overlays, degrades original raster resolution/bytes into lossy screenshots, scales poorly on 70–1,000-page conversations, and conflicts with `G07` original-asset preference.
- **Recommendation:** Keep **Option A** until the owner runs the `D03` live classification snippet and Test B/C; if confirmed visible ChatGPT images are unauthenticated cross-origin CDN assets, authorize a dedicated **Option B** (`IMG-12`) ADR and task. *(No permission changes implemented in M4-01D.)*

---

## 8. M4-01E — Live Message Identity Compatibility Investigation (ADR 056)

### Owner failure evidence & `E03` live structural confirmation
- On the short generated-image conversation (*red cube and blue sphere on a white background*), capture persistently stopped before and after refresh with: `Capture stopped: visible messages are missing stable source identities.`
- Immediate trigger confirmed: `static.ts:540-544` (`missing-identity`) → `dynamic.ts:1717` (`if (!id) throw new CaptureStop("missing-identity")`) → `entrypoints/chatgpt-capture.ts`.
- **Regression assessment (`E02`, qualified):** `git diff --stat bc70dcc..795c03e` confirmed `static.ts` and `dynamic.ts` had 0 lines changed in M4-01D; because unchanged static/dynamic files alone do not conclusively exclude indirect effects from semantic changes, this is classified as a **likely pre-existing message-discovery compatibility limitation**.
- **Owner `E03` live structural evidence (privacy-safe, zero raw IDs/text/URLs/HTML):** 1 virtualized turn, `streaming: false`, 3 visible candidates:
  1. User: `div[data-user-message-bubble][data-user-message-has-prompt]` with ancestor `data-content-search-unit-key` (-2) and `data-accepted-prompt-id` / `data-chatgpt-search-message-ids` (-3).
  2. Suspected interface heading: `h4[data-final-response]` with **0** direct/ancestor/descendant IDs and no image (`data-talvt-turn-state` -3, `data-content-search-turn-key` -5, `data-turn-key` -6, `data-virtualized-turn` -7).
  3. Actual image response: `div[data-response-body][data-chatgpt-search-message-ids]` with a **single direct** recognized identity, containing an image and `<button>` (same ancestor depths).

### Increment B Implementation & Verification (`157/157` tests)
- **Root cause:** `static.ts` matched `h4[data-final-response]` as an independent assistant message because `div[data-response-body]` was a following neighbor rather than a descendant of `h4`.
- **Correction ([src/adapters/chatgpt/static.ts](file:///g:/AI%20Tools%20and%20Resources/Gpt%20To%20PDF/Projects/src/adapters/chatgpt/static.ts)):** Added 5-condition `isAssistantInterfaceHeading(element, turn)` requiring: (1) `h1–h6[data-final-response]`, (2) zero authored rich content, (3) no direct/ancestor message identity of its own, (4) known assistant role label or visually-hidden `.sr-only`/clipped landmark (`<= 48` chars), and (5) a following visible, non-thinking `[data-response-body]`/`[data-dil-response]` in the same turn carrying a valid single source identity. All `missing-identity`, `duplicate-identity`, and ordering guards remain intact.
- **Before/after synthetic reproduction:** Pre-fix: 3 discovered messages (`prompt-u1`, `null`, `msg-a1`), `missing-identity`, dynamic capture stopped (`0` messages). Post-fix: exact 2 messages (`prompt-u1`, `msg-a1`), `0` `missing-identity`, raster image captured into Markdown ZIP and PDF Preview.
- **Full ADR 043 gate on Node.js 26.8.1:** `pnpm typecheck` (`0`, `6.17 s`), `pnpm lint` (`0`), **`63/63`** Vitest (`3.17 s`), **`813.37 kB`** build (`manifest.json` `permissions: ["activeTab", "scripting"]` only), **`64/64`** Chromium integration (`0` retries; `M4-01E` verified positive + 6 negative cases), **`30/30`** `pnpm test:e2e` (`5.6 m`, `0` retries; `FreePhysicalMemory_MiB=1198.9 >= 1,024`; `M4-01E E2E` verified live-like generated-image capture → Markdown ZIP + PDF Preview `blob:` image → `Clear session` + genuine `missing-identity` rejection), `git diff --check` (`0`).
- **Remaining manual verification:** Owner re-test of the red-cube/blue-sphere conversation, ordinary text conversation, *Explain Agentic AI*, and lifecycle checks remain pending.

### Increment A Findings Matrix (`E01`–`E04`, Synthetic + Code Inspection)
| Case | Message structure | Identity evidence | Role/branch evidence | Earliest failing stage | Classification | Proposed action |
|---|---|---|---|---|---|---|
| Legacy image-only (`[data-message-author-role]` + `data-message-id`) | Legacy `<article>` + `<button><img>` | Direct `data-message-id` | Valid | None | Verified working | None |
| Virtualized ancestor ID (`[data-final-response]` + ancestor `data-dil-message-id`) | Virtual turn + `<button><img>` | Ancestor `data-dil-message-id` | Valid | None | Verified working | None |
| Virtualized descendant ID (`[data-final-response]` containing inner `[data-message-id]`) | Virtual turn | `resolveAncestorId()` walks up only (`static.ts:331-349`) | Valid | **Static discovery (`static.ts:331`)** | **Synthetic hypothesis H1** | Verify via live `E03` snippet before editing |
| Virtualized multi-token `data-chatgpt-search-message-ids` (e.g. tool + image turn) | Virtual turn | `singleTokenAttr()` rejects multi-token (`static.ts:322-329`) | Valid | **Static discovery (`static.ts:322`)** | **Synthetic hypothesis H2** | Verify via live `E03` snippet before editing |
| Live generated-image turn (unrecognized attr / non-message container / genuinely missing) | Unknown live DOM | Unknown until `E03` | Unknown | Unknown | **Unresolved (live evidence required)** | **STOP at Increment A gate (§9)** — do not guess selectors |

### Privacy-Safe Owner Live DOM Procedure (`E03`)
Run locally in Chrome DevTools Console (`F12`) on the failing red-cube/blue-sphere conversation (read-only, zero network requests, zero DOM mutation, prints **only** counts, booleans, attribute names, tag/category names, and relative depth — **zero raw IDs, text, URLs, or HTML**):
```js
(() => {
  const main = document.querySelector("main, [role=main]");
  if (!main) return { error: "no-main" };
  const turnSel = 'article[data-testid^="conversation-turn-"], [data-virtualized-turn], [data-turn-key]';
  const msgSel = "[data-message-author-role], [data-user-message-bubble], [data-dil-response], [data-response-body], [data-final-response]";
  const idAttrs = ["data-message-id", "data-accepted-prompt-id", "data-content-search-unit-key", "data-dil-message-id", "data-chatgpt-selection-message-id", "data-dil-source-message-id", "data-chatgpt-search-message-ids"];
  const turns = [...main.querySelectorAll(turnSel)].filter((t) => !t.parentElement?.closest(turnSel)).slice(0, 20);
  const attrShape = (el, a) => { const v = el.getAttribute(a)?.trim(); return !v ? null : /[\s,]/.test(v) ? `${a}(multi)` : a; };
  const dataIdLike = (el) => [...el.attributes].map((a) => a.name).filter((n) => n.startsWith("data-") && /(id|key|turn|msg|message|unit|prompt|response)/i.test(n));
  return {
    turnCount: turns.length,
    streaming: Boolean(main.querySelector('[data-testid="stop-button"], [aria-busy="true"], [data-talvt-turn-state="streaming"], [data-talvt-turn-state="pending"]')),
    turns: turns.map((t, idx) => {
      const isLegacy = t.matches('article[data-testid^="conversation-turn-"]');
      const msgs = [...t.querySelectorAll(msgSel)].filter((m) => !m.parentElement?.closest(msgSel));
      return {
        idx, isLegacy, turnTag: t.tagName.toLowerCase(), turnDataAttrs: dataIdLike(t),
        msgCount: msgs.length,
        msgs: msgs.map((m) => {
          const selfIds = idAttrs.map((a) => attrShape(m, a)).filter(Boolean);
          const ancIds = [];
          for (let c = m.parentElement, d = 1; c && d <= 12; c = c.parentElement, d++) {
            const found = idAttrs.map((a) => attrShape(c, a)).filter(Boolean);
            if (found.length) ancIds.push({ depth: -d, attrs: found });
            if (c === t) break;
          }
          const descIds = [];
          for (const el of [...m.querySelectorAll(idAttrs.map((a) => `[${a}]`).join(","))].slice(0, 12)) {
            let d = 0; for (let c = el; c && c !== m; c = c.parentElement) d++;
            const found = idAttrs.map((a) => attrShape(el, a)).filter(Boolean);
            if (found.length) descIds.push({ depth: d, tag: el.tagName.toLowerCase(), attrs: found });
          }
          return {
            tag: m.tagName.toLowerCase(),
            matchedAttr: ["data-message-author-role", "data-user-message-bubble", "data-dil-response", "data-response-body", "data-final-response"].filter((a) => m.hasAttribute(a)),
            selfDataAttrs: dataIdLike(m),
            selfIds, ancIds, descIds,
            hasImg: Boolean(m.querySelector("img, picture, canvas")),
            hasText: Boolean(m.textContent?.trim()),
          };
        }),
      };
    }),
  };
})();
```
- **Decision:** Stopped cleanly after Increment A (zero production changes) per M4-01E §9. Once the owner pastes the sanitized JSON output above, Increment B will implement the exact minimal evidence-backed fix.

---

## 9. M4-01F — Dynamic Capture Continuity Diagnostics & Timing Experiments (ADR 057)

### Owner acceptance evidence (pre-M4-01F)
- **Generated-image success (*red cube and blue sphere*):** Owner manually exported a 1-page Windows Chrome PDF visibly containing the user prompt, assistant role, and actual generated raster image (no clipping/distortion; `missing-identity` did not recur). Coverage notice remained `Capture coverage is incomplete (unproven-edge)`. Recorded as manually demonstrated for this conversation only.
- **Long-chat failure (*Explain Agentic AI*):** `Ordering conflict (content-changed) at downward traversal. Window 5, known 5, acknowledged 4, processed prefix affected true, category multiple, retries 2/2 exhausted.`

### Diagnostic Implementation (`F01`–`F04`, `F-R02`, `F-R03`, `F-R17`)
1. **`classifyCategoryDiff()` ambiguity (`F-R02` — confirmed defect):** Previously returned `"multiple"` when `0` category hashes differed despite an overall `contentHash` mismatch (e.g., `derivedMathml` drift, which is serialized in `contentHash` but omitted from `computeCategoryFingerprints()`). Also, when `semanticContinuityHash` differs on an acknowledged message, `block` still carries comparison-only `"ack-visual:0"` placeholders, causing `assets` (and `structure` if any prior visual was `unsupported`) to differ alongside any semantic diff.
2. **Insufficient existing trace (`F03`):** Existing `reconcile` events did not record `conflictAlias`, `conflictAcknowledged`, `changedCategories`, `semanticHashEqual`, or `visualCompareOutcome`.
3. **Implemented diagnostic checkpoint (NOT a production capture fix):**
   - `src/adapters/chatgpt/trace.ts` & `src/adapters/chatgpt/dynamic.ts`: Fixed `0`-category diffs to report `"unclassified"`, added content-free mismatch telemetry (`conflictAlias`, `conflictIndex`, `conflictAcknowledged`, `changedCategories`, `changedCategoryCount`, `contentHashEqual`, `semanticHashEqual`, `prevVisualCount`, `currVisualCount`, `visualCompareOutcome`, `conflictRetryAttempt`) on `reconcile` `"retry"` and `"conflict"` events within existing `64 KiB` trace bounds, with zero changes to conflict acceptance, `MAX_CONFLICT_RETRIES = 2`, `MAX_GAP_RECOVERY = 3`, `FLUSH_HOLD_BACK = 1`, `sampleMs = 180`, `scrollStepFactor = 0.6`, or continuity/privacy safeguards.
   - Regression test `M4-01F (F-R02/F-R03/F-R17)` in `tests/integration/chatgpt-dynamic.spec.js`: verified exact `conflictAlias`, `changedCategories`, `"unclassified"` for 0-category diffs, `<= 64 KiB` bounds, and zero private sentinel/ID leakage.

### Controlled Timing Experiments (`F09-A` & `F09-B` — Closed as Inconclusive for Live Reliability)
- **Historical comparison (`F09-A`):** `git diff cafbf9f..1096352b -- src/adapters/chatgpt/dynamic.ts` showed `0` lines changed; traversal timing (`sampleMs = 180`, `scrollStepFactor = 0.6`, `TOP_STABLE_TICKS = 3`, `FLUSH_HOLD_BACK = 1`, `MAX_GAP_RECOVERY = 3`, `MAX_CONFLICT_RETRIES = 2`) has not sped up since the M2 checkpoint.
- **Synthetic 2×2 matrix (`F09-A`, isolated scratch harness, not production benchmarks):**
  - *Delayed-materialization fixture (`deferred-320ms`):* `180 ms` settling (`60%` and `30%` scroll steps) captured only `3/10` messages before stopping on `window-gap`; `500 ms` settling (`60%` and `30%` scroll steps) captured `10/10` messages in exact source order with `0` gaps.
  - *Persistent position-dependent hole fixture (`position-hole`):* Neither `180 ms` nor `500 ms` (at `60%` or `30%` scroll steps) resolved the persistent position-dependent hole (`5/10` messages, `window-gap`).
  - *Coverage qualification:* Even successful `10/10` synthetic captures still reported `unproven-edge`.
- **Isolated unpacked smoke tests (`F09-B`, scratch builds `F09B-A-180MS` vs `F09B-B-500MS`, not production benchmarks):**
  - Initial harness setup attempts failed before script alignment (`@playwright/test` ESM resolution, `chatgpt-capture.js` global `__gptToPdfJob` entry point, `about:blank` origin detection, and `capture:trace-store` `traceJson` key name).
  - Final smoke verification passed on both isolated builds (`permissions: ["activeTab", "scripting"]`, `0` runtime/CSP errors, identical non-`sampleMs` header limits): both acknowledged `8/8` synthetic messages (still reporting `unproven-edge`); elapsed durations were `2.310 s` (`180 ms` build) and `5.704 s` (`500 ms` build).
- **Live comparison outcome & owner decision (`F09-B`):**
  - Both live experimental configurations appeared to work according to the owner; detailed live traces and exact source completeness were not supplied.
  - Owner selected the existing `sampleMs = 180` and `scrollStepFactor = 0.6` configuration and closed `F09-A`/`F09-B` as **inconclusive for live reliability**.
  - **No production timing correction was implemented.** Intermittent `internal-hole`/`window-gap`, `content-changed` fingerprint conflicts, and `unproven-edge` coverage remain unresolved.

### Privacy-Safe Live Trace Retrieval Procedure (`F01`)
In Windows Chrome, right-click inside the **GPT to PDF** popup → **Inspect** → **Console**, and run (zero raw IDs, hashes, text, or URLs):
```js
chrome.runtime.sendMessage({ type: "capture:trace" }).then((r) => console.log(JSON.stringify(r?.trace?.events?.filter((e) => e.kind === "reconcile" && (e.outcome === "retry" || e.outcome === "conflict")), null, 2)));
```

### Final Verification Record (ADR 043 Integrated Functionality, Node.js 26.8.1)
- Earlier M4-01F Increment A verification passed `pnpm typecheck`, `pnpm lint`, `63/63` Vitest, `815.09 kB` build, and `65/65` Chromium integration, while `pnpm test:e2e` stopped at `28/30` (`FreePhysicalMemory_MiB=1204.4`, `7.2 m`) due to documented intermittent harness blocker `E2E-001` at `conversation.spec.js:96` (`Expected: chrome-extension://.../popup.html`, `Received: undefined` after `Extensions.triggerAction`).
- **Final sequential run against published source (`158/158` automated tests, `0` retries):**
  - `pnpm typecheck`: exit `0` (`59.75 s`)
  - `pnpm lint`: exit `0` (`17.61 s`)
  - `pnpm test`: exit `0`, **`63/63`** Vitest (`12/12` files, `5.40 s` / `8.05 s` wall)
  - `pnpm build`: exit `0`, **`815.09 kB`** (`815,086` B, `4.83 s`; `manifest.json` `permissions: ["activeTab", "scripting"]` only; `sampleMs: 180` retained)
  - `pnpm exec playwright test -c tests/integration/playwright.config.js --reporter=list`: exit `0`, **`65/65`** Chromium integration (`1.9 m` / `116.69 s`, `0` retries, preflight RAM `1,238.8 MiB`)
  - `pnpm test:e2e`: exit `0`, **`30/30`** E2E (`7.3 m` / `444.64 s`, `0` retries, preflight RAM `1,306.4 MiB`, post-run RAM `1,939.3 MiB`; both `conversation.spec.js:460` native-timing tests passed without modifying timeouts or assertions)
  - `git diff --check`: exit `0`
- **Qualification:** `E2E-001/002` remain preserved as open intermittent harness risks (a single passing E2E run does not establish permanent resolution). All unresolved M2/M4/V1 blockers remain retained.

---

## 10. IMG-12A — Cross-Origin Image Retrieval Feasibility & Security Design (Investigation Only — Unapproved Proposal)

### Owner-approved sequencing
- Owner approved prioritizing **IMG-12A** (investigation-only feasibility and security design) ahead of **M4-02** (offline math rendering). Zero production source files, manifest permissions, dependencies, storage schemas, or capture behavior were modified.

### Confirmed current rejection mechanism & fetch-timeout defect
1. **Cross-origin rejection (`src/adapters/chatgpt/assets.ts:1217-1226`):** `AssetCollector.resolvePending()` resolves each `<img>` URL against `sourceOrigin`, checks `safeHttpUrl(resolved.href)`, and unconditionally rejects `resolved.origin !== sourceOrigin` with `asset-cross-origin-inaccessible` before issuing any `fetch()`. Same-origin `fetchWithBoundedTimeout()` (`assets.ts:275-297`) omits `referrerPolicy: "no-referrer"`.
2. **Confirmed body-streaming timeout & cancellation defect (`assets.ts:232-297`):** `fetchWithBoundedTimeout()` clears its `setTimeout` and removes the caller `signal` abort listener inside `finally` as soon as `fetch()` resolves response headers. Consequently, a stalled or slow-streaming response body can hang `readResponseBytesBounded()` indefinitely past `ASSET_LIMITS.fetchTimeoutMs` (`10,000 ms`), and caller cancellation during a suspended `reader.read()` does not cancel the underlying stream.
3. **Stream-cancellation truncation hazard (discovered in Chromium experiment):** Calling `reader.cancel()` on an active `ReadableStreamDefaultReader` causes `await reader.read()` to resolve with `{ done: true, value: undefined }` rather than throwing. Any end-to-end bounded helper must re-check `controller.signal.throwIfAborted()` immediately *after* `await reader.read()` so timed-out or cancelled streams are never silently accepted as truncated valid images.

### Isolated Chromium Option A feasibility results (synthetic dual-origin HTTP fixtures, `activeTab` + `scripting` only)
| Scenario | Observed Result | Classification |
|---|---|---|
| Public cross-origin PNG **with** `Access-Control-Allow-Origin: *` (`mode: "cors"`, `credentials: "omit"`, `redirect: "error"`, `referrerPolicy: "no-referrer"`) | `200 OK`, `70 B`, PNG magic verified (`bc09c259...`), server saw `Cookie: null` (despite seeded provider cookie) and `Referer: null` | Retrieved & validated |
| Public cross-origin PNG **without** CORS headers | `TypeError: Failed to fetch`, `0` readable bytes | CORS denial |
| Cross-origin `302` redirect to valid CORS PNG | `TypeError: Failed to fetch`, redirect target received `0` hits | Redirect rejected |
| Cross-origin `401` **with** CORS vs `403` **without** CORS | `401` observable (`auth-unavailable`); `403` without CORS opaque (`TypeError: Failed to fetch`) | Auth restriction / CORS denial |
| Invalid MIME (`text/html`) & spoofed PNG bytes (`image/png` + text) | Rejected (`unsupported-mime`, `invalid-binary`) | Invalid/unsafe content |
| Oversized declared (`5,243,904 B`) & streaming (`> 5 MiB`) | Rejected (`too-large-declared`, `too-large-stream` at `5,373,925 B`) | Resource ceiling (`5 MiB`) |
| Slow-streaming body (`400 ms` timeout) — **current helper** | **Hung past `1,200 ms` (`1,211 ms` sentinel)** | Confirmed timeout defect |
| Slow-streaming body (`400 ms` timeout) — **proposed end-to-end helper** | Aborted cleanly at `416 ms` (`status: "timeout"`) | Bounded timeout verified |
| Mid-stream cancellation (`150 ms` abort) — **proposed helper** | Aborted cleanly at `151 ms` (`status: "cancelled"`) | Bounded cancel verified |
| Regressions (same-origin PNG, `data:` PNG, `blob:` PNG) | All `3/3` resolved & validated (`70 B`, PNG magic ok) | Regressions intact |
| Downstream reuse (`createDocumentReader` → Markdown ZIP & PDF HTML) | Markdown `![...](<assets/asset-cross-origin-1.png>)` (`686 B` ZIP); PDF `<img class="pdf-image" src="blob:chrome-extension://...">` (`0` diagnostics) | Capture-once/export-many verified |

### Proposed Option B design (unapproved — requires explicit owner ADR & verified live hostnames)
- **Live host discovery first:** Do not invent provider hostnames. Owner runs a compact read-only Console diagnostic on live ChatGPT to report only distinct cross-origin image hostnames, counts, and structural categories (zero full URLs, query tokens, text, or bytes).
- **Recommended staged path:**
  1. **Phase 1 (lowest risk, zero new permissions):** Fix the `fetchWithBoundedTimeout` + `readResponseBytesBounded` end-to-end timeout/cancel/referrerPolicy defect AND enable permission-free CORS-authorized HTTPS cross-origin retrieval (`mode: "cors"`, `credentials: "omit"`, `redirect: "error"`, `referrerPolicy: "no-referrer"`) under existing `activeTab` + `scripting` permissions (policy update requires owner approval).
  2. **Phase 2 (only if verified live hosts lack CORS headers):** Add narrow `optional_host_permissions` in `wxt.config.ts` strictly for owner-verified HTTPS provider origins, requested in the popup click user gesture (`chrome.permissions.request`) after explicit consent, fetched only by the extension service worker via a dedicated image-only, session/tab/frame/document/job-validated handler (`credentials: "omit"`, `redirect: "error"`, `referrerPolicy: "no-referrer"`, `64` assets / `5 MiB` / `25 MiB` ceilings, magic-byte & SVG sanitization, private-network/IP rejection), and revoking only newly acquired temporary grants via `chrome.permissions.remove` on session end/cancel/failure/sweep without removing unrelated prior grants.
- **Unresolved risks:** Live ChatGPT external image hostnames, CORS header availability, signed/expiring URLs, and auth-required CDN endpoints remain **untested live behavior** until owner-executed read-only host classification is supplied.

---

## 11. IMG-12B — End-to-End Asset Fetch Reliability Correction & Latest Live Failure Evidence (ADR 058)

### Implemented correction (`src/adapters/chatgpt/assets.ts`)
- Replaced split `fetchWithBoundedTimeout()` + `readResponseBytesBounded()` with `fetchResponseBytesBounded()` owning a single `AbortController` and `setTimeout(ASSET_LIMITS.fetchTimeoutMs = 10_000)` from `fetch()` through complete response-body consumption.
- Preserved `credentials: "omit"`, `redirect: "error"`, cross-origin rejection (`asset-cross-origin-inaccessible`), `64` assets / `5 MiB` per asset / `25 MiB` total ceilings, MIME/magic-byte/SVG checks, and `activeTab` + `scripting` manifest permissions.
- Wired abort/timeout to `reader.cancel()`, re-checked `controller.signal.throwIfAborted()` immediately *before* and *after* `await reader.read()` (preventing cancelled `{ done: true }` reads from returning truncated bytes), cancelled unused response bodies on early rejections, released locks/timers/listeners in `finally`, and applied the same helper to HTTP, Blob, and acknowledged-visual revalidation (`revalidateVisualElement()`).

### Before / After regression evidence (`B-R01`–`B-R16`)
- **Failing-before (`tests/integration/chatgpt-assets.spec.js`, `IMG-12B`):** Against unpatched `assets.ts`, cancelling during a pending `reader.read()` on a stalled image body failed (`Expected: "rejected"`, `Received: "hung-past-1200ms"`).
- **Passing-after:** `tests/unit/asset-fetch.test.ts` (`6/6` passed: `B-R01`–`B-R10` + timer/listener/reader lock cleanup), `tests/integration/chatgpt-assets.spec.js` (`IMG-12B` passed in `8.1 s`), and installed-extension `IMG-12B E2E` (`B-R14`/`B-R15`/`B-R16`) in `tests/e2e/chatgpt-markdown.spec.js`.

### Latest live failure evidence (sanitized owner observations — unresolved)
- **Exported PDF:** `37` pages, explicitly incomplete.
- **Stop reason:** `loading-timeout` (`elapsedMs: 51,762 ms`, `totalSteps: 116`).
- **Counts & edges:** `known: 7`, `acknowledged: 6`, `retained: 1`; `gapRecoveryAttempts: 3`; `topEdgeReached: true`, `bottomEdgeReached: false`; scroll restoration and cleanup reported successful.
- **Internal-hole precursor:** Internal hole occurred at `scrollTop: 39,820.7 px`, with observed aliases changing from `M1–M7` to `M1, M2, M6, M7`, and temporary recovery `scrollHeight` changing from `75,147 px` to `44,051 px`.
- **Final recovery observations (`44,355 ms` and `51,761 ms`):** Both observations discovered `7` identities but remained unsettled (`mutationCount` increased from `47` to `55`; `streaming: false`, `busy: false`; `0` successful extractions in final recovery observations). Trace truncated (`96` dropped events).
- **Root-cause discipline:** This `loading-timeout` followed the previously observed internal-hole behavior. **Do not claim the asset-streaming defect caused this live failure** — the exact readiness condition and underlying virtualization/discovery mechanism remain unresolved.

### Final IMG-12B ADR 043 Verification Record (Node.js 26.8.1 — `166/166` Passed)
- `pnpm typecheck`: exit `0` (`55.91 s`)
- `pnpm lint`: exit `0` (`17.39 s`; re-verified after fixing `IMG-12B E2E` button selector `'Cancel capture'` → `'Cancel'`)
- `pnpm test`: exit `0`, **`69/69`** Vitest (`13/13` files, `6.75 s` / `9.51 s` wall; includes `6/6` new `tests/unit/asset-fetch.test.ts` tests)
- `pnpm build`: exit `0`, **`816.85 kB`** (`816,845` B, `9.71 s`; `manifest.json` `permissions: ["activeTab", "scripting"]` only)
- `pnpm exec playwright test -c tests/integration/playwright.config.js --reporter=list`: exit `0`, **`66/66`** Chromium integration (`2.1 m` / `131.29 s`, `0` retries, preflight RAM `1,482.2 MiB`, post-run RAM `1,634.0 MiB`)
- `pnpm test:e2e`: exit `0`, **`31/31`** E2E (`8.6 m` / `519.63 s`, `0` retries, preflight RAM `2,315.6 MiB`, post-run RAM `2,423.5 MiB`; followed an initial `30/31` run where `IMG-12B E2E` queried `'Cancel capture'` instead of `'Cancel'`, and a `30/31` run where `conversation.spec.js:460` hit a transient `page.goto: net::ERR_ABORTED` on the unrelated POC-02-03 fixture)
- `git diff --check`: exit `0`.
- **Publication status:** Published on `origin/feature/m4-pdf-export` (Phase A gate satisfied; `E2E-001/002` and all M2/M4/V1 open blockers remain preserved).

---

## 12. M4-01G — Capture-Fidelity Regression Investigation (M4-01E vs M4-01F — Investigation Only)

### Approved sequencing & baseline
- Owner approved **M4-01G** after **IMG-12B** and before **IMG-12C** (investigation only; zero production rollbacks, fixes, or permission changes).
- Published HEAD remains `01855807cd59577ac01a4e986f7943e1a4b03a44` (M4-01F); IMG-12B remains implemented and unit/targeted-integration verified locally (uncommitted due to `1,024 MiB` RAM preflight on full browser suites; all IMG-12B files preserved untouched).

### Source diff audit: M4-01E (`1096352b`) vs M4-01F (`01855807`)
- `static.ts`, `semantic.ts`, `assets.ts`, `diagnostics.ts`, `math.ts`, `selection.ts`, `exporters/*`, and `entrypoints/*`: **0 lines changed** (byte-for-byte identical).
- Only `dynamic.ts` and `trace.ts` changed, adding read-only `ContinuityDiag` trace metadata on `reconcile` retry/conflict events and fixing `0`-category diff classification to `"unclassified"`. No discovery, extraction, asset resolution, fast-path, hold-back, or persistence behavior changed.

### Isolated synthetic 8-scenario comparison (M4-01E vs M4-01F, identical `180 ms` / `60%` / `6,500 ms` settings)
Executed [m4_01g_compare.mjs](file:///C:/Users/User/.gemini/antigravity/brain/e7a7712d-1e52-410e-a817-b9df889ef973/scratch/m4-01g/m4_01g_compare.mjs) in Chromium against isolated `git archive` extractions of `1096352b` and `01855807`:
- **Result:** All `8/8` scenarios produced **identical** capture outcomes, persisted block counts/content, asset counts, diagnostics, and gap-recovery counts on M4-01E and M4-01F (only ±1 timer jitter in `fastPathSkips` counts):
  - `P1` (empty/unmaterialized final message with valid identity): **BOTH** acknowledged and persisted `"A message has no supported accessible content."` (`unsupported-content`, `incomplete`) with zero bounded readiness wait.
  - `P2` (deferred body materializing at `280 ms` before bottom edge): **BOTH** recovered full text via DOM mutation breaking fast-path.
  - `P3` (visual element detaching during async `resolvePending()`): **BOTH** emitted `asset-detached` (`assetCount: 0`, `incomplete`) and persisted the degraded record without retrying/re-observing the window.
  - `P4` (SVG disappearing after acknowledgment) & `P8` (acknowledged text mutation): **BOTH** rejected cleanly with `ordering-conflict`.
  - `P5` (height contraction/restoration), `P6` (unacknowledged code change), `P7` (static fast-path): **BOTH** completed identically (`unproven-edge`).

### Decision gate conclusion: **Outcome D — Multiple Independent Causes (Supported Working Diagnosis; B + C, No M4-01F Regression Demonstrated)**
1. **No M4-01F regression demonstrated (Not Outcome A):** `P1` and `P3` were reproduced identically in both M4-01E (`1096352b`) and M4-01F (`01855807`), and the eight synthetic comparisons support equivalent capture behavior across all tested scenarios. However, earlier M4-01A through M4-01E changes (`8fae654c..1096352b` modified `assets.ts`, `semantic.ts`, and `static.ts`) have **not** been conclusively ruled out as contributing factors relative to the reference 73-page export.
2. **Confirmed pre-existing readiness defects in both tested versions (Outcome B):** (a) premature acceptance/acknowledgment of identity-bearing but empty/unmaterialized messages (`P1`, consistent with Build B's empty CareerPilot AI final turn), and (b) no bounded re-observation when `asset-detached` occurs on an unacknowledged record during async asset resolution (`P3`, consistent with `asset-detached` in Build B).
3. **Source-layout divergence & evidence qualifications (Outcome C):** Build B's final `scrollHeight` (`43,771 px` vs `75,147 px` in Build A and M2-08D-LIVE-DIAG, `-41.8%`) establishes source-layout divergence between live runs, **but does not independently prove that virtualization caused every missing content item**. Likewise, the `73`-page versus `43`-page difference is a symptom rather than a sufficient fidelity measurement. Outcome D is recorded as the **supported working diagnosis** without overstating live causality.

---

## 13. M4-01H — Targeted Capture-Readiness Hardening (Option 1 — ADR 059)

### Implementation summary
- **Structural P1 empty-message detection (`src/adapters/chatgpt/semantic.ts`):** Added lightweight internal non-UDM `emptyMessageIds: ReadonlySet<string>` returned by `captureChatGPTDocument()`, populated only when `body(message)` returns `0` blocks (`children.length === 0`) prior to pushing `"A message has no supported accessible content."`. Genuinely unsupported nonempty elements (`<iframe>`, malformed tables, etc.) never enter `emptyMessageIds`.
- **Bounded P1/P3 readiness recovery (`src/adapters/chatgpt/dynamic.ts`):**
  - `MAX_EMPTY_MESSAGE_RETRIES = 3` (~`540 ms` at `180 ms` settling, strictly bounded by `limits.waitMs = 6,500 ms` and global `deadline` via non-resetting `firstSeenAt` per-message retry state).
  - `MAX_DETACHED_ASSET_RETRIES = 2` (~`360 ms` at `180 ms` settling) on unacknowledged `asset-detached` failures.
  - Narrow fast-path (`activeReadinessRetryIds.size === 0`) and `flushPersistedBlocks()` clamping while an active readiness retry is pending, plus transient-unmount candidate protection and multi-batch `lastValidatedIdsKey` fix (`batchStart + batchSize >= totalVisible`, resolving a pre-existing mid-window fast-path skip caught by `M2-08D-OMF-H05`).
  - Graceful fallback with explicit `unsupported-content` / `asset-detached` diagnostics (`coverage: "incomplete"`) on retry exhaustion; zero changes to `sampleMs = 180`, `scrollStepFactor = 0.6`, `FLUSH_HOLD_BACK = 1`, `MAX_CONFLICT_RETRIES = 2`, `activeTab` + `scripting` permissions, or UDM/IndexedDB schemas.

### Verification record (Node.js 26.8.1 — Local Uncommitted; E2E Publication Blocker)
- `pnpm typecheck`: exit `0` (`53.53 s`)
- `pnpm lint`: exit `0` (`13.43 s`)
- `pnpm test`: exit `0`, **`69/69`** Vitest (`13/13` files, `4.72 s`)
- `pnpm build`: exit `0`, **`817.99 kB`** (`manifest.json` `permissions: ["activeTab", "scripting"]` only)
- `pnpm exec playwright test -c tests/integration/playwright.config.js --reporter=list`: exit `0`, **`69/69`** Chromium integration (`2.3 m` / `139.39 s`, `0` retries, preflight RAM `1,080.9 MiB`, post-run `1,365.4 MiB`), including all `3/3` new `tests/integration/m4-01h-readiness.spec.js` tests (`G-AC-01`–`G-AC-10`) and `M2-08D-OMF-H05` (`40/40` `distinct` in `424 ms`).
- `pnpm test:e2e`: **Blocked from publication** — Run 1 (`1,417.5 MiB` preflight, `8.2 m`): **`30/31`** (`12/12` `chatgpt-markdown.spec.js`, `12/12` `conversation.spec.js`; failed `foundation-startup.spec.js:41` 5000 ms cold-launch IndexedDB poll timeout with `background.js` unchanged at `161.76 kB`). Run 2 (`1,962.2 MiB` preflight, `7.5 m`): **`28/31`** (`12/12` `chatgpt-markdown.spec.js`; failed `conversation.spec.js:176` `page.goto: net::ERR_ABORTED` × 2 + `foundation-startup.spec.js:41`).
- `git diff --check`: exit `0`.
- **Publication status:** Preserved locally uncommitted above Phase A commit `6107fc101a3a7f302cb2c12e741457132d702708` per ADR 043 & M4-01H §8–§9 (no speculative test/timeout weakening and no blind retries).


## Product recovery — conversation continuity and SVG fidelity · 2026-12-07

- **Scope and classification:** Integrated functionality (ADR 043). Preserved the owner's local M4-01H changes. Built `8fae654c` and `6107fc10` from separate Git archive directories using the installed WXT toolchain.
- **Owner artifact:** Local inspection of the supplied 37-page A4 PDF found three user and three assistant headers, `window-gap` on page 1, unsupported SVG markup on page 21, a Gemini prompt on the final page, and no CareerPilot text. Pages 1, 3, 22 and 32 contain diagram glyphs painted `#EDEDED`. A rendered PDF can establish visible omissions and paint colors. The original SVG source and the exact failing live window remain unavailable for comparison.
- **Traversal:** The same position-dependent nine-message synthetic fixture reproduced the failure in `8fae654c`, `6107fc10`, and local M4-01H. Each acknowledged 3/9 and terminated on `window-gap` after visiting 0, 120, 0, 30, 0, 30 px. This mechanism already exists in the 73-page reference build and traces to the internal-hole recovery in `cafbf9f`. The third attempt now uses the interval between the last validated window and the failed observation when they bound a forward gap. In the fixture it visited 15 px and acknowledged all nine exact IDs and bodies in source order, including the final message. Overlap validation, acknowledgment immutability, retry count and incomplete status on exhaustion are preserved.
- **SVG:** The opaque-background heuristic introduced in `bc70dcc` treated a node rectangle as a background. The clone now checks viewport coverage, visible geometry, and effective opacity. For SVGs with explicit dimensions, the asset records their measurable CSS display size. The previous attribute-first fallback traces to `68812ef`. A narrow set of matched SVG class rules can now be resolved to safe computed presentation attributes and removed before the inert clone passes existing validation. The stylesheet is removed before export. Unsupported or unsafe markup keeps an explicit diagnostic. The exact reason for the live chart's rejection still requires its source SVG.
- **Rendered PDF:** The same diagram fixture exported only the 20×10 asset and dropped the chart on all three baselines. It now captures a 560×280 flowchart and a 540×210 chart and prints both on a single A4 page. Visual inspection of the rendered page verified readable light labels on a dark background, nodes, a line and arrowhead, distinct bars, labeled values and axes, with both graphics inside the page. The fixture checks captured block and blob callbacks through reconstructed PDF, while the installed-extension suite covers production storage. Live acceptance, including the final CareerPilot response and the exact live bar chart, remains pending.
- **Verification history:** The first check caught an incomplete trace strategy type and a dimensions regression for viewBox-only SVGs. Both were corrected while preserving the existing assertions. The next run passed typecheck, lint, 69/69 unit tests, a production build, and 71/71 Chromium integration tests at 1,233.6 MiB preflight. The full E2E run passed 30/31 at 1,238.7 MiB preflight. The sole failure was the exact unsupported-SVG warning at `chatgpt-markdown.spec.js:1499`. Restored the existing warning text while preserving the rejection and its diagnostic code. All installed-extension PDF preview cases passed in that run.
- **Final combined recovery & contrast verification (2026-12-07):** Added CSS Color 4 (`oklch`/`oklab`/`hsl`/`color(...)`) and space-separated `rgb` parsing, 64-hop ancestor background discovery, `#1e293b` transparent fallback, light-background neutral-only `#EDEDED` → `rgb(30, 41, 59)` darkening with element-attribute priority (preventing cross-SVG `<style>` leakage) while preserving chromatic fills, `.pdf-svg-diagram` printable scaling (`width: 100%; max-height: 220mm; height: auto`), `<style type="text/css">` chart inlining with `matchedRules.size > 0` enforcement, scoped `MutationObserver` filtering non-conversation composer/tooltip/button attribute churn, and proportional `scrollHeight`-aware gap recovery (`MAX_GAP_RECOVERY = 5`). Visually inspected `@media print` PNG (`visual-06-print.png`) confirming readable dark-mode `oklch` flowchart, light-bg darkened neutral architecture labels/connectors with preserved blue/green boxes, inlined `<style>` bar chart, and blocked `@import` SVG fallback. Final ADR 043 suite passed **173/173** (`pnpm typecheck`, `pnpm lint`, `69/69` Vitest, `823.95 kB` build with `permissions: ["activeTab", "scripting"]`, `73/73` Chromium integration at `1,309.0 MiB` preflight, and `31/31` `pnpm test:e2e` at `1,272.2 MiB` preflight).

### M4-01I / M4-01J / M4-01K — Light/Dark PDF Theme, Adaptive Readiness & Theme-Aware Internal SVG Visibility (2026-12-08)

- **Owner live evidence (80-page dark-mode PDF):** Confirmed 4 user + 5 assistant headers, CareerPilot AI response through page 80, generated raster image on page 9, all 12 long-content checkpoints, and clean dark-mode text/code/tables with zero `loading-timeout`, while identifying pale labels on light internal diagram boxes on Pages 4, 36, 48, and 75.
- **M4-01I (Light/Dark PDF Theme):** Added `PdfTheme = "light" | "dark"` (default `"light"`) in `src/exporters/pdf/reconstruct.ts` + `index.ts`, CSS variables, `@page` background, `print-color-adjust: exact`, accessible `Theme` selector in `entrypoints/print-preview/App.tsx` + `style.css` reusing the same immutable IndexedDB session with `blob:` URL cleanup, and a concise Chrome Background graphics tip.
- **M4-01J (Adaptive Readiness):** Replaced rigid `6,500 ms` loading termination in `src/adapters/chatgpt/dynamic.ts` with a content-free progress-aware stall watchdog (`evaluateWaitWatchdog`, bounded `seenWaitStates` + monotonic peaks preventing cyclic resets), scoped `MutationObserver` filtering non-conversation UI churn while retaining in-turn semantic attribute detection, provisional scroll-host binding during zero-turn initial loading, and `readiness-stalled` omission diagnostics (`src/adapters/chatgpt/diagnostics.ts`).
- **M4-01K (Theme-Aware SVG Presentation — Option A + Option B):** Added pure export-only `src/exporters/pdf/svg-theme.ts` evaluating WCAG 2.1 contrast (`>= 4.5:1` text, `>= 3.0:1` neutral strokes/markers) against each `<text>`/`<tspan>` label's actual local painted box surface (before: `#EDEDED` on `#fef3c7`/`#eff6ff` `< 1.1:1`; after: `#0f172a` on pastel/light boxes `>= 14:1`, `#EDEDED` on dark-adapted neutral cards `#1e293b` `>= 12:1`, `#f8fafc` on `#0f172a` dark page `>= 15:1`, `#cbd5e1` strokes `>= 10:1`), preserving chromatic chart series, raster pixels, stored SVG blobs, and UDM records, with Option B verbatim preservation + light-surface fallback + `pdf-svg-theme-fallback` diagnostic for gradients/patterns/filters/complex transforms.
- **Visual & automated verification (`181/181`, Node.js 26.8.1, `0` retries):** `pnpm typecheck` (`0`), `pnpm lint` (`0`), **`74/74` Vitest** (`14/14` files, including `4/4` `svg-theme.test.ts`), **`842.54 kB`** build (`permissions: ["activeTab", "scripting"]`), **`76/76` Chromium integration** (`2.5 m`, preflight RAM `1,211.1 MiB`, including `2/2` `m4-01j-adaptive-readiness.spec.js` and `M4-01I/K` Light & Dark A4 PDF metrics: Light `118,761 B` / Dark `118,735 B`, `3` pages, `12` fonts, `1` raster image, `[596, 843]` pt, `0 px` overflow, identical diagram dimensions `[794×312, 794×232, 794×311, 640×480]`), **`31/31` `pnpm test:e2e`** (`6.6 m`, preflight RAM `1,043.3 MiB`), direct visual inspection of `light-theme-print.png` and `dark-theme-print.png`, and `git diff --check` (`0`). Open P0/V1 items (exact source completeness/`unproven-edge`, possible Python code truncation, unsupported bar chart, five cross-origin image omissions, complex math, DOCX/M4-02, and all V1 release gates) remain preserved.

### Protected Baseline B01 & M4-01L — Generated Raster Image Investigation (2026-12-08)

- **Protected Baseline B01:** Branch `feature/m4-pdf-export`, published commit `3d7f0e2d2606bc695c00a1dc46114e129c137203`, build size `842.54 kB` (`permissions: ["activeTab", "scripting"]`), automated gate `181/181` passing, preferred theme `Light`, reference manual output `79`-page *Explain Agentic AI* PDF (owner accepted Light-mode diagram readability and sizing, all 9 message headers, all 12 checkpoints, and CareerPilot AI tail). Known limitations preserved: exact source completeness/`unproven-edge`, incomplete Python code, five cross-origin images (`IMG-12`), unsupported page-23 SVG bar chart, Dark-mode visibility, complex mathematics, DOCX (`M4-02`), and all V1 release gates.
- **Forensic trace across Stages 1–10 (read-only):**
  1. `git diff --stat 9a738036..3d7f0e2d` confirmed **zero lines changed** in `src/adapters/chatgpt/assets.ts`, `src/adapters/chatgpt/semantic.ts`, `src/adapters/chatgpt/static.ts`, `src/infrastructure/storage/`, `src/infrastructure/chrome/`, or `entrypoints/chatgpt-capture.ts` between the 80-page export (generated robot workspace image present on Page 9) and the 79-page export (`3d7f0e2d`).
  2. Full-repository search confirmed the literal string `"Image unavailable"` **does not exist anywhere in `src/`, `entrypoints/`, or `tests/`**. Extension-generated image failures always emit `"Unsupported content: <reason>"`, `"[Unavailable image: <alt> (<reason>)]"`, or `"Unavailable image"`.
  3. `entrypoints/print-preview/App.tsx` and `src/exporters/pdf/reconstruct.ts` leave `kind === "raster"` blobs completely untouched across Light and Dark themes (`adaptSvgForPdfTheme` runs only when `ref.kind === "svg" && ref.mime === "image/svg+xml"`).
  4. **Conclusion (earliest failing stage — unresolved live source hypothesis):** No extension code regression was introduced by M4-01K. The literal `"Image unavailable"` text on Page 9 matches ChatGPT's own web UI fallback when a generated image's signed URL expires in an open tab or fails to load from OpenAI's CDN; our capture engine faithfully extracted that DOM text with `0` `<img>` elements present on that turn. Per M4-01L §4, **zero speculative production code changes** were made.
- **Latest owner recovery evidence & M4-01L closure (`182/182`, 2026-12-08):** Owner generated an **80-page Light-mode PDF** on Baseline B01 (`3d7f0e2d`) with the generated robot workspace raster image **restored on Page 9**, all 4 user + 5 assistant message headers, all 12 long-content checkpoints exactly once, final document integrity token, CareerPilot AI through Page 80, zero `loading-timeout`, accepted Light-mode diagram readability/sizing, and `incomplete (unproven-edge)` warning. This supports a transient source or loading condition without conclusively proving an expired signed URL or ruling out an indirect regression. Full ADR 043 gate passed **`182/182`** (`pnpm typecheck` `0`, `pnpm lint` `0`, `74/74` Vitest, `842.54 kB` build with `activeTab` + `scripting` only, `77/77` Chromium integration at `1,639.5 MiB` preflight including `m4-01l-raster-baseline.spec.js`, `31/31` `pnpm test:e2e` at `1,569.4 MiB` preflight, `git diff --check` `0`) with zero production code changes.

### M4-01M — Read-Only Content Integrity & `unproven-edge` Audit (2026-12-08)

- **Scope:** Read-only investigation of suspected Python code truncation (`verify_gemini.py`, Pages 68–69; `Python Agent`, Pages 15–16) and `unproven-edge` coverage classification. **Zero production code modified**; Baseline B01 (`3d7f0e2d`, `842.54 kB`) preserved intact.
- **Pipeline comparison (deterministic synthetic 78-line / `2,024 B` Python script, SHA-256 `13572d823e17`):**
  - `S1` (standard `<pre><code>`): `2,024 B` / `78` lines / SHA `13572d823e17` (**100% match**), `0` diagnostics, final marker preserved in UDM, Markdown, and PDF HTML.
  - `S2` (full non-virtualized CodeMirror 6 `.cm-editor > .cm-scroller > .cm-content > .cm-line × 78`): `2,024 B` / `78` lines / SHA `13572d823e17` (**100% match**), `0` diagnostics, final marker preserved in UDM, Markdown, and PDF HTML.
  - `S3` (**virtualized CodeMirror 6**: `42` mounted `.cm-line` + `<div class="cm-gap" style="height:1200px">`): **`1,008 B` / `42` lines / SHA `c29fd8d0d794`** (silently dropped `36` trailing lines, ending at `return`), **`0` diagnostics** (`extractCodeMirrorText()` at `src/adapters/chatgpt/semantic.ts:670-697` reads only mounted `.cm-line` children and does not detect `.cm-gap` or nested `.cm-scroller` overflow).
  - `S4` (`<pre>` wrapping `.cm-editor`): hit `semantic.ts:1241` (`<pre>` branch before `findCodeMirrorContent()`) and emitted `unsupported` (`unsupported-content`).
- **Live case classifications:** Both `verify_gemini.py` (Pages 68–69) and `Python Agent` (Pages 15–16) are classified **Outcome F (Insufficient live source evidence)** because live ChatGPT "Copy code" text and live DOM snapshots were not locally accessible; synthetic probe confirms **Outcome B** (Stage B semantic extraction of virtualized CodeMirror 6 `.cm-gap`) as a real silent-truncation mechanism while ruling out **Outcome C** (UDM/storage) and **Outcome D** (Markdown/PDF exporters) for materialized code.
- **`unproven-edge` coverage review:** Confirmed `classifyDynamicCoverage()` (`src/adapters/chatgpt/diagnostics.ts`) and `dynamic.ts` intentionally emit `stopReason: "unproven-edge"` because ChatGPT's DOM exposes no authoritative total-message-count or conversation-boundary proof, and any omission diagnostic (5 cross-origin images + 1 unsupported bar chart) forces `coverage: "incomplete"`. Preserved unchanged as an honest epistemic safeguard.
- **Approved sequencing retained:** M4-01L closure → M4-01M audit → separately approved targeted code-capture correction (only if owner Copy-vs-DOM check confirms Outcome B) → resume approved roadmap (`IMG-12C` / `M4-02`), keeping all V1 release gates intact.

### M4-01N — Virtualized CodeMirror Integrity & Bounded Recovery (ADR 061, 2026-12-08)

- **Root cause addressed:** `extractCodeMirrorText()` (`semantic.ts:670-697`) previously extracted only currently mounted `.cm-line` DOM nodes without checking `.cm-gap` spacers, silently truncating virtualized CodeMirror 6 blocks (`42/78` lines, `0` diagnostics in `S3`), while `<pre>`-wrapped `.cm-editor` fell into `semantic.ts:1241` (`S4`).
- **Stage A (Detection) + Stage B (Bounded Recovery):** Added isolated `src/adapters/chatgpt/codemirror.ts` (`extractCodeMirrorSnapshot`, `recoverVirtualizedCodeMirror`, `CODEMIRROR_RECOVERY_LIMITS`: `maxSteps=200`, `maxWaitMs=6,000 ms` clamped by outer job `deadline`, `maxChars=120,000`, `maxLines=10,000`, `maxNoProgressSteps=4`, `maxOverlapRetries=2`), added `"code-virtualized-incomplete"` to `KNOWN_OMISSION_DIAGNOSTIC_CODES` in `src/adapters/chatgpt/diagnostics.ts`, extended `findCodeMirrorContent()` in `semantic.ts` for `<pre>`-wrapped `.cm-editor`, and wired bounded pre-acknowledgment recovery into `dynamic.ts` without modifying outer scrolling, adaptive readiness, raster capture, SVG theme adaptation, or PDF layout/sizing.
- **Before vs After (78-line Python fixture, `2,024 B`, SHA-256 `13572d823e17`):**
  - Before (`af9fc20a`): `42/78` lines, `1,008 B`, SHA `c29fd8d0d794`, `0` diagnostics, missing `FINAL_MARKER_OK`.
  - After (M4-01N): **`78/78` lines, `2,024 B`, exact SHA-256 `13572d823e17`**, `0` diagnostics on complete recovery, preserved across UDM, Markdown, PDF HTML, and real Chromium A4 PDF (`m4-01n-recovered-code-print.png` visually inspected: all 78 lines + duplicate lines + Unicode + raster + SVG + table + `0 px` overflow; nested and outer scroll restored). Unrecoverable/intermediate/disjoint/detached/conflicting gaps explicitly emit `code-virtualized-incomplete` (`coverage: "incomplete"`).
- **Full ADR 043 verification (`184/184`, Node.js 26.8.1, `0` retries):** `pnpm typecheck` (`0`, `14.9 s`), `pnpm lint` (`0`), **`74/74` Vitest** (`4.06 s`), **`850.50 kB`** build (`permissions: ["activeTab", "scripting"]`), **`79/79` Chromium integration** (`2.5 m`, preflight RAM `1,338.6 MiB`), **`31/31` `pnpm test:e2e`** (`6.2 m`, preflight RAM `1,744.8 MiB`), and `git diff --check` (`0`). Live `verify_gemini.py` / `Python Agent` cases remain Outcome F until verified in Windows Chrome; all open P0/V1 release gates retained.

### M4-02 — Native MathML First with Validated Offline KaTeX Fallback (ADR 062, 2026-12-08)

- **Confirmed root causes (Pages 13–15 raw-LaTeX fallbacks):**
  1. `sanitizePresentationMathML()` in `src/exporters/pdf/reconstruct.ts` omitted standard W3C MathML `<mtable>` attributes (`rowspacing`, `columnspacing`, `rowlines`, `columnlines`, etc.) and `<mo>` operator attributes (`symmetric`, `maxsize`, `minsize`, `movablelimits`, `form`, `largeop`), causing every KaTeX-generated `<mtable>` (3×3 `bmatrix`, column vector `pmatrix`, 2×2 `vmatrix`, `cases` piecewise function, `aligned` simultaneous equations) to be rejected and fall back to raw LaTeX.
  2. `renderMath()` had no offline LaTeX-to-MathML renderer when `derivedMathml` was absent or rejected.
- **Dependency, security, and bundle governance:**
  - Promoted `katex@0.19.1` (MIT license; `0` `pnpm audit` advisories; CLI-only `commander` excluded from extension bundle; MIT notice bundled in `public/THIRD-PARTY-NOTICES.txt`) from `devDependencies` to `dependencies`. Zero remote fonts/CDNs, zero MathJax, zero CSP or permission changes (`activeTab` + `scripting` only).
  - Build size: `850.50 kB` → **`1.11 MB`** (`+~260 kB` confined entirely to `chunks/print-preview-*.js`; `background.js` `161.76 kB` and `chatgpt-capture.js` `225.03 kB` unchanged).
- **Implementation & fallback priority:**
  - Added isolated export-only `src/exporters/pdf/math-render.ts` (`KATEX_RENDER_LIMITS`: `maxLatexInputChars=8_192`, `maxBraceDepth=48`, `maxEquationsPerDocument=500`, `maxAggregateOutputChars=2_000_000`, `maxExpand=1_000`, `maxSize=10`; `trust: false`, `strict: false`, `throwOnError: true`, `output: "mathml"`, fresh `macros: {}` per equation; `stripOuterMathDelimiters` on temporary input only so UDM and Markdown remain byte-identical).
  - Priority order in `src/exporters/pdf/reconstruct.ts`: (1) validated native MathML (`data-math-kind="mathml"`), (2) validated offline KaTeX MathML (`data-math-kind="katex-mathml"`), (3) local visual asset fallback, (4) escaped inert source text (`data-math-kind="latex-fallback"`) + `pdf-latex-fallback` diagnostic. Added OpenType `MATH` font stack (`"Cambria Math", "STIX Two Math", "Latin Modern Math", math, serif`) on `.pdf-math-native math` for full-height stretchy brackets, parentheses, and braces.
- **Actual Light & Dark PDF visual verification (`m4-02-math-light.pdf` / `m4-02-math-dark.pdf`):**
  - Directly inspected both rendered A4 PDFs (`129,119 B` Light, `129,116 B` Dark, `1` page each, `0` outbound requests, `0 px` overflow, searchable text layer confirmed): inline quadratic, integral, 3×3 `bmatrix` (full-height stretched `[ ]`), column vector `pmatrix` (full-height stretched `( )`), 2×2 `vmatrix`, piecewise `cases` (full-height stretched `{`), `aligned` simultaneous equations, table-cell Softmax, and safe escaped fallback boxes for invalid (`\unknowncommand{x} + 1`) and hostile (`\href{javascript:...}{bad}`) TeX all rendered crisply in both themes.
  - *Honest visual note:* KaTeX MathML emits U+2223 (`∣`) for `vmatrix` vertical bars, which Cambria Math renders at single-line height rather than vertically stretched; the 2×2 determinant grid and bars remain aligned, legible, and searchable.
- **Full ADR 043 verification (`187/187`, Node.js 26.8.1, `0` retries):** `pnpm typecheck` (`0`), `pnpm lint` (`0`), **`76/76` Vitest** (`15/15` files, `3.84 s`), **`1.11 MB`** build (`permissions: ["activeTab", "scripting"]`), **`80/80` Chromium integration** (`2.6 m`, preflight RAM `1,208.9 MiB`), **`31/31` `pnpm test:e2e`** (`6.4 m`, preflight RAM `1,202.1 MiB`), and `git diff --check` (`0`). Live Windows Chrome verification on *Explain Agentic AI* and all open V1/P0 items (`verify_gemini.py`, M4-01N overlap/cache concerns, unsupported bar chart, `IMG-12` 5 external images, citations, multilingual verification, DOCX, and all V1 release gates) remain preserved.

### Working Checkpoint B02 & Owner Manual M4-02 PDF Verification (2026-12-08)

- **Working Checkpoint B02:** Branch `feature/m4-pdf-export`, commit `bf64b7e21582bac09758dcd851c6b9f47ac7d337` (`1.11 MB` build, `187/187` automated tests, `permissions: ["activeTab", "scripting"]`), **retaining Protected Baseline B01** (`3d7f0e2d2606bc695c00a1dc46114e129c137203`, `842.54 kB`, `181/181`).
- **Owner manual Light-mode PDF verification (*Explain Agentic AI*):**
  - **Page count:** `80` pages.
  - **Completeness & baseline integrity:** All `9` expected message headers, all `12` long-content checkpoints, and the generated raster image are preserved.
  - **Math improvements confirmed:** Determinant, piecewise function, and aligned equations now render as formatted mathematics.
  - **Remaining math defect:** The combined 3×3 matrix and column vector on page 14 still render as raw LaTeX.
- **Deferred open P1 issue (`M4-02A / DEF-01`):** Registered as an **open P1 issue**, deferred by owner for later review during advanced content fidelity work.
- **Retained technical concerns:**
  1. **Determinant delimiter height:** KaTeX MathML emits U+2223 (`∣`) for `vmatrix` bars, which Cambria Math renders at single-line height rather than stretched to full matrix height.
  2. **KaTeX strictness:** `strict: false` permits permissive TeX constructs without strict-mode diagnostics and should be reviewed during `M4-02A` / advanced fidelity work.
  3. **Rendering budgets:** Per-equation (`8,192` chars, brace depth `48`, sanitized MathML `32,768` chars) and per-document (`500` equations, `2,000,000` aggregate chars) ceilings remain provisional and unbenchmarked at 1,000-page scale.
- **Acceptance criteria & release gates:** **`AC-07` and all other unverified acceptance criteria remain open.** All outstanding P0 issues (`verify_gemini.py`, M4-01N overlap/cache integrity concerns, unsupported SVG bar chart, `IMG-12` 5 external images, citations, multilingual verification, DOCX, generic adapter, and all V1 release gates) remain preserved.

### M6-01 — Content Integrity and Verified Virtualized Code Recovery (ADR 065, 2026-12-08)

- **Failing-before reproduction on Checkpoint B02 (`0b9f1652`):**
  1. `start() / pass / pass / pass / end()` with Window A = `["start()", "pass", "pass"]` and Window B = `["pass", "pass", "end()"]` silently collapsed 3 `pass` lines into 2 with `coverage: "unknown"` and `0` diagnostics (`findLongestSuffixPrefixOverlap` picked `k = 2` despite `k = 1` also matching).
  2. A same-length post-acknowledgment mutation outside the currently mounted slice of an acknowledged virtualized code block returned `reason: "unproven-edge"` instead of `ordering-conflict` (`recoveredCodeByMsgId` + `.includes()` silently reused stale cached text).
  3. Additional confirmed defects in `codemirror.ts`: `Number.parseInt("2px", 10)` accepted non-integer strings; non-contiguous (`1, 2, 4`), descending (`3, 2, 1`), duplicate, and mixed numbered→unnumbered transitions were not rejected; `findNestedCodeScroller()` walked up to outer `<main>` when `.cm-editor` was absent; intermediate `.cm-gap` concatenated disjoint fragments (`"line 1\nline 99"`); and `snap.hadUnsupported` was dropped during recovery.
- **Implemented hardening (`src/adapters/chatgpt/codemirror.ts`, `src/adapters/chatgpt/dynamic.ts`):**
  - Replaced longest-overlap heuristic with strict linear-time `O(M)` KMP enumeration (`findAllSuffixPrefixOverlaps`, worst-case 10,000 identical lines verified in `< 200 ms`), bounded smaller-step retries (`0.25` / `0.15` of `clientHeight`), and explicit `code-virtualized-incomplete` rejection on irreducible ambiguity.
  - Added strict `parseExplicitLineNumberRaw` (`/^[1-9]\d*$/u` + `Number.isSafeInteger`) and `validateWindowLineNumbers` (enforcing line-1 start, monotonic contiguity, and rejecting mixed numbered↔unnumbered mode transitions without silent fallback).
  - Restricted `findNestedCodeScroller` strictly to `closest(".cm-editor") ?? closest("pre")` (never matching `main`/`article`/`body`/`html`), stopped concatenating lines across intermediate `.cm-gap` spacers, and propagated `hadUnsupported` as `unsupported-content`.
  - Removed `recoveredCodeByMsgId` and `seenCodeIdxByMsg` completely in `dynamic.ts`, eliminating cross-block cache collisions, stale substring reuse, and retained full-string memory overhead while preserving all M4-01N limits (`maxSteps=200`, `maxWaitMs=6,000 ms`, `maxChars=120,000`, `maxLines=10,000`, `maxNoProgressSteps=4`, `maxOverlapRetries=2`) and `finally` scroll restoration.
- **Saved PDF visual inspection (`m6-01-verified-code.pdf` & `m4-01n-recovered-code-print.png`):**
  - Directly inspected both rendered artifacts: `m6-01-verified-code.pdf` preserved two distinct virtualized blocks with identical prefixes/suffixes (`BLOCK_ONE_UNIQUE`, `BLOCK_TWO_UNIQUE`) and an interleaved static block (`STATIC_MID`) in exact order with indentation, searchable PDF text, and `0 px` overflow; `m4-01n-recovered-code-print.png` preserved all 78 lines of the synthetic `verify_gemini.py` fixture (exact SHA-256 `13572d823e17`, `2,024 B`, `FINAL_MARKER_OK`) alongside raster, SVG, and table content.
- **Full ADR 043 verification (`191/191`, Node.js 26.8.1, `0` retries):** `pnpm typecheck` (`0`), `pnpm lint` (`0`), **`78/78` Vitest** (`16/16` files, `5.04 s`), **`1.12 MB`** build (`chatgpt-capture.js` `225.03 kB → 227.87 kB`, `+2.84 kB`; `permissions: ["activeTab", "scripting"]`), **`82/82` Chromium integration** (`2.7 m`, preflight RAM `1,137.1 MiB`), **`31/31` `pnpm test:e2e`** (`5.9 m`, preflight RAM `1,706.9 MiB`), and `git diff --check` (`0`). Live `verify_gemini.py` remains Outcome F until owner Copy-vs-DOM / Windows Chrome verification; `M4-02A / DEF-01`, `M6-02`–`M6-07`, `M7`, `M8`, and all V1 release gates remain open.

### M6-01R — Emergency Rollback of M6-01 to Protected B02 Production State (ADR 066, 2026-12-08)

- **Live acceptance failure incident (M6-01 `477edb0b` on *Explain Agentic AI*):**
  - M6-01 passed `191/191` automated tests but failed live Windows Chrome acceptance on the previously working *Explain Agentic AI* conversation:
    - **Attempts 1 & 2:** `Ordering conflict (unexpected-insertion) at downward traversal. Window 7, known 4, acknowledged 3, processed prefix affected true, insertion interior.`
    - **Attempt 3:** `Partial capture — window-gap` (`internal-hole` after `5/5` bounded retries; `known 7, acknowledged 6, retained 1, viewport 609px, scrollH 50889px`).
  - **Independent PDF comparison (B02 vs. M6-01):**
    - Previous B02 PDF (`bf64b7e2`): **80 pages**, **9** conversation message headers.
    - Latest M6-01 PDF (`477edb0b`): **40 pages**, **6** conversation message headers (all 12 long-content checkpoints and generated raster image remained, but the remaining assistant response and subsequent conversation after the Agentic AI project recommendations prompt were missing).
  - **Working hypothesis (root cause unconfirmed):** Suspected interaction between repeated nested code recovery (removing `recoveredCodeByMsgId` cache caused nested CodeMirror scrolling on every overlapping re-observation of acknowledged turns) and dynamic conversation traversal / virtualized DOM stability. Exact regression root cause remains unconfirmed.
- **Rollback executed (`git revert --no-commit 477edb0be2b13415fc6078404b17989863bde225`):**
  - Restored `src/adapters/chatgpt/codemirror.ts`, `src/adapters/chatgpt/dynamic.ts`, and the active test suite to exact `0b9f1652` / B02 (`bf64b7e2`) equivalence (`0` bytes diff across `src/`, `entrypoints/`, `tests/`, `package.json`, `pnpm-lock.yaml`, `public/`; build restored to `1.11 MB`, `chatgpt-capture.js: 225.03 kB`, `permissions: ["activeTab", "scripting"]`).
  - Preserved historical ADR 065 docs and the four M6-01 regression tests in Git history (`477edb0b`) for future reapplication. Removal from the active rollback suite does **not** resolve or waive the original P0 integrity defects.
  - All original P0 code-integrity issues (unproven coverage, exact live source-to-export equivalence, suspected `verify_gemini.py` truncation, M4-01N repeated-line overlap risk, M4-01N recovered-code reuse identity risk) are explicitly **reopened/retained**; **`M6-02` is blocked pending live B02 restoration verification**.

### M6-01R2 — Emergency Conversation Window Continuity Recovery (ADR 067, 2026-12-08, Local Uncommitted)

- **Rollback live finding:** Reloading the restored B02 build on *Explain Agentic AI* produced the **exact same 40-page / 6-header partial PDF** (`window-gap` `internal-hole` after `5/5` retries; `known 7, acknowledged 6, retained 1, viewport 609px, scrollH 50889px`; normalized PDF text identical to M6-01's failed export), proving M6-01 was not the sole root cause.
- **Confirmed bugs in B02 `dynamic.ts` (`lines 2644–2676` & `2822–2825`):**
  1. Attempt 2 (`return-to-validated`) overwrote `host.scrollTop` with `scaledAnchorTop`, causing Attempt 3's `if (host.scrollTop > scaledAnchorTop + 1)` midpoint check (`between-windows`) to evaluate `false` and jump backward instead of bisecting the original `(anchor, failedTop)` interval.
  2. When backward recovery re-observed older turns without advancing `ordered.length`, line `2823` overwrote `lastValidatedScrollTop` with that far-backward position, causing backward/forward oscillation until `5/5` retries exhausted.
- **Failing-before & passing-after evidence (`tests/integration/m6-01r2-window-continuity.spec.js`):**
  - Before fix (restored B02): Scenario B (9-message `6` ack / `1` retained + `scrollHeight` contraction + backward re-observation) failed with `reason: "window-gap"` after exhausting `5/5` retries.
  - After fix (`activeGapEpisode` episode-scoped anchor/failed-window preservation + interior upper-bound tightening + distinct unvisited candidates + no backward `lastValidatedScrollTop` regression): `m6-01r2-window-continuity.spec.js` (`2/2`) and `m4-recovery.spec.js` (`2/2`, `visited: [0,120,0,30,15,...]`) all passed, recovering `9/9` messages in exact order while keeping permanent holes (`window-gap` `5/5`), genuine acknowledged mutations (`ordering-conflict`), and cancellation scroll restoration intact.
- **Full ADR 043 verification (`189/189`, Node.js 26.8.1, `0` retries):** `pnpm typecheck` (`0`), `pnpm lint` (`0`), **`76/76` Vitest** (`15/15` files, `3.98 s`), **`1.12 MB`** build (`chatgpt-capture.js: 226.82 kB`, `permissions: ["activeTab", "scripting"]`), **`82/82` Chromium integration** (`2.7 m`, preflight RAM `1,602.1 MiB`), **`31/31` `pnpm test:e2e`** (`5.9 m`, preflight RAM `1,920.1 MiB`), and `git diff --check` (`0`). **Kept local uncommitted** awaiting 3× owner live Windows Chrome acceptance on *Explain Agentic AI*; all original P0 code-integrity defects, `M6-01`, and `M6-02` remain open.


### M6-01R3 — Live Attempt 1 Observations (2026-12-08, local uncommitted build; 3 live attempts pending)

**A. Conversation traversal (Failure A / Failure B) — Attempt 1: PASS (owner + independent PDF inspection).**
- 79 pages; all 9 conversation message headers in order; all 12 long-content checkpoints exactly once; generated robot image, CareerPilot AI and final Gemini-related content present; previously missing tail restored; no `window-gap` / `unexpected-insertion` termination.
- Versus the original 80-page B02 PDF: 99.85% normalized extracted-text similarity; 52 link annotations in both files.
- `unproven-edge` warning remains (coverage honestly not claimed complete). Attempts 2 and 3 are still required; a single pass does not close the issue.

**B. Content fidelity — recorded separately; NOT resolved and NOT attributed to the traversal change.**
- *Python Agent* code ending is missing compared with the B02 PDF (the `enumerate` loop and the `main()` invocation).
- `verify_gemini.py` remains truncated inside its `try` block.
- Exact source-to-export equivalence and coverage remain unproven. These are the existing P0 code-integrity defects (M4-01N overlap and recovered-code reuse risks, `verify_gemini.py` truncation); the M6-01 hardening was rolled back (ADR 066) and is not part of this build.
- **Cause unconfirmed.** Open hypotheses only, none tested: (1) the live Python Agent block was virtualized during capture and the existing nested-scroll recovery (M4-01N) returned a partial or failed result; (2) the Rule A confirmation deferral changes when a message is extracted and acknowledged relative to nested code materialization; (3) run-to-run variation in the live source layout. The earlier failed-run trace listed `code-virtualized-incomplete: 1` and `unsupported-content: 2` among its diagnostics, so the export warnings and a fresh trace for Attempt 1 are the first evidence to inspect.
- Required evidence before any code change: the Attempt 1 popup warnings and `diagnosticCodeCounts`, ChatGPT's native Copy code text for both blocks, and a comparison against the B02 export.

#### 2026-12-10 resume audit

- Local HEAD and the published feature branch both resolve to `477edb0`. The existing revert remains in progress. The sibling backup patch passed `git apply --reverse --check`, and both untracked continuity fixtures match their backup copies by SHA-256. All five ZIP entries match the corresponding files in the backup directory.
- December 8 Playwright error snapshots record the following failures in [chatgpt-virtualized-layout.spec.js](../tests/integration/chatgpt-virtualized-layout.spec.js).

  | Regression | Assertion | Expected | Observed on December 8 |
  | --- | ---: | --- | --- |
  | M2-08D5 | 921 | Permanent acknowledged mutation stops with `ordering-conflict` | `unproven-edge` |
  | M2-08D-ST-FIX2 / REG-10 | 1744 | Late insertion into the acknowledged prefix stops with `ordering-conflict` | `unproven-edge` |
  | M2-08D-LIVE-DIAG | 2204 | Gap trace includes a persistence event with at least one acknowledged alias | `false` |
  | M2-08D-OMF-H05 | 3993 | Fatal mutation with a retained SVG stops with `ordering-conflict` | `unproven-edge` |

- Source review suggests the two-, four-, and three-message setups for M2-08D5, REG-10, and H05 may defer acknowledgment to the terminal flush under Rule A, leaving no subsequent observation to detect the injected change. The five-message LIVE-DIAG fixture switches to a disjoint window on its second positive scroll event, which may preempt the second settled downward observation. These hypotheses await isolated reproduction under the existing 1,024 MiB browser RAM floor. No source or test edits were made during the resume audit.
- Node.js 26.8.1 and pnpm 12.6.0. `pnpm typecheck`, `pnpm lint`, `pnpm test` (76/76, 15 files), `pnpm build` (1.12 MB), `git diff --check`, and `git diff --check HEAD` exited 0. The built manifest declares only `activeTab` and `scripting`. Immediately before each focused launch the Windows preflight measured 891.4, 874.9, 865.3, 887.2, and 866.3 MiB available. Chromium runs, independent Rule A/B verification, and full installed-extension E2E remain pending.

### M6-01R4-B — Bounded terminal snapshot finalization

- R4-A failing-before evidence: before-resolution and after-resolution meaningful mutations each returned `unproven-edge`, unknown coverage, and zero diagnostics. R4-B regression cases return `ordering-conflict` and incomplete coverage. Unchanged, irrelevant interface, and post-seal controls preserve the original persisted blocks and unknown coverage. Cancellation, source invalidation, deadline, retained visual cleanup and absence of duplicate writes or extra conversation scrolling are checked in the same fixture.
- The terminal seal captures the previously validated mounted identity sequence, observes through the terminal flush, and drains pending records before checking identities and any relevant drift. A dirty comparable window is checked once without expanding details, performing nested recovery, resolving assets, scrolling, or writing more chunks. It compares semantic hashes and visual descriptors and then applies existing order and durable-absence rules. A second mutation during reconciliation or evidence outside terminal bounds prevents sealing. The final synchronous drain and source, cancellation and deadline checks define the seal. An incomplete or fatal result cannot produce complete-export status. The installed capture entrypoint dispatches terminal conflicts to the existing failure and session cleanup path; existing partial-export confirmation applies to eligible incomplete captures.
- Fixture-only verification: 4/4 Chromium, exit 0, 10.7 s, 1,873.3 MiB, zero retries. After the seal: 12/12 Chromium, exit 0, 31.5 s, 2,170.1 MiB, zero retries. Isolated Rule B checks execute the existing internal merge in a test-only bundle, including eligible absence, unresolved acknowledgment state, unknown insertion, exact and beyond-boundary records and selected-message rejection. These are merge-state checks. The R3 browser fixtures exercise traversal and real persistence rejection.
- No changes to the CodeMirror implementation, permissions, dependency policy, storage, or message protocols in this increment. No live equivalence claim for Python Agent or verify_gemini.py. R4-C and consolidated live traversal and fidelity acceptance remain open.
- Full ADR 043 verification: `pnpm typecheck` exit 0 (9.09 s after correcting an optional descriptor lookup; initial check exited 2), `pnpm lint` exit 0 (17.44 s), `pnpm test` exit 0 (76/76 in 15 files, 7.35 s), `pnpm build` exit 0 (4.17 s, 1.12 MB, capture bundle 229.30 kB, manifest permissions `activeTab` and `scripting` only), full configured Chromium integration exit 0 (86/86, 172.27 s, 2,203.6 MiB), `pnpm test:e2e` exit 1 (29/31, 373.58 s, 2,240.8 MiB), and `git diff --check HEAD` exit 0. Browser suites used zero retries.
- Both E2E failures reproduced against the exact pre-seal R3 source reconstructed from the private backup patch (2,072.3 MiB, two cases, exit 1, zero retries). M2-BUG-001 line 743 received finalized status where it expected an acknowledged-content conflict. Its two-turn fixture triggers the mutation on a scroll offset before Rule A has supplied a durable acknowledgment. M2-08D-ST-FIX3 line 1070 received a fatal window-gap instead of a partial capture. Its disjoint transition depends on the second positive scroll event, which can occur before any prefix has been persisted. The installed-extension fixtures and assertions remain unchanged. The full gate stays open.

### M6-01R4-B1 — Installed-extension persistence sequencing

- The two installed-extension fixtures now poll read-only `capture:status` for the exact committed chunk count. The service worker publishes that count after atomic IndexedDB append. The fixture scrollers leave room for another traversal observation. Their offsets do not trigger the mutation or the partial-capture gap.
- M2-BUG-001 keeps the original virtualized Markdown export and adds a six-message window for the conflict scenario. Rule A confirms the six-message window during traversal and holds back its last message. The fixture observes exactly five committed chunks, mutates the first acknowledged message, and requires the conflict diagnostic to report exactly five acknowledged records. Before R4-B1 the scenario finalized. The corrected case rejects the mutation with `ordering-conflict` / `content-changed`, retains content-free diagnostics, produces no second download and verifies zero chunks, assets and documents for the failed session.
- M2-08D-ST-FIX3 waits for four committed chunks before presenting a permanently disjoint window, and verifies that same acknowledged count in the final trace. The partial capture requires explicit confirmation, retains only the verified prefix, and preserves warnings, privacy checks and recovery diagnostics. The zero-acknowledgment control remains fatal with no partial-download action. A separate capture waits for four commits, presents the gap, then observes a backward recovery scroll before cancellation. It verifies idle state and permits a fresh successful export.
- Independent installed-extension commands used `pnpm exec playwright test --reporter=list tests/e2e/chatgpt-markdown.spec.js -g '<selector>'`. `M2-BUG-001 E2E` passed 1/1 (exit 0, 17.66 s command, 1,762.2 MiB). `M2-08D-ST-FIX3 E2E` passed 1/1 (exit 0, 19.63 s command, 1,681.8 MiB) and passed again with explicit cancellation during recovery (exit 0, 25.56 s command, 1,734.9 MiB). Zero retries. Production source, ADR 068, and the saved R3 baseline were untouched.
- Full ADR 043 rerun, zero retries and all commands exit 0. `pnpm typecheck` 9.86 s, `pnpm lint` 9.16 s, `pnpm test` 76/76 across 15 files in 3.89 s, `pnpm build` 2.78 s, configured Chromium integration 86/86 in 161.29 s (1,950.1 MiB), `pnpm test:e2e` 31/31 in 369.48 s (2,208.1 MiB), and `git diff --check HEAD` 0.11 s. The production build remains 1.12 MB with a 229.30 kB capture bundle and only `activeTab` and `scripting`. The earlier 29/31 result remains historical evidence. R4-B's automated gate is closed. R4-C and consolidated live acceptance remain open and publication remains blocked.

### M6-01R4-C — Selective code recovery integrity restoration

- R4-A reproduced repeated-line collapse, acceptance of fractional, suffixed and unsafe explicit numbers, and stale and cross-block selection at the cache seam. R4-C restores the ADR 065 linear-time overlap enumerator and bounded smaller-step retries, the positive safe-integer parser and numbering validator, the editor or pre boundary, and accumulation of unsupported-line warnings. A/B focused verification passed 2/2 restored Vitest checks and 9/9 Chromium checks at 1,770.4 MiB. The final recovery fixture passed independently at 2,040.7 MiB, including ambiguous repeated and blank lines, uniquely recoverable overlap with a warning, trustworthy numbering, invalid numbering, intermediate holes, and direct proof of zero outer-scroller calls on missing editor boundary.
- Acknowledged-message re-observation no longer copies recovered strings by message, occurrence, or substring. The accepted record retains an optional mounted semantic fingerprint for continuity. A matching partial re-observation and matching visual descriptors preserve order with an explicit incomplete warning. A visible change that does not match accepted evidence follows existing conflict checks. A different mounted slice may fail continuity when equivalent content cannot be established. Existing Rule A / Rule B and the ADR 068 seal boundary are preserved. The terminal comparison uses the same evidence with no nested scrolling or persistence.
- Browser fixtures confirm that a visible same-length mutation conflicts. A hidden same-length mutation, a same-content remount, a reorder with identical visible fragments, and replacement with a matching fragment but different hidden content retain only the original persisted message and surface `code-virtualized-incomplete`. Each observes zero nested scroll calls after acknowledgment. These results do not claim to distinguish hidden code whose mounted evidence is identical.
- Restored both published test files. The two synthetic virtualized blocks were recovered directly and also captured to UDM. Code values matched ground truth through UDM, Markdown fence payloads, and print HTML `textContent`. In export order the values were 113/35/113 UTF-8 bytes and 6/1/6 lines. SHA-256 values were `7a08bdebe5b64566f4b32c99c8d8c372b810930ed2bd708c45f80e817dcb23b8`, `53d14eea2bb8f8813363fbdbc47ff180c765d129ef8dc7292d18dd7b6e917a97`, and `7670fa5f5f8604f52a59c7aab888403749408bd7e1cca4c03323ca82f784f64d`.
- Chromium produced a one-page, 42,942-byte A4 PDF with zero horizontal overflow in print HTML. Local pypdf extraction confirmed the searchable Unicode, distinct code endings and interleaved order. The Poppler-rendered page showed intact indentation, blank lines, no clipping and both block endings. PDF extraction is layout-dependent. No byte equality with PDF-extracted whitespace is asserted.
- The 1/3 live traversal observation is historical. Use a fresh consecutive three-run sequence on the final unpacked build and verify nine ordered message headers, twelve unique checkpoints, the generated robot image, CareerPilot AI and Gemini tail, stop reason and warnings, and no `window-gap` or `unexpected-insertion`. About 80 PDF pages is a secondary check. For Python Agent and verify_gemini.py, compare native Copy code locally against the recovery value, UDM code and rendered HTML by UTF-8 bytes, line count and SHA-256. Inspect final PDF text and layout and retain only content-free diagnostic evidence outside the local comparison. R3-D06 remains open pending both live comparisons.
- Full ADR 043 gate passed, zero browser retries. `pnpm typecheck` exit 0 in 58.08 s, `pnpm lint` exit 0 in 16.40 s, `pnpm test` exit 0 in 8.50 s (78/78 in 16 files), `pnpm build` exit 0 in 4.84 s (1.12 MB, capture bundle 232.63 kB), configured Chromium integration exit 0 in 201.42 s (88/88, 1,145.8 MiB), `pnpm test:e2e` exit 0 in 377.51 s (31/31, 1,205.8 MiB), and `git diff --check HEAD` exit 0. Restoring two unit and two integration cases increased the combined suite from 193 to 197. The manifest declares only `activeTab` and `scripting`.
- R3-D02, R3-D03, R3-D04 and R3-D08 are addressed by the local implementation and synthetic verification. R3-D06 and final-build live traversal remain open. HEAD, REVERT_HEAD and the published branch remain at `477edb0`. The staged revert, B01, B02, private backup and ignored baseline replay directory remain preserved. The restored tests are present in the working tree while their original staged deletions remain in the index. Publication awaits owner live acceptance.

### M6-01R4-D — Live traversal repeatability and code-fidelity diagnosis

- Owner-supplied evidence records three consecutive R4-C Windows Chrome PDFs. Each had 79 pages, nine conversation headers (four user and five assistant), all twelve checkpoints exactly once, the generated robot image and final conversation content, and incomplete coverage with `unproven-edge`. The independent review reported identical extracted body text apart from capture timestamps and pixel-identical compared rendered body content. This establishes traversal repeatability for this conversation.
- The ending loss repeats in both blocks across all three PDFs. Python Agent on pages 15–16 ends after the tasks list in `main()`. verify_gemini.py on page 67 ends inside a `try` before the generation request. The rendered PDF is the earliest stage with established loss. Native Copy, mounted editor, recovery result, persisted UDM and print HTML metrics for these runs are unavailable to the agent. The stage where the endings first diverge and the root cause remain open.
- `unproven-edge` communicates coverage uncertainty. It does not establish that either affected block received a specific warning. The earlier trace containing one `code-virtualized-incomplete` predates the R4-C runs. To attribute an omission, correlate the current capture's diagnostic count and visible warnings with per-block local recovery evidence.
- First use any surviving Print Preview session to compare the selected code element with its persisted block by ID in a read-only IndexedDB transaction. Compare both with an independently saved native Copy code reference. Return only byte counts, line counts, line endings, SHA-256, first differing line and content-free diagnostic counts. For a fresh run, collect per-block mounted DOM and recovery evidence only if the existing capture cannot isolate the boundary. No new capture, production changes or test rerun were performed for this audit. R3-D06 and publication remain open.

**Publication context (AUDIT-02).** Earlier entries retain their original Git state, test results and publication status. R4-C is published at `c38ad88` and M6-02B at `0ab635f`. M6-02A/A1 were diagnostic experiments under [ADR 070](ARCHITECTURE_DECISIONS.md#adr-070-071). M6-02B was the scoped production implementation under ADR 071. Its 12/12 acceptance and 199/199 automated results are historical. AUDIT-02 ran documentation checks. R3-D06 remains an unresolved P0 release blocker and requires follow-up before M6-07.

### M6-02A — Complex table and SVG compatibility diagnosis

- Start checkpoint `c38ad88` was clean and matched the published feature branch. The previously observed revert was no longer in progress. B01/B02 remained ancestors and the private R3 patch hash matched the prior report. ADR 070 records the approved sequencing only. R3-D06 remains a P0 release blocker.
- Focused Node verification used one Vitest worker with the temporary FX-09 UDM probe and the existing PDF reconstructor, document UDM and SVG theme suites. All 15 tests in four files passed (exit 0, 20.28 s command). For A4 and Letter reconstruction, valid combined spans reached HTML, an empty cell remained represented, and an all-TH leading group became a THEAD. A mixed TH/TD leading row retained cell content but did not become a repeatable header group. A row fully occupied by an earlier rowspan but with no originating cells was rejected by the current UDM validator.
- Source review shows that the table adapter checks areas, row groups and spans, then validates a rectangular UDM grid. It has no COLGROUP handling and rejects span-to-end `rowspan=0`. Unsupported table structures follow the explicit fallback. PDF uses fixed layout, wrap-anywhere and row break avoidance. Nested cell blocks are representable, while the current header inference derives groups from leading all-header rows rather than original group identity.
- The live feature-usage SVG's precise rejected structure is still missing. The generic diagnostic combines multiple paths, including unsupported elements, chart-style constraints and unresolved style paint. Historical synthetic chart acceptance and blocked unsafe controls establish existing behavior only for those fixtures. The owner-side structure helper reports only tags and attribute categories, without chart data or raw SVG.
- The configured Chromium command with selector `M6-02A synthetic|VISUAL-01|semantic fixture maps|M4-01-AC-05/11` was gated before launch. Initial RAM was 603.3 MiB, a later launch check was 1,013.1 MiB, and bounded rechecks measured 935.9–991.8 MiB, all below 1,024 MiB. No Chromium tests or new A4/Letter PDFs ran. The diagnostic fixture sources were moved outside the repository for a later RAM-qualified run. Production and permanent tests remain unchanged.

### M6-02A1 — Chromium table layout and SVG compatibility

- HEAD and published branch match `c38ad88fe8fda57de19a1088cfb58ca7db4b426f`. No revert is in progress. B01/B02 remain ancestors and the private patch hash is unchanged. Reused the saved synthetic fixture. Ran `pnpm exec playwright test -c tests/integration/playwright.config.js --reporter=list` with `M6-02A synthetic|VISUAL-01` (2/2, exit 0, 21.07 s, preflight 1,330.1 MiB). The A/B selector `M6-02A synthetic` passed 1/1 (exit 0, 6.21 s, preflight 1,681.5 MiB). Zero retries. The previous Node diagnosis was not rerun.
- Source, captured/validated UDM and reconstructed HTML agreed on originating rows/cells for merged 89/262 (separate nested table 1/2), wide 2/48, mixed header 86/258 and tall 2/2. The merged table retained `colspan=3` and combined `rowspan=2/colspan=2`. Nested and empty cells, inline math, code, a link and Telugu, Arabic and Chinese text survived. COLGROUP 1/2 and ROWSPANZERO 2/3 each became an explicit unsupported-content placeholder before PDF reconstruction.
- All five rendered tables had 0 px right overflow within the 15 mm printable margin in A4 portrait, Letter portrait and Letter landscape. No cell overflow was recorded. Raster inspection found no content outside the rounded printable boundary at 96 dpi. The baseline PDFs were 16/16/22 pages. Extracted text retained the numbered body row markers and all 140 wide-token characters in each format. The merged header repeated on 5/5/7 pages. The mixed source header appeared once per PDF because it reconstructed in TBODY. The 24-column wide row carried the long token across 4/4/5 pages. The tall header appeared on 4 pages in each format, but tall-row text appeared on only 3. Letter landscape also ended with an otherwise empty page bearing a border. Visual inspection identified excessive wrapping and pagination artifacts rather than horizontal clipping in the inspected fixture.
- Temporary CSS only: allow breaks on the oversized synthetic row and reduce inline padding from 6 pt to 2 pt on the wide fixture. In A4 portrait, Letter portrait and Letter landscape, total pages changed from 16/16/22 to 14/15/18. The tall header and body now start together in all formats, and the border-only trailing landscape page disappears. Wide-token text occupies 3/4/3 pages. All body markers and 140 token characters remain. The compact variant still wraps narrow headings. These results support a targeted oversized-row fix and separate wide-table testing rather than a global override.
- WHATWG permits ancillary TD cells in THEAD. It identifies a row with no anchored cell as a table-model error even when prior spans cover that row. Preserve fallback for that malformed grid. Original mixed-header group membership cannot be recovered from current cell flags alone. Do not synthesize cells or relabel TD as TH. [HTML table model](https://html.spec.whatwg.org/multipage/tables.html#forming-a-table) [THEAD semantics](https://html.spec.whatwg.org/multipage/tables.html#the-thead-element)
- The existing safe synthetic chart and unsafe SVG controls passed. The live chart's structural metrics are pending, so its exact rejection condition and a matching fixture remain blocked. No production or permanent test changes.

### M6-02B — Targeted table pagination and density

- Checkpoint `c38ad88` and published feature branch matched at entry. No revert is in progress. The four pre-existing diagnostic documentation edits, B01/B02, the private backup and the 197-test protections were preserved. M6-02B is Integrated Functionality under ADR 043.
- CSS-only control at A4 and 15 mm: with universal body-row fragmentation, ORDINARYSTART printed on page 1 and ORDINARYEND on page 2. Original avoidance kept both on page 2. Preview now measures body row height against a fresh printable body at paper width after ready assets and fonts. It subtracts the table and ancestor repeated headers and uses the selected paper, orientation and margin. It marks only oversized rows and restores the preview width. Ordinary rows retain avoid-break. The final print CSS keeps the affected header with the body and uses 2 pt vertical padding on the affected header and oversized rows. A row-only or header-only padding probe left a border-only landscape page. No measurement polling or UDM changes.
- Increment A independently passed 2/2 Chromium integration tests at 1,379.6 MiB (exit 0, 20.32 s, zero retries). A4 portrait, Letter portrait and Letter landscape page counts changed from 16/16/22 baseline to 14/15/20. The tall header and body occur on the same pages in all three formats. No text-empty trailing page remains. The production ordinary row control kept both markers on page 2.
- Increment B applies 2 pt inline padding only when printable width divided by the first row's span-adjusted column count leaves less than 2.5 em after ordinary padding. The threshold tracks paper dimensions and font size rather than a fixed column count. The 24-column fixture qualified and the normal merged, nested, mixed and tall tables kept their original horizontal spacing. The font stayed at 9.5 pt. Increment B passed 2/2 focused Chromium tests at 1,673.1 MiB (exit 0, 5.42 s, zero retries).
- Increment B retained 14/15 pages in A4 and Letter portrait and improved Letter landscape from 20 to 18 pages. The landscape wide token occupied four pages including its first fragment, down from six after A alone. Portrait token spans stayed four pages. Dark Letter landscape also printed 18 pages with the same content and pagination checks. All variants retained 140 token characters, 85 ROW and END markers, 85 MIX and MEND markers, and 65 tall-row markers exactly once. Print DOM reports 0 px horizontal overflow at the printable boundary. Sampled raster pages show the nested and merged cells, inline math, multilingual text and link, repeated headers, and the last tall-row line without clipping or overlap. The wide table retains readable borders and unchanged font sizing. Extreme portrait wrapping remains.
- M6-02-D01 is addressed on the reproduced fixture. M6-02-D02 is improved, with extreme-width wrapping still possible. M6-02-D03 through D06 remain open for mixed row-group semantics, `rowspan=0`, `colgroup` and the live chart. R3-D06 remains a P0 release blocker and must be revisited before M6-07. ADR 070 remains in effect. The owner accepted M6-02B and authorized checkpoint publication. M6-02 remains open.
- PDF extraction verified the ordered body markers and the X positions of all 23 adjacent wide-column values in all four PDFs. Six raster samples at 96 dpi had 0 px ink overflow measured against the rounded printable bounds. The valid merged header repeated on 5/5/7 pages in the three light PDFs.
- Full ADR 043 verification passed. `pnpm typecheck`, `pnpm lint`, `pnpm test` (78/78), `pnpm build` (1.12 MB) and `git diff --check` exited 0. The manifest declares only `activeTab` and `scripting`. The capture bundle remains 232.63 kB. The print-preview bundle is 302.95 kB.
- Sequential Chromium runs used the unchanged 1,024 MiB preflight. `pnpm exec playwright test -c tests/integration/playwright.config.js --reporter=list` passed 90/90 (1,912.8 MiB, exit 0, 177.13 s). `pnpm test:e2e` passed 31/31 (2,022.5 MiB, exit 0, 359.52 s). Both passing runs had zero retries. The initial full integration run exited 1 after 67 reported passes without a failure report. The initial E2E run passed 29/31. The new margin assertion needed to read the stylesheet's DOM text, and the unchanged visible-source fixture hit a loopback navigation abort before capture. The corrected focused M4-01 E2E passed at 2,023.6 MiB, then both E2E cases passed in the full rerun.

- Accepted criteria: 12/12 passed. Final ADR 043 gate: 199/199 passed.


### M6-03 — PDF math rendering and resource safeguards

- Baseline `d3a11fd`, Integrated Functionality under ADR 043. The exact live DEF-01 expression was unavailable. A synthetic 3x3 matrix followed by `\quad` and a column vector reproduced raw LaTeX fallback. KaTeX parsed the fixture and emitted `<mspace width="1em"/>`. The PDF sanitizer's attribute group consumed the closing slash, leaving the element classified as open and causing valid MathML to fail nesting validation. Recognize the self-closing terminator before validating the attributes. The existing attribute allowlist, active-content rejection and source representation still apply. The live DEF-01 cause remains unverified.
- A Chromium probe with Cambria Math measured the original U+2223 bars at 12 px around a 34 px table. Explicit stretching gave 33.75 px around the same table. Print reconstruction now adds explicit stretching to bare vertical fences adjacent to the matrix table in sanitized presentation markup. Native MathML and KaTeX fixture bars measured 98.6% and 97.8% of their table heights, respectively, in both print themes with center offsets below 0.01 px. Original UDM LaTeX and MathML remain unchanged.
- KaTeX accepted an unrecognized symbol as text without a diagnostic. The PDF now emits a content-free warning for KaTeX's `unknownSymbol` condition and retains the rendered text and exact LaTeX source. Other strictness behavior stays permissive. Rendering stays offline with `trust: false`, fresh macros and strict MathML sanitization.
- Failing-before unit checks reproduced four gaps (2/6 passed): matrix/vector fallback, uncharged failed attempts, a one-character aggregate overrun and the missing symbol warning. KaTeX attempts now consume the 500-attempt budget even if parsing or sanitization fails. Output is checked against remaining capacity before admission, including an exact fit at 2,000,000 characters. Rejected output leaves the accepted count intact. Budget failures preserve each subsequent equation as escaped source with an explicit warning. Regressions exercise 499 parse failures plus one sanitizer rejection, the blocked 501st attempt, exact-fit and overrun boundaries, hostile TeX, excessive nesting, macro expansion and source retention across subsequent equations. Numeric limits remain unchanged.
- Focused Node suites passed 16/16. Focused Chromium passed 1/1 with zero retries at 1,904.5 MiB preflight (exit 0, 4.61 s command), following two fixture-only assertion corrections. The fixture uses the production renderer and exercises both the original math corpus and the new matrix/vector and native determinant cases. Both saved PDFs were one A4 page (115,979 B Light and 115,975 B Dark). Poppler raster inspection at 110 dpi showed legible matrices, full-height determinant bars and no unexpected math clipping. Local pypdf extraction recovered headings, ordinary sentences and matrix/vector values from both PDFs. Chromium observed zero network requests and no execution of hostile input.
- Live DEF-01 and release-level AC-07 remain open pending a local source comparison and Windows Chrome retest. M6-01, M6-02 and their outstanding defects remain open. R3-D06 is a P0 release blocker to revisit before M6-07.
- Final ADR 043 run: `pnpm typecheck` (exit 0, 71.21 s), `pnpm lint` (exit 0, 29.29 s), `pnpm test` (83/83, exit 0, 4.55 s), `pnpm build` (exit 0, 5.14 s, 1.12 MB, capture 232.63 kB, print preview 303.43 kB), and `pnpm exec playwright test -c tests/integration/playwright.config.js --reporter=list` (90/90, exit 0, 193.44 s, 1,776.8 MiB preflight, zero retries). The built manifest lists only `activeTab` and `scripting`.
- `pnpm test:e2e` passed 29/31 (exit 1, 308.97 s, 1,906.5 MiB preflight, zero retries). Both existing native timer-throttling cases failed at the documented E2E-001 popup-discovery assertion in `tests/e2e/conversation.spec.js:96` before capture. A separate focused run of those two cases against the same built extension passed 0/2 (exit 1, 23.10 s, 1,703.6 MiB preflight, zero retries) at the same assertion. The PDF print-preview E2E passed. `git diff --check HEAD` passed. M6-03-AC11 remains incomplete and publication is blocked. Preserve the implementation for a fully passing gate on a controlled Windows desktop. M6-04 remains the next numbered task, pending separate owner approval.


### M6-03A — Controlled verification preflight

- Local, tracking and live remote HEAD matched `d3a11fd73370a5fddd60bc1c71b9dd44baeaeeef` on `feature/m4-pdf-export`. The index was empty. Only the six expected M6-03 files and the pre-existing `AGENTS.md` edit were modified. B01/B02 ancestry and the recorded AGENTS.md and private patch hashes matched.
- The reviewed source and test diff matched the M6-03 work, and all four write timestamps predated the previous verification run. The prior run had no per-file SHA-256 record for byte-for-byte comparison. M6-03A recorded these SHA-256 values before any browser launch:
  - `src/exporters/pdf/math-render.ts`: `913b243b6d10842f8add1b8ece63d685c08345c1dc1840f17e514f5dd00028d5`
  - `src/exporters/pdf/reconstruct.ts`: `a00a53f2a04d8dfb7fac80d47f38f8c542733a5ce1677f2672b8b44c48dbb0c3`
  - `tests/unit/math-render.test.ts`: `84b76edac2ee35c210679856b369ffd28917f5292d678b994fddef9fa562a26`
  - `tests/integration/m4-02-math-katex.spec.js`: `54a28c49cb049fd450d329ea427cc02be07919aebe99d3716ea8d17c44172756`
- Windows console session 1 was active, the process was interactive in session 1, and the input desktop was `Default`. No competing browser test run or abandoned test-owned browser was detected. Playwright remained at one worker, 90,000 ms timeout and zero retries. Available RAM was 1,001.9 MiB initially and 898.0, 881.7 and 881.4 MiB on bounded rechecks, below the required 1,024 MiB.
- The RAM preflight blocked both the focused and full E2E runs before browser launch. No new popup-discovery or source-visibility outcome was measured. The previous full E2E result remains 29/31 and the prior focused result 0/2, both with failures during native popup discovery before capture. Last-run artifacts remain under `test-results/conversation-with-Chromium-28810-ures-with-the-source-hidden/` and `test-results/conversation-with-Chromium-11fb7-res-with-the-source-visible/`. The root cause of E2E-001 remains unconfirmed. No runtime checks were rerun and `git diff --check HEAD` passed.
- M6-03 remains 11/12 within synthetic fixture scope. AC11 and publication remain blocked. Live DEF-01 remains open. Once a controlled desktop meets preflight, run the focused timing sequence. If popup discovery fails again, stop and investigate the native action-to-popup lifecycle with bounded diagnostics before attempting full E2E. M6-01 and M6-02 remain open, and R3-D06 remains a P0 release blocker to revisit before M6-07.


### M6-03A — Controlled verification resumed

- The active Windows console and Default input desktop passed preflight at 1,344.6 MiB available. No competing test process was detected. Branch, local/tracking/remote HEAD, all four recorded implementation/test hashes, B01/B02, AGENTS.md and the private backup matched the prior preflight.
- Ran `pnpm exec playwright test tests/e2e/conversation.spec.js --grep 'terminates missing and unknown captures with the source' --max-failures=1 --reporter=list --output <per-run directory>` sequentially, with the existing one worker and zero retries. Runs 1 and 2 passed 2/2 each (exit 0, 45.8 s and 39.3 s; 1,344.6 and 1,986.1 MiB preflight). Popup discovery and the genuine hidden/visible source assertions passed in those runs.
- Run 3 began at 2,044.2 MiB and exited 1 after the hidden-source case failed on loopback navigation to `/poc-02-03/missing` with `net::ERR_ABORTED`. The visible-source case was stopped by the first-failure limit. This failure occurred on fixture navigation, with no popup-discovery timeout reported. Evidence is in the system temporary directory under `m6-03a-resume-3/conversation-with-Chromium-28810-ures-with-the-source-hidden/error-context.md`. E2E-001 remains open based on historical evidence.
- The three-consecutive-pass gate was not met, so full E2E and publication were blocked. Historical ADR 043 evidence is unchanged. M6-03 remains 11/12, with AC11 incomplete and live DEF-01 open. Investigate the loopback fixture navigation abort in a bounded diagnostic before another focused sequence.


### M6-03B — Bounded loopback navigation investigation

- The historical artifact establishes that `source.goto` aborted while waiting for load at `tests/e2e/conversation.spec.js:176` on the first `/poc-02-03/missing` route. Extension discovery had completed. Fixture readiness at line 177 and native toolbar discovery at line 96 occur later. The artifact contains no server, network, target or browser termination events for the failure, so its cause falls into category F (cannot classify).
- Source review: the fixture server awaits localhost listen; the native browser starts with an isolated profile, publishes the CDP endpoint, and attaches without Playwright defaults. The harness creates the source page, loads the extensions inventory and reads the extension ID before starting loopback navigation. The fixture sets `data-ready` after DOM initialization. The abort precedes the readiness assertion and popup discovery.
- Two focused hidden-source diagnostic runs used a temporary instrumented copy under ignored `test-results/m6-03b-probe`. Command: `pnpm exec playwright test -c test-results/m6-03b-probe/playwright.config.js --grep 'terminates missing and unknown captures with the source hidden' --reporter=list --output <temporary run directory>`. The active console passed both preflights at 1,713.1 and 1,654.1 MiB with no competing test process. Both runs passed 1/1 (exit 0, zero retries, reported 1.1 min and 28.9 s), with native toolbar and visibility assertions intact.
- Both routes reached the server, returned HTTP 200, completed loading and reached fixture readiness before the toolbar action. In run 2, target and main-frame evidence showed the source committed from `chrome://extensions/` to the missing route, then the unknown route. Both browsers exited normally (code 0), after source close at teardown. No abort, competing navigation, source crash or premature source termination was observed. Sanitized lifecycle logs remain in the system temporary directory as `m6-03b-run-1.log` and `m6-03b-run-2.log`.
- Result: failure not reproduced. The historical failure boundary remains source navigation with cause unknown. No evidence connects it to E2E-001 or M6-03 math rendering. No correction is justified from these traces. The diagnostic runs do not count toward the three consecutive focused pairs or full ADR 043 gate. AC11 remains incomplete and M6-03 unpublished. E2E-001, live DEF-01, M6-01 and M6-02 remain open. R3-D06 remains a P0 release blocker to revisit before M6-07.


### M6-03C — Final controlled verification

- The active Windows console and Default input desktop passed sequential RAM preflights with no competing browser test process. All four implementation/test SHA-256 values matched the M6-03A record before and after verification.
- Ran three fresh pairs with `pnpm exec playwright test tests/e2e/conversation.spec.js --grep 'terminates missing and unknown captures with the source' --max-failures=1 --reporter=list --output <per-run directory>`. Each passed 2/2 with exit 0 and zero retries. Preflight RAM: 1,559.6, 1,600.9 and 1,654.4 MiB. Reported durations: 38.1, 38.2 and 38.6 s. The unchanged native popup discovery and genuine source-visibility assertions passed in every run. Diagnostic runs did not count toward the sequence.
- Full `pnpm test:e2e` rebuilt the extension and passed 31/31 (exit 0, 349.12 s command, 1,649.7 MiB preflight, zero retries). Reused successful typecheck, lint, standalone build, 83/83 unit and 90/90 integration results for the unchanged implementation and test/configuration state. The ADR 043 gate passed 204/204. AC11 passed and M6-03 passed 12/12 criteria within fixture scope.
- Historical E2E-001, E2E-002 and loopback navigation failures remain tracked. This run establishes a passing gate on the controlled desktop. Live DEF-01 remains unverified and release-level AC-07 remains open. M6-01, M6-02 and their outstanding defects remain open. R3-D06 remains a P0 release blocker requiring follow-up before M6-07. M6-04 remains the next numbered implementation task, pending separate approval.


### M6-04 — FX-08 Unicode fidelity and auto direction

- Integrated Functionality under ADR 043. Baseline `a30d993` on Windows 11 Pro 10.0.26300 with bundled Chromium 159.0.8154.6. Installed Windows Chrome was 158.0.8127.109. The browser used Nirmala UI for Telugu, Hindi, Sanskrit and Tamil, Segoe UI for ordinary and Arabic text, Microsoft YaHei, Yu Gothic and Malgun Gothic for CJK, Segoe UI Emoji for the emoji samples and Cambria Math for mathematical letters. No fonts were added or fetched.
- Captured the 16 unchanged FX-08 samples from `experiments/poc-04-07/fixture.html`; compared UDM and reconstructed HTML to the independent text and code-point arrays in `oracle.json`. All 16 matched UTF-8 bytes and logical code-point order at both stages before and after the fix. Supplemental samples verified ZWNJ, ZWJ, viramas, NBSP, repeated spaces, escaped ampersand/less-than and mixed Arabic/Latin punctuation. Language and direction metadata were checked in UDM and HTML.
- Failing-before assertion showed Arabic and mixed-bidi paragraphs resolved as LTR. The renderer repeated the paragraph's `dir=auto` on its sole inline text span, hiding the first strong character from the paragraph's directionality scan. PDF reconstruction now lets an auto-direction paragraph with a sole auto-direction text run resolve direction at the paragraph. Explicit LTR/RTL, language metadata, UDM and source text are preserved. Multi-run inline direction handling was outside this correction.
- Saved and raster-inspected both pages of each Light and Dark A4 Chromium PDF after the correction. Automatic Arabic and mixed-direction paragraphs aligned RTL. Joining and the supplemental punctuation were readable. The inspected Indic, CJK, Greek, accent, emoji and math alphabet samples showed no missing-glyph boxes, overlapping glyphs or unexpected clipping. The search-text check used actual PDF extraction. The fixture preview made no outbound requests.
- pypdf exact sequence match was 9/16 in each theme before and after the fix. Devanagari returned reordered or unmapped glyphs; Arabic returned presentation forms and visual mixed-text order. Japanese returned U+2F47 in place of U+65E5, decomposed e plus acute returned precomposed U+00E9, and the heart lost its variation selector in extraction. Ordinary prose remained searchable. These PDF extraction observations are distinct from exact UDM and HTML preservation.
- The initial post-fix focused launch was blocked at 892.8 MiB. The subsequent 1,037.9 MiB preflight permitted the focused FX-08 run (1/1, exit 0, 61.15 s command, zero retries). `pnpm typecheck` (exit 0, 170.17 s), `pnpm lint` (exit 0, 49.53 s), `pnpm test` (83/83, exit 0, 16.11 s), `pnpm build` (exit 0, 13.92 s, 1.12 MB) and `git diff --check HEAD` passed. The built manifest declares only `activeTab` and `scripting`.
- Manual Windows Chrome native Print Preview and Save as PDF remain pending. PDF-A10 and release-level AC-04/AC-11 stay open. Keep M6-01, M6-02, live DEF-01, E2E-001 and E2E-002 open. R3-D06 remains a P0 release blocker to revisit before M6-07.
- Full integration was initially blocked at 618.6 MiB. At 1,138.0 MiB, `pnpm exec playwright test -c tests/integration/playwright.config.js --reporter=list` passed 91/91 (exit 0, 378.26 s command, zero retries), including the math, code, tables, images, and PDF safety/visual regressions. `pnpm test:e2e` at 1,153.8 MiB passed 28/31 (exit 1, 423.95 s command, zero retries). The PDF print-preview case passed. Both native timing cases failed popup discovery at `tests/e2e/conversation.spec.js:96` before capture, matching E2E-001. The capture recovery test at `tests/e2e/chatgpt-markdown.spec.js:1091` observed an active job where it expected a failed window-gap result. These are separate failure signatures. No causal link to the PDF direction correction was established. Playwright failure artifacts remain under `test-results/`.
- Within the automated fixture scope, AC01/02 and AC05/07/08 passed. AC03/04/06 have positive Chromium visual evidence with native Chrome manual acceptance pending. AC09 has passing unit/integration regression evidence but remains incomplete at the installed-extension gate. AC10 failed the mandatory E2E gate. Publication remains blocked. Next numbered task is M6-05, pending separate owner approval.


### M6-04A — Targeted E2E failure investigation

- Preflight on `feature/m4-pdf-export` at HEAD `a30d9939c605802b609a840a4b90dc5c5baee89a` confirmed all unpublished M6-04 files and unrelated `AGENTS.md` changes intact (zero staged files). Recorded pre-investigation SHA-256 hashes:
  - `src/exporters/pdf/reconstruct.ts`: `60F5F8E15C19772892EDC37DA948DEE7D1CDCC4C5FB32AA25DD319B2227948ED`
  - `tests/integration/chatgpt-semantic.spec.js`: `3AC915706B05031DE1901A0F09DEE0271529D7D54C7ACF4F9098CDE1BF7360BA`
  - `AGENTS.md`: `D2284497DCE50824F34111C557BF1D01AC4C55C607C7D2B6A61CEC28044A8BFD`
- Artifact and source review of the 3rd E2E failure (`test-results/chatgpt-markdown-M2-08D-ST-5939f-edDB-for-subsequent-capture/error-context.md`):
  - Test: `M2-08D-ST-FIX3 E2E (FIX3-AC-10 & FIX3-AC-12): incomplete window-gap requires explicit partial confirmation, and cancellation during recovery cleans SW/IndexedDB for subsequent capture` at `tests/e2e/chatgpt-markdown.spec.js:1021:1`.
  - Failing assertion: lines `1087–1091` (`?before-persistence` sub-case), `expect.poll(() => popup.evaluate("chrome.runtime.sendMessage({ type: 'capture:status' })")).toMatchObject({ status: "failed", code: "window-gap" })`.
  - Observed error: `Timeout 5000ms exceeded while waiting on the predicate`; received `{ status: "active" }`.
  - Lifecycle review (`src/infrastructure/chrome/foundation.ts:334–350, 437–445, 775–813`): `capture:status` returns `status: "active"` while `active` is set and transitions to `status: "failed"` only after `capture:fail` completes `lifecycle.cleanupSession(...)` and clears `active`. Completing the `?before-persistence` sub-case requires popup trigger, `scripting.executeScript` injection, Phase A stabilization, initial extraction, Phase B step 1 scroll (which replaces `#list` with disjoint `g-9`), `5/5` bounded gap-recovery retries, `capture:trace-store`, `capture:fail`, and IndexedDB cleanup.
  - Code asymmetry: lines `1087–1091` omit `{ timeout }`, inheriting Playwright's default `5,000 ms` poll timeout, whereas lines `1115–1123` in the same test specify `{ timeout: 25_000 }` for the identical `5/5` gap-recovery loop. Distinct from both historical E2E-001 (`tests/e2e/conversation.spec.js:96`) and the M6-03A/B loopback navigation abort (`conversation.spec.js:176`). M6-04 modified no capture, traversal, service-worker, or E2E files.
- Bounded focused diagnostics (active Windows console session 1, `>= 1,024 MiB` RAM preflight, zero retries, no full E2E run):
  - Initial attempt aborted at RAM preflight (`FreePhysicalMemoryMiB: 996.1 < 1,024 MiB`, exit 2; no browser launched).
  - Run 1 (`1,226.8 MiB`): `pnpm exec playwright test tests/e2e/chatgpt-markdown.spec.js -g "M2-08D-ST-FIX3 E2E" --reporter=list` passed `1/1` (exit 0, Playwright `26,434 ms`, wall `30,060 ms`).
  - Run 2 (`1,486.5 MiB`): same command passed `1/1` (exit 0, Playwright `20,461 ms`, wall `21,601 ms`).
- Classification: **Confirmed test synchronization defect** (not reproduced in 2/2 isolated runs; artifact and source confirm an implicit `5,000 ms` poll timeout on a multi-second `5/5` recovery + cleanup cycle under full-suite contention, vs. `{ timeout: 25_000 }` on the sibling sub-case). No production or test fix applied pending separate approval.
- Manual FX-08 verification in regular Windows Chrome remains pending; M6-04 remains unpublished. Keep M6-01, M6-02, R3-D06 (P0 before M6-07), live DEF-01, E2E-001, E2E-002, PDF-A10, and release-level AC-04/AC-11 open.


### M6-04B — Recovery test synchronization and full automated verification

- Applied owner-approved Option A to `tests/e2e/chatgpt-markdown.spec.js:1087–1095`, adding `{ timeout: 25_000 }` to the `?before-persistence` `expect.poll(...)` assertion to match the sibling recovery assertion at lines `1119–1127`. Preserved all existing assertions (`status: "failed"`, `code: "window-gap"`, `acknowledgedCount: 0`, `downloads: 0`, no partial-export confirmation button, and subsequent recovery/cancellation/cleanup checks). Zero production code changes.
- The timeout inconsistency between lines `1087–1091` (implicit `5,000 ms`) and lines `1115–1123` (`25,000 ms`) is confirmed by source review; conclusive causation of the historical intermittent failure is not claimed without reproducing it.
- Initial browser launch attempts were blocked at RAM preflight (`858.1 MiB` and `815.8 MiB` < `1,024 MiB`, exit `2`, no browser launched).
- Resumed verification on active Windows console session 1 with all four implementation/test SHA-256 hashes verified unchanged:
  - `pnpm lint` (ESLint + Prettier): passed (exit `0`, `63.25 s`).
  - Corrected recovery test (`pnpm exec playwright test tests/e2e/chatgpt-markdown.spec.js -g "M2-08D-ST-FIX3 E2E" --reporter=list`): passed `1/1` (exit `0`, Playwright `26.3 s`, wall `28.51 s`, `1,354.5 MiB` preflight, zero retries).
  - Three consecutive native-toolbar timing pairs (`pnpm exec playwright test tests/e2e/conversation.spec.js --grep "terminates missing and unknown captures with the source" --max-failures=1 --reporter=list --output <per-run temp dir>`):
    - Run 1 (`1,551.9 MiB`): `2/2` passed (exit `0`, Playwright `40.6 s`, wall `42.41 s`).
    - Run 2 (`1,827.9 MiB`): `2/2` passed (exit `0`, Playwright `40.2 s`, wall `41.32 s`).
    - Run 3 (`1,737.7 MiB`): `2/2` passed (exit `0`, Playwright `37.7 s`, wall `38.82 s`).
  - Full `pnpm test:e2e` (`pnpm build && playwright test`, `1.12 MB` production build, `permissions: ["activeTab", "scripting"]`): passed `31/31` (exit `0`, Playwright `5.8 m`, wall `384.94 s`, `1,895.9 MiB` preflight, zero retries).
  - Reused verified unchanged `pnpm typecheck` (`0`), `pnpm test` (`83/83`), and Chromium integration (`91/91`) results under ADR 043. Complete ADR 043 automated gate passed **205/205** (`83` unit + `91` integration + `31` E2E, zero retries).
- Acceptance status: `AC01`, `AC02`, `AC05`, `AC07`, `AC08`, `AC09`, and `AC10` passed within automated fixture scope. `AC03`, `AC04`, and `AC06` retain positive Chromium visual evidence but remain pending owner native Windows Chrome Light/Dark A4 manual acceptance. Publication remains blocked until manual acceptance is recorded. Preserve `M6-01`, `M6-02`, `R3-D06` (P0 before `M6-07`), live `DEF-01`, `E2E-001`, `E2E-002`, `PDF-A10`, release-level `AC-04`/`AC-11`, and all security/cleanup/licensing/benchmark release gates.


### M6-04C — Owner-supplied Light-theme live PDF evidence and approved deferral

- **Owner-supplied live PDF evidence (content-free summary; private PDF not stored or committed):** Owner generated an 80-page Light-theme PDF from the live *Explain Agentic AI* conversation using the local M6-04 build. Independent review recorded:
  - Positive visual evidence for all 16 multilingual samples on pages `79–80`.
  - Legible Telugu, Hindi, and Tamil paragraphs on page `19`.
  - Right-aligned Arabic and mixed-direction samples.
  - No obvious missing glyphs, clipping, or overlapping in the inspected multilingual test section.
  - Known PDF text-extraction differences remain documented; capture coverage remains `incomplete (unproven-edge)`.
  - Additional **R3-D06** observation: the Python Agent and `verify_gemini.py` code endings still appear absent in this 80-page live PDF (recorded under `R3-D06` without claiming a verified root cause or resolving the defect).
- **Scope qualification and ADR 072 deferral:** The live PDF constitutes scoped Light-theme visual evidence only—not complete native PDF acceptance, not native text-selection acceptance, and not proof of capture fidelity. Under **ADR 072**, the owner explicitly approved deferring native Windows Chrome Dark-theme multilingual PDF verification and outstanding native text-selection verification to **M6-06** (must be resolved before consolidated **M6-07** acceptance and V1 release) and authorized publishing the verified M6-04 engineering checkpoint (`205/205` ADR 043 automated gate on unchanged implementation/test hashes) to `origin/feature/m4-pdf-export`.
- **Qualification preservation:** M6-04 is **not** marked fully accepted; `AC03`, `AC04`, and `AC06` retain their manual acceptance qualifications; original acceptance criteria are unmodified; **M6-05** may proceed independently after publication. All existing unresolved obligations remain open: `M6-01`, `M6-02`, `R3-D06` (P0 release blocker before `M6-07`), live `DEF-01`, `E2E-001`, `E2E-002`, `PDF-A10`, release-level `AC-04` and `AC-11`, security/cleanup/licensing gates, and `100/500/1,000` actual PDF-page benchmarks.


### M6-05 — Citations, entity labels and static widget fidelity

- **ADR 043 classification:** Integrated Functionality (`src/adapters/chatgpt/semantic.ts`, `src/exporters/pdf/reconstruct.ts`, `tests/integration/chatgpt-semantic.spec.js`). Baseline `26c675e` on `feature/m4-pdf-export`.
- **Reproduced defects and confirmed root causes (failing-before test in `tests/integration/chatgpt-semantic.spec.js`):**
  - Inline citations: `citationSelector` missed `[role="button"][data-testid*="citation"]`, `[data-citation-id]`, and `[data-testid*="footnote"]`; empty-text citations with `aria-label`/`title` fell through and were dropped; nested `a[href]` inside citation wrappers was not resolved.
  - Entity labels: authored entity controls (`[data-entity]`, `[data-entity-id]`, `[data-entity-name]`, `[data-testid*="entity"]`) were omitted by `isControl()` in `direct()`.
  - Empty tracker/feasibility table cells: `body()` matched `node.matches("div, section, article, form")` *before* invoking `readAccessibleWidgetState()`, so ARIA `<div>` widgets (`role="progressbar"`, `role="meter"`, `role="slider"`, `role="checkbox"`, `role="spinbutton"`) recursed into empty `body(div)` and emitted empty table cells; `role="meter"`, `role="switch"`, `role="spinbutton"`, `aria-checked="mixed"`, `aria-valuetext`, and `<option label>` were unsupported.
  - Concatenated checkbox/radio/slider/calculator labels & outputs: widget controls inside `<label>` or adjacent to `<output>`/`<span>` siblings lacked boundary whitespace separation; sibling widget-bearing `<label>` elements inside `<form>`/`<fieldset>` merged into a single inline run; `<fieldset>`/`<legend>` fell through as `unsupported-content`; standalone `range`/`number`/`select`/`meter`/`progress` controls ignored `aria-label`/`aria-labelledby`.
- **Implemented corrections (zero new dependencies, zero permission/schema changes, zero interactive actions):**
  - `src/adapters/chatgpt/semantic.ts`: expanded `citationSelector` and added `entitySelector`/`isEntityLabelElement()` (excluding toolbars, turn actions, hidden elements, and form controls); added `joinElementTextParts()` and `readSafeAccessibleLabel()` (strictly excluding `password`, `hidden`, `text`, `email`, `tel`, `search`, `url`, `textarea` inputs from value and `aria-labelledby` resolution); handled citations, entities, and non-container ARIA widgets in `body()` before `div`/`section` recursion; added `role="meter"`, `role="switch"`, `role="spinbutton"`, `aria-checked="mixed"` (`[-]`), `aria-valuetext`, `<option label>`, `<fieldset>`/`<legend>`, and widget/label/output boundary spacing.
  - `src/exporters/pdf/reconstruct.ts`: added `padding: 0 1.5pt;` on `.pdf-citation` for inline readability.
- **Focused verification and Light/Dark A4 PDF inspection:**
  - Failing-before run (`1,258.7 MiB`): failed as expected (`0/1`, missing 3 of 5 citations before entity/widget assertions).
  - Post-fix focused M6-05 run (`1,336.9 MiB`): passed `1/1` (exit `0`, `27.25 s`), with zero `window.trapped` interactive events, zero outbound requests, `0 px` overflow, verified clickable `/URI` annotations for all 5 safe citation/entity URLs, zero `javascript:` URIs, and zero leakage of 5 synthetic sensitive-field secrets (`SENSITIVE_PW_01`, `SENSITIVE_HIDDEN_02`, `SENSITIVE_TEXT_03`, `secret@private.example`, `SENSITIVE_TEXTAREA_04`) across UDM, diagnostics, Markdown, and Light/Dark PDFs.
  - Visual inspection of `m6-05-light.pdf` and `m6-05-dark.pdf` confirmed legible clickable citations, retained entity labels without UI chrome, non-concatenated checkboxes/radios/sliders/calculator outputs, and all 8/8 tracker/feasibility table cells populated cleanly.
- **ADR 043 gate status:**
  - `pnpm typecheck`: PASS (`0`).
  - `pnpm lint` (ESLint + Prettier): PASS (`0`).
  - `pnpm test` (Vitest unit): PASS (`83/83`, `16/16` files, `8.06 s`).
  - `pnpm build`: PASS (`0`, `1.13 MB`, `permissions: ["activeTab", "scripting"]`).
  - Full Chromium integration (`pnpm exec playwright test -c tests/integration/playwright.config.js --reporter=list`): initially blocked at `967.6 MiB`; under M6-05A (`1,400.7 MiB` preflight, active console session 1, verified unchanged hashes) **PASS (`92/92`, exit `0`, `3.9 m` / `235.80 s`, zero retries)**, including code, math, Unicode, table, image, SVG, and IndexedDB regressions.
  - Focused `3×` native-toolbar timing sequence and full `pnpm test:e2e` (`31` tests): **blocked at mandatory `1,024 MiB` RAM preflight** before TimingRun 1 (`965.8 MiB` < `1,024 MiB`, exit `2`; stopped immediately without launching Chromium).
- **M6-05B owner PowerShell verification (reusing verified unchanged inputs):**
  - Preflight: all 4 recorded SHA-256 hashes matched.
  - Unit: `83/83`.
  - Chromium integration: `92/92`.
  - Native timing run 1: `2/2`, `43.9 s`, RAM `1,200.13 MiB`.
  - Native timing run 2: `2/2`, `37.9 s`, RAM `1,528.74 MiB`.
  - Native timing run 3: `2/2`, `36.6 s`, RAM `1,561.38 MiB`.
  - Full E2E run 1: `31/31`, `5.3 m`, RAM `1,576.05 MiB`.
  - Full E2E run 2: `31/31`, `5.2 m`, RAM `1,784.52 MiB`.
  - Complete ADR 043 automated gate: **206/206** (`83` unit + `92` integration + `31` E2E).
  - M6-05 acceptance: **12/12 within fixture scope**, subject to unchanged verified inputs.
- **Publication & open obligations:** M6-05 was published at `6943b9d` (`6943b9dd92f6b4d19a56ce3f050564b004370de9`). Live Windows Chrome verification of the 80-page conversation citation/entity/widget symptoms remains open and separate from automated fixture acceptance. Preserve all historical failures (`967.6 MiB` and `965.8 MiB` RAM blocks, `E2E-001`, `E2E-002`) and open obligations: `M6-01`, `M6-02`, `R3-D06` (P0 before `M6-07`), live `DEF-01`, ADR 072/073 Dark-theme obligations, `PDF-A10`, release-level `AC-04`/`AC-11`, and all security/cleanup/licensing/benchmark release gates.


### M6-06 — PDF layout, pagination and visual quality

- **Baseline:** `feature/m4-pdf-export` @ `6943b9dd92f6b4d19a56ce3f050564b004370de9` (`206/206` prior gate).
- **Concrete pagination and visual-quality causes addressed:**
  - `src/exporters/pdf/reconstruct.ts`: (1) `.pdf-paragraph` carried an `8pt` bottom margin even as the last child inside `<li>`, `<blockquote>`, `<th>`, and `<td>`, inflating vertical whitespace across lists and tables; (2) `.pdf-message`, `.pdf-code`, `.pdf-blockquote`, and `.pdf-list` lacked explicit `break-inside: auto` and `orphans: 2; widows: 2` rules for clean multi-page flow; (3) `.pdf-figure` lacked `break-inside: avoid` and `figcaption` lacked `break-before: avoid` (and `.pdf-table caption` lacked `break-after: avoid`); (4) `.pdf-svg-diagram` used a fixed `max-height: 220mm`, which exceeds printable height on A4/Letter landscape (`180mm` / `185.9mm`). Now computes `figureMaxHeightMm = Math.min(220, Math.max(80, Math.floor(contentHeightMm - 18)))`, preserving exact `220mm` on Light/Dark A4 portrait while preventing landscape figure overflow/blank breaks.
  - `src/exporters/pdf/svg-theme.ts`: (1) `parseSvgColor()` did not parse `hsl()`/`hsla()` chart colors; added exact HSL→RGB conversion so neutral `hsl()` labels/axes adapt in Dark theme while chromatic `hsl()` series remain untouched; (2) non-marker `<path>` elements with explicit dark neutral `fill` (e.g., filled arrowheads) were skipped by stroke-only path adaptation and now adapt to `LIGHT_STROKE_HEX` on dark canvases while preserving chromatic fills and existing SVG security bounds.
  - Owner-approved formatting-only changes included alongside M6-06: `src/adapters/chatgpt/semantic.ts` and `tests/integration/chatgpt-semantic.spec.js`.
- **Added regression tests:**
  - `tests/unit/svg-theme.test.ts`: neutral filled `<path>` arrowheads + `hsl()` neutral vs. chromatic series preservation.
  - `tests/unit/pdf-reconstructor.test.ts`: A4 portrait `220mm` preservation vs. Letter landscape `167mm` figure cap and pagination flow/cohesion CSS assertions.
  - `tests/integration/pdf-export.spec.js`: Light/Dark A4 portrait and Letter landscape PDF generation covering long code flow, short equation + figure/caption cohesion, Dark SVG neutral `<path>`/`hsl()` adaptation, unchanged Light/Dark A4 diagram dimensions, preserved `chartPng` raster images, and `0 px` overflow (M6-06A fixed the undefined `PNG_BYTES` reference to reuse `chartPng` and local `assets/` src).
- **M6-06C verified automated and live evidence (ADR 073):**
  - `pnpm typecheck` and `pnpm lint`: passed.
  - Unit tests: `85/85`.
  - Chromium integration tests: `93/93`.
  - Historical `ERR_ABORTED` failure observed prior to recovery, followed by a passing diagnostic run and three consecutive passing native-toolbar timing pairs (`2/2` × 3); the historical `ERR_ABORTED` root cause remains unresolved.
  - Final `pnpm test:e2e`: `31/31`, `5.3 minutes`, RAM `1,584.75 MiB`.
  - Complete ADR 043 automated gate: **209/209** (`85` unit + `93` integration + `31` E2E); production build `1.13 MB`.
  - Live Light A4 PDF: reduced from `80` to `73` pages (`8.75%` reduction) with all `12` long-conversation checkpoints retained.
  - Native selected-text verification: owner-reported pass.
- **Publication eligibility & preserved open obligations (ADR 073):** M6-06 was published at `40deab74` (`40deab74540de81d2c67b693b700a230a69d2f41`). Full M6-06 acceptance and source-fidelity acceptance are **not** claimed. Revisit deferred manual acceptance before **M6-07** closure. Kept open: native Dark-theme graphical acceptance, native Dark-theme multilingual acceptance, Light Letter landscape manual acceptance (unconfirmed), remaining excessive whitespace, `R3-D06` code truncation (P0 before `M6-07`), outstanding live citation/entity/widget defects, `M6-01`, `M6-02`, live `DEF-01`, `E2E-001`, `E2E-002`, `PDF-A10`, release-level `AC-04`/`AC-11`, and all security/cleanup/licensing/benchmark release gates.


### M6-01R4-F/G — Outer code-wrapper regression, diagnostic evidence, and formal deferral (ADR 074)

- **Classification:** **M6-01 is formally `DEFERRED — UNRESOLVED` under ADR 074** until **Phase B — Pre-Release Stabilization** (not completed, not passed, and not waived).
- **Preserved unresolved evidence:**
  - `R3-D06` / `R4-D`: Truncated Python code blocks (`Python Agent` and `verify_gemini.py` endings absent) in the original 79-page live PDFs and subsequent 80-page live Light-theme PDF.
  - Owner live DOM diagnostic: Python source had `42` mounted lines, persisted UDM retained `36` lines (Print Preview matched persisted code); internal `.cm-scroller` measured `864 px` client and scroll height (non-scrollable), while the actual scrollable code wrapper was an ancestor outside `.cm-editor` (`359 px` client height, `864 px` scroll height).
  - `R4-F` synthetic regression (`tests/integration/m6-01-code-integrity.spec.js`, `"R4-F outer code wrapper recovery"`) and `R4-G` bounded wrapper discovery (`src/adapters/chatgpt/codemirror.ts`, `"R4-G rejects unrelated prose..."` negative test, preserved locally uncommitted alongside `typecheck`, `lint`, and `85/85` unit passes):
    - `R4-G3A` diagnostic run (`1,404.01 MiB` pre-launch RAM, exit `1`, `4.7 s` test): recovered **`36` of `42` lines** (`911` actual vs. `1,075` expected UTF-8 bytes; SHA-256 `80a6e3c5c2b3a6f8c755be0884efeb39aeeed356ca5eefbb190a8d851b0096c8` vs. expected `a212799562a1e83e9497a0cfb26bdb0ba76f413e6f2bb7b330ca3778a40cad4d`; first differing line `37`; final marker `main()  # R4F_FINAL_MARKER_OK` missing; `innerScrollEvents: 0`, `wrapperScrollEvents: 0`, `outerScrollEvents: 1`, `wrapperScrollAfter: 40`; diagnostic `"Virtualized code block stopped making progress before trailing lines materialized."` from `src/adapters/chatgpt/codemirror.ts:835–843`).
    - Exact scroller identity returned at runtime and root cause of `wrapperScrollEvents: 0` remain unconfirmed.
    - `R4-G3B` final scroller diagnostic was **blocked at RAM preflight** (`826.17 MiB` available vs. `1,024 MiB` required minimum; no files modified, Chromium not launched).
- **Retained safeguards & selective stash preservation (M7-00):** Uncommitted `R4-F`/`R4-G` changes (`src/adapters/chatgpt/codemirror.ts`, `tests/integration/m6-01-code-integrity.spec.js`; `2 files changed, 339 insertions(+), 13 deletions(-)`) were selectively stashed on `feature/m4-pdf-export` (`40deab74`) under `stash@{0}` (`M6-01 deferred fidelity recovery - ADR 074`, commit `773bcf39afebcfa1f4659c35984f99012f9d3311`):
  - Verified stashed `src/adapters/chatgpt/codemirror.ts` SHA-256: `7F03E7DFD47E629E731F3AD777AF4A68D62ED23A7F6684FC72E6E8668F2D4EE3` (exact match).
  - Verified stashed `tests/integration/m6-01-code-integrity.spec.js` SHA-256: `F06D9D9376382FAF501945C98442E27DB99C8F05B961B11D2D5813120AD7EE91` (CRLF working-tree match; LF Git blob `9B0FBF48DC6D4C238C97C90BA5BB0136B4B5223297179A077D7D5B8BC9AAFA82`).
  - Safe Phase B restoration (non-destructive; preserves stash entry until verified): `git stash apply 773bcf39afebcfa1f4659c35984f99012f9d3311` (or file-by-file `git checkout 773bcf39afebcfa1f4659c35984f99012f9d3311 -- src/adapters/chatgpt/codemirror.ts tests/integration/m6-01-code-integrity.spec.js`).
  - All existing regression tests, evidence, Rule A, Rule B, ADRs 068/069, and Protected Baselines B01/B02 remain intact. `R3-D06`, `R4-D`, and `R4-F` remain P0 stabilization obligations in Phase B prior to Phase C (M8) release validation.


### M7-01 — Essential PDF settings and PDF-first popup workflow

- **Baseline:** `feature/m4-pdf-export` @ `38fafed` (`docs: defer M6-01 fidelity defects and realign release roadmap`, ADR 074).
- **Implemented features (zero new dependencies, permissions, or schema changes; exporter kept browser-independent):**
  - `src/exporters/pdf/reconstruct.ts` & `src/exporters/pdf/index.ts`: added `A3` paper (`297 × 420 mm`, portrait/landscape, `A4` default), four allowlisted local font families (`system`, `sans`, `serif`, `mono`, zero remote fonts, preserving code & math fonts), validated/clamped font sizes (`9`, `10.5`, `12`, `14 pt`, `10.5 pt` default), and pure `buildSafePdfDocumentTitle()` (sanitizing Windows-invalid chars, control chars, path traversal, reserved device names, duplicate `.pdf`, preserving Unicode, safe fallback `"chatgpt-export"`).
  - `entrypoints/print-preview/App.tsx` & `style.css`: added accessible `A3`, `Font family`, `Font size`, and `PDF filename` controls (prefilled from captured title, applied to `document.title` immediately before `window.print()`, preserving original conversation `<h1>` and immutable UDM without recapture).
  - `entrypoints/popup/App.tsx`: promoted ChatGPT-to-PDF as the primary user-facing workflow (`Export PDF (Print Preview)` ahead of `Download Markdown`), preserving Markdown visibility, all capture scopes, progress, cancel, warnings, and existing developer fixture controls/E2E selectors.
- **Verification status (owner-approved Option C split-run acceptance — `211/211` individual tests passed across runs; NOT a clean single-pass `31/31` full E2E run):**
  - `pnpm typecheck` (carried forward): PASS (`0`, `105.69 s`).
  - `pnpm lint` (full repo carried forward + ESLint/Prettier re-verified on modified E2E files): PASS (`0`).
  - `pnpm test` (Vitest unit, carried forward): PASS (**`86/86`**, `16/16` files, `7.80 s`).
  - Chromium integration (`tests/integration/playwright.config.js`, carried forward): PASS (**`94/94`**, exit `0`, `4.8 m`, preflight RAM `1,196.99 MiB`).
  - `pnpm build` (re-run inside `pnpm test:e2e`): PASS (`0`, `1.13 MB`, manifest `permissions: ["activeTab", "scripting"]` only).
  - `git diff --check`: PASS (`0`).
  - Previous full E2E run (`pnpm test:e2e`, preflight RAM `1,071.81 MiB`): **`30/31` passed** (`5.8 m`, exit `1`); all M7-01 assertions (`M4-01 E2E`), developer fixture (`fixture.spec.js:184`), and native-toolbar timing pair passed; 1 unmodified test (`M2-BUG-001 E2E` at `tests/e2e/chatgpt-markdown.spec.js:769`) failed with intermittent CDP popup detachment (`Target.sendMessageToTarget: No session with given id`).
  - Targeted E2E rerun (`pnpm exec playwright test tests/e2e/chatgpt-markdown.spec.js --grep "M2-BUG-001 E2E" --reporter=list`, preflight RAM `1,387.70 MiB`): **`1/1` passed** (`13.7 s`, exit `0`, zero retries).
  - **Combined evidence:** **`211/211` individual tests passed across runs** (`86` unit + `94` integration + `30` full E2E + `1` targeted E2E rerun) under owner-approved split-run acceptance for M7-01.
- **Deferred test reliability issue (Phase B stabilization):** Intermittent CDP popup detachment (`Target.sendMessageToTarget: No session with given id` in `tests/e2e/chrome-action.js:28` during `M2-BUG-001 E2E`) is recorded as an unresolved test reliability issue for Phase B stabilization (not investigated or modified during M7-01).
- **Publication & manual acceptance:** **M7-01 completed and published at `35aa97b` (2026-12-13).** Owner confirmed **manual Windows Chrome acceptance PASSED** on 13 December 2026 and accepted split-run automated verification (`211/211` individual tests passed across runs). Intermittent CDP popup detachment remains deferred to Phase B stabilization. M6-01 stash (`773bcf39afebcfa1f4659c35984f99012f9d3311`) and `AGENTS.md` (`D2284497DCE50824F34111C557BF1D01AC4C55C607C7D2B6A61CEC28044A8BFD`) remain untouched.


### M7-02 — Conversion statistics, structured warnings, and strict mode (ADR 075)

- **Baseline:** `feature/m4-pdf-export` @ `35aa97b` (`feat(m7-01): complete PDF-first workflow and export settings`).
- **Implemented features (zero new dependencies, permissions, or UDM/IndexedDB schema changes):**
  - `src/document/fidelity.ts` (exported via `src/document/index.ts`; canonical capture diagnostic sets reused by `src/adapters/chatgpt/diagnostics.ts` with zero duplication):
    - `computeDocumentStatistics()` / `computeStatisticsFromParts()`: recursive UDM statistics (messages + role breakdown, code blocks, math expressions without double-counting dual representations, tables, unique visual assets vs. repeated references excluding `widget-data`, warning/omission counts, and explicit `sourceTotalKnown` vs. unknown coverage).
    - `classifyDiagnosticCategory()` / `summarizeWarnings()`: four-part categorization distinguishing **omissions/corruption** (including conservative unclassified → omission), **coverage status**, **meaning-preserving fallbacks**, and **informational notices**, preserving privacy-safe messages and `blockId` references.
    - `evaluateStrictModePolicy()` / `assertStrictModeAllowed()` / `StrictModeBlockedError`: fidelity-based strict-mode policy (disabled by default; blocks omissions, corruption/truncation, incomplete coverage, and required unknown coverage for `entire`/`main`/`messages` scopes; allows meaning-preserving fallbacks with warning and harmless notices; blocks cancelled/expired/invalid sessions in **both** modes).
  - `src/exporters/pdf/reconstruct.ts` & `src/exporters/markdown/serialize.ts`: compute `statistics` and `warningSummary` during PDF reconstruction and enforce `assertStrictModeAllowed()` at both exporter execution boundaries when `strictMode: true`.
  - `entrypoints/print-preview/App.tsx`, `entrypoints/print-preview/style.css`, & `entrypoints/popup/App.tsx`: added non-printing (`pdf-no-print`) statistics summary, structured warning sections, optional `Strict mode` toggle (unchecked by default), and execution-boundary enforcement in `handlePrint()` and `downloadFromIndexedDb()` (cannot be bypassed by re-enabling disabled UI buttons).
- **Targeted verification executed (2026-12-13):**
  - `pnpm typecheck` (carried forward on unchanged production inputs): **PASS** (exit `0`).
  - `pnpm lint` (full repo carried forward + scoped ESLint/Prettier re-verified on modified integration and E2E test files): **PASS** (exit `0`).
  - Targeted Vitest unit tests (`tests/unit/fidelity-strict-mode.test.ts`, `tests/unit/pdf-reconstructor.test.ts`, `tests/unit/popup.test.tsx`, carried forward): **`13/13` PASS** (`13.74 s`, exit `0`).
  - `pnpm build` (carried forward on unchanged production inputs): **PASS** (`1.14 MB`, `7.07 s`, exit `0`, manifest `permissions: ["activeTab", "scripting"]` only).
  - Targeted Chromium integration (`pnpm exec playwright test -c tests/integration/playwright.config.js tests/integration/pdf-export.spec.js --grep "M7-02" --reporter=list`, RAM `1,605.77 MiB`): **`1/1` PASS** (`11.07 s`, exit `0`, `0` retries) — verifies unknown-coverage blocking on `"entire"` scope, known-complete allow with `pdf-latex-fallback`, incomplete/omission blocking in strict mode vs. normal mode, exact fallback codes (`inline-wrapper-reduced`, `pdf-latex-fallback`), and `.pdf-no-print` exclusion under `@media print`.
  - Targeted installed-extension E2E (`pnpm exec playwright test tests/e2e/chatgpt-markdown.spec.js --grep "M4-01 E2E" --reporter=list`, RAM `1,565.09 MiB`): **`1/1` PASS** (`25.06 s`, exit `0`, `0` retries) — verifies non-printing `Conversion statistics`, strict mode defaulting OFF, strict-mode alert banner, native `disabled` button blocking on unknown coverage, unchanged `window.__printCalls === 1` after DOM bypass attempt, and normal-mode re-enablement.
  - `git diff --check`: **PASS** (exit `0`).
  - **Execution-boundary vs. UI-level verification gap (deferred to Phase B with owner approval):** Exporter execution-boundary enforcement (`StrictModeBlockedError` in `reconstructDocumentToPrintHtml(..., { strictMode: true })` and `serializeDocumentToMarkdown(..., { strictMode: true })`) was directly tested in unit and integration tests. Internal UI handler guard branches (`handlePrint()` and Popup `downloadFromIndexedDb()` strict-mode catch) were not directly exercised in E2E because native `disabled` suppresses React `onClick`. Remains open for Phase B verification.
  - **Carried forward (unchanged inputs from `35aa97b`, not re-executed for M7-02):** Remaining `78` unit tests, `94` integration tests, and `30` E2E tests.
- **Owner manual Windows Chrome verification (2026-12-13) & deferred defect:**
  - **Result:** **6/6 manual acceptance checks PASSED** (statistics accuracy, warning categorization, strict-mode blocking, normal/valid fallback export, print output exclusion, M7-01/Markdown regression); **targeted automated verification 15/15 PASSED**; **publication authorized**.
  - **Deferred Phase B defect — User prompt numbered-list omission (unresolved, subject to production release criteria):** During live manual verification, the original nine numbered requirements in a user prompt were missing from the exported PDF, accompanied by warning `"Unsupported content: List structure or numbering could not be represented."` and coverage `incomplete (unproven-edge)`. Strict mode correctly blocked both PDF and Markdown exports. Root cause and regression origin remain unverified; deferred to Phase B with owner approval.
- **Publication & preserved state:** **M7-02 completed and published at `877c15e` (2026-12-13).** M6-01 stash (`773bcf39afebcfa1f4659c35984f99012f9d3311`) and `AGENTS.md` (`D2284497DCE50824F34111C557BF1D01AC4C55C607C7D2B6A61CEC28044A8BFD`) remain untouched.


### M7-03 — Lifecycle, preview hardening, and selection

- **Baseline:** `feature/m4-pdf-export` @ `877c15e` (`feat(m7-02): add conversion statistics warnings and strict mode`).
- **Implemented features (zero new dependencies, permissions, or UDM/IndexedDB schema changes):**
  - `src/application/message-selection.ts`: pure `parseMessageSelection()` supporting single indices (`1`), comma lists (`1, 3, 5`), inclusive ranges (`1-3`), and mixed input (`1, 3-5, 8`); preserves ascending conversation order, deduplicates, enforces `MAX_SELECTED_MESSAGES = 2_000` (aligned with `DEFAULT_LIMITS.messages`), and rejects empty, malformed, zero, negative, reversed, unsafe, and oversized inputs with actionable errors.
  - `entrypoints/popup/App.tsx`: validates `messages` scope input before ending any existing session or starting capture (never silently falling back to entire conversation); adds concise range guidance (`e.g. 1, 3-5`).
  - `src/adapters/chatgpt/dynamic.ts`: emits explicit `"missing-content"` omission diagnostic when any requested `selectedMessageIndices` exceed observed conversation length (never silently omitting unlocated messages).
  - `src/application/preview-lifecycle.ts` & `entrypoints/print-preview/App.tsx`: adds `createRenderGenerationGuard()` (`AbortController` passed to `reconstructDocumentToPrintHtml`, monotonic generation checks after every `await`, guaranteed revocation of uncommitted `blob:` URLs in `finally`), `createInFlightGuard()` + `printing` state preventing duplicate concurrent `handlePrint()` operations (`R14`), and `focus` / `visibilitychange` session revalidation (`R09` / `AC-18`) calling `invalidateSessionPreview()` to abort pending renders, clear DOM/styles/stats/warnings, revoke `blob:` URLs, and disable export when a session is cleared, cancelled, expired, or superseded.
- **Targeted verification executed (2026-12-13):**
  - `pnpm typecheck`: **PASS** (exit `0`).
  - `pnpm lint` (ESLint + Prettier): **PASS** (exit `0`).
  - Targeted Vitest unit tests (`tests/unit/m7-03-lifecycle-selection.test.ts`, `tests/unit/fidelity-strict-mode.test.ts`, `tests/unit/popup.test.tsx`): **`12/12` PASS** (`10.18 s`, exit `0`).
  - `pnpm build`: **PASS** (`1.15 MB`, `3.61 s`, exit `0`, manifest `permissions: ["activeTab", "scripting"]` only).
  - `git diff --check`: **PASS** (exit `0`).
  - **Blocked / unexecuted browser check:** Windows physical RAM preflight measured **`931.80 MiB < 1,024 MiB`**; targeted installed-extension E2E (`pnpm exec playwright test tests/e2e/chatgpt-markdown.spec.js --grep "M7-03 E2E" --reporter=list`) was **not launched** after fixing its Playwright fixture signature.
- **Publication & manual acceptance:** Retained locally unpublished pending RAM-unblocked execution of `M7-03 E2E`, owner manual Windows Chrome acceptance, and publication approval. Category D items remain pending separate owner review. M6-01 stash (`773bcf39afebcfa1f4659c35984f99012f9d3311`) and `AGENTS.md` (`D2284497DCE50824F34111C557BF1D01AC4C55C607C7D2B6A61CEC28044A8BFD`) remain untouched.
