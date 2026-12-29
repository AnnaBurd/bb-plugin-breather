import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { breakLean, cooldownUntil, decideNudge, type NudgeConfig, type NudgeHistory, type NudgeSignals } from "../src/core/nudge.ts";

const MIN = 60_000;
const NOW = 1_000 * MIN;

const config: NudgeConfig = {
  enabled: true,
  loopThreshold: 4,
  minQuietMs: 3 * MIN,
  cooldownMs: 25 * MIN,
  dismissCooldownMs: 10 * MIN,
  dailyCap: 6,
  presenceInputMs: MIN,
  backoffAfter: 3,
};

const fresh: NudgeHistory = {
  lastShownAt: null,
  lastDismissedAt: null,
  shownToday: 0,
  consecutiveDismissals: 0,
  snoozedUntil: null,
  breakActive: false,
  pending: false,
};

const looping: NudgeSignals = {
  loopScore: 5,
  quiet: { quiet: true, untilMs: 6 * MIN, runningIds: ["a", "b"] },
  present: true,
  lastInputAt: NOW - 5_000,
};

const blocked = (signals: NudgeSignals, history: NudgeHistory = fresh, cfg: NudgeConfig = config) => {
  const d = decideNudge(signals, history, cfg, NOW);
  return d.nudge ? "nudge" : d.blockedBy;
};

describe("decideNudge", () => {
  it("nudges a present, looping user during a long enough quiet window", () => {
    assert.equal(blocked(looping), "nudge");
  });
  it("needs a loop, a quiet window, and enough quiet time", () => {
    assert.equal(blocked({ ...looping, loopScore: 3.9 }), "loop-low");
    assert.equal(blocked({ ...looping, quiet: { quiet: false, reason: "attention", ids: ["b"] } }), "not-quiet");
    assert.equal(blocked({ ...looping, quiet: { quiet: true, untilMs: 2 * MIN, runningIds: ["a"] } }), "quiet-too-short");
  });
  it("needs the user at the window with recent input", () => {
    assert.equal(blocked({ ...looping, present: false }), "not-present");
    assert.equal(blocked({ ...looping, lastInputAt: NOW - 2 * MIN }), "not-present");
    assert.equal(blocked({ ...looping, lastInputAt: null }), "not-present");
  });
  it("never interrupts while the thread on screen is finished and being read", () => {
    assert.equal(blocked({ ...looping, viewingRunning: false }), "reading");
    assert.equal(blocked({ ...looping, viewingRunning: true }), "nudge");
    assert.equal(blocked({ ...looping, viewingRunning: null }), "nudge");
  });

  it("respects disable, active breaks, pending nudges, snooze and the daily cap", () => {
    assert.equal(blocked(looping, fresh, { ...config, enabled: false }), "disabled");
    assert.equal(blocked(looping, { ...fresh, breakActive: true }), "break-active");
    assert.equal(blocked(looping, { ...fresh, pending: true }), "pending");
    assert.equal(blocked(looping, { ...fresh, snoozedUntil: NOW + MIN }), "snoozed");
    assert.equal(blocked(looping, { ...fresh, snoozedUntil: NOW - MIN }), "nudge");
    assert.equal(blocked(looping, { ...fresh, shownToday: 6 }), "daily-cap");
  });
  it("waits out the cooldown after a nudge and after a dismissal", () => {
    assert.equal(blocked(looping, { ...fresh, lastShownAt: NOW - 20 * MIN }), "cooldown");
    assert.equal(blocked(looping, { ...fresh, lastShownAt: NOW - 26 * MIN }), "nudge");
    const d = decideNudge(looping, { ...fresh, lastShownAt: NOW - 20 * MIN }, config, NOW);
    assert.deepEqual(d, { nudge: false, blockedBy: "cooldown", untilAt: NOW + 5 * MIN });
  });
  it("doubles the cooldown after three dismissals in a row", () => {
    const history = { ...fresh, lastShownAt: NOW - 30 * MIN, consecutiveDismissals: 3 };
    assert.equal(blocked(looping, history), "cooldown");
    assert.equal(cooldownUntil(history, config), NOW - 30 * MIN + 50 * MIN);
  });
});

describe("breakLean", () => {
  it("leans calm when checking is frantic, move after a long sit", () => {
    assert.equal(breakLean({ loopScore: 9, loopThreshold: 4, stretchStartedAt: NOW - 10 * MIN, now: NOW }), "calm");
    assert.equal(breakLean({ loopScore: 5, loopThreshold: 4, stretchStartedAt: null, now: NOW }), "move");
    assert.equal(breakLean({ loopScore: 5, loopThreshold: 4, stretchStartedAt: NOW - 30 * MIN, now: NOW }), null);
  });
});
