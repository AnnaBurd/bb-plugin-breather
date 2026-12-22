import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ACTIVITIES, planSteps } from "../src/core/activities.ts";
import { blendPose, figureFor, figureFrame, figureProgress, FIGURES, figureShapes } from "../src/core/figures.ts";

const finite = (n: number) => Number.isFinite(n);

describe("figures", () => {
  it("has a picture for every activity except box breathing, and nothing extra", () => {
    for (const a of ACTIVITIES) {
      if (a.id === "box-breathing") assert.equal(figureFor(a.id), undefined);
      else assert.ok(figureFor(a.id), a.id);
    }
    const ids = new Set(ACTIVITIES.map((a) => a.id));
    for (const id of Object.keys(FIGURES)) assert.ok(ids.has(id), `figure for unknown activity ${id}`);
  });

  it("draws finite shapes inside the box for both poses", () => {
    for (const [id, spec] of Object.entries(FIGURES)) {
      for (const pose of [spec.a, spec.b ?? spec.a]) {
        for (const s of figureShapes(pose, spec.props)) {
          const points = s.kind === "line" ? [s.from, s.to] : s.kind === "circle" ? [s.at] : [];
          for (const [x, y] of points) {
            assert.ok(finite(x) && finite(y), `${id}: NaN point`);
            assert.ok(x >= -5 && x <= 125 && y >= -5 && y <= 105, `${id}: point ${x},${y} outside the box`);
          }
          if (s.kind === "path") assert.ok(!s.d.includes("NaN"), `${id}: NaN in path`);
        }
      }
    }
  });

  it("blends from A to B", () => {
    const spec = FIGURES["chair-squats"]!;
    assert.equal(blendPose(spec.a, spec.b, 0), spec.a);
    assert.equal(blendPose(spec.a, spec.b, 1), spec.b);
    const mid = blendPose(spec.a, spec.b, 0.5);
    assert.equal(mid.hip[1], (spec.a.hip[1] + spec.b!.hip[1]) / 2);
  });

  it("moves with the rep tempo: B at the top of the rep, A at the bottom", () => {
    const activity = ACTIVITIES.find((a) => a.id === "chair-squats")!;
    const step = planSteps(activity).find((s) => s.type === "reps")!;
    assert.equal(step.type, "reps");
    if (step.type !== "reps") return;
    const spec = figureFor(activity.id)!;
    const up = step.tempo.up * 1000;
    const period = up + step.tempo.down * 1000;
    assert.equal(figureProgress(spec, step, 0), 0);
    assert.equal(figureProgress(spec, step, up - 1) > 0.99, true);
    assert.equal(figureProgress(spec, step, period) , 0);
    assert.equal(figureProgress(spec, step, up / 2, true), 1);
    assert.equal(figureProgress(spec, step, up + 10, true), 0);
  });

  it("eases into holds, shows A while resting, and mirrors left-side steps", () => {
    const spec = figureFor("upper-trap-stretch")!;
    const hold = { type: "hold" as const, sec: 20, set: 1, sets: 1, side: "left" as const };
    assert.equal(figureProgress(spec, hold, 0), 0);
    assert.equal(figureProgress(spec, hold, 5000), 1);
    assert.equal(figureProgress(spec, { type: "rest", sec: 3, label: "Switch sides" }, 1000), 0);
    if (spec.mirrorLeft) {
      const right = figureFrame(spec, { ...hold, side: "right" }, 5000);
      const left = figureFrame(spec, hold, 5000);
      assert.notDeepEqual(left, right);
    }
  });
});
