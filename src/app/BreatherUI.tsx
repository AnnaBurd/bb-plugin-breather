// App-wide overlay that shows suggestions and runs breaks in this window.
//   idle  → nudge (realtime "nudge" for this window, only while the thread
//           on screen is working; taken back if you open a finished one)
//   idle  → break (accepted nudge, palette command, or `bb breather break`)
//   break: nothing else interrupts it, not even a thread that finishes
//
// Breaks start instantly: the activity is known in the window (the one the
// suggestion showed, or picked here), and the server records the break in
// the background.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  experimental_showErrorToast,
  experimental_useSidebarThreads,
  useRealtime,
  useRpc,
  useSettings,
} from "@get-bb/plugin-sdk/app";
import { activityById, type Activity } from "../core/activities.ts";
import { isBusy } from "../core/classify.ts";
import { type ActivityStyle, pickActivity, type PostureSetting } from "../core/routine.ts";
import type { rpcContract } from "../shared/contract.ts";
import {
  type BreakPlan,
  breakStartPayloadSchema,
  type NudgePayload,
  nudgePayloadSchema,
  REALTIME,
} from "../shared/schemas.ts";
import { BreakPlayer, type BreakItemResult } from "./BreakPlayer.tsx";
import {
  type BreatherRequest,
  getFocusedThread,
  onBreakRequest,
  onFocusedThread,
  recentActivities,
  rememberActivity,
  WINDOW_ID,
} from "./identity.ts";
import { Invitation } from "./Invitation.tsx";
import { CenteredPanel } from "./ui.tsx";

type Mode =
  | { kind: "idle" }
  | { kind: "nudge"; nudge: NudgePayload; activity: Activity }
  /** `plan` is null until the server has recorded the break. */
  | { kind: "break"; key: number; activity: Activity; plan: BreakPlan | null };

/** The nudge id of a suggestion opened with "Preview the suggestion". */
const PREVIEW_NUDGE = -1;

