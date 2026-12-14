import { describe, expect, it } from "vitest";
import {
  extensionMessageSchema,
  validateExtensionMessage,
  type ExpectedJobContext,
  type TrustedSenderContext,
} from "../../src/application/messages";

const CONTENT_SENDER: TrustedSenderContext = {
  extensionId: "ext-id-1",
  role: "content-script",
  tabId: 42,
  frameId: 0,
  documentId: "doc-bound-1",
  originUrl: "https://chatgpt.com",
};

const UI_SENDER: TrustedSenderContext = {
  extensionId: "ext-id-1",
  role: "extension-ui",
};

const ACTIVE_EXPECTED: ExpectedJobContext = {
  extensionId: "ext-id-1",
  sessionId: "sess-diag-1",
  sessionState: "active",
  jobId: "job-diag-1",
  documentId: "11111111-1111-4111-8111-111111111111",
  captureState: "capturing",
  sourceTabId: 42,
  sourceFrameId: 0,
  sourceDocumentId: "doc-bound-1",
  sourceUrl: "https://chatgpt.com",
};

describe("capture:progress strict schema & silent-termination lifecycle contracts", () => {
  it("accepts a valid capture:progress message and rejects removed temporary liveDiag fields", () => {
    const valid = extensionMessageSchema.safeParse({
      type: "capture:progress",
      sessionId: "sess-diag-1",
      jobId: "job-diag-1",
      documentId: "11111111-1111-4111-8111-111111111111",
      sequence: 1,
      progress: {
        phase: "capturing",
        capturedUnits: 2,
        chunksValidated: 2,
        chunksPersisted: 1,
        estimatedTotal: null,
        elapsedMs: 12_340,
        coverage: "unknown",
      },
      traversalPhase: "extracting",
      tabHidden: false,
    });
    expect(valid.success).toBe(true);

    const withRemovedTempDiag = extensionMessageSchema.safeParse({
      type: "capture:progress",
      sessionId: "sess-diag-1",
      jobId: "job-diag-1",
      documentId: "11111111-1111-4111-8111-111111111111",
      sequence: 2,
      progress: {
        phase: "capturing",
        capturedUnits: 2,
        chunksValidated: 2,
        chunksPersisted: 1,
        estimatedTotal: null,
        elapsedMs: 12_500,
        coverage: "unknown",
      },
      liveDiag: { phase: "extracting" },
    });
    expect(withRemovedTempDiag.success).toBe(false);
  });

  it("accepts authorized capture:fail after non-cancellation rejection while preserving intentional cancel", () => {
    const failRes = validateExtensionMessage(
      {
        type: "capture:fail",
        sessionId: "sess-diag-1",
        jobId: "job-diag-1",
        code: "source-url-mismatch",
        message:
          "Capture stopped after background worker rejected progress or data (source-url-mismatch).",
      },
      CONTENT_SENDER,
      ACTIVE_EXPECTED,
    );
    expect(failRes.ok).toBe(true);

    const cancelRes = validateExtensionMessage(
      {
        type: "capture:cancel",
        sessionId: "sess-diag-1",
        jobId: "job-diag-1",
        reason: "user-cancelled",
      },
      UI_SENDER,
      ACTIVE_EXPECTED,
    );
    expect(cancelRes.ok).toBe(true);
  });

  it("isolates malformed, unauthorized, wrong-tab, and stale-session messages from active capture", () => {
    // Wrong tabId content script rejected
    const wrongTab = validateExtensionMessage(
      {
        type: "capture:fail",
        sessionId: "sess-diag-1",
        jobId: "job-diag-1",
        code: "sw-rejected",
        message: "Attempt from another tab.",
      },
      { ...CONTENT_SENDER, tabId: 999 },
      ACTIVE_EXPECTED,
    );
    expect(wrongTab.ok).toBe(false);

    // Wrong sender role (extension-ui cannot spoof content-script capture:fail)
    const wrongRole = validateExtensionMessage(
      {
        type: "capture:fail",
        sessionId: "sess-diag-1",
        jobId: "job-diag-1",
        code: "sw-rejected",
        message: "Attempt from wrong role.",
      },
      UI_SENDER,
      ACTIVE_EXPECTED,
    );
    expect(wrongRole.ok).toBe(false);

    // Stale/ended session rejects duplicate terminal notifications
    const duplicateOnEnded = validateExtensionMessage(
      {
        type: "capture:fail",
        sessionId: "sess-diag-1",
        jobId: "job-diag-1",
        code: "sw-rejected",
        message: "Duplicate terminal fail.",
      },
      CONTENT_SENDER,
      { ...ACTIVE_EXPECTED, sessionState: "closed", captureState: "failed" },
    );
    expect(duplicateOnEnded.ok).toBe(false);

    // Malformed capture:progress rejected without weakening schema
    const malformedProgress = validateExtensionMessage(
      {
        type: "capture:progress",
        sessionId: "sess-diag-1",
        jobId: "job-diag-1",
        documentId: "11111111-1111-4111-8111-111111111111",
        sequence: 1,
        progress: {
          phase: "capturing",
          capturedUnits: 2,
          chunksValidated: 2,
          chunksPersisted: 1,
          elapsedMs: 1000,
          coverage: "unknown",
        },
        leakedText: "nope",
      },
      CONTENT_SENDER,
      ACTIVE_EXPECTED,
    );
    expect(malformedProgress.ok).toBe(false);
  });
});
