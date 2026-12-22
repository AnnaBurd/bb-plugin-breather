import type { ArrivalState, ThreadSnapshot, VisitClass } from "./types.ts";

/** Statuses bb treats as busy (sorted above idle threads in its list). */
const BUSY = new Set(["pending", "starting", "active", "stopping"]);

export function isBusy(status: string): boolean {
  return BUSY.has(status);
}

/**
 * What a thread had for the user. Order matters: a question or a failure
 * outranks "running"; a running thread can be unread mid-turn, and that
 * still counts as running (nothing to act on yet).
 */
export function arrivalState(snapshot: ThreadSnapshot | undefined): ArrivalState {
  if (snapshot === undefined) return "unknown";
  if (snapshot.pendingInteraction) return "needs-input";
  if (snapshot.status === "error" || snapshot.queuedFailed) return "error";
  if (isBusy(snapshot.status)) return "running";
  if (snapshot.unread) return "unread";
  return "idle-read";
}

/** True when the thread wants the user (Phase 0: these visits are never peeks). */
export function needsUser(state: ArrivalState): boolean {
  return state === "needs-input" || state === "error" || state === "unread";
}

export type ClassifyThresholds = {
  /** Shorter than this, with nothing for you: a skim. */
  skimMs: number;
  /** Shorter than this, with nothing for you and no action: a peek. */
  peekMs: number;
};

export const DEFAULT_THRESHOLDS: ClassifyThresholds = {
  skimMs: 1_500,
  peekMs: 30_000,
};

export function classifyVisit(
  visit: { arrival: ArrivalState; dwellMs: number | null; acted: boolean },
  thresholds: ClassifyThresholds = DEFAULT_THRESHOLDS,
): VisitClass {
  if (needsUser(visit.arrival)) return "attention";
  if (visit.acted) return "productive";
  if (visit.arrival === "unknown" || visit.dwellMs === null) return "unknown";
  if (visit.dwellMs < thresholds.skimMs) return "skim";
  if (visit.dwellMs < thresholds.peekMs) return "peek";
  return "dwell";
}
