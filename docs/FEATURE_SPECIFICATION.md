# Functional specification — V1

Stable IDs are carried forward from the reviewed feature specification. All listed capabilities are in planned V1 scope, with feasibility limitations where stated. Implement P0 core before advanced presentation; deferring a release requirement needs owner approval.

| ID | Requirement |
|---|---|
| CAP-001 | Entire page/conversation |
| CAP-002 | Main content |
| CAP-003 | Selected text with recoverable structure |
| CAP-004 | Individual conversation messages in original order |
| CAP-005 | Bounded automatic scrolling |
| CAP-006 | Lazy-load detection |
| CAP-007 | Incremental virtualized capture |
| CAP-008 | Safe recognized expansion |
| CAP-009 | Configurable infinite-scroll limits |
| CAP-010 | Streaming detection |
| CAP-011 | Bounded wait for stabilization |
| CAP-012 | Restore scroll on success/cancel/error where possible |
| CAP-013 | Source order |
| CAP-014 | Deduplicate capture artifacts, not genuine repeated content |
| CAP-015 | Progress indicator (indeterminate if total unknown) |
| CAP-016 | Cancel |
| CAP-017 | Incomplete capture warnings |
| CAP-018 | Authorized site-specific extraction |
| CNT-001 | Headings/paragraphs |
| CNT-002 | Rich text marks |
| CNT-003 | Ordered/unordered/nested lists |
| CNT-004 | Blockquotes |
| CNT-005 | Hyperlinks |
| CNT-006 | Citations/references |
| CNT-007 | Code and exact indentation |
| CNT-008 | Language metadata when available |
| CNT-009 | Syntax highlighting where supported |
| CNT-010 | Standard tables |
| CNT-011 | Merged/nested tables |
| CNT-012 | Wide-table handling |
| CNT-013 | Raster images |
| CNT-014 | SVG/vector graphics |
| CNT-015 | Charts/graphs/diagrams |
| CNT-016 | Canvas snapshots where feasible |
| CNT-017 | Widget accessible data and static appearance |
| CNT-018 | Unicode and special symbols |
| CNT-019 | Multilingual and bidi text |
| CNT-020 | Source metadata |
| MAT-001 | Inline math |
| MAT-002 | Display math |
| MAT-003 | LaTeX extraction |
| MAT-004 | MathML extraction |
| MAT-005 | KaTeX recognition |
| MAT-006 | MathJax recognition |
| MAT-007 | Fractions/radicals/nested expressions |
| MAT-008 | Matrices/arrays |
| MAT-009 | Integrals/limits/sums |
| MAT-010 | Superscripts/subscripts |
| MAT-011 | Greek/operator symbols |
| MAT-012 | Native OMML where recoverable |
| MAT-013 | Visual math fallback |
| MAT-014 | Math diagnostics |
| GPT-001 | ChatGPT detection |
| GPT-002 | Conversation container |
| GPT-003 | User/assistant roles |
| GPT-004 | Title |
| GPT-005 | Active branch order |
| GPT-006 | Accessible timestamps only |
| GPT-007 | Citations and links |
| GPT-008 | Visible generated images |
| GPT-009 | Message selection |
| GPT-010 | Streaming detection |
| GPT-011 | Exclude interface controls |
| GPT-012 | Exclude thinking summaries and other branches |
| EXP-001 | PDF |
| EXP-002 | DOCX |
| EXP-003 | GFM + LaTeX Markdown |
| EXP-004 | All formats from one snapshot |
| EXP-005 | Automatic filename |
| EXP-006 | Custom filename |
| EXP-007 | Online Markdown image links |
| EXP-008 | Self-contained Markdown asset ZIP |
| EXP-009 | Manual intermediate JSON |
| EXP-010 | Same-session re-export |
| EXP-011 | User-approved segmentation |
| EXP-012 | Downloadable report |
| EXP-013 | Browser print fallback |
| EXP-014 | Direct PDF where feasible |
| FMT-001 | Clean professional appearance |
| FMT-002 | Best-effort original appearance |
| FMT-003 | A4/A3/Letter |
| FMT-004 | Portrait/landscape |
| FMT-005 | Margins |
| FMT-006 | Font family |
| FMT-007 | Font size |
| FMT-008 | Page numbers |
| FMT-009 | Headers/footers |
| FMT-010 | TOC |
| FMT-011 | Light/dark themes |
| UI-001 | Toolbar popup |
| UI-002 | Settings page |
| UI-003 | Full-page preview |
| UI-004 | One-click export |
| UI-005 | Optional preview |
| UI-006 | Advanced settings |
| UI-007 | Progress |
| UI-008 | Cancellation |
| UI-009 | Statistics |
| UI-010 | Warnings |
| UI-011 | Strict mode |
| UI-012 | Narrow optional permission requests |
| SEC-001 | Local processing |
| SEC-002 | No remote backend |
| SEC-003 | Least privilege |
| SEC-004 | Narrow optional permissions |
| SEC-005 | Sanitize untrusted HTML |
| SEC-006 | No captured script execution |
| SEC-007 | Local math rendering |
| SEC-008 | No credential collection |
| SEC-009 | No telemetry |
| SEC-010 | Temporary capture storage |
| SEC-011 | Cleanup |
| SEC-012 | Abandoned-job cleanup |
| SEC-013 | No access restriction bypass |

