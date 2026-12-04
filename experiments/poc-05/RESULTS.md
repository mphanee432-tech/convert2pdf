# POC-05-01 — Native Chrome print PDF feasibility

## Scope and implementation

M0, 2026-12-03. The owner approved native Chrome print first, a separate bounded direct-PDF experiment second, and comparison and an architecture recommendation third. This work covers POC-05-01 only. POC-05-02 is proposed and awaits separate authorization. The 100/500/1,000-page measurements belong to POC-08.

The task started on synchronized `main` and `origin/main` at POC-04/07 closure `ae4ea09431e480bceccdd90d3db7aa9ba564e437`, with no staged edits and five existing untracked draft files. The owner authorized continuing from that draft. The experiment replaces the draft loopback server with an independent, permission-free unpacked MV3 extension generated beneath `.output/poc-05-print`. Production entry points, dependencies and permissions are unchanged.

- `pdf-udm.ts` validates the draft experimental schema with Zod and bounds nested input before validation. It reuses the POC-01 HTTP(S) URL policy. POC-01's actual draft cannot represent nested or merged table cells, images, or structured equations. The richer POC-05 model remains local to the experiment. It has no production capture bridge, migration, full table grid validator, or general-purpose asset decoder.
- `fixtures.ts` imports the independent POC-04/07 oracle unchanged. The fidelity document covers all 17 math IDs and 16 Unicode IDs, plus a genuinely inline equation, formatted text, link, list, tab and trailing-space code fixture, table spans, nested table, wide table and a 1 × 1 synthetic PNG displayed at 240 × 240 CSS pixels. The POC-01 whitespace and nested formatting patterns informed the fixtures. The POC-01 browser and Markdown oracles continue to run independently.
- `render-html.ts` emits escaped source text, allowlisted semantic elements, and separate generated metadata and print CSS. KaTeX 0.19.1 runs only during local fixture construction and emits MathML only. Its trust callback always denies requests and triggers a diagnostic. Expansion is capped at 1,000 and size at 10 em per sized element. Raw MathML is restricted to a single MathML root and a balanced, attribute-free subset of presentation tags. Unsupported structures stay inert and retain source where available. The native browser supplies fonts. The experiment ships no KaTeX CSS, JavaScript or font files in the MV3 output.
- `build-extension.mjs` builds six local document variants with their corresponding styles and the fixed raster asset. The extension CSP blocks connections and third-party resources and permits only local styles and images. No source browser profile, capture, external service, script execution, host permissions, or debugger permission is needed. The link is preserved as an explicit navigation target. No request is made merely to render or print it.
- The isolated Playwright config and spec generate PDFs with `page.pdf()` from the installed MV3 fixture, verify source material against the UDM and oracle, check both manifests, and assert no unauthorized requests or execution events in the monitored fixture pages. The isolated browser profile is removed in teardown. PDF buffers are ephemeral by default. Optional inspection files are local, synthetic and ignored by Git.

Fixture-level evidence applies to EXP-001/013, relevant CNT-007/010–019, MAT-001–014 excluding DOCX, FMT-001/003–007, SEC-001–009, and subsets of AC-04/07/11/15/17. MAT-006, the full acceptance criteria, automatic download, and V1 readiness remain unverified. No production math or PDF architecture decision was made.

## Automated print evidence

Windows NT 10.0.26300, Node 26.8.1, pnpm 12.6.0, Playwright 1.65.1, bundled Chromium 159.0.8154.6 (revision 1255), Poppler 26.11.0 and bundled pypdf 6.21.4. The installed regular Windows Chrome version was 158.0.8127.108 at inspection. Regular Chrome print and save were not exercised. Page dimensions were cross-checked with local `pdfinfo`. Timing is elapsed wall-clock time around `page.pdf()` in the final focused run, including browser serialization. CPU and peak memory were not measured.

| Fixture    | Paper and margin       | Dimensions (pt)  | Pages |  Bytes | Print (ms) |
| ---------- | ---------------------- | ---------------- | ----: | -----: | ---------: |
| Fidelity   | A4 portrait, 15 mm     | 594.96 × 841.92  |     3 | 224385 |       1539 |
| Fidelity   | A4 landscape, 15 mm    | 841.92 × 594.96  |     4 | 232554 |        984 |
| Fidelity   | A3 portrait, 20 mm     | 841.92 × 1191.12 |     2 | 229897 |        805 |
| Fidelity   | Letter portrait, 15 mm | 612 × 792        |     4 | 220935 |        774 |
| Mixed      | A4 portrait, 15 mm     | 594.96 × 841.92  |     7 |  84655 |        320 |
| Text-heavy | A4 portrait, 15 mm     | 594.96 × 841.92  |    10 |  49582 |        513 |

| Fixture    | Source blocks, including nested | Equations rendered | Fallbacks | Tables | Code | Image instances / unique bytes |
| ---------- | ------------------------------: | -----------------: | --------: | -----: | ---: | -----------------------------: |
| Fidelity   |                              71 |                 14 |         4 |      3 |    1 |                         1 / 70 |
| Mixed      |                             129 |                 12 |         0 |      4 |    6 |                         2 / 70 |
| Text-heavy |                             121 |                  0 |         0 |      0 |    0 |                          0 / 0 |

