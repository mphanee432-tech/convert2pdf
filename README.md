# GPT to PDF — BETA

> **Public Beta 1.0.0 (Planned — Not Yet Published):** GPT to PDF is a free, independent, local-only Chrome Manifest V3 extension for exporting accessible **ChatGPT** conversations to **PDF and Markdown**. Generic websites and DOCX export are deferred. See [docs/BETA_RELEASE.md](docs/BETA_RELEASE.md) for Beta scope, known limitations, acceptance gates, and feedback guidance.

Standalone, local-only Chrome Manifest V3 extension for capturing long ChatGPT conversations and exporting high-fidelity PDF and Markdown.

## Overview

GPT to PDF captures a ChatGPT conversation once into a versioned local Universal Document Model (UDM) stored temporarily in extension-origin IndexedDB, then exports clean, searchable PDF (via isolated print preview and Chrome Print / Save as PDF) or Markdown (`.md` / `.zip` with local assets) without uploading any conversation data.

- **Local-only processing:** No remote backend, no telemetry, no analytics, no accounts, and no external AI APIs.
- **Least-privilege MV3 permissions:** Declares only `activeTab` and `scripting` (user-initiated capture only; no blanket host permissions, cookies, history, or debugger).
- **Content fidelity:** Preserves original meaningful text, Unicode sequences (Indic, RTL, CJK, emoji, mathematical alphabets), message order, code whitespace, LaTeX/MathML equations, tables, citations, static widget states, and accessible images/diagrams.

## Supported Features (V1 — ChatGPT-to-PDF First Release)

- **Capture scopes:** Entire conversation, main content, selected text, and selected messages (1-based indices and ranges, e.g., `1, 3-5`).
- **ChatGPT support:** Standard conversations (`/c/...`) and ChatGPT Project conversations (`/g/.../c/...`), including virtualized long conversations up to 2,000,000 characters and 1,000+ PDF pages (verified in Chromium benchmarks).
- **PDF export & settings:** Isolated print preview with Light and Dark themes, paper size (`A4`, `Letter`, `A3`), orientation (`portrait`, `landscape`), margins (`5–40 mm`), typography/font size controls, native MathML + offline KaTeX math rendering, Dark-theme SVG contrast adaptation, and searchable/selectable ordinary text via Chrome Save as PDF.
- **Markdown export:** Same-session re-export to UTF-8 GFM + LaTeX (`.md` for text-only, `.zip` with deduplicated local assets when images/diagrams are present) without recapturing.
- **Integrity & diagnostics:** Conversion statistics (messages, code blocks, equations, tables, visuals, warnings), categorized omission/fallback warnings, strict mode blocking on detected omissions, explicit confirmation before exporting partial captures, cancellation, scroll restoration, and automatic session cleanup.

## Known Limitations & V1 Exclusions

- **PDF save interaction:** PDF generation uses Chrome's native Print / Save as PDF dialog for text searchability and layout fidelity; the user confirms saving in Chrome Print.
- **Coverage honesty (`unproven-edge`):** Because DOM-only capture does not rely on undocumented private ChatGPT APIs, the extension cannot independently prove a hidden server-side total message count and truthfully labels unverified edges rather than fabricating completeness.
- **Excluded supplementary thumbnails (ADR 063):** Supplementary external web-search and recommendation-card thumbnail images are excluded in V1 without adding cross-origin host permissions; their titles, descriptions, citations, links, and omission notices are preserved. AI-generated images, user-uploaded images, diagrams, charts, and mathematical graphics remain supported.
- **Deferred to V2:** Generic website capture (M3), DOCX/OMML export (M5), multi-format export-all, standalone Settings page, custom headers/footers/TOC, and downloadable JSON/diagnostic reports.
- **Beta status:** Public Beta 1.0.0 preparation is underway (ADR 078); final automated verification, manual Windows Chrome acceptance, and explicit owner publication approval remain required before release. Always keep the original conversation and verify important code and equations against it.

## Privacy & Voluntary Feedback

