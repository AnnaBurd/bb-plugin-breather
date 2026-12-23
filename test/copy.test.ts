import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CLOSINGS, invitationText, pickClosing, stretchText } from "../src/core/copy.ts";

const MIN = 60_000;
const base = { checks: 6, runningCount: 1, untilMs: 1 * MIN, sinceBreakMs: 30 * MIN };

describe("invitation copy", () => {
  it("is one sentence about the check-ins", () => {
    assert.equal(invitationText(base), "You've checked on your threads 6 times in 10 minutes.");
  });
  it("leads with a long stretch without a break", () => {
    assert.equal(
      invitationText({ ...base, sinceBreakMs: 134 * MIN }),
      "You've been at it for 2 h 10 min without a break.",
    );
  });
  it("falls back to the quiet threads", () => {
    assert.equal(invitationText({ ...base, checks: 0, sinceBreakMs: null }), "Your thread is busy, so you're free.");
    assert.equal(invitationText({ ...base, checks: 1, runningCount: 3 }), "Your threads are busy, so you're free.");
  });
  it("formats durations", () => {
    assert.equal(stretchText(45 * MIN), "45 min");
    assert.equal(stretchText(60 * MIN), "1 h");
    assert.equal(stretchText(95 * MIN), "1 h 40 min");
  });
});

describe("closings", () => {
  it("are short and never repeat back to back", () => {
    for (const c of CLOSINGS) {
      assert.ok(c.title.length <= 40, c.title);
      assert.ok(c.line.length <= 50, c.line);
    }
    for (let last = 0; last < CLOSINGS.length; last++) {
      for (const r of [0, 0.5, 0.999]) assert.notEqual(pickClosing(last, () => r), last);
    }
    assert.ok(pickClosing(null, () => 0.999) < CLOSINGS.length);
  });
});
