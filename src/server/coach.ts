// The coach: decides when to nudge, starts and finishes breaks, and keeps
// nudge history. One per plugin load; windows talk to it over RPC and it
// answers over realtime.
import { activityById, estimateSeconds, type Area } from "../core/activities.ts";
import {
  breakLean,
  decideNudge,
  LOOP_THRESHOLDS,
  type NudgeConfig,
  type NudgeDecision,
  type NudgeHistory,
  type Sensitivity,
} from "../core/nudge.ts";
import type { InvitationFacts } from "../core/copy.ts";
import type { Status } from "../core/report.ts";
import { pickActivity, type ActivityStyle, type PostureSetting } from "../core/routine.ts";
import { stretchStart, STRETCH_LOOKBACK_MS } from "../core/stretch.ts";
import type { BreakPlan, NudgePayload } from "../shared/contract.ts";
import type { BreakEndedBy, BreatherDb, NudgeOutcome } from "./db.ts";

const MIN = 60_000;
/** A nudge nobody answers disappears after this long. */
export const NUDGE_TTL_MS = 2 * MIN;
/** A break nobody finishes is considered over after its plan plus this. */
const BREAK_GRACE_MS = 10 * MIN;
/** Don't re-run the decision more often than this. */
const EVALUATE_EVERY_MS = 10_000;

export type CoachSettings = {
  nudgesEnabled: boolean;
  sensitivity: Sensitivity;
  minQuietMinutes: number;
  cooldownMinutes: number;
  dailyCap: number;
  activityStyle: ActivityStyle;
  posture: PostureSetting;
};

type ActiveBreak = { plan: BreakPlan; expiresAt: number };
type PendingNudge = { id: number; windowId: string; expiresAt: number; activityId: string };

export type CoachDeps = {
  db: BreatherDb;
  settings: () => CoachSettings;
  status: () => Status;
  publish: (channel: string, payload: unknown) => void;
  snoozedUntil: () => number | null;
  setSnoozedUntil: (until: number | null) => Promise<void>;
  log: (message: string) => void;
  now?: () => number;
};

