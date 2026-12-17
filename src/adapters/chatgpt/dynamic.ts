import type {
  CaptureProgress,
  RestorationReport,
} from "../../application/job-state";
import {
  createBoundedDiagnosticCollector,
  MAX_RETAINED_DIAGNOSTICS,
  MAX_STATUS_DIAGNOSTICS,
  parseDocumentSnapshot,
  type AssetReference,
  type Block,
  type BoundedDiagnosticCollector,
  type CaptureScope,
  type CoverageStatus,
  type Diagnostic,
  type DocumentHeader,
  type DocumentSnapshot,
  type Inline,
} from "../../document";
import { sha256HexFromBytes } from "../../infrastructure/storage/invariants";
import {
  captureChatGPTDocument,
  type VisualOccurrenceDescriptor,
} from "./semantic";
import {
  MAX_INCREMENTAL_MOUNTED_TURNS,
  MAX_SINGLE_MESSAGE_CAPTURE_CHARACTERS,
  MAX_SINGLE_MESSAGE_OBSERVATION_NODES,
  MAX_STATIC_TURNS,
  observeChatGPT,
  type AmbiguousMessageDiagnostic,
} from "./static";
import { mathRoot } from "./math";
import { AssetCollector, rewriteBlockAssetIds } from "./assets";
import {
  CODEMIRROR_RECOVERY_LIMITS,
  recoverVirtualizedCodeMirror,
} from "./codemirror";
import {
  CaptureTraceRecorder,
  classifyScrollContainer,
  TRACE_BUILD_ID,
  TRACE_FORMAT_VERSION,
  type CaptureFailure,
  type CaptureStage,
  type CaptureTrace,
  type TraceBounds,
} from "./trace";
import {
  classifyDynamicCoverage,
  summarizeDiagnosticsForTrace,
} from "./diagnostics";

const defaults = {
  sampleMs: 180,
  waitMs: 6_500,
  timeMs: 15_000,
  steps: 42,
  messages: 150,
  characters: 120_000,
};

// Owner-approved total conversation character budget for incremental capture
// (distinct from per-batch/static MAX_CAPTURE_CHARACTERS = 200_000 and 25 MiB byte ceiling).
export const MAX_CONVERSATION_CHARACTERS = 2_000_000;

export function isWithinConversationCharacterLimit(
  characters: number,
): boolean {
  return characters <= MAX_CONVERSATION_CHARACTERS;
}

function countInlineCharacters(items: readonly Inline[] | undefined): number {
  if (!items) return 0;
  let total = 0;
  for (const item of items) {
    switch (item.type) {
      case "text":
      case "inline-code":
        total += item.value.length;
        break;
      case "inline-math":
        total +=
          item.math.originalLatex?.length ??
          item.math.originalMathml?.length ??
          0;
        break;
      case "inline-image":
        total += item.alt?.length ?? 0;
        break;
      case "link":
        total += countInlineCharacters(item.children);
        break;
    }
  }
  return total;
}

export function countBlockCharacters(block: Readonly<Block>): number {
  switch (block.type) {
    case "heading":
    case "paragraph":
      return countInlineCharacters(block.children);
    case "code":
      return block.value.length;
    case "equation":
      return (
        block.math.originalLatex?.length ??
        block.math.originalMathml?.length ??
        0
      );
    case "list": {
      let total = 0;
      for (const item of block.items) {
        for (const child of item) {
          total += countBlockCharacters(child);
        }
      }
      return total;
    }
    case "table": {
      let total = countInlineCharacters(block.caption);
      for (const row of block.rows) {
        for (const cell of row) {
          for (const child of cell.children) {
            total += countBlockCharacters(child);
          }
        }
      }
      return total;
    }
    case "image":
      return (block.alt?.length ?? 0) + countInlineCharacters(block.caption);
    case "unsupported":
      return block.inertText?.length ?? 0;
    case "conversation-message":
    case "blockquote":
    case "figure":
    case "widget": {
      let total =
        block.type === "figure" ? countInlineCharacters(block.caption) : 0;
      for (const child of block.children) {
        total += countBlockCharacters(child);
      }
      return total;
    }
    case "horizontal-rule":
      return 0;
  }
}

// Provisional experimental total-document budgets for incremental IndexedDB persistence
// (not validated 1,000-page guarantees; per-window static safeguards remain unchanged).
export const INCREMENTAL_LIMITS = {
  sampleMs: 180,
  waitMs: 6_500,
  timeMs: 900_000,
  steps: 3_000,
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

type GapKind = "disjoint" | "internal-hole";
type InsertionKind = "prepend" | "interior" | "tail-drop";

const IGNORED_MUTATION_ANCESTOR_SELECTOR =
  'form, textarea, [data-testid^="composer"], [role="tooltip"], [role="status"], [role="progressbar"], nav, header, footer, [data-conversation-ads-supplement], [data-conversation-inline-beacon-slot]';
const TURN_CONTAINER_SELECTOR =
  "article, [data-virtualized-turn], [data-turn-key], [data-message-id], [data-message-author-role], li[data-message-role]";
const INITIAL_LOADING_INDICATOR_SELECTOR =
  '[role="progressbar"], [aria-busy="true"], [data-testid*="loading"], .animate-pulse';

type ReadinessProgressSnapshot = {
  stateKey: string;
  visibleIds: readonly string[];
  turnCount: number;
  nonEmptyCount: number;
  totalChars: number;
  mediaCount: number;
  readyImageCount: number;
  knownCount: number;
  acknowledgedCount: number;
};

function measureReadinessProgress(
  root: Element | undefined,
  visibleIds: readonly string[],
  knownCount: number,
  acknowledgedCount: number,
): ReadinessProgressSnapshot {
  let turnCount = 0;
  let nonEmptyCount = 0;
  let totalChars = 0;
  let mediaCount = 0;
  let readyImageCount = 0;
  if (root) {
    const nodes = root.querySelectorAll(
      '[data-message-id], article[data-testid^="conversation-turn-"], [data-virtualized-turn], [data-turn-key], ol[data-conversation-transcript] li[data-message-role]',
    );
    const limit = Math.min(nodes.length, 200);
    for (let i = 0; i < limit; i++) {
      const el = nodes[i]!;
      turnCount++;
      const textLen = (el.textContent ?? "").trim().length;
      const media = el.querySelectorAll("img, svg, canvas, math");
      totalChars += textLen;
      mediaCount += media.length;
      if (textLen > 0 || media.length > 0) {
        nonEmptyCount++;
      }
      const imgs = el.querySelectorAll("img");
      for (const img of imgs) {
        const src = (img.currentSrc || img.getAttribute("src") || "").trim();
        if (src && img.complete) {
          readyImageCount++;
        }
      }
    }
  }
  const stateKey = `${visibleIds.join("\0")}|${turnCount}|${nonEmptyCount}|${totalChars}|${mediaCount}|${readyImageCount}|${knownCount}|${acknowledgedCount}`;
  return {
    stateKey,
    visibleIds,
    turnCount,
    nonEmptyCount,
    totalChars,
    mediaCount,
    readyImageCount,
    knownCount,
    acknowledgedCount,
  };
}

function hasInitialLoadingIndicator(root: Element | undefined): boolean {
  if (!root) return false;
  return Boolean(root.querySelector(INITIAL_LOADING_INDICATOR_SELECTOR));
}

const active = new WeakSet<Document>();
class CaptureStop extends Error {
  constructor(
    readonly reason: Stop,
    readonly detail?: GapKind,
    readonly failure?: CaptureFailure,
  ) {
    super(reason);
  }
}

function asCaptureStop(error: unknown): CaptureStop | undefined {
  try {
    if (error instanceof CaptureStop) return error;
  } catch {
    // A thrown Proxy can reject prototype inspection.
  }
}

function exceptionType(
  error: unknown,
): Extract<CaptureFailure, { exceptionType: string }>["exceptionType"] {
  // Match built-in types without reading arbitrary names, messages or stacks.
  try {
    if (error instanceof TypeError) return "TypeError";
    if (error instanceof RangeError) return "RangeError";
    if (error instanceof ReferenceError) return "ReferenceError";
    if (error instanceof SyntaxError) return "SyntaxError";
    if (error instanceof DOMException) return "DOMException";
    if (error instanceof Error) return "Error";
  } catch {
    // Inspecting an unusual thrown value (for example a Proxy) can itself fail.
  }
  return "unknown";
}

type CategoryFingerprints = {
  text: string;
  codeMath: string;
  structure: string;
  assets: string;
  meta: string;
};

type DiffCategory =
  | "text-whitespace"
  | "code-math"
  | "structure-formatting"
  | "assets"
  | "citations-widgets-metadata"
  | "multiple"
  | "unclassified";

type VisualCompareOutcome =
  | "not-checked"
  | "matched"
  | "count-mismatch"
  | "kind-or-alt-mismatch"
  | "revalidated-match"
  | "revalidated-mismatch";

type ContinuityDiag = {
  semanticHashEqual: boolean;
  prevVisualCount: number;
  currVisualCount: number;
  visualCompareOutcome: VisualCompareOutcome;
};

type Record = {
  id: string;
  block?: Block;
  contentHash: string;
  semanticContinuityHash: string;
  mountedCodeContinuityHash?: string;
  categories: CategoryFingerprints;
  serializedBytes: number;
  extractedChars: number;
  visualDescriptors?: VisualOccurrenceDescriptor[];
  diagnostics?: Diagnostic[];
  diagnosticCollector?: BoundedDiagnosticCollector;
  continuityDiag?: ContinuityDiag;
};

function hasMeaningfulInlines(items: readonly Inline[]): boolean {
  for (const item of items) {
    switch (item.type) {
      case "text": {
        const trimmed = item.value.trim();
        if (
          trimmed.length > 0 &&
          !/^\[Unavailable image:[\s\S]*\]$/u.test(trimmed)
        ) {
          return true;
        }
        break;
      }
      case "inline-code":
        if (item.value.length > 0) return true;
        break;
      case "inline-math":
        if (
          item.math.originalLatex ||
          item.math.originalMathml ||
          item.math.fallbackAssetId
        ) {
          return true;
        }
        break;
      case "inline-image":
        if (item.assetId) return true;
        break;
      case "link":
        if (hasMeaningfulInlines(item.children)) return true;
        break;
      case "citation":
        if (item.label.trim().length > 0) return true;
        break;
      case "break":
        break;
    }
  }
  return false;
}

function hasMeaningfulBlockContent(block: Block): boolean {
  switch (block.type) {
    case "conversation-message":
    case "blockquote":
      return block.children.some(hasMeaningfulBlockContent);
    case "paragraph":
    case "heading":
      return hasMeaningfulInlines(block.children);
    case "code":
      return block.value.length > 0;
    case "equation":
      return Boolean(
        block.math.originalLatex ||
        block.math.originalMathml ||
        block.math.fallbackAssetId,
      );
    case "image":
      return Boolean(block.assetId);
    case "figure":
      return (
        block.children.some(hasMeaningfulBlockContent) ||
        Boolean(block.caption && hasMeaningfulInlines(block.caption))
      );
    case "list":
      return block.items.some((item) => item.some(hasMeaningfulBlockContent));
    case "table":
      return (
        block.rows.some((row) =>
          row.some((cell) => cell.children.some(hasMeaningfulBlockContent)),
        ) || Boolean(block.caption && hasMeaningfulInlines(block.caption))
      );
    case "horizontal-rule":
    case "widget":
    case "unsupported":
      return false;
  }
}

function hasSupportedMessageContent(block?: Block): boolean {
  if (!block || block.type !== "conversation-message") return false;
  return hasMeaningfulBlockContent(block);
}

function visualCorrespondenceKey(desc: VisualOccurrenceDescriptor): string {
  return `${desc.kind}\u001f${desc.sourceKey}\u001f${desc.structuralKey}\u001f${desc.alt ?? ""}`;
}

function canClearPriorAssetDiagnostic(
  prevCode: string,
  prior: Record,
  incoming: Record,
  incomingCodes: ReadonlySet<string>,
): boolean {
  if (incomingCodes.has(prevCode)) return false;
  const priorList = prior.visualDescriptors ?? [];
  const incomingList = incoming.visualDescriptors ?? [];
  if (!priorList.length || incomingList.length !== priorList.length) {
    return false;
  }
  const failedMarker = `failed:${prevCode}`;
  const failedIndices: number[] = [];
  const priorKeyCounts = new Map<string, number>();
  const incomingKeyCounts = new Map<string, number>();

  for (let i = 0; i < priorList.length; i++) {
    const p = priorList[i]!;
    const inc = incomingList[i]!;
    if (!p.sourceKey || !inc.sourceKey) return false;
    const pKey = visualCorrespondenceKey(p);
    const incKey = visualCorrespondenceKey(inc);
    priorKeyCounts.set(pKey, (priorKeyCounts.get(pKey) ?? 0) + 1);
    incomingKeyCounts.set(incKey, (incomingKeyCounts.get(incKey) ?? 0) + 1);
    if (p.resolvedSha256 === failedMarker) failedIndices.push(i);
  }
  if (!failedIndices.length) return false;

  // Require order-preserving, unique, unambiguous 1-to-1 correspondence across all visual occurrences.
  for (let i = 0; i < priorList.length; i++) {
    const p = priorList[i]!;
    const inc = incomingList[i]!;
    const pKey = visualCorrespondenceKey(p);
    const incKey = visualCorrespondenceKey(inc);
    if (pKey !== incKey) return false;
    if (priorKeyCounts.get(pKey) !== 1 || incomingKeyCounts.get(incKey) !== 1) {
      return false;
    }
  }

  // Every previously failed occurrence for prevCode must now be resolved to a non-failed asset hash.
  for (const idx of failedIndices) {
    const inc = incomingList[idx]!;
    if (!inc.resolvedSha256 || inc.resolvedSha256.startsWith("failed:")) {
      return false;
    }
  }

  // Verify recovered visual(s) are represented as actual asset references in the accepted block.
  if (!incoming.block) return false;
  return collectBlockAssetIds(incoming.block).size > 0;
}

function reconcileUpdatedRecordDiagnostics(
  prior: Record,
  incoming: Record,
): Diagnostic[] {
  const merged = createBoundedDiagnosticCollector(MAX_STATUS_DIAGNOSTICS);
  const incomingList = incoming.diagnostics ?? [];
  for (const d of incomingList) {
    merged.add(d, { deduplicateOnly: true });
  }
  const hasRecoveredContent = hasSupportedMessageContent(incoming.block);
  const incomingCodes = new Set(incomingList.map((d) => d.code));
  for (const prev of prior.diagnostics ?? []) {
    // Resolve earlier omission only with positive evidence of recovery of the affected content.
    if (
      prev.code === "unsupported-content" &&
      prev.message === "A message has no supported accessible content." &&
      hasRecoveredContent
    ) {
      continue;
    }
    if (
      prev.code.startsWith("asset-") &&
      canClearPriorAssetDiagnostic(prev.code, prior, incoming, incomingCodes)
    ) {
      continue;
    }
    merged.add(prev, { deduplicateOnly: true });
  }
  return merged.snapshot().diagnostics;
}

async function computeSemanticContinuityHash(
  block: Block,
  encoder: TextEncoder,
): Promise<string> {
  let visualIndex = 0;
  const normalized = JSON.stringify(block, (key, value: unknown) => {
    if (key === "id" || key === "sourceOrder") return undefined;
    if (key === "assetId" && typeof value === "string") {
      return `vis:${visualIndex++}`;
    }
    return Array.isArray(value) ? joinTextRuns(value) : value;
  });
  return sha256HexFromBytes(encoder.encode(normalized).buffer);
}

async function revalidateVisualElement(
  desc: VisualOccurrenceDescriptor,
  sourceOrigin: string,
  signal?: AbortSignal,
): Promise<string> {
  if (!desc.element || !desc.element.isConnected)
    return "failed:asset-detached";
  const tempCollector = new AssetCollector();
  const tempId = tempCollector.registerVisual(
    desc.element,
    desc.kind,
    desc.alt,
  );
  const resolved = await tempCollector.resolvePending({
    sourceOrigin,
    signal,
    issue: () => undefined,
  });
  const mappedId = resolved.idMap.get(tempId);
  if (mappedId) {
    const ref = tempCollector.getAssetRef(mappedId);
    if (ref?.sha256) return ref.sha256;
  }
  const fail = resolved.failedTempIds.get(tempId);
  return `failed:${fail?.code ?? "asset-inaccessible"}`;
}

function getChangedCategories(
  a: CategoryFingerprints,
  b: CategoryFingerprints,
): DiffCategory[] {
  const diffs: DiffCategory[] = [];
  if (a.text !== b.text) diffs.push("text-whitespace");
  if (a.codeMath !== b.codeMath) diffs.push("code-math");
  if (a.structure !== b.structure) diffs.push("structure-formatting");
  if (a.assets !== b.assets) diffs.push("assets");
  if (a.meta !== b.meta) diffs.push("citations-widgets-metadata");
  return diffs;
}

async function computeCategoryFingerprints(
  block: Block,
  encoder: TextEncoder,
): Promise<CategoryFingerprints> {
  const textParts: string[] = [];
  const codeMathParts: string[] = [];
  const structureParts: string[] = [];
  const assetParts: string[] = [];
  const metaParts: string[] = [];

  function walkInlines(items: Inline[]) {
    const joined = joinTextRuns(items) as Inline[];
    for (const item of joined) {
      structureParts.push(item.type);
      switch (item.type) {
        case "text":
          textParts.push(item.value);
          if (item.marks?.length) structureParts.push(item.marks.join(","));
          if (item.lang || item.dir)
            metaParts.push(`${item.lang ?? ""}:${item.dir ?? ""}`);
          break;
        case "inline-code":
          codeMathParts.push(`ic:${item.value}`);
          break;
        case "inline-math":
          codeMathParts.push(
            `im:${item.math.sourceKind}:${item.math.originalLatex ?? ""}:${item.math.originalMathml ?? ""}`,
          );
          if (item.math.fallbackAssetId)
            assetParts.push(`imf:${item.math.fallbackAssetId}`);
          break;
        case "inline-image":
          assetParts.push(`ii:${item.assetId}:${item.alt ?? ""}`);
          break;
        case "link":
          metaParts.push(`lk:${item.href}`);
          if (item.marks?.length) structureParts.push(item.marks.join(","));
          walkInlines(item.children);
          break;
        case "citation":
          metaParts.push(`cit:${item.label}:${item.href ?? ""}`);
          break;
        case "break":
          textParts.push("\n");
          break;
      }
    }
  }

  function walkNode(node: Block) {
    structureParts.push(node.type);
    if (node.lang || node.dir)
      metaParts.push(`${node.lang ?? ""}:${node.dir ?? ""}`);
    switch (node.type) {
      case "heading":
        structureParts.push(`h${node.level}`);
        walkInlines(node.children);
        break;
      case "paragraph":
        walkInlines(node.children);
        break;
      case "code":
        codeMathParts.push(`cb:${node.language ?? ""}:${node.value}`);
        break;
      case "equation":
        codeMathParts.push(
          `eq:${node.math.sourceKind}:${node.math.originalLatex ?? ""}:${node.math.originalMathml ?? ""}`,
        );
        if (node.math.fallbackAssetId)
          assetParts.push(`eqf:${node.math.fallbackAssetId}`);
        break;
      case "image":
        assetParts.push(`img:${node.assetId}:${node.alt ?? ""}`);
        if (node.caption) walkInlines(node.caption);
        break;
      case "figure":
        for (const child of node.children) walkNode(child);
        if (node.caption) walkInlines(node.caption);
        break;
      case "list":
        structureParts.push(
          `${node.ordered ? "ol" : "ul"}:${node.start ?? 1}:${node.items.length}`,
        );
        for (const item of node.items) {
          structureParts.push("li");
          for (const child of item) walkNode(child);
        }
        break;
      case "table":
        structureParts.push(`tbl:${node.rows.length}`);
        for (const row of node.rows) {
          structureParts.push(`tr:${row.length}`);
          for (const cell of row) {
            structureParts.push(
              `td:${cell.header ? 1 : 0}:${cell.rowSpan ?? 1}:${cell.colSpan ?? 1}`,
            );
            for (const child of cell.children) walkNode(child);
          }
        }
        if (node.caption) walkInlines(node.caption);
        break;
      case "blockquote":
        for (const child of node.children) walkNode(child);
        break;
      case "conversation-message":
        metaParts.push(`role:${node.role}:${node.sourceTimestamp ?? ""}`);
        for (const child of node.children) walkNode(child);
        break;
      case "widget":
        metaParts.push("widget");
        if (node.snapshotAssetId) assetParts.push(`ws:${node.snapshotAssetId}`);
        if (node.dataAssetId) assetParts.push(`wd:${node.dataAssetId}`);
        for (const child of node.children) walkNode(child);
        break;
      case "unsupported":
        if (
          node.fallbackAssetId ||
          /image|asset|svg|canvas/iu.test(node.reason)
        )
          assetParts.push(
            `uimg:${node.reason}:${node.fallbackAssetId ?? ""}:${node.inertText ?? ""}`,
          );
        else metaParts.push(`u:${node.reason}:${node.inertText ?? ""}`);
        break;
      case "horizontal-rule":
        break;
    }
  }

  walkNode(block);
  const hashPart = async (parts: string[]) =>
    (
      await sha256HexFromBytes(encoder.encode(parts.join("\u001f")).buffer)
    ).slice(0, 16);
  const [text, codeMath, structure, assets, meta] = await Promise.all([
    hashPart(textParts),
    hashPart(codeMathParts),
    hashPart(structureParts),
    hashPart(assetParts),
    hashPart(metaParts),
  ]);
  return { text, codeMath, structure, assets, meta };
}

function isTextRun(value: unknown): value is Extract<Inline, { type: "text" }> {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    value.type === "text"
  );
}

