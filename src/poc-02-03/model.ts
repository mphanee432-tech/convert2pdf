import { z } from "zod";

export const fixturePaths = [
  "/poc-02-03/complete",
  "/poc-02-03/missing",
  "/poc-02-03/unknown",
  "/poc-02-03/infinite",
  "/poc-02-03/stall",
  "/poc-02-03/conflict",
] as const;

export function conversationUrl(value: string) {
  try {
    const url = new URL(value);
    return (
      url.hostname === "127.0.0.1" &&
      url.protocol === "http:" &&
      !!url.port &&
      value === url.origin + url.pathname &&
      fixturePaths.some((path) => path === url.pathname)
    );
  } catch {
    return false;
  }
}

const id = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/u);
export const launchSchema = z.strictObject({
  job: z.uuid(),
  tabId: z.number().int().nonnegative(),
  documentId: z
    .string()
    .regex(/^(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/iu),
  url: z.string().max(150).refine(conversationUrl),
});
export type Launch = z.infer<typeof launchSchema>;
const scrollPoint = z.tuple([z.number().finite(), z.number().finite()]);
const positions = z.tuple([scrollPoint, scrollPoint, scrollPoint]);
export type Positions = z.infer<typeof positions>;
export const identity = z.strictObject({
  conversation: id,
  branch: id,
  expected: z
    .array(id)
    .max(150)
    .nullable()
    .refine((ids) => !ids || new Set(ids).size === ids.length),
});
export type Identity = z.infer<typeof identity>;
export const message = z.strictObject({
  id,
  order: z.number().int().min(0).max(999),
  role: z.enum(["user", "assistant"]),
  text: z.string().max(4_000),
  streaming: z.boolean(),
  slot: z.number().int().min(0).max(19),
});
export type Message = z.infer<typeof message>;
export const snapshot = z.strictObject({
  job: z.uuid(),
  sequence: z.number().int().min(0).max(1_000),
  identity,
  positions,
  top: z.boolean(),
  bottom: z.boolean(),
  oldest: z.boolean(),
  newest: z.boolean(),
  loading: z.boolean(),
  settled: z.boolean(),
  expanded: z.number().int().min(0).max(20),
  messages: z.array(message).max(20),
});

export const stepFailure = z.strictObject({
  job: z.uuid(),
  sequence: z.number().int(),
  error: z.literal("data-limit"),
});

export type Snapshot = z.infer<typeof snapshot>;
export type Stop =
  | "edges"
  | "unproven-edge"
  | "stream-timeout"
  | "loading-timeout"
  | "step-limit"
  | "time-limit"
  | "data-limit"
  | "ordering-conflict"
  | "source-lost"
  | "invalid-source"
  | "cancelled"
  | "busy";
export type Restoration = "restored" | "unavailable" | "not-needed";
export const limits = {
  interval: 55,
  quiet: 30,
  sample: 180,
  wait: 6_500,
  steps: 42,
  time: 15_000,
  messages: 150,
  characters: 120_000,
};

export class CaptureError extends Error {
  constructor(public readonly reason: Stop) {
    super(reason);
  }
}

export class ConversationCapture {
  private readonly records = new Map<string, Message>();
  private readonly unexpected = new Set<string>();
  private readonly order = new Map<number, string>();
  private readonly slots = new Map<number, string>();
  private previous = new Set<string>();
  private characters = 0;
  private overlap = 0;
  private duplicates = 0;
  private windowsWithoutOverlap = 0;
  private recycledSlots = 0;
  private orderingErrors = 0;
  private streamingUpdates = 0;
  private expansions = 0;
  private readonly streams = new Map<string, string>();

  constructor(private readonly source: Identity) {}

  get observed() {
    return this.records.size;
  }

  observe(sample: Snapshot) {
    this.expansions += sample.expanded;
    const current = new Set<string>();
    let ordinal = -1;
    for (const item of sample.messages) {
      const before = this.records.get(item.id);
      const occupying = this.order.get(item.order);
      if (this.source.expected && !this.source.expected.includes(item.id))
        this.unexpected.add(item.id);
      const changed =
        before &&
        (before.order !== item.order ||
          before.role !== item.role ||
          (!before.streaming && (item.streaming || before.text !== item.text)));
      if (
        changed ||
        current.has(item.id) ||
        (occupying && occupying !== item.id) ||
        item.order <= ordinal ||
        (this.source.expected && this.source.expected[item.order] !== item.id)
      ) {
        this.orderingErrors++;
        throw new CaptureError("ordering-conflict");
      }
      ordinal = item.order;
      current.add(item.id);
      const previousSlot = this.slots.get(item.slot);
      if (previousSlot && previousSlot !== item.id) this.recycledSlots++;
      this.slots.set(item.slot, item.id);
      if (before) this.duplicates++;
      if (item.streaming) {
        const previousText = this.streams.get(item.id);
        if (previousText !== undefined && previousText !== item.text)
          this.streamingUpdates++;
        this.streams.set(item.id, item.text);
      } else if (before?.streaming && before.text !== item.text)
        this.streamingUpdates++;
      this.characters += item.text.length - (before?.text.length ?? 0);
      if (
        (!before && this.records.size >= limits.messages) ||
        this.characters > limits.characters
      ) {
        throw new CaptureError("data-limit");
      }
      this.order.set(item.order, item.id);
      this.records.set(item.id, item);
    }
    if (current.size && this.previous.size) {
      if ([...current].some((value) => this.previous.has(value)))
        this.overlap++;
      else this.windowsWithoutOverlap++;
    }
    if (current.size) this.previous = current;
  }

  report(reason: Stop, restoration: Restoration, origins?: Positions) {
    const ordered = [...this.records.values()]
      .filter((item) => !item.streaming)
      .sort((left, right) => left.order - right.order);
    const captured = new Set(ordered.map(({ id }) => id));
    const missing =
      this.source.expected?.filter((id) => !captured.has(id)) ?? null;
    const extra = this.source.expected ? [...this.unexpected] : null;
    const gaps = ordered.flatMap(({ order }, index) => {
      const previous = ordered[index - 1];
      return previous && order !== previous.order + 1
        ? [[previous.order, order]]
        : [];
    });
    const suspicious = !!(
      missing?.length ||
      extra?.length ||
      gaps.length ||
      this.orderingErrors ||
      this.windowsWithoutOverlap
    );
    const failed =
      reason === "source-lost" ||
      reason === "invalid-source" ||
      reason === "busy" ||
      reason === "ordering-conflict";
    const coverage =
      reason === "edges" && this.source.expected && !suspicious
        ? "known-complete"
        : (reason === "edges" || reason === "unproven-edge") && !suspicious
          ? "unknown"
          : "incomplete";
    const outcome =
      reason === "cancelled" ? "cancelled" : failed ? "failed" : coverage;
    return {
      schemaVersion: "poc-02-03/1",
      scope: "active-branch",
      source: {
        conversation: this.source.conversation,
        branch: this.source.branch,
      },
      expectedCount: this.source.expected?.length ?? null,
      capturedCount: captured.size,
      observedCount: this.records.size,
      missing,
      extra,
      gaps,
      overlapTransitions: this.overlap,
      duplicateObservations: this.duplicates,
      windowsWithoutOverlap: this.windowsWithoutOverlap,
      recycledSlots: this.recycledSlots,
      orderingErrors: this.orderingErrors,
      streamingUpdates: this.streamingUpdates,
      expansions: this.expansions,
      outcome,
      coverage,
      reason,
      restoration,
      origins: origins ?? null,
      warnings: [
        ...(coverage === "unknown"
          ? ["Coverage could not be independently established."]
          : []),
        ...(coverage === "incomplete" ? ["Capture is incomplete."] : []),
        ...(this.windowsWithoutOverlap
          ? ["Consecutive observed windows lacked an identity anchor."]
          : []),
        ...(restoration === "unavailable"
          ? [
              "The original source or scroll containers were unavailable for restoration.",
            ]
          : []),
      ],
      messages:
        failed || reason === "cancelled"
          ? []
          : ordered.map(({ id, order, role, text }) => ({
              type: "conversation-message",
              id,
              role,
              provenance: { sourceOrder: order },
              text,
            })),
    };
  }
}

export type Report = ReturnType<ConversationCapture["report"]>;
