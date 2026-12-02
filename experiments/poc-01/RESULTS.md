# POC-01 results — static capture to Markdown

**Milestone M0 · 2026-12-02 · Verified and completed**

## Objective

Test whether a Chrome toolbar action can capture a bounded synthetic document into a versioned draft UDM and produce a local UTF-8 Markdown file. The hypothesis is that native DOM extraction, runtime schema validation and a small serializer can preserve known content without persistent host access, a service or file-download permission.

## Environment

Windows, Node.js 26.8.1, pnpm 12.6.0, WXT 0.21.5, React 19.3.1, Zod 4.6.7, TypeScript 5.9.3, Vite 8.4.0, Vitest 5.1.2 and Playwright 1.65.1. Chromium revision 1255 (Chrome for Testing 159.0.8154.6) ran in disposable profiles and wrote test downloads under D:/DevCache/Playwright. The existing Node.js 24 LTS baseline remains untested. The owner previously tested INIT-001 in regular Chrome 158.0.8127.108. No package versions changed.

## Fixture and oracle

The Node development server binds to 127.0.0.1 on an OS-assigned port and serves only /poc-01/fixture.html. The extension requires that route, the marked main element and the active top-frame document. The route and marker scope the experiment. They are not authentication.

The independent oracle in [the Playwright tests](../../tests/e2e/fixture.spec.js) checks 12 top-level blocks, nested block order and IDs, headings, inline marks, nested lists starting at 3, two distinct repeated paragraphs, exact combining and multilingual code points, mathematical Unicode, and indentation, trailing spaces and backticks in the code block. It checks the safe link, the retained unsafe-link label, table rows and the exact exported UTF-8 bytes. Unsupported canvas content and subscript formatting produce warnings. The subscript label is retained as text.

## Implementation-time automated verification

| Command | Exit | Result | Elapsed |
|---|---:|---|---:|
| pnpm typecheck | 0 | Strict TypeScript and WXT preparation passed | 21.3 s |
| pnpm lint | 0 | ESLint and Prettier passed, including POC source, tests and fixture tooling | 18.5 s |
| pnpm test | 0 | 7 tests across 2 files | 11.9 s |
| pnpm build | 0 | Chrome MV3 production build, 323,364 bytes in 5 files | 5.5 s |
| pnpm test:e2e | 0 | Rebuilt production output and passed all 5 Playwright tests with zero retries | 26.5 s |

Playwright measured 22.6 seconds for the test run, including 7.3 seconds for the actual toolbar download test. A final fixture-only formatting change encoded the two trailing source spaces as HTML entities. Prettier passed and a fresh production build passed all 5 Playwright tests again in 23.7 seconds. The toolbar download test took 7.0 seconds in that run. The isolated profile directory was empty after the run. The fixture server command also returned HTTP 200 for the printed URL and 404 for the root path in a separate smoke check. These runs verified implementation commit 3d46a037ce98351da062133d8e428168fdb5ad1f.

## Security and download evidence

- The unpacked production MV3 manifest declares exactly activeTab and scripting. It includes no host or optional permissions, background worker, persistent content scripts, externally connectable entry, downloads permission or CSP override.
- Capture runs after the popup button is pressed, in Chrome's default isolated world. The caller checks the active tab URL and verifies the returned top-frame document ID and active tab again before serialization. The schema rejects malformed or over-limit payloads and unsupported versions. The DOM capture stops with an error at its node, character, or depth budget and does not return a truncated document.
- Browser automation used the documented DevTools extension action on the fixture tab. It opened the native toolbar popup, dispatched a mouse click to the production popup, waited for the Chrome download completion event, and compared the downloaded bytes. The observed Blob URL belonged to the extension. The only HTTP request observed on the fixture page and during the monitored popup conversion was the fixture load. The download event verified the browser-suggested filename gpt-to-pdf-poc-01.md. The popup itself reports a request and tells the user where to check.
- The capture code reads text and selected attributes, ignores active markup, validates HTTP(S) URLs without credentials and never follows links or fetches content. A Blob URL is revoked after the handoff window. The tests clean up their profiles and downloaded bytes. Manual exports are intentional files outside that cleanup.

## Failed approaches and limits

