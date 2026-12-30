import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { beforeEach, describe, it } from "node:test";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Status } from "../src/core/report.ts";
import { VisitTracker } from "../src/core/visits.ts";
import { createCoach, NUDGE_TTL_MS, type CoachSettings } from "../src/server/coach.ts";
import { openDatabase, type BreatherDb } from "../src/server/db.ts";

const Database = createRequire(import.meta.url)("better-sqlite3");
const MIN = 60_000;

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

const settings: CoachSettings = {
  nudgesEnabled: true,
  sensitivity: "normal",
  minQuietMinutes: 3,
  cooldownMinutes: 25,
  dailyCap: 6,
  activityStyle: "mixed",
  posture: "any",
};

function loopingStatus(now: number, patch: Partial<Status> = {}): Status {
  return {
    now,
    windows: [{ windowId: "w1", present: true, threadId: "a", lastInputAt: now - 2_000, lastSeenAt: now }],
    present: true,
    loop: { score: 5, recent: { attention: 0, productive: 0, skim: 4, peek: 2, dwell: 0, unknown: 0 } },
    watched: [
      { id: "a", title: "A", state: "running", prediction: null },
      { id: "b", title: "B", state: "running", prediction: null },
    ],
    quiet: { quiet: true, untilMs: 6 * MIN, runningIds: ["a", "b"] },
    threadsKnown: true,
    ...patch,
  };
}

