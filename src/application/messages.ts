import { z } from "zod";
import {
  assetReferenceSchema,
  diagnosticSchema,
  documentChunkSchema,
  documentHeaderSchema,
} from "../document";
import { safeHttpUrl } from "../poc-01/udm";
import {
  CAPTURE_STATES,
  EXPORT_STATES,
  canStartCapture,
  canStartExport,
} from "./job-state";
import type { CaptureState, ExportFormat, SessionState } from "./job-state";

// Provisional message-boundary validation limits (never trust caller-declared byte sizes).
export const MESSAGE_BOUNDS = {
  maxDepth: 64,
  maxNodes: 25_000,
  maxEstimatedBytes: 512 * 1024,
} as const;

// Derived segmented chunk transfer bounds (ADR 076 / ADR 085):
// - Keeps per-segment IPC size at 90 KiB raw (120 KiB base64 <= 128 KiB cap) and
//   MESSAGE_BOUNDS (512 KiB / 25,000 nodes / 64 depth) unchanged.
// - 8 MiB ceiling accommodates 2,000,000-character 3-byte UTF-8 scripts (Telugu,
//   Hindi, CJK ~5.2-6.1 MiB) plus UDM JSON structure and escaping overhead.
export const CHUNK_SEGMENT_BYTES = 90 * 1024;
export const MAX_SEGMENTED_CHUNK_BYTES = 8 * 1024 * 1024;
export const MAX_CHUNK_PARTS = Math.ceil(
  MAX_SEGMENTED_CHUNK_BYTES / CHUNK_SEGMENT_BYTES,
);

export type MessageBounds = {
  maxDepth?: number;
  maxNodes?: number;
  maxEstimatedBytes?: number;
};

export type SenderRole =
  "extension-ui" | "extension-preview" | "content-script" | "processor";

// Trusted runtime metadata supplied by Chrome's MessageSender — never taken from message payload.
export type TrustedSenderContext = {
  extensionId: string;
  role: SenderRole;
  tabId?: number;
  frameId?: number;
  documentId?: string;
  originUrl?: string;
};

// Trusted extension state against which incoming messages are authorized.
export type ExpectedJobContext = {
  extensionId: string;
  sessionId: string;
  sessionState: SessionState;
  jobId?: string;
  documentId?: string;
  captureState?: CaptureState | null;
  sourceTabId?: number;
  sourceFrameId?: number;
  sourceDocumentId?: string;
  sourceUrl?: string;
  lastValidatedSequence?: number;
  lastValidatedDigest?: string;
  lastPersistedSequence?: number;
};

export type MessageErrorCode =
  | "payload-bounds-exceeded"
  | "malformed-message"
  | "unauthorized-extension"
  | "unauthorized-sender-role"
  | "session-mismatch"
  | "session-not-active"
  | "job-mismatch"
  | "document-mismatch"
  | "tab-mismatch"
  | "frame-mismatch"
  | "source-document-mismatch"
  | "source-url-mismatch"
  | "capture-already-active"
  | "capture-not-accepting-chunks"
  | "capture-not-exportable"
  | "incomplete-capture-unacknowledged"
  | "stale-or-conflicting-sequence"
  | "out-of-order-sequence"
  | "invalid-export-outcome";

const idToken = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{2,63}$/u);
const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/u);
const safeUrl = z.string().max(2048).refine(safeHttpUrl, {
  message: "URL must use http or https without credentials",
});
const exportFormatSchema = z.enum(["markdown", "pdf", "docx"]);
const coverageSchema = z.enum(["known-complete", "incomplete", "unknown"]);

const restorationReportSchema = z.strictObject({
  status: z.enum(["restored", "not-needed", "unavailable", "failed"]),
  reason: z.string().min(1).max(128).optional(),
});

const captureProgressSchema = z.strictObject({
  phase: z.enum(CAPTURE_STATES),
  capturedUnits: z.number().int().min(0),
  chunksValidated: z.number().int().min(0),
  chunksPersisted: z.number().int().min(0),
  estimatedTotal: z.number().int().min(0).nullable().optional(),
  elapsedMs: z.number().int().min(0),
  coverage: coverageSchema,
});

