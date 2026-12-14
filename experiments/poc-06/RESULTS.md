# POC-06B DOCX and native mathematics feasibility

The owner approved docx 9.16.2 as an exact dev-only pin for this isolated experiment. No runtime dependency, production exporter, new Chrome permission, or alternate PDF architecture was introduced. See [ADR 036](../../docs/ARCHITECTURE_DECISIONS.md#owner-decisions-2026-12-04) and [experiment dependency notices](THIRD-PARTY-NOTICES.md).

## Reproduce

On the approved local toolchain, run the commands below from the repository root. Set the evidence directory to a task-owned local location and use the workspace-bundled Python for the verification script.

```powershell
$env:POC06_EVIDENCE = $evidence
node experiments/poc-06/build.mjs
pnpm exec playwright test --config experiments/poc-06/playwright.config.js --output "$evidence/playwright"
& $bundledPython -X utf8 experiments/poc-06/verify.py "$evidence/poc-06b-synthetic.docx"
```

The standalone MV3 page uses the browser Blob API against a validated synthetic subset of the existing PDF experiment UDM, plus the unchanged math and multilingual oracles. The prototype uses only a local PNG, pure browser document construction, strict CSP and a user-triggered Blob download. The generated document is a feasibility artifact rather than a general UDM exporter.

## Observed evidence

- Browser test passed 1/1 on bundled Chromium 159.0.8154.6. It observed the real local download and extension-only requests. The manifest has no permissions, host permissions, or background entry.
- The generated DOCX was 15,091 bytes, with 22 ZIP entries. One observed generation took 218.1 ms on Node.js 26.8.1 and pnpm 12.6.0 build tooling. This is browser generation timing from a single synthetic fixture. Peak memory was not measured. The isolated JavaScript chunk was 391,676 bytes. The existing chart was 1,500 bytes.
- The independent verifier recovered all 16 Unicode sequences exactly, including mixed bidi, decomposed characters, and emoji sequences. It verified exact inline and block code whitespace, nested native lists, nested/merged tables, one repeating header, the embedded 320 × 240 image and caption, A4 portrait with explicit margins, header/footer parts, TOC and PAGE fields, and restricted relationship targets. The package contains no macros, executable attachments, external template or linked media.
- The 17-case math oracle yielded 12 native OMML cases. The other five have explicit dispositions for an unsupported TeX command, malformed TeX, malformed MathML, missing source, and rejected active markup. The valid MathML fraction used a deliberately narrow parser. Original sources remain as inert visible text and in diagnostics. No verified visual equation image was available for the invalid, unavailable or unsupported cases.
- Structural success does not establish how Word renders or edits the result. The bundled rasterizer reported that LibreOffice was unavailable. Microsoft Word 16.0.19127.20936 was located. Actual Word open/edit/refresh/save/reopen and visual QA remain pending in one owner session. LibreOffice interoperability was not executed.

## Acceptance status

| Criterion | Status              | Evidence                                                                                                                                                                                      |
| --------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-08     | Partial             | Recognized OMML structure and diagnosed exceptions verified. Native Word equation editing, display layout and any visual fallback still need evidence.                                        |
| AC-12     | Partial             | Local download, ZIP/XML, native text/table elements, exact source text and safe relationships verified. Word open without repair and editability pending.                                     |
| AC-15     | Partial             | A4 portrait, margins, headers/footers and fields verified structurally. Actual layout, field refresh and viewer behavior pending. Other orientations and themes are outside this fixture.     |
| AC-20     | Experiment evidence | Exact dependency and lockfile reviewed, all five packages declare MIT, audit found no advisories, and browser bundle size measured. Production adoption and release license gate remain open. |

## Word review

Open a copy of the generated document in installed Microsoft Word. Record any repair or corruption prompts. Edit an ordinary paragraph, one merged-table cell, and a native fraction or matrix using Word's equation tools. Update the entire TOC, confirm the PAGE field and header/footer, and visually inspect the Unicode/RTL lines, code, chart and captions. Save the copy and reopen it. Record Word's version and what passed or failed. Keep the generated original for comparison.

## Local verification and preservation

The exact-pin install completed with lifecycle scripts disabled. pnpm audit returned zero advisories across the 289-package graph. Typecheck, production lint, Vitest (19/19), production build, experiment ESLint/Prettier, and Git diff checks passed. All nine production bundle file hashes still match the verified POC-05-03 baseline, including the manifest and its permissions. The full production E2E gate was not rerun and remains blocked. No commit or push occurred.

## Administrative closure — 2026-12-04

The product owner approved closing POC-06 with documented limitations and retaining `docx@9.16.2` as the experimental dependency and preferred DOCX production candidate (not a fully qualified production library).

Preserved evidence:
- Local browser-only DOCX download under strict CSP.
- 16/16 exact Unicode samples and exact code whitespace.
- Native tables, lists, images, and document fields.
- Twelve native mathematical cases and five diagnosed exceptions.

Retained open defects and verification gaps (incorporating independent LibreOffice interoperability observations; actual Microsoft Word opening, rendering, and native editability remain unverified):
- **DOCX-01:** Aligned-equation rendering defect.
- **DOCX-02:** Missing verified visual mathematics fallbacks.
- **DOCX-03:** TOC refresh verification outstanding.
- **DOCX-04:** Mathematical content/source pagination separation.

`AC-08`, `AC-12`, and `AC-15` remain **Partial**. No DOCX feasibility tests were rerun for this administrative closure.
