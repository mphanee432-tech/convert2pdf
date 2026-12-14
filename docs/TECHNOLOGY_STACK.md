# Technology stack and dependency evaluation

Baseline choices: TypeScript strict, WXT + React, Vite through WXT, MV3, pnpm, Node.js 24 LTS development, Git, Zod, IndexedDB, Vitest, Playwright, ESLint/Prettier. Single package and Windows first. Production runtime needs only Chrome; no Node server.

| Candidate | Use | Evaluation gate |
|---|---|---|
| Native DOM + MutationObserver | semantic/dynamic capture | order, virtualized fixtures, repeated text |
| Mozilla Readability | generic main content | no loss of equations/tables; use clone, fallback |
| DOMPurify | HTML/SVG sanitization | malicious markup and safe math/media fixtures |
| unified/remark + remark-gfm/math | Markdown | correct escaping, nested content, LaTeX/HTML fallbacks |
| KaTeX (`katex@0.19.1`, MIT) | approved offline MathML-only PDF math fallback (ADR 062; MathJax not introduced in production) | complex math, strict MathML sanitization, zero remote fonts/CDNs, bounded resources, print-preview-only chunk (`+~260 kB`) |
| docx.js | OOXML and OMML | actual Word editable math, native tables, valid package |
| PDFKit + fontkit | archived direct PDF experiment, deferred for V1 | reconsider only with verified fonts, shaping, layout and resource evidence |
| pdf-lib | PDF merge/manipulation candidate | measured fidelity, no primary layout assumption |
| Browser print + reconstructed HTML | approved primary V1 PDF architecture, ADR 035 | searchable text, fidelity, paginated corpus and user-confirmed save |
| fflate | ZIP | asset paths, bounded memory, archive validation |
| Dexie | IndexedDB abstraction | transactions, quota, browser compatibility |
| Noto / suitable math fonts | Unicode and math | font license, coverage, glyph shaping, bundle size |
| PDF.js | testing PDF | text/metadata inspection; not authoring |

No candidate library is approved merely by being listed. Before adding, verify installed version's SPDX/license and transitive notices, browser/extension bundling, vulnerabilities, maintenance, size and reproducible lockfile. Record exact versions and reasons. Free/open-source only; distribution license deferred. Do not introduce AI conversion APIs or remote scripts. Do not bundle all fonts without measured justification.

## Setup references
- https://wxt.dev/guide/installation (initializer, dev/build)
- https://wxt.dev/api/cli/wxt-init (CLI options)
- https://playwright.dev/docs/chrome-extensions (bundled Chromium + persistent context)
- https://nodejs.org/en/download
- https://pnpm.io/installation
- https://git-scm.com/download/win
- https://developers.openai.com/cookbook/examples/codex/iterating-development-workflows-with-codex

Use current compatible stable versions at initialization and lock them. Production debugger permission excluded in proposed baseline; do not add without owner approval. Native print is the approved V1 PDF route. Renewed direct PDF work requires separate approval and comparative fidelity evidence. Word-specific compatibility may require manual verification in actual Word; LibreOffice is a useful free interoperability check, not proof of Word behavior.
