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

The production suite preserved the existing harness, timeouts and diagnostics. The earlier POC-04/07-02 conversation-page timeout did not recur in this run. Both runs failed before capture assertions. The changes remain unstaged and uncommitted. Local HEAD and the approved remote remain at the closure commit. No previous one-time exception was used.

The evidence PDFs and rasters were deleted after inspection. To regenerate the local evidence, set `$env:POC05_PDF_EVIDENCE = Join-Path $PWD '.output/poc-05-evidence'` before the focused run. Use `pdfinfo <file.pdf>` to check pages and MediaBox and `pdftoppm -r 100 -png <file.pdf> <prefix>` to reproduce the detail review. The text check used bundled pypdf's `PdfReader` and `page.extract_text()`, joined in page order, with linewise oracle comparison and exact occurrence counts for numbered paragraphs.

## Manual Windows Chrome verification

1. From the repository root run `node experiments/poc-05/build-extension.mjs`. Use a dedicated local test profile in regular Chrome. Open `chrome://extensions/`, enable **Developer mode**, and choose **Load unpacked**. Select the printed `.output/poc-05-print` directory and copy the ID for **POC-05-01 Native Print**.
2. Replace `<extension-id>` in the builder's printed URLs. Start with `chrome-extension://<extension-id>/fidelity-A4-portrait-15.html`. Press **Ctrl+P**. Record the print preview opening separately from any save. Use **Save as PDF** and confirm paper size, orientation, scale and margins in the preview. Turn off browser headers/footers, enable background graphics for comparison and record any settings Chrome overrides. Cancel once, then print again and save a synthetic PDF to a local scratch folder.
3. Reopen the saved file in Chrome. Record Chrome version and page count. Use **Ctrl+F** for `POC-05-01 Synthetic PDF Fidelity`, then select and copy `function keepWhitespace` to a local text editor. Inspect the fraction, radical, scripts, aligned equations, all 16 Unicode lines, nested/merged/wide cells, code, and raster image. In the mixed and text PDFs, search for `Section 12: Pagination Flow` and inspect a table continuation. Repeat with the printed A4 landscape, A3 and Letter URLs. Record differing page counts, clipping, glyphs, and selection or copy failures. In the test harness the expected counts were 3/4/2/4 for the fidelity variants and 7/10 for mixed/text. Regular Chrome settings and fonts may change pagination.
4. If the URL is rejected, check that the ID is for the experiment and that the selected directory contains its generated `manifest.json`. Reload the unpacked extension after regenerating it. If paper or margins differ, check the browser print settings and note the override. Remove the test extension and scratch outputs when done.

Development-time PDF generated and inspected. Regular Windows Chrome print requested, preview opened, manually saved and saved output verified remain four separate unexecuted statuses. Owner verification is pending.

## Risks and decision

The POC-04/07 closure retains all eight open risks: original TeX unavailable in tested standard MathJax CHTML, MathJax SVG unverified, oversized MathJax rule at 16,176 px, production CSP/sanitization integration, font redistribution licensing, PDF math fidelity, DOCX/OMML, and E2E-001 plus the earlier unexplained first-run timeout. Those risks remain open. No font redistribution conclusion follows from OS font fallback.

The experiment establishes a measurable native-print reference for modest documents. Visual rendering and copied text need independent acceptance because a visually intact line can lose exact characters in extraction. Reconcile the regular Chrome evidence first. Use the same source and extraction checks for a separately authorized POC-05-02 and defer the production PDF decision to POC-05-03.