Twelve deterministic sections in each multipage fixture exercise natural page boundaries while staying small. The mixed fixture has three paragraphs per section and four table breaks or placements to inspect. The text-heavy fixture has nine paragraphs per section. pypdf extraction recovered 36/36 mixed and 108/108 text paragraph markers exactly once, including section 12. The fidelity heading, code identifier and link label were extractable in all four variants, with whitespace collapsed for the wrapped link. This establishes ordinary text extraction evidence. Viewer Ctrl+F and selection still need direct testing.

All 16 Unicode strings matched in the parsed UDM and HTML, including decomposed/precomposed accents, ZWJ and variation selectors. In extracted PDF text, 10/16 complete lines matched the oracle across the four fidelity variants. Hindi and Sanskrit lost conjunct mappings (NULs, with the Hindi vowel also reordered). Arabic used presentation forms and the mixed bidi sample changed extraction order. Decomposed e + U+0301 extracted as U+00E9. The heart lost U+FE0F. Those differences can affect copy/paste and exact search. They are findings for this Chromium/pypdf combination.

Poppler raster review covered the fidelity variants and the seven mixed pages. Fractions, radicals, scripts, integrals, matrices and alignment were visibly structured. Small stacked terms and standalone fraction labels remained compact. Script samples appeared as rendered glyphs, with right-aligned Arabic and mixed bidi text. This visual pass does not establish native-reader verification for each script or pixel equality. The representative code, nested and merged cells, wide cells, equations and images showed no visible clipping or overlap. Wide text wrapped, a mixed table continued without repeating its header on page six, and Letter left the final math-alphabet sample alone on page four. These pagination defects are recorded as quality limitations. The horizontal DOM probe found no overflow in targeted elements. PDF layout for arbitrary wide expressions, tall rows and extreme aspect ratios remains unverified.

## Acceptance

| ID    | Result                       | Evidence                                                                                                                                  |
| ----- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| PDF01 | Passed                       | Strictly validated provisional UDM reconstructed as semantic HTML.                                                                        |
| PDF02 | Passed                       | Full ordered block-ID sequences matched across all six variants.                                                                          |
| PDF03 | Passed                       | Exact fixture text sequences and significant code whitespace verified in the UDM and HTML.                                                |
| PDF04 | Passed                       | Six PDFs generated using Chromium's development-time print equivalent in an extension context.                                            |
| PDF05 | Partially verified           | Real PDF text extracted across all files. Viewer search and drag-selection await regular Chrome testing.                                  |
| PDF06 | Partially verified           | Poppler review confirmed representative math structures. Compact labels and owner readability review remain open.                         |
| PDF07 | Passed                       | Four fixture fallbacks; focused checks rejected unsafe MathML and TeX, and observed the 10 em clamp on the oversized TeX rule.            |
| PDF08 | Partially verified           | 16/16 exact before print; separate raster inspection and six extraction discrepancies recorded. Native-reader visual review remains open. |
| PDF09 | Passed for inspected samples | No visible clipping or overlap. Table header continuation and Letter orphan recorded.                                                     |
| PDF10 | Passed                       | All three paper sizes, both orientations, and 15/20 mm CSS margins exercised. MediaBox dimensions confirmed.                              |
| PDF11 | Passed                       | Seven- and ten-page fixtures measured. All 144 ordinary paragraph markers extracted exactly once.                                         |
| PDF12 | Passed for tested paths      | No off-extension requests, executable source DOM, dialogs, or page errors. Hostile literal source stayed inert.                           |
| PDF13 | Passed                       | Experimental MV3 declares no permissions. Production MV3 declares only `activeTab` and `scripting`.                                       |
| PDF14 | Passed                       | No packages or fonts added and no production CSP, permission or architecture changes.                                                     |
| PDF15 | Failed                       | Production regression gate is open. E2E-001 affected the hidden and visible fixture cases before capture assertions.                      |
| PDF16 | Passed for documentation     | Manual print, save and inspection procedure below.                                                                                        |
| PDF17 | Passed                       | Findings, limitations, verification status and recommendations recorded.                                                                  |

## Verification commands

