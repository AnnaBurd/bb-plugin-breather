import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { beforeEach, describe, it } from "node:test";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { openDatabase, type BreatherDb } from "../src/server/db.ts";

// better-sqlite3 is a devDependency (bb provides it at runtime).
const Database = createRequire(import.meta.url)("better-sqlite3");

/** The slice of the plugin API openDatabase uses, over in-memory SQLite. */
function fakeBb(): BbPluginApi {
  const db = new Database(":memory:");
  return {
    storage: {
      database: () => db,
      migrate: (handle: { exec(sql: string): void }, statements: string[]) => {
        for (const statement of statements) handle.exec(statement);
      },
    },
  } as unknown as BbPluginApi;
}

const MIN = 60_000;
const options = { recentMs: 3 * MIN, staleTurnMs: 6 * 60 * MIN };

describe("closeDangling after a reload", () => {
  let db: BreatherDb;
  beforeEach(() => {
    db = openDatabase(fakeBb());
  });

  it("measures and classifies a visit the window was showing until the reload", () => {
    const id = db.visitStore.open({ windowId: "w", threadId: "a", via: "navigate", arrival: "running", startedAt: 10_000 });
    const result = db.closeDangling(10_000 + 20_000, options);
    assert.deepEqual(result, { visits: 1, measured: 1, turns: 0 });
    const [visit] = db.recentVisits(1);
    assert.equal(visit!.id, id);
    assert.equal(visit!.dwellMs, 20_000);
    assert.equal(visit!.cls, "peek");
  });

  it("writes off a visit left open by a long outage", () => {
    db.visitStore.open({ windowId: "w", threadId: "a", via: "navigate", arrival: "running", startedAt: 0 });
    db.closeDangling(60 * MIN, options);
    const [visit] = db.recentVisits(1);
    assert.equal(visit!.cls, "unknown");
    assert.equal(visit!.dwellMs, null);
  });

  it("keeps a running turn open so its settle still records the duration", () => {
    db.startTurn("a", "claude-code", 1_000);
    assert.equal(db.closeDangling(5_000, options).turns, 0);
    db.endTurn("a", 61_000, "completed");
    assert.deepEqual(db.turnSamples(), [
      { threadId: "a", providerId: "claude-code", durationMs: 60_000, endedAt: 61_000 },
    ]);
  });

  it("writes off turns older than the stale limit", () => {
    db.startTurn("a", "claude-code", 0);
    assert.equal(db.closeDangling(7 * 60 * MIN, options).turns, 1);
    assert.deepEqual(db.openTurns(), []);
  });

  it("abandons a turn whose settle was missed when the thread starts again", () => {
    db.startTurn("a", "claude-code", 0);
    db.startTurn("a", "claude-code", 10 * MIN);
    db.endTurn("a", 11 * MIN, "completed");
    assert.deepEqual(
      db.turnSamples().map((t) => t.durationMs),
      [MIN],
    );
  });

  it("leaves rows a concurrent close already finished alone", () => {
    const id = db.visitStore.open({ windowId: "w", threadId: "a", via: "navigate", arrival: "running", startedAt: 0 });
    db.closeDangling(1_000, options);
    // The old instance's dispose runs late: it must not overwrite.
    db.visitStore.close(id, { endedAt: 9_000, dwellMs: 9_000, acted: false, cls: "peek" });
    assert.equal(db.recentVisits(1)[0]!.dwellMs, 1_000);
  });
});
