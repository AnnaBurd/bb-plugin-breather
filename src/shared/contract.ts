// RPC contract between the app overlays (one set per window) and the server.
// Both sides validate at the wire boundary; app code imports only the type.
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { breakPlanSchema, trackEventSchema, ts } from "./schemas.ts";

export * from "./schemas.ts";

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
      /** "withdraw": the window took it back (you opened a finished thread). */
      action: z.enum(["accept", "dismiss", "snooze", "withdraw"]),
      /** Accept with this activity (the one shown, or a shuffled one). */
      activityId: z.string().max(64).optional(),
    }),
    output: z.object({ plan: breakPlanSchema.nullable() }),
  },
  break_start: {
    input: z.object({
      windowId: z.string().min(1).max(40),
      style: z.enum(["calm", "move", "surprise"]),
      /** Play this activity instead of picking one. */
      activityId: z.string().max(64).optional(),
    }),
    output: z.object({ plan: breakPlanSchema }),
  },
  /** The numbers a suggestion would show now, for the preview. */
  suggestion_facts: {
    input: z.object({}),
    output: z.object({
      checks: z.number().int().nonnegative(),
      runningCount: z.number().int().nonnegative(),
      untilMs: z.number().nonnegative(),
      sinceBreakMs: z.number().nonnegative().nullable(),
    }),
  },
  break_finish: {
    input: z.object({
      breakId: z.number().int(),
      endedBy: z.enum(["completed", "user"]),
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