| Command                                                                                                                     | Exit | Observed result                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------- | ---: | ------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm typecheck`                                                                                                            |    0 | WXT prepare and strict TypeScript passed. The starting draft failed with missing Node types in the fixture/server TypeScript files.   |
| `pnpm lint`                                                                                                                 |    0 | Configured ESLint and Prettier checks passed.                                                                                         |
| `pnpm test`                                                                                                                 |    0 | 19 Vitest tests passed.                                                                                                               |
| `pnpm build`                                                                                                                |    0 | Production MV3, 340.26 kB across nine files. Manifest inspected.                                                                      |
| `pnpm exec eslint experiments/poc-05`                                                                                       |    0 | Explicit experiment lint.                                                                                                             |
| `pnpm exec prettier --check experiments/poc-05`                                                                             |    0 | Explicit experiment formatting.                                                                                                       |
| `pnpm exec playwright test --config experiments/poc-05/playwright.config.js`                                                |    0 | 3/3 passed in 22.1 s with zero retries. `POC05_PDF_EVIDENCE` set to the ignored inspection directory for this run.                    |
| `pnpm test:e2e`                                                                                                             |    1 | 15 passed, 2 failed in 3.1 m. Both E2E-001 cases timed out after 5 s finding the native popup at `tests/e2e/conversation.spec.js:96`. |
| `pnpm exec playwright test tests/e2e/conversation.spec.js --grep 'terminates missing and unknown captures with the source'` |    1 | Isolated rerun: 0 passed, 2 failed in 29.1 s. Both repeated the same popup-discovery timeout.                                         |
| `git diff --check` and `git diff --cached --check`                                                                          |    0 | Tracked diff and empty index passed; untracked experiment files passed explicit ESLint/Prettier checks.                               |

The production suite preserved the existing harness, timeouts and diagnostics. The earlier POC-04/07-02 conversation-page timeout did not recur in this run. Both runs failed before capture assertions. At the initial checkpoint, the changes were unstaged and uncommitted. The owner subsequently placed the baseline on the review branch at the commit recorded below. No previous one-time exception was used.

The evidence PDFs and rasters were deleted after inspection. To regenerate the local evidence, set `$env:POC05_PDF_EVIDENCE = Join-Path $PWD '.output/poc-05-evidence'` before the focused run. Use `pdfinfo <file.pdf>` to check pages and MediaBox and `pdftoppm -r 100 -png <file.pdf> <prefix>` to reproduce the detail review. The text check used bundled pypdf's `PdfReader` and `page.extract_text()`, joined in page order, with linewise oracle comparison and exact occurrence counts for numbered paragraphs.

## Manual Windows Chrome verification

1. From the repository root run `node experiments/poc-05/build-extension.mjs`. Use a dedicated local test profile in regular Chrome. Open `chrome://extensions/`, enable **Developer mode**, and choose **Load unpacked**. Select the printed `.output/poc-05-print` directory and copy the ID for **POC-05-01 Native Print**.
2. Replace `<extension-id>` in the builder's printed URLs. Start with `chrome-extension://<extension-id>/fidelity-A4-portrait-15.html`. Press **Ctrl+P**. Record the print preview opening separately from any save. Use **Save as PDF** and confirm paper size, orientation, scale and margins in the preview. Enable browser headers and footers to compare against the two owner baseline PDFs. For comparison with the headless run, disable them. Record background graphics and any setting Chrome overrides. Cancel once, then print again and save a synthetic PDF to a local scratch folder.
3. Reopen the saved file in Chrome. Record Chrome version and page count. Use **Ctrl+F** for `POC-05-01 Synthetic PDF Fidelity`, then select and copy `function keepWhitespace` to a local text editor. Inspect the fraction, radical, scripts, aligned equations, all 16 Unicode lines, nested/merged/wide cells, code, and raster image. In the mixed and text PDFs, search for `Section 12: Pagination Flow` and inspect a table continuation. Repeat with the printed A4 landscape, A3 and Letter URLs. Record differing page counts, clipping, glyphs, and selection or copy failures. In the test harness the expected counts were 3/4/2/4 for the fidelity variants and 7/10 for mixed/text. Regular Chrome settings and fonts may change pagination.
4. If the URL is rejected, check that the ID is for the experiment and that the selected directory contains its generated `manifest.json`. Reload the unpacked extension after regenerating it. If paper or margins differ, check the browser print settings and note the override. Remove the test extension and scratch outputs when done.

At the initial checkpoint, only development-time output was generated and inspected. The later owner baseline below records regular Chrome saves and independent review for two variants.

## Risks and decision

The POC-04/07 closure retains all eight open risks: original TeX unavailable in tested standard MathJax CHTML, MathJax SVG unverified, oversized MathJax rule at 16,176 px, production CSP/sanitization integration, font redistribution licensing, PDF math fidelity, DOCX/OMML, and E2E-001 plus the earlier unexplained first-run timeout. Those risks remain open. No font redistribution conclusion follows from OS font fallback.

The experiment establishes a measurable native-print reference for modest documents. Visual rendering and copied text need independent acceptance because a visually intact line can lose exact characters in extraction. Reconcile the regular Chrome evidence first. Use the same source and extraction checks for a separately authorized POC-05-02 and defer the production PDF decision to POC-05-03.

## Owner baseline · regular Windows Chrome

The owner generated and saved both synthetic A4 portrait PDFs from review commit `72e318c6eaff3f569ebab2098ece22b441aad329`. The independent review inspected all ten pages against the fixture and Unicode oracle. These are pre-correction outputs. The supplied PDFs remain outside Git.

| Fixture  | Pages |  Bytes |
| -------- | ----: | -----: |
| Fidelity |     3 | 306551 |
| Mixed    |     7 | 194102 |

