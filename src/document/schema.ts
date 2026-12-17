import { z } from "zod";
import { safeHttpUrl } from "../poc-01/udm";
import { UDM_SCHEMA_VERSION } from "./types";
import type {
  AssetReference,
  Block,
  DocumentChunk,
  DocumentSnapshot,
  Inline,
  StyleDefinition,
  TableCell,
} from "./types";

// Provisional per-call validation bounds (not permanent production document capacity limits).
export const PROVISIONAL_VALIDATION_LIMITS = {
  maxDepth: 64,
  maxNodesPerCall: 2_000_000,
  maxCharsPerCall: 2_000_000,
} as const;

export type ValidationBudget = {
  maxDepth?: number;
  maxNodesPerCall?: number;
  maxCharsPerCall?: number;
};

const identifier = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/u);
const langTag = z.string().regex(/^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{1,8})*$/u);
const directionSchema = z.enum(["ltr", "rtl", "auto"]);
const markSchema = z.enum([
  "bold",
  "italic",
  "underline",
  "strike",
  "sup",
  "sub",
]);
const safeUrlSchema = z.string().max(2048).refine(safeHttpUrl, {
  message: "URL must use http or https without credentials",
});

const ALLOWED_ASSET_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/avif",
  "image/bmp",
  "image/svg+xml",
  "application/json",
]);

const mathContentSchema = z
  .strictObject({
    sourceKind: z.enum(["latex", "mathml", "visual", "unavailable"]),
    displayMode: z.boolean(),
    originalLatex: z.string().max(100_000).optional(),
    originalMathml: z.string().max(100_000).optional(),
    derivedMathml: z.string().max(100_000).optional(),
    fallbackAssetId: identifier.optional(),
    diagnostic: z.string().min(1).max(200).optional(),
  })
  .superRefine((math, ctx) => {
    if (math.sourceKind === "latex" && !math.originalLatex) {
      ctx.addIssue({
        code: "custom",
        message: "LaTeX math requires originalLatex",
      });
    }
    if (math.sourceKind === "mathml" && !math.originalMathml) {
      ctx.addIssue({
        code: "custom",
        message: "MathML math requires originalMathml",
      });
    }
    if (
      math.sourceKind === "unavailable" &&
      (math.originalLatex !== undefined || math.originalMathml !== undefined)
    ) {
      ctx.addIssue({
        code: "custom",
        message:
          "Unavailable math must not fabricate originalLatex or originalMathml",
      });
    }
  });

const hexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/u, {
  message: "Allowlisted style color must be a 6-digit hex color (#rrggbb)",
});

export const styleDefinitionSchema: z.ZodType<StyleDefinition> = z.strictObject(
  {
    id: identifier,
    textAlign: z.enum(["start", "center", "end", "justify"]).optional(),
    fontWeight: z.enum(["normal", "bold"]).optional(),
    fontStyle: z.enum(["normal", "italic"]).optional(),
    color: hexColorSchema.optional(),
    backgroundColor: hexColorSchema.optional(),
  },
);

const inlineSchema: z.ZodType<Inline> = z.lazy(() => inlineNodeSchema);
const inlineNodeSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("text"),
    value: z.string(),
    marks: z.array(markSchema).max(6).optional(),
    lang: langTag.optional(),
    dir: directionSchema.optional(),
  }),
  z.strictObject({
    type: z.literal("link"),
    href: safeUrlSchema,
    marks: z.array(markSchema).max(6).optional(),
    children: z.array(inlineSchema),
  }),
  z.strictObject({
    type: z.literal("citation"),
    label: z.string().min(1).max(256),
    href: safeUrlSchema.optional(),
  }),
  z.strictObject({
    type: z.literal("inline-code"),
    value: z.string().min(1),
    marks: z.array(markSchema).max(6).optional(),
  }),
  z.strictObject({
    type: z.literal("inline-math"),
    math: mathContentSchema,
    marks: z.array(markSchema).max(6).optional(),
  }),
  z.strictObject({
    type: z.literal("inline-image"),
    assetId: identifier,
    alt: z.string().max(512).optional(),
  }),
  z.strictObject({
    type: z.literal("break"),
  }),
]);

const provenanceSchema = z.strictObject({
  sourceId: z.string().min(1).max(128).optional(),
  sourceOrder: z.number().int().min(0),
  generated: z.boolean().optional(),
});

