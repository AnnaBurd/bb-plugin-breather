import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { arrivalState, classifyVisit } from "../src/core/classify.ts";
import { loopScore, visitWeight } from "../src/core/loop.ts";
import { median, predictTurn, type TurnSample } from "../src/core/predict.ts";
import { quietWindow } from "../src/core/quiet.ts";
import { buildStats, buildStatus, type ReportVisit } from "../src/core/report.ts";
import type { ThreadSnapshot } from "../src/core/types.ts";

const MIN = 60_000;

function thread(id: string, patch: Partial<ThreadSnapshot> = {}): ThreadSnapshot {
  return {
    id,
    status: "idle",
    pendingInteraction: false,
    unread: false,
    queuedFailed: false,
    title: id,
    providerId: "claude-code",
    ...patch,
  };
}

describe("arrivalState", () => {
  it("ranks needs-input and error above running", () => {
    assert.equal(arrivalState(thread("a", { status: "active", pendingInteraction: true })), "needs-input");
    assert.equal(arrivalState(thread("a", { status: "active", queuedFailed: true })), "error");
    assert.equal(arrivalState(thread("a", { status: "error" })), "error");
  });
  it("treats a busy unread thread as running", () => {
    assert.equal(arrivalState(thread("a", { status: "active", unread: true })), "running");
    assert.equal(arrivalState(thread("a", { status: "starting" })), "running");
  });
  it("separates unread from already-read idle threads", () => {
    assert.equal(arrivalState(thread("a", { unread: true })), "unread");
    assert.equal(arrivalState(thread("a")), "idle-read");
    assert.equal(arrivalState(undefined), "unknown");
  });
});

describe("classifyVisit", () => {
  it("never calls a visit to something that needs the user a peek", () => {
    for (const arrival of ["needs-input", "error", "unread"] as const) {
      assert.equal(classifyVisit({ arrival, dwellMs: 400, acted: false }), "attention");
    }
  });
  it("splits nothing-for-you visits by dwell", () => {
    assert.equal(classifyVisit({ arrival: "running", dwellMs: 900, acted: false }), "skim");
    assert.equal(classifyVisit({ arrival: "idle-read", dwellMs: 5_000, acted: false }), "peek");
    assert.equal(classifyVisit({ arrival: "running", dwellMs: 45_000, acted: false }), "dwell");
  });
  it("counts acting as productive and missing facts as unknown", () => {
    assert.equal(classifyVisit({ arrival: "running", dwellMs: 900, acted: true }), "productive");
    assert.equal(classifyVisit({ arrival: "unknown", dwellMs: 900, acted: false }), "unknown");
    assert.equal(classifyVisit({ arrival: "running", dwellMs: null, acted: false }), "unknown");
  });
});

describe("loopScore", () => {
  it("weights skims above peeks, halves pane hops, ignores resume", () => {
    assert.equal(visitWeight("skim", "navigate"), 1.5);
    assert.equal(visitWeight("peek", "navigate"), 1);
    assert.equal(visitWeight("peek", "pane"), 0.5);
    assert.equal(visitWeight("skim", "resume"), 0);
    assert.equal(visitWeight("productive", "navigate"), 0);
  });
  it("decays with a five-minute half-life and drops old visits", () => {
    const now = 100 * MIN;
    assert.equal(loopScore([{ endedAt: now, cls: "peek", via: "navigate" }], now), 1);
    const halfLife = loopScore([{ endedAt: now - 5 * MIN, cls: "peek", via: "navigate" }], now);
    assert.ok(Math.abs(halfLife - 0.5) < 1e-9);
    assert.equal(loopScore([{ endedAt: now - 31 * MIN, cls: "peek", via: "navigate" }], now), 0);
  });
  it("scores a real loop burst well above a single glance", () => {
    const now = 100 * MIN;
    const burst = Array.from({ length: 18 }, (_, i) => ({
      endedAt: now - i * 1_400,
      cls: "skim" as const,
      via: "navigate" as const,
    }));
    assert.ok(loopScore(burst, now) > 20);
  });
});