Both are tagged, unencrypted PDF 1.4 documents. The producer is Skia/PDF m158 and the metadata reports Chrome 158.0.0.0 on Windows. Both include Chrome-generated headers and footers with the extension URL. Enable those headers and footers for a like-for-like manual comparison. The headless harness uses different browser and print settings.

The mixed document contained all 12 headings, all 36 numbered paragraphs exactly once in expected order, and all 24 expected table data rows. All 36 full paragraphs matched after accounting for line wrapping and layout whitespace. The review visually identified six code blocks, twelve equation blocks and two image instances. No obvious unexpected clipping or overlap appeared across the ten pages. The fidelity PDF contained valid hyperlink annotations. Representative math structures were visible, with compact nested terms and indices. The missing repeated table header was independently reproduced across mixed pages 5 and 6.

| Extractor      | Exact Unicode lines | Discrepancies                                                                                      |
| -------------- | ------------------: | -------------------------------------------------------------------------------------------------- |
| pypdf 5.9.0    |                8/16 | Telugu, Hindi, Sanskrit, Tamil, Arabic, mixed bidi, decomposed accent and heart variation selector |
| PyMuPDF 1.26.7 |               13/16 | Hindi, Sanskrit and mixed bidi                                                                     |

The review trimmed incidental boundary whitespace. Hindi and Sanskrit had missing or duplicated mappings depending on the extractor. Mixed bidirectional text showed ordering differences. PyMuPDF programmatic search found the English code identifier and final mixed section, and returned no exact Sanskrit match. Differences in the PDF representation and extraction implementations may both contribute. These results are not a regression comparison with the earlier 10/16 result, which used a different browser and extractor version. The source Unicode oracle remains untouched.

Regular Chrome viewer Ctrl+F, drag-selection, clipboard comparison, print cancellation and the remaining four variants still await independent verification.

## POC-05-01A · bounded corrections

Work began on a clean `review/poc-05-01` at `72e318c6eaff3f569ebab2098ece22b441aad329`, synchronized with its remote. Main remains at `ae4ea09431e480bceccdd90d3db7aa9ba564e437`.

- CR-01 retains KaTeX's 10 em rendering limit, 1,000-expansion cap and denying trust callback. The installed KaTeX uses an internal size cap with no notification. A comparison against an isolated, bounded 10.1 em probe detects changes to emitted MathML. A difference yields an inert, visible fallback with the exact original TeX. The probe is discarded. This detects observable output differences between the two caps. Effects hidden by rounding or the same serialized output can evade detection.
- CR-02 writes a per-variant `*.diagnostics.json` alongside the generated HTML and CSS. The report keeps UDM diagnostics and renderer diagnostics separate, with renderer entries keyed by affected source-block ID. The ordinary mixed and text variants should produce empty renderer diagnostic lists.
- CR-03 validates the operand counts for `mfrac`, `mroot`, `msup`, `msub` and `msubsup` in the existing restricted MathML tree. It rejects invalid token or table nesting. Unsafe or malformed source is retained inertly with a diagnostic.
- CR-04 preserves consecutive spaces and tabs in inline code using `white-space: break-spaces` and permits wrapping. The fixture now includes a tab and consecutive spaces in an inline-code run.
- CR-05 groups contiguous leading all-header rows into `thead`. It keeps body row headers in place. A span crossing the boundary keeps the original single row group and adds a diagnostic. Repeated print headers are presentation copies and do not add source blocks.

The correction stays inside the experiment and adds no dependencies, production code, fonts or privileges. CR-06 through CR-08 remain assigned to POC-05-01B. The Unicode and Letter-orphan findings remain open. No V1 acceptance gate is closed.

### Corrected Chromium outputs

The focused suite printed all six variants in the existing Chromium 159.0.8154.6 harness. Poppler 26.11.0 raster review covered all 32 pages at overview scale, with detailed checks on inline code and the section 9 continuation. Bundled pypdf 6.21.4 was used for one-off inspection. These results use the headless harness settings.

| Fixture                  | Page size (pt)   | Previous harness pages | Corrected pages | Corrected bytes |
| ------------------------ | ---------------- | ---------------------: | --------------: | --------------: |
| Fidelity A4 portrait     | 594.96 × 841.92  |                      3 |               3 |          226854 |
| Fidelity A4 landscape    | 841.92 × 594.96  |                      4 |               5 |          235597 |
| Fidelity A3 portrait     | 841.92 × 1191.12 |                      2 |               2 |          232645 |
| Fidelity Letter portrait | 612 × 792        |                      4 |               4 |          223233 |
| Mixed A4 portrait        | 594.96 × 841.92  |                      7 |               8 |           85781 |
| Text-heavy A4 portrait   | 594.96 × 841.92  |                     10 |              10 |           49582 |

The A4 portrait PDF visibly separates the inline spaces and tab stop. Its oversized TeX prints as a labeled fallback. The fidelity sidecars retain the original UDM warning and one renderer warning identifying `math-oversized-rule`. The mixed and text sidecars contain no renderer warnings.

