# POC-08 — Large-document performance feasibility

**Milestone:** M0 · **Date:** 2026-12-04 · **Status:** **Administratively closed by owner approval with documented limitations**; 100/500/1,000-page PDF targets remain **Blocked** (`AC-19` Partial/Blocked; 1,000-page target unchanged).

This experiment measures actual scalability, resource consumption, and safe operating limits of the existing capture, validation, HTML reconstruction, Markdown, DOCX, and development-time Chromium print prototypes without weakening validation bounds, bypassing safety stops, or silently segmenting documents.

## 1. Environment and safety limits

- **Hardware:** `Intel(R) Core(TM) i5-8250U CPU @ 1.60GHz` (4 cores / 8 logical), **7.84 GiB** installed physical RAM, **0.47–0.92 GiB** (`469.5–915.2 MiB`) available physical RAM during execution.
- **Disk free space:** `C:` 18.70 GiB, `D:` 162.38 GiB, `G:` 123.72 GiB.
- **OS & runtimes:** `Microsoft Windows 11 Pro 10.0.26300`, `Node.js v26.8.1` (documented baseline remains Node.js 24 LTS), `pnpm 12.6.0`, `Playwright 1.65.1`, `docx 9.16.2`, `katex 0.19.1`, `Python 3.14` (stdlib ZIP/XML verification; `pypdf` unavailable in system Python 3.14).
- **Memory measurement distinction:**
  - **System available RAM:** sampled via Win32 `GlobalMemoryStatusEx` (`readyMiB`, `minimumAvailableMiB`).
  - **Process working set:** sampled every 250 ms via `Get-Process` (`sampledPeakWorkingSetMiB`, summed across child process tree for browser modes).
  - **Node.js process memory & JS heap:** recorded at child exit via `process.memoryUsage()` (`rss`, `heapTotal`, `heapUsed`, `external`, `arrayBuffers`).
- **Temporary experiment safety limits (not approved production limits):**
  - Non-browser stages (`source`, `docx`): preflight available RAM `>= 512 MiB`, active floor `384 MiB`, working-set cap `310 MiB`, Node heap cap `--max-old-space-size=192`, wall timeout `30 s`, evidence disk cap `128 MiB`.
  - Browser stages (`capture`, `pdf`): preflight available RAM `>= 1,024 MiB`, active floor `512 MiB`, working-set cap `700 MiB`, wall timeout `75 s`, evidence disk cap `128 MiB`.
  - Rationale: with `< 1 GiB` free physical RAM on an 8 GiB Windows host, temporary preflight safeguards conservatively blocked Chromium launch to reduce memory-pressure risk (this does not prove Chrome would necessarily have crashed without those safeguards).

## 2. Workloads and calibration

Deterministic synthetic workloads in `experiments/poc-08/workloads.mjs` reuse `experiments/poc-04-07/oracle.json`, `experiments/poc-05/fixtures.ts`, and `experiments/poc-05/synthetic-chart.png` (1,500 B). Each section has predictable `POC08 SECTION 0001..NNNN` and `POC08 END 0001..NNNN` markers with forced page breaks (`break-before: page`) designed to calibrate 1 section ≈ 1 A4 portrait page (`100`, `500`, `1,000` target pages).

| Workload | Per-section shape | 100-page shape | 500-page shape | 1,000-page shape |
|---|---|---|---|---|
| `text` | 1 heading + 4 paragraphs | 500 blocks, 77,900 B text | 2,500 blocks, 389,500 B text | 5,000 blocks, 779,000 B text |
| `mixed` | 1 heading + 1 Unicode p + 1 equation + 1 code + 1 table (4 cell p) + 1 end p | 1,000 source blocks (600 top-level), 100 eq/tbl/code, 16,151 B | 5,000 source blocks (3,000 top-level), 500 eq/tbl/code, 80,651 B | 10,000 source blocks (6,000 top-level), 1,000 eq/tbl/code, 161,301 B |
| `image` | 1 heading + 2 chart images (1,500 B unique) + 1 end p | 400 blocks, 200 image draws (300,000 B occ.) | 2,000 blocks, 1,000 image draws (1,500,000 B occ.) | 4,000 blocks, 2,000 image draws (3,000,000 B occ.) |

