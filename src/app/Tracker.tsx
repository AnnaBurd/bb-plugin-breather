// Invisible app-wide overlay, one per bb window. Reports to the server:
//   focus     — the settled focused thread (focused split pane, else route)
//   presence  — window visible + focused
//   input     — throttled "the user is doing something"
//   threads   — the live thread list, when its relevant facts change
//   snapshot  — full state, when the server doesn't know this window
// See docs/DESIGN.md (Findings) for why focus is derived this way.
import { useEffect, useRef } from "react";
import {
  experimental_useSidebarThreads,
  useBbContext,
  useRpc,
  useSidebarSplitLayout,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "../shared/contract.ts";
import type { TrackEvent, WireThreadSnapshot } from "../shared/schemas.ts";
import { setFocusedThread, WINDOW_ID } from "./identity.ts";

const FLUSH_MS = 2_000;
const HEARTBEAT_MS = 60_000;
/** Absorbs the ~300 ms route lag behind the split layout (docs/DESIGN.md, Findings). */
const FOCUS_SETTLE_MS = 250;
const INPUT_THROTTLE_MS = 10_000;
const MAX_QUEUE = 300;
const MAX_THREADS = 200;

function toSnapshot(thread: PluginSidebarThread): WireThreadSnapshot {
  return {
    id: thread.id,
    status: thread.status,
    pendingInteraction: thread.hasPendingInteraction,
    unread: thread.isUnread,
    queuedFailed: thread.queuedWork === "failed",
    title: thread.displayTitle.slice(0, 120),
    providerId: thread.providerId.slice(0, 64),
  };
}

function isPresent(): boolean {
  return document.visibilityState === "visible" && document.hasFocus();
}

export function Tracker() {
  const rpc = useRpc<typeof rpcContract>();
  const windowId = WINDOW_ID;

  const context = useBbContext();
  const split = useSidebarSplitLayout();
  const { status: listStatus, threads } = experimental_useSidebarThreads();

  // Latest values for callbacks that outlive a render.
  const threadsRef = useRef(threads);
  threadsRef.current = threads;
  const focusRef = useRef<string | null>(null);
  const queue = useRef<TrackEvent[]>([]);
  /** Set once the first focus settles; the server also asks for one. */
  const pendingSnapshot = useRef(false);

  const snapshotOf = (threadId: string | null): WireThreadSnapshot | null => {
    if (threadId === null) return null;
    const thread = threadsRef.current.find((t) => t.id === threadId);
    return thread === undefined ? null : toSnapshot(thread);
  };
  const snapshotOfRef = useRef(snapshotOf);
  snapshotOfRef.current = snapshotOf;

  const push = (event: TrackEvent) => {
    if (queue.current.length >= MAX_QUEUE) queue.current.shift();
    queue.current.push(event);
  };
  const pushRef = useRef(push);
  pushRef.current = push;

  // ---- flushing, heartbeat, snapshot on request ---------------------------
  useEffect(() => {
    let stopped = false;
    let lastSent = 0;
    let inFlight = false;
    const flush = async (force: boolean) => {
      if (inFlight) return;
      if (pendingSnapshot.current) {
        pendingSnapshot.current = false;
        const threadId = focusRef.current;
        queue.current.push({
          type: "snapshot",
          ts: Date.now(),
          threadId,
          visible: document.visibilityState === "visible",
          focused: document.hasFocus(),
          target: snapshotOfRef.current(threadId),
        });
      }
      const now = Date.now();
      if (queue.current.length === 0 && !(force || now - lastSent >= HEARTBEAT_MS)) return;
      const events = queue.current.splice(0, 100);
      inFlight = true;
      try {
        const result = await rpc.call("track", { windowId, sentAt: Date.now(), events });
        lastSent = Date.now();
        if (result.needsSnapshot) pendingSnapshot.current = true;
      } catch {
        // Server unavailable or reloading: keep the newest events and ask
        // for a fresh snapshot next time, which re-establishes state.
        queue.current.unshift(...events.slice(-50));
        if (queue.current.length > MAX_QUEUE) queue.current.splice(0, queue.current.length - MAX_QUEUE);
        pendingSnapshot.current = true;
      } finally {
        inFlight = false;
      }
    };
    const timer = window.setInterval(() => {
      if (!stopped) void flush(false);
    }, FLUSH_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      pushRef.current({ type: "presence", ts: Date.now(), visible: false, focused: false });
      void flush(true);
    };
  }, [rpc, windowId]);

  // ---- presence and input -------------------------------------------------
  useEffect(() => {
    let last = isPresent();
    const onPresence = () => {
      const visible = document.visibilityState === "visible";
      const focused = document.hasFocus();
      const now = visible && focused;
      if (now === last) return;
      last = now;
      pushRef.current({ type: "presence", ts: Date.now(), visible, focused });
    };
    let lastInput = 0;
    const onInput = () => {
      const now = Date.now();
      if (now - lastInput < INPUT_THROTTLE_MS) return;
      lastInput = now;
      pushRef.current({ type: "input", ts: now });
    };
    const inputEvents = ["pointerdown", "keydown", "wheel"] as const;
    document.addEventListener("visibilitychange", onPresence);
    window.addEventListener("focus", onPresence);
    window.addEventListener("blur", onPresence);
    for (const type of inputEvents) {
      window.addEventListener(type, onInput, { passive: true, capture: true });
    }
    return () => {
      document.removeEventListener("visibilitychange", onPresence);
      window.removeEventListener("focus", onPresence);
      window.removeEventListener("blur", onPresence);
      for (const type of inputEvents) {
        window.removeEventListener(type, onInput, { capture: true });
      }
    };
  }, []);

  // ---- focus ----------------------------------------------------------------
  const focusedThreadId =
    split !== null
      ? (split.panes.find((pane) => pane.isFocused)?.threadId ?? null)
      : context.threadId;
  const visibleThreadIds = split?.panes.map((pane) => pane.threadId) ?? [context.threadId];
  const visibleRef = useRef<(string | null)[]>([]);
  const initialized = useRef(false);

  // Share the thread on screen right away (no settle delay), so the break UI
  // can take a suggestion back the moment you open a finished thread.
  useEffect(() => setFocusedThread(focusedThreadId), [focusedThreadId]);

  useEffect(() => {
    const previouslyVisible = visibleRef.current;
    visibleRef.current = visibleThreadIds;
    const timer = window.setTimeout(() => {
      if (!initialized.current) {
        // The view the window opened on is not a user switch: send it as
        // part of a snapshot (a "resume" visit) instead of a focus event.
        initialized.current = true;
        focusRef.current = focusedThreadId;
        pendingSnapshot.current = true;
        return;
      }
      if (focusedThreadId === focusRef.current) return;
      // A hop to a thread that was already on screen in a split is a pane
      // hop; anything else is navigation.
      const via =
        split !== null && focusedThreadId !== null && previouslyVisible.includes(focusedThreadId)
          ? "pane"
          : "navigate";
      focusRef.current = focusedThreadId;
      pushRef.current({
        type: "focus",
        ts: Date.now() - FOCUS_SETTLE_MS,
        threadId: focusedThreadId,
        via,
        target: snapshotOfRef.current(focusedThreadId),
      });
    }, FOCUS_SETTLE_MS);
    return () => window.clearTimeout(timer);
    // visibleThreadIds/split are read for classification only; focus drives it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusedThreadId]);

  // ---- thread list ------------------------------------------------------------
  const relevant = threads
    .filter((t) => !t.isHidden && !t.isArchived)
    .slice(0, MAX_THREADS);
  const signature = relevant
    .map((t) => `${t.id}:${t.status}:${+t.hasPendingInteraction}:${+t.isUnread}:${t.queuedWork}`)
    .join("|");
  useEffect(() => {
    if (listStatus !== "ready") return;
    pushRef.current({ type: "threads", ts: Date.now(), threads: relevant.map(toSnapshot) });
    // signature captures every fact sent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listStatus, signature]);

  return null;
}
