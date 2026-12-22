// The break builder: fills a break with a short routine (PLAN.md §6a).
import { ACTIVITIES, type Activity, type Area, estimateSeconds } from "./activities.ts";

export type ActivityStyle = "calm" | "move" | "mixed";
export type PostureSetting = "seated" | "any";

export type RoutineInput = {
  budgetSec: number;
  style: ActivityStyle;
  posture: PostureSetting;
  /** Activity ids from the last few breaks, most recent first. */
  recentIds: readonly string[];
  /** Body areas worked in recent breaks, most recent first. */
  recentAreas: readonly Area[];
  favorites?: readonly string[];
  hidden?: readonly string[];
  /** Lean toward movement (long sit) or calm (agitated checking). */
  lean?: "move" | "calm" | null;
  /** Injected for deterministic tests; defaults to Math.random. */
  random?: () => number;
  catalog?: readonly Activity[];
};

/** More than this feels choppy for a 3-5 minute break. */
const MAX_ITEMS = 4;

const CALM_KINDS = new Set(["breathing", "eyes", "hydrate", "walk"]);
const MOVE_KINDS = new Set(["exercise", "stretch"]);

function isCalm(activity: Activity): boolean {
  return CALM_KINDS.has(activity.kind);
}

function weight(activity: Activity, input: RoutineInput, chosenAreas: Set<Area>): number {
  let w = 1;
  if (input.favorites?.includes(activity.id)) w *= 3;
  const recentIndex = input.recentIds.indexOf(activity.id);
  if (recentIndex !== -1) w *= recentIndex < 3 ? 0.05 : 0.4;
  const areaIndex = input.recentAreas.slice(0, 4).indexOf(activity.area);
  if (areaIndex !== -1 && activity.area !== "full" && activity.area !== "eyes") w *= 0.4;
  if (chosenAreas.has(activity.area)) w *= 0.1;
  if (input.lean === "move" && activity.kind === "exercise") w *= 2;
  if (input.lean === "calm" && activity.kind === "breathing") w *= 3;
  return w;
}

function pick<T>(items: readonly { item: T; weight: number }[], random: () => number): T | undefined {
  const total = items.reduce((sum, x) => sum + x.weight, 0);
  if (total <= 0) return undefined;
  let r = random() * total;
  for (const x of items) {
    r -= x.weight;
    if (r < 0) return x.item;
  }
  return items.at(-1)?.item;
}

/**
 * Pick activities that fit the time budget:
 * - calm: calm items only; move: exercises and stretches only;
 *   mixed: movement first, then one calm item to end on.
 * - never repeats within a routine, avoids the last breaks' items, and
 *   rotates body areas;
 * - at most four activities;
 * - always returns at least one activity (the shortest eligible one).
 */
export function buildRoutine(input: RoutineInput): Activity[] {
  const random = input.random ?? Math.random;
  const catalog = (input.catalog ?? ACTIVITIES).filter(
    (a) =>
      !input.hidden?.includes(a.id) &&
      (input.posture === "any" || a.posture !== "standing"),
  );
  const calmPool = catalog.filter(isCalm);
  const movePool = catalog.filter((a) => MOVE_KINDS.has(a.kind));

  const slack = 1.15;
  let remaining = input.budgetSec;
  const chosen: Activity[] = [];
  const chosenAreas = new Set<Area>();
  /** Picked but held back to play last (mixed style's calm item). */
  let heldBack = 0;

  const take = (pool: readonly Activity[], maxSec: number): boolean => {
    if (chosen.length + heldBack >= MAX_ITEMS) return false;
    const fitting = pool.filter(
      (a) => !chosen.includes(a) && estimateSeconds(a) <= maxSec * slack,
    );
    const activity = pick(
      fitting.map((a) => ({ item: a, weight: weight(a, input, chosenAreas) })),
      random,
    );
    if (activity === undefined) return false;
    chosen.push(activity);
    chosenAreas.add(activity.area);
    remaining -= estimateSeconds(activity);
    return true;
  };

  if (input.style === "calm") {
    while (remaining >= 20 && take(calmPool, remaining)) {}
  } else if (input.style === "move") {
    while (remaining >= 20 && take(movePool, remaining)) {}
  } else {
    // Reserve room for one calm item at the end (box breathing is ~70 s).
    const calmReserve = Math.min(75, input.budgetSec * 0.4);
    while (remaining - calmReserve >= 20 && take(movePool, remaining - calmReserve)) {}
    // Pick the calm item now so it gets its reserved time, but play it last.
    const calm = take(calmPool, Math.max(remaining, 20)) ? chosen.pop() : undefined;
    if (calm !== undefined) heldBack = 1;
    while (remaining >= 30 && take(movePool, remaining)) {}
    if (calm !== undefined) chosen.push(calm);
  }

  if (chosen.length === 0) {
    const pool =
      input.style === "calm" ? calmPool : input.style === "move" ? movePool : catalog;
    const shortest = [...pool].sort((a, b) => estimateSeconds(a) - estimateSeconds(b))[0];
    if (shortest !== undefined) chosen.push(shortest);
  }
  return chosen;
}
