import { CaptureError, ConversationCapture, limits } from "./model";
import type {
  Identity,
  Positions,
  Report,
  Restoration,
  Snapshot,
  Stop,
} from "./model";

export type Direction = "observe" | "up" | "down";
export type Progress = {
  observed: number;
  expected: number | null;
  phase: Direction | "streaming" | "loading";
};
export type Source = {
  step(mode: Direction): Promise<Snapshot>;
  restore(positions: Positions): Promise<boolean>;
};

const unknown: Identity = {
  conversation: "unknown",
  branch: "unknown",
  expected: null,
};

export async function traverse(
  source: Source,
  signal: AbortSignal,
  onProgress: (progress: Progress) => void,
): Promise<Report> {
  let collector = new ConversationCapture(unknown);
  let original: Positions | undefined;
  let reason: Stop = "time-limit";
  let restoration: Restoration = "not-needed";
  const deadline = performance.now() + limits.time;
  let move: Direction = "observe";
  let search: "up" | "down" = "up";
  let steps = 0;
  let waitSince = 0;
  let previousEdge = false;
  let foundOldest = false;

  try {
    while (performance.now() < deadline) {
      if (signal.aborted) throw new CaptureError("cancelled");
      const sample = await source.step(move);
      if (!original) {
        original = sample.positions;
        collector = new ConversationCapture(sample.identity);
      }
      if (signal.aborted) throw new CaptureError("cancelled");
      if (performance.now() >= deadline) break;
      collector.observe(sample);
      const streaming = sample.messages.some((message) => message.streaming);
      const waiting = streaming || sample.loading || !sample.settled;
      onProgress({
        observed: collector.observed,
        expected: sample.identity.expected?.length ?? null,
        phase: streaming ? "streaming" : waiting ? "loading" : search,
      });
      if (waiting) {
        waitSince ||= performance.now();
        if (performance.now() - waitSince >= limits.wait) {
          throw new CaptureError(
            streaming ? "stream-timeout" : "loading-timeout",
          );
        }
        move = "observe";
        continue;
      }
      waitSince = 0;

      const edge = search === "up" ? sample.top : sample.bottom;
      const explicit = search === "up" ? sample.oldest : sample.newest;
      if (edge && (explicit || previousEdge)) {
        if (search === "down") {
          reason = foundOldest && explicit ? "edges" : "unproven-edge";
          break;
        }
        foundOldest = explicit;
        search = "down";
        previousEdge = false;
      } else {
        previousEdge = edge;
      }
      if (++steps > limits.steps) throw new CaptureError("step-limit");
      move = search;
    }
  } catch (error) {
    reason = error instanceof CaptureError ? error.reason : "source-lost";
  } finally {
    if (original) {
      try {
        restoration = (await source.restore(original))
          ? "restored"
          : "unavailable";
      } catch (error) {
        restoration = "unavailable";
        if (
          (reason === "edges" || reason === "unproven-edge") &&
          error instanceof CaptureError &&
          error.reason === "source-lost"
        )
          reason = "source-lost";
      }
    }
  }
  if (signal.aborted && reason !== "source-lost") reason = "cancelled";
  if (!original && reason === "source-lost") restoration = "unavailable";
  return collector.report(reason, restoration, original);
}
