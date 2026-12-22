// Module-level state shared by this window's overlays and commands. One
// instance per loaded frontend bundle, so a plugin reload gets a new id and
// the server asks for a fresh snapshot.

/** This window's id in reports to the server. */
export const WINDOW_ID = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export type BreakStyleRequest = "calm" | "move" | "surprise";
type Listener = (style: BreakStyleRequest) => void;

const listeners = new Set<Listener>();

/** Ask the mounted break UI to start a break (from a palette command). */
export function requestBreak(style: BreakStyleRequest): boolean {
  for (const listener of listeners) listener(style);
  return listeners.size > 0;
}

export function onBreakRequest(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