const blockBase = {
  id: identifier,
  provenance: provenanceSchema,
  styleId: identifier.optional(),
  lang: langTag.optional(),
  dir: directionSchema.optional(),
};

const blockSchema: z.ZodType<Block> = z.lazy(() => blockNodeSchema);
const tableCellSchema: z.ZodType<TableCell> = z.lazy(() =>
  z.strictObject({
    header: z.boolean().optional(),
    rowSpan: z.number().int().min(1).max(256).optional(),
    colSpan: z.number().int().min(1).max(64).optional(),
    children: z.array(blockSchema).min(1),
  }),
);

function hasValidTableGrid(rows: TableCell[][]): boolean {
  if (rows.length === 0) return false;
  const occupied = new Map<string, boolean>();
  let expectedCols = -1;
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.length === 0) return false;
    let col = 0;
    for (const cell of row) {
      while (occupied.has(`${r}:${col}`)) col++;
      const rs = cell.rowSpan ?? 1;
      const cs = cell.colSpan ?? 1;
      if (r + rs > rows.length) return false;
      for (let dr = 0; dr < rs; dr++) {
        for (let dc = 0; dc < cs; dc++) {
          const key = `${r + dr}:${col + dc}`;
          if (occupied.has(key)) return false;
          occupied.set(key, true);
        }
      }
      col += cs;
    }
    while (occupied.has(`${r}:${col}`)) col++;
    if (expectedCols === -1) expectedCols = col;
    else if (col !== expectedCols) return false;
  }
  return expectedCols > 0;
}