export const extensionMessageSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("capture:start"),
    sessionId: idToken,
    jobId: idToken,
    documentId: z.uuid(),
    targetTabId: z.number().int().nonnegative(),
    scope: z.enum(["entire", "main", "selection", "messages"]),
    sourceUrl: safeUrl,
    adapter: z.enum(["chatgpt"]).optional(),
    selectedMessageIndices: z
      .array(z.number().int().positive())
      .max(500)
      .optional(),
  }),
  z.strictObject({
    type: z.literal("capture:status"),
    sessionId: idToken.optional(),
  }),
  z.strictObject({
    type: z.literal("capture:trace"),
    sessionId: idToken.optional(),
    clear: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal("capture:trace-store"),
    sessionId: idToken,
    jobId: idToken,
    documentId: z.uuid(),
    traceJson: z
      .string()
      .min(2)
      .max(72 * 1024),
  }),
  z.strictObject({
    type: z.literal("capture:chunk"),
    sessionId: idToken,
    jobId: idToken,
    documentId: z.uuid(),
    sequence: z.number().int().min(0).max(1_000_000),
    chunk: documentChunkSchema,
    assets: z.array(assetReferenceSchema).max(128).optional(),
    chunkDigest: sha256Hex.optional(),
  }),
  z.strictObject({
    type: z.literal("capture:chunk-part"),
    sessionId: idToken,
    jobId: idToken,
    documentId: z.uuid(),
    sequence: z.number().int().min(0).max(1_000_000),
    partIndex: z
      .number()
      .int()
      .min(0)
      .max(MAX_CHUNK_PARTS - 1),
    totalParts: z.number().int().min(2).max(MAX_CHUNK_PARTS),
    totalBytes: z.number().int().min(1).max(MAX_SEGMENTED_CHUNK_BYTES),
    sha256: sha256Hex,
    base64: z
      .base64()
      .min(4)
      .max(128 * 1024),
  }),
  z.strictObject({
    type: z.literal("capture:asset"),
    sessionId: idToken,
    jobId: idToken,
    documentId: z.uuid(),
    ref: assetReferenceSchema,
    base64: z
      .base64()
      .min(4)
      .max(128 * 1024),
    partIndex: z.number().int().min(0).max(64).optional(),
    totalParts: z.number().int().min(1).max(64).optional(),
  }),
  z.strictObject({
    type: z.literal("document:read"),
    sessionId: idToken,
    documentId: z.uuid(),
    assetId: z.string().min(1).max(128).optional(),
    blockIndex: z.number().int().min(0).max(255).optional(),
  }),
  z.strictObject({
    type: z.literal("capture:chunk-ack"),
    sessionId: idToken,
    jobId: idToken,
    documentId: z.uuid(),
    sequence: z.number().int().min(0).max(1_000_000),
    stage: z.enum(["validated", "persisted"]),
    duplicate: z.boolean(),
  }),
  z.strictObject({
    type: z.literal("capture:progress"),
    sessionId: idToken,
    jobId: idToken,
    documentId: z.uuid(),
    sequence: z.number().int().min(0).max(1_000_000),
    progress: captureProgressSchema,
    traversalPhase: z.enum(["positioning", "extracting"]).optional(),
    tabHidden: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal("capture:cancel"),
    sessionId: idToken,
    jobId: idToken,
    reason: z.enum([
      "user-cancelled",
      "source-navigated",
      "source-closed",
      "timeout",
      "resource-limit",
    ]),
  }),
  z.strictObject({
    type: z.literal("capture:complete"),
    sessionId: idToken,
    jobId: idToken,
    documentId: z.uuid(),
    finalSequence: z.number().int().min(0).max(1_000_000),
    header: documentHeaderSchema,
    diagnostics: z.array(diagnosticSchema).max(500),
    restoration: restorationReportSchema,
  }),
  z.strictObject({
    type: z.literal("capture:fail"),
    sessionId: idToken,
    jobId: idToken,
    code: z.string().regex(/^[a-z0-9-]{2,64}$/u),
    message: z.string().min(1).max(200),
    restoration: restorationReportSchema.optional(),
  }),
  z.strictObject({
    type: z.literal("export:request"),
    sessionId: idToken,
    exportJobId: idToken,
    documentId: z.uuid(),
    format: exportFormatSchema,
    allowIncomplete: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal("export:outcome"),
    sessionId: idToken,
    exportJobId: idToken,
    documentId: z.uuid(),
    format: exportFormatSchema,
    state: z.enum(EXPORT_STATES),
    captureCoverage: coverageSchema,
    fileSavedVerified: z.boolean(),
    diagnosticCodes: z.array(z.string().regex(/^[a-z0-9-]{2,64}$/u)).max(128),
  }),
  z.strictObject({
    type: z.literal("session:end"),
    sessionId: idToken,
    reason: z.enum(["user-close", "expired", "error"]),
  }),
]);

