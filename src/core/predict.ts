// Turn-duration predictor: how long until a running thread likely needs
// the user. Deliberately simple (medians) until Phase 1 data says otherwise.

export type TurnSample = {
  threadId: string;
  providerId: string;
  durationMs: number;
  endedAt: number;
};

export type PredictionBasis = "thread" | "provider" | "global" | "default";

export type Prediction = {
  /** Expected total turn length (median of the pool, before the turn started). */
  expectedMs: number;
  /**
   * Expected time left given how long the turn has run; null when the
   * turn's start is unknown. See `remainingGiven`.
   */
  remainingMs: number | null;
  basis: PredictionBasis;
  samples: number;
};

export type PredictOptions = {
  minThreadSamples: number;
  minPoolSamples: number;
  /** Most recent samples considered per pool. */
  window: number;
  defaultMs: number;
};

export const DEFAULT_PREDICT_OPTIONS: PredictOptions = {
  minThreadSamples: 3,
  minPoolSamples: 5,
  window: 20,
  defaultMs: 2 * 60_000,
};

export function median(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function recentDurations(samples: readonly TurnSample[], window: number): number[] {
  return [...samples]
    .sort((a, b) => b.endedAt - a.endedAt)
    .slice(0, window)
    .map((sample) => sample.durationMs);
}

export function predictTurn(
  thread: { threadId: string; providerId: string; elapsedMs: number | null },
  history: readonly TurnSample[],
  options: PredictOptions = DEFAULT_PREDICT_OPTIONS,
): Prediction {
  const pools: [PredictionBasis, readonly TurnSample[], number][] = [
    ["thread", history.filter((s) => s.threadId === thread.threadId), options.minThreadSamples],
    ["provider", history.filter((s) => s.providerId === thread.providerId), options.minPoolSamples],
    ["global", history, options.minPoolSamples],
  ];
  let basis: PredictionBasis = "default";
  let expectedMs = options.defaultMs;
  let durations: number[] = [];
  for (const [poolBasis, pool, minimum] of pools) {
    if (pool.length >= minimum) {
      durations = recentDurations(pool, options.window);
      basis = poolBasis;
      expectedMs = median(durations);
      break;
    }
  }
  const remainingMs =
    thread.elapsedMs === null
      ? null
      : remainingGiven(thread.elapsedMs, expectedMs, durations, options.minThreadSamples);
  return { expectedMs, remainingMs, basis, samples: durations.length };
}

/**
 * Time left for a turn that has already run `elapsedMs`. A turn past the
 * usual length is not "about to finish": it is a long one.
 * - Enough past turns ran longer: the median of their time left.
 * - Otherwise: the larger of the plain expectation and half the time it
 *   has already run (a turn running for t has likely about t/2 to go).
 */
export function remainingGiven(
  elapsedMs: number,
  expectedMs: number,
  durations: readonly number[],
  minSamples: number,
): number {
  const longer = durations.filter((d) => d > elapsedMs);
  if (longer.length >= minSamples) return median(longer) - elapsedMs;
  return Math.max(expectedMs - elapsedMs, elapsedMs * 0.5);
}
