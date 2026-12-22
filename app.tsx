// bb-plugin-breather — frontend entry.
//
// Phase 0 (spike): an invisible app-wide overlay that reports what this
// window can observe to the server probe. It answers PLAN.md §11 Q1: does
// useBbContext().threadId follow the focused split pane, or the primary
// route? Both are reported side by side so `bb breather probe` shows it.
import { useEffect, useMemo, useRef } from "react";
import {
  definePluginApp,
  experimental_useSidebarThreads,
  useBbContext,
  useRpc,
  useSidebarSplitLayout,
} from "@get-bb/plugin-sdk/app";
import type { ProbeClientEvent, rpcContract } from "./server";

const FLUSH_MS = 2_000;
const INPUT_THROTTLE_MS = 30_000;
const BUSY = new Set(["starting", "active", "stopping", "pending"]);

/** Queues probe events and flushes them to the server in small batches. */
function useProbeQueue(windowId: string) {
  const rpc = useRpc<typeof rpcContract>();
  const queue = useRef<ProbeClientEvent[]>([]);

  useEffect(() => {
    let stopped = false;
    const flush = () => {
      const events = queue.current.splice(0, 50);
      if (events.length === 0) return;
      rpc.call("probe_report", { windowId, events }).catch(() => {
        // Spike: drop on failure rather than grow without bound.
      });
    };
    const timer = window.setInterval(() => {
      if (!stopped) flush();
    }, FLUSH_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      queue.current.push({ ts: Date.now(), kind: "unmount", data: {} });
      flush();
    };
  }, [rpc, windowId]);

  return (kind: ProbeClientEvent["kind"], data: ProbeClientEvent["data"]) => {
    if (queue.current.length >= 200) queue.current.shift();
    queue.current.push({ ts: Date.now(), kind, data });
  };
}

function ProbeOverlay() {
  const windowId = useMemo(() => Math.random().toString(36).slice(2, 8), []);
  const push = useProbeQueue(windowId);
  const pushRef = useRef(push);
  pushRef.current = push;

  const context = useBbContext();
  const split = useSidebarSplitLayout();
  const { status: listStatus, threads } = experimental_useSidebarThreads();

  // Mount + presence: visibility, window focus, throttled input.
  useEffect(() => {
    pushRef.current("mount", {
      visibility: document.visibilityState,
      hasFocus: document.hasFocus(),
      userAgent: navigator.userAgent.slice(0, 120),
    });
    const onVisibility = () =>
      pushRef.current("visibility", {
        visibility: document.visibilityState,
        hasFocus: document.hasFocus(),
      });
    let lastInput = 0;
    const onInput = (event: Event) => {
      const now = Date.now();
      if (now - lastInput < INPUT_THROTTLE_MS) return;
      lastInput = now;
      pushRef.current("input", { type: event.type });
    };
    const inputEvents = ["pointerdown", "keydown", "wheel"] as const;
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onVisibility);
    window.addEventListener("blur", onVisibility);
    for (const type of inputEvents) {
      window.addEventListener(type, onInput, { passive: true, capture: true });
    }
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onVisibility);
      window.removeEventListener("blur", onVisibility);
      for (const type of inputEvents) {
        window.removeEventListener(type, onInput, { capture: true });
      }
    };
  }, []);

  // Focus: route thread vs. focused split pane, with the focused thread's
  // live status at that moment.
  const focusedPane = split?.panes.find((pane) => pane.isFocused) ?? null;
  const paneThreads = split?.panes.map((pane) => pane.threadId ?? "-") ?? [];
  const focusKey = [
    context.threadId,
    context.experimental_pluginPanel?.pluginId ?? null,
    focusedPane?.paneId ?? null,
    focusedPane?.threadId ?? null,
    paneThreads.join(","),
  ].join("|");
  const threadsRef = useRef(threads);
  threadsRef.current = threads;
  useEffect(() => {
    const focusedThreadId = focusedPane?.threadId ?? context.threadId;
    const thread = threadsRef.current.find((t) => t.id === focusedThreadId);
    pushRef.current("focus", {
      routeThread: context.threadId,
      routeProject: context.projectId,
      pluginPanel: context.experimental_pluginPanel?.pluginId ?? null,
      paneCount: split?.panes.length ?? 1,
      focusedPane: focusedPane?.paneId ?? null,
      focusedPaneThread: focusedPane?.threadId ?? null,
      paneThreads,
      status: thread?.status ?? null,
      runtimeStatus: thread?.runtimeStatus ?? null,
      pendingInteraction: thread?.hasPendingInteraction ?? null,
      unread: thread?.isUnread ?? null,
      indicator: thread?.indicator ?? null,
    });
    // focusKey captures every value read above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);

  // Live thread summary: report when the aggregate picture changes, to
  // compare the frontend's view with the server's lifecycle events.
  const visible = threads.filter((t) => !t.isHidden && !t.isArchived);
  const busy = visible.filter((t) => BUSY.has(t.status));
  const waiting = visible.filter((t) => t.hasPendingInteraction);
  const unreadDone = visible.filter(
    (t) => t.isUnread && !BUSY.has(t.status) && !t.hasPendingInteraction,
  );
  const summaryKey = [
    listStatus,
    visible.length,
    busy.map((t) => t.id).join(","),
    waiting.map((t) => t.id).join(","),
    unreadDone.map((t) => t.id).join(","),
  ].join("|");
  useEffect(() => {
    if (listStatus !== "ready") return;
    pushRef.current("threads", {
      total: visible.length,
      busy: busy.map((t) => t.id).slice(0, 16),
      waiting: waiting.map((t) => t.id).slice(0, 16),
      unreadDone: unreadDone.map((t) => t.id).slice(0, 16),
    });
    // summaryKey captures every value read above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summaryKey]);

  return null;
}

export default definePluginApp((app) => {
  app.slots.experimental_appOverlay({ id: "probe", component: ProbeOverlay });
});
