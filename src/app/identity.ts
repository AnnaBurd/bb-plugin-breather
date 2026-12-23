// Module-level state shared by this window's overlays and commands. One
// instance per loaded frontend bundle, so a plugin reload gets a new id and
// the server asks for a fresh snapshot.

/** This window's id in reports to the server. */
export const WINDOW_ID = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export type BreakStyleRequest = "calm" | "move" | "surprise";
/** A break style, or "preview" to show the suggestion without recording it. */
export type BreatherRequest = BreakStyleRequest | "preview";
type Listener = (request: BreatherRequest) => void;

const listeners = new Set<Listener>();

/** Ask the mounted break UI to start a break (from a palette command). */
export function requestBreak(request: BreatherRequest): boolean {
  for (const listener of listeners) listener(request);
  return listeners.size > 0;
}

export function onBreakRequest(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// ---- the thread on screen ----------------------------------------------------

type FocusListener = (threadId: string | null) => void;
let focusedThread: string | null = null;
const focusListeners = new Set<FocusListener>();

/** The Tracker reports the settled focused thread here. */
export function setFocusedThread(threadId: string | null): void {
  if (threadId === focusedThread) return;
  focusedThread = threadId;
  for (const listener of focusListeners) listener(threadId);
}

export function getFocusedThread(): string | null {
  return focusedThread;
}

export function onFocusedThread(listener: FocusListener): () => void {
  focusListeners.add(listener);
  return () => {
    focusListeners.delete(listener);
  };
}

// ---- recently played activities (so instant breaks still rotate) --------------

const RECENT_KEY = "breather.recentActivities";

export function recentActivities(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string").slice(0, 5) : [];
  } catch {
    return [];
  }
}

export function rememberActivity(id: string): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...recentActivities().filter((x) => x !== id)].slice(0, 5)));
  } catch {
    // Storage can be unavailable; rotation then just relies on randomness.
  }
}

// ---- the last closing words shown (so the next one differs) --------------------

const CLOSING_KEY = "breather.lastClosing";

export function lastClosing(): number | null {
  try {
    const value = Number(localStorage.getItem(CLOSING_KEY) ?? "NaN");
    return Number.isInteger(value) ? value : null;
  } catch {
    return null;
  }
}

export function rememberClosing(index: number): void {
  try {
    localStorage.setItem(CLOSING_KEY, String(index));
  } catch {
    // Without storage a repeat is merely possible.
  }
}
