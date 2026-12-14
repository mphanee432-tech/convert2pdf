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

## Native toolbar timing cases

The hidden- and visible-source cases exercise the installed action and genuine Chromium document visibility with normal timer scheduling. A successful `Extensions.triggerAction` response can precede popup materialization. Check actual popup target readiness, and verify renderer visibility independently of target focus and tab-strip selection. The M2-08D2 resize probe loaded the same pending popup target, but both documents then reported visible even though only one was active. A native minimize request did not recover the expected document states. Preserve both visibility assertions and record the failed focused cases. The combined D1/D2 verification requires three consecutive focused passes, followed by the ADR 043 suite. Keep the 1,024 MiB browser RAM preflight and run build and browser commands sequentially.


## Commands and evidence
Configure `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm test:e2e`, `pnpm build` in foundation. Later add manifest/privacy/license checks. CI if repository hosting approved, synthetic data only. Log exact commands, exit status, counts, fixture versions, manual checks and unexecuted checks in status/experiment report. No skipping failing tests to claim completion.

M2-08D-FIX regression additions cover acknowledged semantic continuity vs. visual occurrence descriptors (SVG attribute/ID drift, responsive `srcset`, genuine post-acknowledgment image/`alt`/text replacement, zero extra asset-budget consumption), `capture:progress` heartbeat validation (active vs. unauthorized/stale/terminal), and tab-switch/popup-close lifecycle with action badge state (`...`, `OK`, `!`, cleared) and cross-tab popup rehydration.

M2-08D-ST-FIX regression additions verify `63,144 px` tall 9-message bottom-start completion within the original `300`-step budget (`phaseASteps <= 12`), fractional `1.6 px` bottom-clamp edge convergence (`noProgressCount === 0`), mid-page obstruction rejection (`5` consecutive no-progress attempts → `step-limit`, `edgeReached === false`), >300-step workload completion under the expanded `3,000`-step / `900 s` ceilings (ADR 048), and explicit `time-limit` termination without deadline reset.

M2-08D-ST-FIX3 regression additions cover `FIX3-AC-01–FIX3-AC-14`: 4-to-7 delayed prepend (`P2`) and 4-to-7 interior materialization (`P3`) with `0` pre-materialization acknowledgments, 6-message initial window confirmation, ambiguous unacknowledged order-reversal rejection, event-driven genuine post-acknowledgment conflict rejection, short 1/2/4-message finalization, retained-tail SVG + KaTeX fidelity, cancellation during deferred acknowledgment and during gap recovery with SW/IndexedDB cleanup, incomplete `window-gap` with retained asset exclusion, and installed-extension E2E explicit partial-export confirmation (`Download partial export anyway`).
