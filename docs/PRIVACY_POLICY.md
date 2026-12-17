# Privacy Policy — GPT to PDF

**Effective date:** December 14, 2026
**Applies to:** GPT to PDF — Public Beta 1.0.1 Chrome Extension (Manifest V3)

## 1. Local-Only Processing

GPT to PDF operates entirely locally inside your Chrome browser. When you initiate an export, accessible conversation content from the active tab is accessed, processed, and temporarily stored locally in your browser strictly to generate your requested PDF or Markdown file. Conversation content is **not** collected remotely by the developer.

- **No remote backend:** Conversation text, code, mathematics, images, and exported documents are never uploaded to any developer server or third-party conversion service.
- **No accounts or tracking:** The extension does not require sign-in and does not collect analytics, telemetry, crash reports, usage metrics, or browsing history.
- **No external AI APIs:** Capture and export are deterministic and run locally without sending your content to any external AI service.
- **No data sale or transfer:** Because conversation content is processed strictly locally and not collected remotely by the developer, the extension never sells, rents, or transfers user data to third parties.

## 2. Permissions Used

GPT to PDF requests only the minimum Manifest V3 permissions required for user-initiated capture:

- **`activeTab`:** Grants temporary access strictly to the currently active browser tab at the moment you click the extension icon and initiate a capture. The extension cannot read other tabs or access websites in the background.
- **`scripting`:** Injects the local capture script into the active tab only after you start a capture, so the extension can read the visible/virtualized conversation structure and extract text, code, math, tables, and accessible visuals locally.

GPT to PDF does **not** request `cookies`, `history`, `debugger`, `tabs`, `webRequest`, or persistent `<all_urls>` / host permissions.

## 3. Data Storage and Retention

- **Temporary session storage:** During an active capture and export session, captured document chunks, accessible binary image/SVG assets, checkpoints, and privacy-safe diagnostic counts are stored temporarily in your browser's local extension-origin IndexedDB storage.
- **Automatic cleanup:** Temporary session data is deleted when you click **Cancel**, click **Clear session**, close or navigate away from the source tab during capture, or after 24 hours of session inactivity (cleaned on the next extension activation, startup, or interaction).
- **Intentional exports:** PDF, Markdown (`.md`), or ZIP (`.zip`) files that you explicitly save or download remain on your local device under your control and are not automatically deleted by the extension.
- **Diagnostic safety:** Internal diagnostic messages record structural codes and counts only, not private conversation text.

## 4. Network Requests

- The extension makes **zero** telemetry, update-check, analytics, or remote-font requests.
- During a user-initiated capture, the extension may fetch accessible same-origin visual assets already referenced by the active conversation (such as generated images or diagrams) locally with `credentials: "omit"` and `redirect: "error"` solely to embed them into your local export.
- Print preview renders strictly from local extension assets and local `blob:` URLs with no automatic remote network requests.

## 5. Security Safeguards

- Captured HTML, SVG, MathML, and URLs are treated as untrusted data and sanitized before rendering.
- Executable scripts, inline event handlers, and unsafe URL schemes are stripped or rejected.
- All runtime libraries (React, Zod, fflate, KaTeX) are bundled locally inside the extension package; no remote code is ever loaded or executed.

## 6. Contact and Support

For privacy questions, bug reports, or support regarding GPT to PDF, use GitHub Issues: https://github.com/mphanee432-tech/convert2pdf/issues

**Important:** GitHub Issues are public. Do **not** submit private conversations, personal data, API keys, credentials, cookies, session tokens, private exports, or screenshots containing sensitive information in public support requests.
