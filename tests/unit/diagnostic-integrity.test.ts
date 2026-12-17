import { describe, expect, it } from "vitest";
import {
  checkMessageBounds,
  extensionMessageSchema,
  MESSAGE_BOUNDS,
} from "../../src/application/messages";
import {
  boundDiagnostics,
  classifyDiagnosticCategory,
  createBoundedDiagnosticCollector,
  createDocumentReader,
  evaluateStrictModePolicy,
  MAX_RETAINED_DIAGNOSTICS,
  MAX_STATUS_DIAGNOSTICS,
  MAX_TRACKED_BLOCK_IDS_PER_DIAGNOSTIC,
  StrictModeBlockedError,
  UDM_SCHEMA_VERSION,
  type Diagnostic,
  type DocumentSnapshot,
} from "../../src/document";
import { serializeDocumentToMarkdown } from "../../src/exporters/markdown";
import { reconstructDocumentToPrintHtml } from "../../src/exporters/pdf";

function makeSnapshot(
  diagnostics: Diagnostic[],
  coverage: "known-complete" | "incomplete" | "unknown" = "known-complete",
): DocumentSnapshot {
  return {
    header: {
      schemaVersion: UDM_SCHEMA_VERSION,
      id: "22222222-2222-4222-8222-222222222222",
      metadata: {
        title: "ADR 084 Diagnostic Integrity Test",
        capturedAt: "2026-12-17T00:00:00.000Z",
      },
      source: {
        adapterId: "chatgpt",
        safeUrl: "https://chatgpt.com/c/test-adr-084",
        scope: "entire",
      },
      coverage,
      stopReason: "complete",
    },
    blocks: [
      {
        id: "m1",
        type: "conversation-message",
        role: "assistant",
        provenance: { sourceOrder: 0 },
        children: [
          {
            id: "p1",
            type: "paragraph",
            provenance: { sourceOrder: 1 },
            children: [{ type: "text", value: "Verified body text." }],
          },
        ],
      },
    ],
    assets: [],
    diagnostics,
  };
}

function makeDistinctInformational(count: number): Diagnostic[] {
  return Array.from({ length: count }, (_, i) => ({
    code: "math-display-context",
    severity: "info" as const,
    message: `Informational math context notice #${i}`,
    blockId: `b-${i}`,
  }));
}

function makeDistinctOmissions(count: number, prefix = "eq"): Diagnostic[] {
  return Array.from({ length: count }, (_, i) => ({
    code: "math-source-unavailable",
    severity: "warning" as const,
    message: `Unavailable equation #${i}`,
    blockId: `${prefix}-${i}`,
  }));
}