function joinTextRuns(items: unknown[]): unknown[] {
  const joined: unknown[] = [];
  for (const item of items) {
    const previous = joined.at(-1);
    if (
      isTextRun(item) &&
      isTextRun(previous) &&
      item.lang === previous.lang &&
      item.dir === previous.dir &&
      JSON.stringify(item.marks) === JSON.stringify(previous.marks)
    ) {
      joined[joined.length - 1] = {
        ...previous,
        value: previous.value + item.value,
      };
    } else joined.push(item);
  }
  return joined;
}

type Conflict =
  | "reversed-order"
  | "content-changed"
  | "unexpected-insertion"
  | "duplicate-identity"
  | "ambiguous-order"
  | "ambiguous-message";

type ContentMismatch = {
  index: number;
  id: string;
  incoming: Record;
  category: DiffCategory;
  changedCategories: DiffCategory[];
  affectsProcessed: boolean;
  contentHashEqual: boolean;
  semanticHashEqual: boolean;
  prevVisualCount: number;
  currVisualCount: number;
  visualCompareOutcome: VisualCompareOutcome;
};

function merge(
  ordered: Record[],
  window: Record[],
  processed: number,
  conflict: (
    category: Conflict,
    affectsProcessed?: boolean,
    diffCategory?: DiffCategory,
    insertionKind?: InsertionKind,
    mismatch?: ContentMismatch,
  ) => never,
  onMismatch?: (
    mismatch: ContentMismatch,
  ) => "accept-updated" | "retry" | "fail",
  persistedVirtualGap?: {
    allowFullConversationOnly: boolean;
    durablyPersistedIds: ReadonlySet<string>;
  },
) {
  if (!ordered.length) {
    return {
      ordered: window,
      duplicates: 0,
      retry: false,
      hadInteriorInsertion: false,
      persistedVirtualGapCount: 0,
    };
  }
  const positions = new Map(ordered.map((record, index) => [record.id, index]));
  const next: Record[] = [];
  let previous = -1;
  let pending: Record[] = [];
  let duplicates = 0;
  let hadInteriorInsertion = false;
  let persistedVirtualGapCount = 0;
  for (const record of window) {
    const index = positions.get(record.id);
    if (index === undefined) {
      pending.push(record);
      continue;
    }
    if (index <= previous) conflict("reversed-order", index < processed);
    let chosen = ordered[index]!;
    if (chosen.contentHash !== record.contentHash) {
      const changedCategories = getChangedCategories(
        chosen.categories,
        record.categories,
      );
      const diffCategory =
        changedCategories.length === 0
          ? "unclassified"
          : changedCategories.length === 1
            ? changedCategories[0]!
            : "multiple";
      const affectsProcessed = index < processed;
      const mismatchInfo: ContentMismatch = {
        index,
        id: record.id,
        incoming: record,
        category: diffCategory,
        changedCategories,
        affectsProcessed,
        contentHashEqual: false,
        semanticHashEqual:
          record.continuityDiag?.semanticHashEqual ??
          chosen.semanticContinuityHash === record.semanticContinuityHash,
        prevVisualCount:
          record.continuityDiag?.prevVisualCount ??
          chosen.visualDescriptors?.length ??
          0,
        currVisualCount:
          record.continuityDiag?.currVisualCount ??
          record.visualDescriptors?.length ??
          0,
        visualCompareOutcome:
          record.continuityDiag?.visualCompareOutcome ?? "not-checked",
      };
      const decision = onMismatch?.(mismatchInfo) ?? "fail";
      if (decision === "retry") {
        return {
          ordered,
          duplicates: 0,
          retry: true,
          hadInteriorInsertion: false,
          persistedVirtualGapCount: 0,
        };
      }
      if (decision === "accept-updated" && !affectsProcessed) {
        chosen = {
          ...record,
          diagnostics: reconcileUpdatedRecordDiagnostics(chosen, record),
          diagnosticCollector: undefined,
        };
      } else {
        conflict(
          "content-changed",
          affectsProcessed,
          diffCategory,
          undefined,
          mismatchInfo,
        );
      }
    }
    const gap = ordered.slice(previous + 1, index);
    if (pending.length) {
      const affectsProcessed = previous + 1 < processed;
      const insertionKind: InsertionKind =
        previous < 0 ? "prepend" : "interior";
      if (affectsProcessed || gap.length > 0) {
        conflict(
          "unexpected-insertion",
          affectsProcessed,
          undefined,
          insertionKind,
        );
      }
      if (previous >= 0) {
        hadInteriorInsertion = true;
      }
    }
    if (previous >= 0 && gap.length) {
      // M6-01R3 Rule B (strictly narrowed): Allow preserving an interior DOM absence ONLY when:
      // 1) Full-conversation incremental capture (never selected-message capture),
      // 2) Zero unknown insertions inside the gap (pending.length === 0),
      // 3) Every missing record in [previous + 1 .. index - 1] has zero-based gIdx < processed
      //    (strict `<`; first unprocessed record gIdx === processed NEVER qualifies) AND is
      //    verified durably persisted via resolved onPersistBlock acknowledgment,
      // 4) Both flanking records (ordered[previous] and ordered[index]) matched exact identity
      //    and contentHash above (no mutation, no reversal).
      let allGapDurablyPersisted =
        persistedVirtualGap?.allowFullConversationOnly === true &&
        pending.length === 0;
      if (allGapDurablyPersisted) {
        for (let gIdx = previous + 1; gIdx < index; gIdx++) {
          if (
            gIdx >= processed ||
            !persistedVirtualGap!.durablyPersistedIds.has(ordered[gIdx]!.id)
          ) {
            allGapDurablyPersisted = false;
            break;
          }
        }
      }
      if (!allGapDurablyPersisted) {
        throw new CaptureStop("window-gap", "internal-hole");
      }
      persistedVirtualGapCount += gap.length;
    }
    // Preserve already-persisted (released) record entries while advancing order.
    next.push(...gap, ...pending, chosen);
    pending = [];
    previous = index;
    duplicates++;
  }
  if (!duplicates) throw new CaptureStop("window-gap", "disjoint");
  const tail = ordered.slice(previous + 1);
  if (tail.length && pending.length)
    conflict(
      "unexpected-insertion",
      previous + 1 < processed,
      undefined,
      "tail-drop",
    );
  return {
    ordered: [...next, ...tail, ...pending],
    duplicates,
    retry: false,
    hadInteriorInsertion,
    persistedVirtualGapCount,
  };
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

export function getHostViewportBottom(
  scrollHost: Element,
  doc: Document,
): number {
  const isDocumentScroller =
    scrollHost === doc.scrollingElement ||
    scrollHost === doc.documentElement ||
    scrollHost === doc.body;
  if (isDocumentScroller) {
    return doc.defaultView?.innerHeight || scrollHost.clientHeight;
  }
  return scrollHost.getBoundingClientRect().bottom;
}

export function isMessageRectBelowViewport(
  rect: { top: number; bottom: number; height: number },
  viewportBottom: number,
  tolerancePx = 1,
): boolean {
  return (
    rect.bottom > viewportBottom + tolerancePx &&
    (rect.height > 0 || rect.top > viewportBottom + tolerancePx)
  );
}

function hasRenderedTurnInViewport(
  turns: readonly Element[],
  scrollHost: Element,
  doc: Document,
): boolean {
  if (turns.length === 0) return false;
  const isDocumentScroller =
    scrollHost === doc.scrollingElement ||
    scrollHost === doc.documentElement ||
    scrollHost === doc.body;
  let viewportTop: number;
  let viewportBottom: number;
  if (isDocumentScroller) {
    viewportTop = 0;
    viewportBottom = doc.defaultView?.innerHeight || scrollHost.clientHeight;
  } else {
    const hostRect = scrollHost.getBoundingClientRect();
    viewportTop = hostRect.top;
    viewportBottom = hostRect.bottom;
  }
  if (viewportBottom <= viewportTop) return true;
  let hasLayoutRect = false;
  for (const turn of turns) {
    const rect = turn.getBoundingClientRect();
    if (rect.height > 0 || rect.width > 0) hasLayoutRect = true;
    if (rect.bottom > viewportTop + 1 && rect.top < viewportBottom - 1) {
      return true;
    }
  }
  return !hasLayoutRect;
}

export async function captureDynamicChatGPT(
  source: Document = document,
  options: {
    signal?: AbortSignal;
    limits?: Partial<Limits>;
    onProgress?: (progress: CaptureProgress) => void;
    onHeartbeat?: (info: {
      traversalPhase: "positioning" | "extracting";
      capturedUnits: number;
      chunksPersisted: number;
      tabHidden: boolean;
      elapsedMs: number;
    }) => void;
    collectAssets?: boolean;
    allowDetailsExpansion?: boolean;
    persistAsset?: (ref: AssetReference, blob: Blob) => Promise<void>;
    documentId?: string;
    selectedMessageIndices?: ReadonlySet<number>;
    scope?: CaptureScope;
    trace?: boolean | TraceBounds;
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
    onHeartbeat,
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
  let peakRetainedRecordDiagnostics = 0;
  let batchCount = 0;
  let steps = 0;
  let phaseASteps = 0;
  let phaseBSteps = 0;
  let gapRecoveryCount = 0;
  let noProgressCount = 0;
  let consecutiveNoProgress = 0;
  let bottomEdgeReached = false;
  let initialWindowConfirmed = false;
  let initialConfirmationObservations = 0;
  let trailingAdvanceCount = 0;
  let unchangedDownwardSteps = 0;
  let confirmReason:
    "downward-step" | "multi-batch" | "bottom-edge" | "pending" = "pending";
  let topStableTicks = 0;
  const TOP_STABLE_TICKS = 3;
  const FLUSH_HOLD_BACK = 1;
  const EDGE_TOLERANCE_PX = 2.5;
  const MAX_CONSECUTIVE_NO_PROGRESS = 5;
  const MAX_CONFLICT_RETRIES = 2;
  const MAX_GAP_RECOVERY = 5;
  // M4-01H Option 1: bounded pre-acknowledgment readiness retries (~540 ms for P1, ~360 ms for P3 at 180 ms ticks, capped by limits.waitMs).
  const MAX_EMPTY_MESSAGE_RETRIES = 3;
  const MAX_DETACHED_ASSET_RETRIES = 2;
  type ReadinessRetryState = {
    emptyRetries: number;
    detachedRetries: number;
    firstSeenAt: number;
  };
  const readinessRetries = new Map<string, ReadinessRetryState>();
  let activeReadinessRetryIds = new Set<string>();
  const persistedAssetIds = new Set<string>();
  const acknowledgedIds = new Set<string>();
  const durablyPersistedIds = new Set<string>();
  const observedMessageElements = new Map<string, Element>();
  const diagnostics = createBoundedDiagnosticCollector(
    MAX_RETAINED_DIAGNOSTICS,
  );
  const acknowledgedDiagnostics = createBoundedDiagnosticCollector(
    MAX_RETAINED_DIAGNOSTICS,
  );
  function warn(code: string, message: string) {
    diagnostics.add(
      {
        code,
        message,
        severity: "warning",
      },
      { deduplicateOnly: true },
    );
  }
  function warnUnverifiedAcknowledgedCode() {
    warn(
      "code-virtualized-incomplete",
      "A previously captured code block was only partially mounted when re-observed. Its hidden lines could not be verified without scrolling the acknowledged editor.",
    );
  }
  function collectAllDiagnostics(): Diagnostic[] {
    const combined = createBoundedDiagnosticCollector(MAX_RETAINED_DIAGNOSTICS);
    combined.mergeFrom(diagnostics);
    combined.mergeFrom(acknowledgedDiagnostics);
    for (const rec of ordered) {
      if (rec.diagnosticCollector) {
        combined.mergeFrom(rec.diagnosticCollector);
      } else {
        for (const item of rec.diagnostics ?? []) {
          combined.add(item);
        }
      }
    }
    return combined.snapshot().diagnostics;
  }

  const start = performance.now();
  const tracer = options.trace
    ? new CaptureTraceRecorder(
        {
          traceVersion: TRACE_FORMAT_VERSION,
          buildId: TRACE_BUILD_ID,
          tracingEnabled: true,
          scope: options.scope ?? "unknown",
          limits: { ...limits },
          batchSize: incremental ? 8 : limits.messages,
          holdBack: FLUSH_HOLD_BACK,
          topStableTicks: TOP_STABLE_TICKS,
          maxGapRecovery: MAX_GAP_RECOVERY,
          maxConflictRetries: MAX_CONFLICT_RETRIES,
          edgeTolerancePx: EDGE_TOLERANCE_PX,
          maxConsecutiveNoProgress: MAX_CONSECUTIVE_NO_PROGRESS,
        },
        start,
        typeof options.trace === "object" ? options.trace : undefined,
      )
    : undefined;
  let mutationCount = 0;
  let lastKnownTurns: readonly Element[] = [];
  let lastValidatedIds: string[] = [];
  let lastGapStrategy:
    | "in-place-settle"
    | "return-to-validated"
    | "backward-reanchor"
    | "small-forward"
    | "between-windows" = "return-to-validated";
  let cleanupCompleted = false;
  const deadline = start + limits.timeMs;
  const view = source.defaultView;
  const url = source.URL;
  const expansion = new Map<
    HTMLDetailsElement,
    { owner: Element; id: string }
  >();
  let region: Element | undefined;
  let host: Element | undefined;
  let hostBoundFromTurn = false;
  let original: { top: number; left: number } | undefined;
  let observer: MutationObserver | undefined;
  let consumeMutations: ((records: MutationRecord[]) => void) | undefined;
  let sourceRevision = 0;
  let departed = false;
  let changedAt = start;
  let movedAt = start;
  let scrollPending = false;
  let movedWhileHidden = false;
  let currentTurns: readonly Element[] = [];
  let scrollEvents: Document | Element | undefined;
  let expandedThisSample = false;
  let ordered: Record[] = [];
  let duplicateObservations = 0;
  let header: DocumentSnapshot["header"] | undefined;
  let restoration: RestorationReport = { status: "not-needed" };
  let reason: Stop = "unproven-edge";
  let stage: CaptureStage = "initialize";
  let failure: CaptureFailure | undefined;

  function scrolled() {
    scrollPending = false;
    movedWhileHidden = false;
    movedAt = performance.now();
  }

  function isScrollPending(now: number): boolean {
    if (!scrollPending) return false;
    if (
      source.visibilityState === "hidden" &&
      now - movedAt >= limits.sampleMs
    ) {
      // Chromium defers paint-driven DOM scroll events on hidden tabs while
      // scrollTo({ behavior: "instant" }) has already updated host.scrollTop.
      scrollPending = false;
      return false;
    }
    return true;
  }

  function isHiddenViewportUnrendered(): boolean {
    if (source.visibilityState !== "hidden") {
      movedWhileHidden = false;
      return false;
    }
    if (!movedWhileHidden || !host || currentTurns.length === 0) return false;
    return !hasRenderedTurnInViewport(currentTurns, host, source);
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

  function countScrollCandidates(element: Element): number {
    let count = 0;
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
        count++;
    }
    if (count === 0 && source.scrollingElement) count = 1;
    return count;
  }

  function countTurnDomReplacements(visibleIds: readonly string[]): number {
    if (!tracer || visibleIds.length === 0) return 0;
    if (lastKnownTurns.length !== visibleIds.length) return 0;
    const pairs: { id: string; element: Element }[] = [];
    for (let i = 0; i < visibleIds.length; i++) {
      pairs.push({ id: visibleIds[i]!, element: lastKnownTurns[i]! });
    }
    return tracer.countDomReplacements(pairs);
  }

  function buildReconcileMetrics(
    known: readonly Record[],
    curr: readonly Record[],
  ) {
    if (!tracer) return undefined;
    const knownPos = new Map(known.map((r, i) => [r.id, i]));
    const currIds = curr.map((r) => r.id);
    const currSet = new Set(currIds);
    const overlapIds: string[] = [];
    const newIds: string[] = [];
    let prevPos = -1;
    let orderChanged = false;
    for (const id of currIds) {
      const pos = knownPos.get(id);
      if (pos === undefined) {
        newIds.push(id);
      } else {
        overlapIds.push(id);
        if (pos <= prevPos) orderChanged = true;
        prevPos = pos;
      }
    }
    const droppedIds = lastValidatedIds.filter((id) => !currSet.has(id));
    return {
      prevAliases: tracer.aliasIds(lastValidatedIds),
      currAliases: tracer.aliasIds(currIds),
      knownRegionAliases: tracer.aliasIds(known.slice(-24).map((r) => r.id)),
      overlapAliases: tracer.aliasIds(overlapIds),
      newAliases: tracer.aliasIds(newIds),
      droppedAliases: tracer.aliasIds(droppedIds),
      orderChanged,
    };
  }

  function progress(waiting: boolean) {
    const previousStage = stage;
    stage = "report-progress";
    onProgress?.({
      phase: waiting ? "waiting" : "capturing",
      capturedUnits: ordered.length,
      chunksValidated: ordered.length,
      chunksPersisted: persistedSequence,
      estimatedTotal: null,
      elapsedMs: Math.round(performance.now() - start),
      coverage:
        diagnostics.stats().totalInputCount > 0 ? "incomplete" : "unknown",
    });
    stage = previousStage;
  }

  let lastHeartbeatAt = start;
  function maybeHeartbeat(force = false) {
    if (!onHeartbeat) return;
    const now = performance.now();
    if (!force && now - lastHeartbeatAt < 10_000) return;
    lastHeartbeatAt = now;
    const elapsedMs = Math.max(0, Math.round(now - start));
    const phase = topEdgeReached ? "extracting" : "positioning";
    const previousStage = stage;
    stage = "report-heartbeat";
    onHeartbeat({
      traversalPhase: phase,
      capturedUnits: ordered.length,
      chunksPersisted: persistedSequence,
      tabHidden: source.visibilityState === "hidden",
      elapsedMs,
    });
    stage = previousStage;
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
    let waitingSince: number | undefined;
    let lastProgressAt: number | undefined;
    let waitProgressResets = 0;
    const seenWaitStates = new Set<string>();
    const seenWaitIds = new Set<string>();
    let peakWaitTurns = 0;
    let peakWaitNonEmpty = 0;
    let peakWaitChars = 0;
    let peakWaitMedia = 0;
    let peakWaitReadyImages = 0;
    let peakWaitKnown = 0;
    let peakWaitAck = 0;
    const encoder = new TextEncoder();

    function resetWaitWatchdog() {
      waitingSince = undefined;
      lastProgressAt = undefined;
      seenWaitStates.clear();
      seenWaitIds.clear();
      peakWaitTurns = 0;
      peakWaitNonEmpty = 0;
      peakWaitChars = 0;
      peakWaitMedia = 0;
      peakWaitReadyImages = 0;
      peakWaitKnown = 0;
      peakWaitAck = 0;
    }

    function evaluateWaitWatchdog(
      now: number,
      visibleIds: readonly string[],
    ): { stalled: boolean; stallElapsedMs: number; remainingMs: number } {
      const snap = measureReadinessProgress(
        region,
        visibleIds,
        ordered.length,
        persistedSequence,
      );
      if (waitingSince === undefined || lastProgressAt === undefined) {
        waitingSince = now;
        lastProgressAt = now;
        seenWaitStates.clear();
        seenWaitStates.add(snap.stateKey);
        seenWaitIds.clear();
        for (const id of snap.visibleIds) {
          if (seenWaitIds.size < 512) seenWaitIds.add(id);
        }
        peakWaitTurns = snap.turnCount;
        peakWaitNonEmpty = snap.nonEmptyCount;
        peakWaitChars = snap.totalChars;
        peakWaitMedia = snap.mediaCount;
        peakWaitReadyImages = snap.readyImageCount;
        peakWaitKnown = snap.knownCount;
        peakWaitAck = snap.acknowledgedCount;
        return {
          stalled: false,
          stallElapsedMs: 0,
          remainingMs: limits.waitMs,
        };
      }

      const hasNewVisibleId = snap.visibleIds.some(
        (id) => !seenWaitIds.has(id),
      );
      const isForwardProgress =
        !seenWaitStates.has(snap.stateKey) &&
        (hasNewVisibleId ||
          snap.turnCount > peakWaitTurns ||
          snap.nonEmptyCount > peakWaitNonEmpty ||
          snap.totalChars > peakWaitChars ||
          snap.mediaCount > peakWaitMedia ||
          snap.readyImageCount > peakWaitReadyImages ||
          snap.knownCount > peakWaitKnown ||
          snap.acknowledgedCount > peakWaitAck);

      if (isForwardProgress) {
        if (seenWaitStates.size < 256) seenWaitStates.add(snap.stateKey);
        for (const id of snap.visibleIds) {
          if (seenWaitIds.size < 512) seenWaitIds.add(id);
        }
        peakWaitTurns = Math.max(peakWaitTurns, snap.turnCount);
        peakWaitNonEmpty = Math.max(peakWaitNonEmpty, snap.nonEmptyCount);
        peakWaitChars = Math.max(peakWaitChars, snap.totalChars);
        peakWaitMedia = Math.max(peakWaitMedia, snap.mediaCount);
        peakWaitReadyImages = Math.max(
          peakWaitReadyImages,
          snap.readyImageCount,
        );
        peakWaitKnown = Math.max(peakWaitKnown, snap.knownCount);
        peakWaitAck = Math.max(peakWaitAck, snap.acknowledgedCount);
        lastProgressAt = now;
        waitProgressResets++;
      }

      const stallElapsedMs = Math.max(0, now - lastProgressAt);
      return {
        stalled: stallElapsedMs >= limits.waitMs,
        stallElapsedMs: Math.round(stallElapsedMs),
        remainingMs: Math.max(0, limits.waitMs - stallElapsedMs),
      };
    }

    function diagnoseReadinessStall(
      phaseLabel: "top-positioning" | "downward-traversal",
      missingEvidence: string,
      stallElapsedMs: number,
    ) {
      warn(
        "readiness-stalled",
        `Capture stalled during ${phaseLabel} (${missingEvidence}) after ${stallElapsedMs} ms without validated progress (limit ${limits.waitMs} ms, progressResets ${waitProgressResets}, known ${ordered.length}, acknowledged ${persistedSequence}).`,
      );
    }

    let conflictRetries = 0;
    let gapRecoveryAttempts = 0;
    type GapRecoveryEpisode = {
      anchorScrollTop: number;
      anchorScrollHeight: number;
      failedScrollTop: number;
      failedScrollHeight: number;
      visitedTops: number[];
    };
    let activeGapEpisode: GapRecoveryEpisode | null = null;
    let scrollStepFactor = 0.6;
    let lastValidatedScrollTop = 0;
    let lastValidatedScrollHeight = 0;
    let lastValidatedIdsKey = "";
    let lastExtractedAt = 0;
    let pendingCandidate: { index: number; hash: string } | undefined;

    function orderingConflict(
      category: Conflict,
      windowSize: number,
      affectsProcessed = false,
      diffCategory?: DiffCategory,
      retryOutcome?: string,
      insertionKind?: InsertionKind,
      ambiguousDetail?: AmbiguousMessageDiagnostic,
    ): never {
      const watchdogActive = waitingSince !== undefined;
      const detail = [
        diffCategory ? `category ${diffCategory}` : "",
        insertionKind ? `insertion ${insertionKind}` : "",
        retryOutcome ? `retries ${retryOutcome}` : "",
        ambiguousDetail ? `subReason ${ambiguousDetail.subReason}` : "",
        ambiguousDetail ? `root ${ambiguousDetail.hasContentRoot}` : "",
        ambiguousDetail ? `visible ${ambiguousDetail.contentRootVisible}` : "",
        ambiguousDetail ? `hydrating ${ambiguousDetail.hydrating}` : "",
        ambiguousDetail
          ? `placeholder ${ambiguousDetail.hasPlaceholderSlot}`
          : "",
        ambiguousDetail ? `watchdog ${watchdogActive}` : "",
      ]
        .filter(Boolean)
        .join(", ");
      const label = ambiguousDetail
        ? `${category}: ${ambiguousDetail.subReason}`
        : category;
      warn(
        "ordering-detail",
        `Ordering conflict (${label}) at ${direction < 0 ? "upward" : "downward"} traversal. Window ${windowSize}, known ${ordered.length}, acknowledged ${persistedSequence}, processed prefix affected ${affectsProcessed}${detail ? `, ${detail}` : ""}.`,
      );
      throw new CaptureStop("ordering-conflict");
    }

    while (true) {
      stage = "observe-conversation";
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
      let visibleTurnCount = 0;
      let batchStart = 0;
      let batchSize = incremental ? 8 : Number.MAX_SAFE_INTEGER;
      let totalVisible = Infinity;
      let windowUnsettled = false;
      let windowStreaming = false;
      let windowBusy = false;
      let windowAwaitingAsset = false;
      let windowAwaitingInitial = false;
      let windowUnrenderedHidden = false;
      let windowVisibleIds: readonly string[] = [];
      let windowGapRetry = false;
      let windowReadinessRetry = false;
      const maxJobBatches = limits.messages * 4;

      const onRegion = (main: Element, turns: readonly Element[]) => {
        const previousStage = stage;
        stage = "bind-scroll-container";
        visibleTurnCount = turns.length;
        currentTurns = turns;
        if (tracer) lastKnownTurns = turns;
        if (region && region !== main) throw new CaptureStop("source-lost");
        const candidate = turns[0]
          ? scrollHost(turns[0])
          : (host ?? scrollHost(main));
        if (!candidate || turns.some((turn) => scrollHost(turn) !== candidate))
          throw new CaptureStop("invalid-source");
        if (host && host !== candidate) {
          if (!hostBoundFromTurn && turns.length > 0 && ordered.length === 0) {
            scrollEvents?.removeEventListener("scroll", scrolled);
            host = candidate;
            hostBoundFromTurn = true;
            scrollEvents =
              candidate === source.scrollingElement ? source : candidate;
            scrollEvents.addEventListener("scroll", scrolled);
            original = { top: host.scrollTop, left: host.scrollLeft };
            lastValidatedScrollTop = host.scrollTop;
            lastValidatedScrollHeight = host.scrollHeight;
          } else {
            if (tracer) {
              tracer.record({
                kind: "scroll-container",
                candidateCount: countScrollCandidates(turns[0] ?? main),
                containerId: tracer.aliasContainer(candidate),
                category: classifyScrollContainer(candidate, source),
                changed: true,
                reason: "container-changed",
                scrollTop: Math.round(candidate.scrollTop * 10) / 10,
                scrollHeight: Math.round(candidate.scrollHeight),
                clientHeight: Math.round(candidate.clientHeight),
              });
            }
            throw new CaptureStop("source-lost");
          }
        }
        if (turns.length > 0) {
          hostBoundFromTurn = true;
        }
        if (!region) {
          region = main;
          host = candidate;
          if (tracer) {
            tracer.record({
              kind: "scroll-container",
              candidateCount: countScrollCandidates(turns[0] ?? main),
              containerId: tracer.aliasContainer(candidate),
              category: classifyScrollContainer(candidate, source),
              changed: false,
              reason: "initial-selection",
              scrollTop: Math.round(candidate.scrollTop * 10) / 10,
              scrollHeight: Math.round(candidate.scrollHeight),
              clientHeight: Math.round(candidate.clientHeight),
            });
          }
          scrollEvents =
            candidate === source.scrollingElement ? source : candidate;
          scrollEvents.addEventListener("scroll", scrolled);
          original = { top: host.scrollTop, left: host.scrollLeft };
          lastValidatedScrollTop = host.scrollTop;
          lastValidatedScrollHeight = host.scrollHeight;
          consumeMutations = (records) => {
            const hasTurns =
              visibleTurnCount > 0 ||
              Boolean(main.querySelector(TURN_CONTAINER_SELECTOR));
            const meaningful = records.some((rec) => {
              const targetEl =
                rec.target instanceof Element
                  ? rec.target
                  : rec.target.parentElement;
              if (targetEl?.closest(IGNORED_MUTATION_ANCESTOR_SELECTOR)) {
                return false;
              }
              if (rec.type === "attributes") {
                const attrName = rec.attributeName?.toLowerCase() ?? "";
                if (!targetEl?.closest(TURN_CONTAINER_SELECTOR)) {
                  return attrName === "aria-busy";
                }
                if (
                  attrName === "class" ||
                  attrName === "style" ||
                  attrName === "tabindex" ||
                  attrName === "data-state" ||
                  attrName.startsWith("data-hover")
                ) {
                  return false;
                }
                return true;
              }
              if (hasTurns && !targetEl?.closest(TURN_CONTAINER_SELECTOR)) {
                if (rec.type === "childList") {
                  const touchesTurn = (list: NodeList) => {
                    for (const node of list) {
                      if (
                        node instanceof Element &&
                        (node.matches(TURN_CONTAINER_SELECTOR) ||
                          Boolean(node.querySelector(TURN_CONTAINER_SELECTOR)))
                      ) {
                        return true;
                      }
                    }
                    return false;
                  };
                  return (
                    touchesTurn(rec.addedNodes) || touchesTurn(rec.removedNodes)
                  );
                }
                return false;
              }
              return true;
            });
            if (!meaningful) return;
            changedAt = performance.now();
            sourceRevision++;
            if (tracer) mutationCount++;
          };
          observer = new MutationObserver(consumeMutations);
          observer.observe(main, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
          });
        }
        stage = previousStage;
      };

      // Phase A (incremental): locate conversation beginning via lightweight discovery only
      // (no semantic extraction, asset resolution, or hash accumulation during upward scroll).
      const incrementalMaxTurns = Math.max(
        MAX_STATIC_TURNS,
        Math.min(limits.messages, MAX_INCREMENTAL_MOUNTED_TURNS),
      );
      maybeHeartbeat();
      if (incremental && !topEdgeReached) {
        const obs = observeChatGPT(source, signal, () => undefined, onRegion, {
          startMessageIndex: 0,
          maxMessages: 1,
          maxNodes: MAX_SINGLE_MESSAGE_OBSERVATION_NODES,
          maxTurns: incrementalMaxTurns,
        });
        if (!sameSource()) throw new CaptureStop("source-lost");
        if (!host || !region) {
          for (const item of obs.diagnostics) warn(item.code, item.message);
          throw new CaptureStop(
            obs.diagnostics.some(({ code }) => code === "static-limit")
              ? "data-limit"
              : "invalid-source",
          );
        }
        stage = "check-readiness";
        const now = performance.now();
        if (now >= deadline) {
          warn(
            "dynamic-limit",
            `Dynamic capture exceeded time limit (${Math.round(now - start)} ms >= ${limits.timeMs} ms) during top-positioning.`,
          );
          throw new CaptureStop("time-limit");
        }
        if (obs.diagnostics.some(({ code }) => code === "static-limit")) {
          for (const item of obs.diagnostics) warn(item.code, item.message);
          throw new CaptureStop("data-limit");
        }
        const streaming = obs.diagnostics.some(
          ({ code }) => code === "streaming",
        );
        const busy =
          region.closest('[aria-busy="true"]') ||
          host.closest('[aria-busy="true"]');
        const unrenderedHiddenViewport = isHiddenViewportUnrendered();
        const unsettled =
          isScrollPending(now) ||
          unrenderedHiddenViewport ||
          now - Math.max(changedAt, movedAt) < limits.sampleMs;
        if (tracer) {
          const visIds = obs.visibleMessageIds ?? [];
          tracer.record({
            kind: "observation",
            phase: "phase-a",
            step: steps,
            direction: -1,
            scrollTop: Math.round(host.scrollTop * 10) / 10,
            scrollHeight: Math.round(host.scrollHeight),
            clientHeight: Math.round(host.clientHeight),
            mutationCount,
            streaming,
            busy: Boolean(busy),
            unsettled,
            atEdge: host.scrollTop <= EDGE_TOLERANCE_PX,
            visibleTurns: obs.totalVisibleMessages ?? visibleTurnCount,
            extractedTurns: 0,
            batchIndex: 0,
            batchSize: 1,
            knownCount: ordered.length,
            acknowledgedCount: persistedSequence,
            retainedCount: Math.max(0, ordered.length - nextPersistIndex),
            visibleAliases: tracer.aliasIds(visIds),
            extractedAliases: [],
            domReplacedCount: countTurnDomReplacements(visIds),
            fastPathSkipped: false,
            hydrating: Boolean(obs.hydrating),
            readinessWatchdogActive: waitingSince !== undefined,
            ...(obs.ambiguousDiagnostic
              ? {
                  ambiguousSubReason: obs.ambiguousDiagnostic.subReason,
                  hasContentRoot: obs.ambiguousDiagnostic.hasContentRoot,
                  contentRootVisible:
                    obs.ambiguousDiagnostic.contentRootVisible,
                  hasPlaceholderSlot:
                    obs.ambiguousDiagnostic.hasPlaceholderSlot,
                }
              : {}),
          });
        }
        const awaitingInitialContent =
          (ordered.length === 0 &&
            visibleTurnCount === 0 &&
            (Boolean(busy) ||
              streaming ||
              hasInitialLoadingIndicator(region))) ||
          Boolean(obs.hydrating);
        if (streaming || busy || unsettled || awaitingInitialContent) {
          const waitEval = evaluateWaitWatchdog(
            now,
            obs.visibleMessageIds ?? [],
          );
          const remainingMs = waitEval.remainingMs;
          progress(true);
          if (waitEval.stalled) {
            const missingEvidence = streaming
              ? "waiting for streaming completion"
              : awaitingInitialContent
                ? "waiting for initial conversation content"
                : unrenderedHiddenViewport
                  ? "waiting for virtualized content to render in hidden tab"
                  : busy
                    ? "waiting for busy indicator to clear"
                    : "waiting for DOM stabilization";
            diagnoseReadinessStall(
              "top-positioning",
              missingEvidence,
              waitEval.stallElapsedMs,
            );
            throw new CaptureStop(
              streaming ? "stream-timeout" : "loading-timeout",
            );
          }
          stage = "wait-for-page";
          await pause(
            Math.max(0, Math.min(limits.sampleMs, deadline - now, remainingMs)),
            signal,
          );
          continue;
        }
        resetWaitWatchdog();
        for (const { code } of obs.diagnostics) {
          if (
            code === "ambiguous-order" ||
            code === "duplicate-identity" ||
            code === "ambiguous-message"
          )
            orderingConflict(
              code,
              visibleTurnCount,
              false,
              undefined,
              undefined,
              undefined,
              code === "ambiguous-message"
                ? obs.ambiguousDiagnostic
                : undefined,
            );
        }
        if (obs.detection !== "conversation") {
          for (const item of obs.diagnostics) warn(item.code, item.message);
          throw new CaptureStop("invalid-source");
        }
        const maximum = Math.max(0, host.scrollHeight - host.clientHeight);
        if (host.scrollTop <= EDGE_TOLERANCE_PX) {
          consecutiveNoProgress = 0;
          const edge = `top:${maximum}:${(obs.visibleMessageIds ?? []).join("\0")}:${obs.totalVisibleMessages ?? 0}`;
          if (edge === priorEdge) {
            topStableTicks++;
            if (topStableTicks >= TOP_STABLE_TICKS - 1) {
              topEdgeReached = true;
              direction = 1;
              priorEdge = undefined;
              topStableTicks = 0;
              lastValidatedScrollTop = host.scrollTop;
              maybeHeartbeat(true);
              continue;
            }
          } else {
            priorEdge = edge;
            topStableTicks = 0;
          }
        } else {
          priorEdge = undefined;
          topStableTicks = 0;
          if (steps >= limits.steps) {
            warn(
              "dynamic-limit",
              `Dynamic capture exceeded scroll-steps limit (${steps + 1} > ${limits.steps}) during top-positioning. (phaseA ${phaseASteps}, phaseB ${phaseBSteps}, gaps ${gapRecoveryCount}, noProgress ${noProgressCount}, viewport ${host.clientHeight}px, scrollH ${host.scrollHeight}px)`,
            );
            throw new CaptureStop("step-limit");
          }
          steps++;
          phaseASteps++;
          const jump =
            host.scrollTop < host.clientHeight * 3
              ? Math.max(1, Math.floor(host.clientHeight * 0.75))
              : Math.max(
                  Math.max(1, Math.floor(host.clientHeight * 3)),
                  Math.floor(host.scrollTop * 0.5),
                );
          const top = Math.max(0, host.scrollTop - jump);
          const beforeTop = host.scrollTop;
          const phaseAReason =
            beforeTop < host.clientHeight * 3
              ? "phase-a-approach"
              : "phase-a-fast";
          stage = "scroll-traversal";
          host.scrollTo({ top, behavior: "instant" });
          const moved = Math.abs(host.scrollTop - beforeTop) >= 0.5;
          if (tracer) {
            tracer.record({
              kind: "scroll",
              phase: "phase-a",
              step: steps,
              direction: -1,
              requestedTop: Math.round(top * 10) / 10,
              beforeTop: Math.round(beforeTop * 10) / 10,
              afterTop: Math.round(host.scrollTop * 10) / 10,
              moved,
              scrollHeight: Math.round(host.scrollHeight),
              clientHeight: Math.round(host.clientHeight),
              reason: phaseAReason,
            });
          }
          if (moved) {
            scrollPending = true;
            if (source.visibilityState === "hidden") movedWhileHidden = true;
            consecutiveNoProgress = 0;
          } else {
            noProgressCount++;
            consecutiveNoProgress++;
            if (consecutiveNoProgress >= MAX_CONSECUTIVE_NO_PROGRESS) {
              warn(
                "dynamic-limit",
                `Dynamic capture could not make scroll progress during top-positioning (${consecutiveNoProgress} no-progress attempts, phaseA ${phaseASteps}, viewport ${host.clientHeight}px, scrollH ${host.scrollHeight}px).`,
              );
              throw new CaptureStop("step-limit");
            }
          }
          movedAt = performance.now();
        }
        stage = "wait-for-page";
        await pause(
          Math.max(0, Math.min(limits.sampleMs, deadline - performance.now())),
          signal,
        );
        continue;
      }

      // Phase B fast-path: skip redundant semantic re-extraction if the exact same
      // validated message set remains rendered and untouched since last extraction.
      stage = "observe-conversation";
      let skipExtraction = false;
      if (
        incremental &&
        topEdgeReached &&
        gapRecoveryAttempts === 0 &&
        ordered.length > 0 &&
        activeReadinessRetryIds.size === 0 &&
        lastValidatedIdsKey !== "" &&
        changedAt <= lastExtractedAt
      ) {
        const probe = observeChatGPT(
          source,
          signal,
          () => undefined,
          onRegion,
          {
            startMessageIndex: 0,
            maxMessages: 1,
            maxNodes: MAX_SINGLE_MESSAGE_OBSERVATION_NODES,
            maxTurns: incrementalMaxTurns,
          },
        );
        if (!sameSource()) throw new CaptureStop("source-lost");
        stage = "check-readiness";
        const probeBusy =
          region?.closest('[aria-busy="true"]') ||
          host?.closest('[aria-busy="true"]');
        const probeStreaming = probe.diagnostics.some(
          ({ code }) => code === "streaming",
        );
        const probeNow = performance.now();
        const probeUnsettled =
          isScrollPending(probeNow) ||
          isHiddenViewportUnrendered() ||
          probeNow - Math.max(changedAt, movedAt) < limits.sampleMs;
        if (
          !probeBusy &&
          !probeStreaming &&
          !probeUnsettled &&
          probe.detection === "conversation" &&
          (probe.visibleMessageIds ?? []).join("\0") === lastValidatedIdsKey
        ) {
          resetWaitWatchdog();
          skipExtraction = true;
          if (host) {
            lastValidatedScrollTop = host.scrollTop;
            lastValidatedScrollHeight = host.scrollHeight;
          }
          // M6-01R3 Rule A: Never confirm a <=4-message initial window inside the untouched-window
          // fast path (prevents premature acknowledgment before 4-to-7 interior hydration).
          // Only allow confirmation after >=2 settled downward observations when >=5 turns are present.
          if (!initialWindowConfirmed && phaseBSteps > 0) {
            unchangedDownwardSteps++;
            if (ordered.length >= 5 && unchangedDownwardSteps >= 2) {
              initialWindowConfirmed = true;
              confirmReason = "downward-step";
              initialConfirmationObservations++;
            }
          }
          if (tracer && host) {
            const visIds = probe.visibleMessageIds ?? [];
            const visAliases = tracer.aliasIds(visIds);
            const maxScroll = Math.max(
              0,
              host.scrollHeight - host.clientHeight,
            );
            tracer.record({
              kind: "observation",
              phase: "phase-b",
              step: steps,
              direction: direction < 0 ? -1 : 1,
              scrollTop: Math.round(host.scrollTop * 10) / 10,
              scrollHeight: Math.round(host.scrollHeight),
              clientHeight: Math.round(host.clientHeight),
              mutationCount,
              streaming: false,
              busy: false,
              unsettled: false,
              atEdge: maxScroll - host.scrollTop <= EDGE_TOLERANCE_PX,
              visibleTurns: probe.totalVisibleMessages ?? visibleTurnCount,
              extractedTurns: 0,
              batchIndex: 0,
              batchSize,
              knownCount: ordered.length,
              acknowledgedCount: persistedSequence,
              retainedCount: Math.max(0, ordered.length - nextPersistIndex),
              visibleAliases: visAliases,
              extractedAliases: [],
              domReplacedCount: countTurnDomReplacements(visIds),
              fastPathSkipped: true,
            });
            tracer.markValidated({
              scrollTop: host.scrollTop,
              scrollHeight: host.scrollHeight,
              clientHeight: host.clientHeight,
              aliases: visAliases,
            });
          }
        }
      }

      async function flushPersistedBlocks(
        holdBack = FLUSH_HOLD_BACK,
        forceMemoryBound = false,
      ) {
        if (!onPersistBlock || !topEdgeReached || !header) return;
        if (!initialWindowConfirmed && holdBack > 0) return;
        const previousStage = stage;
        stage = "prepare-persistence";
        const ackBefore = persistedSequence;
        const retainedBefore = Math.max(0, ordered.length - nextPersistIndex);
        const flushedIds: string[] = [];
        const docId = requestedDocumentId ?? header.id;
        let flushUntil = Math.max(nextPersistIndex, ordered.length - holdBack);
        if (activeReadinessRetryIds.size > 0) {
          for (let idx = nextPersistIndex; idx < flushUntil; idx++) {
            const candidate = ordered[idx];
            if (candidate && activeReadinessRetryIds.has(candidate.id)) {
              flushUntil = idx;
              break;
            }
          }
        }
        // Strengthen Rule A: during downward traversal (within bounded memory),
        // never irreversibly acknowledge a message whose live DOM element still
        // extends below the current viewport bottom. This prevents premature
        // acknowledgment of unvisited below-viewport messages before ChatGPT
        // finishes lazily hydrating interior turns as the viewport approaches.
        const memoryBoundFlush =
          forceMemoryBound || ordered.length - nextPersistIndex > batchSize;
        if (holdBack > 0 && !bottomEdgeReached && host && !memoryBoundFlush) {
          const viewportBottom = getHostViewportBottom(host, source);
          for (let idx = nextPersistIndex; idx < flushUntil; idx++) {
            const candidate = ordered[idx];
            if (!candidate) continue;
            const element = observedMessageElements.get(candidate.id);
            if (element && element.isConnected) {
              const rect = element.getBoundingClientRect();
              if (isMessageRectBelowViewport(rect, viewportBottom)) {
                flushUntil = idx;
                break;
              }
            }
          }
        }
        while (nextPersistIndex < flushUntil) {
          stage = "prepare-persistence";
          if (signal?.aborted) throw new CaptureStop("cancelled");
          const rec = ordered[nextPersistIndex];
          const messageNumber = nextPersistIndex + 1;
          nextPersistIndex++;
          if (rec) {
            acknowledgedIds.add(rec.id);
            observedMessageElements.delete(rec.id);
            if (rec.diagnosticCollector) {
              acknowledgedDiagnostics.mergeFrom(rec.diagnosticCollector);
            } else {
              for (const d of rec.diagnostics ?? []) {
                acknowledgedDiagnostics.add(d);
              }
            }
            rec.diagnosticCollector = undefined;
            rec.diagnostics = undefined;
            if (tracer) flushedIds.push(rec.id);
          }
          if (!rec?.block) continue;
          if (
            selectedMessageIndices &&
            !selectedMessageIndices.has(messageNumber)
          ) {
            // Never send unselected blocks or their assets to storage.
            rec.block = undefined;
            continue;
          }
          walkBlocks([rec.block], (node) => {
            node.id = `b-${docId}-${nextSourceOrder}`;
            node.provenance.sourceOrder = nextSourceOrder++;
          });
          const assetIds = collectBlockAssetIds(rec.block);
          const assetsToPersist: { ref: AssetReference; blob: Blob }[] = [];
          stage = "validate-block-assets";
          for (const assetId of assetIds) {
            // Comparison-only placeholders must never enter persisted content.
            if (assetId.startsWith("ack-visual:")) {
              throw new CaptureStop("capture-failed", undefined, {
                code: "capture-failed-ack-visual",
                stage: "validate-block-assets",
              });
            }
            if (persistedAssetIds.has(assetId)) continue;
            const ref = assetCollector?.getAssetRef(assetId);
            const blob = assetCollector?.getBlob(assetId);
            if (!ref || !blob) {
              throw new CaptureStop("capture-failed", undefined, {
                code: "capture-failed-missing-asset-blob",
                stage: "validate-block-assets",
              });
            }
            assetsToPersist.push({ ref, blob });
            persistedAssetIds.add(assetId);
          }
          stage = "persist-block";
          await onPersistBlock({
            sequence: persistedSequence,
            block: rec.block,
            assets: assetsToPersist,
          });
          stage = "release-persisted-assets";
          durablyPersistedIds.add(rec.id);
          persistedSequence++;
          // Release acknowledged block tree and persisted binary blobs from content-script memory.
          rec.block = undefined;
          for (const { ref } of assetsToPersist) {
            assetCollector?.releaseBlob(ref.id);
          }
        }
        stage = "release-persisted-assets";
        const retainedAssetIds = new Set<string>();
        for (let i = nextPersistIndex; i < ordered.length; i++) {
          const blk = ordered[i]?.block;
          if (blk) collectBlockAssetIds(blk, retainedAssetIds);
        }
        for (const { id } of capturedAssets) {
          if (!persistedAssetIds.has(id) && !retainedAssetIds.has(id)) {
            assetCollector?.releaseBlob(id);
          }
        }
        if (tracer && flushedIds.length > 0) {
          tracer.record({
            kind: "persist",
            ackBefore,
            ackAfter: persistedSequence,
            retainedBefore,
            retainedAfter: Math.max(0, ordered.length - nextPersistIndex),
            acknowledgedAliases: tracer.aliasIds(flushedIds),
            blockedByGap: gapRecoveryAttempts > 0,
          });
        }
        stage = previousStage;
      }

      while (!skipExtraction && batchStart < totalVisible) {
        stage = "extract-batch";
        if (signal?.aborted) throw new CaptureStop("cancelled");
        if (!sameSource()) throw new CaptureStop("source-lost");
        if (performance.now() >= deadline) {
          warn(
            "dynamic-limit",
            `Dynamic capture exceeded time limit (${Math.round(performance.now() - start)} ms >= ${limits.timeMs} ms) during scroll-traversal.`,
          );
          throw new CaptureStop("time-limit");
        }
        if (incremental) {
          if (batchCount >= maxJobBatches) {
            warn(
              "dynamic-limit",
              `Dynamic capture exceeded extraction-batches limit (${batchCount + 1} > ${maxJobBatches}) during batch-extraction.`,
            );
            throw new CaptureStop("data-limit");
          }
          batchCount++;
        }
        const result = captureChatGPTDocument(source, signal, {
          assets: assetCollector,
          deferVirtualizedCodeRecovery: true,
          ...(incremental
            ? {
                batch: {
                  startMessageIndex: batchStart,
                  maxMessages: batchSize,
                  maxTurns: incrementalMaxTurns,
                  ...(batchSize === 1
                    ? {
                        maxCharacters: MAX_SINGLE_MESSAGE_CAPTURE_CHARACTERS,
                        maxNodes: MAX_SINGLE_MESSAGE_OBSERVATION_NODES,
                      }
                    : {}),
                },
                acknowledgedIds,
              }
            : {}),
          onRegion,
          beforeMessage(message, walk, sourceId) {
            if (sourceId?.trim()) {
              observedMessageElements.set(sourceId, message);
            }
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
        if (
          incremental &&
          batchSize > 1 &&
          result.diagnostics.some(({ code }) => code === "static-limit")
        ) {
          assetCollector?.clearPending();
          batchSize = 1;
          continue;
        }
        if (!host || !region) {
          for (const item of result.diagnostics) warn(item.code, item.message);
          throw new CaptureStop(
            result.diagnostics.some(({ code }) => code === "static-limit")
              ? "data-limit"
              : "invalid-source",
          );
        }
        stage = "check-readiness";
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
        const unrenderedHiddenViewport = isHiddenViewportUnrendered();
        const unsettled =
          isScrollPending(now) ||
          unrenderedHiddenViewport ||
          expandedThisSample ||
          now - Math.max(changedAt, movedAt) < limits.sampleMs;
        const awaitingInitialContent =
          (ordered.length === 0 &&
            visibleTurnCount === 0 &&
            (Boolean(busy) ||
              streaming ||
              hasInitialLoadingIndicator(region))) ||
          Boolean(result.hydrating);
        const awaitingAsset =
          assetCollector?.hasPendingImageWithoutSource() &&
          (lastProgressAt === undefined ||
            now - lastProgressAt < limits.waitMs);
        if (
          streaming ||
          busy ||
          unsettled ||
          awaitingAsset ||
          awaitingInitialContent
        ) {
          if (tracer) {
            const visIds = result.visibleMessageIds ?? [];
            const maxScroll = Math.max(
              0,
              host.scrollHeight - host.clientHeight,
            );
            tracer.record({
              kind: "observation",
              phase: topEdgeReached ? "phase-b" : "phase-a",
              step: steps,
              direction: direction < 0 ? -1 : 1,
              scrollTop: Math.round(host.scrollTop * 10) / 10,
              scrollHeight: Math.round(host.scrollHeight),
              clientHeight: Math.round(host.clientHeight),
              mutationCount,
              streaming,
              busy: Boolean(busy),
              unsettled:
                unsettled || Boolean(awaitingAsset) || awaitingInitialContent,
              atEdge:
                direction < 0
                  ? host.scrollTop <= EDGE_TOLERANCE_PX
                  : maxScroll - host.scrollTop <= EDGE_TOLERANCE_PX,
              visibleTurns: result.totalVisibleMessages ?? visibleTurnCount,
              extractedTurns: 0,
              batchIndex: batchStart,
              batchSize,
              knownCount: ordered.length,
              acknowledgedCount: persistedSequence,
              retainedCount: Math.max(0, ordered.length - nextPersistIndex),
              visibleAliases: tracer.aliasIds(visIds),
              extractedAliases: [],
              domReplacedCount: countTurnDomReplacements(visIds),
              fastPathSkipped: false,
              hydrating: Boolean(result.hydrating),
              readinessWatchdogActive: waitingSince !== undefined,
              ...(result.ambiguousDiagnostic
                ? {
                    ambiguousSubReason: result.ambiguousDiagnostic.subReason,
                    hasContentRoot: result.ambiguousDiagnostic.hasContentRoot,
                    contentRootVisible:
                      result.ambiguousDiagnostic.contentRootVisible,
                    hasPlaceholderSlot:
                      result.ambiguousDiagnostic.hasPlaceholderSlot,
                  }
                : {}),
            });
          }
          assetCollector?.clearPending();
          windowUnsettled = true;
          windowStreaming = streaming;
          windowBusy = Boolean(busy);
          windowAwaitingAsset = Boolean(awaitingAsset);
          windowAwaitingInitial = awaitingInitialContent;
          windowUnrenderedHidden = unrenderedHiddenViewport;
          windowVisibleIds = result.visibleMessageIds ?? [];
          break;
        }
        resetWaitWatchdog();
        for (const { code } of result.diagnostics) {
          if (
            code === "ambiguous-order" ||
            code === "duplicate-identity" ||
            code === "ambiguous-message"
          )
            orderingConflict(
              code,
              visibleTurnCount,
              false,
              undefined,
              undefined,
              undefined,
              code === "ambiguous-message"
                ? result.ambiguousDiagnostic
                : undefined,
            );
        }
        if (!result.snapshot) {
          for (const item of result.diagnostics) warn(item.code, item.message);
          throw new CaptureStop("invalid-source");
        }

        totalVisible =
          result.totalVisibleMessages ?? result.snapshot.blocks.length;
        const preRewriteBlocks = result.snapshot.blocks;
        const visualsByMessageId =
          "visualsByMessageId" in result
            ? result.visualsByMessageId
            : undefined;
        const mountedCodeMessageIds = new Set<string>();
        let windowBlocks = preRewriteBlocks;
        let effectivePreRewriteBlocks = preRewriteBlocks;

        // M4-01N Stage B: Bounded nested-scroll recovery for virtualized CodeMirror blocks
        // before asset resolution, readiness checks, or acknowledgment.
        if (result.pendingVirtualizedCode?.length) {
          stage = "recover-code";
          const codeValueUpdates = new Map<string, string>();
          const replaceCodeValues = (list: Block[]): Block[] =>
            list.map((b): Block => {
              if (b.type === "code") {
                const updated = codeValueUpdates.get(b.id);
                return updated !== undefined ? { ...b, value: updated } : b;
              }
              if (b.type === "conversation-message") {
                return { ...b, children: replaceCodeValues(b.children) };
              }
              if (b.type === "blockquote") {
                return { ...b, children: replaceCodeValues(b.children) };
              }
              if (b.type === "figure") {
                return { ...b, children: replaceCodeValues(b.children) };
              }
              if (b.type === "widget") {
                return { ...b, children: replaceCodeValues(b.children) };
              }
              if (b.type === "list") {
                return {
                  ...b,
                  items: b.items.map((item) => replaceCodeValues(item)),
                };
              }
              if (b.type === "table") {
                return {
                  ...b,
                  rows: b.rows.map((row) =>
                    row.map((cell) => ({
                      ...cell,
                      children: replaceCodeValues(cell.children),
                    })),
                  ),
                };
              }
              return b;
            });

          for (const pendingCode of result.pendingVirtualizedCode) {
            if (signal?.aborted) throw new CaptureStop("cancelled");
            const msgId = pendingCode.messageId;
            if (msgId) mountedCodeMessageIds.add(msgId);
            if (incremental && msgId && acknowledgedIds.has(msgId)) {
              continue;
            }

            const recovered = await recoverVirtualizedCodeMirror(
              pendingCode.cmContent,
              pendingCode.extractLineText,
              {
                signal,
                deadline,
                maxChars: Math.min(
                  CODEMIRROR_RECOVERY_LIMITS.maxChars,
                  incremental
                    ? MAX_SINGLE_MESSAGE_CAPTURE_CHARACTERS
                    : limits.characters,
                ),
              },
            );
            if (!sameSource()) throw new CaptureStop("source-lost");
            if (recovered.ok) {
              codeValueUpdates.set(pendingCode.blockId, recovered.value);
            }
            const codeDiagnostics: Diagnostic[] = [];
            if (!recovered.ok) {
              codeDiagnostics.push({
                code: "code-virtualized-incomplete",
                message: recovered.reason,
                severity: "warning",
              });
            }
            if (recovered.hadUnsupported) {
              codeDiagnostics.push({
                code: "unsupported-content",
                message:
                  "Structured content inside recovered code was omitted.",
                severity: "warning",
              });
            }
            if (msgId) {
              const collector =
                result.diagnosticCollectorsByMessageId?.get(msgId);
              if (collector) {
                for (const diag of codeDiagnostics) collector.add(diag);
                result.diagnosticsByMessageId?.set(
                  msgId,
                  collector.snapshot().diagnostics,
                );
              } else {
                const list = result.diagnosticsByMessageId?.get(msgId) ?? [];
                list.push(...codeDiagnostics);
                result.diagnosticsByMessageId?.set(msgId, list);
              }
            } else {
              for (const diag of codeDiagnostics) warn(diag.code, diag.message);
            }
          }

          if (codeValueUpdates.size > 0) {
            effectivePreRewriteBlocks = replaceCodeValues(preRewriteBlocks);
            windowBlocks = effectivePreRewriteBlocks;
          }
        }
        stage = "resolve-assets";
        const sourceOrigin =
          URL.parse(source.URL)?.origin ?? "https://chatgpt.com";
        const windowAssetDiags: Diagnostic[] = [];
        const matchedAssetDiagKeys = new Set<string>();
        const failedAssetsByMsgId = new Map<string, Diagnostic[]>();
        if (assetCollector) {
          // Resolve and retain assets ONLY from settled unacknowledged observations before scrolling away.
          const resolved = await assetCollector.resolvePending({
            sourceOrigin,
            signal,
            issue: (code, message) => {
              windowAssetDiags.push({ code, message, severity: "warning" });
            },
            persistAsset: incremental ? undefined : persistAsset,
            ...(incremental ? { persistedAssetIds } : {}),
            omitOccurrenceMetadata: selectedMessageIndices !== undefined,
            isStillValid: sameSource,
          });
          if (!sameSource()) throw new CaptureStop("source-lost");
          capturedAssets = resolved.assets;
          if (!incremental) capturedBlobs = resolved.blobs;
          if (visualsByMessageId) {
            for (const [msgId, descriptors] of visualsByMessageId.entries()) {
              for (const desc of descriptors) {
                if (!desc.tempId) continue;
                const mappedId = resolved.idMap.get(desc.tempId);
                if (mappedId) {
                  desc.resolvedSha256 =
                    assetCollector.getAssetRef(mappedId)?.sha256;
                } else {
                  const fail = resolved.failedTempIds.get(desc.tempId);
                  if (fail) {
                    desc.resolvedSha256 = `failed:${fail.code}`;
                    matchedAssetDiagKeys.add(`${fail.code}:${fail.reason}`);
                    const list = failedAssetsByMsgId.get(msgId) ?? [];
                    list.push({
                      code: fail.code,
                      message: fail.reason,
                      severity: "warning",
                    });
                    failedAssetsByMsgId.set(msgId, list);
                  }
                }
              }
            }
          }
          // Only rewrite unacknowledged blocks; acknowledged blocks use comparison-only placeholders.
          windowBlocks = effectivePreRewriteBlocks.map((blk) => {
            const msgId = blk.provenance.sourceId;
            if (incremental && msgId && acknowledgedIds.has(msgId)) return blk;
            return rewriteBlockAssetIds(
              [blk],
              resolved.idMap,
              resolved.failedTempIds,
            )[0]!;
          });
        }

        const orderedById = new Map(ordered.map((r) => [r.id, r]));
        if (topEdgeReached) {
          const readinessNow = performance.now();
          const nextReadinessRetryIds = new Set<string>();
          const batchIds = new Set<string>();
          for (const blk of windowBlocks) {
            const msgId = blk.provenance.sourceId;
            if (!msgId) continue;
            batchIds.add(msgId);
            if (acknowledgedIds.has(msgId)) continue;
            const isEmptyFallback = Boolean(result.emptyMessageIds?.has(msgId));
            const hasDetachedAsset = Boolean(
              failedAssetsByMsgId
                .get(msgId)
                ?.some((d) => d.code === "asset-detached"),
            );
            if (!isEmptyFallback && !hasDetachedAsset) continue;
            let state = readinessRetries.get(msgId);
            if (!state && readinessRetries.size < limits.messages) {
              state = {
                emptyRetries: 0,
                detachedRetries: 0,
                firstSeenAt: readinessNow,
              };
              readinessRetries.set(msgId, state);
            }
            if (!state) continue;
            const withinWait = readinessNow - state.firstSeenAt < limits.waitMs;
            const withinDeadline = readinessNow < deadline;
            if (
              isEmptyFallback &&
              state.emptyRetries < MAX_EMPTY_MESSAGE_RETRIES &&
              withinWait &&
              withinDeadline
            ) {
              state.emptyRetries++;
              nextReadinessRetryIds.add(msgId);
            } else if (
              hasDetachedAsset &&
              state.detachedRetries < MAX_DETACHED_ASSET_RETRIES &&
              withinWait &&
              withinDeadline
            ) {
              state.detachedRetries++;
              nextReadinessRetryIds.add(msgId);
            }
          }
          // Ensure pending retry candidates are not silently forgotten if transiently unmounted.
          const visibleSet = new Set(result.visibleMessageIds ?? []);
          for (const pendingId of activeReadinessRetryIds) {
            if (
              batchIds.has(pendingId) ||
              acknowledgedIds.has(pendingId) ||
              visibleSet.has(pendingId)
            ) {
              continue;
            }
            const state = readinessRetries.get(pendingId);
            if (
              state &&
              state.emptyRetries < MAX_EMPTY_MESSAGE_RETRIES &&
              readinessNow - state.firstSeenAt < limits.waitMs &&
              readinessNow < deadline
            ) {
              state.emptyRetries++;
              nextReadinessRetryIds.add(pendingId);
            }
          }
          if (nextReadinessRetryIds.size > 0) {
            activeReadinessRetryIds = nextReadinessRetryIds;
            assetCollector?.clearPending();
            windowReadinessRetry = true;
            break;
          }
          for (const msgId of batchIds) {
            activeReadinessRetryIds.delete(msgId);
          }
        }
        const window: Record[] = [];
        const windowIds = new Set<string>();
        for (let idx = 0; idx < windowBlocks.length; idx++) {
          stage = "fingerprint-message";
          if (signal?.aborted) throw new CaptureStop("cancelled");
          const block = windowBlocks[idx]!;
          const preBlock = effectivePreRewriteBlocks[idx]!;
          const id = block.provenance.sourceId;
          if (!id) throw new CaptureStop("missing-identity");
          if (windowIds.has(id))
            orderingConflict("duplicate-identity", windowBlocks.length);
          windowIds.add(id);
          const serialized = JSON.stringify(block, (key, value: unknown) =>
            key === "id" || key === "sourceOrder" ? undefined : value,
          );
          const serializedBytes = encoder.encode(serialized).byteLength;
          // Text-node boundaries from neutral wrappers are not meaningful content.
          const signature = encoder.encode(
            JSON.stringify(block, (key, value: unknown) => {
              if (key === "id" || key === "sourceOrder") return undefined;
              return Array.isArray(value) ? joinTextRuns(value) : value;
            }),
          );
          let contentHash = await sha256HexFromBytes(signature.buffer);
          const semanticContinuityHash = await computeSemanticContinuityHash(
            preBlock,
            encoder,
          );
          const mountedCodeContinuityHash = mountedCodeMessageIds.has(id)
            ? await computeSemanticContinuityHash(
                preRewriteBlocks[idx]!,
                encoder,
              )
            : undefined;
          let categories = await computeCategoryFingerprints(block, encoder);
          const rawDescriptors = visualsByMessageId?.get(id);

          // Option 1A: For already-acknowledged messages, verify semantic continuity and
          // visual occurrence descriptors, running bounded targeted revalidation only when
          // meaningful source/structural changes are indicated.
          stage = "compare-visuals";
          let awaitingAckImage = false;
          let continuityDiag: ContinuityDiag | undefined;
          if (incremental && acknowledgedIds.has(id)) {
            const prior = orderedById.get(id);
            if (prior) {
              const prevVis = prior.visualDescriptors ?? [];
              const nextVis = rawDescriptors ?? [];
              // A matching mounted message can preserve ordering, but it cannot verify hidden code.
              const semEqual =
                mountedCodeContinuityHash === undefined
                  ? prior.semanticContinuityHash === semanticContinuityHash
                  : prior.mountedCodeContinuityHash ===
                    mountedCodeContinuityHash;
              if (semEqual && mountedCodeContinuityHash !== undefined)
                warnUnverifiedAcknowledgedCode();
              let visualCompareOutcome: VisualCompareOutcome = "not-checked";
              if (semEqual) {
                let assetMatches = prevVis.length === nextVis.length;
                if (!assetMatches) {
                  visualCompareOutcome = "count-mismatch";
                } else {
                  visualCompareOutcome = "matched";
                  for (let k = 0; k < prevVis.length; k++) {
                    const a = prevVis[k]!;
                    const b = nextVis[k]!;
                    if (a.kind !== b.kind || (a.alt ?? "") !== (b.alt ?? "")) {
                      assetMatches = false;
                      visualCompareOutcome = "kind-or-alt-mismatch";
                      break;
                    }
                    if (
                      a.sourceKey !== b.sourceKey ||
                      a.structuralKey !== b.structuralKey
                    ) {
                      if (b.kind === "image" && b.element) {
                        const img =
                          b.element instanceof HTMLImageElement
                            ? b.element
                            : b.element.querySelector("img");
                        const src = (
                          img?.currentSrc ||
                          img?.getAttribute("src") ||
                          ""
                        ).trim();
                        const nowCheck = performance.now();
                        if (
                          (!src || Boolean(img && !img.complete)) &&
                          (lastProgressAt === undefined ||
                            nowCheck - lastProgressAt < limits.waitMs)
                        ) {
                          awaitingAckImage = true;
                          break;
                        }
                      }
                      stage = "revalidate-visual";
                      const revalidated = await revalidateVisualElement(
                        b,
                        sourceOrigin,
                        signal,
                      );
                      stage = "compare-visuals";
                      if (
                        !a.resolvedSha256 ||
                        revalidated !== a.resolvedSha256
                      ) {
                        assetMatches = false;
                        visualCompareOutcome = "revalidated-mismatch";
                        break;
                      }
                      visualCompareOutcome = "revalidated-match";
                    }
                  }
                }
                if (awaitingAckImage) {
                  windowUnsettled = true;
                  windowAwaitingAsset = true;
                  windowVisibleIds = result.visibleMessageIds ?? [];
                  break;
                }
                if (assetMatches) {
                  contentHash = prior.contentHash;
                  categories = prior.categories;
                } else {
                  contentHash = "ack-asset-changed";
                  categories = {
                    ...prior.categories,
                    assets: "ack-asset-changed",
                  };
                }
              }
              continuityDiag = {
                semanticHashEqual: semEqual,
                prevVisualCount: prevVis.length,
                currVisualCount: nextVis.length,
                visualCompareOutcome,
              };
            }
          }

          // Strip DOM element references before storing descriptors so detached nodes are never retained.
          const storedDescriptors = rawDescriptors?.map(
            ({ kind, alt, sourceKey, structuralKey, resolvedSha256 }) => ({
              kind,
              ...(alt ? { alt } : {}),
              sourceKey,
              structuralKey,
              ...(resolvedSha256 ? { resolvedSha256 } : {}),
            }),
          );
          stage = "fingerprint-message";
          const recCollector = createBoundedDiagnosticCollector(
            MAX_STATUS_DIAGNOSTICS,
          );
          const msgCollector = result.diagnosticCollectorsByMessageId?.get(id);
          if (msgCollector) {
            recCollector.mergeFrom(msgCollector);
          } else {
            for (const d of result.diagnosticsByMessageId?.get(id) ?? []) {
              recCollector.add(d);
            }
          }
          for (const d of failedAssetsByMsgId.get(id) ?? []) {
            recCollector.add(d);
          }
          const recDiagSnapshot =
            recCollector.stats().totalInputCount > 0
              ? recCollector.snapshot().diagnostics
              : [];
          if (signal?.aborted) throw new CaptureStop("cancelled");
          window.push({
            id,
            block,
            contentHash,
            semanticContinuityHash,
            ...(mountedCodeContinuityHash !== undefined
              ? { mountedCodeContinuityHash }
              : {}),
            categories,
            serializedBytes,
            extractedChars: countBlockCharacters(block),
            ...(storedDescriptors?.length
              ? { visualDescriptors: storedDescriptors }
              : {}),
            ...(recDiagSnapshot.length > 0
              ? {
                  diagnostics: recDiagSnapshot,
                  diagnosticCollector: recCollector,
                }
              : {}),
            ...(continuityDiag ? { continuityDiag } : {}),
          });
        }

        if (windowUnsettled) {
          assetCollector?.clearPending();
          break;
        }
        const traceMultiBatch = batchStart > 0 || totalVisible > batchSize;
        if (tracer) {
          const visIds = result.visibleMessageIds ?? [];
          const maxScroll = Math.max(0, host.scrollHeight - host.clientHeight);
          tracer.record({
            kind: "observation",
            phase: topEdgeReached ? "phase-b" : "phase-a",
            step: steps,
            direction: direction < 0 ? -1 : 1,
            scrollTop: Math.round(host.scrollTop * 10) / 10,
            scrollHeight: Math.round(host.scrollHeight),
            clientHeight: Math.round(host.clientHeight),
            mutationCount,
            streaming: false,
            busy: false,
            unsettled: false,
            atEdge:
              direction < 0
                ? host.scrollTop <= EDGE_TOLERANCE_PX
                : maxScroll - host.scrollTop <= EDGE_TOLERANCE_PX,
            visibleTurns: totalVisible,
            extractedTurns: window.length,
            batchIndex: batchStart,
            batchSize,
            knownCount: ordered.length,
            acknowledgedCount: persistedSequence,
            retainedCount: Math.max(0, ordered.length - nextPersistIndex),
            visibleAliases: tracer.aliasIds(visIds),
            extractedAliases: tracer.aliasIds(window.map((r) => r.id)),
            domReplacedCount: countTurnDomReplacements(visIds),
            fastPathSkipped: false,
            hydrating: Boolean(result.hydrating),
            readinessWatchdogActive: waitingSince !== undefined,
          });
        }
        const reconcileMetrics = buildReconcileMetrics(ordered, window);
        stage = "reconcile-window";
        let merged: {
          ordered: Record[];
          duplicates: number;
          retry: boolean;
          hadInteriorInsertion?: boolean;
          persistedVirtualGapCount?: number;
        };
        try {
          if (
            incremental &&
            batchSize === 1 &&
            batchStart > 0 &&
            window.length === 1 &&
            ordered.length > 0 &&
            !ordered.some((rec) => rec.id === window[0]!.id) &&
            result.visibleMessageIds?.[batchStart - 1] ===
              ordered[ordered.length - 1]?.id
          ) {
            merged = {
              ordered: [...ordered, window[0]!],
              duplicates: 0,
              retry: false,
            };
          } else {
            merged = merge(
              ordered,
              window,
              nextPersistIndex,
              (category, affected, diffCategory, insertionKind, mismatch) => {
                if (tracer && reconcileMetrics) {
                  tracer.record({
                    kind: "reconcile",
                    phase: topEdgeReached ? "phase-b" : "phase-a",
                    outcome: "conflict",
                    conflictKind: category,
                    ...(insertionKind ? { insertionKind } : {}),
                    ...reconcileMetrics,
                    affectsProcessed: Boolean(affected),
                    multiBatch: traceMultiBatch,
                    initialConfirmed: initialWindowConfirmed,
                    confirmReason,
                    ...(mismatch
                      ? {
                          conflictAlias: tracer.aliasId(mismatch.id),
                          conflictIndex: mismatch.index,
                          conflictAcknowledged: mismatch.affectsProcessed,
                          changedCategories: mismatch.changedCategories,
                          changedCategoryCount:
                            mismatch.changedCategories.length,
                          contentHashEqual: mismatch.contentHashEqual,
                          semanticHashEqual: mismatch.semanticHashEqual,
                          prevVisualCount: mismatch.prevVisualCount,
                          currVisualCount: mismatch.currVisualCount,
                          visualCompareOutcome: mismatch.visualCompareOutcome,
                          conflictRetryAttempt: conflictRetries,
                        }
                      : {}),
                  });
                }
                return orderingConflict(
                  category,
                  window.length,
                  affected,
                  diffCategory,
                  category === "content-changed"
                    ? `${conflictRetries}/${MAX_CONFLICT_RETRIES} exhausted`
                    : undefined,
                  insertionKind,
                );
              },
              (mismatch) => {
                const recordRetryTrace = (attempt: number) => {
                  if (tracer && reconcileMetrics) {
                    tracer.record({
                      kind: "reconcile",
                      phase: topEdgeReached ? "phase-b" : "phase-a",
                      outcome: "retry",
                      conflictKind: "content-changed",
                      ...reconcileMetrics,
                      affectsProcessed: mismatch.affectsProcessed,
                      multiBatch: traceMultiBatch,
                      initialConfirmed: initialWindowConfirmed,
                      confirmReason,
                      conflictAlias: tracer.aliasId(mismatch.id),
                      conflictIndex: mismatch.index,
                      conflictAcknowledged: mismatch.affectsProcessed,
                      changedCategories: mismatch.changedCategories,
                      changedCategoryCount: mismatch.changedCategories.length,
                      contentHashEqual: mismatch.contentHashEqual,
                      semanticHashEqual: mismatch.semanticHashEqual,
                      prevVisualCount: mismatch.prevVisualCount,
                      currVisualCount: mismatch.currVisualCount,
                      visualCompareOutcome: mismatch.visualCompareOutcome,
                      conflictRetryAttempt: attempt,
                    });
                  }
                };
                if (!mismatch.affectsProcessed) {
                  if (
                    pendingCandidate &&
                    pendingCandidate.index === mismatch.index &&
                    pendingCandidate.hash === mismatch.incoming.contentHash
                  ) {
                    pendingCandidate = undefined;
                    conflictRetries = 0;
                    return "accept-updated";
                  }
                  if (conflictRetries < MAX_CONFLICT_RETRIES) {
                    pendingCandidate = {
                      index: mismatch.index,
                      hash: mismatch.incoming.contentHash,
                    };
                    conflictRetries++;
                    recordRetryTrace(conflictRetries);
                    return "retry";
                  }
                  return "fail";
                }
                if (conflictRetries < MAX_CONFLICT_RETRIES) {
                  conflictRetries++;
                  recordRetryTrace(conflictRetries);
                  return "retry";
                }
                return "fail";
              },
              {
                allowFullConversationOnly:
                  incremental && selectedMessageIndices === undefined,
                durablyPersistedIds,
              },
            );
          }
        } catch (err) {
          const stop = asCaptureStop(err);
          if (stop?.reason === "window-gap" && tracer && reconcileMetrics) {
            const gapKindTrace: GapKind = stop.detail ?? "disjoint";
            const gapSeq = tracer.record({
              kind: "reconcile",
              phase: topEdgeReached ? "phase-b" : "phase-a",
              outcome: "window-gap",
              gapKind: gapKindTrace,
              ...reconcileMetrics,
              affectsProcessed: false,
              multiBatch: traceMultiBatch,
              initialConfirmed: initialWindowConfirmed,
              confirmReason,
            });
            tracer.markUnresolvedGap({
              seq: gapSeq,
              gapKind: gapKindTrace,
              scrollTop: host?.scrollTop ?? 0,
              scrollHeight: host?.scrollHeight ?? 0,
              clientHeight: host?.clientHeight ?? 0,
              prevAliases: reconcileMetrics.prevAliases,
              currAliases: reconcileMetrics.currAliases,
            });
          }
          if (incremental && topEdgeReached && stop?.reason === "window-gap") {
            stage = "recover-window-gap";
            const gapKind: GapKind = stop.detail ?? "disjoint";
            if (
              gapRecoveryAttempts < MAX_GAP_RECOVERY &&
              steps < limits.steps &&
              performance.now() < deadline &&
              host
            ) {
              const entryTop = host.scrollTop;
              if (gapRecoveryAttempts === 0 || !activeGapEpisode) {
                // M6-01R2: Retain the original validated anchor and failed-window position
                // for the duration of this recovery episode so return-to-validated (Attempt 2)
                // never destroys the interval needed by Attempt 3–5 recovery steps.
                activeGapEpisode = {
                  anchorScrollTop: lastValidatedScrollTop,
                  anchorScrollHeight: lastValidatedScrollHeight,
                  failedScrollTop: entryTop,
                  failedScrollHeight: host.scrollHeight,
                  visitedTops: [Math.round(entryTop)],
                };
              } else {
                // Tighten the upper bound when a subsequent hole is observed closer to the anchor
                // (preserves binary-search interval bisection while never losing the original failed boundary).
                if (
                  entryTop > activeGapEpisode.anchorScrollTop + 1 &&
                  entryTop < activeGapEpisode.failedScrollTop
                ) {
                  activeGapEpisode.failedScrollTop = entryTop;
                  activeGapEpisode.failedScrollHeight = host.scrollHeight;
                }
                if (
                  activeGapEpisode.visitedTops.every(
                    (v) => Math.abs(v - entryTop) >= 2,
                  )
                ) {
                  activeGapEpisode.visitedTops.push(Math.round(entryTop));
                }
              }
              gapRecoveryAttempts++;
              gapRecoveryCount++;
              steps++;
              phaseBSteps++;
              scrollStepFactor = Math.max(0.15, scrollStepFactor / 2);
              assetCollector?.clearPending();
              const maxHostTop = Math.max(
                0,
                host.scrollHeight - host.clientHeight,
              );
              const episodeAnchorTop = Math.max(
                0,
                Math.min(maxHostTop, activeGapEpisode.anchorScrollTop),
              );
              const episodeFailedTop = Math.max(
                0,
                Math.min(maxHostTop, activeGapEpisode.failedScrollTop),
              );
              // Scale recovery anchor proportionally when source scrollHeight contracted/shifted significantly.
              const heightShifted =
                activeGapEpisode.anchorScrollHeight > 0 &&
                Math.abs(
                  host.scrollHeight - activeGapEpisode.anchorScrollHeight,
                ) > host.clientHeight;
              const scaledAnchorTop = heightShifted
                ? Math.max(
                    0,
                    Math.min(
                      maxHostTop,
                      Math.round(
                        (activeGapEpisode.anchorScrollTop /
                          activeGapEpisode.anchorScrollHeight) *
                          host.scrollHeight,
                      ),
                    ),
                  )
                : episodeAnchorTop;
              const isDistinctTop = (candidate: number) =>
                activeGapEpisode!.visitedTops.every(
                  (v) => Math.abs(v - candidate) >= 2,
                );
              type GapStrategy =
                | "in-place-settle"
                | "return-to-validated"
                | "backward-reanchor"
                | "small-forward"
                | "between-windows";
              let recoveryTop = host.scrollTop;
              let strategy: GapStrategy;
              const pickFirstDistinct = (
                candidates: Array<{ top: number; strategy: GapStrategy }>,
                fallback: { top: number; strategy: GapStrategy },
              ) => {
                for (const c of candidates) {
                  const clamped = Math.max(0, Math.min(maxHostTop, c.top));
                  if (isDistinctTop(clamped)) {
                    return { top: clamped, strategy: c.strategy };
                  }
                }
                return {
                  top: Math.max(0, Math.min(maxHostTop, fallback.top)),
                  strategy: fallback.strategy,
                };
              };
              if (gapKind === "internal-hole") {
                const hasForwardInterval =
                  episodeFailedTop > episodeAnchorTop + 1;
                if (gapRecoveryAttempts === 1) {
                  // Attempt 1: settle and re-observe in place for transient virtualizer hole.
                  recoveryTop = host.scrollTop;
                  strategy = "in-place-settle";
                } else if (gapRecoveryAttempts === 2) {
                  recoveryTop = scaledAnchorTop;
                  strategy = "return-to-validated";
                } else if (gapRecoveryAttempts === 3) {
                  if (hasForwardInterval) {
                    const chosen = pickFirstDistinct(
                      [
                        {
                          top: (episodeAnchorTop + episodeFailedTop) / 2,
                          strategy: "between-windows",
                        },
                        ...(heightShifted
                          ? [
                              {
                                top: episodeAnchorTop,
                                strategy: "return-to-validated" as const,
                              },
                            ]
                          : []),
                      ],
                      {
                        top: (episodeAnchorTop + episodeFailedTop) / 2,
                        strategy: "between-windows",
                      },
                    );
                    recoveryTop = chosen.top;
                    strategy = chosen.strategy;
                  } else {
                    const chosen = pickFirstDistinct(
                      [
                        ...(heightShifted
                          ? [
                              {
                                top: episodeAnchorTop,
                                strategy: "return-to-validated" as const,
                              },
                            ]
                          : []),
                        {
                          top:
                            episodeAnchorTop -
                            Math.max(1, Math.floor(host.clientHeight * 0.5)),
                          strategy: "backward-reanchor",
                        },
                      ],
                      {
                        top:
                          episodeAnchorTop -
                          Math.max(1, Math.floor(host.clientHeight * 0.5)),
                        strategy: "backward-reanchor",
                      },
                    );
                    recoveryTop = chosen.top;
                    strategy = chosen.strategy;
                  }
                } else if (gapRecoveryAttempts === 4) {
                  const chosen = pickFirstDistinct(
                    [
                      ...(hasForwardInterval
                        ? [
                            {
                              top:
                                episodeAnchorTop +
                                (episodeFailedTop - episodeAnchorTop) * 0.25,
                              strategy: "between-windows" as const,
                            },
                          ]
                        : []),
                      ...(heightShifted
                        ? [
                            {
                              top: episodeAnchorTop,
                              strategy: "return-to-validated" as const,
                            },
                          ]
                        : []),
                      ...(hasForwardInterval
                        ? [
                            {
                              top:
                                episodeAnchorTop +
                                (episodeFailedTop - episodeAnchorTop) * 0.75,
                              strategy: "between-windows" as const,
                            },
                          ]
                        : []),
                      {
                        top:
                          episodeAnchorTop -
                          Math.max(1, Math.floor(host.clientHeight * 0.5)),
                        strategy: "backward-reanchor",
                      },
                      {
                        top:
                          episodeAnchorTop -
                          Math.max(1, Math.floor(host.clientHeight * 1.25)),
                        strategy: "backward-reanchor",
                      },
                    ],
                    {
                      top:
                        episodeAnchorTop -
                        Math.max(1, Math.floor(host.clientHeight * 1.25)),
                      strategy: "backward-reanchor",
                    },
                  );
                  recoveryTop = chosen.top;
                  strategy = chosen.strategy;
                } else {
                  const chosen = pickFirstDistinct(
                    [
                      ...(hasForwardInterval
                        ? [
                            {
                              top:
                                episodeAnchorTop +
                                (episodeFailedTop - episodeAnchorTop) * 0.75,
                              strategy: "between-windows" as const,
                            },
                          ]
                        : []),
                      {
                        top:
                          episodeAnchorTop +
                          Math.max(1, Math.floor(host.clientHeight * 0.2)),
                        strategy: "small-forward",
                      },
                      ...(heightShifted
                        ? [
                            {
                              top: episodeAnchorTop,
                              strategy: "return-to-validated" as const,
                            },
                          ]
                        : []),
                      {
                        top:
                          episodeAnchorTop -
                          Math.max(1, Math.floor(host.clientHeight * 1.25)),
                        strategy: "backward-reanchor",
                      },
                    ],
                    {
                      top:
                        episodeAnchorTop +
                        Math.max(1, Math.floor(host.clientHeight * 0.2)),
                      strategy: "small-forward",
                    },
                  );
                  recoveryTop = chosen.top;
                  strategy = chosen.strategy;
                }
              } else {
                // Disjoint window: step back to scaled anchor, then progressively backward to reacquire after height shift, then small forward step.
                if (gapRecoveryAttempts === 1) {
                  if (Math.abs(host.scrollTop - scaledAnchorTop) >= 1) {
                    recoveryTop = scaledAnchorTop;
                    strategy = "return-to-validated";
                  } else {
                    recoveryTop = Math.max(
                      0,
                      scaledAnchorTop -
                        Math.max(1, Math.floor(host.clientHeight * 0.5)),
                    );
                    strategy = "backward-reanchor";
                  }
                } else if (gapRecoveryAttempts === 2) {
                  recoveryTop = Math.max(
                    0,
                    scaledAnchorTop -
                      Math.max(1, Math.floor(host.clientHeight * 0.5)),
                  );
                  strategy = "backward-reanchor";
                } else if (gapRecoveryAttempts === 3) {
                  recoveryTop = Math.max(
                    0,
                    scaledAnchorTop -
                      Math.max(1, Math.floor(host.clientHeight * 1.25)),
                  );
                  strategy = "backward-reanchor";
                } else if (gapRecoveryAttempts === 4) {
                  recoveryTop = Math.max(
                    0,
                    scaledAnchorTop -
                      Math.max(1, Math.floor(host.clientHeight * 2.0)),
                  );
                  strategy = "backward-reanchor";
                } else {
                  recoveryTop =
                    scaledAnchorTop +
                    Math.max(1, Math.floor(host.clientHeight * 0.2));
                  strategy = "small-forward";
                }
              }
              lastGapStrategy = strategy;
              const beforeTop = host.scrollTop;
              if (Math.abs(recoveryTop - beforeTop) >= 0.5) {
                host.scrollTo({ top: recoveryTop, behavior: "instant" });
                const moved = Math.abs(host.scrollTop - beforeTop) >= 0.5;
                if (moved) {
                  scrollPending = true;
                  if (source.visibilityState === "hidden") {
                    movedWhileHidden = true;
                  }
                }
                const afterRecoveryTop = host.scrollTop;
                if (
                  activeGapEpisode.visitedTops.every(
                    (v) => Math.abs(v - afterRecoveryTop) >= 2,
                  )
                ) {
                  activeGapEpisode.visitedTops.push(
                    Math.round(afterRecoveryTop),
                  );
                }
                if (tracer) {
                  tracer.record({
                    kind: "scroll",
                    phase: "phase-b",
                    step: steps,
                    direction: recoveryTop < beforeTop ? -1 : 1,
                    requestedTop: Math.round(recoveryTop * 10) / 10,
                    beforeTop: Math.round(beforeTop * 10) / 10,
                    afterTop: Math.round(host.scrollTop * 10) / 10,
                    moved,
                    scrollHeight: Math.round(host.scrollHeight),
                    clientHeight: Math.round(host.clientHeight),
                    reason: "gap-recovery",
                  });
                }
              }
              if (tracer && reconcileMetrics) {
                tracer.record({
                  kind: "gap-recovery",
                  gapKind,
                  attempt: gapRecoveryAttempts,
                  maxAttempts: MAX_GAP_RECOVERY,
                  lastValidatedScrollTop:
                    Math.round(lastValidatedScrollTop * 10) / 10,
                  currentScrollTop: Math.round(beforeTop * 10) / 10,
                  scrollHeight: Math.round(host.scrollHeight),
                  clientHeight: Math.round(host.clientHeight),
                  strategy,
                  requestedTop: Math.round(recoveryTop * 10) / 10,
                  actualTop: Math.round(host.scrollTop * 10) / 10,
                  prevAliases: reconcileMetrics.prevAliases,
                  currAliases: reconcileMetrics.currAliases,
                  outcome: "retrying",
                });
              }
              movedAt = performance.now();
              windowGapRetry = true;
              break;
            }
            if (tracer && reconcileMetrics) {
              tracer.record({
                kind: "gap-recovery",
                gapKind,
                attempt: gapRecoveryAttempts,
                maxAttempts: MAX_GAP_RECOVERY,
                lastValidatedScrollTop:
                  Math.round(lastValidatedScrollTop * 10) / 10,
                currentScrollTop: Math.round((host?.scrollTop ?? 0) * 10) / 10,
                scrollHeight: Math.round(host?.scrollHeight ?? 0),
                clientHeight: Math.round(host?.clientHeight ?? 0),
                strategy: lastGapStrategy,
                requestedTop: Math.round((host?.scrollTop ?? 0) * 10) / 10,
                actualTop: Math.round((host?.scrollTop ?? 0) * 10) / 10,
                prevAliases: reconcileMetrics.prevAliases,
                currAliases: reconcileMetrics.currAliases,
                outcome: "exhausted",
              });
            }
            warn(
              "dynamic-limit",
              `Dynamic capture could not recover window continuity (${gapKind}) after ${gapRecoveryAttempts}/${MAX_GAP_RECOVERY} bounded retries. (known ${ordered.length}, acknowledged ${persistedSequence}, retained ${Math.max(0, ordered.length - nextPersistIndex)}, viewport ${host?.clientHeight ?? 0}px, scrollH ${host?.scrollHeight ?? 0}px)`,
            );
          }
          throw err;
        }

        if (merged.retry) {
          if (tracer && reconcileMetrics) {
            tracer.record({
              kind: "reconcile",
              phase: topEdgeReached ? "phase-b" : "phase-a",
              outcome: "retry",
              ...reconcileMetrics,
              affectsProcessed: false,
              multiBatch: traceMultiBatch,
              initialConfirmed: initialWindowConfirmed,
              confirmReason,
            });
          }
          assetCollector?.clearPending();
          stage = "wait-for-page";
          await pause(
            Math.max(
              0,
              Math.min(limits.sampleMs, deadline - performance.now()),
            ),
            signal,
          );
          continue;
        }
        conflictRetries = 0;
        pendingCandidate = undefined;
        // Only reset gap recovery once continuity advances past previously known messages
        // (prevents oscillation loops on permanent gaps when backward recovery re-observes old turns).
        if (merged.ordered.length > ordered.length) {
          gapRecoveryAttempts = 0;
          activeGapEpisode = null;
          scrollStepFactor = 0.6;
        }
        if (host) {
          // During an active gap-recovery episode, do not regress lastValidatedScrollTop
          // backward when re-observing older turns without discovering new messages.
          if (
            !activeGapEpisode ||
            host.scrollTop >= activeGapEpisode.anchorScrollTop
          ) {
            lastValidatedScrollTop = host.scrollTop;
            lastValidatedScrollHeight = host.scrollHeight;
          }
        }
        if (
          result.visibleMessageIds &&
          batchStart + batchSize >= totalVisible
        ) {
          lastValidatedIdsKey = result.visibleMessageIds.join("\0");
          if (tracer) lastValidatedIds = [...result.visibleMessageIds];
          lastExtractedAt = performance.now();
        } else if (tracer && !result.visibleMessageIds) {
          lastValidatedIds = window.map((r) => r.id);
        }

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
        if (incremental) {
          const mergedChars = merged.ordered.reduce(
            (count, record) => count + record.extractedChars,
            0,
          );
          if (!isWithinConversationCharacterLimit(mergedChars)) {
            warn(
              "dynamic-limit",
              `Dynamic capture exceeded total-conversation characters limit (${mergedChars} > ${MAX_CONVERSATION_CHARACTERS}) during window-merge.`,
            );
            throw new CaptureStop("data-limit");
          }
        }
        const orderedLengthBeforeMerge = ordered.length;
        ordered = merged.ordered;
        for (const item of result.unscopedDiagnostics ?? []) {
          warn(item.code, item.message);
        }
        for (const item of windowAssetDiags) {
          if (!matchedAssetDiagKeys.has(`${item.code}:${item.message}`)) {
            warn(item.code, item.message);
          }
        }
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
        const retainedDiagsNow = ordered.reduce(
          (n, rec) => n + (rec.diagnostics?.length ?? 0),
          0,
        );
        if (retainedDiagsNow > peakRetainedRecordDiagnostics)
          peakRetainedRecordDiagnostics = retainedDiagsNow;

        if (topEdgeReached) {
          if (
            phaseBSteps > 0 &&
            ordered.length > orderedLengthBeforeMerge &&
            !merged.hadInteriorInsertion
          ) {
            trailingAdvanceCount++;
            unchangedDownwardSteps = 0;
          } else if (
            phaseBSteps > 0 &&
            ordered.length === orderedLengthBeforeMerge
          ) {
            unchangedDownwardSteps++;
          }
          if (!initialWindowConfirmed) {
            const memoryBoundReached =
              batchStart > 0 ||
              totalVisible > batchSize ||
              ordered.length > batchSize;
            const stableTrailingProgression =
              phaseBSteps > 0 &&
              trailingAdvanceCount >= 2 &&
              !merged.hadInteriorInsertion;
            const settledLargerInitialWindow =
              phaseBSteps > 0 &&
              ordered.length >= 5 &&
              unchangedDownwardSteps >= 2 &&
              !merged.hadInteriorInsertion;
            if (
              memoryBoundReached ||
              stableTrailingProgression ||
              settledLargerInitialWindow
            ) {
              initialWindowConfirmed = true;
              confirmReason = memoryBoundReached
                ? "multi-batch"
                : "downward-step";
              initialConfirmationObservations++;
            }
          }
          if (tracer && reconcileMetrics) {
            tracer.record({
              kind: "reconcile",
              phase: "phase-b",
              outcome: "accepted",
              ...reconcileMetrics,
              affectsProcessed: false,
              multiBatch: traceMultiBatch,
              initialConfirmed: initialWindowConfirmed,
              confirmReason,
            });
            if (host) {
              tracer.markValidated({
                scrollTop: host.scrollTop,
                scrollHeight: host.scrollHeight,
                clientHeight: host.clientHeight,
                aliases: reconcileMetrics.currAliases,
              });
            }
          }
          await flushPersistedBlocks(
            FLUSH_HOLD_BACK,
            batchStart > 0 || totalVisible > batchSize,
          );
        } else if (tracer && reconcileMetrics) {
          tracer.record({
            kind: "reconcile",
            phase: "phase-a",
            outcome: "accepted",
            ...reconcileMetrics,
            affectsProcessed: false,
            multiBatch: traceMultiBatch,
            initialConfirmed: initialWindowConfirmed,
            confirmReason,
          });
          if (host) {
            tracer.markValidated({
              scrollTop: host.scrollTop,
              scrollHeight: host.scrollHeight,
              clientHeight: host.clientHeight,
              aliases: reconcileMetrics.currAliases,
            });
          }
        }
        progress(false);
        maybeHeartbeat();
        if (signal?.aborted) throw new CaptureStop("cancelled");

        if (!incremental) break;
        if (!topEdgeReached && host.scrollTop <= 1) break;
        if (batchStart + batchSize >= totalVisible) break;
        batchStart += batchSize > 1 ? batchSize - 1 : 1;
      }

      stage = "check-readiness";
      if (windowGapRetry) {
        stage = "wait-for-page";
        await pause(
          Math.max(0, Math.min(limits.sampleMs, deadline - performance.now())),
          signal,
        );
        continue;
      }

      if (windowReadinessRetry) {
        progress(true);
        maybeHeartbeat();
        stage = "wait-for-page";
        await pause(
          Math.max(0, Math.min(limits.sampleMs, deadline - performance.now())),
          signal,
        );
        continue;
      }

      if (windowUnsettled) {
        const now = performance.now();
        const waitEval = evaluateWaitWatchdog(now, windowVisibleIds);
        const remainingMs = waitEval.remainingMs;
        progress(true);
        maybeHeartbeat();
        if (waitEval.stalled) {
          const missingEvidence = windowStreaming
            ? "waiting for streaming completion"
            : windowAwaitingInitial
              ? "waiting for initial conversation content"
              : windowUnrenderedHidden
                ? "waiting for virtualized content to render in hidden tab"
                : windowAwaitingAsset
                  ? "waiting for accessible visual assets"
                  : windowBusy
                    ? "waiting for busy indicator to clear"
                    : "waiting for DOM stabilization";
          diagnoseReadinessStall(
            "downward-traversal",
            missingEvidence,
            waitEval.stallElapsedMs,
          );
          throw new CaptureStop(
            windowStreaming ? "stream-timeout" : "loading-timeout",
          );
        }
        stage = "wait-for-page";
        await pause(
          Math.max(0, Math.min(limits.sampleMs, deadline - now, remainingMs)),
          signal,
        );
        continue;
      }

      stage = "scroll-traversal";
      if (skipExtraction && topEdgeReached && initialWindowConfirmed) {
        await flushPersistedBlocks();
      }

      if (!sameSource()) throw new CaptureStop("source-lost");
      if (!host || !region) throw new CaptureStop("invalid-source");
      const maximum = Math.max(0, host.scrollHeight - host.clientHeight);
      const atEdge =
        direction < 0
          ? host.scrollTop <= EDGE_TOLERANCE_PX
          : maximum - host.scrollTop <= EDGE_TOLERANCE_PX;
      if (atEdge) {
        consecutiveNoProgress = 0;
        const edge = `${direction}:${maximum}:${ordered.length}`;
        if (edge === priorEdge) {
          if (direction > 0) {
            bottomEdgeReached = true;
            if (!initialWindowConfirmed) {
              initialWindowConfirmed = true;
              confirmReason = "bottom-edge";
              initialConfirmationObservations++;
            }
            if (incremental) {
              stage = "validate-terminal-window";
              const probeWindow = () =>
                observeChatGPT(source, signal, () => undefined, undefined, {
                  startMessageIndex: 0,
                  maxMessages: 1,
                  maxNodes: MAX_SINGLE_MESSAGE_OBSERVATION_NODES,
                  maxTurns: incrementalMaxTurns,
                });
              const checkSeal = () => {
                if (signal?.aborted) throw new CaptureStop("cancelled");
                if (!sameSource()) throw new CaptureStop("source-lost");
                if (performance.now() >= deadline) {
                  warn(
                    "dynamic-limit",
                    "Capture reached its time limit during terminal validation.",
                  );
                  throw new CaptureStop("time-limit");
                }
              };
              const drain = () => {
                if (observer) consumeMutations?.(observer.takeRecords());
              };
              const invalidTerminalWindow = (): never => {
                warn(
                  "ordering-detail",
                  "The mounted conversation changed during terminal persistence or could not be verified within the terminal validation bounds.",
                );
                throw new CaptureStop("ordering-conflict");
              };

              drain();
              const before = probeWindow().visibleMessageIds;
              if (!before?.length || before.join("\0") !== lastValidatedIdsKey)
                invalidTerminalWindow();
              const revision = sourceRevision;
              await flushPersistedBlocks(0);
              checkSeal();
              drain();
              const after = probeWindow();
              const ids = after.visibleMessageIds ?? [];
              if (
                after.detection !== "conversation" ||
                after.diagnostics.some(({ code }) =>
                  ["static-limit", "streaming", "duplicate-identity"].includes(
                    code,
                  ),
                ) ||
                ids[0] !== before?.[0] ||
                ids.at(-1) !== before?.at(-1)
              )
                invalidTerminalWindow();

              const sameWindow = ids.join("\0") === lastValidatedIdsKey;
              if (
                !sameWindow ||
                revision !== sourceRevision ||
                changedAt > lastExtractedAt
              ) {
                // One in-place batch, with no asset resolution or nested recovery.
                if (ids.length > batchSize || batchCount >= maxJobBatches)
                  invalidTerminalWindow();
                batchCount++;
                const checkRevision = sourceRevision;
                stage = "extract-terminal-window";
                const result = captureChatGPTDocument(source, signal, {
                  assets: new AssetCollector(),
                  acknowledgedIds,
                  deferVirtualizedCodeRecovery: true,
                  batch: {
                    startMessageIndex: 0,
                    maxMessages: batchSize,
                    maxTurns: incrementalMaxTurns,
                    ...(batchSize === 1
                      ? {
                          maxCharacters: MAX_SINGLE_MESSAGE_CAPTURE_CHARACTERS,
                        }
                      : {}),
                  },
                });
                stage = "validate-terminal-window";
                if (
                  result.visibleMessageIds?.join("\0") !== ids.join("\0") ||
                  result.diagnostics.some(({ code }) =>
                    [
                      "static-limit",
                      "streaming",
                      "duplicate-identity",
                    ].includes(code),
                  )
                )
                  invalidTerminalWindow();
                const persistedById = new Map(
                  ordered.map((rec) => [rec.id, rec]),
                );
                const mountedCodeIds = new Set(
                  "pendingVirtualizedCode" in result
                    ? result.pendingVirtualizedCode?.map(
                        (code) => code.messageId,
                      )
                    : [],
                );
                const verified: Record[] = [];
                for (const block of result.snapshot?.blocks ?? []) {
                  checkSeal();
                  const id = block.provenance.sourceId;
                  if (!id) throw new CaptureStop("missing-identity");
                  const prior = persistedById.get(id);
                  const visuals =
                    "visualsByMessageId" in result
                      ? (result.visualsByMessageId?.get(id) ?? [])
                      : [];
                  const priorVisuals = prior?.visualDescriptors ?? [];
                  const hasMountedCode = mountedCodeIds.has(id);
                  const priorHash = hasMountedCode
                    ? prior?.mountedCodeContinuityHash
                    : prior?.semanticContinuityHash;
                  if (
                    !prior ||
                    priorHash !==
                      (await computeSemanticContinuityHash(block, encoder)) ||
                    visuals.length !== priorVisuals.length ||
                    visuals.some((visual, index) => {
                      const known = priorVisuals[index];
                      return (
                        !known ||
                        visual.kind !== known.kind ||
                        visual.alt !== known.alt ||
                        visual.sourceKey !== known.sourceKey ||
                        visual.structuralKey !== known.structuralKey
                      );
                    })
                  )
                    orderingConflict("content-changed", ids.length, true);
                  if (hasMountedCode) warnUnverifiedAcknowledgedCode();
                  if (prior) verified.push(prior);
                }
                if (verified.length !== ids.length) invalidTerminalWindow();
                merge(
                  ordered,
                  verified,
                  nextPersistIndex,
                  (kind, affectsProcessed, category, insertion) =>
                    orderingConflict(
                      kind,
                      ids.length,
                      affectsProcessed,
                      category,
                      undefined,
                      insertion,
                    ),
                  undefined,
                  {
                    allowFullConversationOnly: !selectedMessageIndices,
                    durablyPersistedIds,
                  },
                );
                drain();
                if (checkRevision !== sourceRevision) invalidTerminalWindow();
              }
              checkSeal();
            }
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
            `Dynamic capture exceeded scroll-steps limit (${steps + 1} > ${limits.steps}) during scroll-traversal. (phaseA ${phaseASteps}, phaseB ${phaseBSteps}, gaps ${gapRecoveryCount}, noProgress ${noProgressCount}, viewport ${host.clientHeight}px, scrollH ${host.scrollHeight}px)`,
          );
          throw new CaptureStop("step-limit");
        }
        steps++;
        if (direction < 0) phaseASteps++;
        else phaseBSteps++;
        const top =
          host.scrollTop +
          direction *
            Math.max(1, Math.floor(host.clientHeight * scrollStepFactor));
        const beforeTop = host.scrollTop;
        host.scrollTo({ top, behavior: "instant" });
        const moved = Math.abs(host.scrollTop - beforeTop) >= 0.5;
        if (tracer) {
          tracer.record({
            kind: "scroll",
            phase: direction < 0 ? "phase-a" : "phase-b",
            step: steps,
            direction: direction < 0 ? -1 : 1,
            requestedTop: Math.round(top * 10) / 10,
            beforeTop: Math.round(beforeTop * 10) / 10,
            afterTop: Math.round(host.scrollTop * 10) / 10,
            moved,
            scrollHeight: Math.round(host.scrollHeight),
            clientHeight: Math.round(host.clientHeight),
            reason: direction < 0 ? "phase-a-approach" : "phase-b-step",
          });
        }
        if (moved) {
          scrollPending = true;
          if (source.visibilityState === "hidden") movedWhileHidden = true;
          consecutiveNoProgress = 0;
        } else {
          noProgressCount++;
          consecutiveNoProgress++;
          if (consecutiveNoProgress >= MAX_CONSECUTIVE_NO_PROGRESS) {
            warn(
              "dynamic-limit",
              `Dynamic capture could not make scroll progress during scroll-traversal (${consecutiveNoProgress} no-progress attempts, phaseA ${phaseASteps}, phaseB ${phaseBSteps}, viewport ${host.clientHeight}px, scrollH ${host.scrollHeight}px).`,
            );
            throw new CaptureStop("step-limit");
          }
        }
        movedAt = performance.now();
      }
      stage = "wait-for-page";
      await pause(
        Math.max(0, Math.min(limits.sampleMs, deadline - performance.now())),
        signal,
      );
    }
  } catch (error) {
    if (!sameSource()) reason = "source-lost";
    else if (signal?.aborted) reason = "cancelled";
    else {
      const stop = asCaptureStop(error);
      reason = stop?.reason ?? "capture-failed";
      if (reason === "capture-failed") {
        failure = stop?.failure ?? {
          code: "capture-failed-unexpected-exception",
          stage,
          exceptionType: exceptionType(error),
        };
      }
    }
  } finally {
    observer?.disconnect();
    scrollEvents?.removeEventListener("scroll", scrolled);
    view?.removeEventListener("pagehide", pagehide);
    active.delete(source);
    lastKnownTurns = [];
    observedMessageElements.clear();
    readinessRetries.clear();
    activeReadinessRetryIds.clear();
    if (incremental) {
      for (const rec of ordered) rec.block = undefined;
      for (const { id } of capturedAssets) assetCollector?.releaseBlob(id);
      assetCollector?.clearPending();
    }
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
    cleanupCompleted = true;
  }

  if (restoration.status === "failed" || restoration.status === "unavailable")
    warn(
      "restoration",
      "Original scroll or expanded details could not be restored.",
    );
  if (failure) {
    const exception =
      "exceptionType" in failure ? `, ${failure.exceptionType}` : "";
    warn(
      failure.code,
      `Dynamic capture stopped before coverage could be established (${failure.code}, stage ${failure.stage}${exception}).`,
    );
  } else if (reason !== "unproven-edge")
    warn(
      reason,
      "Dynamic capture stopped before coverage could be established.",
    );
  if (selectedMessageIndices && selectedMessageIndices.size > 0) {
    const missingRequested = [...selectedMessageIndices]
      .filter((idx) => idx > ordered.length)
      .sort((a, b) => a - b);
    if (missingRequested.length > 0) {
      const previewList =
        missingRequested.length <= 10
          ? missingRequested.join(", ")
          : `${missingRequested.slice(0, 10).join(", ")} (+${missingRequested.length - 10} more)`;
      warn(
        "missing-content",
        `Requested message numbers could not be located: ${previewList} (conversation had ${ordered.length} observed messages).`,
      );
    }
  }
  const finalDiagnostics = collectAllDiagnostics();
  let coverage: CoverageStatus = classifyDynamicCoverage({
    stopReason: reason,
    topEdgeReached,
    bottomEdgeReached,
    diagnostics: finalDiagnostics,
  });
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
        diagnostics: finalDiagnostics,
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
  const resolvedDiagnostics = collectAllDiagnostics();
  if (incremental) {
    for (const rec of ordered) {
      rec.diagnostics = undefined;
      rec.diagnosticCollector = undefined;
    }
  }
  const diagTraceSummary = summarizeDiagnosticsForTrace(resolvedDiagnostics);
  const trace: CaptureTrace | undefined = tracer?.finalize({
    stopReason: reason,
    ...(failure ? { failure } : {}),
    coverage,
    topEdgeReached,
    bottomEdgeReached,
    ...diagTraceSummary,
    totalSteps: steps,
    phaseASteps,
    phaseBSteps,
    elapsedMs: Math.round(performance.now() - start),
    knownCount: ordered.length,
    acknowledgedCount: persistedSequence,
    retainedCount: Math.max(0, ordered.length - nextPersistIndex),
    totalGapRecoveries: gapRecoveryCount,
    restoration: restoration.status,
    cleanupCompleted,
  });
  return {
    snapshot,
    header: finalHeader,
    blobs: incremental ? new Map<string, Blob>() : capturedBlobs,
    coverage,
    reason,
    diagnostics: resolvedDiagnostics,
    failure,
    restoration,
    duplicateObservations,
    observedCount: ordered.length,
    persistedCount: persistedSequence,
    persistedAssetCount: persistedAssetIds.size,
    capturedAssetCount: capturedAssets.length,
    totalSerializedBytes,
    peakRetainedBlocks,
    peakRetainedBlobs,
    batchCount,
    trace,
    traversalMetrics: {
      phaseASteps,
      phaseBSteps,
      gapRecoveryCount,
      noProgressCount,
      viewportHeight: host?.clientHeight ?? 0,
      scrollHeight: host?.scrollHeight ?? 0,
      edgeReached: bottomEdgeReached,
      initialConfirmationObservations,
      retainedUnflushedCount: Math.max(0, ordered.length - nextPersistIndex),
      peakRetainedRecordDiagnostics,
      acknowledgedDiagnosticCount:
        acknowledgedDiagnostics.stats().retainedCount,
      finalRetainedBlobs: assetCollector?.retainedBlobCount() ?? 0,
      finalRetainedRecordDiagnostics: ordered.reduce(
        (n, rec) => n + (rec.diagnostics?.length ?? 0),
        0,
      ),
      elapsedMs: Math.round(performance.now() - start),
    },
  };
}
