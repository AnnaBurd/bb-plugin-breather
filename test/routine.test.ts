import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ACTIVITIES, activityById, estimateSeconds, planSteps, stepSeconds } from "../src/core/activities.ts";
import { eligible, isCalm, pickActivity, type PickInput } from "../src/core/routine.ts";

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

const base: PickInput = {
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

describe("pickActivity", () => {
  const counts = (input: Omit<PickInput, "random">, n = 400) => {
    const random = seeded(7);
    const seen = new Map<string, number>();
    for (let i = 0; i < n; i++) {
      const a = pickActivity({ ...input, random });
      seen.set(a.id, (seen.get(a.id) ?? 0) + 1);
    }
    return seen;
  };

  it("picks one activity and spreads picks across the catalog", () => {
    const seen = counts(base);
    assert.ok(seen.size >= 15, `only ${seen.size} different activities in 400 picks`);
  });
  it("respects calm and move styles", () => {
    for (const id of counts({ ...base, style: "calm" }).keys()) {
      assert.ok(isCalm(activityById(id)!), id);
    }
    for (const id of counts({ ...base, style: "move" }).keys()) {
      assert.ok(!isCalm(activityById(id)!), id);
    }
  });
  it("never picks standing items when seated only", () => {
    for (const id of counts({ ...base, posture: "seated" }).keys()) {
      assert.notEqual(activityById(id)!.posture, "standing", id);
    }
  });
  it("rarely repeats the last breaks' activities and never picks hidden or excluded ones", () => {
    const recentIds = ["chin-tucks", "shoulder-rolls", "desk-pushups"];
    const seen = counts({ ...base, style: "move", recentIds, hidden: ["chair-squats"], exclude: ["march"] });
    assert.equal(seen.get("chair-squats"), undefined);
    assert.equal(seen.get("march"), undefined);
    const repeats = recentIds.reduce((sum, id) => sum + (seen.get(id) ?? 0), 0);
    assert.ok(repeats <= 12, `recent items picked ${repeats} times in 400`);
  });
  it("leans toward exercise or calm when asked", () => {
    const exercise = (seen: Map<string, number>) =>
      [...seen].filter(([id]) => activityById(id)!.kind === "exercise").reduce((s, [, n]) => s + n, 0);
    assert.ok(exercise(counts({ ...base, lean: "move" })) > exercise(counts(base)));
  });
  it("still returns something when everything is excluded", () => {
    const all = eligible({ ...base, style: "calm" }).map((a) => a.id);
    assert.ok(isCalm(pickActivity({ ...base, style: "calm", exclude: all, random: seeded(1) })));
  });
});