describe("predictTurn", () => {
  const sample = (threadId: string, durationMs: number, endedAt: number, providerId = "claude-code"): TurnSample => ({
    threadId,
    providerId,
    durationMs,
    endedAt,
  });

  it("uses the median of the thread's own turns once it has three", () => {
    const history = [sample("a", 60_000, 1), sample("a", 120_000, 2), sample("a", 600_000, 3)];
    const p = predictTurn({ threadId: "a", providerId: "claude-code", elapsedMs: 30_000 }, history);
    assert.equal(p.basis, "thread");
    assert.equal(p.expectedMs, 120_000);
    assert.equal(p.remainingMs, 90_000);
  });
  it("falls back to provider, then global, then a default", () => {
    const providerHistory = Array.from({ length: 5 }, (_, i) => sample(`t${i}`, 30_000, i));
    assert.equal(predictTurn({ threadId: "a", providerId: "claude-code", elapsedMs: null }, providerHistory).basis, "provider");
    assert.equal(predictTurn({ threadId: "a", providerId: "codex", elapsedMs: null }, providerHistory).basis, "global");
    const p = predictTurn({ threadId: "a", providerId: "codex", elapsedMs: null }, []);
    assert.equal(p.basis, "default");
    assert.equal(p.remainingMs, null);
  });
  it("treats a turn past the usual length as a long one, not as finishing", () => {
    // Usual turns are short, but this one has run 6 minutes.
    const short = [sample("a", 30_000, 1), sample("a", 40_000, 2), sample("a", 50_000, 3)];
    const p = predictTurn({ threadId: "a", providerId: "x", elapsedMs: 6 * MIN }, short);
    assert.equal(p.expectedMs, 40_000);
    assert.equal(p.remainingMs, 3 * MIN);
  });
  it("uses the past turns that ran longer when there are enough", () => {
    const history = [1, 2, 4, 8, 10].map((m, i) => sample("a", m * MIN, i));
    // 3 min in: turns of 4, 8 and 10 min ran longer; median 8 min → 5 min left.
    const p = predictTurn({ threadId: "a", providerId: "x", elapsedMs: 3 * MIN }, history);
    assert.equal(p.remainingMs, 5 * MIN);
  });
  it("never predicts negative time left", () => {
    const p = predictTurn({ threadId: "a", providerId: "x", elapsedMs: 10 * MIN }, []);
    assert.equal(p.remainingMs, 5 * MIN);
  });
  it("computes medians for even and odd lengths", () => {
    assert.equal(median([3, 1, 2]), 2);
    assert.equal(median([4, 1, 2, 3]), 2.5);
    assert.ok(Number.isNaN(median([])));
  });
});

describe("quietWindow", () => {
  const prediction = (remainingMs: number) => ({ expectedMs: remainingMs, remainingMs, basis: "thread" as const, samples: 3 });

  it("is quiet while everything runs or is read, until the soonest finish", () => {
    const q = quietWindow(
      [thread("a", { status: "active" }), thread("b", { status: "active" }), thread("c")],
      new Map([["a", prediction(4 * MIN)], ["b", prediction(2 * MIN)]]),
    );
    assert.deepEqual(q, { quiet: true, untilMs: 2 * MIN, runningIds: ["a", "b"] });
  });
  it("is not quiet when any watched thread needs the user", () => {
    const q = quietWindow([thread("a", { status: "active" }), thread("b", { unread: true })], new Map());
    assert.deepEqual(q, { quiet: false, reason: "attention", ids: ["b"] });
  });
  it("is not quiet when nothing runs or nothing is watched", () => {
    assert.equal(quietWindow([thread("a")], new Map()).quiet, false);
    assert.deepEqual(quietWindow([], new Map()), { quiet: false, reason: "no-watched", ids: [] });
  });
});

