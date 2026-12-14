import { z } from "zod";
import { safeHttpUrl } from "../../src/poc-01/udm.ts";

const text = z.string().max(100_000);
const mark = z.enum(["bold", "italic", "strike"]);
const direction = z.enum(["ltr", "rtl", "auto"]);

export function safeLocalAssetPath(value: string): boolean {
  return value === "/assets/synthetic-chart.png";
}

export type PdfInline =
  | { type: "text" | "inline-code"; value: string }
  | { type: "mark"; mark: z.infer<typeof mark>; children: PdfInline[] }
  | { type: "link"; href: string; children: PdfInline[] }
  | { type: "inline-math"; latex: string };

const pdfInline: z.ZodType<PdfInline> = z.lazy(() => pdfInlineNode);
const pdfInlines = z.array(pdfInline).max(2_000);
const pdfInlineNode = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("text"), value: text.regex(/^[^\r\n]*$/u) }),
  z.strictObject({
    type: z.literal("inline-code"),
    value: text.min(1).regex(/^[^\r\n]+$/u),
  }),
  z.strictObject({ type: z.literal("mark"), mark, children: pdfInlines }),
  z.strictObject({
    type: z.literal("link"),
    href: z.string().max(2048).refine(safeHttpUrl),
    children: pdfInlines,
  }),
  z.strictObject({
    type: z.literal("inline-math"),
    latex: text.min(1).max(4_000),
  }),
]);

const provenance = z.strictObject({
  sourceOrder: z.number().int().min(0).max(5_000),
});
type Origin = {
  id: string;
  provenance: z.infer<typeof provenance>;
  dir?: z.infer<typeof direction>;
};

export type PdfTableCell = {
  header?: boolean;
  colSpan?: number;
  rowSpan?: number;
  children: PdfBlock[];
};

export type PdfBlock = Origin &
  (
    | { type: "heading"; level: number; children: PdfInline[] }
    | { type: "paragraph"; children: PdfInline[] }
    | { type: "code"; value: string; language?: string }
    | { type: "list"; ordered: boolean; start: number; items: PdfBlock[][] }
    | { type: "table"; caption?: string; rows: PdfTableCell[][] }
    | {
        type: "image";
        assetPath: string;
        alt: string;
        width: number;
        height: number;
      }
    | {
        type: "equation";
        sourceKind: "latex" | "mathml";
        source: string;
        displayMode: boolean;
      }
    | {
        type: "unsupported";
        reason: string;
        diagnostic: string;
        inertText?: string | null;
      }
  );

const origin = {
  id: z.string().regex(/^[a-z][a-z0-9-]{0,47}$/u),
  provenance,
  dir: direction.optional(),
};

const pdfBlock: z.ZodType<PdfBlock> = z.lazy(() => pdfBlockNode);
const pdfBlocks = z.array(pdfBlock).max(2_000);
const pdfTableCell: z.ZodType<PdfTableCell> = z.lazy(() =>
  z.strictObject({
    header: z.boolean().optional(),
    colSpan: z.number().int().min(1).max(16).optional(),
    rowSpan: z.number().int().min(1).max(16).optional(),
    children: pdfBlocks.min(1),
  }),
);

