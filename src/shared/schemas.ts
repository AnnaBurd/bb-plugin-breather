// Wire schemas shared by the server and the app. Zod only (no SDK import),
// so the frontend bundle can validate realtime payloads with them.
import { z } from "zod";

export const id = z.string().min(1).max(64);

export const threadSnapshotSchema = z.object({
  id,
  status: z.string().max(32),
  pendingInteraction: z.boolean(),
  unread: z.boolean(),
  queuedFailed: z.boolean(),
  title: z.string().max(120),
  providerId: z.string().max(64),
});

export const ts = z.number().int().nonnegative();

export const trackEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("focus"),
    ts,
    threadId: id.nullable(),
    via: z.enum(["navigate", "pane"]),
    target: threadSnapshotSchema.nullable(),
  }),
  z.object({ type: z.literal("presence"), ts, visible: z.boolean(), focused: z.boolean() }),
  z.object({ type: z.literal("input"), ts }),
  z.object({ type: z.literal("threads"), ts, threads: z.array(threadSnapshotSchema).max(200) }),
  z.object({
    type: z.literal("snapshot"),
    ts,
    threadId: id.nullable(),
    visible: z.boolean(),
    focused: z.boolean(),
    target: threadSnapshotSchema.nullable(),
  }),
]);

export type TrackEvent = z.infer<typeof trackEventSchema>;
export type WireThreadSnapshot = z.infer<typeof threadSnapshotSchema>;

// ---- nudges and breaks ------------------------------------------------------

export const breakPlanSchema = z.object({
  breakId: z.number().int(),
  source: z.enum(["nudge", "manual"]),
  activityIds: z.array(z.string().max(64)).min(1).max(8),
  plannedSec: z.number().int().nonnegative(),
  startedAt: ts,
});
export type BreakPlan = z.infer<typeof breakPlanSchema>;

/** Realtime "nudge": shown only by the window it names. */
export const nudgePayloadSchema = z.object({
  nudgeId: z.number().int(),
  windowId: z.string(),
  /** Skims + peeks in the last 10 minutes. */
  checks: z.number().int().nonnegative(),
  runningCount: z.number().int().nonnegative(),
  /** Predicted time until the next thread needs the user. */
  untilMs: z.number().nonnegative(),
  /** The activity the suggestion previews; accepting plays it. */
  activityId: z.string().max(64),
  /** Since the last break ended or started; null if there has never been one. */
  sinceBreakMs: z.number().nonnegative().nullable().default(null),
  expiresAt: ts,
});
export type NudgePayload = z.infer<typeof nudgePayloadSchema>;

/** Realtime "break-start": a break started outside this window (CLI). */
export const breakStartPayloadSchema = z.object({
  /** The window that should play it; null means whichever window is in front. */
  windowId: z.string().nullable(),
  plan: breakPlanSchema,
});

export const REALTIME = { nudge: "nudge", breakStart: "break-start" } as const;

