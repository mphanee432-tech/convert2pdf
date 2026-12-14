import { UDM_SCHEMA_VERSION, parseDocumentSnapshot } from "../../document";
import type {
  Block,
  CaptureScope,
  Diagnostic,
  DocumentSnapshot,
  Inline,
} from "../../document";

const RESERVED_WINDOWS_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/iu;

export function buildSafeMarkdownFilename(
  title: string,
  fallback = "chatgpt-export",
): string {
  const cleaned = title
    .replace(/[\x00-\x1f<>:"/\\|?*]+/gu, " ")
    .replace(/\.\.+/gu, " ")
    .trim()
    .replace(/\s+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 80);
  const base =
    !cleaned || RESERVED_WINDOWS_NAME.test(cleaned) ? fallback : cleaned;
  return `${base}.md`;
}

function collectUsedAssets(blocks: readonly Block[], target: Set<string>) {
  function scanInlines(items: readonly Inline[]) {
    for (const item of items) {
      if (item.type === "inline-image") target.add(item.assetId);
      else if (item.type === "inline-math" && item.math.fallbackAssetId) {
        target.add(item.math.fallbackAssetId);
      } else if (item.type === "link") {
        scanInlines(item.children);
      }
    }
  }
  for (const block of blocks) {
    switch (block.type) {
      case "heading":
      case "paragraph":
        scanInlines(block.children);
        break;
      case "image":
        target.add(block.assetId);
        if (block.caption) scanInlines(block.caption);
        break;
      case "equation":
        if (block.math.fallbackAssetId) target.add(block.math.fallbackAssetId);
        break;
      case "unsupported":
        if (block.fallbackAssetId) target.add(block.fallbackAssetId);
        break;
      case "figure":
        collectUsedAssets(block.children, target);
        if (block.caption) scanInlines(block.caption);
        break;
      case "widget":
        collectUsedAssets(block.children, target);
        if (block.snapshotAssetId) target.add(block.snapshotAssetId);
        if (block.dataAssetId) target.add(block.dataAssetId);
        break;
      case "blockquote":
      case "conversation-message":
        collectUsedAssets(block.children, target);
        break;
      case "list":
        for (const item of block.items) collectUsedAssets(item, target);
        break;
      case "table":
        if (block.caption) scanInlines(block.caption);
        for (const row of block.rows) {
          for (const cell of row) collectUsedAssets(cell.children, target);
        }
        break;
      case "code":
      case "horizontal-rule":
        break;
    }
  }
}

function renumberBlocks(blocks: Block[], docId: string): Block[] {
  let order = 0;
  function walk(items: Block[]): Block[] {
    return items.map((block): Block => {
      const id = `b-${docId}-${order}`;
      const provenance = { ...block.provenance, sourceOrder: order++ };
      switch (block.type) {
        case "blockquote":
        case "conversation-message":
        case "figure":
        case "widget":
          return { ...block, id, provenance, children: walk(block.children) };
        case "list":
          return {
            ...block,
            id,
            provenance,
            items: block.items.map((item) => walk(item)),
          };
        case "table":
          return {
            ...block,
            id,
            provenance,
            rows: block.rows.map((row) =>
              row.map((cell) => ({ ...cell, children: walk(cell.children) })),
            ),
          };
        default:
          return { ...block, id, provenance };
      }
    });
  }
  return walk(blocks);
}

export function selectConversationScope(
  snapshot: DocumentSnapshot,
  options: {
    scope: CaptureScope;
    selectedMessageIds?: readonly string[];
    selectedMessageIndices?: readonly number[];
  },
): { snapshot: DocumentSnapshot | null; diagnostics: Diagnostic[] } {
  const diagnostics = [...snapshot.diagnostics];
  if (options.scope === "entire" || options.scope === "main") {
    const validated = parseDocumentSnapshot({
      ...snapshot,
      header: {
        ...snapshot.header,
        source: { ...snapshot.header.source, scope: options.scope },
      },
      diagnostics,
    });
    return { snapshot: validated, diagnostics: validated.diagnostics };
  }

  if (options.scope === "messages") {
    const idSet = new Set(options.selectedMessageIds ?? []);
    const idxSet = new Set(options.selectedMessageIndices ?? []);
    let messageIndex = 0;
    const selected: Block[] = [];
    for (const block of snapshot.blocks) {
      if (block.type === "conversation-message") {
        messageIndex += 1;
        const sourceId = block.provenance.sourceId;
        if ((sourceId && idSet.has(sourceId)) || idxSet.has(messageIndex)) {
          selected.push(structuredClone(block));
        }
      }
    }
    if (!selected.length) {
      diagnostics.push({
        code: "selection-empty",
        severity: "warning",
        message: "No conversation messages matched the requested selection.",
      });
      return { snapshot: null, diagnostics };
    }
    const usedAssets = new Set<string>();
    collectUsedAssets(selected, usedAssets);
    const filteredAssets = snapshot.assets.filter((a) => usedAssets.has(a.id));
    const renumbered = renumberBlocks(selected, snapshot.header.id);
    const validated = parseDocumentSnapshot({
      ...snapshot,
      header: {
        ...snapshot.header,
        source: { ...snapshot.header.source, scope: "messages" },
      },
      blocks: renumbered,
      assets: filteredAssets,
      diagnostics,
    });
    return { snapshot: validated, diagnostics: validated.diagnostics };
  }

  return { snapshot: null, diagnostics };
}

export function buildTextSelectionSnapshot(input: {
  title: string;
  selectedText: string;
  safeUrl?: string;
  capturedAt?: string;
}): { snapshot: DocumentSnapshot | null; diagnostics: Diagnostic[] } {
  const text = input.selectedText;
  if (!text.trim()) {
    return {
      snapshot: null,
      diagnostics: [
        {
          code: "selection-empty",
          severity: "warning",
          message: "No text was selected in the active document.",
        },
      ],
    };
  }
  const id = crypto.randomUUID();
  const paragraphs = text.split(/\r?\n\r?\n/u).filter((p) => p.length > 0);
  const blocks: Block[] = paragraphs.map((para, idx) => ({
    id: `b-${id}-${idx}`,
    provenance: { sourceOrder: idx },
    type: "paragraph",
    children: [{ type: "text", value: para }],
  }));
  const snapshot = parseDocumentSnapshot({
    header: {
      schemaVersion: UDM_SCHEMA_VERSION,
      id,
      metadata: {
        title: input.title.trim() || "Selected text",
        capturedAt: input.capturedAt ?? new Date().toISOString(),
      },
      source: {
        adapterId: "chatgpt",
        ...(input.safeUrl ? { safeUrl: input.safeUrl } : {}),
        scope: "selection",
      },
      coverage: "known-complete",
      stopReason: "selection",
    },
    blocks,
    assets: [],
    diagnostics: [],
  });
  return { snapshot, diagnostics: snapshot.diagnostics };
}