const blockNodeSchema = z.discriminatedUnion("type", [
  z.strictObject({
    ...blockBase,
    type: z.literal("heading"),
    level: z.union([
      z.literal(1),
      z.literal(2),
      z.literal(3),
      z.literal(4),
      z.literal(5),
      z.literal(6),
    ]),
    children: z.array(inlineSchema),
  }),
  z.strictObject({
    ...blockBase,
    type: z.literal("paragraph"),
    children: z.array(inlineSchema),
  }),
  z.strictObject({
    ...blockBase,
    type: z.literal("list"),
    ordered: z.boolean(),
    start: z.number().int().min(1).max(999_999_999),
    items: z.array(z.array(blockSchema).min(1)).min(1),
  }),
  z.strictObject({
    ...blockBase,
    type: z.literal("blockquote"),
    children: z.array(blockSchema).min(1),
  }),
  z.strictObject({
    ...blockBase,
    type: z.literal("code"),
    value: z.string(),
    language: z
      .string()
      .regex(/^[a-z0-9+#._-]{1,32}$/iu)
      .optional(),
  }),
  z.strictObject({
    ...blockBase,
    type: z.literal("equation"),
    math: mathContentSchema,
  }),
  z
    .strictObject({
      ...blockBase,
      type: z.literal("table"),
      rows: z.array(z.array(tableCellSchema).min(1)).min(1),
      caption: z.array(inlineSchema).optional(),
    })
    .refine(({ rows }) => hasValidTableGrid(rows), {
      message: "Invalid or overlapping table rowSpan/colSpan geometry",
    }),
  z.strictObject({
    ...blockBase,
    type: z.literal("image"),
    assetId: identifier,
    alt: z.string().max(512).optional(),
    caption: z.array(inlineSchema).optional(),
  }),
  z.strictObject({
    ...blockBase,
    type: z.literal("figure"),
    children: z.array(blockSchema).min(1),
    caption: z.array(inlineSchema).optional(),
  }),
  z.strictObject({
    ...blockBase,
    type: z.literal("conversation-message"),
    role: z.enum(["user", "assistant", "other"]),
    sourceTimestamp: z.string().min(1).max(128).optional(),
    children: z.array(blockSchema).min(1),
  }),
  z.strictObject({
    ...blockBase,
    type: z.literal("widget"),
    children: z.array(blockSchema),
    snapshotAssetId: identifier.optional(),
    dataAssetId: identifier.optional(),
  }),
  z.strictObject({
    ...blockBase,
    type: z.literal("horizontal-rule"),
  }),
  z.strictObject({
    ...blockBase,
    type: z.literal("unsupported"),
    reason: z.string().min(1).max(200),
    diagnostic: z.string().min(1).max(200).optional(),
    inertText: z.string().max(100_000).nullable().optional(),
    fallbackAssetId: identifier.optional(),
  }),
]);

export const assetReferenceSchema: z.ZodType<AssetReference> = z.strictObject({
  id: identifier,
  kind: z.enum([
    "raster",
    "svg",
    "canvas-snapshot",
    "math-fallback",
    "widget-snapshot",
    "widget-data",
  ]),
  mime: z.string().refine((value) => ALLOWED_ASSET_MIMES.has(value), {
    message: "Unsupported or unsafe asset MIME type",
  }),
  bytes: z.number().int().nonnegative(),
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/u)
    .optional(),
  width: z.number().int().positive().max(32_768).optional(),
  height: z.number().int().positive().max(32_768).optional(),
  alt: z.string().max(512).optional(),
  safeSourceUrl: safeUrlSchema.optional(),
  provenanceNote: z.string().max(256).optional(),
});

export const diagnosticSchema = z.strictObject({
  code: z.string().min(1).max(64),
  severity: z.enum(["info", "warning", "error"]),
  blockId: identifier.optional(),
  message: z.string().min(1).max(256),
});

export const documentHeaderSchema = z.strictObject({
  schemaVersion: z.literal(UDM_SCHEMA_VERSION),
  id: z.uuid(),
  metadata: z.strictObject({
    title: z.string().min(1).max(1024),
    lang: langTag.optional(),
    dir: directionSchema.optional(),
    capturedAt: z.iso.datetime(),
  }),
  source: z.strictObject({
    adapterId: identifier,
    safeUrl: safeUrlSchema.optional(),
    scope: z.enum(["entire", "main", "selection", "messages"]),
  }),
  coverage: z.enum(["known-complete", "incomplete", "unknown"]),
  stopReason: z.string().min(1).max(64),
});

export const documentChunkSchema: z.ZodType<DocumentChunk> = z.strictObject({
  chunkIndex: z.number().int().min(0),
  blocks: z.array(blockSchema).min(1),
});

function collectInlineAssetIds(items: Inline[], target: Set<string>) {
  for (const item of items) {
    if (item.type === "inline-image") target.add(item.assetId);
    else if (item.type === "inline-math" && item.math.fallbackAssetId) {
      target.add(item.math.fallbackAssetId);
    } else if (item.type === "link") {
      collectInlineAssetIds(item.children, target);
    }
  }
}

export const documentSnapshotSchema: z.ZodType<DocumentSnapshot> = z
  .strictObject({
    header: documentHeaderSchema,
    blocks: z.array(blockSchema).min(1),
    assets: z.array(assetReferenceSchema),
    diagnostics: z.array(diagnosticSchema),
    styles: z.array(styleDefinitionSchema).max(256).optional(),
  })
  .superRefine((doc, ctx) => {
    const assetIds = new Set<string>();
    for (const asset of doc.assets) {
      if (assetIds.has(asset.id)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate asset id: ${asset.id}`,
        });
      }
      assetIds.add(asset.id);
    }

    const styleIds = new Set<string>();
    for (const style of doc.styles ?? []) {
      if (styleIds.has(style.id)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate style id: ${style.id}`,
        });
      }
      styleIds.add(style.id);
    }

    const blockIds = new Set<string>();
    const referencedAssets = new Set<string>();
    const referencedStyles = new Set<string>();
    let lastOrder = -1;

    function walkBlocks(items: Block[]) {
      for (const item of items) {
        if (blockIds.has(item.id)) {
          ctx.addIssue({
            code: "custom",
            message: `Duplicate block id: ${item.id}`,
          });
        }
        blockIds.add(item.id);
        if (item.styleId) referencedStyles.add(item.styleId);
        if (item.provenance.sourceOrder <= lastOrder) {
          ctx.addIssue({
            code: "custom",
            message: `Non-monotonic sourceOrder at block ${item.id}`,
          });
        }
        lastOrder = item.provenance.sourceOrder;

        switch (item.type) {
          case "heading":
          case "paragraph":
            collectInlineAssetIds(item.children, referencedAssets);
            break;
          case "list":
            for (const li of item.items) walkBlocks(li);
            break;
          case "blockquote":
          case "conversation-message":
            walkBlocks(item.children);
            break;
          case "figure":
            walkBlocks(item.children);
            if (item.caption)
              collectInlineAssetIds(item.caption, referencedAssets);
            break;
          case "table":
            if (item.caption)
              collectInlineAssetIds(item.caption, referencedAssets);
            for (const row of item.rows) {
              for (const cell of row) walkBlocks(cell.children);
            }
            break;
          case "image":
            referencedAssets.add(item.assetId);
            if (item.caption)
              collectInlineAssetIds(item.caption, referencedAssets);
            break;
          case "equation":
            if (item.math.fallbackAssetId) {
              referencedAssets.add(item.math.fallbackAssetId);
            }
            break;
          case "widget":
            walkBlocks(item.children);
            if (item.snapshotAssetId)
              referencedAssets.add(item.snapshotAssetId);
            if (item.dataAssetId) referencedAssets.add(item.dataAssetId);
            break;
          case "unsupported":
            if (item.fallbackAssetId)
              referencedAssets.add(item.fallbackAssetId);
            break;
          case "code":
          case "horizontal-rule":
            break;
        }
      }
    }

    walkBlocks(doc.blocks);
    for (const ref of referencedAssets) {
      if (!assetIds.has(ref)) {
        ctx.addIssue({
          code: "custom",
          message: `Unresolved asset reference: ${ref}`,
        });
      }
    }
    for (const styleRef of referencedStyles) {
      if (!styleIds.has(styleRef)) {
        ctx.addIssue({
          code: "custom",
          message: `Unresolved style reference: ${styleRef}`,
        });
      }
    }
  });

