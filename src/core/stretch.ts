// How long the user has been at it: since the last break or the last long
// time away, whichever is later. Nights, lunches and coffee are not work.

const MIN = 60_000;
/**
 * No input for this long with bb in front counts as having left the PC.
 * Shorter than AWAY_MS because time in another app looks like a gap too,
 * and that may be work; an untouched bb in front is not.
 */
export const IDLE_MS = 10 * MIN;
/** Away from bb at least this long counts as having stepped away. */
export const AWAY_MS = 30 * MIN;
/** How far back to look at visits for the start of the stretch. */
export const STRETCH_LOOKBACK_MS = 24 * 60 * MIN;

/**
 * When the current stretch began. `visits` come ordered by start and may
 * overlap (several windows); an open visit (`endedAt` null) is still going.
 */
export function stretchStart(
  visits: readonly { startedAt: number; endedAt: number | null; idle?: boolean }[],
  lastBreakAt: number,
  now: number,
): number {
  let start: number | null = null;
  let seenUntil = -Infinity;
  /** The gap after `seenUntil` that counts as a pause. */
  let pauseMs = AWAY_MS;
  for (const v of visits) {
    if (v.startedAt - seenUntil >= pauseMs) start = v.startedAt;
    const end = v.endedAt ?? now;
    if (end >= seenUntil) {
      seenUntil = end;
      pauseMs = v.idle ? IDLE_MS : AWAY_MS;
    }
  }
  if (start === null || now - seenUntil >= pauseMs) start = now;
  return Math.max(start, lastBreakAt);
}