describe("coach", () => {
  let db: BreatherDb;
  let clock: number;
  let status: Status;
  let published: { channel: string; payload: any }[];
  let snoozed: number | null;
  let coach: ReturnType<typeof createCoach>;

  beforeEach(() => {
    db = openDatabase(fakeBb());
    clock = 12 * 60 * MIN; // midday, day 1
    status = loopingStatus(clock);
    published = [];
    snoozed = null;
    coach = createCoach({
      db,
      settings: () => settings,
      status: () => status,
      publish: (channel, payload) => published.push({ channel, payload }),
      snoozedUntil: () => snoozed,
      setSnoozedUntil: async (until) => {
        snoozed = until;
      },
      log: () => {},
      now: () => clock,
    });
  });

  const advance = (ms: number) => {
    clock += ms;
    status = loopingStatus(clock);
  };

  it("nudges the present window once, with the checking facts", () => {
    coach.evaluate();
    assert.equal(published.length, 1);
    const { channel, payload } = published[0]!;
    assert.equal(channel, "nudge");
    assert.equal(payload.windowId, "w1");
    assert.equal(payload.checks, 6);
    assert.equal(payload.runningCount, 2);
    assert.equal(payload.expiresAt, clock + NUDGE_TTL_MS);
    // Pending: no second nudge while the first is on screen.
    advance(30_000);
    coach.evaluate();
    assert.equal(published.length, 1);
  });

  it("starts a break plan on accept and blocks nudges during it", async () => {
    coach.evaluate();
    const plan = await coach.respond(published[0]!.payload.nudgeId, "accept");
    assert.ok(plan !== null);
    assert.equal(plan!.source, "nudge");
    assert.deepEqual(plan!.activityIds, [published[0]!.payload.activityId], "plays the previewed activity");
    assert.equal(coach.activeBreak?.breakId, plan!.breakId);
    const { decision } = coach.decide(status);
    assert.deepEqual(decision, { nudge: false, blockedBy: "break-active" });
    // Finishing records what ran and ends the break.
    assert.equal(
      coach.finish(plan!.breakId, "completed", [{ activityId: plan!.activityIds[0]!, completed: true, skipped: false, repsDone: 10 }]),
      true,
    );
    assert.equal(coach.activeBreak, null);
    assert.deepEqual(db.recentActivityIds(1), [plan!.activityIds[0]]);
  });

  it("doesn't count a night away as time without a break", () => {
    const first = coach.startManual("calm");
    coach.finish(first.plan.breakId, "completed", []);
    advance(22 * 60 * MIN);
    db.visitStore.open({ windowId: "w1", threadId: "a", via: "navigate", arrival: "running", startedAt: clock - 20 * MIN });
    assert.equal(coach.facts().sinceBreakMs, 20 * MIN);
  });

  it("doesn't count time idle at the PC as time without a break", () => {
    const first = coach.startManual("calm");
    coach.finish(first.plan.breakId, "completed", []);
    const tracker = new VisitTracker(db.visitStore);
    const start = clock;
    tracker.apply("w1", { type: "snapshot", ts: start, threadId: "a", visible: true, focused: true, target: null });
    for (let m = 0; m <= 60; m += 5) tracker.apply("w1", { type: "input", ts: start + m * MIN });
    // Gone for 45 minutes with bb still in front, then back for 5.
    tracker.apply("w1", { type: "input", ts: start + 105 * MIN });
    advance(110 * MIN);
    assert.equal(coach.facts().sinceBreakMs, 5 * MIN);
  });

  it("plays a shuffled activity when the suggestion passes one", async () => {
    coach.evaluate();
    const plan = await coach.respond(published[0]!.payload.nudgeId, "accept", "calf-raises");
    assert.deepEqual(plan!.activityIds, ["calf-raises"]);
  });

  it("doesn't suggest while you read a finished thread", () => {
    const reading = loopingStatus(clock, {
      watched: [
        { id: "a", title: "A", state: "idle-read", prediction: null },
        { id: "b", title: "B", state: "running", prediction: null },
      ],
    });
    assert.deepEqual(coach.decide(reading).decision, { nudge: false, blockedBy: "reading" });
  });

  it("a withdrawn suggestion doesn't start the cooldown", async () => {
    coach.evaluate();
    await coach.respond(published[0]!.payload.nudgeId, "withdraw");
    assert.equal(db.recentNudges(1)[0]!.outcome, "withdrawn");
    assert.deepEqual(coach.decide(loopingStatus(clock)).decision, { nudge: true });
  });

  it("only records the first answer to a nudge", async () => {
    coach.evaluate();
    const id = published[0]!.payload.nudgeId;
    assert.equal(await coach.respond(id, "dismiss"), null);
    assert.equal(await coach.respond(id, "accept"), null);
    assert.equal(db.recentNudges(1)[0]!.outcome, "dismissed");
  });

  it("snoozes for an hour", async () => {
    coach.evaluate();
    await coach.respond(published[0]!.payload.nudgeId, "snooze");
    assert.equal(snoozed, clock + 60 * MIN);
    advance(30 * MIN);
    assert.equal(coach.decide(status).decision.nudge, false);
  });

  it("marks an unanswered nudge ignored and respects the cooldown after it", () => {
    coach.evaluate();
    advance(NUDGE_TTL_MS + 1);
    const { decision } = coach.decide(status);
    assert.equal(db.recentNudges(1)[0]!.outcome, "ignored");
    assert.equal(decision.nudge, false);
    assert.equal(decision.nudge === false && decision.blockedBy, "cooldown");
    advance(25 * MIN);
    coach.evaluate();
    assert.equal(published.length, 2);
  });

  it("does not nudge when the window is in the background", () => {
    status = loopingStatus(clock, {
      windows: [{ windowId: "w1", present: false, threadId: "a", lastInputAt: clock - 2_000, lastSeenAt: clock }],
    });
    coach.evaluate();
    assert.equal(published.length, 0);
  });

  it("starts a manual break even without a loop, and reuses a running one", () => {
    status = loopingStatus(clock, { loop: { score: 0, recent: { attention: 0, productive: 0, skim: 0, peek: 0, dwell: 0, unknown: 0 } } });
    const first = coach.startManual("calm");
    assert.equal(first.windowId, "w1");
    assert.equal(first.plan.source, "manual");
    const second = coach.startManual("move");
    assert.equal(second.plan.breakId, first.plan.breakId);
  });

  it("closes a break nobody finished after its plan plus grace", () => {
    const { plan } = coach.startManual("calm");
    advance(plan.plannedSec * 1000 + 11 * MIN);
    assert.equal(coach.activeBreak, null);
    assert.equal(db.breaksSince(0)[0]!.endedBy, "interrupted");
  });
});
