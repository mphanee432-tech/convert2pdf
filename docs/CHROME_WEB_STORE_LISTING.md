# Chrome Web Store Listing & Compliance Package — GPT to PDF (Public Beta)

> **Status:** Public Beta listing draft merged from `beta-pack/CHROME_WEB_STORE_BETA_COPY.md` (ADR 078). Do **not** submit to the Chrome Web Store until final owner verification, manual Windows Chrome acceptance, and explicit owner publication approval are complete.

---

## 1. Store Listing Metadata

- **Extension Name:** `GPT to PDF — BETA`
- **Version:** `1.0.0` (numeric Chrome Web Store version; synced with `package.json` and built `manifest.json`)
- **Visibility:** Public
- **Category:** Productivity (choose the applicable productivity category offered by the dashboard)
- **Language:** English
- **Manifest Short Description (91 / 132 chars):**
  `Export ChatGPT conversations to PDF and Markdown locally. THIS EXTENSION IS FOR BETA TESTING.`

### Detailed Store Description

THIS EXTENSION IS FOR BETA TESTING.

Save your ChatGPT conversations as readable PDF and Markdown documents, directly from Chrome. GPT to PDF is an independent, unofficial extension designed for people who want to keep useful AI conversations for study, work and personal reference.

**What you can do**
- Export an accessible conversation or select the text and messages you need.
- Keep headings, lists, tables, code blocks and multilingual text in supported exports.
- Preserve supported mathematical expressions, diagrams, images and links where available.
- Preview PDFs, choose supported layout settings and save using Chrome's print dialog.
- Review capture warnings and use strict mode to block detected required fidelity violations.

**Privacy-first design**
Capture and conversion take place locally in your browser. There is no conversion server, account requirement, telemetry or external AI service. Temporary capture data is managed locally; your saved documents stay under your control. Some source assets may be inaccessible due to browser permissions.

**How to use**
1. Open a ChatGPT conversation in Chrome.
2. Click the GPT to PDF extension icon and choose a capture scope.
3. Capture the conversation, review warnings and select PDF or Markdown.
4. For PDF, review the preview and choose Save as PDF in Chrome's print dialog.

**Beta limitations**
This is an early release, not a guarantee of complete or identical exports. Dynamic conversations, inaccessible images, interactive widgets and unsupported graphics may require fallbacks or be omitted with warnings where detected. Check important exported content against the original, especially long code blocks and mathematical expressions. ChatGPT is the only supported website in this Beta. Generic website and Word/DOCX export are not included.

**Feedback**
Help improve the extension by reporting reproducible issues through the project's GitHub Issues page or Chrome Web Store reviews. Please do not include private conversations, credentials or sensitive screenshots in reports.

GPT to PDF is free and independently developed. It is not affiliated with, endorsed by or an official product of OpenAI.

---

## 2. Single-Purpose Statement

Export user-selected accessible ChatGPT conversation content to local PDF or Markdown files.

---

## 3. Permission Justifications (Chrome Web Store Review Form)

| Permission | Justification |
|---|---|
| `activeTab` | Temporarily access the active tab after the user invokes the extension to capture requested conversation content. Prevents background access to unrelated tabs or browsing history. |
| `scripting` | Execute the packaged local capture logic (`/chatgpt-capture.js`) in the authorized active tab's top frame upon user-initiated capture to read accessible conversation content. |

- **Host permissions:** None (`[]`).
- **Remote code:** No. All executable JavaScript and CSS are bundled inside the extension ZIP package.

---

## 4. Chrome Web Store Privacy Practices Questionnaire

> Do not paste placeholders into the live dashboard. Complete privacy disclosures based on the final implementation; local processing does not remove the obligation to disclose handled website content accurately. This draft is not a completed privacy questionnaire or a claim of store approval.

- **Does the extension collect or transmit any user data off-device?** **No.**
  - Personally identifiable information: **Not collected**
  - Health / financial / authentication / personal communications / location / web history / user activity / website content: **Not collected or transmitted off-device** (note: review Chrome Web Store's website-content disclosure guidance for local active-tab processing prior to submission).
- **Certifications:**
  - I do not sell or transfer user data to third parties: **Yes**
  - I do not use or transfer user data for purposes unrelated to the item's single purpose: **Yes**
  - I do not use or transfer user data to determine creditworthiness or for lending purposes: **Yes**
- **Privacy Policy URL:** `https://mphanee432-tech.github.io/convert2pdf/PRIVACY_POLICY.html`
- **Support URL:** `https://github.com/mphanee432-tech/convert2pdf/issues`
- **Homepage / Website URL:** `https://mphanee432-tech.github.io/convert2pdf/` (Repository: `https://github.com/mphanee432-tech/convert2pdf`)

---

## 5. Pre-Submission Owner Asset Checklist

Before uploading the Chrome Web Store ZIP package (`.output/gpt-to-pdf-1.0.0-chrome.zip`), the owner should verify:

- [x] Extension toolbar & management icons (`16×16`, `32×32`, `48×48`, `128×128` PNG in `public/icon/`, registered in `manifest.icons` and `manifest.action.default_icon`); review store icon (`128×128` PNG) for third-party mark resemblance before submission.
- [x] MIT License (`LICENSE`, `public/LICENSE`, `"license": "MIT"`, ADR 077) and `THIRD-PARTY-NOTICES.txt` bundled in ZIP.
- [ ] Chrome Web Store screenshots (`1280×800` or `640×400` PNG/JPEG) capturing actual final Beta UI using synthetic, nonprivate content only.
- [x] Public HTTPS Privacy Policy URL hosting `docs/PRIVACY_POLICY.md` (`https://mphanee432-tech.github.io/convert2pdf/PRIVACY_POLICY.html`).
- [x] Public GitHub Issues support URL (`https://github.com/mphanee432-tech/convert2pdf/issues`) and homepage URL (`https://mphanee432-tech.github.io/convert2pdf/`); supply developer account email in the Chrome Web Store dashboard as required.

Official guidance: https://developer.chrome.com/docs/webstore/cws-dashboard-distribution
