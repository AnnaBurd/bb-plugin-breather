// Shared domain types. Pure data: no SDK, no zod, so the core logic runs
// under `node --test` without a bundler.

/** One thread as a window sees it in bb's live sidebar list. */
export type ThreadSnapshot = {
  id: string;
  /** bb execution status: idle | pending | starting | active | stopping | error. */
  status: string;
  pendingInteraction: boolean;
  unread: boolean;
  queuedFailed: boolean;
  /** Display title, bounded; never message content. */
  title: string;
  providerId: string;
};

/** What the thread had for the user at the moment they arrived. */
export type ArrivalState =
  | "needs-input" // pending approval or question
  | "error" // failed turn or failed queued message
  | "running" // busy, nothing to answer yet
  | "unread" // finished with output the user has not seen
  | "idle-read" // finished and already seen: nothing new
  | "unknown"; // no snapshot for the thread

/** How the user got to the thread. */
export type VisitVia =
  | "navigate" // route change: sidebar click, link, keyboard
  | "pane" // focus moved to a thread already visible in a split
  | "return" // came back to bb (window shown or focused) on this thread
  | "resume"; // server reload re-learned an existing view; not a user action

/** What the visit amounted to, decided when it ends. */
export type VisitClass =
  | "attention" // arrived on something that needed the user
  | "productive" // the user started a turn or answered while here
  | "skim" // nothing for you, left in under ~1.5 s
  | "peek" // nothing for you, left within ~30 s without acting
  | "dwell" // stayed a while: reading or working, neutral
  | "unknown"; // arrival or duration unknown
