import { arrivalState, needsUser } from "./classify.ts";
import type { Prediction } from "./predict.ts";
import type { ThreadSnapshot } from "./types.ts";

export type QuietWindow =
  | { quiet: true; untilMs: number; runningIds: string[] }
  | { quiet: false; reason: "no-watched" | "nothing-running"; ids: string[] }
  | { quiet: false; reason: "attention"; ids: string[] };

/**
 * A quiet window: every watched thread is either running with nothing to
 * answer, or finished and already read, and at least one is running. Its
 * length is the soonest predicted finish among the running ones (a turn
 * whose start is unknown counts its full expected length).
 */
export function quietWindow(
  watched: readonly ThreadSnapshot[],
  predictions: ReadonlyMap<string, Prediction>,
): QuietWindow {
  if (watched.length === 0) return { quiet: false, reason: "no-watched", ids: [] };
  const attention = watched.filter((t) => needsUser(arrivalState(t)));
  if (attention.length > 0) {
    return { quiet: false, reason: "attention", ids: attention.map((t) => t.id) };
  }
  const running = watched.filter((t) => arrivalState(t) === "running");
  if (running.length === 0) {
    return { quiet: false, reason: "nothing-running", ids: [] };
  }
  let untilMs = Number.POSITIVE_INFINITY;
  for (const thread of running) {
    const prediction = predictions.get(thread.id);
    const left = prediction?.remainingMs ?? prediction?.expectedMs ?? 0;
    untilMs = Math.min(untilMs, left);
  }
  return { quiet: true, untilMs, runningIds: running.map((t) => t.id) };
}