## 3. Actual benchmark matrix

Timing below reports **in-process stage duration** (`trial.mjs`, excluding child process spawn) alongside **sampled peak working set** and **Node RSS / JS heap** where executed. Evidence artifacts were written to `D:\DevCache\poc-08-evidence` (peak tree size `132.7 KiB`).

| Workload | Target pages | Actual pages | Format / stage | Duration (in-process) | Peak resource use | Output size | Fidelity | Status | Limitation |
|---|---:|---:|---|---|---|---|---|---|---|
| `text` | 100 | N/A | `source` (val + HTML + MD) | val 108.3 ms, HTML 60.7 ms, MD-val 56.1 ms, MD 11.8 ms (wall 5.19 s) | WS 76.4 MiB; RSS 76.4 MiB; heap 17.6 MiB; min avail 400.8 MiB | HTML 129,115 B; MD 79,199 B | 100/100 section & end markers in exact order (HTML & MD) | **Pass** | Non-browser stage only |
| `text` | 100 | N/A | `docx` | val 63.7 ms, docx 243.5 ms (wall 2.96 s) | WS 82.2 MiB; RSS 83.4 MiB; heap 17.6 MiB; min avail 705.0 MiB | 11,633 B | 100/100 section & end markers in exact order (XML verified) | **Pass** | Actual Word open/edit unverified |
| `text` | 100 | N/A | `capture` | — | Preflight avail 832.5 MiB (< 1,024 MiB) | — | Not run | **Blocked** | Host available RAM below 1,024 MiB browser preflight |
| `text` | 100 | N/A | `pdf` | — | Preflight avail 850.2 MiB (< 1,024 MiB) | — | Not run | **Blocked** | Host available RAM below 1,024 MiB browser preflight |
| `text` | 500 | N/A | `source` (validator probe) | val 40.6 ms (failed) | RSS 73.5 MiB; heap 19.2 MiB | — | Rejected before export | **Blocked** | `parsePdfDocument` rejects 2,500 blocks (`pdfBlocks.max(2_000)`) |
| `text` | 500 / 1,000 | N/A | `pdf` / `capture` / `docx` | — | — | — | Not run | **Blocked** | Prior 100-page PDF blocked + validator ceiling at 2,000 blocks |
| `mixed` | 100 | N/A | `source` (val + HTML) | val 445.8 ms, HTML 1,185.4 ms (wall 13.48 s) | WS 82.8 MiB; RSS 82.2 MiB; heap 19.1 MiB; min avail 476.2 MiB | HTML 167,766 B | 100/100 section & end markers in exact order | **Pass** | Markdown Blocked (no equation/image serializer) |
| `mixed` | 100 | N/A | `docx` | val 510.9 ms, docx 2,050.0 ms (wall 9.85 s) | WS 98.8 MiB; RSS 101.0 MiB; heap 22.2 MiB; min avail 415.3 MiB | 12,531 B | 100/100 sections, ends, OMML eq, tables, Unicode exact; **0/100 `codeExactBlocks`** | **Partial** | Trailing `\n` in `code-whitespace` emitted extra `<w:br/>` vs verifier constant; Word unverified |
| `mixed` | 100 | N/A | `capture` | — | — | — | Not run | **Blocked** | POC-01 static capture has no math/image mapping |
| `mixed` | 100 | N/A | `pdf` | — | Preflight avail 479.1 MiB (< 1,024 MiB) | — | Not run | **Blocked** | Host available RAM below 1,024 MiB browser preflight |
| `mixed` | 500 | N/A | `source` (validator probe) | val 23.6 ms (failed) | RSS 72.9 MiB; heap 20.4 MiB | — | Rejected before export | **Blocked** | `parsePdfDocument` rejects 3,000 top-level / 5,000 source blocks (`nodes > 60_000` & `max(2_000)`) |
| `mixed` | 500 / 1,000 | N/A | `pdf` / `capture` / `docx` | — | — | — | Not run | **Blocked** | Prior 100-page PDF blocked + validator ceiling exceeded |
| `image` | 100 | N/A | `source` (val + HTML) | Run 1: val 254.9 ms, HTML 37.8 ms (wall 2.05 s); Run 2: Blocked (469.5 MiB) | Run 1: WS 71.2 MiB; RSS 71.2 MiB; heap 19.6 MiB | HTML 74,715 B | 100/100 section & end markers in exact order (Run 1) | **Pass** (Run 1) / **Blocked** (Run 2) | Markdown Blocked; Run 2 hit 512 MiB preflight floor |
| `image` | 100 | N/A | `docx` | Run 1: val 94.4 ms, docx 817.8 ms (wall 3.94 s); Run 2: Blocked (480.1 MiB) | Run 1: WS 93.4 MiB; RSS 93.4 MiB; heap 20.8 MiB | 15,956 B | 100/100 sections & ends, 200/200 image draws verified (Run 1) | **Pass** (Run 1) / **Blocked** (Run 2) | Run 2 hit 512 MiB preflight floor; Word unverified |
| `image` | 100 | N/A | `capture` / `pdf` | — | Preflight avail 474.4–718.7 MiB (< 1,024 MiB) | — | Not run | **Blocked** | Capture lacks image mapping; PDF blocked by 1,024 MiB RAM preflight |
| `image` | 500 | N/A | `source` / `docx` (probe) | val 197.7–215.3 ms, HTML 152.3 ms, docx 1,634.8 ms | HTML: RSS 80.6 MiB, heap 21.0 MiB; DOCX: RSS 146.8 MiB, heap 69.1 MiB | HTML 360,715 B; DOCX 36,208 B | 2,000 blocks right at schema ceiling; HTML markers exact | **Pass** (non-browser probe) | Browser PDF not attempted; DOCX XML verifier not run on probe |
| `image` | 1,000 | N/A | `source` (validator probe) | val 32.8 ms (failed) | RSS 71.7 MiB; heap 19.7 MiB | — | Rejected before export | **Blocked** | `parsePdfDocument` rejects 4,000 blocks (`nodes > 60_000` & `max(2_000)`) |

