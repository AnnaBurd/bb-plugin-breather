// Per-window visit state machine. A *visit* is one continuous stretch of
// the user looking at one thread while the window is visible and focused.
// A window left in front with no input is not being looked at: the visit
// ends at the last input, and the next input starts a new one.
// Storage is injected so the machine is unit-testable.
import { arrivalState, classifyVisit, type ClassifyThresholds, DEFAULT_THRESHOLDS } from "./classify.ts";
import { IDLE_MS } from "./stretch.ts";
import type { ArrivalState, ThreadSnapshot, VisitClass, VisitVia } from "./types.ts";

export type TrackerEvent =
  | { type: "focus"; ts: number; threadId: string | null; via: "navigate" | "pane"; target: ThreadSnapshot | null }
  | { type: "presence"; ts: number; visible: boolean; focused: boolean }
  | { type: "input"; ts: number }
  | { type: "threads"; ts: number; threads: ThreadSnapshot[] }
  | {
      type: "snapshot";
      ts: number;
      threadId: string | null;
      visible: boolean;
      focused: boolean;
      target: ThreadSnapshot | null;
    };

export type OpenVisit = {
  windowId: string;
  threadId: string;
  via: VisitVia;
  arrival: ArrivalState;
  startedAt: number;
};

export type ClosedVisit = {
  endedAt: number;
  dwellMs: number;
  acted: boolean;
  cls: VisitClass;
  /** Ended because the user stopped touching the PC with bb in front. */
  idle?: boolean;
};

export interface VisitStore {
  open(visit: OpenVisit): number;
  close(id: number, visit: ClosedVisit): void;
}

type ActiveVisit = OpenVisit & { id: number; acted: boolean };

export type WindowState = {
  windowId: string;
  lastSeenAt: number;
  visible: boolean;
  focused: boolean;
  threadId: string | null;
  lastInputAt: number | null;
  visit: ActiveVisit | null;
  /** In front, but the user stepped away from the PC; no visit is open. */
  idle: boolean;
};

export type TrackerOptions = {
  /** A window that has not reported for this long is gone. */
  staleMs: number;
  /** Input this recent makes a turn start count as the user acting. */
  actedInputMs: number;
  /** In front without input for this long: the user stepped away. */
  idleMs: number;
  thresholds: ClassifyThresholds;
};

export const DEFAULT_TRACKER_OPTIONS: TrackerOptions = {
  staleMs: 3 * 60_000,
  actedInputMs: 60_000,
  idleMs: IDLE_MS,
  thresholds: DEFAULT_THRESHOLDS,
};

export class VisitTracker {
  readonly windows = new Map<string, WindowState>();
  /** The latest live thread list any window reported. */
  threads: { at: number; list: ThreadSnapshot[] } | null = null;

  private readonly store: VisitStore;
  private readonly options: TrackerOptions;

  // Plain fields, not parameter properties: Node's type stripping (used by
  // `npm test`) only accepts erasable TypeScript syntax.
  constructor(store: VisitStore, options: TrackerOptions = DEFAULT_TRACKER_OPTIONS) {
    this.store = store;
    this.options = options;
  }

  knows(windowId: string): boolean {
    return this.windows.has(windowId);
  }

  /** Record that a window is alive (heartbeat or any report). */
  touch(windowId: string, at: number): WindowState {
    let state = this.windows.get(windowId);
    if (state === undefined) {
      // Unknown window: it is producing events, so assume it is in front
      // until its snapshot says otherwise.
      state = {
        windowId,
        lastSeenAt: at,
        visible: true,
        focused: true,
        threadId: null,
        lastInputAt: null,
        visit: null,
        idle: false,
      };
      this.windows.set(windowId, state);
    }
    state.lastSeenAt = Math.max(state.lastSeenAt, at);
    return state;
  }

