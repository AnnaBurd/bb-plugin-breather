// App-wide overlay that shows suggestions and runs breaks in this window.
//   idle  → nudge (realtime "nudge" for this window)
//   idle  → break (accepted nudge, palette command, or `bb breather break`)
//   break → callback banner when a watched thread starts needing the user
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  experimental_showErrorToast,
  experimental_useSidebarThreads,
  useBbNavigate,
  useRealtime,
  useRpc,
  useSettings,
} from "@get-bb/plugin-sdk/app";
import { activityById, type Activity } from "../core/activities.ts";
import { arrivalState, needsUser } from "../core/classify.ts";
import type { ActivityStyle, PostureSetting } from "../core/routine.ts";
import type { rpcContract } from "../shared/contract.ts";
import {
  type BreakPlan,
  breakStartPayloadSchema,
  type NudgePayload,
  nudgePayloadSchema,
  REALTIME,
} from "../shared/schemas.ts";
import { BreakPlayer, type BreakItemResult, type Callback } from "./BreakPlayer.tsx";
import { type BreakStyleRequest, onBreakRequest, WINDOW_ID } from "./identity.ts";
import { NudgeCard } from "./NudgeCard.tsx";
import { CenteredPanel } from "./ui.tsx";

type Mode =
  | { kind: "idle" }
  | { kind: "nudge"; nudge: NudgePayload }
  | { kind: "break"; plan: BreakPlan; routine: Activity[] };

function routineOf(plan: BreakPlan): Activity[] {
  return plan.activityIds.map(activityById).filter((a): a is Activity => a !== undefined);
}

export function BreatherUI() {
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const { values } = useSettings();
  const posture: PostureSetting = values?.posture === "seated" ? "seated" : "any";
  const defaultAuto = values?.countingMode !== "manual";
  const style: ActivityStyle =
    values?.activityStyle === "calm" || values?.activityStyle === "move" ? values.activityStyle : "mixed";
  const [mode, setMode] = useState<Mode>({ kind: "idle" });
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const showBreak = useCallback((plan: BreakPlan) => {
    const routine = routineOf(plan);
    if (routine.length === 0) return;
    setMode({ kind: "break", plan, routine });
  }, []);

  // ---- incoming suggestions and breaks --------------------------------------
  useRealtime(REALTIME.nudge, (payload) => {
    const parsed = nudgePayloadSchema.safeParse(payload);
    if (!parsed.success || parsed.data.windowId !== WINDOW_ID) return;
    if (modeRef.current.kind !== "idle") return;
    setMode({ kind: "nudge", nudge: parsed.data });
  });
  useRealtime(REALTIME.breakStart, (payload) => {
    const parsed = breakStartPayloadSchema.safeParse(payload);
    if (!parsed.success) return;
    const { windowId, plan } = parsed.data;
    const forUs = windowId === null ? document.hasFocus() : windowId === WINDOW_ID;
    if (!forUs || modeRef.current.kind === "break") return;
    showBreak(plan);
  });

  const start = useCallback(
    (style: BreakStyleRequest) => {
      if (modeRef.current.kind === "break") return;
      rpc.call("break_start", { windowId: WINDOW_ID, style }).then(
        ({ plan }) => showBreak(plan),
        (error: unknown) => experimental_showErrorToast({ error, fallbackMessage: "Couldn't start a break" }),
      );
    },
    [rpc, showBreak],
  );
  useEffect(() => onBreakRequest(start), [start]);

  // ---- nudge answers ----------------------------------------------------------
  const answer = (action: "accept" | "dismiss" | "snooze") => {
    const current = modeRef.current;
    if (current.kind !== "nudge") return;
    setMode({ kind: "idle" });
    rpc.call("nudge_respond", { nudgeId: current.nudge.nudgeId, windowId: WINDOW_ID, action }).then(
      ({ plan }) => {
        if (plan !== null) showBreak(plan);
      },
      (error: unknown) => experimental_showErrorToast({ error, fallbackMessage: "Couldn't reach Breather" }),
    );
  };
  const expire = useCallback(() => {
    if (modeRef.current.kind === "nudge") setMode({ kind: "idle" });
  }, []);

  // ---- callback: a watched thread starts needing the user ---------------------
  const { threads } = experimental_useSidebarThreads();
  const plan = mode.kind === "break" ? mode.plan : null;
  const watched = useMemo(() => new Set(plan?.watchedIds ?? []), [plan]);
  const needing = threads
    .filter((t) => watched.has(t.id))
    .filter((t) =>
      needsUser(
        arrivalState({
          id: t.id,
          status: t.status,
          pendingInteraction: t.hasPendingInteraction,
          unread: t.isUnread,
          queuedFailed: t.queuedWork === "failed",
          title: t.displayTitle,
          providerId: t.providerId,
        }),
      ),
    );
  const needingKey = needing.map((t) => t.id).join(",");
  /** Threads that already needed the user when the break started don't call back. */
  const baseline = useRef<Set<string> | null>(null);
  const [callback, setCallback] = useState<Callback | null>(null);
  useEffect(() => {
    if (plan === null) {
      baseline.current = null;
      setCallback(null);
      return;
    }
    const ids = new Set(needing.map((t) => t.id));
    if (baseline.current === null) {
      baseline.current = ids;
      return;
    }
    // A thread that stops needing the user may call back again later.
    for (const id of baseline.current) if (!ids.has(id)) baseline.current.delete(id);
    const fresh = needing.find((t) => !baseline.current!.has(t.id));
    if (fresh !== undefined && callback === null) {
      setCallback({ threadId: fresh.id, title: fresh.displayTitle });
    }
    // needingKey captures the facts read from `needing`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, needingKey]);

  // ---- finishing ------------------------------------------------------------------
  const finish = (endedBy: "completed" | "user" | "callback", items: BreakItemResult[]) => {
    const current = modeRef.current;
    if (current.kind !== "break") return;
    setMode({ kind: "idle" });
    rpc
      .call("break_finish", { breakId: current.plan.breakId, endedBy, items: items.slice(0, 12) })
      .catch((error: unknown) => experimental_showErrorToast({ error, fallbackMessage: "Couldn't save the break" }));
  };

  if (mode.kind === "nudge") {
    return (
      <NudgeCard
        nudge={mode.nudge}
        onAccept={() => answer("accept")}
        onDismiss={() => answer("dismiss")}
        onSnooze={() => answer("snooze")}
        onExpire={expire}
      />
    );
  }
  if (mode.kind === "break") {
    return (
      <CenteredPanel label="Breather break">
        <BreakPlayer
          key={mode.plan.breakId}
          routine={mode.routine}
          style={style}
          posture={posture}
          defaultAuto={defaultAuto}
          callback={callback}
          onFinish={finish}
          onOpenCallback={(items) => {
            const target = callback;
            finish("callback", items);
            if (target !== null) navigate.toThread(target.threadId);
          }}
        />
      </CenteredPanel>
    );
  }
  return null;
}
