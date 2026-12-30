// SQLite persistence: visits and turns. Ids, statuses and timestamps only.
import type Database from "better-sqlite3";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { classifyVisit } from "../core/classify.ts";
import type { TurnSample } from "../core/predict.ts";
import type { ArrivalState, VisitClass, VisitVia } from "../core/types.ts";
import type { ClosedVisit, OpenVisit, VisitStore } from "../core/visits.ts";

// Append-only: the index is the migration id. Never edit a shipped entry.
const MIGRATIONS = [
  `CREATE TABLE visits (
     id INTEGER PRIMARY KEY,
     window_id TEXT NOT NULL,
     thread_id TEXT NOT NULL,
     via TEXT NOT NULL,
     arrival TEXT NOT NULL,
     started_at INTEGER NOT NULL,
     ended_at INTEGER,
     dwell_ms INTEGER,
     acted INTEGER NOT NULL DEFAULT 0,
     class TEXT
   )`,
  `CREATE INDEX visits_started_at ON visits (started_at)`,
  `CREATE TABLE turns (
     id INTEGER PRIMARY KEY,
     thread_id TEXT NOT NULL,
     provider_id TEXT NOT NULL,
     started_at INTEGER NOT NULL,
     ended_at INTEGER,
     duration_ms INTEGER,
     outcome TEXT
   )`,
  `CREATE INDEX turns_started_at ON turns (started_at)`,
  // Nudges and breaks.
  `CREATE TABLE nudges (
     id INTEGER PRIMARY KEY,
     shown_at INTEGER NOT NULL,
     window_id TEXT NOT NULL,
     loop_score REAL NOT NULL,
     quiet_ms INTEGER NOT NULL,
     outcome TEXT,
     responded_at INTEGER
   )`,
  `CREATE TABLE breaks (
     id INTEGER PRIMARY KEY,
     started_at INTEGER NOT NULL,
     ended_at INTEGER,
     source TEXT NOT NULL,
     nudge_id INTEGER,
     style TEXT NOT NULL,
     planned_sec INTEGER NOT NULL,
     ended_by TEXT
   )`,
  `CREATE TABLE break_items (
     break_id INTEGER NOT NULL,
     position INTEGER NOT NULL,
     activity_id TEXT NOT NULL,
     completed INTEGER NOT NULL DEFAULT 0,
     skipped INTEGER NOT NULL DEFAULT 0,
     reps_done INTEGER,
     PRIMARY KEY (break_id, position)
   )`,
  // Visits that ended because the user left the PC with bb in front.
  `ALTER TABLE visits ADD COLUMN idle INTEGER NOT NULL DEFAULT 0`,
];

/** "withdrawn": taken back before it was answered (you opened a finished thread). */
export type NudgeOutcome = "accepted" | "dismissed" | "snoozed" | "ignored" | "withdrawn";
export type BreakEndedBy = "completed" | "user" | "interrupted";

export type NudgeRow = {
  id: number;
  shownAt: number;
  windowId: string;
  loopScore: number;
  quietMs: number;
  outcome: NudgeOutcome | null;
  respondedAt: number | null;
};

export type BreakRow = {
  id: number;
  startedAt: number;
  endedAt: number | null;
  source: "nudge" | "manual";
  style: string;
  plannedSec: number;
  endedBy: BreakEndedBy | null;
};

export type VisitRow = {
  id: number;
  windowId: string;
  threadId: string;
  via: VisitVia;
  arrival: ArrivalState;
  startedAt: number;
  endedAt: number | null;
  dwellMs: number | null;
  acted: boolean;
  cls: VisitClass | null;
  idle: boolean;
};

export type TurnRow = {
  threadId: string;
  providerId: string;
  startedAt: number;
  endedAt: number | null;
  durationMs: number | null;
  outcome: string | null;
};

type RawVisit = {
  id: number;
  window_id: string;
  thread_id: string;
  via: string;
  arrival: string;
  started_at: number;
  ended_at: number | null;
  dwell_ms: number | null;
  acted: number;
  class: string | null;
  idle: number;
};

type RawNudge = {
  id: number;
  shown_at: number;
  window_id: string;
  loop_score: number;
  quiet_ms: number;
  outcome: string | null;
  responded_at: number | null;
};