function localMidnight(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function nudgeConfig(settings: CoachSettings): NudgeConfig {
  return {
    enabled: settings.nudgesEnabled,
    loopThreshold: LOOP_THRESHOLDS[settings.sensitivity] ?? LOOP_THRESHOLDS.normal,
    minQuietMs: Math.max(0, settings.minQuietMinutes) * MIN,
    cooldownMs: Math.max(1, settings.cooldownMinutes) * MIN,
    dismissCooldownMs: 10 * MIN,
    dailyCap: Math.max(0, Math.round(settings.dailyCap)),
    presenceInputMs: MIN,
    backoffAfter: 3,
  };
}

export function createCoach(deps: CoachDeps) {
  const now = deps.now ?? Date.now;
  let active: ActiveBreak | null = null;
  let pending: PendingNudge | null = null;
  let lastEvaluatedAt = 0;

  const interrupted = deps.db.interruptOpenBreaks(now());
  const ignored = deps.db.expireNudges(now(), now());
  if (interrupted + ignored > 0) {
    deps.log(`closed ${interrupted} interrupted breaks and ${ignored} unanswered nudges from the last run`);
  }

  function settle(at: number): void {
    if (pending !== null && at >= pending.expiresAt) {
      deps.db.respondNudge(pending.id, "ignored", at);
      pending = null;
    }
    if (active !== null && at >= active.expiresAt) {
      deps.db.finishBreak(active.plan.breakId, at, "interrupted", []);
      active = null;
    }
  }

  function history(at: number): NudgeHistory {
    // A withdrawn suggestion was taken back unanswered: it doesn't count.
    const recent = deps.db.recentNudges(20).filter((n) => n.outcome !== "withdrawn");
    let consecutiveDismissals = 0;
    for (const n of recent) {
      if (n.outcome === "accepted") break;
      if (n.outcome === "dismissed" || n.outcome === "ignored") consecutiveDismissals++;
    }
    const lastDismissed = recent.find((n) => n.outcome === "dismissed");
    return {
      lastShownAt: recent[0]?.shownAt ?? null,
      lastDismissedAt: lastDismissed?.respondedAt ?? null,
      shownToday: recent.filter((n) => n.shownAt >= localMidnight(at)).length,
      consecutiveDismissals,
      snoozedUntil: deps.snoozedUntil(),
      breakActive: active !== null,
      pending: pending !== null,
    };
  }

  /** The decision right now, and the facts behind it (for `status`). */
  function decide(status: Status, at: number): { decision: NudgeDecision; history: NudgeHistory } {
    settle(at);
    const h = history(at);
    const present = status.windows.filter((w) => w.present);
    const lastInputAt = present.reduce<number | null>(
      (latest, w) => (w.lastInputAt !== null && (latest === null || w.lastInputAt > latest) ? w.lastInputAt : latest),
      null,
    );
    const target = targetWindow(status);
    const viewing = status.windows.find((w) => w.windowId === target)?.threadId ?? null;
    const viewingRunning =
      viewing === null ? null : status.watched.find((t) => t.id === viewing)?.state === "running";
    const decision = decideNudge(
      { loopScore: status.loop.score, quiet: status.quiet, present: present.length > 0, lastInputAt, viewingRunning },
      h,
      nudgeConfig(deps.settings()),
      at,
    );
    return { decision, history: h };
  }

  /** The window the user is most likely looking at. */
  function targetWindow(status: Status): string | null {
    const byRecency = [...status.windows].sort(
      (a, b) => (b.lastInputAt ?? b.lastSeenAt) - (a.lastInputAt ?? a.lastSeenAt),
    );
    return (byRecency.find((w) => w.present) ?? byRecency[0])?.windowId ?? null;
  }

  /** Start of the current stretch without a break; null if there has never been one. */
  function stretchStartedAt(at: number): number | null {
    const lastBreak = deps.db.lastBreakAt();
    if (lastBreak === null) return null;
    return stretchStart(deps.db.visitsSince(at - STRETCH_LOOKBACK_MS), lastBreak, at);
  }

  /** The numbers the suggestion shows. */
  function facts(status: Status, at: number): InvitationFacts {
    const stretchStarted = stretchStartedAt(at);
    return {
      checks: status.loop.recent.skim + status.loop.recent.peek,
      runningCount: status.watched.filter((t) => t.state === "running").length,
      untilMs: status.quiet.quiet ? Math.round(status.quiet.untilMs) : 0,
      sinceBreakMs: stretchStarted === null ? null : Math.max(0, at - stretchStarted),
    };
  }

  /** A weighted-random activity that avoids what the last breaks did. */
  function choose(style: ActivityStyle, lean: "move" | "calm" | null) {
    const recentIds = deps.db.recentActivityIds(3);
    const recentAreas = recentIds
      .map((id) => activityById(id)?.area)
      .filter((area): area is Area => area !== undefined);
    return pickActivity({ style, posture: deps.settings().posture, recentIds, recentAreas, lean });
  }

  function leanNow(status: Status, at: number): "move" | "calm" | null {
    return breakLean({
      loopScore: status.loop.score,
      loopThreshold: nudgeConfig(deps.settings()).loopThreshold,
      stretchStartedAt: stretchStartedAt(at),
      now: at,
    });
  }

  function planBreak(input: {
    source: "nudge" | "manual";
    nudgeId: number | null;
    style: ActivityStyle;
    lean: "move" | "calm" | null;
    /** Play this activity (the one the suggestion showed) instead of picking. */
    activityId?: string;
    at: number;
  }): BreakPlan {
    const chosen = input.activityId === undefined ? undefined : activityById(input.activityId);
    const activity = chosen ?? choose(input.style, input.lean);
    const activityIds = [activity.id];
    const plannedSec = estimateSeconds(activity);
    const breakId = deps.db.startBreak({
      startedAt: input.at,
      source: input.source,
      nudgeId: input.nudgeId,
      style: input.style,
      plannedSec,
      activityIds,
    });
    const plan: BreakPlan = {
      breakId,
      source: input.source,
      activityIds,
      plannedSec,
      startedAt: input.at,
    };
    active = { plan, expiresAt: input.at + plannedSec * 1000 + BREAK_GRACE_MS };
    return plan;
  }

  return {
    get activeBreak(): BreakPlan | null {
      settle(now());
      return active?.plan ?? null;
    },

    decide(status: Status) {
      return decide(status, now());
    },

    /** The suggestion numbers right now (for "Preview the suggestion"). */
    facts(): InvitationFacts {
      return facts(deps.status(), now());
    },

    /** Called after window reports; nudges when the rule says so. */
    evaluate(): void {
      const at = now();
      if (at - lastEvaluatedAt < EVALUATE_EVERY_MS) return;
      lastEvaluatedAt = at;
      const status = deps.status();
      const { decision } = decide(status, at);
      if (!decision.nudge || !status.quiet.quiet) return;
      const windowId = targetWindow(status);
      if (windowId === null) return;
      const id = deps.db.insertNudge({
        shownAt: at,
        windowId,
        loopScore: status.loop.score,
        quietMs: Math.round(status.quiet.untilMs),
      });
      const activity = choose(deps.settings().activityStyle, leanNow(status, at));
      pending = { id, windowId, expiresAt: at + NUDGE_TTL_MS, activityId: activity.id };
      const payload: NudgePayload = {
        nudgeId: id,
        windowId,
        ...facts(status, at),
        activityId: activity.id,
        expiresAt: pending.expiresAt,
      };
      deps.publish("nudge", payload);
      deps.log(`nudged window ${windowId} (loop ${status.loop.score.toFixed(1)}, quiet ~${Math.round(status.quiet.untilMs / 1000)}s)`);
    },

    /** `activityId` is the activity the suggestion showed (possibly shuffled there). */
    async respond(
      nudgeId: number,
      action: "accept" | "dismiss" | "snooze" | "withdraw",
      activityId?: string,
    ): Promise<BreakPlan | null> {
      const at = now();
      const outcome: NudgeOutcome = (
        { accept: "accepted", dismiss: "dismissed", snooze: "snoozed", withdraw: "withdrawn" } as const
      )[action];
      const recorded = deps.db.respondNudge(nudgeId, outcome, at);
      const shown = pending?.id === nudgeId ? pending.activityId : undefined;
      if (pending?.id === nudgeId) pending = null;
      if (!recorded) return null; // already answered or expired
      if (action === "snooze") {
        await deps.setSnoozedUntil(at + 60 * MIN);
        return null;
      }
      if (action === "dismiss" || action === "withdraw") return null;
      if (active !== null) return active.plan;
      const status = deps.status();
      return planBreak({
        source: "nudge",
        nudgeId,
        style: deps.settings().activityStyle,
        lean: leanNow(status, at),
        activityId: activityId ?? shown,
        at,
      });
    },

    /** A break the user asked for (command palette or CLI). */
    startManual(style: "calm" | "move" | "surprise", activityId?: string): { plan: BreakPlan; windowId: string | null } {
      const at = now();
      settle(at);
      const status = deps.status();
      if (active !== null) return { plan: active.plan, windowId: targetWindow(status) };
      if (pending !== null) {
        deps.db.respondNudge(pending.id, "accepted", at);
        pending = null;
      }
      const plan = planBreak({
        source: "manual",
        nudgeId: null,
        style: style === "surprise" ? deps.settings().activityStyle : style,
        lean: null,
        activityId,
        at,
      });
      return { plan, windowId: targetWindow(status) };
    },

    finish(
      breakId: number,
      endedBy: Exclude<BreakEndedBy, "interrupted">,
      items: readonly { activityId: string; completed: boolean; skipped: boolean; repsDone: number | null }[],
    ): boolean {
      const at = now();
      const finished = deps.db.finishBreak(breakId, at, endedBy, items);
      if (active?.plan.breakId === breakId) active = null;
      return finished;
    },

    async snooze(until: number | null): Promise<void> {
      await deps.setSnoozedUntil(until);
    },
  };
}

export type Coach = ReturnType<typeof createCoach>;
