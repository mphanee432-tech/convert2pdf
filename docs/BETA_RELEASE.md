# GPT to PDF — Public Beta 1.0.1

Decision approved: 2026-12-14. Status: planned public Beta; not yet published. Final acceptance and publication authorization remain required.

## Purpose
Validate a free, independent Chrome extension for exporting accessible ChatGPT conversations to readable PDF and Markdown documents. Collect voluntary feedback to improve reliability before a stable release.

## Approved scope
- Entire accessible conversation, selected text and selected messages; PDF and Markdown from the same capture session.
- Preserve meaningful text, roles, ordering, headings, lists, tables, code whitespace and multilingual text. Recover supported equations, diagrams, images and links where accessible.
- PDF print preview, supported layout settings, capture progress, cancellation and explicit fidelity warnings.
- ChatGPT only. Generic websites, DOCX and additional features are deferred. No backend, accounts, payments, telemetry or external AI APIs.
- Free distribution; MIT license approved by owner. Verify LICENSE, copyright holder and notices in final package before claiming license implementation complete.

## Known limitations
Chrome's native print dialog requires user confirmation to save a PDF. DOM-only extraction cannot guarantee access to every message or active-branch content. Some externally hosted thumbnails, unsupported graphics, interactive controls and inaccessible source content may be omitted or converted to static representations. Inspect coverage and fidelity warnings and use strict mode when omissions are unacceptable. Keep the original conversation; verify important code and equations against it. Do not promise exact visual reproduction or universal export success.

## Evidence and outstanding gates
Baseline `b4b5ee1` (`303` automated tests: `156` unit, `122` integration, `25` E2E; Security **PASS**, Privacy **PASS**, Performance **PARTIAL**). Synthetic Chromium benchmarks verified `107`/`507`/`1,014` text pages, `101`/`501`/`1,001` math pages (`15,001` equations), `103`/`505`/`1,009` image pages (`600` assets), `100`p full mixed capture-to-PDF + `505`p/`1,005`p mixed reconstruction, `100 MiB` raster ceiling, and `522,886`-char CodeMirror recovery. These are synthetic benchmark results, not guarantees of complete live capture or 1,000-page live export support.

**Live Functional and Fidelity Acceptance: PARTIAL PASS**
- **Verified:** Latest 82-page live PDF successfully generated; previously missing `Python Agent` and `verify_gemini.py` code endings are present; representative tables, mathematics, multilingual content, code, and SVG diagrams rendered successfully.
- **Outstanding (retained in known-issues backlog; not marked passed):** Shared-conversation `unproven-edge` incomplete-coverage warning, cross-origin image capture limitations (ADR 063), live interactive 1,000-page Chrome export verification, and remaining live compatibility and completeness acceptance tests.

**Owner decision — 17 December 2026:** The owner explicitly accepts the documented partial fidelity and performance status for **Public Beta distribution** (not unconditional full production acceptance). Do not reopen development for these limitations at this stage; prioritize remediation based on actual user feedback, except for critical security, privacy, or confirmed content-loss defects requiring immediate attention. All outstanding items remain in the known-issues backlog, and no unverified acceptance criterion is marked passed.

## Privacy and feedback
Local-only capture and conversion. Temporary session data is held locally, with cleanup and expiry; downloaded files remain under the user's control. Authorized asset retrieval is subject to browser permissions; source websites may make their own network requests. Use the existing reviewed privacy policy, confirm its accuracy for the final candidate, and host it at a public HTTPS URL before submission.

Use GitHub Issues and Chrome Web Store reviews for voluntary feedback. Ask for extension version, Chrome version, OS, steps to reproduce, expected/actual behavior and sanitized error codes. Never request private conversation text, API keys, cookies, session tokens, private exports or screenshots containing personal content. No new telemetry or automatic reporting.

## Release gates
- [ ] Merge approved Beta metadata and documentation; check final generated manifest and icons.
- [ ] Verify MIT LICENSE and third-party notices in the release ZIP.
- [ ] Pass final affected automated and manual acceptance checks; disclose remaining nonblocking limitations.
- [ ] Prepare original store assets using synthetic content; review branding for third-party marks.
- [ ] Supply real GitHub repository/Issues URL, support contact and public privacy policy HTTPS URL.
- [ ] Obtain owner approval to commit/push/tag/publish and submit for Chrome Web Store review.

## After launch
Triage feedback, fix confirmed defects, and retest affected functionality. Keep feature freeze until validated feedback supports scope changes. Stable release requires an explicit owner decision and evidence of reliability; no arbitrary launch date or adoption target.

Official guidance: https://developer.chrome.com/docs/webstore/cws-dashboard-distribution
