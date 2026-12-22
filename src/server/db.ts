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
];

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
};

export function openDatabase(bb: BbPluginApi) {
  const db: Database.Database = bb.storage.database();
  bb.storage.migrate(db, MIGRATIONS);

  const insertVisit = db.prepare(
    `INSERT INTO visits (window_id, thread_id, via, arrival, started_at)
     VALUES (@windowId, @threadId, @via, @arrival, @startedAt)`,
  );
  const closeVisit = db.prepare(
    `UPDATE visits SET ended_at = @endedAt, dwell_ms = @dwellMs, acted = @acted, class = @cls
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
  });

  const visitStore: VisitStore = {
    open: (visit: OpenVisit) => Number(insertVisit.run(visit).lastInsertRowid),
    close: (rowId: number, visit: ClosedVisit) => {
      closeVisit.run({ id: rowId, ...visit, acted: visit.acted ? 1 : 0 });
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
      const visits = db.prepare(`DELETE FROM visits WHERE started_at < ?`).run(before).changes;
      const turns = db.prepare(`DELETE FROM turns WHERE started_at < ?`).run(before).changes;
      return { visits, turns };
    },
    forget(): void {
      db.exec(`DELETE FROM visits; DELETE FROM turns;`);
    },
  };
}

export type BreatherDb = ReturnType<typeof openDatabase>;
