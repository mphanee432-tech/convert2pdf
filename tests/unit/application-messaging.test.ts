import { expect, test } from "vitest";
import {
  canStartCapture,
  canStartExport,
  createChunkAck,
  isCaptureSnapshotImmutable,
  transitionCaptureState,
  transitionExportState,
  transitionSessionState,
  validateExtensionMessage,
} from "../../src/application";
import type {
  ExpectedJobContext,
  TrustedSenderContext,
} from "../../src/application";
import { UDM_SCHEMA_VERSION } from "../../src/document";
import { senderContext } from "../../src/infrastructure/chrome/foundation";

const DOC_ID = "123e4567-e89b-42d3-a456-426614174200";
const EXT_ID = "ext-prod-foundation";
const DIGEST_0 = "a".repeat(64);
const DIGEST_1 = "b".repeat(64);

const baseExpected: ExpectedJobContext = {
  extensionId: EXT_ID,
  sessionId: "sess-001",
  sessionState: "active",
  jobId: "job-001",
  documentId: DOC_ID,
  captureState: "capturing",
  sourceTabId: 42,
  sourceFrameId: 0,
  sourceDocumentId: "chrome-doc-42",
  sourceUrl: "https://example.org/chat/1",
  lastValidatedSequence: 0,
  lastValidatedDigest: DIGEST_0,
};

const contentSender: TrustedSenderContext = {
  extensionId: EXT_ID,
  role: "content-script",
  tabId: 42,
  frameId: 0,
  documentId: "chrome-doc-42",
  originUrl: "https://example.org/chat/1",
};

const uiSender: TrustedSenderContext = {
  extensionId: EXT_ID,
  role: "extension-ui",
};

const processorSender: TrustedSenderContext = {
  extensionId: EXT_ID,
  role: "processor",
};

test("recognizes the native popup without tab-scoped Chrome sender metadata", () => {
  const origin = "chrome-extension://" + EXT_ID;
  const popup = { id: EXT_ID, url: origin + "/popup.html", origin };
  expect(senderContext(popup, EXT_ID)).toEqual(uiSender);
  expect(
    senderContext({ ...popup, url: origin + "/conversation.html" }, EXT_ID),
  ).toBeUndefined();
  expect(
    senderContext({ ...popup, origin: "https://example.org" }, EXT_ID),
  ).toBeUndefined();
  expect(senderContext({ ...popup, frameId: 0 }, EXT_ID)).toBeUndefined();
});

function makeChunkMessage(sequence: number, chunkDigest = DIGEST_1) {
  return {
    type: "capture:chunk" as const,
    sessionId: "sess-001",
    jobId: "job-001",
    documentId: DOC_ID,
    sequence,
    chunkDigest,
    chunk: {
      chunkIndex: sequence,
      blocks: [
        {
          id: `b-${sequence}`,
          provenance: { sourceOrder: sequence },
          type: "paragraph" as const,
          children: [{ type: "text" as const, value: `Chunk ${sequence}` }],
        },
      ],
    },
  };
}

test("limits snapshot reads to the UI and binary ingress to the bound source", () => {
  const read = {
    type: "document:read",
    sessionId: baseExpected.sessionId,
    documentId: DOC_ID,
    blockIndex: 255,
  };
  expect(validateExtensionMessage(read, uiSender, baseExpected).ok).toBe(true);
  expect(
    validateExtensionMessage(read, contentSender, baseExpected),
  ).toMatchObject({
    ok: false,
    code: "unauthorized-sender-role",
  });
  expect(
    validateExtensionMessage(
      { ...read, blockIndex: 256 },
      uiSender,
      baseExpected,
    ),
  ).toMatchObject({
    ok: false,
    code: "malformed-message",
  });

  const asset = {
    type: "capture:asset",
    sessionId: baseExpected.sessionId,
    jobId: baseExpected.jobId,
    documentId: DOC_ID,
    ref: { id: "pixel", kind: "raster", mime: "image/png", bytes: 3 },
    base64: "AAAA",
  };
  expect(validateExtensionMessage(asset, contentSender, baseExpected).ok).toBe(
    true,
  );
  expect(
    validateExtensionMessage(
      asset,
      { ...contentSender, documentId: "another-document" },
      baseExpected,
    ),
  ).toMatchObject({
    ok: false,
    code: "source-document-mismatch",
  });
  expect(
    validateExtensionMessage(
      { ...asset, base64: "AAAA".repeat(32_769) },
      contentSender,
      baseExpected,
    ),
  ).toMatchObject({
    ok: false,
    code: "malformed-message",
  });
});

