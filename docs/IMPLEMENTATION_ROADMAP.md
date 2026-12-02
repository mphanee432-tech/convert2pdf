# Implementation roadmap

No calendar estimates or claims of completed code. M0 experiments and minimal setup may overlap M1 bootstrap; full exporters in Markdown → PDF → DOCX order. Each gate is reviewable by owner before advancing.

| Milestone | Work | Exit gate |
|---|---|---|
| M0 | Static capture, dynamic capture, math, PDF/DOCX/multilingual feasibility, resource/privacy experiments | Evidence matrix of alternatives, failures and recommendations |
| M1 | WXT setup, strict TS, lint/test scripts, UDM/adapter contracts, typed messaging, job/session storage, diagnostics | Build + fixture capture + tests, architecture review |
| M2 | ChatGPT specialized adapter, active branch ordering, roles, math, Markdown, assets and selection | Known fixture order/contents exact; local Markdown download |
| M3 | Generic adapter, article/main and full-page capture, nested scroll, safe expansion and limits | Generic fixtures and honest coverage reports |
| M4 | Reconstructed HTML, print PDF, quality/direct experiment results, page settings | Searchable readable PDF, math/layout tests |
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
| POC-05 | PDF quality/direct feasibility | prompts/04-PDF-POC.md |
| POC-06 | DOCX/OMML proof | prompts/05-DOCX-POC.md |
| POC-08/09 | Performance and privacy experiments | prompts/06-Performance-POC.md |
| M1 follow-up | Review findings; finalize schema and foundations | Draft next task from evidence, not speculation |

Use one prompt per reviewed task. Prototype code stays isolated until reviewed; no production claims. After each: run relevant checks, record actual outcomes, update status/ADR when appropriate, review the diff, and follow the standing commit and push approval in AGENTS.md. Do not scaffold dozens of unused files.