export type ExtensionMessage = z.infer<typeof extensionMessageSchema>;
export type ExtensionMessageType = ExtensionMessage["type"];

const ALLOWED_ROLES: Record<ExtensionMessageType, ReadonlySet<SenderRole>> = {
  "capture:start": new Set(["extension-ui"]),
  "capture:status": new Set(["extension-ui", "extension-preview"]),
  "capture:trace": new Set(["extension-ui"]),
  "capture:trace-store": new Set(["content-script"]),
  "capture:cancel": new Set(["extension-ui"]),
  "export:request": new Set(["extension-ui"]),
  "session:end": new Set(["extension-ui"]),
  "capture:chunk": new Set(["content-script"]),
  "capture:chunk-part": new Set(["content-script"]),
  "capture:asset": new Set(["content-script"]),
  "document:read": new Set(["extension-ui"]),
  "capture:progress": new Set(["content-script"]),
  "capture:complete": new Set(["content-script"]),
  "capture:fail": new Set(["content-script"]),
  "capture:chunk-ack": new Set(["processor"]),
  "export:outcome": new Set(["processor"]),
};

export function isAllowedMessageSender(
  type: ExtensionMessageType,
  role: SenderRole,
): boolean {
  return ALLOWED_ROLES[type].has(role);
}

const ALLOWED_SCHEMA_PATH_SEGMENTS: ReadonlySet<string> = new Set([
  "type",
  "sessionId",
  "jobId",
  "documentId",
  "targetTabId",
  "scope",
  "sourceUrl",
  "adapter",
  "selectedMessageIndices",
  "clear",
  "traceJson",
  "sequence",
  "chunk",
  "assets",
  "chunkDigest",
  "partIndex",
  "totalParts",
  "totalBytes",
  "sha256",
  "base64",
  "ref",
  "assetId",
  "blockIndex",
  "stage",
  "duplicate",
  "progress",
  "phase",
  "capturedUnits",
  "chunksValidated",
  "chunksPersisted",
  "estimatedTotal",
  "elapsedMs",
  "coverage",
  "traversalPhase",
  "tabHidden",
  "reason",
  "finalSequence",
  "header",
  "diagnostics",
  "restoration",
  "code",
  "message",
  "exportJobId",
  "format",
  "allowIncomplete",
  "state",
  "captureCoverage",
  "fileSavedVerified",
  "diagnosticCodes",
  "chunkIndex",
  "blocks",
  "id",
  "role",
  "provenance",
  "sourceId",
  "sourceOrder",
  "sourceTimestamp",
  "children",
  "level",
  "ordered",
  "start",
  "items",
  "value",
  "language",
  "rows",
  "caption",
  "rowSpan",
  "colSpan",
  "isHeader",
  "alt",
  "width",
  "height",
  "mime",
  "bytes",
  "provenanceNote",
  "href",
  "label",
  "marks",
  "math",
  "displayMode",
  "originalLatex",
  "originalMathml",
  "derivedMathml",
  "fallbackAssetId",
  "diagnostic",
  "inertText",
  "widgetKind",
  "snapshotAssetId",
  "dataAssetId",
  "schemaVersion",
  "metadata",
  "title",
  "capturedAt",
  "lang",
  "dir",
  "source",
  "adapterId",
  "safeUrl",
  "stopReason",
  "severity",
  "styles",
  "status",
]);

const ALLOWED_VALIDATION_ISSUE_CODES: ReadonlySet<string> = new Set([
  "invalid_type",
  "too_small",
  "too_big",
  "invalid_format",
  "invalid_value",
  "unrecognized_keys",
  "invalid_union",
  "custom",
  "not_multiple_of",
  "invalid_key",
  "invalid_element",
]);

export type ValidationFailureStage =
  "initial-parse" | "chunk-reassembly" | "storage-invariants";

export type ValidationFailureKind =
  | "json-decode"
  | "schema-validation"
  | "budget-depth"
  | "budget-nodes"
  | "budget-chars"
  | "chunk-digest-mismatch";

/**
 * Produces a strictly privacy-safe, bounded validation diagnostic string using
 * allowlisted message types, allowlisted schema property names + numeric indices,
 * and allowlisted Zod issue codes. Never echoes raw payloads or field values.
 */