*(Note: During Run 1, a PowerShell 5.1 `Start-Process` quirk left `$proc.ExitCode` null until `$proc.Handle` was accessed; Run 2 fixed that handle read. Both runs are preserved in the findings above.)*

## 4. Measured bottlenecks and unresolved limits

1. **Experimental monolithic UDM validation bounds (distinct from production capacity limits):** `parsePdfDocument` (`experiments/poc-05/pdf-udm.ts`) caps `pdfBlocks` at `2,000` and recursive pre-validation at `60,000` nodes / `800,000` characters (`src/poc-01/udm.ts` is even tighter at `30,000` nodes / `400,000` chars; `src/poc-02-03/model.ts` caps capture at `150` messages / `120,000` UTF-16 units / `42` steps / `15 s`). These are experimental prototype validation bounds, not proven production capacity limits; they prevented single-object validation of 500-section `text`/`mixed` and 1,000-section `image` target workloads before any exporter ran.
2. **Temporary host physical RAM preflight safeguards:** With `469.5–915.2 MiB` available RAM during execution, all browser `pdf` and `capture` stages were conservatively blocked by the temporary 1,024 MiB preflight floor (and Run 2 `image` 100-section `source`/`docx` by the 512 MiB floor). Because actual PDF generation did not run, all workloads represent **target** 100/500/1,000-page section counts rather than verified actual PDF page counts.
3. **DOCX memory growth and repeated small-asset caveat:** Reusing a single 1,500 B PNG 1,000 times (`image` 500-section probe) pushed Node RSS to `146.8 MiB` and JS heap to `69.1 MiB` (up from `93.4 MiB` RSS / `20.8 MiB` heap at 100 sections). Repeated use of one small 1,500 B PNG does **not** establish scalability for many distinct large images.
4. **DOCX `0/100 codeExactBlocks` discrepancy (retained):** Inspecting `experiments/poc-05/fixtures.ts`, `experiments/poc-08/verify-artifact.py`, and the preserved `D:\DevCache\poc-08-evidence\mixed-100.docx` artifact confirmed all 100 code paragraphs in `mixed-100.docx` contain the fixture's exact string including its trailing `\n` (`'  function keepWhitespace(x: number) {\n\treturn x + 1;  \n  }\n'`), whereas `verify-artifact.py` compared against `CODE` without the trailing `\n` (verifier expectation mismatch against the fixture's trailing newline). The `0/100` recorded result is retained without rerunning benchmarks or altering exporter behavior.
5. **Unavailable metrics:** Actual browser PDF page counts, PDF pagination timing, and browser cancellation latency at 100/500/1,000-page targets remain unavailable; `pypdf` was also unavailable in system Python 3.14.

