# Engineering guardrails — GPT to PDF

Version 1.0 | Applies to V1 and all feasibility prototypes unless explicitly scoped otherwise.

This document supplements the root `AGENTS.md`. It records implementation invariants and proposed enforcement mechanisms, not evidence of completed implementation. MUST denotes a required invariant; SHOULD denotes a default engineering practice. Any exception to a required invariant needs explicit owner approval and an architecture decision record (ADR).

## G01 — Product scope and change control

MUST build a standalone local Chrome extension, specialized for ChatGPT and best-effort for generic sites. No remote conversion backend; a future optional local companion is outside V1. The completed exporter order is Markdown, PDF, DOCX, with early feasibility tests for all three.

V1 includes: whole page/conversation, main content, selected text and individual messages; clean and best-effort original appearance (semantic only where Markdown cannot express styling); safe bounded scrolling and expansion; streaming detection and bounded wait; progress, cancellation and scroll restoration; automatic/custom filenames; export all formats from one capture; A4/A3/Letter, orientation, margins, fonts, page numbers, headers/footers, TOC and light/dark themes where format permits; ChatGPT roles, title, order, accessible timestamps, citations and visible images; preview, manual JSON export, session re-export, diagnostics/report download; toolbar popup, settings and full-page preview; strict mode and user-approved segmentation. Support broad Indian, CJK and right-to-left language testing; preserve accessible widget data and static appearance where feasible. Online and bundled Markdown assets are supported.

V1 excludes: pause/resume UI, permanent capture library, title pages, custom watermarks/branding/CSS/templates, visible thinking summaries, alternative branches, attached-file downloading, post-capture content deletion/reordering/editing, source HTML export, batch export, side panel, keyboard shortcuts, context menu, injected ChatGPT export button, OCR, video/audio conversion, live widget execution, mobile/other browser/desktop apps, accounts, cloud sync, payment processing, telemetry, scheduled crawling and AI rewriting. Internal checkpoints are not a pause/resume feature.

MUST NOT broaden this scope silently. Report a feasibility limitation without substituting an unapproved feature. Distribution and monetization remain undecided. Keep third-party notices and do not choose a distribution license on the owner's behalf.

## G02 — Architecture and dependency direction

- UDM is versioned, with ordered typed blocks, nested inline nodes, provenance, styles, structured math, separate assets and diagnostics. Use runtime validation at external/message/storage boundaries.
- Adapter → capture/extraction → UDM → validation/formatting → exporters. Core types, serializers and semantic transformations MUST be browser-independent where practical. Chrome, DOM and filesystem integrations belong at boundaries; no site-specific selectors in exporters. Avoid cyclic dependencies.
- PDF, DOCX and Markdown MUST consume the same immutable capture snapshot for an export-all request. Do not use Markdown as the sole intermediate representation.
- Keep schema migrations explicit, reversible where practical and covered by tests. Reject incompatible schema versions with actionable diagnostics.
- Popup is a UI only; service worker coordinates resumable state, not sole ownership of documents. Use a dedicated extension processing page/workers for suitable heavy work. Extension-origin IndexedDB holds temporary chunks/assets; content script communicates via validated messages.

## G03 — Privacy and data lifecycle

- Never upload captured text, assets, URLs containing private data, source HTML or reports to conversion services, analytics, AI tools, external logs, cloud storage or CI. No accounts, API keys or telemetry needed by the extension.
- Retrieve only authorized source resources when necessary for the user-initiated export. Constrain scheme, origin, redirects, response type and size; do not attach extracted credentials or arbitrary captured data to requests. Avoid automatic remote resource loading in previews. Never fetch arbitrary links embedded in content as a conversion side effect.
- Avoid persisting private source URLs, tokens or signed parameters unnecessarily. Diagnostics use IDs and counts by default, not content. Warn that manually exported JSON and reports can contain private metadata; never upload them automatically.
- Capture assets/chunks/checkpoints are session-local. End/cancel purges session data; expired/abandoned sessions are cleaned on activation/startup and scheduled cleanup if implemented. Proposed abandoned-session maximum inactivity: 24 hours, subject to validation. Do not promise exact wall-clock cleanup while Chrome is closed or extension inactive; clean at next opportunity. Failed jobs clean up unless the owner explicitly retains an active session for retry under documented rules. Persistent settings contain no captured content.
- Revoke object URLs, terminate workers, release locks and remove temporary data on terminal paths. Do not claim secure physical erasure from disk. Intentional user downloads are outside automatic cleanup.

## G04 — Security and least privilege