export function summarizeValidationFailure(input: {
  stage: ValidationFailureStage;
  rawMessageType?: unknown;
  kind: ValidationFailureKind;
  issues?: readonly { path: readonly PropertyKey[]; code: string }[];
}): string {
  const msgType =
    typeof input.rawMessageType === "string" &&
    Object.prototype.hasOwnProperty.call(ALLOWED_ROLES, input.rawMessageType)
      ? input.rawMessageType
      : "unknown";
  if (input.kind !== "schema-validation") {
    return `${input.stage} ${msgType} ${input.kind}`;
  }
  const first = input.issues?.[0];
  const issueCode =
    first && ALLOWED_VALIDATION_ISSUE_CODES.has(first.code)
      ? first.code
      : "invalid";
  const rawPath = first?.path ?? [];
  const safeSegments: string[] = [];
  for (let i = 0; i < Math.min(rawPath.length, 12); i++) {
    const seg = rawPath[i];
    if (typeof seg === "number" && Number.isInteger(seg) && seg >= 0) {
      safeSegments.push(String(seg));
    } else if (
      typeof seg === "string" &&
      ALLOWED_SCHEMA_PATH_SEGMENTS.has(seg)
    ) {
      safeSegments.push(seg);
    } else {
      safeSegments.push("<unknown>");
    }
  }
  const pathStr = safeSegments.length > 0 ? safeSegments.join(".") : "root";
  const full = `${input.stage} ${msgType} ${pathStr} (${issueCode})`;
  return full.length <= 100
    ? full
    : `${input.stage} ${msgType} ${pathStr.slice(0, Math.max(8, 100 - input.stage.length - msgType.length - issueCode.length - 8))}... (${issueCode})`;
}

export type SequenceClassification =
  | "in-order"
  | "idempotent-retry"
  | "conflicting-or-stale-duplicate"
  | "out-of-order-gap";

export function classifySequence(
  sequence: number,
  lastAcceptedSequence: number,
  incomingDigest?: string,
  lastAcceptedDigest?: string,
): SequenceClassification {
  if (sequence === lastAcceptedSequence + 1) {
    return "in-order";
  }
  if (
    sequence === lastAcceptedSequence &&
    incomingDigest !== undefined &&
    lastAcceptedDigest !== undefined &&
    incomingDigest === lastAcceptedDigest
  ) {
    return "idempotent-retry";
  }
  if (sequence <= lastAcceptedSequence) {
    return "conflicting-or-stale-duplicate";
  }
  return "out-of-order-gap";
}

export function createChunkAck(params: {
  sessionId: string;
  jobId: string;
  documentId: string;
  sequence: number;
  stage: "validated" | "persisted";
  duplicate: boolean;
}): Extract<ExtensionMessage, { type: "capture:chunk-ack" }> {
  return {
    type: "capture:chunk-ack",
    sessionId: params.sessionId,
    jobId: params.jobId,
    documentId: params.documentId,
    sequence: params.sequence,
    stage: params.stage,
    duplicate: params.duplicate,
  };
}

export type MessageBoundsViolation = "depth" | "nodes" | "bytes";

export function diagnoseMessageBoundsViolation(
  raw: unknown,
  bounds?: MessageBounds,
): MessageBoundsViolation | null {
  const maxDepth = bounds?.maxDepth ?? MESSAGE_BOUNDS.maxDepth;
  const maxNodes = bounds?.maxNodes ?? MESSAGE_BOUNDS.maxNodes;
  const maxBytes =
    bounds?.maxEstimatedBytes ?? MESSAGE_BOUNDS.maxEstimatedBytes;
  let nodes = 0;
  let estimatedBytes = 0;
  let violation: MessageBoundsViolation | null = null;

  function visit(value: unknown, depth: number): boolean {
    if (depth > maxDepth) {
      violation = "depth";
      return false;
    }
    if (++nodes > maxNodes) {
      violation = "nodes";
      return false;
    }

    if (typeof value === "string") {
      estimatedBytes += value.length * 2;
      if (estimatedBytes > maxBytes) {
        violation = "bytes";
        return false;
      }
      return true;
    }
    if (
      typeof value === "number" ||
      typeof value === "boolean" ||
      value === null ||
      value === undefined
    ) {
      estimatedBytes += 8;
      if (estimatedBytes > maxBytes) {
        violation = "bytes";
        return false;
      }
      return true;
    }
    if (Array.isArray(value)) {
      estimatedBytes += 16;
      if (estimatedBytes > maxBytes) {
        violation = "bytes";
        return false;
      }
      for (const item of value) {
        if (!visit(item, depth + 1)) return false;
      }
      return true;
    }
    if (typeof value === "object") {
      estimatedBytes += 32;
      if (estimatedBytes > maxBytes) {
        violation = "bytes";
        return false;
      }
      for (const key of Object.keys(value)) {
        estimatedBytes += key.length * 2;
        if (estimatedBytes > maxBytes) {
          violation = "bytes";
          return false;
        }
        const prop = Object.getOwnPropertyDescriptor(value, key)?.value;
        if (!visit(prop, depth + 1)) return false;
      }
      return true;
    }
    violation = "bytes";
    return false;
  }

  visit(raw, 0);
  return violation;
}