Section 9 repeats its header across mixed pages 5 and 6, with rows 9.1–9.3 and 9.4–9.6 respectively. Section 12 also repeats its header across pages 7 and 8. All 24 mixed table data rows were recovered exactly once. All 36 mixed and 108 text-heavy paragraph markers remained present exactly once. The additional mixed page carries the tail of the section 12 table. The added fidelity diagnostic contributes to pagination changes. The final math-alphabet sample sits alone on the new landscape page, and the Letter tail now contains the heart and math-alphabet samples. No new obvious clipping or overlap appeared in the raster review. The remaining pagination changes are recorded for later layout work.

All 16 Unicode samples matched in the UDM and browser DOM. Corrected headless extraction with the same bundled pypdf matched 10/16 on each fidelity variant, with the same six differing IDs as the original headless run. Exact PDF inline whitespace and corrected regular Chrome output remain unverified.

### Corrective acceptance

| ID      | Result  | Evidence                                                                                                                              |
| ------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| PDF-A01 | Passed  | Exact oversized TeX survives validation and the fallback DOM attribute.                                                               |
| PDF-A02 | Passed  | The 1,000 em rule yields a printed fallback and one block warning. Both render passes are bounded.                                    |
| PDF-A03 | Passed  | Normal 2 em and exact-limit 10 em control rules render without warnings. The fidelity fixture still renders 14 supported equations.   |
| PDF-A04 | Passed  | Generated JSON contains original UDM diagnostics and the block-specific renderer warning. Other variants have no misleading warnings. |
| PDF-A05 | Passed  | Valid operands render. Missing, extra and improperly nested MathML operands fall back.                                                |
| PDF-A06 | Passed  | Existing hostile MathML, unsafe TeX and URL rejection tests passed.                                                                   |
| PDF-A07 | Passed  | Exact independent inline UDM/DOM check and computed CSS passed. PDF raster shows the spacing.                                         |
| PDF-A08 | Passed  | Table DOM preserves source order and spans, and keeps row headers in the body. Crossing spans get an explicit diagnostic.             |
| PDF-A09 | Passed  | Repeating table headers confirmed in the actual mixed PDF.                                                                            |
| PDF-A10 | Partial | All six PDFs regenerated. The landscape and mixed page counts increased, and the landscape output has a new trailing-page orphan.     |
| PDF-A11 | Passed  | No production, dependency, permission, CSP or architecture changes.                                                                   |
| PDF-A12 | Blocked | Full production E2E failed at the existing E2E-001 popup discovery gate.                                                              |
| PDF-A13 | Passed  | Baseline, corrected results and remaining risks documented.                                                                           |

### Corrective verification commands