const pdfBlockNode = z.discriminatedUnion("type", [
  z.strictObject({
    ...origin,
    type: z.literal("heading"),
    level: z.number().int().min(1).max(6),
    children: pdfInlines,
  }),
  z.strictObject({
    ...origin,
    type: z.literal("paragraph"),
    children: pdfInlines,
  }),
  z.strictObject({
    ...origin,
    type: z.literal("code"),
    value: text,
    language: z
      .string()
      .regex(/^[a-z0-9+#.-]{1,24}$/iu)
      .optional(),
  }),
  z.strictObject({
    ...origin,
    type: z.literal("list"),
    ordered: z.boolean(),
    start: z.number().int().min(1).max(999_997_999),
    items: z.array(pdfBlocks).min(1).max(500),
  }),
  z.strictObject({
    ...origin,
    type: z.literal("table"),
    caption: z.string().max(256).optional(),
    rows: z.array(z.array(pdfTableCell).min(1).max(16)).min(1).max(500),
  }),
  z.strictObject({
    ...origin,
    type: z.literal("image"),
    assetPath: z.string().max(128).refine(safeLocalAssetPath),
    alt: z.string().max(256),
    width: z.number().int().min(1).max(4096),
    height: z.number().int().min(1).max(4096),
  }),
  z.strictObject({
    ...origin,
    type: z.literal("equation"),
    sourceKind: z.enum(["latex", "mathml"]),
    source: text.min(1).max(8_000),
    displayMode: z.boolean(),
  }),
  z.strictObject({
    ...origin,
    type: z.literal("unsupported"),
    reason: z.string().min(1).max(120),
    diagnostic: z.string().min(1).max(120),
    inertText: text.max(4_000).nullable().optional(),
  }),
]);

export const pdfDocumentSchema = z
  .strictObject({
    header: z.strictObject({
      schemaVersion: z.literal("poc-05/1"),
      id: z.uuid(),
      metadata: z.strictObject({
        title: z.string().min(1).max(256),
        capturedAt: z.iso.datetime(),
      }),
      source: z.strictObject({
        adapterId: z.literal("poc-05-synthetic"),
        safeUrl: z.string().max(2048).refine(safeHttpUrl),
        scope: z.literal("main"),
      }),
      coverage: z.enum(["known-complete", "unknown", "incomplete"]),
      stopReason: z.literal("synthetic-fixture"),
    }),
    blocks: pdfBlocks.min(1),
    diagnostics: z
      .array(
        z.strictObject({
          code: z.string().min(1).max(64),
          severity: z.enum(["info", "warning", "error"]),
          blockId: z.string().max(48).optional(),
          message: z.string().min(1).max(240),
        }),
      )
      .max(500),
  })
  .superRefine((doc, ctx) => {
    let lastOrder = -1;
    const seenIds = new Set<string>();
    function walk(items: PdfBlock[]) {
      for (const item of items) {
        if (item.provenance.sourceOrder <= lastOrder) {
          ctx.addIssue({
            code: "custom",
            message: "Non-monotonic block provenance order",
          });
        }
        if (seenIds.has(item.id)) {
          ctx.addIssue({ code: "custom", message: "Duplicate block id" });
        }
        lastOrder = item.provenance.sourceOrder;
        seenIds.add(item.id);
        if (item.type === "list") item.items.forEach(walk);
        if (item.type === "table") {
          for (const row of item.rows) {
            for (const cell of row) walk(cell.children);
          }
        }
      }
    }
    walk(doc.blocks);
  });

export type PdfDocument = z.infer<typeof pdfDocumentSchema>;

export const printOptionsSchema = z.strictObject({
  paperSize: z.enum(["A4", "A3", "Letter"]).default("A4"),
  orientation: z.enum(["portrait", "landscape"]).default("portrait"),
  marginMm: z.number().int().min(5).max(40).default(15),
});

export type PrintOptions = z.infer<typeof printOptionsSchema>;

export function parsePdfDocument(value: unknown): PdfDocument {
  let nodes = 0;
  let characters = 0;
  function bound(item: unknown, depth: number) {
    if (++nodes > 60_000 || depth > 120) {
      throw new Error("PDF UDM payload exceeds validation limits.");
    }
    if (typeof item === "string") characters += item.length;
    if (characters > 800_000) {
      throw new Error("PDF UDM payload exceeds character limits.");
    }
    if (Array.isArray(item)) {
      for (const child of item) bound(child, depth + 1);
    } else if (item && typeof item === "object") {
      for (const key in item) {
        bound(key, depth + 1);
        bound(Object.getOwnPropertyDescriptor(item, key)?.value, depth + 1);
      }
    }
  }
  bound(value, 0);
  const parsed = pdfDocumentSchema.safeParse(value);
  if (!parsed.success) {
    const integrityIssue = parsed.error.issues.find(
      (issue) => issue.code === "custom" && issue.path.length === 0,
    );
    throw new Error(
      integrityIssue?.message ?? "Invalid POC-05 PDF UDM document.",
    );
  }
  return parsed.data;
}