test("enforces legal capture, export, and session transitions, terminal locks, and cancellation finality", () => {
  expect(transitionCaptureState("created", "capturing")).toEqual({
    ok: true,
    state: "capturing",
    idempotent: false,
  });
  expect(transitionCaptureState("capturing", "capturing")).toEqual({
    ok: true,
    state: "capturing",
    idempotent: true,
  });
  expect(transitionCaptureState("capturing", "validating").ok).toBe(true);
  expect(transitionCaptureState("validating", "ready").ok).toBe(true);

  // Cancellation followed by stale completion is rejected.
  const staleComplete = transitionCaptureState("cancelled", "ready");
  expect(staleComplete.ok).toBe(false);
  if (!staleComplete.ok) {
    expect(staleComplete.code).toBe("stale-after-cancellation");
  }

  // Ready snapshot is immutable and cannot be mutated or re-entered.
  expect(isCaptureSnapshotImmutable("ready")).toBe(true);
  const mutateReady = transitionCaptureState("ready", "capturing");
  expect(mutateReady.ok).toBe(false);
  if (!mutateReady.ok) {
    expect(mutateReady.code).toBe("snapshot-immutable");
  }

  // One active capture at a time.
  expect(canStartCapture("active", "capturing").ok).toBe(false);
  expect(canStartCapture("active", "ready").ok).toBe(true);
  expect(canStartCapture("closing", null).ok).toBe(false);

  // Incomplete capture export requires explicit acknowledgment; PDF cannot claim completed.
  expect(canStartExport("active", "incomplete", false).ok).toBe(false);
  expect(canStartExport("active", "incomplete", true).ok).toBe(true);
  expect(canStartExport("active", "cancelled", true).ok).toBe(false);

  const badPdf = transitionExportState("running", "completed", "pdf");
  expect(badPdf.ok).toBe(false);
  if (!badPdf.ok) {
    expect(badPdf.code).toBe("pdf-requires-print-outcome");
  }
  expect(transitionExportState("running", "print-required", "pdf")).toEqual({
    ok: true,
    state: "print-required",
    idempotent: false,
  });

  // Session terminal states cannot reopen.
  expect(transitionSessionState("active", "closing").ok).toBe(true);
  expect(transitionSessionState("closing", "closed").ok).toBe(true);
  expect(transitionSessionState("closed", "active").ok).toBe(false);
  expect(transitionSessionState("expired", "active").ok).toBe(false);
});

test("validates legitimate commands and rejects unknown commands, extra fields, and oversized/hostile payloads", () => {
  const validChunk = validateExtensionMessage(
    makeChunkMessage(1),
    contentSender,
    baseExpected,
  );
  expect(validChunk.ok).toBe(true);
  if (validChunk.ok) {
    expect(validChunk.sequenceStatus).toBe("in-order");
  }

  // Unknown command rejected.
  const unknownCmd = validateExtensionMessage(
    { type: "exec:script", sessionId: "sess-001" },
    uiSender,
    baseExpected,
  );
  expect(unknownCmd.ok).toBe(false);
  if (!unknownCmd.ok) expect(unknownCmd.code).toBe("malformed-message");

  // Unexpected extra property rejected (strictObject) — including spoofed sender fields.
  const extraField = validateExtensionMessage(
    { ...makeChunkMessage(1), senderTabId: 999, payloadBytes: 10 },
    contentSender,
    baseExpected,
  );
  expect(extraField.ok).toBe(false);
  if (!extraField.ok) expect(extraField.code).toBe("malformed-message");

  // Oversized payload rejected by actual measurement (never trusting caller declarations).
  const oversized = validateExtensionMessage(
    {
      ...makeChunkMessage(1),
      chunk: {
        chunkIndex: 1,
        blocks: [
          {
            id: "b-huge",
            provenance: { sourceOrder: 1 },
            type: "paragraph",
            children: [{ type: "text", value: "x".repeat(5000) }],
          },
        ],
      },
    },
    contentSender,
    baseExpected,
    { maxEstimatedBytes: 2048 },
  );
  expect(oversized.ok).toBe(false);
  if (!oversized.ok) {
    expect(oversized.code).toBe("payload-bounds-exceeded");
    expect(oversized.message).not.toContain("xxxx");
  }

  // Hostile javascript: URL rejected without echoing payload.
  const hostile = validateExtensionMessage(
    {
      type: "capture:start",
      sessionId: "sess-001",
      jobId: "job-002",
      documentId: DOC_ID,
      targetTabId: 42,
      scope: "messages",
      sourceUrl: "javascript:alert(document.cookie)",
    },
    uiSender,
    { ...baseExpected, captureState: null },
  );
  expect(hostile.ok).toBe(false);
  if (!hostile.ok) {
    expect(hostile.code).toBe("malformed-message");
    expect(hostile.message).not.toContain("document.cookie");
  }
});

