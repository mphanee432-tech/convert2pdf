import { z } from "zod";

export function safeHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      !url.username &&
      !url.password &&
      url.href === value
    );
  } catch {
    return false;
  }
}

const text = z.string().max(100_000);
const mark = z.enum(["bold", "italic", "strike"]);
export type Inline =
  | { type: "text" | "inline-code"; value: string }
  | { type: "mark"; mark: z.infer<typeof mark>; children: Inline[] }
  | { type: "link"; href: string; children: Inline[] };

const inline: z.ZodType<Inline> = z.lazy(() => inlineNode);
const inlines = z.array(inline).max(2_000);
const inlineNode = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("text"), value: text.regex(/^[^\r\n]*$/u) }),
  z.strictObject({
    type: z.literal("inline-code"),
    value: text.min(1).regex(/^[^\r\n]+$/u),
  }),
  z.strictObject({ type: z.literal("mark"), mark, children: inlines }),
  z.strictObject({
    type: z.literal("link"),
    href: z.string().max(2048).refine(safeHttpUrl),
    children: inlines,
  }),
]);

const provenance = z.strictObject({
  sourceOrder: z.number().int().min(0).max(2_000),
});
type Origin = { id: string; provenance: z.infer<typeof provenance> };
export type Block = Origin &
  (
    | { type: "heading"; level: number; children: Inline[] }
    | { type: "paragraph"; children: Inline[] }
    | { type: "code"; value: string }
    | { type: "list"; ordered: boolean; start: number; items: Block[][] }
    | { type: "table"; rows: Inline[][][] }
  );
const origin = { id: z.string().regex(/^b\d{1,4}$/u), provenance };
const block: z.ZodType<Block> = z.lazy(() => blockNode);
const blocks = z.array(block).max(2_000);
const blockNode = z.discriminatedUnion("type", [
  z.strictObject({
    ...origin,
    type: z.literal("heading"),
    level: z.number().int().min(1).max(6),
    children: inlines,
  }),
  z.strictObject({
    ...origin,
    type: z.literal("paragraph"),
    children: inlines,
  }),
  z.strictObject({ ...origin, type: z.literal("code"), value: text }),
  z.strictObject({
    ...origin,
    type: z.literal("list"),
    ordered: z.boolean(),
    start: z.number().int().min(1).max(999_997_999),
    items: z.array(blocks).min(1).max(2_000),
  }),
  z
    .strictObject({
      ...origin,
      type: z.literal("table"),
      rows: z.array(z.array(inlines).min(1).max(64)).min(1).max(2_000),
    })
    .refine(({ rows }) => rows.every((row) => row.length === rows[0]?.length)),
]);

const diagnostic = z.strictObject({
  code: z.enum([
    "fixture-required",
    "capture-limit",
    "unsupported-content",
    "unsafe-link",
    "code-line-ending",
  ]),
  severity: z.enum(["warning", "error"]),
  message: z.string().min(1).max(200),
});
const documentSchema = z
  .strictObject({
    header: z.strictObject({
      schemaVersion: z.literal("poc-01/1"),
      id: z.uuid(),
      metadata: z.strictObject({
        title: z.string().max(1024),
        capturedAt: z.iso.datetime(),
      }),
      source: z.strictObject({
        adapterId: z.literal("poc-01-fixture"),
        safeUrl: z.string().max(2048).refine(safeHttpUrl),
        scope: z.literal("main"),
      }),
      coverage: z.enum(["unknown", "incomplete"]),
      stopReason: z.literal("static-fixture"),
    }),
    blocks: blocks.min(1),
    diagnostics: z
      .array(diagnostic.refine(({ severity }) => severity === "warning"))
      .max(2_000),
  })
  .superRefine((doc, ctx) => {
    let order = 0;
    function check(items: Block[]) {
      for (const item of items) {
        if (item.provenance.sourceOrder !== order || item.id !== "b" + order) {
          ctx.addIssue({ code: "custom", message: "Invalid block provenance" });
        }
        order++;
        if (item.type === "list") item.items.forEach(check);
      }
    }
    check(doc.blocks);
  });
const captureSchema = z.discriminatedUnion("ok", [
  z.strictObject({ ok: z.literal(true), document: documentSchema }),
  z.strictObject({ ok: z.literal(false), diagnostic }),
]);
export type DraftDocument = z.infer<typeof documentSchema>;
export type CaptureResult = z.infer<typeof captureSchema>;

export function parseCapture(value: unknown): CaptureResult {
  // Check budgets before entering the recursive schema.
  let nodes = 0;
  let characters = 0;
  function bound(item: unknown, depth: number) {
    if (++nodes > 30_000 || depth > 120)
      throw new Error("Capture payload exceeds validation limits.");
    if (typeof item === "string") characters += item.length;
    if (characters > 400_000)
      throw new Error("Capture payload exceeds validation limits.");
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
  const parsed = captureSchema.safeParse(value);
  if (!parsed.success)
    throw new Error("Invalid capture data or unsupported document version.");
  return parsed.data;
}
