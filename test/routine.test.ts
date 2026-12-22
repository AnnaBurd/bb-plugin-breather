import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ACTIVITIES, activityById, estimateSeconds, planSteps, stepSeconds } from "../src/core/activities.ts";
import { buildRoutine, type RoutineInput } from "../src/core/routine.ts";

/** Deterministic pseudo-random sequence (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const base: RoutineInput = {
  budgetSec: 180,
  style: "mixed",
  posture: "any",
  recentIds: [],
  recentAreas: [],
};

describe("activity catalog", () => {
  it("has unique ids, 1-3 instruction lines, and sane lengths", () => {
    const ids = new Set(ACTIVITIES.map((a) => a.id));
    assert.equal(ids.size, ACTIVITIES.length);
    for (const a of ACTIVITIES) {
      assert.ok(a.instructions.length >= 1 && a.instructions.length <= 3, a.id);
      const sec = estimateSeconds(a);
      assert.ok(sec >= 20 && sec <= 150, `${a.id}: ${sec}s`);
    }
  });
  it("includes the 16 desk exercises and stretches from the plan", () => {
    assert.equal(ACTIVITIES.filter((a) => a.kind === "exercise" || a.kind === "stretch").length, 16);
  });
});

describe("planSteps", () => {
  it("expands sets with rests between them", () => {
    const steps = planSteps(activityById("desk-pushups")!);
    assert.deepEqual(steps.map((s) => s.type), ["reps", "rest", "reps"]);
    assert.equal(stepSeconds(steps[1]!), 15);
  });
  it("does both sides with a switch pause, per set", () => {
    const steps = planSteps(activityById("wrist-stretch")!);
    assert.deepEqual(
      steps.map((s) => (s.type === "hold" ? `${s.side}${s.set}` : s.type === "rest" ? s.label : s.type)),
      ["left1", "Switch sides", "right1", "Rest", "left2", "Switch sides", "right2"],
    );
  });
  it("estimates box breathing at 4 cycles of 16 s plus setup", () => {
    assert.equal(estimateSeconds(activityById("box-breathing")!), 69);
  });
});

describe("buildRoutine", () => {
  it("fits the budget, ends calm in mixed style, and never repeats", () => {
    for (let seed = 1; seed <= 50; seed++) {
      const routine = buildRoutine({ ...base, random: seeded(seed) });
      const total = routine.reduce((sum, a) => sum + estimateSeconds(a), 0);
      assert.ok(routine.length >= 1 && routine.length <= 4, `seed ${seed}: ${routine.length} items`);
      assert.ok(total <= 180 * 1.15 + 1, `seed ${seed}: ${total}s`);
      assert.equal(new Set(routine.map((a) => a.id)).size, routine.length);
      const last = routine.at(-1)!;
      if (routine.length > 1) assert.ok(["breathing", "eyes", "hydrate", "walk"].includes(last.kind), `seed ${seed}`);
    }
  });
  it("respects calm and move styles", () => {
    for (let seed = 1; seed <= 20; seed++) {
      for (const a of buildRoutine({ ...base, style: "calm", random: seeded(seed) })) {
        assert.ok(["breathing", "eyes", "hydrate", "walk"].includes(a.kind));
      }
      for (const a of buildRoutine({ ...base, style: "move", random: seeded(seed) })) {
        assert.ok(["exercise", "stretch"].includes(a.kind));
      }
    }
  });
  it("never picks standing items when seated only", () => {
    for (let seed = 1; seed <= 30; seed++) {
      const routine = buildRoutine({ ...base, posture: "seated", budgetSec: 300, random: seeded(seed) });
      assert.ok(routine.every((a) => a.posture !== "standing"));
    }
  });
  it("avoids the last breaks' activities and hidden ones", () => {
    const recentIds = ["chin-tucks", "shoulder-rolls", "desk-pushups"];
    const hidden = ["chair-squats"];
    let repeats = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const routine = buildRoutine({ ...base, style: "move", recentIds, hidden, random: seeded(seed) });
      assert.ok(!routine.some((a) => a.id === "chair-squats"));
      repeats += routine.filter((a) => recentIds.includes(a.id)).length;
    }
    assert.ok(repeats <= 6, `recent items picked ${repeats} times in 60 routines`);
  });
  it("always returns something, even for a tiny budget", () => {
    assert.equal(buildRoutine({ ...base, budgetSec: 10, style: "calm", random: seeded(1) }).length, 1);
  });
});
