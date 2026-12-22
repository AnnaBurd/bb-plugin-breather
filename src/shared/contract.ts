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
});
