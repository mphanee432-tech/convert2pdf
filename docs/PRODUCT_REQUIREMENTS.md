# Product requirements — V1

Status: owner-approved baseline consolidated from project decisions; implementation not started.

## Mission
Convert accessible long, dynamic webpages to portable, faithful documents without rewriting source content. Users open a page in Chrome, initiate a capture and export locally. Capture once, export many times.

## Approved architecture
- Chrome extension, Manifest V3, standalone first; optional local companion may be considered after V1; no remote conversion backend.
- Universal engine with specialized ChatGPT adapter and best-effort generic adapter. DOM extraction, incremental scrolling, authorized site-specific sources where useful. No access bypass.
- Local processing, least privilege, narrower optional origin permissions when needed. Reserve source tab during capture; other tabs usable. Quality before automatic PDF download; browser print fallback. Segmented output only with approval.
- 1,000 PDF pages is a target to validate on defined fixtures and Windows hardware, not a promise for arbitrary inputs. No permanent capture retention; temporary IndexedDB allowed. Strict mode optional; warnings for omissions.
- Free/open-source dependencies only. Windows first; basic programming knowledge; AI coding agents extensively. Distribution and monetization deferred.

## Approved feature scope
Four capture scopes: entire page/conversation, main content, selected text, selected individual messages. Clean and best-effort original appearance. Preserve original source exactly (presentation may change). Native Word math preferred; image/vector fallback with warning. GFM + LaTeX; online links and self-contained asset bundles. Capture accessible widget data and static appearance where feasible. Broad Indian, CJK and RTL multilingual testing. Build complete exporters Markdown → PDF → Word. Safe bounded scrolling and expansion, streaming detection/wait, progress, cancel and restore scroll. One-click export, optional preview, advanced settings.

Include automatic/custom filename, all-format export, A4/A3/Letter, portrait/landscape, margins, font size/family, page numbers, headers/footers, TOC, light/dark themes, ChatGPT roles/title/order/accessible timestamps/citations/visible generated images, manual JSON save, same-session re-export, conversion statistics/report, toolbar popup/settings/full-page preview.

## Explicit exclusions
Pause/resume UI, title pages, custom watermarks, branding/logos, custom CSS, reusable templates, visible thinking summaries, alternative branches, attached-file downloading, post-capture removal/reordering/editing, manual source HTML export, batch export, side panel, keyboard shortcuts, context menu, injected ChatGPT button, and supplementary external web-search or recommendation-card thumbnail images (ADR 063; associated titles, descriptions, citations, links, and truthful omission diagnostics are preserved; externally hosted images are not excluded indiscriminately). No cloud storage, accounts, payment, analytics, OCR, audio/video conversion, executable widgets, AI rewriting, mobile/other browser/desktop app, scheduled export or bulk crawling. Internal recovery checkpoints are not a resume feature.

## Success
Source order, meaningful text, code whitespace, mathematical structure and original Unicode retained on known supported fixtures. Searchable PDF ordinary text, valid editable DOCX and readable UTF-8 Markdown. Explicit fallback diagnostics and detectable incompleteness; no unauthorized content transfer. See acceptance criteria for measurable gates.

## Boundaries
Generic sites may use inaccessible frames, closed shadow roots, virtualized feeds or DRM; warn rather than imply completeness. Entire page means accessible meaningful content within configured bounds, not every hidden DOM node. ChatGPT exports active branch and excludes UI clutter. No exact visual matching promise, especially for Markdown. Proposed default PDF/A4/light/clean; local assets for Markdown. User may change settings. No validated release date or capacity yet.

## Meaningful static visual content

V1 preserves accessible, meaningful static visual content within the selected capture scope where technically feasible — including AI-generated images, user-uploaded images, diagrams, charts, mathematical graphics, and other meaningful accessible visual content. Prefer original assets and safe vector representations. Preserve source order, captions, accessible alternative text, aspect ratio, appropriate quality and genuine repeated occurrences. Supplementary external web-search and recommendation-card thumbnail images are excluded from V1 scope (ADR 063) without introducing additional origin permissions or cross-origin retrieval mechanisms; their associated titles, descriptions, citations, links, and truthful omission diagnostics remain preserved, and externally hosted images are not excluded indiscriminately. Use appropriate static fallbacks and emit explicit diagnostics for inaccessible or unsupported content. Existing strict-mode, local processing, authorized access, URL/SVG safety, memory and storage limits apply. OCR, video conversion, live widget execution, AI reconstruction and access bypass remain out of scope. See IMG-01–18 in the [feature specification](FEATURE_SPECIFICATION.md).
