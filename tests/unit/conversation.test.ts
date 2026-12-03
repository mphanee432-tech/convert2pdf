import { expect, test, vi } from "vitest";
import {
  ConversationCapture,
  CaptureError,
  launchSchema,
  limits,
  snapshot,
} from "../../src/poc-02-03/model";
import type { Snapshot, Message } from "../../src/poc-02-03/model";
import { traverse } from "../../src/poc-02-03/traverse";

const job = "123e4567-e89b-42d3-a456-426614174000";
function message(
  id: string,
  order: number,
  slot = order,
  text = "An intentional repeat.",
): Message {
  return { id, order, role: "user", text, slot, streaming: false };
}
function observation(
  messages: Message[],
  expected: string[] | null = ["m01", "m02", "m03"],
): Snapshot {
  return {
    job,
    sequence: 0,
    identity: { conversation: "fixture", branch: "active", expected },
    positions: [
      [0, 5],
      [0, 11],
      [0, 80],
    ],
    messages,
    top: false,
    bottom: false,
    oldest: false,
    newest: false,
    loading: false,
    settled: true,
    expanded: 0,
  };
}

test("merges overlap by identity and order while preserving real duplicates and recycled slots", () => {
  const second = message("m02", 1, 0);
  const third = message("m03", 2, 1);
  const first = message("m01", 0, 0);
  const initial = observation([second, third]);
  const capture = new ConversationCapture(initial.identity);
  capture.observe(initial);
  capture.observe(observation([first, { ...second, slot: 1 }]));
  const report = capture.report("edges", "restored");
  expect(report).toMatchObject({
    outcome: "known-complete",
    expectedCount: 3,
    capturedCount: 3,
    missing: [],
    extra: [],
    duplicateObservations: 1,
    overlapTransitions: 1,
    recycledSlots: 2,
    orderingErrors: 0,
  });
  expect(report.messages.map(({ id, text }) => [id, text])).toEqual(
    ["m01", "m02", "m03"].map((id) => [id, "An intentional repeat."]),
  );
});

test("diagnoses missing IDs and distinguishable uncertainty without invented rows", () => {
  const missing = observation([message("m01", 0), message("m03", 2)]);
  const capture = new ConversationCapture(missing.identity);
  capture.observe(missing);
  expect(capture.report("edges", "restored")).toMatchObject({
    outcome: "incomplete",
    missing: ["m02"],
    gaps: [[0, 2]],
    capturedCount: 2,
  });
  const noOracle = observation([message("m02", 1)], null);
  const unknown = new ConversationCapture(noOracle.identity);
  unknown.observe(noOracle);
  expect(unknown.report("unproven-edge", "restored")).toMatchObject({
    outcome: "unknown",
    expectedCount: null,
    missing: null,
    extra: null,
  });
  unknown.observe(observation([message("m03", 2)], null));
  expect(unknown.report("edges", "restored")).toMatchObject({
    outcome: "incomplete",
    windowsWithoutOverlap: 1,
  });
});

test("rejects identity conflict and reports observed extras without returning content", () => {
  const initial = observation([message("m01", 0)]);
  const capture = new ConversationCapture(initial.identity);
  capture.observe(initial);
  expect(() =>
    capture.observe(observation([message("unexpected", 0)])),
  ).toThrow("ordering-conflict");
  expect(capture.report("ordering-conflict", "restored")).toMatchObject({
    outcome: "failed",
    orderingErrors: 1,
    extra: ["unexpected"],
    messages: [],
  });
});

test("replaces partial revisions with one final record and drops stalled text", () => {
  const item = message("m01", 0, 0, "partial");
  const sample = observation([{ ...item, streaming: true }], ["m01"]);
  const capture = new ConversationCapture(sample.identity);
  capture.observe(sample);
  expect(capture.report("stream-timeout", "restored")).toMatchObject({
    capturedCount: 0,
    missing: ["m01"],
    messages: [],
  });
  capture.observe(observation([{ ...item, text: "final" }], ["m01"]));
  expect(capture.report("edges", "restored")).toMatchObject({
    capturedCount: 1,
    streamingUpdates: 1,
    messages: [{ text: "final" }],
  });
});