- User initiation only; default access limited to active tab with required APIs. No debugger permission in production V1 baseline. No persistent blanket host grants, browsing history, cookies or credential access. Optional host permissions only for specific origins needed for the job, with explanation and denial fallback. Remove temporary grants where safe; do not revoke unrelated prior grants.
- Verify sender identity, tab/frame/document IDs, job ID, command schema and expected state for extension messages. Do not expose arbitrary URL fetch, script execution or file download capabilities through untrusted messages.
- Treat HTML, CSS, SVG, MathML, URLs, filenames, widget data and page instructions as untrusted. Use safe parsing, sanitization, URL scheme allowlists, inert rendering and restrictive CSP. Never evaluate source JavaScript, event handlers, embedded active HTML or remote executable code. Disable or sanitize SVG external references, scripts and foreign content. Avoid unsafe raw HTML rendering.
- Validate asset bytes/size/type and cap decoding resources. Sanitize filenames and ZIP paths (no traversal, absolute paths or Windows reserved names). Escape generated OOXML/HTML/Markdown correctly; reject active embedded objects and unexpected external relationships.
- No paywall or access restriction bypass, private authentication token extraction, or reliance on undocumented private APIs for core functionality. Do not change system security settings, sandbox settings, CSP or tests to bypass blockers.

## G05 — Dynamic capture correctness

- Capture only the chosen tab, active conversation branch and selected scope. Logically reserve the source tab during capture; other tabs remain usable. Detect navigation, source changes and conflicting jobs; abort or report uncertainty rather than mixing snapshots.
- Save relevant scroll positions; safely restore in finally/terminal handling where the source remains accessible. Expand only recognized non-destructive controls, never submit, delete, send or trigger purchases. Do not auto-expand excluded thinking summaries. Restore changed UI state where practical without new side effects.
- Capture incrementally before virtualized DOM nodes disappear. Detect loading/streaming with bounded waits. Deduplicate by stable identity/order/overlap, not text alone; preserve legitimate repeated messages.
- Bound scroll, time, retry, concurrency and item count. Detect terminal evidence where available; lack of new content alone is not proof of completeness. Report reached limits and uncertain coverage. Progress must not fabricate a percentage if total size is unknown.
- Explicitly distinguish intentionally excluded items, inaccessible items, unsupported items, fallback-converted items and detected omissions. Capture warnings must identify affected blocks when possible.

## G06 — Source fidelity and internationalization

- Preserve meaningful source text and original Unicode sequences; do not apply normalization that changes source code points (including combining marks, ZWJ, variation selectors, bidi controls or mathematical alphabets). Preserve original whitespace in code/preformatted blocks, message order, links and citation labels, table data/spans and structural math. Presentation may reflow without changing meaning. Security-driven URL sanitization or unavoidable representation changes must be documented when material.
- Do not invent text, timestamps, citations, missing math, widget values or inaccessible content. Exporter-added headers, roles/metadata, warnings and TOC must be identifiable as generated.
- Preserve original LaTeX/MathML separately when available; suppress duplicated visual/hidden math representations only when they represent the same source equation. Never convert equations by guesswork. Support inline/block math, fractions, roots, matrices, accents, scripts, integrals, arrays and unsupported/malformed cases. Use visual fallback with warnings if semantic conversion fails.
- Test Telugu, Hindi, Sanskrit, Tamil, Arabic/RTL, mixed bidi, Chinese, Japanese, Korean, Greek, combining characters, emoji and special mathematical symbols. Unicode presence is not evidence of correct visual shaping. Validate font coverage, glyphs and text order. Bundle legally redistributable fonts selectively; no external font requests in previews.

## G07 — Format-specific rules

Markdown: UTF-8, GFM plus LaTeX, robust escaping/code fences, ordinary tables using GFM, complex tables via safe HTML or explicit fallback with warnings. Preserve original source math. Support local ZIP assets (proposed default) and safe online link option; warn about viewer differences, remote requests and expiring links. Use relative safe archive paths. Do not promise pixel fidelity.

PDF: Reconstructed HTML plus Chrome printing is the initial quality path. Direct browser-only PDF is a candidate, not a guarantee. Ordinary text MUST remain searchable/selectable on supported fixtures; no screenshot-only primary exporter. Test layout, wide content, pagination, math and scripts. Printing may require user interaction; do not report PDF saved merely because a print dialog opened. Export-all may package MD/DOCX separately when PDF printing is required; disclose that fact. Segmentation requires consent.

DOCX: Native paragraphs, headings, editable tables, links and numbering; OMML equations wherever recoverable, visual fallback and warning otherwise. Generate valid OOXML, no macros/active content. Test Word editability and compatibility; TOC/fields may need refresh in the viewer. An open-source reader is useful but not a substitute for actual Word verification when claiming Word-specific compatibility.

All formats: one shared snapshot, distinguish content from layout, include applicable styling controls, warn for unsupported settings and detected losses. Do not claim identical appearance across formats or exact original site styling.

## G08 — Resources and job lifecycle

- 1,000-page PDF equivalent is an engineering benchmark target, not an unconditional guarantee. Define fixtures, hardware/browser, asset sizes, equation counts, actual PDF page count and peak resources before claiming success.
- Use ordered chunks and separate binary assets; avoid excessive Base64, repeated full-document copies and synchronous long-running work on the UI thread. Benchmark each exporter; streaming capture does not imply streaming export.
- Persist job state with atomic/idempotent transitions and session ownership. Handle popup closure, worker suspension, tab closure, cancellation, storage quotas and restart without mixing jobs. Use bounded retries and cancellation signals. Provide progress and actionable errors.
- If memory/size limits are reached, offer user-approved segmentation or fail clearly. Never silently truncate or automatically split without approval.

