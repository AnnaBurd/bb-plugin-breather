// How long the user has been at it: since the last break or the last long
// time away from bb, whichever is later. Nights and lunches are not work.

const MIN = 60_000;
/** Away from bb at least this long counts as having stepped away. */
export const AWAY_MS = 30 * MIN;
/** How far back to look at visits for the start of the stretch. */
export const STRETCH_LOOKBACK_MS = 24 * 60 * MIN;

/**
 * When the current stretch began. `visits` come ordered by start and may
 * overlap (several windows); an open visit (`endedAt` null) is still going.
 */
export function stretchStart(
  visits: readonly { startedAt: number; endedAt: number | null }[],
  lastBreakAt: number,
  now: number,
): number {
  let start: number | null = null;
  let seenUntil = -Infinity;
  for (const v of visits) {
    if (v.startedAt - seenUntil >= AWAY_MS) start = v.startedAt;
    seenUntil = Math.max(seenUntil, v.endedAt ?? now);
  }
  if (start === null || now - seenUntil >= AWAY_MS) start = now;
  return Math.max(start, lastBreakAt);
}