export function checkMessageBounds(
  raw: unknown,
  bounds?: MessageBounds,
): boolean {
  return diagnoseMessageBoundsViolation(raw, bounds) === null;
}

export type ValidatedMessageResult =
  | {
      ok: true;
      message: ExtensionMessage;
      sequenceStatus?: SequenceClassification;
    }
  | { ok: false; code: MessageErrorCode; message: string };

function isTruthyPdfClaimInvalid(
  format: ExportFormat,
  state: string,
  fileSavedVerified: boolean,
): boolean {
  if (format !== "pdf") return false;
  if (state === "completed" || state === "warnings") return true;
  if (state === "print-required" && fileSavedVerified) return true;
  return false;
}

export function validateExtensionMessage(
  raw: unknown,
  sender: TrustedSenderContext,
  expected: ExpectedJobContext,
  bounds?: MessageBounds,
): ValidatedMessageResult {
  if (!checkMessageBounds(raw, bounds)) {
    return {
      ok: false,
      code: "payload-bounds-exceeded",
      message: "Message exceeds bounded structural or size limits.",
    };
  }

  const parsed = extensionMessageSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      code: "malformed-message",
      message: "Message failed strict schema validation.",
    };
  }
  const msg = parsed.data;

  if (sender.extensionId !== expected.extensionId) {
    return {
      ok: false,
      code: "unauthorized-extension",
      message: "Sender extension identity does not match.",
    };
  }

  if (!isAllowedMessageSender(msg.type, sender.role)) {
    return {
      ok: false,
      code: "unauthorized-sender-role",
      message: `Sender role ${sender.role} is not authorized for ${msg.type}.`,
    };
  }

  if (msg.type === "capture:status" || msg.type === "capture:trace") {
    if (msg.sessionId !== undefined && msg.sessionId !== expected.sessionId) {
      return {
        ok: false,
        code: "session-mismatch",
        message: "Message sessionId does not match expected active session.",
      };
    }
    return { ok: true, message: msg };
  }

  if (msg.sessionId !== expected.sessionId) {
    return {
      ok: false,
      code: "session-mismatch",
      message: "Message sessionId does not match expected active session.",
    };
  }

  if (msg.type !== "session:end" && expected.sessionState !== "active") {
    return {
      ok: false,
      code: "session-not-active",
      message: `Session is ${expected.sessionState} and cannot accept ${msg.type}.`,
    };
  }

  if (sender.role === "content-script") {
    const expectedFrame = expected.sourceFrameId ?? 0;
    if (
      expected.sourceTabId !== undefined &&
      sender.tabId !== expected.sourceTabId
    ) {
      return {
        ok: false,
        code: "tab-mismatch",
        message: "Content-script sender tab does not match bound source tab.",
      };
    }
    if (sender.frameId !== expectedFrame) {
      return {
        ok: false,
        code: "frame-mismatch",
        message:
          "Content-script sender frame does not match expected top frame.",
      };
    }
    if (
      expected.sourceDocumentId !== undefined &&
      sender.documentId !== expected.sourceDocumentId
    ) {
      return {
        ok: false,
        code: "source-document-mismatch",
        message:
          "Content-script sender document identity does not match bound source.",
      };
    }
    if (
      expected.sourceUrl !== undefined &&
      sender.originUrl !== expected.sourceUrl
    ) {
      return {
        ok: false,
        code: "source-url-mismatch",
        message: "Content-script sender URL does not match bound source URL.",
      };
    }
  }

  if (msg.type === "capture:start") {
    const startCheck = canStartCapture(
      expected.sessionState,
      expected.captureState ?? null,
    );
    if (!startCheck.ok) {
      return {
        ok: false,
        code:
          startCheck.code === "capture-already-active"
            ? "capture-already-active"
            : "session-not-active",
        message: startCheck.message,
      };
    }
    return { ok: true, message: msg };
  }

  if (
    "jobId" in msg &&
    expected.jobId !== undefined &&
    msg.jobId !== expected.jobId
  ) {
    return {
      ok: false,
      code: "job-mismatch",
      message: "Message jobId does not match expected job.",
    };
  }

  if (
    "documentId" in msg &&
    expected.documentId !== undefined &&
    msg.documentId !== expected.documentId
  ) {
    return {
      ok: false,
      code: "document-mismatch",
      message: "Message documentId does not match expected document.",
    };
  }

  if (msg.type === "capture:chunk" || msg.type === "capture:chunk-part") {
    if (
      expected.captureState !== undefined &&
      expected.captureState !== "capturing" &&
      expected.captureState !== "waiting"
    ) {
      return {
        ok: false,
        code: "capture-not-accepting-chunks",
        message: `Capture in state ${String(expected.captureState)} cannot accept chunks.`,
      };
    }

    const lastSeq = expected.lastValidatedSequence ?? -1;
    const seqStatus = classifySequence(
      msg.sequence,
      lastSeq,
      msg.type === "capture:chunk" ? msg.chunkDigest : undefined,
      expected.lastValidatedDigest,
    );
    if (seqStatus === "conflicting-or-stale-duplicate") {
      return {
        ok: false,
        code: "stale-or-conflicting-sequence",
        message: "Chunk sequence is stale or conflicts with accepted payload.",
      };
    }
    if (seqStatus === "out-of-order-gap") {
      return {
        ok: false,
        code: "out-of-order-sequence",
        message: "Chunk sequence arrived out of order.",
      };
    }
    return { ok: true, message: msg, sequenceStatus: seqStatus };
  }

  if (msg.type === "capture:progress") {
    if (
      expected.captureState !== undefined &&
      expected.captureState !== "capturing" &&
      expected.captureState !== "waiting"
    ) {
      return {
        ok: false,
        code: "capture-not-accepting-chunks",
        message: `Capture in state ${String(expected.captureState)} cannot accept progress heartbeats.`,
      };
    }
    return { ok: true, message: msg };
  }

  if (msg.type === "capture:trace-store") {
    if (
      expected.captureState !== undefined &&
      expected.captureState !== "capturing" &&
      expected.captureState !== "waiting" &&
      expected.captureState !== "validating"
    ) {
      return {
        ok: false,
        code: "capture-not-accepting-chunks",
        message: `Capture in state ${String(expected.captureState)} cannot accept diagnostic trace.`,
      };
    }
    return { ok: true, message: msg };
  }

  if (msg.type === "capture:complete") {
    if (
      expected.captureState !== undefined &&
      expected.captureState !== "capturing" &&
      expected.captureState !== "validating"
    ) {
      return {
        ok: false,
        code: "capture-not-accepting-chunks",
        message: `Capture in state ${String(expected.captureState)} cannot accept completion.`,
      };
    }
    if (msg.header.id !== msg.documentId) {
      return {
        ok: false,
        code: "document-mismatch",
        message: "Completion header document id does not match message.",
      };
    }
    return { ok: true, message: msg };
  }

  if (msg.type === "export:request") {
    if (expected.captureState) {
      const exportCheck = canStartExport(
        expected.sessionState,
        expected.captureState,
        Boolean(msg.allowIncomplete),
      );
      if (!exportCheck.ok) {
        return {
          ok: false,
          code:
            exportCheck.code === "incomplete-capture-unacknowledged"
              ? "incomplete-capture-unacknowledged"
              : exportCheck.code === "session-not-active"
                ? "session-not-active"
                : "capture-not-exportable",
          message: exportCheck.message,
        };
      }
    }
    return { ok: true, message: msg };
  }

  if (msg.type === "export:outcome") {
    if (isTruthyPdfClaimInvalid(msg.format, msg.state, msg.fileSavedVerified)) {
      return {
        ok: false,
        code: "invalid-export-outcome",
        message:
          "PDF export cannot claim completed/warnings or verified file save from print dialog.",
      };
    }
    return { ok: true, message: msg };
  }

  return { ok: true, message: msg };
}