test("enforces trusted sender role, extension ID, tab, frame, document, session, and job authorization", () => {
  // Content script attempting UI-only privileged command is rejected.
  const escalated = validateExtensionMessage(
    {
      type: "export:request",
      sessionId: "sess-001",
      exportJobId: "exp-001",
      documentId: DOC_ID,
      format: "markdown",
    },
    contentSender,
    { ...baseExpected, captureState: "ready" },
  );
  expect(escalated.ok).toBe(false);
  if (!escalated.ok) expect(escalated.code).toBe("unauthorized-sender-role");

  // Spoofed extension ID rejected.
  const wrongExt = validateExtensionMessage(
    makeChunkMessage(1),
    { ...contentSender, extensionId: "evil-ext" },
    baseExpected,
  );
  expect(wrongExt.ok).toBe(false);
  if (!wrongExt.ok) expect(wrongExt.code).toBe("unauthorized-extension");

  // Wrong tab / subframe / document / URL / session / job rejected.
  const wrongTab = validateExtensionMessage(
    makeChunkMessage(1),
    { ...contentSender, tabId: 99 },
    baseExpected,
  );
  expect(wrongTab.ok).toBe(false);
  if (!wrongTab.ok) expect(wrongTab.code).toBe("tab-mismatch");

  const subframe = validateExtensionMessage(
    makeChunkMessage(1),
    { ...contentSender, frameId: 2 },
    baseExpected,
  );
  expect(subframe.ok).toBe(false);
  if (!subframe.ok) expect(subframe.code).toBe("frame-mismatch");

  const wrongDoc = validateExtensionMessage(
    makeChunkMessage(1),
    { ...contentSender, documentId: "chrome-doc-stale" },
    baseExpected,
  );
  expect(wrongDoc.ok).toBe(false);
  if (!wrongDoc.ok) expect(wrongDoc.code).toBe("source-document-mismatch");

  const wrongUrl = validateExtensionMessage(
    makeChunkMessage(1),
    { ...contentSender, originUrl: "https://example.org/chat/other" },
    baseExpected,
  );
  expect(wrongUrl.ok).toBe(false);
  if (!wrongUrl.ok) expect(wrongUrl.code).toBe("source-url-mismatch");

  const wrongSession = validateExtensionMessage(
    { ...makeChunkMessage(1), sessionId: "sess-other" },
    contentSender,
    baseExpected,
  );
  expect(wrongSession.ok).toBe(false);
  if (!wrongSession.ok) expect(wrongSession.code).toBe("session-mismatch");

  const wrongJob = validateExtensionMessage(
    { ...makeChunkMessage(1), jobId: "job-other" },
    contentSender,
    baseExpected,
  );
  expect(wrongJob.ok).toBe(false);
  if (!wrongJob.ok) expect(wrongJob.code).toBe("job-mismatch");
});

test("distinguishes idempotent retries, conflicting duplicates, out-of-order gaps, and validated vs persisted acks", () => {
  // Valid idempotent retry with matching digest.
  const retry = validateExtensionMessage(
    makeChunkMessage(0, DIGEST_0),
    contentSender,
    baseExpected,
  );
  expect(retry.ok).toBe(true);
  if (retry.ok) expect(retry.sequenceStatus).toBe("idempotent-retry");

  // Conflicting duplicate payload at same sequence rejected.
  const conflict = validateExtensionMessage(
    makeChunkMessage(0, DIGEST_1),
    contentSender,
    baseExpected,
  );
  expect(conflict.ok).toBe(false);
  if (!conflict.ok) expect(conflict.code).toBe("stale-or-conflicting-sequence");

  // Out-of-order gap rejected.
  const gap = validateExtensionMessage(
    makeChunkMessage(3, DIGEST_1),
    contentSender,
    baseExpected,
  );
  expect(gap.ok).toBe(false);
  if (!gap.ok) expect(gap.code).toBe("out-of-order-sequence");

  // Acknowledgment explicitly separates validation from durable persistence.
  const validatedAck = createChunkAck({
    sessionId: "sess-001",
    jobId: "job-001",
    documentId: DOC_ID,
    sequence: 1,
    stage: "validated",
    duplicate: false,
  });
  const persistedAck = createChunkAck({
    sessionId: "sess-001",
    jobId: "job-001",
    documentId: DOC_ID,
    sequence: 1,
    stage: "persisted",
    duplicate: false,
  });
  expect(
    validateExtensionMessage(validatedAck, processorSender, baseExpected).ok,
  ).toBe(true);
  expect(
    validateExtensionMessage(persistedAck, processorSender, baseExpected).ok,
  ).toBe(true);
  expect(validatedAck.stage).not.toBe(persistedAck.stage);
});

