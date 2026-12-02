# GPT to PDF — Web-to-Document

Windows-first Chrome Manifest V3 extension | POC-01 static Markdown experiment

## Purpose
Standalone Chrome MV3 extension: capture long dynamic webpages once and export Markdown, PDF and DOCX while preserving source content, mathematics and Unicode. ChatGPT is the specialized target; generic websites receive best-effort support. Local processing only.

For setup, see **Windows development** below. See [POC-01 results and manual check](experiments/poc-01/RESULTS.md) for the fixture export workflow and [the evidence ledger](docs/PROJECT_STATUS.md) for project status.

## Documentation map
| File | Role |
|---|---|
| AGENTS.md | Agent operating rules |
| docs/GUARDRAILS.md | Engineering invariants and release gates |
| docs/PRODUCT_REQUIREMENTS.md | Product goals, decisions and boundaries |
| docs/FEATURE_SPECIFICATION.md | Stable requirement IDs and format behavior |
| docs/SYSTEM_ARCHITECTURE.md | Layers, browser contexts, job and capture design |
| docs/TECHNOLOGY_STACK.md | Baseline, candidate libraries and evaluation |
| docs/DOCUMENT_MODEL.md | Draft UDM contracts and schema invariants |
| docs/SECURITY_PRIVACY.md | Threat model and data lifecycle |
| docs/TESTING_STRATEGY.md | Fixtures, methodology and verification |
| docs/ACCEPTANCE_CRITERIA.md | Release gates and requirement traceability |
| docs/IMPLEMENTATION_ROADMAP.md | Milestones and order |
| docs/ARCHITECTURE_DECISIONS.md | Approved decisions vs proposals |
| docs/PROJECT_STATUS.md | Evidence ledger and current next task |

## Authority and maintenance
Owner-approved requirements and guardrails are binding. Draft implementation details are not owner decisions or verified capabilities. If docs conflict, identify the conflict and obtain owner approval where required; do not silently relax requirements. Update ADRs, status and relevant tests after each task. Distribution license remains undecided; do not create one without approval.

## Official development references
- WXT setup: https://wxt.dev/guide/installation
- Chrome activeTab: https://developer.chrome.com/docs/extensions/develop/concepts/activeTab
- Chrome lifecycle: https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle
- Playwright extension tests: https://playwright.dev/docs/chrome-extensions
- Codex workflow: https://developers.openai.com/cookbook/examples/codex/iterating-development-workflows-with-codex

The Git repository is the source of truth. Optionally upload Markdown docs (not private captures) into the GPT to PDF ChatGPT project and refresh those copies when the repository changes.

## Windows development

From the repository root, run `pnpm install --frozen-lockfile`, then `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build`. The development baseline in the stack document is Node.js 24 LTS. The owner's INIT-001 machine uses Node.js 26.8.1 and pnpm 12.6.0.

For automation, set `$env:PLAYWRIGHT_BROWSERS_PATH = 'D:\DevCache\Playwright'` in PowerShell and run `pnpm exec playwright install chromium --no-shell` once. Run `pnpm test:e2e` to rebuild the production extension and test it in a fresh Chromium profile on D:.

### Historical INIT-001 toolbar check

1. After a successful build, open `chrome://extensions` in Windows Chrome and enable **Developer mode**.
2. Click **Load unpacked** and select `G:\AI Tools and Resources\Gpt To PDF\Projects\.output\chrome-mv3`, the directory containing `manifest.json`.
3. Open a normal tab, open Chrome's **Extensions** menu, pin **GPT to PDF**, and click its toolbar icon. Expect the heading **GPT to PDF** and the message **Capture and export are not available yet.**
4. Close and reopen the popup. Check its extension card for errors. Record the Chrome version, date, observed message and any errors in the status ledger. After subsequent builds, click the card's reload button before repeating.