export function BreatherUI() {
  const rpc = useRpc<typeof rpcContract>();
  const { values } = useSettings();
  const posture: PostureSetting = values?.posture === "seated" ? "seated" : "any";
  const defaultAuto = values?.countingMode !== "manual";
  const style: ActivityStyle =
    values?.activityStyle === "calm" || values?.activityStyle === "move" ? values.activityStyle : "mixed";
  const [mode, setMode] = useState<Mode>({ kind: "idle" });
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const { threads } = experimental_useSidebarThreads();
  const threadsRef = useRef(threads);
  threadsRef.current = threads;

  // ---- breaks ---------------------------------------------------------------------
  const breakKey = useRef(0);
  /** Resolves to the recorded plan (or null) for the break on screen. */
  const planPromise = useRef<Promise<BreakPlan | null>>(Promise.resolve(null));

  /** Show the break now; attach the server's plan when it arrives. */
  const playBreak = useCallback((activity: Activity, recorded: Promise<BreakPlan | null>) => {
    const key = ++breakKey.current;
    rememberActivity(activity.id);
    setMode({ kind: "break", key, activity, plan: null });
    planPromise.current = recorded.then(
      (plan) => {
        const current = modeRef.current;
        if (plan !== null && current.kind === "break" && current.key === key) setMode({ ...current, plan });
        return plan;
      },
      (error: unknown) => {
        experimental_showErrorToast({ error, fallbackMessage: "Couldn't save the break" });
        return null;
      },
    );
  }, []);

  const pick = useCallback(
    () => pickActivity({ style, posture, recentIds: recentActivities(), recentAreas: [] }),
    [style, posture],
  );

  const start = useCallback(
    (request: BreatherRequest) => {
      if (modeRef.current.kind === "break") return;
      const activity = pick();
      if (request === "preview") {
        setMode({
          kind: "nudge",
          activity,
          nudge: {
            nudgeId: PREVIEW_NUDGE,
            windowId: WINDOW_ID,
            checks: 0,
            runningCount: 0,
            untilMs: 0,
            sinceBreakMs: null,
            activityId: activity.id,
            expiresAt: Date.now() + 2 * 60_000,
          },
        });
        // Show your real numbers once the server answers.
        rpc.call("suggestion_facts", {}).then(
          (facts) => {
            const current = modeRef.current;
            if (current.kind === "nudge" && current.nudge.nudgeId === PREVIEW_NUDGE) {
              setMode({ ...current, nudge: { ...current.nudge, ...facts } });
            }
          },
          () => {},
        );
        return;
      }
      playBreak(
        activity,
        rpc.call("break_start", { windowId: WINDOW_ID, style: request, activityId: activity.id }).then((r) => r.plan),
      );
    },
    [rpc, pick, playBreak],
  );
  useEffect(() => onBreakRequest(start), [start]);

  // ---- suggestions ------------------------------------------------------------
  /** False when the thread on screen is finished (being read), not working. */
  const onWorkingThread = useCallback((threadId: string | null): boolean => {
    if (threadId === null) return true;
    const thread = threadsRef.current.find((t) => t.id === threadId);
    return thread === undefined || isBusy(thread.status);
  }, []);

  const answer = useCallback(
    (action: "accept" | "dismiss" | "withdraw") => {
      const current = modeRef.current;
      if (current.kind !== "nudge") return;
      setMode({ kind: "idle" });
      const preview = current.nudge.nudgeId === PREVIEW_NUDGE;
      if (action === "accept") {
        const recorded = preview
          ? rpc.call("break_start", { windowId: WINDOW_ID, style: "surprise", activityId: current.activity.id }).then((r) => r.plan)
          : rpc
              .call("nudge_respond", { nudgeId: current.nudge.nudgeId, windowId: WINDOW_ID, action, activityId: current.activity.id })
              .then((r) => r.plan);
        playBreak(current.activity, recorded);
        return;
      }
      if (preview) return;
      rpc
        .call("nudge_respond", { nudgeId: current.nudge.nudgeId, windowId: WINDOW_ID, action })
        .catch((error: unknown) => experimental_showErrorToast({ error, fallbackMessage: "Couldn't reach Breather" }));
    },
    [rpc, playBreak],
  );

  useRealtime(REALTIME.nudge, (payload) => {
    const parsed = nudgePayloadSchema.safeParse(payload);
    if (!parsed.success || parsed.data.windowId !== WINDOW_ID) return;
    if (modeRef.current.kind !== "idle") return;
    const nudge = parsed.data;
    const activity = activityById(nudge.activityId) ?? pick();
    if (!onWorkingThread(getFocusedThread())) {
      // You just opened a finished thread: don't interrupt the reading.
      rpc.call("nudge_respond", { nudgeId: nudge.nudgeId, windowId: WINDOW_ID, action: "withdraw" }).catch(() => {});
      return;
    }
    setMode({ kind: "nudge", nudge, activity });
  });

  // Take the suggestion back the moment you open (or are on) a finished thread.
  const [focused, setFocused] = useState(getFocusedThread);
  useEffect(() => onFocusedThread(setFocused), []);
  const focusedStatus = threads.find((t) => t.id === focused)?.status;
  // A preview you asked for stays put wherever you are.
  const previewing = mode.kind === "nudge" && mode.nudge.nudgeId === PREVIEW_NUDGE;
  useEffect(() => {
    if (mode.kind === "nudge" && !previewing && !onWorkingThread(focused)) answer("withdraw");
  }, [mode.kind, previewing, focused, focusedStatus, onWorkingThread, answer]);

  const expire = useCallback(() => {
    if (modeRef.current.kind === "nudge") setMode({ kind: "idle" });
  }, []);

  useRealtime(REALTIME.breakStart, (payload) => {
    const parsed = breakStartPayloadSchema.safeParse(payload);
    if (!parsed.success) return;
    const { windowId, plan } = parsed.data;
    const forUs = windowId === null ? document.hasFocus() : windowId === WINDOW_ID;
    const activity = activityById(plan.activityIds[0] ?? "");
    if (!forUs || activity === undefined || modeRef.current.kind === "break") return;
    playBreak(activity, Promise.resolve(plan));
  });

  // ---- finishing ------------------------------------------------------------------
  const finish = (endedBy: "completed" | "user", items: BreakItemResult[]) => {
    if (modeRef.current.kind !== "break") return;
    setMode({ kind: "idle" });
    void planPromise.current.then((recorded) => {
      if (recorded === null) return;
      rpc
        .call("break_finish", { breakId: recorded.breakId, endedBy, items: items.slice(0, 12) })
        .catch((error: unknown) => experimental_showErrorToast({ error, fallbackMessage: "Couldn't save the break" }));
    });
  };

  const endBreak = useRef<(() => void) | null>(null);

  if (mode.kind === "nudge") {
    const dismiss = () => answer("dismiss");
    return (
      <CenteredPanel label="Take a breather?" width="min(400px, 100%)" onEscape={dismiss} onBackdrop={dismiss}>
        <Invitation activity={mode.activity} facts={mode.nudge} expiresAt={mode.nudge.expiresAt} onAccept={() => answer("accept")} onDismiss={dismiss} onExpire={expire} />
      </CenteredPanel>
    );
  }
  if (mode.kind === "break") {
    return (
      <CenteredPanel label="Breather" width="min(560px, 100%)" onEscape={() => endBreak.current?.()}>
        <BreakPlayer
          key={mode.key}
          activity={mode.activity}
          defaultAuto={defaultAuto}
          endRef={endBreak}
          onFinish={finish}
        />
      </CenteredPanel>
    );
  }
  return null;
}
