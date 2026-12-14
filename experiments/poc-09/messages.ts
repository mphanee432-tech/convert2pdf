import { z } from "zod";
import { safeHttpUrl } from "../../src/poc-01/udm.ts";

export const messageSchema = z.strictObject({
  type: z.enum(["chunk", "cancel"]),
  sessionId: z.string().regex(/^[a-z0-9-]{4,48}$/u),
  jobId: z.string().regex(/^[a-z0-9-]{4,48}$/u),
  tabId: z.number().int().nonnegative(),
  senderTabId: z.number().int().nonnegative(),
  senderFrameId: z.literal(0),
  ownerToken: z.string().regex(/^[a-z0-9-]{8,64}$/u),
  sequence: z.number().int().min(0).max(10_000),
  sourceUrl: z.string().max(2048).refine(safeHttpUrl),
  payloadBytes: z.number().int().min(0).max(100_000),
});

export type ValidatedMessage = z.infer<typeof messageSchema>;

export function validateCaptureMessage(
  raw: unknown,
  expected: {
    sessionId: string;
    jobId: string;
    tabId: number;
    ownerToken: string;
    lastSequence: number;
    sourceUrl: string;
  },
): { ok: true; data: ValidatedMessage } | { ok: false; code: string } {
  const parsed = messageSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, code: "malformed-or-oversized-message" };
  }
  const msg = parsed.data;
  if (msg.senderTabId !== msg.tabId || msg.tabId !== expected.tabId) {
    return { ok: false, code: "wrong-tab-sender" };
  }
  if (
    msg.sessionId !== expected.sessionId ||
    msg.jobId !== expected.jobId ||
    msg.ownerToken !== expected.ownerToken
  ) {
    return { ok: false, code: "unauthorized-session-or-job" };
  }
  if (msg.sourceUrl !== expected.sourceUrl) {
    return { ok: false, code: "source-url-mismatch" };
  }
  if (msg.type === "chunk" && msg.sequence <= expected.lastSequence) {
    return { ok: false, code: "stale-or-duplicate-sequence" };
  }
  return { ok: true, data: msg };
}