## 5. Proposed resource budgets and remediation options (unvalidated proposals only — not approved)

**Unvalidated M1/V1 resource budget proposals (require owner approval and actual browser measurement):**
- Single-pass unsegmented soft target: **≤ 150–200 pages** (or **≤ 2,000 blocks / ≤ 50 MiB total assets**) in a single print-preview DOM or DOCX buffer — **unvalidated proposal**, not an established production limit.
- Memory safety floor: refuse or prompt for segmentation when browser/extension headroom or estimated DOM/asset budget exceeds safe limits.

**Remediation options for the 1,000-page benchmark target (ADR 015 / ADR 016):**
1. **Option A (Recommended): Chunked IndexedDB UDM + user-approved segmentation (per ADR 016/017).** Validate and persist UDM in ordered chunks (e.g., 50–100 blocks per chunk) instead of one monolithic Zod parse, and offer explicit user-approved multi-part export (e.g., 100–200 pages per PDF/DOCX segment) when a document exceeds single-pass budgets. Keeps browser memory bounded and preserves local-only MV3 architecture.
2. **Option B: Streaming Markdown/DOCX + segmented print PDF only.** Stream Markdown and chunk-build DOCX where feasible, while segmenting native Chrome print HTML into user-approved multi-part print views. Higher complexity for DOCX streaming (`docx` currently builds full document trees in memory).
3. **Option C: Formally revise the V1 1,000-page target after clean-host measurement.** Re-run browser PDF benchmarks on an idle/higher-RAM Windows host with chunked UDM validation; if native Chrome print still hits browser tab memory limits before 1,000 pages, obtain explicit owner approval to set a lower single-document limit plus consent-based segmentation.

## 6. Administrative closure and preservation — 2026-12-04

The product owner approved closing POC-08 with documented limitations, retaining the 1,000-page engineering benchmark target unchanged, and proceeding to POC-09. `AC-19` remains **Partial/Blocked**. No benchmarks were rerun and no exporter behavior was modified for this closure.

- `experiments/poc-08/` is isolated; zero production files (`src/`, `entrypoints/`), dependencies (`package.json`, `pnpm-lock.yaml`), or MV3 permissions were modified.
- Durable recovery checkpoints `POC-06B-before-08` (30/30 SHA-256) and `POC-08-before-09` (35/35 SHA-256) are verified.
- All prior blockers remain preserved: `E2E-001/002` (deferred, unresolved), `PDF-A10` (Partial), `PDF-A12` (Blocked), `POC-05-01A` final acceptance pending, `DOCX-01–04` and actual Word verification pending, `AC-08/12/15` (Partial), `AC-19` (Partial/Blocked), Node.js 24 LTS discrepancy, and all V1 release gates.
