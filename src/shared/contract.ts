// RPC contract between the app overlay (one per window) and the server.
// Both schemas run at the wire boundary; app code imports only the type.
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

const id = z.string().min(1).max(64);

export const threadSnapshotSchema = z.object({
  id,
  status: z.string().max(32),
  pendingInteraction: z.boolean(),
  unread: z.boolean(),
  queuedFailed: z.boolean(),
  title: z.string().max(120),
  providerId: z.string().max(64),
});

const ts = z.number().int().nonnegative();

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

// ---- Phase 2: nudges and breaks -------------------------------------------

export const breakPlanSchema = z.object({
  breakId: z.number().int(),
  source: z.enum(["nudge", "manual"]),
  activityIds: z.array(z.string().max(64)).min(1).max(8),
  /** Threads to watch for the callback: the break ends when one needs you. */
  watchedIds: z.array(id).max(100),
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
  breakMinutes: z.number().positive(),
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

export const rpcContract = defineRpcContract({
  track: {
    input: z.object({
      windowId: z.string().min(1).max(40),
      /** Client clock when the batch was sent, to correct clock skew. */
      sentAt: ts,
      events: z.array(trackEventSchema).max(100),
    }),
    output: z.object({
      /** The server does not know this window (first report, or it reloaded). */
      needsSnapshot: z.boolean(),
    }),
  },
  nudge_respond: {
    input: z.object({
      nudgeId: z.number().int(),
      windowId: z.string().min(1).max(40),
      action: z.enum(["accept", "dismiss", "snooze"]),
    }),
    output: z.object({ plan: breakPlanSchema.nullable() }),
  },
  break_start: {
    input: z.object({
      windowId: z.string().min(1).max(40),
      style: z.enum(["calm", "move", "surprise"]),
    }),
    output: z.object({ plan: breakPlanSchema }),
  },
  break_finish: {
    input: z.object({
      breakId: z.number().int(),
      endedBy: z.enum(["completed", "user", "callback"]),
      items: z
        .array(
          z.object({
            activityId: z.string().max(64),
            completed: z.boolean(),
            skipped: z.boolean(),
            repsDone: z.number().int().nonnegative().nullable(),
          }),
        )
        .max(12),
    }),
    output: z.object({ ok: z.boolean() }),
  },
});
