# System architecture

Status: approved logical boundaries; implementation design provisional.

```mermaid
flowchart TD
  UI[Popup / Options / Preview] --> Job[Job controller / service worker]
  Job --> Adapter[ChatGPT or generic adapter]
  Adapter --> Capture[Content script: scroll / extract / order]
  Capture --> Store[Extension-origin IndexedDB]
  Store --> UDM[Immutable versioned document reader]
  UDM --> Proc[Dedicated processor / workers]
  Proc --> MD[Markdown]
  Proc --> PDF[PDF: isolated local HTML print preview]
  Proc --> DOCX[DOCX]
  MD --> Out[Validation / downloads / reports]
  PDF --> Print[Chrome print dialog and user-confirmed save]
  Print --> Out
  DOCX --> Out
  Out --> Cleanup[Session cleanup]
```

## Execution and boundaries
Popup is transient; service worker orchestrates rather than owning large data. Content script runs in isolated world after user activation; capture chunks use validated messages with session/job/sequence identity, bounded size and acknowledgments. Extension-origin storage is owned by trusted extension contexts, not the website origin. Dedicated extension processing page owns long conversion; Web Workers for CPU-heavy pure operations if supported. Preview is sanitized and isolated. Source tab lock is logical, not OS/browser lock; user can switch tabs; detect navigation and interference, warn/stop when needed. Chrome throttling may require returning to tab.

Pure document model/serializers do not import Chrome APIs. Adapters depend on extraction contracts, not exporters. Browser/DOM integration at boundaries. Exporters use `DocumentReader` ordered chunks and asset lookup, not raw website selectors. Separate formatting settings from immutable capture. Do not reuse Markdown as primary model.

## Capture protocol
Validate tab/scope; snapshot selection and initial scroll state (including relevant nested containers). Determine adapter and streaming state. Collect visible semantic nodes, scroll incrementally in appropriate direction (older history may be above current view), safely expand allowlisted controls, wait on meaningful mutations/stabilization, store incremental ordered chunks. Use stable source IDs/sequence evidence and overlapping anchors; hashes alone cannot deduplicate repeated messages. Bound attempts, duration, assets and storage. Record termination reasons; absence of mutations is not proof of end. Validate known counts/anchors if available. Restore scroll and release lock in finally paths, including cancellation; restoration may be impossible if tab navigates/closes, report that. Never interact with send, delete, purchase, navigation or other unsafe controls.

