// Status ("what's happening now") and stats ("how did the day go").
// Pure functions over plain rows so they are unit-testable.
import { arrivalState } from "./classify.ts";
import { loopScore } from "./loop.ts";
import { median, predictTurn, type Prediction, type TurnSample } from "./predict.ts";
import { quietWindow, type QuietWindow } from "./quiet.ts";
import type { ArrivalState, ThreadSnapshot, VisitClass, VisitVia } from "./types.ts";

export type ReportVisit = {
  threadId: string;
  via: VisitVia;
  startedAt: number;
  endedAt: number | null;
  dwellMs: number | null;
  cls: VisitClass | null;
};

export type ReportTurn = {
  threadId: string;
  providerId: string;
  startedAt: number;
  durationMs: number | null;
  outcome: string | null;
};

export type ReportWindow = {
  windowId: string;
  present: boolean;
  threadId: string | null;
  lastInputAt: number | null;
  lastSeenAt: number;
};

const CLASSES: readonly VisitClass[] = ["attention", "productive", "skim", "peek", "dwell", "unknown"];
const VIAS: readonly VisitVia[] = ["navigate", "pane", "return", "resume"];

function countBy<K extends string>(keys: readonly K[], values: readonly K[]): Record<K, number> {
  const counts = Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
  for (const value of values) counts[value] += 1;
  return counts;
}

// ---- status ----------------------------------------------------------------

export type StatusOptions = {
  /** Threads visited this recently form the watched set. */
  watchedMs: number;
  /** Window for the "recent" class counts. */
  recentMs: number;
};

export const DEFAULT_STATUS_OPTIONS: StatusOptions = {
  watchedMs: 60 * 60_000,
  recentMs: 10 * 60_000,
};

export type WatchedThread = {
  id: string;
  title: string;
  state: ArrivalState;
  prediction: Prediction | null;
};

export type Status = {
  now: number;
  windows: ReportWindow[];
  present: boolean;
  loop: { score: number; recent: Record<VisitClass, number> };
  watched: WatchedThread[];
  quiet: QuietWindow;
  threadsKnown: boolean;
};

export function buildStatus(
  input: {
    now: number;
    windows: ReportWindow[];
    visits: readonly ReportVisit[];
    threads: readonly ThreadSnapshot[] | null;
    openTurns: readonly { threadId: string; providerId: string; startedAt: number }[];
    samples: readonly TurnSample[];
  },
  options: StatusOptions = DEFAULT_STATUS_OPTIONS,
): Status {
  const { now } = input;
  const closed = input.visits.filter(
    (v): v is ReportVisit & { endedAt: number; cls: VisitClass } =>
      v.endedAt !== null && v.cls !== null,
  );
  const score = loopScore(
    closed.map((v) => ({ endedAt: v.endedAt, cls: v.cls, via: v.via })),
    now,
  );
  const recent = countBy(
    CLASSES,
    closed.filter((v) => now - v.endedAt <= options.recentMs).map((v) => v.cls),
  );

  const watchedIds = new Set(
    input.visits.filter((v) => now - v.startedAt <= options.watchedMs).map((v) => v.threadId),
  );
  for (const window of input.windows) {
    if (window.threadId !== null) watchedIds.add(window.threadId);
  }
  const threads = input.threads ?? [];
  const watchedSnapshots = threads.filter((t) => watchedIds.has(t.id));
  const openTurnByThread = new Map(input.openTurns.map((t) => [t.threadId, t]));
  const predictions = new Map<string, Prediction>();
  const watched: WatchedThread[] = watchedSnapshots.map((t) => {
    const state = arrivalState(t);
    let prediction: Prediction | null = null;
    if (state === "running") {
      const turn = openTurnByThread.get(t.id);
      prediction = predictTurn(
        {
          threadId: t.id,
          providerId: turn?.providerId ?? t.providerId,
          elapsedMs: turn === undefined ? null : now - turn.startedAt,
        },
        input.samples,
      );
      predictions.set(t.id, prediction);
    }
    return { id: t.id, title: t.title, state, prediction };
  });

  return {
    now,
    windows: input.windows,
    present: input.windows.some((w) => w.present),
    loop: { score, recent },
    watched,
    quiet: quietWindow(watchedSnapshots, predictions),
    threadsKnown: input.threads !== null,
  };
}

