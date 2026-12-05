import type {
  CaptureProgress,
  RestorationReport,
} from "../../application/job-state";
import {
  parseDocumentSnapshot,
  type AssetReference,
  type Block,
  type CoverageStatus,
  type Diagnostic,
  type DocumentHeader,
  type DocumentSnapshot,
  type Inline,
} from "../../document";
import { sha256HexFromText } from "../../infrastructure/storage/invariants";
import { captureChatGPTDocument } from "./semantic";
import { mathRoot } from "./math";
import { AssetCollector, rewriteBlockAssetIds } from "./assets";

const defaults = {
  sampleMs: 180,
  waitMs: 6_500,
  timeMs: 15_000,
  steps: 42,
  messages: 150,
  characters: 120_000,
};

// Provisional experimental total-document budgets for incremental IndexedDB persistence
// (not validated 1,000-page guarantees; per-window static safeguards remain unchanged).
export const INCREMENTAL_LIMITS = {
  sampleMs: 180,
  waitMs: 6_500,
  timeMs: 120_000,
  steps: 300,
  messages: 2_000,
  characters: 25 * 1024 * 1024,
} as const;

type Limits = typeof defaults;
type Stop =
  | "unproven-edge"
  | "loading-timeout"
  | "stream-timeout"
  | "time-limit"
  | "step-limit"
  | "data-limit"
  | "window-gap"
  | "missing-identity"
  | "ordering-conflict"
  | "source-lost"
  | "invalid-source"
  | "cancelled"
  | "busy"
  | "capture-failed"
  | "document-validation";

const active = new WeakSet<Document>();
class CaptureStop extends Error {
  constructor(readonly reason: Stop) {
    super(reason);
  }
}

type Record = {
  id: string;
  block?: Block;
  contentHash: string;
  serializedBytes: number;
};

function merge(ordered: Record[], window: Record[]) {
  if (!ordered.length) return { ordered: window, duplicates: 0 };
  const positions = new Map(ordered.map((record, index) => [record.id, index]));
  const next: Record[] = [];
  let previous = -1;
  let pending: Record[] = [];
  let duplicates = 0;
  for (const record of window) {
    const index = positions.get(record.id);
    if (index === undefined) {
      pending.push(record);
      continue;
    }
    if (index <= previous || ordered[index]?.contentHash !== record.contentHash)
      throw new CaptureStop("ordering-conflict");
    const gap = ordered.slice(previous + 1, index);
    if (gap.length && pending.length)
      throw new CaptureStop("ordering-conflict");
    if (previous >= 0 && gap.length) throw new CaptureStop("window-gap");
    // Preserve already-persisted (released) record entries while advancing order.
    next.push(...gap, ...pending, ordered[index]!);
    pending = [];
    previous = index;
    duplicates++;
  }
  if (!duplicates) throw new CaptureStop("window-gap");
  const tail = ordered.slice(previous + 1);
  if (tail.length && pending.length) throw new CaptureStop("ordering-conflict");
  return { ordered: [...next, ...tail, ...pending], duplicates };
}

function collectInlineAssetIds(items: Inline[], target: Set<string>) {
  for (const item of items) {
    if (item.type === "inline-image") target.add(item.assetId);
    else if (item.type === "inline-math" && item.math.fallbackAssetId)
      target.add(item.math.fallbackAssetId);
    else if (item.type === "link") collectInlineAssetIds(item.children, target);
  }
}

function collectBlockAssetIds(block: Block, target = new Set<string>()) {
  if (block.type === "image") target.add(block.assetId);
  else if (block.type === "equation" && block.math.fallbackAssetId)
    target.add(block.math.fallbackAssetId);
  else if (block.type === "widget") {
    if (block.snapshotAssetId) target.add(block.snapshotAssetId);
    if (block.dataAssetId) target.add(block.dataAssetId);
    for (const child of block.children) collectBlockAssetIds(child, target);
  } else if (block.type === "unsupported" && block.fallbackAssetId)
    target.add(block.fallbackAssetId);
  else if (block.type === "heading" || block.type === "paragraph")
    collectInlineAssetIds(block.children, target);
  else if (block.type === "list") {
    for (const item of block.items)
      for (const child of item) collectBlockAssetIds(child, target);
  } else if (block.type === "table") {
    for (const row of block.rows)
      for (const cell of row)
        for (const child of cell.children) collectBlockAssetIds(child, target);
  } else if (
    block.type === "blockquote" ||
    block.type === "conversation-message" ||
    block.type === "figure"
  ) {
    for (const child of block.children) collectBlockAssetIds(child, target);
  }
  return target;
}