For ChatGPT incremental capture (ADR 045, refined by ADRs 046–048), traversal runs in two phases under provisional ceilings of `3,000` steps and `900 s` (15 minutes), while preserving `2,000` messages, `25 MiB` UTF-8 serialized document size, and `64` / `5 MiB` / `25 MiB` asset limits: Phase A performs lightweight discovery-only top-positioning using adaptive upward jumps (`max(3 × clientHeight, 0.5 × scrollTop)` when far from top, transitioning to progressive `0.75 × clientHeight` steps within `3 × clientHeight` of top) until the top edge stabilizes (`<= 2.5 px`, 3-tick stability across `maximum` and `visibleMessageIds`), and Phase B extracts downward (`0.6 × clientHeight`) in bounded batches with evidence-based initial confirmation (deferring first acknowledgment on scrollable single-batch initial windows until after a confirmed downward observation, with no message-count exemption; short/non-scrollable conversations finalize cleanly on confirmed bottom edge) plus a trailing unacknowledged overlap buffer (`FLUSH_HOLD_BACK = 1`, flushing the full validated tail on confirmed bottom edge while protecting retained blobs and releasing all retained blocks/blobs in `finally`), skipping redundant semantic re-extraction when the validated visible message set is unchanged and no gap recovery is active. Fractional boundary tolerance (`2.5 px`) prevents HiDPI sub-pixel no-op loops at true physical edges while genuine mid-page obstructions (`5` consecutive no-progress scrolls away from an edge) terminate explicitly with `step-limit` instead of being mistaken for an edge. Each acknowledged message is an immutable settled per-message snapshot (incremental snapshot, not a guaranteed atomic whole-page instant). For already-acknowledged overlapping messages, continuity validates stable identity, order, exact semantic content/alt/captions, and lightweight visual occurrence descriptors (`kind`, `alt`, `sourceKey`/`srcset`, SVG geometry/canvas dimensions) without redundant asset registration, fetching, or budget consumption; meaningful source/structural changes trigger bounded isolated targeted revalidation and fail explicitly on genuine post-acknowledgment changes. During active capture, the content script sends bounded ~10 s validated `capture:progress` heartbeats (including Phase A, stopped on all terminal outcomes; safe SW recovery/abort remains unchanged), pauses hidden-tab timer-scheduling-only settling waits while preserving overall `timeMs` and streaming/busy bounds, and the service worker updates the extension action badge (`...` active, `OK` ready, `!` incomplete/failed, cleared on cancel/end/expiry) so reopening the popup from any tab displays live progress or the finalized local session without switching ownership. Stable source identities anchor overlapping windows. If a downward scroll step causes a `window-gap` in a virtualized container, Phase B performs bounded bidirectional recovery (`MAX_GAP_RECOVERY = 3`, distinguishing transient `internal-hole` in-place re-observation from `disjoint` backward anchor re-acquisition, resetting recovery only upon discovering new messages); if continuity still cannot be verified, capture stops explicitly with `window-gap` and never advances persistence across the gap. The comparison hash treats adjacent text runs with equal marks, language and direction as equivalent to one run with the exact same code points. The captured blocks retain their original structure. An insertion affecting the acknowledged prefix, a reversal, conflicting identity or changed semantic content stops capture (while adjacent unacknowledged interior materialization may reconcile cleanly). Failure diagnostics report the category, subtype (`insertionKind` / `gapKind`), traversal direction and counts. The service worker purges the failed session, including acknowledged chunks. When a capture finalizes as `incomplete`, the popup never auto-downloads the partial export and requires explicit user confirmation ("Download partial export anyway"). A visible image waiting for a source uses the existing settling timeout. If the source stays unavailable, the existing asset diagnostic and fallback apply.

The provisional 25 MiB incremental document limit counts UTF-8 bytes of serialized semantic blocks, excluding generated block IDs and source-order indices. This is a serialized-size budget. RAM and IndexedDB usage include different overhead and require separate measurement. Binary assets retain their separate limits.

## Jobs, sessions, messages
Separate capture state (created/waiting/capturing/validating/ready/incomplete/failed/cancelled), export state (queued/running/completed/warnings/print-required/failed/cancelled), session state (active/closing/expired/closed). Print-required is not proof of file saved. State transitions idempotent; sequence acknowledgments and checkpoints prevent duplicate writes. Reject stale session messages, validate sender/tab association and schemas. One active capture initially; no user pause/resume. Capture snapshot frozen once ready; reuse for per-format exports. Cancellation propagates via abort signals and terminates worker when appropriate. Service worker restart rehydrates status and safely aborts or recovers internal work, not a promise of user resume. Cleanup on cancel/end and expiry.

Implemented pure browser-independent contracts (M1-02): [`src/application/job-state.ts`](../src/application/job-state.ts) (state machines, terminal locks, cancellation finality, `ready` immutability, single-active-capture guard, incomplete-export acknowledgment, PDF `print-required` truthfulness, progress and restoration contracts) and [`src/application/messages.ts`](../src/application/messages.ts) (strict Zod discriminated protocol reusing `src/document/` schemas, actual bounded structural/size pre-checks, `TrustedSenderContext` separated from untrusted payloads, role-based authorization, sequence classification, and `validated` vs. `persisted` chunk acknowledgments). M1-03 integrated IndexedDB. M1-05 routes the implemented capture and session operations through the MV3 service worker.