describe("buildStatus", () => {
  it("watches visited threads and predicts the running ones", () => {
    const now = 1_000 * MIN;
    const visits: ReportVisit[] = [
      { threadId: "a", via: "navigate", startedAt: now - 2 * MIN, endedAt: now - 2 * MIN + 800, dwellMs: 800, cls: "skim" },
      { threadId: "b", via: "navigate", startedAt: now - MIN, endedAt: now - MIN + 5_000, dwellMs: 5_000, cls: "peek" },
      { threadId: "old", via: "navigate", startedAt: now - 120 * MIN, endedAt: now - 119 * MIN, dwellMs: MIN, cls: "dwell" },
    ];
    const status = buildStatus({
      now,
      windows: [{ windowId: "w", present: true, threadId: "b", lastInputAt: now, lastSeenAt: now }],
      visits,
      threads: [thread("a", { status: "active" }), thread("b"), thread("old", { status: "active" })],
      openTurns: [{ threadId: "a", providerId: "claude-code", startedAt: now - 30_000 }],
      samples: [],
    });
    assert.deepEqual(status.watched.map((t) => t.id), ["a", "b"]);
    assert.equal(status.loop.recent.skim, 1);
    assert.equal(status.loop.recent.peek, 1);
    assert.equal(status.quiet.quiet, true);
    assert.equal(status.watched[0]!.prediction?.remainingMs, 90_000);
  });
});

describe("buildStats", () => {
  it("counts checks, the busiest burst, and turn time", () => {
    const base = 10 * 60 * MIN;
    const visits: ReportVisit[] = [
      ...Array.from({ length: 6 }, (_, i): ReportVisit => ({
        threadId: `t${i % 3}`,
        via: "navigate",
        startedAt: base + i * 2_000,
        endedAt: base + i * 2_000 + 1_000,
        dwellMs: 1_000,
        cls: i % 2 === 0 ? "skim" : "peek",
      })),
      { threadId: "t0", via: "navigate", startedAt: base + 60 * MIN, endedAt: base + 80 * MIN, dwellMs: 20 * MIN, cls: "productive" },
    ];
    const stats = buildStats({
      from: base,
      to: base + 120 * MIN,
      visits,
      turns: [
        { threadId: "t0", providerId: "p", startedAt: base, durationMs: 60_000, outcome: "completed" },
        { threadId: "t1", providerId: "p", startedAt: base, durationMs: 180_000, outcome: "completed" },
        { threadId: "t2", providerId: "p", startedAt: base, durationMs: 10_000, outcome: "failed" },
      ],
      hourOf: () => 10,
    });
    assert.equal(stats.checks, 6);
    assert.equal(stats.byClass.skim, 3);
    assert.equal(stats.busiestBurst.checks, 6);
    assert.equal(stats.longestVisitMs, 20 * MIN);
    assert.equal(stats.checksByHour[10], 6);
    assert.equal(stats.turns.completed, 2);
    assert.equal(stats.turns.failed, 1);
    assert.equal(stats.turns.medianMs, 120_000);
    assert.equal(stats.turns.agentMs, 250_000);
    assert.ok(stats.checksPerHour !== null);
  });
  it("counts a visit still in progress as open, not unknown", () => {
    const stats = buildStats({
      from: 0,
      to: 10 * MIN,
      visits: [
        { threadId: "a", via: "return", startedAt: 1_000, endedAt: 7_000, dwellMs: 6_000, cls: "attention" },
        { threadId: "a", via: "return", startedAt: 8_000, endedAt: null, dwellMs: null, cls: null },
      ],
      turns: [],
      hourOf: () => 0,
    });
    assert.equal(stats.visits, 2);
    assert.equal(stats.openVisits, 1);
    assert.equal(stats.byClass.unknown, 0);
    assert.equal(stats.byClass.attention, 1);
  });
});