const toNudge = (r: RawNudge): NudgeRow => ({
  id: r.id,
  shownAt: r.shown_at,
  windowId: r.window_id,
  loopScore: r.loop_score,
  quietMs: r.quiet_ms,
  outcome: r.outcome as NudgeOutcome | null,
  respondedAt: r.responded_at,
});

export function openDatabase(bb: BbPluginApi) {
  const db: Database.Database = bb.storage.database();
  bb.storage.migrate(db, MIGRATIONS);

  const insertVisit = db.prepare(
    `INSERT INTO visits (window_id, thread_id, via, arrival, started_at)
     VALUES (@windowId, @threadId, @via, @arrival, @startedAt)`,
  );
  const closeVisit = db.prepare(
    `UPDATE visits SET ended_at = @endedAt, dwell_ms = @dwellMs, acted = @acted, class = @cls, idle = @idle
     WHERE id = @id AND ended_at IS NULL`,
  );
  const visitsSince = db.prepare(
    `SELECT * FROM visits WHERE started_at >= ? ORDER BY started_at`,
  );
  const recentVisits = db.prepare(
    `SELECT * FROM visits ORDER BY started_at DESC LIMIT ?`,
  );
  const insertTurn = db.prepare(
    `INSERT INTO turns (thread_id, provider_id, started_at) VALUES (?, ?, ?)`,
  );
  const abandonTurns = db.prepare(
    `UPDATE turns SET ended_at = ?, outcome = 'unknown' WHERE thread_id = ? AND ended_at IS NULL`,
  );
  const closeTurn = db.prepare(
    `UPDATE turns SET ended_at = @endedAt, duration_ms = @endedAt - started_at, outcome = @outcome
     WHERE id = (SELECT id FROM turns WHERE thread_id = @threadId AND ended_at IS NULL
                 ORDER BY started_at DESC LIMIT 1)`,
  );
  const openTurns = db.prepare(
    `SELECT thread_id, provider_id, started_at FROM turns WHERE ended_at IS NULL`,
  );
  const completedTurnsSince = db.prepare(
    `SELECT thread_id, provider_id, started_at, ended_at, duration_ms, outcome FROM turns
     WHERE ended_at IS NOT NULL AND started_at >= ? ORDER BY started_at`,
  );
  const turnSamples = db.prepare(
    `SELECT thread_id, provider_id, duration_ms, ended_at FROM turns
     WHERE outcome = 'completed' AND duration_ms IS NOT NULL
     ORDER BY ended_at DESC LIMIT ?`,
  );

  const toVisit = (row: RawVisit): VisitRow => ({
    id: row.id,
    windowId: row.window_id,
    threadId: row.thread_id,
    via: row.via as VisitVia,
    arrival: row.arrival as ArrivalState,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    dwellMs: row.dwell_ms,
    acted: row.acted === 1,
    cls: row.class as VisitClass | null,
    idle: row.idle === 1,
  });

  const visitStore: VisitStore = {
    open: (visit: OpenVisit) => Number(insertVisit.run(visit).lastInsertRowid),
    close: (rowId: number, visit: ClosedVisit) => {
      closeVisit.run({ id: rowId, ...visit, acted: visit.acted ? 1 : 0, idle: visit.idle ? 1 : 0 });
    },
  };

  return {
    visitStore,

    /**
     * Rows left open when the plugin last stopped. On a reload the new
     * instance starts before the old one disposes, so open rows are normal.
     *
     * - A visit opened within `recentMs` is closed now with its real
     *   duration and class: the window was showing it until the reload.
     *   Older ones (a crash or long outage) can't be measured: unknown.
     * - A turn stays open so its settled event still closes it; only turns
     *   older than `staleTurnMs` are written off as unknown.
     */
    closeDangling(
      now: number,
      options: { recentMs: number; staleTurnMs: number },
    ): { visits: number; measured: number; turns: number } {
      const open = db
        .prepare(`SELECT id, arrival, started_at, acted FROM visits WHERE ended_at IS NULL`)
        .all() as { id: number; arrival: string; started_at: number; acted: number }[];
      let measured = 0;
      for (const row of open) {
        const dwellMs = now - row.started_at;
        if (dwellMs >= 0 && dwellMs <= options.recentMs) {
          const acted = row.acted === 1;
          visitStore.close(row.id, {
            endedAt: now,
            dwellMs,
            acted,
            cls: classifyVisit({ arrival: row.arrival as ArrivalState, dwellMs, acted }),
          });
          measured += 1;
        } else {
          db.prepare(
            `UPDATE visits SET ended_at = started_at, dwell_ms = NULL, class = 'unknown' WHERE id = ?`,
          ).run(row.id);
        }
      }
      const turns = db
        .prepare(`UPDATE turns SET ended_at = ?, outcome = 'unknown' WHERE ended_at IS NULL AND started_at < ?`)
        .run(now, now - options.staleTurnMs).changes;
      return { visits: open.length, measured, turns };
    },

    visitsSince(since: number): VisitRow[] {
      return (visitsSince.all(since) as RawVisit[]).map(toVisit);
    },
    recentVisits(limit: number): VisitRow[] {
      return (recentVisits.all(limit) as RawVisit[]).map(toVisit);
    },

    startTurn(threadId: string, providerId: string, at: number): void {
      // A turn still open for this thread ended while we weren't listening
      // (missed settle): its length is unknown, keep it out of predictions.
      abandonTurns.run(at, threadId);
      insertTurn.run(threadId, providerId, at);
    },
    endTurn(threadId: string, at: number, outcome: string): void {
      closeTurn.run({ threadId, endedAt: at, outcome });
    },
    openTurns(): { threadId: string; providerId: string; startedAt: number }[] {
      return (
        openTurns.all() as { thread_id: string; provider_id: string; started_at: number }[]
      ).map((r) => ({ threadId: r.thread_id, providerId: r.provider_id, startedAt: r.started_at }));
    },
    turnsSince(since: number): TurnRow[] {
      return (
        completedTurnsSince.all(since) as {
          thread_id: string;
          provider_id: string;
          started_at: number;
          ended_at: number | null;
          duration_ms: number | null;
          outcome: string | null;
        }[]
      ).map((r) => ({
        threadId: r.thread_id,
        providerId: r.provider_id,
        startedAt: r.started_at,
        endedAt: r.ended_at,
        durationMs: r.duration_ms,
        outcome: r.outcome,
      }));
    },
    turnSamples(limit = 500): TurnSample[] {
      return (
        turnSamples.all(limit) as {
          thread_id: string;
          provider_id: string;
          duration_ms: number;
          ended_at: number;
        }[]
      ).map((r) => ({
        threadId: r.thread_id,
        providerId: r.provider_id,
        durationMs: r.duration_ms,
        endedAt: r.ended_at,
      }));
    },

    prune(before: number): { visits: number; turns: number } {
      db.prepare(`DELETE FROM nudges WHERE shown_at < ?`).run(before);
      db.prepare(
        `DELETE FROM break_items WHERE break_id IN (SELECT id FROM breaks WHERE started_at < ?)`,
      ).run(before);
      db.prepare(`DELETE FROM breaks WHERE started_at < ?`).run(before);
      const visits = db.prepare(`DELETE FROM visits WHERE started_at < ?`).run(before).changes;
      const turns = db.prepare(`DELETE FROM turns WHERE started_at < ?`).run(before).changes;
      return { visits, turns };
    },
    forget(): void {
      db.exec(
        `DELETE FROM visits; DELETE FROM turns; DELETE FROM nudges; DELETE FROM breaks; DELETE FROM break_items;`,
      );
    },

    // ---- nudges and breaks ----------------------------------------
    insertNudge(nudge: { shownAt: number; windowId: string; loopScore: number; quietMs: number }): number {
      return Number(
        db
          .prepare(
            `INSERT INTO nudges (shown_at, window_id, loop_score, quiet_ms)
             VALUES (@shownAt, @windowId, @loopScore, @quietMs)`,
          )
          .run(nudge).lastInsertRowid,
      );
    },
    /** Records the first answer only; later ones are ignored. */
    respondNudge(id: number, outcome: NudgeOutcome, at: number): boolean {
      return (
        db
          .prepare(`UPDATE nudges SET outcome = ?, responded_at = ? WHERE id = ? AND outcome IS NULL`)
          .run(outcome, at, id).changes === 1
      );
    },
    recentNudges(limit: number): NudgeRow[] {
      return (db.prepare(`SELECT * FROM nudges ORDER BY shown_at DESC LIMIT ?`).all(limit) as RawNudge[]).map(toNudge);
    },
    nudgesSince(since: number): NudgeRow[] {
      return (db.prepare(`SELECT * FROM nudges WHERE shown_at >= ? ORDER BY shown_at`).all(since) as RawNudge[]).map(toNudge);
    },
    /** Nudges never answered (window closed, server restarted) count as ignored. */
    expireNudges(before: number, at: number): number {
      return db
        .prepare(`UPDATE nudges SET outcome = 'ignored', responded_at = ? WHERE outcome IS NULL AND shown_at < ?`)
        .run(at, before).changes;
    },

    startBreak(input: {
      startedAt: number;
      source: "nudge" | "manual";
      nudgeId: number | null;
      style: string;
      plannedSec: number;
      activityIds: readonly string[];
    }): number {
      const insert = db.transaction(() => {
        const id = Number(
          db
            .prepare(
              `INSERT INTO breaks (started_at, source, nudge_id, style, planned_sec)
               VALUES (@startedAt, @source, @nudgeId, @style, @plannedSec)`,
            )
            .run(input).lastInsertRowid,
        );
        const item = db.prepare(`INSERT INTO break_items (break_id, position, activity_id) VALUES (?, ?, ?)`);
        input.activityIds.forEach((activityId, position) => item.run(id, position, activityId));
        return id;
      });
      return insert();
    },
    finishBreak(
      id: number,
      at: number,
      endedBy: BreakEndedBy,
      items: readonly { activityId: string; completed: boolean; skipped: boolean; repsDone: number | null }[],
    ): boolean {
      const finish = db.transaction(() => {
        const changed = db
          .prepare(`UPDATE breaks SET ended_at = ?, ended_by = ? WHERE id = ? AND ended_at IS NULL`)
          .run(at, endedBy, id).changes;
        if (changed === 0) return false;
        // The player may swap activities: replace the planned list with what ran.
        db.prepare(`DELETE FROM break_items WHERE break_id = ?`).run(id);
        const item = db.prepare(
          `INSERT INTO break_items (break_id, position, activity_id, completed, skipped, reps_done)
           VALUES (?, ?, ?, ?, ?, ?)`,
        );
        items.forEach((x, position) =>
          item.run(id, position, x.activityId, x.completed ? 1 : 0, x.skipped ? 1 : 0, x.repsDone),
        );
        return true;
      });
      return finish();
    },
    /** Breaks left open by a restart can't be finished any more. */
    interruptOpenBreaks(at: number): number {
      return db
        .prepare(`UPDATE breaks SET ended_at = ?, ended_by = 'interrupted' WHERE ended_at IS NULL`)
        .run(at).changes;
    },
    breaksSince(since: number): BreakRow[] {
      return (
        db.prepare(`SELECT * FROM breaks WHERE started_at >= ? ORDER BY started_at`).all(since) as {
          id: number;
          started_at: number;
          ended_at: number | null;
          source: string;
          style: string;
          planned_sec: number;
          ended_by: string | null;
        }[]
      ).map((r) => ({
        id: r.id,
        startedAt: r.started_at,
        endedAt: r.ended_at,
        source: r.source as "nudge" | "manual",
        style: r.style,
        plannedSec: r.planned_sec,
        endedBy: r.ended_by as BreakEndedBy | null,
      }));
    },
    lastBreakAt(): number | null {
      const row = db.prepare(`SELECT MAX(COALESCE(ended_at, started_at)) AS at FROM breaks`).get() as {
        at: number | null;
      };
      return row.at;
    },
    /** Activity ids from the last few breaks, most recent first. */
    recentActivityIds(breaks: number): string[] {
      return (
        db
          .prepare(
            `SELECT i.activity_id FROM break_items i
             JOIN (SELECT id FROM breaks ORDER BY started_at DESC LIMIT ?) b ON b.id = i.break_id
             ORDER BY i.break_id DESC, i.position DESC`,
          )
          .all(breaks) as { activity_id: string }[]
      ).map((r) => r.activity_id);
    },
  };
}

export type BreatherDb = ReturnType<typeof openDatabase>;
