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

## First public release vs. long-term V1 scope (ADR 064)

The long-term product vision above (universal engine, specialized ChatGPT adapter, best-effort generic adapter, Markdown → PDF → DOCX exporters, capture-once/export-many UDM) remains retained. To ship a reliable, privacy-first product earlier without weakening quality or security gates, the owner approved a **PDF-first release strategy (ADR 064)**:

- **First public release (ChatGPT-to-PDF):** Standalone, privacy-first Chrome MV3 extension exporting ChatGPT conversations to readable, searchable, faithful PDFs — retaining accurate active-branch capture, full conversation / selected text / selected messages, long dynamic loading, exact accessible text and code preservation, mathematical source fidelity and approved rendering fallbacks, tables, diagrams, charts, meaningful images (retaining ADR 063 exclusion of supplementary external search/recommendation thumbnails), multilingual and Unicode fidelity, citations and hyperlinks, essential PDF settings, progress, cancellation, session cleanup, fully local processing, least-privilege permissions (`activeTab` + `scripting`), truthful completeness/omission diagnostics, and the 1,000-page benchmark target pending validation.
- **Deferred to subsequent releases:** M3 generic website capture, M5 DOCX exporter, multi-format export-all workflows, and features exclusively dependent on deferred formats or generic websites.
- **Existing Markdown implementation:** Preserved in code and regression tests (not removed or disabled). PDF-only public positioning is recommended for the first release; whether Markdown export remains visible in the first-release UI requires explicit owner confirmation.
