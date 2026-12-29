// The nudge rule (docs/DESIGN.md): suggest a break only when the user is
// looping, every watched thread is busy for a while, the thread they're
// looking at is working (not finished and being read), and they haven't
// been nudged recently. Pure, so `status` can explain exactly why not.
import type { QuietWindow } from "./quiet.ts";

export type Sensitivity = "low" | "normal" | "high";

/** Loop score needed to nudge, by sensitivity (about N peeks in a few minutes). */
export const LOOP_THRESHOLDS: Record<Sensitivity, number> = {
  low: 6,
  normal: 4,
  high: 2.5,
};

export type NudgeConfig = {
  enabled: boolean;
  loopThreshold: number;
  minQuietMs: number;
  cooldownMs: number;
  /** After "Not now", wait at least this long. */
  dismissCooldownMs: number;
  dailyCap: number;
  /** The user must have touched bb this recently. */
  presenceInputMs: number;
  /** This many dismissals in a row double the cooldown. */
  backoffAfter: number;
};

export type NudgeHistory = {
  lastShownAt: number | null;
  lastDismissedAt: number | null;
  shownToday: number;
  /** Dismissed or ignored nudges since the last accepted one. */
  consecutiveDismissals: number;
  snoozedUntil: number | null;
  breakActive: boolean;
  /** A nudge is on screen, waiting for an answer. */
  pending: boolean;
};

export type NudgeSignals = {
  loopScore: number;
  quiet: QuietWindow;
  present: boolean;
  lastInputAt: number | null;
  /**
   * Whether the thread on screen is running. false: it's finished and
   * being read, so never interrupt. null: no thread on screen.
   */
  viewingRunning?: boolean | null;
};

export type NudgeBlocker =
  | "disabled"
  | "break-active"
  | "pending"
  | "snoozed"
  | "daily-cap"
  | "cooldown"
  | "not-present"
  | "reading"
  | "loop-low"
  | "not-quiet"
  | "quiet-too-short";

export type NudgeDecision =
  | { nudge: true }
  | { nudge: false; blockedBy: NudgeBlocker; untilAt?: number };

export function cooldownUntil(history: NudgeHistory, config: NudgeConfig): number | null {
  const factor = history.consecutiveDismissals >= config.backoffAfter ? 2 : 1;
  const afterShown =
    history.lastShownAt === null ? null : history.lastShownAt + config.cooldownMs * factor;
  const afterDismissed =
    history.lastDismissedAt === null ? null : history.lastDismissedAt + config.dismissCooldownMs * factor;
  if (afterShown === null) return afterDismissed;
  if (afterDismissed === null) return afterShown;
  return Math.max(afterShown, afterDismissed);
}

export function decideNudge(
  signals: NudgeSignals,
  history: NudgeHistory,
  config: NudgeConfig,
  now: number,
): NudgeDecision {
  if (!config.enabled) return { nudge: false, blockedBy: "disabled" };
  if (history.breakActive) return { nudge: false, blockedBy: "break-active" };
  if (history.pending) return { nudge: false, blockedBy: "pending" };
  if (history.snoozedUntil !== null && now < history.snoozedUntil) {
    return { nudge: false, blockedBy: "snoozed", untilAt: history.snoozedUntil };
  }
  if (history.shownToday >= config.dailyCap) return { nudge: false, blockedBy: "daily-cap" };
  const cooldown = cooldownUntil(history, config);
  if (cooldown !== null && now < cooldown) {
    return { nudge: false, blockedBy: "cooldown", untilAt: cooldown };
  }
  const recentInput =
    signals.lastInputAt !== null && now - signals.lastInputAt <= config.presenceInputMs;
  if (!signals.present || !recentInput) return { nudge: false, blockedBy: "not-present" };
  if (signals.viewingRunning === false) return { nudge: false, blockedBy: "reading" };
  if (signals.loopScore < config.loopThreshold) return { nudge: false, blockedBy: "loop-low" };
  if (!signals.quiet.quiet) return { nudge: false, blockedBy: "not-quiet" };
  if (signals.quiet.untilMs < config.minQuietMs) return { nudge: false, blockedBy: "quiet-too-short" };
  return { nudge: true };
}

/** Which way a nudged break should lean (docs/DESIGN.md, Breaks). */
export function breakLean(
  input: { loopScore: number; loopThreshold: number; stretchStartedAt: number | null; now: number },
): "move" | "calm" | null {
  if (input.loopScore >= input.loopThreshold * 2) return "calm";
  if (input.stretchStartedAt === null || input.now - input.stretchStartedAt >= 90 * 60_000) return "move";
  return null;
}
