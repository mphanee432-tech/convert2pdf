# Testing strategy

Status: planned coverage with executed milestones tracked in PROJECT_STATUS.md and experiment results. All fixtures use synthetic or explicitly approved sanitized material. Private browser profiles and conversations stay outside Git.

## Test layers
Vitest unit tests for pure schema/serializer/ordering/diagnostics; integration DOM→UDM→export; Playwright end-to-end in bundled Chromium persistent isolated profile; manual Windows Chrome action, print dialog and downloads; security, visual regression and performance fixtures. Actual Word manual checks required before asserting native Word editability. LibreOffice may test interoperability but cannot prove Word behavior. Playwright documentation: https://playwright.dev/docs/chrome-extensions.

| Fixture ID | Input and oracle |
|---|---|
| FX-01 | Static HTML with rich formatting, code, lists, links, table; expected semantic blocks and exact UTF-8/code |
| FX-02 | ChatGPT-like conversation with known IDs/roles/order and active branch; exclude sidebar/buttons/thinking |
| FX-03 | Virtualized list recycling DOM nodes; authoritative ordered IDs, repeated text, overlap anchors |
| FX-04 | Infinite/nested scroll and lazy assets; bounded stop, explicit incomplete/unknown coverage |
| FX-05 | Simulated streaming; delayed completion, timeout, source mutation, cancel and scroll restore |
| FX-06 | Safe expand plus destructive control traps; only allowlisted expansion performed |
| FX-07 | Inline/block LaTeX, MathML, KaTeX, MathJax, fractions, matrices, accents, integrals, aligned/cases, malformed macros; exact source and structural math oracle |
| FX-08 | English, Telugu, Hindi, Sanskrit, Tamil, Arabic, mixed RTL/LTR, Chinese, Japanese, Korean, Greek, emoji ZWJ, combining accents, variation selectors, mathematical alphabets; codepoint and visual oracle |
| FX-09 | Merged/nested/wide tables and wide code; all cells/lines preserved; visual no clipping |
| FX-10 | Planned IMG-01–18 fixtures cover raster formats and transparency, SVG safety, responsive/CSS/data/Blob images, generated and lazy-loaded images, charts/canvas/widgets, authorized and denied assets, animation/WebGL static fallback, accessible frame/shadow DOM, large images, math fallbacks and unavailable-content diagnostics. Assert order, captions, alt text, genuine repetitions, aspect ratio and bounded local handling. |
| FX-11 | Hostile HTML/SVG, unsafe URLs, malformed messages/ZIP names; no script execution, traversal or unintended network |
| FX-12 | Worker restart, popup closure, tab close/navigation, cancel, storage quota, expiry and re-export |
| FX-13 | 100/500/1000 actual PDF-page benchmark fixtures and equivalent source for all exporters |

## Assertions
Compare semantic output to independent fixture truth, not solely to serializer snapshots. Validate source order and counts, exact codepoints, source math, table spans, links/asset references. Inspect Markdown AST, ZIP entries, DOCX XML including OMML, PDF text extraction and visual pages. For native print, record manual save and inspect actual file; page.pdf in test harness does not prove automatic browser-extension export. Verify cancellation and cleanup after failure. Preserve expected outputs in regression fixtures only after review.

## Performance protocol
Generate text-heavy, mixed math/table and image-heavy corpora with deterministic seeds. Record hardware/RAM, OS/Chrome, versions, message/block counts, equation counts, asset sizes, actual PDF page counts, elapsed capture/export, peak memory measurement method, temp disk, output size, cancellation latency and warnings. Separate per-format results; no inference from a smaller fixture. Measure at 100, 500, 1000 pages, note resource limits and segmentation outcomes. Numeric memory/time budgets remain to be chosen from baseline evidence and owner review; do not present fabricated results.

## Change-based verification

For subsequent tasks, classify the change before implementation based on its actual runtime impact. Use the stricter category when uncertain.

| Category | Required verification |
| --- | --- |
| Isolated components | Typecheck, lint, unit tests, integration tests, production build, and relevant E2E tests where applicable. |
| Integrated functionality | All checks, including full E2E. |
| Milestone closure | All checks, full E2E, applicable acceptance criteria, and required manual verification. |

Record failed required checks and never retrospectively exclude them to claim success. Existing security, privacy, fidelity, and release gates continue to apply (ADR 043).

## Commands and evidence
Configure `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm test:e2e`, `pnpm build` in foundation. Later add manifest/privacy/license checks. CI if repository hosting approved, synthetic data only. Log exact commands, exit status, counts, fixture versions, manual checks and unexecuted checks in status/experiment report. No skipping failing tests to claim completion.