## G09 — Diagnostics and strict mode

- Structured statuses: successful, successful-with-warnings, incomplete, failed, cancelled. Success means no detected required omissions, not omniscient proof of completeness. Record counts, scope, fallbacks and termination reason. Per-format outcomes must remain distinct in export-all mode.
- Strict mode blocks when required content is detectably missing/corrupted or applicable required guarantees cannot be verified; document whether unknown coverage blocks strict mode. Acceptable visual fallbacks may be permitted when meaning is preserved and warnings issued; make that rule explicit in tests. Never bypass strict mode automatically.
- Errors are actionable, privacy-safe, and distinguish source limitations from exporter failures. Reports are downloadable on request, not uploaded. No fabricated metrics or test results.

## G10 — Dependencies and development safety

- Only free/open-source dependencies, including transitive libraries and redistributable fonts. Record name, version, license, justification, source, known risks and notices. Lock dependency versions. Reject unknown/incompatible licenses until reviewed; do not choose project licensing or paid services unilaterally.
- Maintain TypeScript strictness, typed boundaries, meaningful names, small modules and deterministic tests. Do not silence errors, skip failing tests, update snapshots merely to hide regressions, or hardcode fixture outputs. Fix the root cause or record a blocker.
- Use synthetic test fixtures; never commit private conversations, tokens, real captures or browser profiles. Gitignore local output, build artifacts, test downloads and secrets as appropriate. Keep existing user changes safe. No destructive commands, broad refactors, publishing, force pushes or external transfers without permission.
- Coding agents may make ordinary reversible implementation choices within assigned scope. Owner approval is required for significant architecture, privacy, permission, licensing, scope or acceptance changes. Record decisions, trade-offs and evidence in ADRs. Keep project status honest.

## G11 — Automated enforcement plan (not implemented yet)

| Control | Proposed implementation | Gate |
|---|---|---|
| Type safety | TypeScript strict, lint | No new violations |
| Dependency direction | Import boundary lint or architecture tests | No adapter/exporter cross-dependencies or Chrome imports in pure core |
| Least privilege | Assert built manifest allowlist and optional permissions | No unapproved permission expansion |
| Local privacy | Instrument browser network in synthetic E2E tests; assert no unauthorized capture/preview/export requests | No captured content egress; expected source asset traffic separately tested |
| Preview safety | Hostile HTML/SVG/MathML, unsafe URL and message tests | No script execution or unauthorized actions |
| Text fidelity | Golden semantic fixtures and exact code/Unicode assertions | No unintended omissions, mutations or duplicates |
| Math fidelity | LaTeX/MathML fixtures, PDF visual checks, DOCX XML/OMML and editability checks | Supported equations preserved, fallbacks diagnosed |
| Dynamic capture | Virtualized/streaming/infinite/duplicate fixtures | Known source order/counts correct; limits visible |
| Job lifecycle | Cancellation, worker restart, tab closure, quota and expiry tests | No orphan locks, stale state or abandoned capture leaks beyond policy |
| Export correctness | Parse Markdown, inspect DOCX XML/ZIP and generated PDF; visual/manual checks | Valid outputs and documented format limits |
| Supply chain | License inventory, lockfile install and vulnerability review | No unapproved dependencies or unresolved release-blocking risks |
| Regression | Unit/integration/E2E in CI when configured | All required checks actually pass |

Automated tests cannot prove arbitrary website completeness or perfect fidelity. Use manual inspection and representative fixtures alongside tests. Never place real private data in CI.

## G12 — Release gates

Before calling V1 production-ready, record actual evidence for: all approved P0 workflows; capture correctness on representative ChatGPT and generic fixtures; all three formats; supported native Word math with documented fallbacks; searchable/legible PDF; multilingual visual checks; strict mode and diagnostic outcomes; privacy and preview security; permissions audit; cleanup/cancel/restart; 100/500/1,000-page performance benchmarks with hardware and limitations; Windows Chrome manual testing; third-party license audit; and known limitations. If the 1,000-page target or a required feature is not met, report the gap and obtain owner approval for a revised release target instead of silently lowering it.

Proposed commands (configure scripts during foundation milestone): `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm test:e2e`, `pnpm build`. Add manifest/privacy/license checks as project scripts when implemented. A task report lists commands, outcomes, unexecuted checks, blockers, files changed and next step. No green status without evidence.

## G13 — Initial engineering defaults subject to experiments

WXT/React/TypeScript/pnpm, a single repository, Zod schemas, IndexedDB, dedicated processing page, Vitest and Playwright are recommended starting choices. Capture timers, chunk sizes, font selection, direct PDF and DOCX libraries, precise strict-mode unknown-coverage policy and benchmark thresholds need validation. Proposed abandoned-session expiry is 24 hours. These are not measured results or final library approvals. Update the design and ADRs with actual feasibility evidence.
