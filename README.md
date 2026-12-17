# GPT to PDF — BETA

> **Public Beta 1.0.0 (Planned — Not Yet Published):** GPT to PDF is a free, independent, local-only Chrome Manifest V3 extension for exporting accessible **ChatGPT** conversations to **PDF and Markdown**. Generic websites and DOCX export are deferred. See [docs/BETA_RELEASE.md](docs/BETA_RELEASE.md) for Beta scope, known limitations, acceptance gates, and feedback guidance.

Standalone, local-only Chrome Manifest V3 extension for capturing long ChatGPT conversations and exporting high-fidelity PDF and Markdown.

## Overview

GPT to PDF captures a ChatGPT conversation once into a versioned local Universal Document Model (UDM) stored temporarily in extension-origin IndexedDB, then exports clean, searchable PDF (via isolated print preview and Chrome Print / Save as PDF) or Markdown (`.md` / `.zip` with local assets) without uploading any conversation data.

- **Local-only processing:** No remote backend, no telemetry, no analytics, no accounts, and no external AI APIs.
- **Least-privilege MV3 permissions:** Declares only `activeTab` and `scripting` (user-initiated capture only; no blanket host permissions, cookies, history, or debugger).
- **Content fidelity:** Preserves original meaningful text, Unicode sequences (Indic, RTL, CJK, emoji, mathematical alphabets), message order, code whitespace, LaTeX/MathML equations, tables, citations, static widget states, and accessible images/diagrams.

## Supported Features (V1 — ChatGPT-to-PDF First Release)

- **Capture scopes:**
  - **Entire conversation** or **Main content** across supported ChatGPT DOM layouts (standard article-based, virtualized, and transcript-based `/uc/`, plus ChatGPT Projects `/g/.../c/...` via exact trusted-origin `https://chatgpt.com` DOM detection).
  - **Selected text:** Highlight any text inside the active ChatGPT conversation before opening the popup to export only the selected excerpt.
  - **Selected messages:** Enter 1-based message indices and ranges (e.g., `1, 3-5`) to capture and persist only the requested turns (unselected turns are never written to IndexedDB).
- **PDF export & settings:** Isolated print preview with Light and Dark themes, paper size (`A4`, `Letter`, `A3`), orientation (`portrait`, `landscape`), margins (`5–40 mm`), typography/font size controls, native MathML + offline KaTeX math rendering, Dark-theme SVG contrast adaptation, and searchable/selectable ordinary text via Chrome Print / Save as PDF.
- **Markdown export:** Same-session re-export to UTF-8 GFM + LaTeX (`.md` for text-only, `.zip` with deduplicated local assets when images/diagrams are present) without recapturing.
- **Integrity & diagnostics:** Conversion statistics (messages, code blocks, equations, tables, visuals, warnings), bounded categorized omission/fallback warnings (`O(maxItems)` collector preserving omission priority), strict mode blocking on detected omissions or unknown entire-conversation coverage, explicit confirmation before exporting partial captures, cancellation, scroll restoration, and automatic session cleanup.

## Production Readiness Audit & Verified Scalability Benchmarks

**Audit Summary (baseline `b4b5ee1`, feature-frozen):**
- **Security:** **PASS** — MV3 least privilege (`activeTab`, `scripting` only; zero host permissions or content scripts), `0` production runtime vulnerabilities (`pnpm audit --prod`), `0` `fflate` extraction symbols in the production bundle, `0` unsafe DOM sinks (`innerHTML`, `dangerouslySetInnerHTML`, `eval`), strict HTML/SVG/MathML sanitization, and strict Zod + sender/tab/frame/document IPC validation. (`3` dev-only moderate advisories in `css-what@8.0.0` under `wxt` are not shipped in the extension bundle.)
- **Privacy:** **PASS** — 100% local capture, IndexedDB storage, and export; zero remote backend, accounts, or telemetry; `credentials: "omit"` and `redirect: "error"` on same-origin asset reads; `0` `console.*` logging in production code; privacy-safe allowlisted diagnostics; deterministic IndexedDB, blob, and object-URL cleanup.
- **Performance:** **PARTIAL** — All automated and synthetic Chromium scalability gates pass (`303` automated tests: `156` unit + `122` integration + `25` E2E), while live interactive Windows Chrome Save-as-PDF on a real ~1,000-page conversation remains pending manual acceptance.

**Verified Synthetic Chromium Benchmarks (not a guarantee of live 1,000-page conversations):**
- **Text-heavy PDF:** `107` / `507` / `1,014` actual A4 pages (headless Chromium `page.pdf()`).
- **Mathematics-heavy PDF (ADR 086):** `101` / `501` / `1,001` actual A4 pages; `15,001` KaTeX equations rendered with `0` fallbacks.
- **Image-heavy PDF & capture (ADR 087):** `103` / `505` / `1,009` actual A4 pages; `600` unique SVG + raster assets captured end-to-end.
- **Mixed-content acceptance (`tests/integration/scalability-final-acceptance.spec.js`):**
  - `100` actual A4 pages through the full synthetic capture → IndexedDB → reconstruction → `page.pdf()` pipeline (`98` turns, virtualized CodeMirror, math, tables, multilingual/RTL/emoji, `98` raster PNGs & SVGs, strict-mode unknown-coverage blocking and IndexedDB cleanup verified).
  - `505` and `1,005` actual A4 pages in synthetic mixed-content PDF reconstruction benchmarks (`1,005`p peak browser-inclusive Windows Chromium OS Working Set `2,339.6 MiB`, renderer JSHeap `6.0 MiB`).