export type UdmBudgetViolationCode =
  "budget-depth" | "budget-nodes" | "budget-chars";

export class UdmBudgetError extends Error {
  readonly code: UdmBudgetViolationCode;

  constructor(code: UdmBudgetViolationCode, message: string) {
    super(message);
    this.name = "UdmBudgetError";
    this.code = code;
  }
}

export function enforceUdmBudget(value: unknown, budget?: ValidationBudget) {
  const maxDepth = budget?.maxDepth ?? PROVISIONAL_VALIDATION_LIMITS.maxDepth;
  const maxNodes =
    budget?.maxNodesPerCall ?? PROVISIONAL_VALIDATION_LIMITS.maxNodesPerCall;
  const maxChars =
    budget?.maxCharsPerCall ?? PROVISIONAL_VALIDATION_LIMITS.maxCharsPerCall;
  let nodes = 0;
  let chars = 0;

  function visit(item: unknown, depth: number) {
    if (depth > maxDepth) {
      throw new UdmBudgetError(
        "budget-depth",
        "UDM payload exceeds maximum recursion depth.",
      );
    }
    if (++nodes > maxNodes) {
      throw new UdmBudgetError(
        "budget-nodes",
        "UDM payload exceeds provisional node validation limit.",
      );
    }
    if (typeof item === "string") {
      chars += item.length;
      if (chars > maxChars) {
        throw new UdmBudgetError(
          "budget-chars",
          "UDM payload exceeds provisional character validation limit.",
        );
      }
      return;
    }
    if (Array.isArray(item)) {
      for (const child of item) visit(child, depth + 1);
    } else if (item && typeof item === "object") {
      for (const key of Object.keys(item)) {
        visit(key, depth + 1);
        visit(Object.getOwnPropertyDescriptor(item, key)?.value, depth + 1);
      }
    }
  }

  visit(value, 0);
}

function enforceBudget(value: unknown, budget?: ValidationBudget) {
  enforceUdmBudget(value, budget);
}

export function parseDocumentSnapshot(
  raw: unknown,
  budget?: ValidationBudget,
): DocumentSnapshot {
  enforceBudget(raw, budget);
  if (
    raw &&
    typeof raw === "object" &&
    "header" in raw &&
    raw.header &&
    typeof raw.header === "object" &&
    "schemaVersion" in raw.header &&
    raw.header.schemaVersion !== UDM_SCHEMA_VERSION
  ) {
    throw new Error(
      `Unsupported UDM schema version: ${String(raw.header.schemaVersion)} (expected ${UDM_SCHEMA_VERSION}).`,
    );
  }
  const parsed = documentSnapshotSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new Error(
      `Invalid UDM snapshot: ${first ? first.message : "schema validation failed"}`,
    );
  }
  return parsed.data;
}

export function parseDocumentChunk(
  raw: unknown,
  budget?: ValidationBudget,
): DocumentChunk {
  enforceBudget(raw, budget);
  const parsed = documentChunkSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new Error(
      `Invalid UDM chunk: ${first ? first.message : "schema validation failed"}`,
    );
  }
  return parsed.data;
}
