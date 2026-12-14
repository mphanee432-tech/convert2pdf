# GPT to PDF — Public Beta 1.0.0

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
The owner-reported Phase B6 baseline: 34 unit, 45 integration and 13 E2E tests passed across multiple runs. Separate synthetic benchmarks captured 2,000,000 characters and rendered PDFs of 107, 507 and 1,014 A4 pages. These are historical fixture results, not guarantees or final-candidate certification. The later CodeMirror fix, diagnostic removal, metadata, icon and development-control cleanup require applicable final verification. Confirm both previously truncated live Python code blocks, manual math/list/multilingual fidelity, popup behavior, cancellation and strict mode. Record actual results; do not waive critical security, privacy or silent-content-loss issues because of Beta status.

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