## Storage
IndexedDB stores sessions, jobs, document metadata, ordered document chunks (sessionId/docId/index), assets (separate Blob; length/MIME/checksum), checkpoints, diagnostics. Atomic operations for chunk + checkpoint where possible. Budget limits before writing. Purge session records/blobs, revoke object URLs, release locks; sweep abandoned sessions on activation/startup (owner-approved provisional expiry at 24 hours of inactivity or later, with active-work protection and cleanup when Chrome next supports it). Persistent preferences only in chrome.storage.local. Intentional downloaded files outside lifecycle.

Implemented native IndexedDB foundation (M1-03 / M1-04): [`src/infrastructure/storage/`](../src/infrastructure/storage/index.ts) (`NativeDocumentStore`, `openPersistentDocumentReader`, `STORAGE_DB_NAME = "gpt-to-pdf-storage"`, `STORAGE_DB_VERSION = 1`) and [`src/application/lifecycle.ts`](../src/application/lifecycle.ts) (`SessionLifecycleManager`, `DEFAULT_INACTIVITY_EXPIRY_MS`, `createLifecycleDiagnostic`). All UDM validation and native Web Crypto SHA-256 hashing run before opening `readwrite` transactions. `appendChunkAtomic()`, `storeAsset()`, `finalizeDocument()`, and `openPersistentDocumentReader()` check `AbortSignal` before/after async work and before commit/yield (`STORE-R01`/`STORE-R02`), preventing delayed writes from recreating cancelled data and stopping ongoing reads cleanly. `transitionJobState()` enforces session-state protection (`closing` allows only `cancelled`/`failed`; terminal sessions reject all job transitions — `STORE-R03`). `session.updatedAt` tracks actual activity; `sweepExpiredSessionsAtomic()` rechecks inactivity (`>= 24h`, protecting busy sessions) and recovers interrupted `closing` sessions atomically via cursor (no `getAll()`). M1-05 adds synchronous Chrome listener registration and a shared initialization and recovery barrier. The worker checks the top-frame document identity on navigation and before finalization. Recovery keeps eligible finalized snapshots and discards interrupted captures.

## Provisional operational settings
Scroll 75% viewport; 500ms minimum and 1500ms stabilization window; 15s per loading point; 180s streaming wait; 3000 iterations; 15min capture duration; one capture; 24h abandoned-session expiry. These starting values require experiments, no automatic completeness assertion on reaching limits.

## Diagnostics and strict mode
Result categories successful (no detected required omissions), successful-with-warnings (accepted fallbacks), incomplete, failed, cancelled. Capture completeness separate from export outcome. Record scope, stop reason, known counts, unknown coverage and intentional exclusions; per-format warnings. Draft strict policy: refuse detected required data loss/corruption or required coverage that cannot be verified on the chosen supported fixture/adapter; acceptable visual fallback with preserved meaning may pass with warning. Decide exact coverage criteria via POCs; do not imply generic completeness can be proven. If unknown coverage cannot satisfy strict mode, tell user why; do not auto-switch modes.

## Repository target (grow incrementally)
```
AGENTS.md
README.md
entrypoints/{background.ts,capture.ts,popup/,options/,processor/,preview/}
src/{application,adapters,capture,extraction,document,math,exporters,formatting,infrastructure,security,diagnostics,workers,ui,shared}/
public/{icons,fonts}/
tests/{unit,integration,e2e,security,regression,benchmarks,fixtures}/
experiments/
docs/
prompts/
```
WXT entrypoint conventions must match installed framework version; use programmatically injected script rather than declaring automatic all-site injection. Use one package initially, TypeScript strict. Avoid creating unused scaffolding.

## V1 PDF path (ADR 035)

Render the immutable validated UDM as safe reconstructed HTML in the existing isolated local preview, then hand it to Chrome's print dialog with the applicable page settings. Keep ordinary text searchable, retain original math and diagnosed fallbacks, and preserve the selected source order and fidelity. Capture once for all formats. Export-all must disclose that PDF uses a separate print/save step. The dialog opening is a print-required outcome, and file-save confirmation belongs to the user. Direct PDF is deferred. This decision adds no services, permissions or dependencies.
