// Picks the breather activity: one at a time, at random, weighted so it
// rotates through the catalog and the body (docs/DESIGN.md, Breaks).
import { ACTIVITIES, type Activity, type Area } from "./activities.ts";

export type ActivityStyle = "calm" | "move" | "mixed";
export type PostureSetting = "seated" | "any";

export type PickInput = {
  style: ActivityStyle;
  posture: PostureSetting;
  /** Activity ids from recent breaks, most recent first. */
  recentIds: readonly string[];
  /** Body areas worked in recent breaks, most recent first. */
  recentAreas: readonly Area[];
  /** Never pick these (already done in this break, or the one being swapped). */
  exclude?: readonly string[];
  favorites?: readonly string[];
  hidden?: readonly string[];
  /** Lean toward movement (long sit) or calm (agitated checking). */
  lean?: "move" | "calm" | null;
  /** Injected for deterministic tests; defaults to Math.random. */
  random?: () => number;
  catalog?: readonly Activity[];
};

const CALM_KINDS = new Set(["breathing", "eyes", "hydrate", "walk"]);

export function isCalm(activity: Activity): boolean {
  return CALM_KINDS.has(activity.kind);
}

function weight(activity: Activity, input: PickInput): number {
  let w = 1;
  if (input.favorites?.includes(activity.id)) w *= 3;
  const recentIndex = input.recentIds.indexOf(activity.id);
  if (recentIndex !== -1) w *= recentIndex < 3 ? 0.05 : 0.4;
  const areaIndex = input.recentAreas.slice(0, 3).indexOf(activity.area);
  if (areaIndex !== -1 && activity.area !== "full" && activity.area !== "eyes") w *= 0.4;
  if (input.lean === "move" && activity.kind === "exercise") w *= 2;
  if (input.lean === "calm" && (activity.kind === "breathing" || activity.kind === "eyes")) w *= 2;
  return w;
}

/** The activities a pick may choose from, before weighting. */
export function eligible(input: PickInput): Activity[] {
  const catalog = input.catalog ?? ACTIVITIES;
  const allowed = catalog.filter(
    (a) =>
      !input.hidden?.includes(a.id) &&
      (input.posture === "any" || a.posture !== "standing") &&
      (input.style === "mixed" || (input.style === "calm") === isCalm(a)),
  );
  const fresh = allowed.filter((a) => !input.exclude?.includes(a.id));
  // If everything is excluded, allow repeats rather than nothing.
  return fresh.length > 0 ? fresh : allowed.length > 0 ? allowed : [...catalog];
}

/** One weighted-random activity; always returns one. */
export function pickActivity(input: PickInput): Activity {
  const random = input.random ?? Math.random;
  const pool = eligible(input);
  const weights = pool.map((a) => weight(a, input));
  const total = weights.reduce((sum, w) => sum + w, 0);
  let r = random() * total;
  for (let i = 0; i < pool.length; i++) {
    r -= weights[i]!;
    if (r < 0) return pool[i]!;
  }
  return pool[pool.length - 1]!;
}