- **Validated resource ceilings:** `100 MiB` aggregate raster asset ceiling (`93.53 MiB` realistic multi-MiB PNGs accepted; `107.38 MiB` bounded at `96.99 MiB` with `asset-total-limit`), `522,886`-char virtualized CodeMirror recovery, `2,000` mounted turns in incremental capture, `~1.95M`-char multilingual segmented IPC (`8 MiB` / `92 × 90 KiB` parts), and `100,000` bounded diagnostics.

## Known Limitations, Troubleshooting & Outstanding Manual Gates

- **Live Functional and Fidelity Acceptance — PARTIAL PASS (Owner Public Beta Acceptance, 17 December 2026):**
  - **Verified:** Latest **82-page live PDF** generated successfully; previously missing `Python Agent` and `verify_gemini.py` code endings are **present**; representative tables, mathematics, multilingual content, code, and SVG diagrams rendered successfully (without claiming complete conversation coverage).
  - **Outstanding (retained in known-issues backlog; not marked passed):** Shared-conversation `unproven-edge` incomplete-coverage warning, cross-origin image capture limitations (ADR 063), live interactive 1,000-page Chrome export verification, and remaining live compatibility and completeness acceptance tests.
  - **Public Beta scope decision:** On 17 December 2026, the owner accepted this partial fidelity and performance status for **Public Beta distribution** (not unconditional full production acceptance). Remediation of these documented limitations will be prioritized from actual user feedback, except for critical security, privacy, or confirmed content-loss defects requiring immediate attention.
- **Coverage honesty (`unproven-edge`):** Because DOM-only capture does not rely on undocumented private ChatGPT APIs, the extension cannot independently prove a hidden server-side total message count and truthfully labels unverified edges rather than fabricating completeness. The shared-conversation `unproven-edge` coverage warning remains unresolved.
- **PDF save interaction:** PDF generation uses Chrome's native Print / Save as PDF dialog for text searchability and layout fidelity; the user confirms saving in Chrome Print. For Dark theme PDFs, enable **Background graphics** in Chrome's print settings.
- **Cross-origin image limitations (ADR 063):** Supplementary external web-search and recommendation-card thumbnail images are excluded in V1 without adding cross-origin host permissions; inaccessible cross-origin images emit explicit `asset-cross-origin-inaccessible` diagnostics while preserving titles, descriptions, citations, and links. AI-generated images, user-uploaded images, diagrams, charts, and mathematical graphics remain supported.
- **Deferred to V2:** Generic website capture (M3), DOCX/OMML export (M5), multi-format export-all, standalone Settings page, custom headers/footers/TOC, and downloadable JSON/diagnostic reports.
- **Outstanding manual acceptance requirements:** Live interactive Windows Chrome Save-as-PDF on a real ~1,000-page conversation, live fresh-profile verification across ChatGPT layouts (standard, virtualized, transcript `/uc/`, Projects, custom GPTs, shared links), live mid-capture cancellation/cleanup, and Chrome Web Store synthetic screenshots + owner submission approval.

### Troubleshooting
- **Before capturing:** Scroll to the top of the ChatGPT conversation, wait for any active response streaming to finish, and keep the capturing tab open while capture is running.
- **"No conversation messages detected":** Confirm you are on `https://chatgpt.com` with an open conversation that has finished loading, then retry.
- **Stale session or after rebuilding:** Click **Clear session** in the popup to release temporary IndexedDB data; after running `pnpm build`, click **Reload** on the extension card in `chrome://extensions` before reopening the popup.
- **Strict mode blocked export:** Review the reported omission or `unproven-edge` coverage warning in the popup; disable strict mode only if you intentionally want to review and export with documented warnings.

## Privacy, Local Data Retention & Voluntary Feedback

- **Privacy & retention:** All capture and conversion occur locally in Chrome with zero telemetry, accounts, or conversion servers. Temporary capture chunks and assets are stored only in extension-origin IndexedDB for the active session, purged on **Clear session** / cancel / session end, and swept after `>= 24` hours of inactivity on extension startup or activation. Object URLs are revoked automatically. See [docs/PRIVACY_POLICY.md](docs/PRIVACY_POLICY.md) (hosted: https://mphanee432-tech.github.io/convert2pdf/PRIVACY_POLICY.html).
- **Feedback:** Report reproducible Beta issues via [GitHub Issues](https://github.com/mphanee432-tech/convert2pdf/issues) or Chrome Web Store reviews. Include extension version, Chrome version, OS, reproduction steps, expected vs. actual behavior, and sanitized error codes — **never** include private conversation text, credentials, cookies, session tokens, or screenshots containing personal content.

## Installation & Usage (Windows Chrome — Unpacked Extension)

1. Build the extension locally (`pnpm install --frozen-lockfile` then `pnpm build`).
2. Open `chrome://extensions` in Windows Chrome and enable **Developer mode**.
3. Click **Load unpacked** and select `.output\chrome-mv3` (the folder containing `manifest.json`).
4. Open Chrome's **Extensions** menu, pin **GPT to PDF** to the toolbar, and open a ChatGPT conversation tab.
5. Scroll to the top of the conversation, click the **GPT to PDF** toolbar icon, choose a capture scope (entire conversation, main content, selected text, or selected messages), and click **Export ChatGPT to Markdown/PDF** while keeping the tab open.
6. After capture finishes, review any warnings and either download Markdown (`.md`/`.zip`) or open **Export PDF (Print Preview)** and choose **Save as PDF** in Chrome's print dialog. After any subsequent `pnpm build`, click **Reload** on the extension card in `chrome://extensions` before reopening the popup.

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