function walkBlocks(blocks: Block[], visit: (block: Block) => void) {
  for (const block of blocks) {
    visit(block);
    if (block.type === "list") {
      for (const item of block.items) walkBlocks(item, visit);
    } else if (block.type === "table") {
      for (const row of block.rows)
        for (const cell of row) walkBlocks(cell.children, visit);
    } else if (
      "children" in block &&
      (block.type === "conversation-message" ||
        block.type === "blockquote" ||
        block.type === "figure" ||
        block.type === "widget")
    )
      walkBlocks(block.children, visit);
  }
}

function pause(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      reject(new CaptureStop("cancelled"));
    }
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
  });
}

export async function captureDynamicChatGPT(
  source: Document = document,
  options: {
    signal?: AbortSignal;
    limits?: Partial<Limits>;
    onProgress?: (progress: CaptureProgress) => void;
    collectAssets?: boolean;
    allowDetailsExpansion?: boolean;
    persistAsset?: (ref: AssetReference, blob: Blob) => Promise<void>;
    documentId?: string;
    selectedMessageIndices?: ReadonlySet<number>;
    onPersistBlock?: (entry: {
      sequence: number;
      block: Block;
      assets: { ref: AssetReference; blob: Blob }[];
    }) => Promise<void>;
  } = {},
) {
  const incremental = Boolean(options.onPersistBlock);
  const baseLimits = incremental ? INCREMENTAL_LIMITS : defaults;
  const limits = { ...baseLimits, ...options.limits };
  for (const key of Object.keys(baseLimits) as (keyof Limits)[]) {
    if (
      !Number.isInteger(limits[key]) ||
      limits[key] < 1 ||
      limits[key] > baseLimits[key]
    )
      throw new RangeError(`Invalid dynamic capture limit: ${key}`);
  }
  const {
    signal,
    onProgress,
    collectAssets,
    allowDetailsExpansion = true,
    persistAsset,
    documentId: requestedDocumentId,
    selectedMessageIndices,
    onPersistBlock,
  } = options;
  const assetCollector = collectAssets ? new AssetCollector() : undefined;
  let capturedAssets: AssetReference[] = [];
  let capturedBlobs = new Map<string, Blob>();
  let topEdgeReached = false;
  let nextPersistIndex = 0;
  let persistedSequence = 0;
  let nextSourceOrder = 0;
  let totalSerializedBytes = 0;
  let peakRetainedBlocks = 0;
  let peakRetainedBlobs = 0;
  const persistedAssetIds = new Set<string>();
  const diagnostics = new Map<string, Diagnostic>();
  function warn(code: string, message: string) {
    diagnostics.set(code + ":" + message, {
      code,
      message,
      severity: "warning",
    });
  }

  const start = performance.now();
  const deadline = start + limits.timeMs;
  const view = source.defaultView;
  const url = source.URL;
  const expansion = new Map<
    HTMLDetailsElement,
    { owner: Element; id: string }
  >();
  let region: Element | undefined;
  let host: Element | undefined;
  let original: { top: number; left: number } | undefined;
  let observer: MutationObserver | undefined;
  let departed = false;
  let changedAt = start;
  let movedAt = start;
  let scrollPending = false;
  let scrollEvents: Document | Element | undefined;
  let expandedThisSample = false;
  let ordered: Record[] = [];
  let duplicateObservations = 0;
  let header: DocumentSnapshot["header"] | undefined;
  let restoration: RestorationReport = { status: "not-needed" };
  let reason: Stop = "unproven-edge";

  function scrolled() {
    scrollPending = false;
    movedAt = performance.now();
  }

  function pagehide() {
    departed = true;
  }

  function sameSource() {
    try {
      return (
        !departed &&
        view?.document === source &&
        source.URL === url &&
        (!region || region.isConnected) &&
        (!host || host.isConnected)
      );
    } catch {
      return false;
    }
  }

  function scrollHost(element: Element) {
    for (
      let parent: Element | null = element;
      parent;
      parent = parent.parentElement
    ) {
      const style = view?.getComputedStyle(parent);
      if (
        style &&
        /^(auto|scroll|overlay)$/u.test(style.overflowY) &&
        parent.clientHeight > 0
      )
        return parent;
    }
    return source.scrollingElement;
  }

  function progress(waiting: boolean) {
    onProgress?.({
      phase: waiting ? "waiting" : "capturing",
      capturedUnits: ordered.length,
      chunksValidated: 0,
      chunksPersisted: 0,
      estimatedTotal: null,
      elapsedMs: Math.round(performance.now() - start),
      coverage: diagnostics.size ? "incomplete" : "unknown",
    });
  }

  if (active.has(source)) {
    const coverage: CoverageStatus = "incomplete";
    return {
      snapshot: null,
      coverage,
      reason: "busy" satisfies Stop,
      diagnostics: [
        {
          code: "busy",
          message: "A capture is already active for this document.",
          severity: "warning",
        } satisfies Diagnostic,
      ],
      restoration,
      duplicateObservations,
    };
  }

  active.add(source);
  view?.addEventListener("pagehide", pagehide);
  try {
    if (!view || view !== view.top) throw new CaptureStop("invalid-source");
    let direction = -1;
    let priorEdge: string | undefined;
    let steps = 0;
    let waitingSince: number | undefined;

    while (true) {
      if (signal?.aborted) throw new CaptureStop("cancelled");
      if (!sameSource()) throw new CaptureStop("source-lost");
      if (performance.now() >= deadline) {
        warn(
          "dynamic-limit",
          `Dynamic capture exceeded time limit (${Math.round(performance.now() - start)} ms >= ${limits.timeMs} ms) during scroll-traversal.`,
        );
        throw new CaptureStop("time-limit");
      }
      expandedThisSample = false;
      const result = captureChatGPTDocument(source, signal, {
        assets: assetCollector,
        onRegion(main, turns) {
          if (region && region !== main) throw new CaptureStop("source-lost");
          const candidate = turns[0]
            ? scrollHost(turns[0])
            : (host ?? scrollHost(main));
          if (
            !candidate ||
            turns.some((turn) => scrollHost(turn) !== candidate)
          )
            throw new CaptureStop("invalid-source");
          if (host && host !== candidate) throw new CaptureStop("source-lost");
          if (!region) {
            region = main;
            host = candidate;
            scrollEvents =
              candidate === source.scrollingElement ? source : candidate;
            scrollEvents.addEventListener("scroll", scrolled);
            original = { top: host.scrollTop, left: host.scrollLeft };
            observer = new MutationObserver(() => {
              changedAt = performance.now();
            });
            observer.observe(main, {
              subtree: true,
              childList: true,
              characterData: true,
              attributes: true,
            });
          }
        },
        beforeMessage(message, walk) {
          if (!allowDetailsExpansion) return;
          const id = message.getAttribute("data-message-id");
          if (!id?.trim()) return;
          walk(message, (node) => {
            if (
              !(node instanceof Element) ||
              node.matches(
                mathRoot + ", form, button, [role=button], [role=toolbar]",
              )
            )
              return false;
            if (
              node instanceof HTMLDetailsElement &&
              !node.open &&
              !node.hasAttribute("name") &&
              !node.hasAttribute("ontoggle") &&
              node.firstElementChild?.matches("summary") &&
              !expansion.has(node)
            ) {
              if (expansion.size === defaults.steps) {
                warn(
                  "dynamic-limit",
                  `Dynamic capture exceeded details-expansion limit (${expansion.size + 1} > ${defaults.steps}) during details-expansion.`,
                );
                throw new CaptureStop("data-limit");
              }
              expansion.set(node, { owner: message, id });
              node.open = true;
              expandedThisSample = true;
            }
            return true;
          });
        },
      });
      if (!sameSource()) throw new CaptureStop("source-lost");
      if (!host || !region) {
        for (const item of result.diagnostics) warn(item.code, item.message);
        throw new CaptureStop(
          result.diagnostics.some(({ code }) => code === "static-limit")
            ? "data-limit"
            : "invalid-source",
        );
      }
      const now = performance.now();
      if (now >= deadline) {
        warn(
          "dynamic-limit",
          `Dynamic capture exceeded time limit (${Math.round(now - start)} ms >= ${limits.timeMs} ms) during scroll-traversal.`,
        );
        throw new CaptureStop("time-limit");
      }
      if (result.diagnostics.some(({ code }) => code === "static-limit")) {
        for (const item of result.diagnostics) warn(item.code, item.message);
        throw new CaptureStop("data-limit");
      }
      const streaming = result.diagnostics.some(
        ({ code }) => code === "streaming",
      );
      const busy =
        region.closest('[aria-busy="true"]') ||
        host.closest('[aria-busy="true"]');
      const unsettled =
        scrollPending ||
        expandedThisSample ||
        now - Math.max(changedAt, movedAt) < limits.sampleMs;
      if (streaming || busy || unsettled) {
        // Discard any pending visual entries from unsettled/streaming observations.
        assetCollector?.clearPending();
        waitingSince ??= now;
        progress(true);
        if (now - waitingSince >= limits.waitMs)
          throw new CaptureStop(
            streaming ? "stream-timeout" : "loading-timeout",
          );
        await pause(
          Math.max(
            0,
            Math.min(
              limits.sampleMs,
              deadline - now,
              limits.waitMs - (now - waitingSince),
            ),
          ),
          signal,
        );
        continue;
      }
      waitingSince = undefined;
      for (const item of result.diagnostics) warn(item.code, item.message);
      if (!result.snapshot) {
        const codes = result.diagnostics.map(({ code }) => code);
        if (
          codes.some(
            (code) =>
              code === "ambiguous-order" || code === "duplicate-identity",
          )
        )
          throw new CaptureStop("ordering-conflict");
        throw new CaptureStop(
          codes.includes("static-limit") ? "data-limit" : "invalid-source",
        );
      }

      let windowBlocks = result.snapshot.blocks;
      if (assetCollector) {
        // Resolve and retain assets ONLY from settled observations before scrolling away.
        const sourceOrigin =
          URL.parse(source.URL)?.origin ?? "https://chatgpt.com";
        const resolved = await assetCollector.resolvePending({
          sourceOrigin,
          signal,
          issue: warn,
          persistAsset,
          isStillValid: sameSource,
        });
        if (!sameSource()) throw new CaptureStop("source-lost");
        capturedAssets = resolved.assets;
        capturedBlobs = resolved.blobs;
        windowBlocks = rewriteBlockAssetIds(
          windowBlocks,
          resolved.idMap,
          resolved.failedTempIds,
        );
      }

      const window: Record[] = [];
      for (const block of windowBlocks) {
        if (signal?.aborted) throw new CaptureStop("cancelled");
        const id = block.provenance.sourceId;
        if (!id) throw new CaptureStop("missing-identity");
        // Hash normalized block structure with Web Crypto SHA-256 and discard the JSON string immediately.
        const serialized = JSON.stringify(block, (key, value: unknown) =>
          key === "id" || key === "sourceOrder" ? undefined : value,
        );
        const contentHash = await sha256HexFromText(serialized);
        if (signal?.aborted) throw new CaptureStop("cancelled");
        window.push({
          id,
          block,
          contentHash,
          serializedBytes: serialized.length,
        });
      }
      const merged = merge(ordered, window);
      if (merged.ordered.length > limits.messages) {
        warn(
          "dynamic-limit",
          `Dynamic capture exceeded messages limit (${merged.ordered.length} > ${limits.messages}) during window-merge.`,
        );
        throw new CaptureStop("data-limit");
      }
      const mergedBytes = merged.ordered.reduce(
        (size, record) => size + record.serializedBytes,
        0,
      );
      if (mergedBytes > limits.characters) {
        warn(
          "dynamic-limit",
          incremental
            ? `Dynamic capture exceeded total-document byte limit (${mergedBytes} > ${limits.characters}) during window-merge.`
            : `Dynamic capture exceeded signature-characters limit (${mergedBytes} > ${limits.characters}) during window-merge.`,
        );
        throw new CaptureStop("data-limit");
      }
      ordered = merged.ordered;
      totalSerializedBytes = mergedBytes;
      duplicateObservations += merged.duplicates;
      header ??= result.snapshot.header;

      const retainedBlocksNow = ordered.reduce(
        (n, rec) => n + (rec.block ? 1 : 0),
        0,
      );
      if (retainedBlocksNow > peakRetainedBlocks)
        peakRetainedBlocks = retainedBlocksNow;
      const retainedBlobsNow = assetCollector?.retainedBlobCount() ?? 0;
      if (retainedBlobsNow > peakRetainedBlobs)
        peakRetainedBlobs = retainedBlobsNow;

      async function flushPersistedBlocks() {
        if (!onPersistBlock || !topEdgeReached || !header) return;
        const docId = requestedDocumentId ?? header.id;
        while (nextPersistIndex < ordered.length) {
          if (signal?.aborted) throw new CaptureStop("cancelled");
          const rec = ordered[nextPersistIndex];
          const messageNumber = nextPersistIndex + 1;
          nextPersistIndex++;
          if (!rec?.block) continue;
          if (
            selectedMessageIndices &&
            !selectedMessageIndices.has(messageNumber)
          ) {
            // Never persist unselected messages or their binary assets.
            for (const assetId of collectBlockAssetIds(rec.block)) {
              if (!persistedAssetIds.has(assetId)) {
                assetCollector?.releaseBlob(assetId);
              }
            }
            rec.block = undefined;
            continue;
          }
          walkBlocks([rec.block], (node) => {
            node.id = `b-${docId}-${nextSourceOrder}`;
            node.provenance.sourceOrder = nextSourceOrder++;
          });
          const assetIds = collectBlockAssetIds(rec.block);
          const assetsToPersist: { ref: AssetReference; blob: Blob }[] = [];
          for (const assetId of assetIds) {
            if (persistedAssetIds.has(assetId)) continue;
            const ref = assetCollector?.getAssetRef(assetId);
            const blob = assetCollector?.getBlob(assetId);
            if (ref && blob) {
              assetsToPersist.push({ ref, blob });
              persistedAssetIds.add(assetId);
            }
          }
          await onPersistBlock({
            sequence: persistedSequence,
            block: rec.block,
            assets: assetsToPersist,
          });
          persistedSequence++;
          // Release acknowledged block tree and persisted binary blobs from content-script memory.
          rec.block = undefined;
          for (const { ref } of assetsToPersist) {
            assetCollector?.releaseBlob(ref.id);
          }
        }
      }

      if (topEdgeReached) {
        await flushPersistedBlocks();
      }
      progress(false);
      if (signal?.aborted) throw new CaptureStop("cancelled");

      if (!sameSource()) throw new CaptureStop("source-lost");
      const maximum = Math.max(0, host.scrollHeight - host.clientHeight);
      const atEdge =
        direction < 0 ? host.scrollTop <= 1 : maximum - host.scrollTop <= 1;
      if (atEdge) {
        const edge = `${direction}:${maximum}:${ordered.length}`;
        if (edge === priorEdge) {
          if (direction > 0) {
            await flushPersistedBlocks();
            break;
          }
          topEdgeReached = true;
          await flushPersistedBlocks();
          direction = 1;
          priorEdge = undefined;
          continue;
        }
        priorEdge = edge;
      } else {
        priorEdge = undefined;
        if (steps >= limits.steps) {
          warn(
            "dynamic-limit",
            `Dynamic capture exceeded scroll-steps limit (${steps + 1} > ${limits.steps}) during scroll-traversal.`,
          );
          throw new CaptureStop("step-limit");
        }
        steps++;
        const top =
          host.scrollTop +
          direction * Math.max(1, Math.floor(host.clientHeight * 0.6));
        scrollPending = true;
        host.scrollTo({ top, behavior: "instant" });
        movedAt = performance.now();
      }
      await pause(
        Math.max(0, Math.min(limits.sampleMs, deadline - performance.now())),
        signal,
      );
    }
  } catch (error) {
    reason = !sameSource()
      ? "source-lost"
      : signal?.aborted
        ? "cancelled"
        : error instanceof CaptureStop
          ? error.reason
          : "capture-failed";
  } finally {
    observer?.disconnect();
    scrollEvents?.removeEventListener("scroll", scrolled);
    view?.removeEventListener("pagehide", pagehide);
    active.delete(source);
    const target = host;
    const position = original;
    if (target && position) {
      if (!sameSource()) restoration = { status: "unavailable" };
      else {
        try {
          let detailsRestored = true;
          for (const [details, { owner, id }] of expansion) {
            if (!details.isConnected) continue;
            if (
              details.closest("[data-message-author-role]") !== owner ||
              owner.getAttribute("data-message-id") !== id
            )
              detailsRestored = false;
            else details.open = false;
          }
          target.scrollTo({ ...position, behavior: "instant" });
          restoration = {
            status:
              detailsRestored &&
              Math.abs(target.scrollTop - position.top) <= 1 &&
              Math.abs(target.scrollLeft - position.left) <= 1
                ? "restored"
                : "failed",
          };
        } catch {
          restoration = { status: "failed" };
        }
      }
    }
  }

  if (restoration.status === "failed" || restoration.status === "unavailable")
    warn(
      "restoration",
      "Original scroll or expanded details could not be restored.",
    );
  if (reason !== "unproven-edge")
    warn(
      reason,
      "Dynamic capture stopped before coverage could be established.",
    );
  let coverage: CoverageStatus = diagnostics.size ? "incomplete" : "unknown";
  let snapshot: DocumentSnapshot | null = null;
  const finalHeader: DocumentHeader | null = header
    ? {
        ...header,
        id: requestedDocumentId ?? header.id,
        coverage,
        stopReason: reason,
      }
    : null;
  if (
    !incremental &&
    header &&
    ordered.length &&
    ![
      "cancelled",
      "source-lost",
      "ordering-conflict",
      "invalid-source",
      "capture-failed",
    ].includes(reason)
  ) {
    const blocks = ordered
      .map(({ block }) => block)
      .filter((block): block is Block => block !== undefined);
    const documentId = requestedDocumentId ?? header.id;
    let order = 0;
    walkBlocks(blocks, (block) => {
      block.id = `b-${documentId}-${order}`;
      block.provenance.sourceOrder = order++;
    });
    try {
      snapshot = parseDocumentSnapshot({
        header: { ...header, id: documentId, coverage, stopReason: reason },
        blocks,
        assets: capturedAssets,
        diagnostics: [...diagnostics.values()],
      });
    } catch {
      reason = "document-validation";
      coverage = "incomplete";
      warn(
        reason,
        "Merged content could not be represented as a validated UDM snapshot.",
      );
    }
  }
  return {
    snapshot,
    header: finalHeader,
    blobs: incremental ? new Map<string, Blob>() : capturedBlobs,
    coverage,
    reason,
    diagnostics: [...diagnostics.values()],
    restoration,
    duplicateObservations,
    observedCount: ordered.length,
    persistedCount: persistedSequence,
    persistedAssetCount: persistedAssetIds.size,
    totalSerializedBytes,
    peakRetainedBlocks,
    peakRetainedBlobs,
  };
}
