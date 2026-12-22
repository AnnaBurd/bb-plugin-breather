import type { VisitClass, VisitVia } from "./types.ts";

export type ScoredVisit = {
  endedAt: number;
  cls: VisitClass;
  via: VisitVia;
};

export type LoopScoreOptions = {
  /** A check this old counts half. */
  halfLifeMs: number;
  /** Ignore visits older than this. */
  horizonMs: number;
};

export const DEFAULT_LOOP_OPTIONS: LoopScoreOptions = {
  halfLifeMs: 5 * 60_000,
  horizonMs: 30 * 60_000,
};

/** How much one visit adds to the loop score before decay. */
export function visitWeight(cls: VisitClass, via: VisitVia): number {
  const base = cls === "skim" ? 1.5 : cls === "peek" ? 1 : 0;
  // A hop to a thread already on screen is cheaper than navigating, but
  // rapid hopping is still checking (Phase 0, run 2).
  const viaFactor = via === "pane" ? 0.5 : via === "resume" ? 0 : 1;
  return base * viaFactor;
}

/**
 * Exponentially decaying sum of checking visits. About 4 peeks in the last
 * few minutes lands near 3.5; a single glance fades below 0.5 in 15 minutes.
 */
export function loopScore(
  visits: readonly ScoredVisit[],
  now: number,
  options: LoopScoreOptions = DEFAULT_LOOP_OPTIONS,
): number {
  let score = 0;
  for (const visit of visits) {
    const age = now - visit.endedAt;
    if (age < 0 || age > options.horizonMs) continue;
    const weight = visitWeight(visit.cls, visit.via);
    if (weight === 0) continue;
    score += weight * 0.5 ** (age / options.halfLifeMs);
  }
  return score;
}