// ---- stats -----------------------------------------------------------------

export type Stats = {
  from: number;
  to: number;
  visits: number;
  /** Visits still in progress (no class yet). */
  openVisits: number;
  byClass: Record<VisitClass, number>;
  byVia: Record<VisitVia, number>;
  /** Skims + peeks: checking a thread that had nothing for you. */
  checks: number;
  /** Total time spent looking at threads (sum of measured visits). */
  presentMs: number;
  checksPerHour: number | null;
  /** Most checks inside any rolling window of `burstMs`. */
  busiestBurst: { checks: number; at: number | null };
  longestVisitMs: number;
  checksByHour: number[];
  turns: { completed: number; failed: number; medianMs: number | null; agentMs: number };
};

export function buildStats(
  input: {
    from: number;
    to: number;
    visits: readonly ReportVisit[];
    turns: readonly ReportTurn[];
    /** Local hour (0-23) of a timestamp; injected for testability. */
    hourOf: (ts: number) => number;
  },
  options: { burstMs: number; minPresentMsForRate: number } = {
    burstMs: 5 * 60_000,
    minPresentMsForRate: 10 * 60_000,
  },
): Stats {
  const visits = input.visits.filter((v) => v.startedAt >= input.from && v.startedAt < input.to);
  // A visit still in progress has no class yet; count it separately.
  const openVisits = visits.filter((v) => v.endedAt === null).length;
  const classes = visits.flatMap((v) => (v.endedAt === null ? [] : [v.cls ?? "unknown"]));
  const byClass = countBy(CLASSES, classes);
  const byVia = countBy(VIAS, visits.map((v) => v.via));
  const checkVisits = visits.filter(
    (v) => (v.cls === "skim" || v.cls === "peek") && v.endedAt !== null,
  );
  const checks = checkVisits.length;
  const presentMs = visits.reduce((sum, v) => sum + (v.dwellMs ?? 0), 0);

  const checkTimes = checkVisits.map((v) => v.endedAt!).sort((a, b) => a - b);
  let best = { checks: 0, at: null as number | null };
  for (let start = 0, end = 0; end < checkTimes.length; end++) {
    while (checkTimes[end]! - checkTimes[start]! > options.burstMs) start++;
    const count = end - start + 1;
    if (count > best.checks) best = { checks: count, at: checkTimes[start]! };
  }

  const checksByHour = new Array<number>(24).fill(0);
  for (const time of checkTimes) checksByHour[input.hourOf(time)]! += 1;

  const longestVisitMs = visits
    .filter((v) => v.cls === "productive" || v.cls === "dwell" || v.cls === "attention")
    .reduce((max, v) => Math.max(max, v.dwellMs ?? 0), 0);

  const turns = input.turns.filter((t) => t.startedAt >= input.from && t.startedAt < input.to);
  const completed = turns.filter((t) => t.outcome === "completed" && t.durationMs !== null);
  const failed = turns.filter((t) => t.outcome === "failed").length;
  const agentMs = turns.reduce(
    (sum, t) => sum + (t.outcome === "completed" || t.outcome === "failed" ? t.durationMs ?? 0 : 0),
    0,
  );

  return {
    from: input.from,
    to: input.to,
    visits: visits.length,
    openVisits,
    byClass,
    byVia,
    checks,
    presentMs,
    checksPerHour:
      presentMs >= options.minPresentMsForRate ? checks / (presentMs / 3_600_000) : null,
    busiestBurst: best,
    longestVisitMs,
    checksByHour,
    turns: {
      completed: completed.length,
      failed,
      medianMs: completed.length === 0 ? null : median(completed.map((t) => t.durationMs!)),
      agentMs,
    },
  };
}