describe("ADR 084 scalable diagnostic integrity and strict mode", () => {
  it("handles 31, 32, and 33 distinct omissions at the per-message 32-item boundary with explicit overflow", () => {
    const r31 = boundDiagnostics(
      makeDistinctOmissions(31),
      MAX_STATUS_DIAGNOSTICS,
    );
    expect(r31.diagnostics).toHaveLength(31);
    expect(r31.hasOverflow).toBe(false);
    expect(r31.droppedOmissionCount).toBe(0);
    expect(r31.hasAnyOmission).toBe(true);

    const r32 = boundDiagnostics(
      makeDistinctOmissions(32),
      MAX_STATUS_DIAGNOSTICS,
    );
    expect(r32.diagnostics).toHaveLength(32);
    expect(r32.hasOverflow).toBe(false);
    expect(r32.droppedOmissionCount).toBe(0);
    expect(r32.hasAnyOmission).toBe(true);

    // 33rd omission triggers overflow AND accounts for the 32nd evicted to reserve the summary slot.
    const r33 = boundDiagnostics(
      makeDistinctOmissions(33),
      MAX_STATUS_DIAGNOSTICS,
    );
    expect(r33.diagnostics).toHaveLength(32);
    expect(r33.hasOverflow).toBe(true);
    expect(r33.droppedCount).toBe(2);
    expect(r33.droppedOmissionCount).toBe(2);
    expect(r33.droppedInputCount).toBe(2);
    expect(r33.hasAnyOmission).toBe(true);
    expect(r33.peakRetainedCount).toBeLessThanOrEqual(MAX_STATUS_DIAGNOSTICS);

    const overflow = r33.diagnostics[31];
    expect(overflow?.code).toBe("diagnostics-omission-overflow");
    expect(overflow?.severity).toBe("warning");
    expect(overflow?.message).toContain("2 additional omission diagnostic(s)");
  });

  it("handles 499, 500, and 501 distinct diagnostics accurately at the 500-item retention boundary", () => {
    const r499 = boundDiagnostics(
      makeDistinctInformational(499),
      MAX_RETAINED_DIAGNOSTICS,
    );
    expect(r499.diagnostics).toHaveLength(499);
    expect(r499.hasOverflow).toBe(false);
    expect(r499.droppedCount).toBe(0);
    expect(r499.droppedOmissionCount).toBe(0);
    expect(r499.hasAnyOmission).toBe(false);

    const r500 = boundDiagnostics(
      makeDistinctInformational(500),
      MAX_RETAINED_DIAGNOSTICS,
    );
    expect(r500.diagnostics).toHaveLength(500);
    expect(r500.hasOverflow).toBe(false);
    expect(r500.droppedCount).toBe(0);
    expect(r500.droppedOmissionCount).toBe(0);
    expect(r500.hasAnyOmission).toBe(false);

    const r501 = boundDiagnostics(
      makeDistinctInformational(501),
      MAX_RETAINED_DIAGNOSTICS,
    );
    expect(r501.diagnostics).toHaveLength(500);
    expect(r501.hasOverflow).toBe(true);
    expect(r501.droppedCount).toBe(2);
    expect(r501.droppedOmissionCount).toBe(0);
    expect(r501.hasAnyOmission).toBe(false);
    expect(r501.peakRetainedCount).toBeLessThanOrEqual(
      MAX_RETAINED_DIAGNOSTICS,
    );

    const overflow = r501.diagnostics[r501.diagnostics.length - 1];
    expect(overflow?.code).toBe("diagnostics-overflow");
    expect(overflow?.severity).toBe("info");
    expect(overflow?.message).toContain("2 additional non-omission");
    expect(classifyDiagnosticCategory("diagnostics-overflow")).toEqual({
      category: "informational",
      unclassified: false,
    });
  });

  it("bounds distinct-block tracking to 64 IDs and explicitly reports a lower bound above 64", () => {
    const exact64 = createBoundedDiagnosticCollector(MAX_RETAINED_DIAGNOSTICS);
    for (let i = 0; i < MAX_TRACKED_BLOCK_IDS_PER_DIAGNOSTIC; i++) {
      exact64.add({
        code: "inline-wrapper-reduced",
        severity: "warning",
        message: "Collapsed redundant inline span wrapper.",
        blockId: `blk-${i}`,
      });
    }
    const snap64 = exact64.snapshot();
    expect(snap64.diagnostics).toHaveLength(1);
    expect(snap64.diagnostics[0]?.message).toBe(
      `Collapsed redundant inline span wrapper. (x64, 64 blocks)`,
    );

    const over64 = createBoundedDiagnosticCollector(MAX_RETAINED_DIAGNOSTICS);
    for (let i = 0; i < MAX_TRACKED_BLOCK_IDS_PER_DIAGNOSTIC + 1; i++) {
      over64.add({
        code: "inline-wrapper-reduced",
        severity: "warning",
        message: "Collapsed redundant inline span wrapper.",
        blockId: `blk-${i}`,
      });
    }
    const snap65 = over64.snapshot();
    expect(snap65.diagnostics).toHaveLength(1);
    expect(snap65.diagnostics[0]?.message).toBe(
      `Collapsed redundant inline span wrapper. (x65, >=64 blocks)`,
    );
  });

  it("aggregates 10,000 and 100,000 repeated diagnostics in O(1) retained entries with explicit lower-bound blocks", () => {
    for (const total of [10_000, 100_000]) {
      const collector = createBoundedDiagnosticCollector(
        MAX_RETAINED_DIAGNOSTICS,
      );
      for (let i = 0; i < total; i++) {
        collector.add({
          code: "inline-wrapper-reduced",
          severity: "warning",
          message: "Collapsed redundant inline span wrapper.",
          blockId: `blk-${i}`,
        });
      }
      const result = collector.snapshot();
      expect(result.totalInputCount).toBe(total);
      expect(result.peakRetainedCount).toBe(1);
      expect(result.diagnostics).toHaveLength(1);
      expect(result.hasOverflow).toBe(false);
      expect(result.droppedCount).toBe(0);
      expect(result.hasAnyOmission).toBe(false);
      expect(result.diagnostics[0]?.code).toBe("inline-wrapper-reduced");
      expect(result.diagnostics[0]?.blockId).toBe("blk-0");
      expect(result.diagnostics[0]?.message).toBe(
        `Collapsed redundant inline span wrapper. (x${total}, >=64 blocks)`,
      );
      expect(result.diagnostics[0]?.message.length).toBeLessThanOrEqual(256);
    }
  });

  it("streams 10,000 and 100,000 distinct diagnostics with O(maxItems) peak retained entries and valid IPC bounds", () => {
    for (const total of [10_000, 100_000]) {
      const collector = createBoundedDiagnosticCollector(
        MAX_RETAINED_DIAGNOSTICS,
      );
      for (let i = 0; i < total; i++) {
        collector.add({
          code: "math-display-context",
          severity: "info",
          message: `Informational math context notice #${i}`,
          blockId: `b-${i}`,
        });
      }
      const result = collector.snapshot();
      expect(result.totalInputCount).toBe(total);
      expect(result.peakRetainedCount).toBe(MAX_RETAINED_DIAGNOSTICS);
      expect(result.diagnostics).toHaveLength(MAX_RETAINED_DIAGNOSTICS);
      expect(result.hasOverflow).toBe(true);
      expect(result.droppedCount).toBe(total - MAX_RETAINED_DIAGNOSTICS + 1);
      expect(result.droppedOmissionCount).toBe(0);
      expect(result.hasAnyOmission).toBe(false);

      const overflow = result.diagnostics[499];
      expect(overflow?.code).toBe("diagnostics-overflow");
      expect(overflow?.message).toContain(
        `${total - MAX_RETAINED_DIAGNOSTICS + 1} additional non-omission`,
      );

      // Verify bounded IPC payload & Zod schema compliance.
      const ipcMessage = {
        type: "capture:complete" as const,
        sessionId: "33333333-3333-4333-8333-333333333333",
        jobId: "44444444-4444-4444-8444-444444444444",
        documentId: "22222222-2222-4222-8222-222222222222",
        finalSequence: 0,
        header: makeSnapshot([]).header,
        diagnostics: result.diagnostics,
        restoration: { status: "not-needed" as const },
      };

      expect(extensionMessageSchema.safeParse(ipcMessage).success).toBe(true);
      expect(checkMessageBounds(ipcMessage)).toBe(true);
      expect(JSON.stringify(ipcMessage).length).toBeLessThan(
        MESSAGE_BOUNDS.maxEstimatedBytes,
      );
      for (const diag of result.diagnostics) {
        expect(diag.message.length).toBeLessThanOrEqual(256);
      }
    }
  });

  it("preserves structured occurrence counts across repeated mergeFrom() with equal and unequal counts", () => {
    const msg1 = createBoundedDiagnosticCollector(MAX_STATUS_DIAGNOSTICS);
    for (let i = 0; i < 5; i++) {
      msg1.add({
        code: "math-source-unavailable",
        severity: "warning",
        message: "Missing math source.",
        blockId: `m1-b${i}`,
      });
    }

    const msg2 = createBoundedDiagnosticCollector(MAX_STATUS_DIAGNOSTICS);
    for (let i = 0; i < 5; i++) {
      msg2.add({
        code: "math-source-unavailable",
        severity: "warning",
        message: "Missing math source.",
        blockId: `m2-b${i}`,
      });
    }

    const msg3 = createBoundedDiagnosticCollector(MAX_STATUS_DIAGNOSTICS);
    for (let i = 0; i < 3; i++) {
      msg3.add({
        code: "math-source-unavailable",
        severity: "warning",
        message: "Missing math source.",
        blockId: `m3-b${i}`,
      });
    }

    // Equal counts (5 + 5 = 10)
    const equalMerged = createBoundedDiagnosticCollector(
      MAX_RETAINED_DIAGNOSTICS,
    );
    equalMerged.mergeFrom(msg1);
    equalMerged.mergeFrom(msg2);
    const equalSnap = equalMerged.snapshot();
    expect(equalSnap.diagnostics).toHaveLength(1);
    expect(equalSnap.diagnostics[0]?.message).toBe(
      "Missing math source. (x10, 10 blocks)",
    );

    // Unequal counts (5 + 3 = 8)
    const unequalMerged = createBoundedDiagnosticCollector(
      MAX_RETAINED_DIAGNOSTICS,
    );
    unequalMerged.mergeFrom(msg1);
    unequalMerged.mergeFrom(msg3);
    const unequalSnap = unequalMerged.snapshot();
    expect(unequalSnap.diagnostics).toHaveLength(1);
    expect(unequalSnap.diagnostics[0]?.message).toBe(
      "Missing math source. (x8, 8 blocks)",
    );
  });

  it("propagates overflow summaries cleanly across multiple retention stages (32 -> 500 -> 32)", () => {
    // Stage 1: Single message emits 33 distinct omissions -> 31 retained + 1 omission-overflow.
    const perMessage = createBoundedDiagnosticCollector(MAX_STATUS_DIAGNOSTICS);
    for (const d of makeDistinctOmissions(33, "m1")) {
      perMessage.add(d);
    }
    expect(perMessage.snapshot().diagnostics[31]?.code).toBe(
      "diagnostics-omission-overflow",
    );

    // Stage 2: Conversation collector (500) merges perMessage + 50 non-omissions.
    const conversation = createBoundedDiagnosticCollector(
      MAX_RETAINED_DIAGNOSTICS,
    );
    conversation.mergeFrom(perMessage);
    for (const d of makeDistinctInformational(50)) {
      conversation.add(d);
    }
    const convSnap = conversation.snapshot();
    expect(convSnap.hasAnyOmission).toBe(true);
    expect(convSnap.hasOverflow).toBe(true);
    expect(convSnap.droppedOmissionCount).toBe(1);
    expect(convSnap.diagnostics[convSnap.diagnostics.length - 1]?.code).toBe(
      "diagnostics-omission-overflow",
    );

    // Stage 3: Status summary (32) re-bounds the persisted diagnostics from IndexedDB.
    const statusSnap = boundDiagnostics(
      convSnap.diagnostics,
      MAX_STATUS_DIAGNOSTICS,
    );
    expect(statusSnap.diagnostics).toHaveLength(MAX_STATUS_DIAGNOSTICS);
    expect(statusSnap.hasAnyOmission).toBe(true);
    expect(statusSnap.hasOverflow).toBe(true);
    expect(statusSnap.diagnostics[31]?.code).toBe(
      "diagnostics-omission-overflow",
    );
    expect(statusSnap.diagnostics[31]?.message).toContain(
      "plus earlier overflow",
    );

    // Strict mode still blocks on the stage-3 status diagnostics.
    const decision = evaluateStrictModePolicy({
      strictMode: true,
      sessionValid: true,
      coverage: "incomplete",
      scope: "entire",
      stopReason: "complete",
      diagnostics: statusSnap.diagnostics,
    });
    expect(decision.allowed).toBe(false);
    expect(
      decision.warningSummary.omissions.some(
        (w) => w.code === "diagnostics-omission-overflow",
      ),
    ).toBe(true);
  });

  it("does not double-count repeated observations of the same source message when deduplicateOnly is set", () => {
    const collector = createBoundedDiagnosticCollector(MAX_STATUS_DIAGNOSTICS);
    const diag: Diagnostic = {
      code: "unsupported-content",
      severity: "warning",
      message: "Unsupported widget element omitted.",
      blockId: "msg-1",
    };

    // Simulate 10 repeated scroll-window observations of the same unacknowledged message.
    for (let i = 0; i < 10; i++) {
      collector.add(diag, { deduplicateOnly: true });
    }
    const snap = collector.snapshot();
    expect(snap.diagnostics).toHaveLength(1);
    expect(snap.diagnostics[0]?.message).toBe(
      "Unsupported widget element omitted.",
    );
    expect(snap.totalInputCount).toBe(1);
  });

  it("preserves a fidelity-critical omission occurring at index #501, #10,000, and #100,000 and blocks strict mode", async () => {
    for (const priorCount of [500, 9_999, 99_999]) {
      const collector = createBoundedDiagnosticCollector(
        MAX_RETAINED_DIAGNOSTICS,
      );
      for (let i = 0; i < priorCount; i++) {
        collector.add({
          code: "math-display-context",
          severity: "info",
          message: `Informational math context notice #${i}`,
          blockId: `b-${i}`,
        });
      }
      collector.add({
        code: "math-source-unavailable",
        severity: "warning",
        message: `Late equation source unavailable at index ${priorCount}`,
        blockId: `math-late-${priorCount}`,
      });

      const bounded = collector.snapshot();
      expect(bounded.diagnostics).toHaveLength(MAX_RETAINED_DIAGNOSTICS);
      expect(bounded.peakRetainedCount).toBe(MAX_RETAINED_DIAGNOSTICS);
      expect(bounded.hasAnyOmission).toBe(true);
      expect(bounded.hasOverflow).toBe(true);
      expect(bounded.droppedOmissionCount).toBe(0);
      expect(bounded.diagnostics[0]?.code).toBe("math-source-unavailable");
      expect(bounded.diagnostics[0]?.blockId).toBe(`math-late-${priorCount}`);

      const effectiveCoverage = bounded.hasAnyOmission
        ? "incomplete"
        : "known-complete";

      // Strict mode must block detected content loss.
      const strictDecision = evaluateStrictModePolicy({
        strictMode: true,
        sessionValid: true,
        coverage: effectiveCoverage,
        scope: "entire",
        stopReason: "complete",
        diagnostics: bounded.diagnostics,
      });
      expect(strictDecision.allowed).toBe(false);
      expect(
        strictDecision.warningSummary.omissions.some(
          (w) => w.code === "math-source-unavailable",
        ),
      ).toBe(true);

      // Both PDF and Markdown exporters enforce strict-mode blocking.
      const snapshot = makeSnapshot(bounded.diagnostics, effectiveCoverage);
      await expect(
        reconstructDocumentToPrintHtml(createDocumentReader(snapshot), {
          strictMode: true,
        }),
      ).rejects.toBeInstanceOf(StrictModeBlockedError);
      await expect(
        serializeDocumentToMarkdown(createDocumentReader(snapshot), {
          strictMode: true,
        }),
      ).rejects.toBeInstanceOf(StrictModeBlockedError);

      // Non-strict mode allows export while accurately reporting incomplete coverage and omission.
      const nonStrictDecision = evaluateStrictModePolicy({
        strictMode: false,
        sessionValid: true,
        coverage: effectiveCoverage,
        scope: "entire",
        stopReason: "complete",
        diagnostics: bounded.diagnostics,
      });
      expect(nonStrictDecision.allowed).toBe(true);
      expect(nonStrictDecision.hasWarnings).toBe(true);
      expect(nonStrictDecision.warningSummary.coverage).toBe("incomplete");
      expect(nonStrictDecision.warningSummary.coverageNotice).toContain(
        "Incomplete capture",
      );
      expect(nonStrictDecision.warningSummary.omissions).toHaveLength(1);

      const md = await serializeDocumentToMarkdown(
        createDocumentReader(snapshot),
        { strictMode: false },
      );
      expect(md.coverage).toBe("incomplete");
      expect(md.hasWarnings).toBe(true);
      expect(
        md.diagnostics.some((d) => d.code === "math-source-unavailable"),
      ).toBe(true);
    }
  });

  it("emits diagnostics-omission-overflow and blocks strict mode when >500 distinct omissions occur", () => {
    const omissions = makeDistinctOmissions(600);
    const bounded = boundDiagnostics(omissions, MAX_RETAINED_DIAGNOSTICS);
    expect(bounded.diagnostics).toHaveLength(500);
    expect(bounded.peakRetainedCount).toBe(500);
    expect(bounded.hasAnyOmission).toBe(true);
    expect(bounded.hasOverflow).toBe(true);
    expect(bounded.droppedOmissionCount).toBe(101);
    const overflow = bounded.diagnostics[499];
    expect(overflow?.code).toBe("diagnostics-omission-overflow");
    expect(overflow?.severity).toBe("warning");
    expect(classifyDiagnosticCategory("diagnostics-omission-overflow")).toEqual(
      {
        category: "omission",
        unclassified: false,
      },
    );

    // Secondary bounding for capture:status (32 items) preserves omission overflow.
    const statusBounded = boundDiagnostics(
      bounded.diagnostics,
      MAX_STATUS_DIAGNOSTICS,
    );
    expect(statusBounded.diagnostics).toHaveLength(32);
    expect(statusBounded.diagnostics[31]?.code).toBe(
      "diagnostics-omission-overflow",
    );

    const decision = evaluateStrictModePolicy({
      strictMode: true,
      sessionValid: true,
      coverage: "incomplete",
      scope: "entire",
      stopReason: "complete",
      diagnostics: statusBounded.diagnostics,
    });
    expect(decision.allowed).toBe(false);
    expect(
      decision.warningSummary.omissions.some(
        (w) => w.code === "diagnostics-omission-overflow",
      ),
    ).toBe(true);
  });

  it("prioritizes severity-error diagnostics above non-omission notices even at index #10,000", () => {
    const collector = createBoundedDiagnosticCollector(
      MAX_RETAINED_DIAGNOSTICS,
    );
    for (const d of makeDistinctInformational(10_000)) {
      collector.add(d);
    }
    collector.add({
      code: "restoration",
      severity: "error",
      message: "Fatal scroll restoration error after capture.",
    });

    const bounded = collector.snapshot();
    expect(bounded.hasAnyOmission).toBe(true);
    expect(bounded.diagnostics[0]?.code).toBe("restoration");
    expect(bounded.diagnostics[0]?.severity).toBe("error");

    const decision = evaluateStrictModePolicy({
      strictMode: true,
      sessionValid: true,
      coverage: "incomplete",
      scope: "entire",
      stopReason: "complete",
      diagnostics: bounded.diagnostics,
    });
    expect(decision.allowed).toBe(false);
  });

  it("preserves clean documents with zero diagnostics and unchanged strict-mode success", async () => {
    const bounded = boundDiagnostics([], MAX_RETAINED_DIAGNOSTICS);
    expect(bounded.diagnostics).toEqual([]);
    expect(bounded.hasOverflow).toBe(false);
    expect(bounded.hasAnyOmission).toBe(false);

    const snapshot = makeSnapshot(bounded.diagnostics, "known-complete");
    const decision = evaluateStrictModePolicy({
      strictMode: true,
      sessionValid: true,
      coverage: "known-complete",
      scope: "entire",
      stopReason: "complete",
      diagnostics: bounded.diagnostics,
    });
    expect(decision.allowed).toBe(true);
    expect(decision.hasWarnings).toBe(false);

    const pdf = await reconstructDocumentToPrintHtml(
      createDocumentReader(snapshot),
      { strictMode: true },
    );
    expect(pdf.html).toContain("Verified body text.");
  });

  it("clamps overly long aggregated messages to <= 256 characters", () => {
    const longBase = "A".repeat(250);
    const collector = createBoundedDiagnosticCollector(
      MAX_RETAINED_DIAGNOSTICS,
    );
    for (let i = 0; i < 50; i++) {
      collector.add({
        code: "inline-wrapper-reduced",
        severity: "warning",
        message: longBase,
        blockId: `blk-${i}`,
      });
    }

    const bounded = collector.snapshot();
    expect(bounded.diagnostics).toHaveLength(1);
    expect(bounded.diagnostics[0]?.message.length).toBeLessThanOrEqual(256);
    expect(bounded.diagnostics[0]?.message).toContain("(x50, 50 blocks)");
  });
});