| Command                                                                                                                     | Exit | Result                                                                                                                                            |
| --------------------------------------------------------------------------------------------------------------------------- | ---: | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm typecheck`                                                                                                            |    0 | WXT prepare and TypeScript passed.                                                                                                                |
| `pnpm lint`                                                                                                                 |    0 | Production lint and formatting passed.                                                                                                            |
| `pnpm test`                                                                                                                 |    0 | 19/19 unit tests passed.                                                                                                                          |
| `pnpm build`                                                                                                                |    0 | Production MV3, 340.26 kB, with only `activeTab` and `scripting`.                                                                                 |
| `pnpm exec eslint experiments/poc-05`                                                                                       |    0 | Focused lint passed.                                                                                                                              |
| `pnpm exec prettier --check experiments/poc-05`                                                                             |    0 | Focused formatting passed.                                                                                                                        |
| `pnpm exec playwright test --config experiments/poc-05/playwright.config.js`                                                |    0 | 5/5 passed in 25.1 s.                                                                                                                             |
| `pnpm test:e2e`                                                                                                             |    1 | 15 passed, 2 failed in 2.5 m. Both E2E-001 cases exceeded 5 s finding the popup at `tests/e2e/conversation.spec.js:96` before capture assertions. |
| `pnpm exec playwright test tests/e2e/conversation.spec.js --grep 'terminates missing and unknown captures with the source'` |    1 | Single isolated rerun, 0 passed and 2 failed in 27.8 s. Both repeated the popup timeout.                                                          |
| `git diff --check` and `git diff --cached --check`                                                                          |    0 | Working diff and empty index passed.                                                                                                              |

The earlier unexplained conversation-page timeout did not recur. The harness and timeouts were preserved. Both published branches remain at their starting commits. No commit, push or prior gate exception was used for POC-05-01A.

### Owner retest

Regenerate the unpacked experiment using `node experiments/poc-05/build-extension.mjs`, reload it in regular Chrome, and use its printed A4 portrait fidelity and mixed URLs. Match the baseline browser headers and footers setting. Check the printed oversized-rule fallback and inline spacing, and verify that each continued table repeats the heading. Record actual pagination and any new clipping. Still pending are Ctrl+F, drag-selection, clipboard comparison, print cancellation, and the remaining four variants in regular Chrome. The existing headless evidence can be regenerated with `POC05_PDF_EVIDENCE` as described above. The corrected inspection PDFs and rasters were removed after review.

## POC-05-01B · 2026-12-04

The owner authorized CR-06–08 and controlled deferral under ADR 033. The earlier investigations reproduced popup discovery and visibility failures without determining their cause. The latest manual-task automated control failed both cases before capture-result assertions. Interactive M1/M2 saved reports matched the unchanged 11-message oracle. M3 was owner-reported with 12 IDs in order, unknown coverage and reported restored scroll. M4 was owner-cancelled before execution. Document visibility and independent scroll restoration remain unverified. E2E-001 and E2E-002 remain unresolved blocking work, with no regression waiver.

### Repeatable headless extraction and image evidence

Generate six synthetic PDFs with the existing Playwright print test, then run the comparison using an existing Python interpreter with pypdf. For this run the workspace-bundled interpreter supplied pypdf 6.21.4. No project dependency was added.

```powershell
$env:POC05_PDF_EVIDENCE = Join-Path $PWD '.output/poc-05-evidence'
pnpm exec playwright test --config experiments/poc-05/playwright.config.js
& $bundledPython -X utf8 experiments/poc-05/compare-pdf.py $env:POC05_PDF_EVIDENCE
```

The JSON report separates exact Unicode and code from layout-aware semantic comparisons, lists code points for differences, and reports order, missing and duplicated markers, full paragraph and row text checks, and direct PDF image draws. It uses the full 16-entry POC-04/07 oracle, including mixed bidi. The supplied independent review used 15 established entries while mixed bidi reconciliation was pending. Its counts are kept separate from the full oracle and from the different browser/extractor combination.

| Headless variant         | Pages | Exact Unicode | Semantic or image evidence                                                                     |
| ------------------------ | ----: | ------------: | ---------------------------------------------------------------------------------------------- |
| Fidelity A4 portrait     |     3 |         10/16 | Chart on page 2                                                                                |
| Fidelity A4 landscape    |     5 |         10/16 | Chart on page 2                                                                                |
| Fidelity A3 portrait     |     2 |         10/16 | Chart on page 1                                                                                |
| Fidelity Letter portrait |     4 |         10/16 | Chart on page 2                                                                                |
| Mixed A4 portrait        |     8 |             — | 12 headings, 36 paragraphs, 24 rows, correct order and no duplicates. Charts on pages 3 and 6. |
| Text-heavy A4 portrait   |    10 |             — | 12 headings and 108 paragraphs in order, with no duplicates.                                   |

Hindi, Sanskrit, Arabic, mixed bidi, decomposed accent and variation selector differed on all four fidelity variants. The inline tab extracted as a space, and the preformatted block lost its leading tab on the return line. All six mixed code blocks matched the compared visible lines. The semantic comparison rejoins the known break-after wrap and collapses layout whitespace separately. No Unicode normalization is performed. PDF text extraction fidelity remains open.

The 320 × 240 chart replaced the 1 × 1 placeholder through the existing local asset mechanism. The DOM checks inspect decode, intrinsic and declared dimensions, aspect ratio, source/reference, caption and placement order. PDF object analysis found six expected draws including both mixed repeats. Visual review of all six image-bearing page rasters found intact edges, correctly oriented asymmetric marks and ascending bars, consistent aspect ratio, and associated captions. This was headless evidence. The known landscape orphan and Letter tail remain outside this layout correction.

Boundary tests exercise 59,999/60,000/60,001 counted JSON nodes, depths 119/120/121, and 799,999/800,000/800,001 UTF-16 code units in nested fixture data. Existing limits and the strict global source-order and ID rules remain in force. Structural validation errors now identify duplicate IDs or non-monotonic order. The focused suite passed 7/7, including the previous CR-01–05 checks and generated diagnostic sidecar assertions.

### Regular Windows Chrome evidence and open gates

On December 4 the owner reported PDF search, clipboard fidelity and print cancellation passed. The corrected fidelity portrait, mixed and fidelity landscape PDFs contained 3, 8 and 5 pages. The supplied independent review visually examined all 16 pages, recovered all 12 headings, 36 ordered paragraphs and 24 rows, and saw repeated headers on mixed pages 6 and 8. The oversized rule remained visible in fallback, malformed/unavailable sources remained distinct and inline spacing was visually retained. The landscape trailing-page orphan remained. Independently reported extraction counts were 13/15 with PyMuPDF 1.26.7 and 8/15 with pypdf 5.9.0 in both fidelity orientations, with mixed bidi reconciliation pending. The owner’s clipboard result does not change those extractor observations.

The regular Chrome PDFs and their sidecars were not re-inspected in this task. Automated headless sidecars were verified separately. Corrected regular Chrome A3, Letter and text-heavy output remain unverified. **PDF-A10 Partial, PDF-A12 Blocked.** No V1 release gate is closed.

### Local verification

Typecheck, production lint, Vitest (19/19), the production build, experiment ESLint and the focused print suite (7/7) passed. The extraction procedure completed for all six PDFs. The first experiment format check flagged this results document and passed after formatting.

The unchanged production E2E suite returned **15 passed, 2 failed** in 3.3 minutes (exit 1). Both E2E-001 cases timed out at `conversation.spec.js:96` before capture assertions. The E2E-002 toolbar-reopen case passed on this run and remains unresolved. No new production E2E failure was observed. The checkpoint remains local and uncommitted.

The saved manual reports and logs were preserved. The verified task-owned fixture server and remaining isolated browser were closed. The accidental `G:/-report.txt` clipboard artifact was identified and left in place.

## POC-05-02 Phase B · Bounded direct PDF feasibility

The owner approved exact development pins PDFKit 0.21.0 and fontkit 3.0.0 for this isolated comparison (ADR 034). Both pins and their lock entries were already present at entry. The package and lockfile diff contained only the approved dependency graph. Both PDFKit and the direct fontkit probe resolve the same installed package. The project audit returned zero advisories for 296 dependencies. The experiment dependency notices are retained in the local Phase B archive. No dependency or font was acquired during this run.

The isolated MV3 extension uses PDFKit's browser entry through the project's existing Vite toolchain. It validates the existing synthetic fidelity UDM and uses the original Unicode oracle without normalization. Both buttons generated and downloaded PDF bytes locally without using print. Playwright saved the browser downloads and verified the permissionless manifest, strict CSP, local extension-only requests, PDF signatures and ToUnicode presence. pypdf independently recovered the smoke title exactly. The bundled font is the runtime's DejaVu Sans 2.37, with its embedded redistribution license copied into the isolated output. Missing glyph coverage is visible in the PDF, with original text and missing code points retained in diagnostic output.

The first probe exposed horizontal cursor accumulation and clipped rows. The single corrective iteration restored ordinary PDFKit line layout. PDFium visual inspection confirmed all 16 rows then fit the A4 page with a 15 mm margin. The source remained unmodified. Two per-mode generations were measured. These small observations include loading and parsing the local font and are not a throughput benchmark.

| Metric                       | Native-print reference                                                        | Direct probe                                                                                                                                                |
| ---------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local PDF save               | Chrome print workflow                                                         | Browser download event and saved file, no print invocation                                                                                                  |
| Exact Unicode, pypdf 6.21.4  | 10/16 per full fidelity variant                                               | 6/16, A4 portrait diagnostic subset                                                                                                                         |
| Unicode detail               | Six observed discrepancies                                                    | Nine samples lacked font coverage. Decomposed U+0065 U+0301 extracted as U+00E9 despite glyph coverage. Arabic and the mixed-bidi sample extracted exactly. |
| A4 dimensions and pagination | Full fidelity 3 pages, six variants 3/5/2/4/8/10                              | 595.28 × 841.89 pt, one diagnostic page. Not comparable for full-fixture pagination.                                                                        |
| Structured content           | Mixed 36/36 paragraphs, text-heavy 108/108, mixed 24/24 rows, 6/6 image draws | Not executed. Tables, images, captions, code whitespace, math layout/fallback and full-fixture source order are unverified.                                 |
| Size and duration            | Existing six-variant evidence in this ledger                                  | Smoke 6,681 bytes at 185.4 and 643.6 ms. Unicode 14,500 bytes at 90.6 ms and 14,403 bytes at 112.0 ms.                                                      |
| App footprint                | Existing native-print experiment                                              | Corrected JS chunk 686,672 bytes, about 263.41 kB gzip. Font 757,076 bytes. Peak memory unmeasured.                                                         |

The other five direct variants were not executed. The single-font proof does not establish Indic/CJK shaping behavior. Remaining unsupported samples include emoji ZWJ and the mathematical alphabet probe. Improving coverage would require separately approved font acquisition or verified local alternatives. Mixed-direction paragraph layout, exact code-whitespace preservation and general math/table pagination were outside the bounded prototype.

Historical replay commands follow for an extracted Phase B archive, outside the active repository. Set the first variable to the verified local runtime font and use an empty, task-owned evidence folder.

```powershell
$env:POC05_DIRECT_FONT = Join-Path $runtime 'native/poppler/Library/share/fonts/DejaVuSans.ttf'
$env:POC05_DIRECT_EVIDENCE = $evidence
node experiments/poc-05/direct/build.mjs
pnpm exec playwright test --config experiments/poc-05/direct/playwright.config.js --output "$evidence/playwright"
& $bundledPython -X utf8 experiments/poc-05/direct/extract.py $evidence
```

**Feasibility decision:** The browser-only download path is viable. Adoption is not supported by the current fidelity evidence. Stop at the Unicode gate, keep native print as the reference, and leave any production architecture decision to the owner. E2E-001/002 remain deferred and unresolved, PDF-A10 Partial, PDF-A12 Blocked, and POC-05-01A final acceptance pending.

Verification passed typecheck, lint, experiment ESLint and formatting, 19 unit tests, the production build, both focused direct-test invocations after their respective builds, and the 7-test native-print regression. Visual review caught the initial direct clipping despite the download test passing. The corrected raster and extraction were inspected separately. The nine-file production bundle hash matches the prior verified reference. No full production E2E invocation was made after the early feasibility stop. The original DIRECT-01–14 definitions were unavailable in the repository and supplied briefs, so per-ID acceptance remains unverified.

## POC-05-03 · Architecture closure · 2026-12-04

The owner selected validated UDM → safe reconstructed HTML → isolated local print preview → Chrome print dialog → user-confirmed PDF save as the primary V1 path in ADR 035. This refines ADR 009 while retaining ADR 008. Direct PDF and hybrid rendering remain deferred. Browser-only download worked, but neither layout parity nor broader source fidelity was established for the direct candidate.

| Metric                 | Native print                                                                             | Direct A4 probe                         |
| ---------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------- |
| Exact Unicode          | 10/16 per fidelity variant                                                               | 6/16                                    |
| Ordinary text          | Extractable                                                                              | Smoke title exact                       |
| Save                   | Print dialog and separate save                                                           | Browser download                        |
| Structured content     | Six variants, 36/36 mixed and 108/108 text-heavy paragraphs, 24/24 rows, 6/6 image draws | Unexecuted                              |
| Browser chunk and font | Not applicable to direct renderer                                                        | 686,672 bytes JS and 757,076 bytes font |
| Peak memory            | Unmeasured                                                                               | Unmeasured                              |

Nine direct samples lacked coverage in the selected DejaVu Sans font. Decomposed accent extracted as U+00E9. Arabic and mixed bidi extracted exactly. These are bounded probe findings and do not establish PDFKit's capability with other fonts or layouts.

### Reconciled Phase B criteria

| ID        | Status  | Evidence                                                                                                                                                                                                    |
| --------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DIRECT-01 | Pass    | Phase A recovery verified and all 24 modified/new files checkpointed before closure.                                                                                                                        |
| DIRECT-02 | Partial | Resolved versions, font identity, embedding, package metadata and audit assessed. Brotli decoder notices and missing top-level Brotli/DFA license files still require reconciliation before redistribution. |
| DIRECT-03 | Partial | Exact approved pins were present at entry. Phase B made no additional install. The original install timing relative to approval is unverified.                                                              |
| DIRECT-04 | Pass    | Permissionless MV3 browser page generated PDF bytes.                                                                                                                                                        |
| DIRECT-05 | Pass    | Validated existing synthetic UDM and unchanged 16-sample oracle.                                                                                                                                            |
| DIRECT-06 | Partial | pypdf measured exact Unicode and smoke text. Full semantic and structured coverage unexecuted.                                                                                                              |
| DIRECT-07 | Partial | A4 dimensions, visual rows and cursor correction examined. Math, tables, image placement and full pagination unexecuted.                                                                                    |
| DIRECT-08 | Pass    | Actual browser download saved nonempty valid PDFs without invoking print.                                                                                                                                   |
| DIRECT-09 | Partial | Strict CSP, extension-only requests, notices, bundle and font sizes and bounded timing recorded. Peak memory and license-notice reconciliation remain open.                                                 |
| DIRECT-10 | Pass    | Native-print reference preserved and focused native regression passed.                                                                                                                                      |
| DIRECT-11 | Pass    | Relevant Phase B checks, direct and native focused suites and extraction recorded. Full production E2E was not executed after the early stop.                                                               |
| DIRECT-12 | Pass    | Regression and V1 release gates retained.                                                                                                                                                                   |
| DIRECT-13 | Pass    | One candidate, one layout correction, two generations per tested mode and early stop before structured work.                                                                                                |
| DIRECT-14 | Pass    | Bounded direct feasibility result did not qualify for V1. ADR 035 records the owner decision.                                                                                                               |

The local archive named poc-05-02-phase-b.zip preserves the exact Phase B dependency manifest and lockfile, source and tests, oracles, extraction code, evidence, notices and replay instructions. Its SHA-256 is 8bc1369cdc1fe8fce3c521e1d0f7d6242fdbb3e74bb830fb7a7ca69817b88d3e. All 40 payloads matched the archive checksum manifest. The verified font identity and local retrieval procedure are included without a font binary. Keep the archive local until the notice findings are resolved. Archive integrity was verified without generating new direct PDFs.

The active project no longer needs the direct experiment dependencies. Native-print implementation and assertions are retained. PDF-A10 remains Partial, PDF-A12 Blocked, POC-05-01A final acceptance pending, and E2E-001/002 deferred and unresolved. Exact Unicode and whitespace, landscape and Letter tails, regular Chrome variants and sidecars, mathematics and font licensing, large-document performance and privacy validation remain open. All V1 release gates remain in force.

### POC-05-03 local verification

The active manifest and pnpm lockfile match the committed Git content after removal. No PDFKit or fontkit entry remains in the active graph or license inventory. The active pnpm audit reported zero advisories across 284 dependencies. Typecheck, lint, Vitest (19/19), production build, focused native print (7/7), experiment ESLint and Prettier, and Git diff checks passed. All nine production bundle file hashes match the previous verified reference, including the manifest and existing permissions. No direct PDF generation, full production E2E, reopened diagnostics, benchmarks or owner-assisted Chrome checks were performed. The regression gate remains blocked and no commit or push was made.