  apply(windowId: string, event: TrackerEvent): void {
    const state = this.touch(windowId, event.ts);
    // Before the event itself: an input after a long pause ends the pause,
    // it doesn't stretch the old visit across it.
    this.closeIfIdle(state, event.ts);
    switch (event.type) {
      case "focus": {
        if (event.threadId === state.threadId) return;
        this.closeVisit(state, event.ts);
        state.threadId = event.threadId;
        if (isPresent(state) && event.threadId !== null) {
          this.openVisit(state, event.threadId, event.via, event.target, event.ts);
        }
        return;
      }
      case "presence": {
        const wasPresent = isPresent(state);
        state.visible = event.visible;
        state.focused = event.focused;
        const nowPresent = isPresent(state);
        if (wasPresent && !nowPresent) this.closeVisit(state, event.ts);
        if (!wasPresent && nowPresent && state.threadId !== null) {
          this.openVisit(state, state.threadId, "return", null, event.ts);
        }
        return;
      }
      case "input": {
        state.lastInputAt = event.ts;
        // Back at the PC. "resume": the thread was already on screen, so
        // this is not a switch and doesn't count toward the loop.
        if (state.idle && isPresent(state) && state.threadId !== null) {
          this.openVisit(state, state.threadId, "resume", null, event.ts);
        }
        state.idle = false;
        return;
      }
      case "threads": {
        if (this.threads === null || event.ts >= this.threads.at) {
          this.threads = { at: event.ts, list: event.threads };
        }
        return;
      }
      case "snapshot": {
        // While idle there is no visit, and a repeated view is not a return.
        const sameView =
          (state.visit !== null || state.idle) && state.threadId === event.threadId;
        state.visible = event.visible;
        state.focused = event.focused;
        if (sameView && isPresent(state)) return;
        this.closeVisit(state, event.ts);
        state.threadId = event.threadId;
        if (isPresent(state) && event.threadId !== null) {
          this.openVisit(state, event.threadId, "resume", event.target, event.ts);
        }
        return;
      }
    }
  }

  /**
   * A turn started in this thread. It counts as the user acting only in a
   * window that is on the thread and saw input recently: turns also start
   * from queued messages, automations and child threads waking a parent.
   */
  markActed(threadId: string, now: number): void {
    for (const state of this.windows.values()) {
      if (state.visit?.threadId !== threadId) continue;
      if (state.lastInputAt === null) continue;
      if (now - state.lastInputAt > this.options.actedInputMs) continue;
      state.visit.acted = true;
    }
  }

  /** Close visits of idle windows and of windows that stopped reporting; returns removed ids. */
  expireStale(now: number): string[] {
    const removed: string[] = [];
    for (const [windowId, state] of this.windows) {
      if (now - state.lastSeenAt <= this.options.staleMs) {
        this.closeIfIdle(state, now);
        continue;
      }
      this.closeVisit(state, state.lastSeenAt);
      this.windows.delete(windowId);
      removed.push(windowId);
    }
    return removed;
  }

  closeAll(now: number): void {
    for (const state of this.windows.values()) this.closeVisit(state, now);
    this.windows.clear();
  }

  snapshotFor(threadId: string): ThreadSnapshot | undefined {
    return this.threads?.list.find((t) => t.id === threadId);
  }

  private openVisit(
    state: WindowState,
    threadId: string,
    via: VisitVia,
    target: ThreadSnapshot | null,
    at: number,
  ): void {
    const snapshot = target?.id === threadId ? target : this.snapshotFor(threadId);
    const open: OpenVisit = {
      windowId: state.windowId,
      threadId,
      via,
      arrival: arrivalState(snapshot),
      startedAt: at,
    };
    state.visit = { ...open, id: this.store.open(open), acted: false };
    state.idle = false;
  }

  /** End the visit at the last sign of the user once they've been idle. */
  private closeIfIdle(state: WindowState, now: number): void {
    const visit = state.visit;
    if (visit === null) return;
    const lastSignAt = Math.max(visit.startedAt, state.lastInputAt ?? 0);
    if (now - lastSignAt < this.options.idleMs) return;
    state.visit = null;
    state.idle = true;
    this.store.close(visit.id, {
      endedAt: lastSignAt,
      dwellMs: lastSignAt - visit.startedAt,
      acted: visit.acted,
      // Classified by how long the thread stayed up: opening a thread and
      // walking off is not a skim.
      cls: classifyVisit(
        { arrival: visit.arrival, dwellMs: now - visit.startedAt, acted: visit.acted },
        this.options.thresholds,
      ),
      idle: true,
    });
  }

  private closeVisit(state: WindowState, at: number): void {
    const visit = state.visit;
    if (visit === null) return;
    state.visit = null;
    const dwellMs = Math.max(0, at - visit.startedAt);
    this.store.close(visit.id, {
      endedAt: visit.startedAt + dwellMs,
      dwellMs,
      acted: visit.acted,
      cls: classifyVisit(
        { arrival: visit.arrival, dwellMs, acted: visit.acted },
        this.options.thresholds,
      ),
    });
  }
}

export function isPresent(state: Pick<WindowState, "visible" | "focused">): boolean {
  return state.visible && state.focused;
}