## Format-specific behavior
Markdown: UTF-8, proper escaping and fences, GFM for simple tables, safe HTML or explicit fallback for complex tables, original LaTeX where available. No pagination/visual reproduction guarantee. Assets use safe relative paths; remote URLs optional with warning. PDF: searchable text, print CSS, vector math/images where feasible, layout controls; browser print cannot confirm saved file by itself. DOCX: native editable text/tables, OMML math, image fallback with warning; fields may require refresh in Word. All format limitations reported independently. Export-all may need separate PDF print operation, rather than a single ZIP.

## Interaction details
Selection is captured when invoked, before focus/scroll changes; never assume selecting identical text identifies a unique block. Preserve source selection/order. No post-capture editing. Preview uses local sanitized content. Strict mode distinguishes detected omissions from accepted presentation fallbacks; unknown-coverage handling is a draft policy in architecture. Only user-selected exclusions are intentional. Downloads use safe filenames, no path traversal; report actual per-format outcomes. Page settings are not offered as meaningful Markdown settings.

## Proposed defaults (not tested)
PDF; conversation on ChatGPT/main content on generic sites; A4 portrait, 20 mm margins, 11 pt body, Noto Sans candidate, clean light theme, page numbers, minimal header/footer, TOC for longer structured docs; optional preview; self-contained Markdown assets; strict off. Keep preferences separate from captured data. No claim of exact appearance.

## Static visual content traceability

These V1 clarifications extend CNT, GPT, MAT, CAP and SEC traceability. Implementation and verification remain planned.

| ID | Requirement |
|---|---|
| IMG-01 | Preserve accessible supported raster images, including JPEG, PNG, WebP, AVIF and BMP. |
| IMG-02 | Preserve transparency where supported. |
| IMG-03 | Preserve safe inline and external SVG, preferring vector where feasible. |
| IMG-04 | Resolve responsive images from srcset and picture. |
| IMG-05 | Preserve meaningful CSS backgrounds and exclude decorative clutter. |
| IMG-06 | Preserve accessible data and Blob URL imagery. |
| IMG-07 | Preserve visible ChatGPT-generated images where accessible. |
| IMG-08 | Snapshot canvas where feasible. |
| IMG-09 | Preserve chart, graph and diagram visuals and accessible data. |
| IMG-10 | Preserve widget static appearance and accessible structured data. |
| IMG-11 | Capture lazy-loaded images within approved limits. |
| IMG-12 | Retrieve authenticated or cross-origin assets only with authorized access. Supplementary external web-search and recommendation-card thumbnail images are excluded from V1 scope without adding origin permissions or cross-origin retrieval (ADR 063); associated titles, descriptions, citations, links, and truthful omission diagnostics (`IMG-18`) remain preserved, and AI-generated images, user-uploaded images, diagrams, charts, mathematical graphics, and other meaningful accessible visual content remain supported without indiscriminately excluding all externally hosted images. |
| IMG-13 | Preserve static representations of animated images. Playback is outside scope. |
| IMG-14 | Preserve best-effort static WebGL and 3D snapshots. |
| IMG-15 | Preserve accessible authorized iframe and shadow DOM images on a best-effort basis. |
| IMG-16 | Handle large images within validated resource limits. |
| IMG-17 | Preserve mathematical visual fallbacks and retain original source where available. |
| IMG-18 | Diagnose inaccessible or unsupported images explicitly. |

## First PDF release vs. deferred feature scope (ADR 064)

All requirement IDs above remain preserved for traceability; none are deleted or marked passed when deferred.

- **Applicable to first ChatGPT-to-PDF release (full or ChatGPT/PDF-scoped):** `CAP-001` (ChatGPT conversation), `CAP-002` (ChatGPT main content), `CAP-003–018`, `CNT-001–020`, `MAT-001–011`, `MAT-013–014`, `GPT-001–012`, `EXP-001`, `EXP-005–006`, `EXP-010` (same-session PDF re-export), `EXP-011`, `EXP-013`, `FMT-001–007`, `FMT-011`, `UI-001`, `UI-003–010`, `UI-012` (only if ever approved; currently unused), `SEC-001–013`, `IMG-01–18` (with ADR 063 exclusion for supplementary external search/recommendation thumbnails).
- **Deferred to subsequent releases (exclusively DOCX, generic websites, or multi-format export-all):** `EXP-002` (DOCX), `EXP-004` (multi-format export-all), `MAT-012` (native Word OMML), and generic-website portions of `CAP-001–002`. (`EXP-014` direct PDF remains deferred per ADR 035.)
- **Requires explicit owner decision for first release:** First-release UI visibility of existing Markdown export (`EXP-003`, `EXP-007–008`; implementation and tests preserved), manual intermediate JSON (`EXP-009`), downloadable conversion report (`EXP-012`), native-print header/footer/page-number/TOC expectations (`FMT-008–010`), standalone Settings page (`UI-002`), and strict-mode unknown-coverage blocking policy (`UI-011`).
