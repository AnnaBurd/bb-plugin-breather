import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { stretchStart } from "../src/core/stretch.ts";

const MIN = 60_000;
const HOUR = 60 * MIN;
const visit = (start: number, end: number | null) => ({ startedAt: start, endedAt: end });

describe("stretchStart", () => {
  it("restarts after a night away", () => {
    const visits = [visit(0, HOUR), visit(11 * HOUR, 11 * HOUR + 20 * MIN), visit(11 * HOUR + 30 * MIN, null)];
    assert.equal(stretchStart(visits, 0, 12 * HOUR), 11 * HOUR);
  });
  it("counts from the last break when that is later", () => {
    const visits = [visit(0, 50 * MIN), visit(55 * MIN, null)];
    assert.equal(stretchStart(visits, 40 * MIN, 2 * HOUR), 40 * MIN);
  });
  it("ignores short gaps and gaps another window covers", () => {
    const visits = [visit(0, 2 * HOUR), visit(5 * MIN, 10 * MIN), visit(HOUR, HOUR + MIN), visit(2 * HOUR + 29 * MIN, null)];
    assert.equal(stretchStart(visits, -HOUR, 3 * HOUR), 0);
  });
  it("restarts after a short pause only when the PC was idle", () => {
    const back = visit(HOUR + 12 * MIN, null);
    assert.equal(stretchStart([{ ...visit(0, HOUR), idle: true }, back], -HOUR, 2 * HOUR), HOUR + 12 * MIN);
    assert.equal(stretchStart([visit(0, HOUR), back], -HOUR, 2 * HOUR), 0);
  });
  it("is zero long with no recent visits", () => {
    assert.equal(stretchStart([], 0, 9 * HOUR), 9 * HOUR);
    assert.equal(stretchStart([visit(0, HOUR)], 0, 9 * HOUR), 9 * HOUR);
  });
});
