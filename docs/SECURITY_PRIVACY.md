# Security and privacy

Binding policy: all capture and conversion local. No remote backend, telemetry, accounts, external AI or private captures in coding-agent prompts or CI. Authorized source asset retrieval is permitted only for user-initiated capture; never attach captured content or extracted credentials. No access bypass. See G03/G04/G10 for controlling rules.

## Threats and required controls
| Threat | Required control |
|---|---|
| Malicious DOM / SVG / MathML | Treat as data; sanitize, safe typed rendering, no script or event handlers; prohibit active embeds and unsafe URLs |
| Prompt injection in source | Never treat captured content or page instructions as agent commands |
| Extension message spoofing | Validate schema, sender, tab/job/session/sequence, size; no generic privileged command proxy |
| Cross-origin resources | User-initiated narrow optional origin grants; allowlist schemes, validate redirects, size/MIME; no extracted tokens; report inaccessible resources |
| Preview egress | Local asset URLs, restrictive CSP, no remote fonts/scripts/automatic requests; safe external navigation only |
| Filename/ZIP attacks | Safe basenames/relative asset paths, reject traversal and reserved names; collision-safe naming |
| Resource exhaustion | Bound input sizes, recursion, loops, storage, workers and retry counts; cancellation |
| Private content retention | Per-session storage, expiry, deletion on cancel/end, sweep abandoned sessions; no private content in persistent logs |
| Dependency compromise | Pinned lockfile, license/security review, bundled executable code, minimal dependencies |

## Permissions
Candidate initial manifest: activeTab, scripting, storage, downloads, only as needed by implemented features. Declare optional host patterns if cross-origin capture is implemented; request only the actual origin(s) under a user gesture, not blanket access. Revoke temporary extra grants if acquired solely for a completed session and no other approved need exists. No debugger, cookies, history, broad persistent host access or unrelated tab reading. Never weaken CSP to solve rendering. Audit built manifest, not just source config. Chrome references: https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions and https://developer.chrome.com/docs/extensions/develop/security-privacy/user-privacy.

## Retention lifecycle
Capture chunks, blobs, checkpoints and diagnostics are stored in extension-origin IndexedDB for active sessions; settings only persist in chrome.storage.local. Session end/cancel purges data, releases tab lock, revokes object URLs. Owner-approved provisional expiry applies at 24 hours of inactivity or later, including the exact boundary. Active operations are protected. Cleanup runs on supported activation, startup and interaction opportunities. Browser shutdown prevents a continuous guarantee. A user-downloaded document/JSON/report is intentional permanent output and is not deleted. Reports should use IDs, counts and safe error codes rather than source excerpts or signed URLs. Do not claim forensic erasure or protection against OS/browser access.

M1-04 implements `SessionLifecycleManager` (`src/application/lifecycle.ts`) with `AbortController` propagation, idempotent session-scoped cleanup (reporting `retry-required` honestly on failure), activity-based 24-hour expiry (`>= 24h` threshold, protecting busy sessions and recovering interrupted `closing` sessions), and fixed privacy-safe diagnostic codes. M1-05 wires startup and activation recovery and checks the sender against the extension ID, the native popup identity or the source tab, frame, document and origin. The job retains the bound origin without the source URL path or query. Installed-extension checks cover native-popup authorization, wrong tab/frame/document/session rejection, cancellation, document replacement, tab close and worker restart. The startup test reopens the same Chromium profile and verifies expiry without sending a runtime request.

## Verification
Hostile fixture tests (script/event/iframe/svg/external image/unsafe link), permission allowlist, inspect outbound traffic during capture/preview/export, deny extra permission, tab navigation, worker restart, quota and deletion tests. Distinguish expected site-owned traffic and authorized source asset retrieval from extension egress. Test offline conversion after capture; no broad claim that all site network traffic can be prevented. Report untested controls as unverified.