test("rejects stale completion after cancellation and enforces truthful PDF print-required export outcomes", () => {
  const staleCompletion = validateExtensionMessage(
    {
      type: "capture:complete",
      sessionId: "sess-001",
      jobId: "job-001",
      documentId: DOC_ID,
      finalSequence: 1,
      header: {
        schemaVersion: UDM_SCHEMA_VERSION,
        id: DOC_ID,
        metadata: {
          title: "Synthetic Chat",
          capturedAt: "2026-12-04T12:00:00.000Z",
        },
        source: {
          adapterId: "chatgpt",
          scope: "messages",
        },
        coverage: "known-complete",
        stopReason: "edges",
      },
      diagnostics: [],
      restoration: { status: "restored" },
    },
    contentSender,
    { ...baseExpected, captureState: "cancelled" },
  );
  expect(staleCompletion.ok).toBe(false);
  if (!staleCompletion.ok) {
    expect(staleCompletion.code).toBe("capture-not-accepting-chunks");
  }

  // Truthful PDF print-required outcome (fileSavedVerified: false) accepted.
  const validPdfOutcome = validateExtensionMessage(
    {
      type: "export:outcome",
      sessionId: "sess-001",
      exportJobId: "exp-pdf-1",
      documentId: DOC_ID,
      format: "pdf",
      state: "print-required",
      captureCoverage: "incomplete",
      fileSavedVerified: false,
      diagnosticCodes: ["incomplete-capture"],
    },
    processorSender,
    { ...baseExpected, captureState: "incomplete" },
  );
  expect(validPdfOutcome.ok).toBe(true);

  // Dishonest PDF outcome claiming verified file save rejected.
  const dishonestPdfOutcome = validateExtensionMessage(
    {
      type: "export:outcome",
      sessionId: "sess-001",
      exportJobId: "exp-pdf-2",
      documentId: DOC_ID,
      format: "pdf",
      state: "print-required",
      captureCoverage: "known-complete",
      fileSavedVerified: true,
      diagnosticCodes: [],
    },
    processorSender,
    { ...baseExpected, captureState: "ready" },
  );
  expect(dishonestPdfOutcome.ok).toBe(false);
  if (!dishonestPdfOutcome.ok) {
    expect(dishonestPdfOutcome.code).toBe("invalid-export-outcome");
  }
});

test("M2-08D-FIX: validates active capture:progress heartbeats and rejects stale, unauthorized, or terminal heartbeats", () => {
  const heartbeat = {
    type: "capture:progress" as const,
    sessionId: "sess-001",
    jobId: "job-001",
    documentId: DOC_ID,
    sequence: 0,
    progress: {
      phase: "capturing" as const,
      capturedUnits: 4,
      chunksValidated: 4,
      chunksPersisted: 2,
      estimatedTotal: null,
      elapsedMs: 10_000,
      coverage: "unknown" as const,
    },
    traversalPhase: "positioning" as const,
    tabHidden: true,
  };

  const valid = validateExtensionMessage(
    heartbeat,
    contentSender,
    baseExpected,
  );
  expect(valid.ok).toBe(true);

  const wrongRole = validateExtensionMessage(heartbeat, uiSender, baseExpected);
  expect(wrongRole.ok).toBe(false);
  if (!wrongRole.ok) expect(wrongRole.code).toBe("unauthorized-sender-role");

  const wrongTab = validateExtensionMessage(
    heartbeat,
    { ...contentSender, tabId: 999 },
    baseExpected,
  );
  expect(wrongTab.ok).toBe(false);
  if (!wrongTab.ok) expect(wrongTab.code).toBe("tab-mismatch");

  for (const terminalState of [
    "ready",
    "incomplete",
    "failed",
    "cancelled",
  ] as const) {
    const terminal = validateExtensionMessage(heartbeat, contentSender, {
      ...baseExpected,
      captureState: terminalState,
    });
    expect(terminal.ok).toBe(false);
    if (!terminal.ok)
      expect(terminal.code).toBe("capture-not-accepting-chunks");
  }
});

