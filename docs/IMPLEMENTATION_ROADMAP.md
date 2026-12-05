# Implementation roadmap

No calendar estimates or claims of completed code. M0 experiments and minimal setup may overlap M1 bootstrap; full exporters in Markdown → PDF → DOCX order. Each gate is reviewable by owner before advancing.

| Milestone | Work | Exit gate |
|---|---|---|
| M0 | Static capture, dynamic capture, math, PDF/DOCX/multilingual feasibility, resource/privacy experiments | Evidence matrix of alternatives, failures and recommendations |
| M1 | WXT setup, strict TS, lint/test scripts, UDM/adapter contracts, typed messaging, job/session storage, diagnostics | Build + fixture capture + tests, architecture review |
| M2 | ChatGPT specialized adapter, active branch ordering, roles, math, Markdown, assets and selection | Known fixture order/contents exact; local Markdown download |
| M3 | Generic adapter, article/main and full-page capture, nested scroll, safe expansion and limits | Generic fixtures and honest coverage reports |
| M4 | Implement the approved reconstructed HTML and native Chrome print path with page settings. Direct PDF is deferred. | Searchable readable PDF, math/layout tests, user-confirmed save |
| M5 | DOCX native text/tables/math, formatting and fallbacks | Valid OOXML, native Word checks, diagnosed unsupported math |
| M6 | Complex tables, multilingual, visual fallbacks/widgets, best-effort styling | Advanced fixtures and explicit format limits |
| M7 | Full UX, selected messages, settings, optional preview, export-all, JSON/report/re-export | All confirmed workflows with truthful results |
| M8 | Security, privacy, performance, licensing, regression and Windows Chrome release validation | Acceptance criteria + owner release approval |

## Immediate work queue
| Task | Deliverable | Prompt |
|---|---|---|
| INIT-001 | Minimal extension scaffolding, tests and docs | prompts/00-Project-Initialization.md |
| POC-01 | Static fixture → UDM → local Markdown | prompts/01-Static-Capture-POC.md |
| POC-02/03 | Conversation and virtualized capture | prompts/02-Dynamic-Capture-POC.md |
| POC-04/07 | Math extraction and multilingual corpus | prompts/03-Mathematics-POC.md |
| POC-05 | PDF feasibility and primary V1 architecture decision recorded. Acceptance blockers remain. | prompts/04-PDF-POC.md |
| POC-06 | DOCX/OMML proof | prompts/05-DOCX-POC.md |
| POC-08/09 | Performance and privacy experiments | prompts/06-Performance-POC.md |
| M1 follow-up | Review findings; finalize schema and foundations | Draft next task from evidence, not speculation |

Use one prompt per reviewed task. Prototype code stays isolated until reviewed; no production claims. After each: run relevant checks, record actual outcomes, update status/ADR when appropriate, review the diff, and follow the standing commit and push approval in AGENTS.md. Do not scaffold dozens of unused files.

### Approved M0 sequencing deviation (2026-12-04)

The owner approved continuing independent native-print PDF feasibility before resolving E2E-001 and the separately tracked E2E-002 cancellation failure. Alternatives were to continue browser diagnosis or pause PDF work. The owner chose controlled deferral because further browser diagnostics had diminishing returns and delayed independent work. This changes sequencing only and adds no dependencies, permissions or acceptance changes. The trade-off is that unattended native-toolbar and visibility coverage remains unreliable. Both issues stay in the blocking-work register before applicable milestone closure or release. PDF-A12 remains Blocked and POC-05-01A awaits final acceptance. See ADR 033.

### Approved incremental delivery checkpoints (2026-12-04)

To deliver usable value early without reducing V1 scope, the owner approved three incremental delivery checkpoints:
- **M2:** First usable ChatGPT-to-Markdown extension.
- **M4:** Usable ChatGPT/website-to-PDF product.
- **M8:** Complete validated V1 release.

These are delivery checkpoints, not scope reductions. Milestones **M3** and **M5–M7**, all existing V1 acceptance criteria, and the **1,000-page benchmark target** remain retained in full. M1 prioritizes the minimum reliable foundation required to reach M2.

### Approved M2 scalability sequencing update (2026-12-05, ADR 045)

The owner approved bringing forward scalable incremental capture into **M2** (`M2-08C` diagnosis and `M2-08D` incremental window persistence) reusing the existing validated messaging, `NativeDocumentStore` (IndexedDB), and `DocumentReader` architecture. This sequencing change resolves rich-conversation resource-budget bottlenecks early for Markdown, PDF, and DOCX while retaining the final 100/500/1,000 actual PDF-page benchmarks, `AC-19`, all subsequent milestones (`M3–M8`), and all V1 release gates.