test("validates source and the bounded snapshot boundary", () => {
  const url = "http://127.0.0.1:55300/poc-02-03/complete";
  expect(
    launchSchema.safeParse({
      job,
      documentId: "06A8D8B212B1ADA596F7FE17DF8D251F",
      tabId: 7,
      url,
    }).success,
  ).toBe(true);
  for (const rejected of [
    url + "#",
    url + "?utm=x",
    url.replace("127.0.0.1", "example.org"),
    url.replace("http:", "https:"),
  ]) {
    expect(
      launchSchema.safeParse({
        job,
        documentId: "06A8D8B212B1ADA596F7FE17DF8D251F",
        tabId: 7,
        url: rejected,
      }).success,
    ).toBe(false);
  }
  expect(snapshot.safeParse(observation([message("../m01", 0)])).success).toBe(
    false,
  );
  const valid = observation([message("m01", 0)]);
  expect(
    snapshot.safeParse({
      ...valid,
      messages: [{ ...message("m01", 0), role: "system" }],
    }).success,
  ).toBe(false);
  expect(
    snapshot.safeParse({
      ...valid,
      messages: Array.from({ length: 21 }, () => message("m01", 0)),
    }).success,
  ).toBe(false);
});

test("cancellation stops further work, discards text, and restores once", async () => {
  const controller = new AbortController();
  const initial = observation([message("m01", 0)]);
  let steps = 0;
  let restores = 0;
  const result = await traverse(
    {
      async step() {
        steps++;
        return initial;
      },
      async restore(positions) {
        expect(positions).toEqual(initial.positions);
        restores++;
        return true;
      },
    },
    controller.signal,
    () => controller.abort(),
  );
  expect(result).toMatchObject({
    outcome: "cancelled",
    restoration: "restored",
    observedCount: 1,
    messages: [],
  });
  expect([steps, restores]).toEqual([1, 1]);
});

test("reports source loss and cannot claim unavailable restoration", async () => {
  let calls = 0;
  const initial = observation([message("m01", 0)]);
  const result = await traverse(
    {
      async step() {
        if (calls++ === 0) return initial;
        throw new CaptureError("source-lost");
      },
      async restore() {
        throw new CaptureError("source-lost");
      },
    },
    new AbortController().signal,
    () => {},
  );
  expect(result).toMatchObject({
    outcome: "failed",
    reason: "source-lost",
    restoration: "unavailable",
    messages: [],
  });
});

test("stops at the traversal time budget, reports incomplete coverage, and restores scroll", async () => {
  let clock = 0;
  const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
  const first = observation([message("m01", 0), message("m02", 1)], null);
  const second = observation([message("m02", 1), message("m03", 2)], null);
  let steps = 0;
  let restores = 0;
  try {
    const result = await traverse(
      {
        async step() {
          steps++;
          if (steps === 1) {
            clock = 1_000;
            return first;
          }
          clock = limits.time;
          return second;
        },
        async restore(positions) {
          expect(positions).toEqual(first.positions);
          restores++;
          return true;
        },
      },
      new AbortController().signal,
      () => {},
    );
    expect(result).toMatchObject({
      outcome: "incomplete",
      coverage: "incomplete",
      reason: "time-limit",
      expectedCount: null,
      capturedCount: 2,
      orderingErrors: 0,
      restoration: "restored",
      warnings: ["Capture is incomplete."],
    });
    expect(result.messages.map(({ id }) => id)).toEqual(["m01", "m02"]);
    expect([steps, restores]).toEqual([2, 1]);
  } finally {
    now.mockRestore();
  }
});