test("M2-08D-LIVE-DIAG: validates bounded capture:trace-store and capture:trace role, state, and size rules", () => {
  const storeMsg = {
    type: "capture:trace-store" as const,
    sessionId: "sess-001",
    jobId: "job-001",
    documentId: DOC_ID,
    traceJson: JSON.stringify({
      header: { buildId: "M2-08D-LIVE-DIAG" },
      events: [],
      summary: { stopReason: "window-gap" },
    }),
  };
  expect(
    validateExtensionMessage(storeMsg, contentSender, baseExpected).ok,
  ).toBe(true);

  const storeWrongRole = validateExtensionMessage(
    storeMsg,
    uiSender,
    baseExpected,
  );
  expect(storeWrongRole.ok).toBe(false);
  if (!storeWrongRole.ok)
    expect(storeWrongRole.code).toBe("unauthorized-sender-role");

  const storeOversized = validateExtensionMessage(
    { ...storeMsg, traceJson: "x".repeat(72 * 1024 + 1) },
    contentSender,
    baseExpected,
  );
  expect(storeOversized.ok).toBe(false);
  if (!storeOversized.ok) expect(storeOversized.code).toBe("malformed-message");

  for (const terminalState of ["ready", "failed", "cancelled"] as const) {
    const terminal = validateExtensionMessage(storeMsg, contentSender, {
      ...baseExpected,
      captureState: terminalState,
    });
    expect(terminal.ok).toBe(false);
    if (!terminal.ok)
      expect(terminal.code).toBe("capture-not-accepting-chunks");
  }

  const readMsg = { type: "capture:trace" as const, clear: true };
  expect(validateExtensionMessage(readMsg, uiSender, baseExpected).ok).toBe(
    true,
  );

  const readWrongRole = validateExtensionMessage(
    readMsg,
    contentSender,
    baseExpected,
  );
  expect(readWrongRole.ok).toBe(false);
  if (!readWrongRole.ok)
    expect(readWrongRole.code).toBe("unauthorized-sender-role");
});

test("M4-01: restricts extension-preview sender role strictly to read-only capture:status", () => {
  const previewSender = {
    extensionId: EXT_ID,
    role: "extension-preview" as const,
  };
  expect(
    validateExtensionMessage(
      { type: "capture:status", sessionId: "sess-001" },
      previewSender,
      baseExpected,
    ).ok,
  ).toBe(true);

  for (const forbidden of [
    {
      type: "session:end" as const,
      sessionId: "sess-001",
      reason: "user-close" as const,
    },
    {
      type: "capture:cancel" as const,
      sessionId: "sess-001",
      jobId: "job-001",
      reason: "user-cancelled" as const,
    },
    { type: "capture:trace" as const, clear: true },
  ]) {
    const res = validateExtensionMessage(
      forbidden,
      previewSender,
      baseExpected,
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("unauthorized-sender-role");
  }
});

test("M4-01A (R11): senderContext authorizes top-level print-preview.html with frameId 0 or undefined and rejects subframes, sandboxed origins, and other pages", () => {
  const origin = `chrome-extension://${EXT_ID}`;
  const previewUrl = `${origin}/print-preview.html?sessionId=s1&documentId=${DOC_ID}&jobId=j1`;

  // Top-level extension tab with frameId: 0
  expect(
    senderContext({ id: EXT_ID, url: previewUrl, origin, frameId: 0 }, EXT_ID),
  ).toEqual({ extensionId: EXT_ID, role: "extension-preview" });

  // Extension view where Chrome omits frameId (undefined)
  expect(
    senderContext({ id: EXT_ID, url: previewUrl, origin }, EXT_ID),
  ).toEqual({ extensionId: EXT_ID, role: "extension-preview" });

  // Extension view where Chrome omits sender.origin but provides trusted id and extension URL
  expect(
    senderContext({ id: EXT_ID, url: previewUrl, frameId: 0 }, EXT_ID),
  ).toEqual({ extensionId: EXT_ID, role: "extension-preview" });

  // Subframe (frameId > 0) MUST be rejected
  expect(
    senderContext({ id: EXT_ID, url: previewUrl, origin, frameId: 2 }, EXT_ID),
  ).toBeUndefined();

  // Sandboxed / opaque origin MUST be rejected
  expect(
    senderContext(
      { id: EXT_ID, url: previewUrl, origin: "null", frameId: 0 },
      EXT_ID,
    ),
  ).toBeUndefined();

  // Other extension page or foreign extension ID MUST be rejected
  expect(
    senderContext(
      { id: EXT_ID, url: `${origin}/other.html`, origin, frameId: 0 },
      EXT_ID,
    ),
  ).toBeUndefined();
  expect(
    senderContext(
      { id: "other-ext", url: previewUrl, origin, frameId: 0 },
      EXT_ID,
    ),
  ).toBeUndefined();
});