Opening popup.html directly remains useful for a rendering and rejection check. Chrome grants temporary tab access through the extension action. The first browser run exposed two incorrect assertions about outer HTML indentation and the directly opened popup's out-of-scope message. The first DevTools probe used a page target ID. Chromium accepted the same command using the fixture's tab target ID, and the final suite exercises that path. [Chrome activeTab documentation](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) · [DevTools extension action](https://chromedevtools.github.io/devtools-protocol/tot/Extensions/#method-triggerAction)

The draft schema covers ordered blocks, supported marks, lists, code, safe links and simple header-row tables. It has no rich style, direction/language metadata, asset references, complex tables, semantic equation nodes, streaming reader, migrations or resumable jobs. It checks visible fixture markup and collapses HTML layout whitespace in prose. Code fidelity is measured against the DOM; HTML parser newline handling occurs before capture. A fenced block whose DOM text lacks a terminal newline gets a warning because the closing fence requires one. Inline bold, italic and strike use fixed HTML tags supported by GFM. Broader renderer compatibility, visual bidi shaping, exact representation for other code shapes and results outside the fixture need their own evidence.

## Windows Chrome reproduction steps

Run these commands in PowerShell from the repository root with the existing toolchain.

    pnpm build
    node .\experiments\poc-01\serve-fixture.mjs

Open the exact URL printed by the running server. The fixture server CLI smoke check used http://127.0.0.1:55247/poc-01/fixture.html. The port changes on restart, so use the printed URL for your run. Leave that PowerShell window running while testing.

1. Open chrome://extensions, enable **Developer mode**, and use **Reload** on the existing unpacked GPT to PDF card. For a fresh load, select **Load unpacked** and use G:\AI Tools and Resources\Gpt To PDF\Projects\.output\chrome-mv3.
2. Select the fixture tab, open **GPT to PDF** from the toolbar, and click **Capture fixture and download Markdown**. Expect a download-request status and warnings for the unsafe link, the embedded canvas and unsupported inline formatting.
3. Open Chrome Downloads with Ctrl+J. Expect gpt-to-pdf-poc-01.md. If prompted, select D:\Exports. To prompt for the location before testing, enable **Ask where to save each file before downloading** in chrome://settings/downloads. If the browser already saved the file, use **Show in folder** and copy it to D:\Exports. Chrome may suffix the filename when a file already exists.
4. Open the Markdown in a UTF-8 editor. Check the heading **Static capture**, the multilingual line, both **Genuine repeat.** paragraphs, list numbering starting at 3, code indentation and the four-backtick fence. Check the local reference and confirm **Blocked link** is plain text. Check both table data rows.
5. Append #other to the fixture URL, reopen the toolbar popup and try capture. It should request the fixture and produce no second download. Return to the exact printed URL and confirm export works again.
6. Check the extension card's **Errors** entry if Chrome shows it. Record your Chrome version, download outcome and filename, warnings, rejection check and unexpected errors. Report only synthetic content.
7. Stop this fixture server with Ctrl+C in its PowerShell window.

## Owner Windows Chrome verification — 2026-12-02

- The owner built and reloaded the production extension in regular Windows Chrome, started the synthetic fixture server, and used `http://127.0.0.1:52676/poc-01/fixture.html`. The updated toolbar popup and capture button rendered correctly. The owner triggered and repeated successful Markdown downloads.
- Screenshot evidence confirmed all three expected warnings. The unsafe link destination was omitted and its label retained. The embedded item was omitted. Unsupported inline content was reduced to text or omitted.
- Capture from ChatGPT was rejected. Adding `#other` left the fixture accessible but blocked capture. The owner confirmed that rejected captures produced no additional file. Removing the fragment restored capture and download.
- A stale port caused the initial connection failure. An added `utm_source` query parameter later caused HTTP 404. Using the exact URL printed by the current server resolved both issues without a code change. The owner observed no unexpected extension errors.
- The last recorded regular Chrome version was 158.0.8127.108 during INIT-001. The exact POC-01 Chrome version was not independently rechecked.

### Exported-file comparison

ChatGPT independently inspected the owner's two uploaded synthetic exports, `gpt-to-pdf-poc-01.md` and `gpt-to-pdf-poc-01 (2).md`, and compared both byte-for-byte against the fixture oracle. The expected size and the size of each file were 571 bytes. Both matched the expected UTF-8 output exactly and had SHA-256 `24f16e2699b6fc7f84d4a46dc0e0d9f92d0580ca89cca9d69d434fba196af387`. Codex recorded that comparison as supplied evidence. The downloads and screenshots were kept out of the public repository.

## Acceptance assessment

| POC-01 fixture subset | Evidence |
|---|---|
| AC-04 | The comparison verified heading hierarchy, combining characters, Telugu, Hindi, Arabic and Chinese text, mathematical Unicode, both genuine repeats, and code indentation and trailing spaces. |
| AC-10 | The UTF-8 output matched the oracle, including bold, italic and strikethrough representations, ordered and nested lists, Markdown escaping, four-backtick fences, the safe link, removal of the unsafe destination, and both table data rows. |
| AC-14 | Chrome automation confirmed the completed download and safe suggested filename. The owner repeated the download, and both independently compared files matched. |
| AC-17 | The MV3 manifest declares exactly activeTab and scripting. The monitored automated run observed only the fixture HTTP request. The owner confirmed expected warnings and rejected captures on ChatGPT and the fragment variant, followed by successful recovery. |

POC-01 is verified and completed. The byte match measures this synthetic fixture's expected output, including its diagnosed omissions and fallbacks. Full V1 release gates remain open.

## Closure checks

Codex reran pnpm lint and pnpm test. Both exited 0, with 7 Vitest tests passing in 20.34 seconds. Codex inspected the existing production manifest and confirmed MV3 and exactly activeTab and scripting. Typecheck, build and Playwright results above are from the implementation checkpoint.

## Recommendation and remaining decisions

Review the closure evidence before separately approving POC-02/03. For the next approved dynamic-capture experiment, use the static fidelity, warning, download and permission checks as a regression baseline and measure capture order and completeness under incremental loading and virtualization. The UDM remains provisional. Renderer compatibility, complex HTML, semantic equations, dynamic capture and virtualized conversations remain outside the verified scope.