- **Privacy:** All capture and conversion occur locally in Chrome with zero telemetry, accounts, or conversion servers. See [docs/PRIVACY_POLICY.md](docs/PRIVACY_POLICY.md).
- **Feedback:** Report reproducible Beta issues via GitHub Issues (repository Issues URL to be confirmed prior to public launch) or Chrome Web Store reviews. Include extension version, Chrome version, OS, reproduction steps, expected vs. actual behavior, and sanitized error codes — **never** include private conversation text, credentials, cookies, session tokens, or screenshots containing personal content.

## Installation (Windows Chrome — Unpacked Extension)

1. Build the extension locally (`pnpm install --frozen-lockfile` then `pnpm build`).
2. Open `chrome://extensions` in Windows Chrome and enable **Developer mode**.
3. Click **Load unpacked** and select `.output\chrome-mv3` (the folder containing `manifest.json`).
4. Open Chrome's **Extensions** menu, pin **GPT to PDF** to the toolbar, and open a ChatGPT conversation tab.
5. Click the **GPT to PDF** toolbar icon to start a capture. After any subsequent `pnpm build`, click **Reload** on the extension card in `chrome://extensions` before reopening the popup.

## Development & Verification

Baseline toolchain: Node.js 24 LTS (also tested on Node.js 26.8.1), `pnpm@12.6.0`, TypeScript strict mode, WXT, React, Vitest, and Playwright.

```powershell
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm zip
```

For browser automation on Windows, configure Playwright's browser path if needed (e.g., `$env:PLAYWRIGHT_BROWSERS_PATH = 'D:\DevCache\Playwright'`) and run `pnpm exec playwright install chromium --no-shell` once before running integration or E2E suites.

## Documentation Map

| File | Role |
|---|---|
| [AGENTS.md](AGENTS.md) | Agent operating rules |
| [docs/GUARDRAILS.md](docs/GUARDRAILS.md) | Engineering invariants and release gates |
| [docs/PRODUCT_REQUIREMENTS.md](docs/PRODUCT_REQUIREMENTS.md) | Product goals, decisions and boundaries |
| [docs/FEATURE_SPECIFICATION.md](docs/FEATURE_SPECIFICATION.md) | Stable requirement IDs and format behavior |
| [docs/SYSTEM_ARCHITECTURE.md](docs/SYSTEM_ARCHITECTURE.md) | Layers, browser contexts, job and capture design |
| [docs/TECHNOLOGY_STACK.md](docs/TECHNOLOGY_STACK.md) | Baseline, libraries and evaluation |
| [docs/DOCUMENT_MODEL.md](docs/DOCUMENT_MODEL.md) | UDM contracts and schema invariants |
| [docs/SECURITY_PRIVACY.md](docs/SECURITY_PRIVACY.md) | Threat model and data lifecycle |
| [docs/BETA_RELEASE.md](docs/BETA_RELEASE.md) | Public Beta 1.0.0 scope, gates and feedback policy |
| [docs/PRIVACY_POLICY.md](docs/PRIVACY_POLICY.md) | Chrome Web Store privacy policy |
| [docs/CHROME_WEB_STORE_LISTING.md](docs/CHROME_WEB_STORE_LISTING.md) | Chrome Web Store listing & compliance metadata |
| [docs/TESTING_STRATEGY.md](docs/TESTING_STRATEGY.md) | Fixtures, methodology and verification |
| [docs/ACCEPTANCE_CRITERIA.md](docs/ACCEPTANCE_CRITERIA.md) | Release gates and requirement traceability |
| [docs/IMPLEMENTATION_ROADMAP.md](docs/IMPLEMENTATION_ROADMAP.md) | Milestones and release phases |
| [docs/ARCHITECTURE_DECISIONS.md](docs/ARCHITECTURE_DECISIONS.md) | Approved architecture decisions (ADRs) |
| [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md) | Evidence ledger and current status |
| [public/THIRD-PARTY-NOTICES.txt](public/THIRD-PARTY-NOTICES.txt) | Bundled open-source third-party license notices |

## Licensing

GPT to PDF is licensed under the **MIT License** — see [LICENSE](LICENSE) (`Copyright (c) 2026 Phaneendra`, ADR 077). All bundled runtime dependencies are free and open-source (MIT); see [public/THIRD-PARTY-NOTICES.txt](public/THIRD-PARTY-NOTICES.txt).
