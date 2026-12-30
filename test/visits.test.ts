import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import type { ThreadSnapshot } from "../src/core/types.ts";
import { type ClosedVisit, type OpenVisit, VisitTracker, type VisitStore } from "../src/core/visits.ts";

type Row = OpenVisit & Partial<ClosedVisit> & { id: number };

class MemoryStore implements VisitStore {
  rows: Row[] = [];
  open(visit: OpenVisit): number {
    const id = this.rows.length + 1;
    this.rows.push({ ...visit, id });
    return id;
  }
  close(id: number, visit: ClosedVisit): void {
    Object.assign(this.rows[id - 1]!, visit);
  }
}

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

describe("VisitTracker", () => {
  let store: MemoryStore;
  let tracker: VisitTracker;
  beforeEach(() => {
    store = new MemoryStore();
    tracker = new VisitTracker(store);
    tracker.apply("w", {
      type: "snapshot",
      ts: 0,
      threadId: "a",
      visible: true,
      focused: true,
      target: thread("a"),
    });
  });

  const focus = (ts: number, threadId: string | null, target: ThreadSnapshot | null, via: "navigate" | "pane" = "navigate") =>
    tracker.apply("w", { type: "focus", ts, threadId, via, target });

  it("opens a resume visit from the first snapshot", () => {
    assert.equal(store.rows.length, 1);
    assert.equal(store.rows[0]!.via, "resume");
  });

  it("classifies a loop of quick switches as skims and peeks", () => {
    focus(10_000, "b", thread("b", { status: "active" }));
    focus(10_900, "c", thread("c"));
    focus(16_000, "a", thread("a"));
    const [resume, b, c] = store.rows;
    assert.equal(resume!.dwellMs, 10_000);
    assert.equal(b!.cls, "skim");
    assert.equal(b!.arrival, "running");
    assert.equal(c!.cls, "peek");
    assert.equal(c!.dwellMs, 5_100);
  });

  it("ignores a focus event for the thread already in view", () => {
    focus(5_000, "a", thread("a"));
    assert.equal(store.rows.length, 1);
    assert.equal(store.rows[0]!.endedAt, undefined);
  });

  it("closes the visit while the window is away and reopens it as a return", () => {
    tracker.apply("w", { type: "presence", ts: 4_000, visible: true, focused: false });
    assert.equal(store.rows[0]!.dwellMs, 4_000);
    // Switching while away is remembered but not a visit.
    focus(5_000, "b", thread("b"));
    assert.equal(store.rows.length, 1);
    tracker.apply("w", { type: "presence", ts: 9_000, visible: true, focused: true });
    assert.equal(store.rows.length, 2);
    assert.equal(store.rows[1]!.threadId, "b");
    assert.equal(store.rows[1]!.via, "return");
  });

  it("marks a visit productive only when a turn starts after recent input", () => {
    focus(1_000, "b", thread("b"));
    tracker.markActed("b", 2_000); // no input yet: a queued message or automation
    tracker.apply("w", { type: "input", ts: 3_000 });
    focus(3_500, "c", thread("c"));
    assert.equal(store.rows[1]!.cls, "peek");

    tracker.apply("w", { type: "input", ts: 4_000 });
    tracker.markActed("c", 5_000);
    focus(6_000, "a", thread("a"));
    assert.equal(store.rows[2]!.cls, "productive");
  });

  it("does not count a turn from long-ago input as acting", () => {
    tracker.apply("w", { type: "input", ts: 1_000 });
    focus(2_000, "b", thread("b"));
    tracker.markActed("b", 2_000 + 61_000);
    focus(2_000 + 62_000, "a", thread("a"));
    assert.equal(store.rows[1]!.cls, "dwell");
  });

  it("uses the latest thread list when a focus event has no target", () => {
    tracker.apply("w", { type: "threads", ts: 500, threads: [thread("b", { pendingInteraction: true })] });
    focus(1_000, "b", null);
    assert.equal(store.rows[1]!.arrival, "needs-input");
  });

  it("keeps the open visit when a snapshot repeats the same view", () => {
    tracker.apply("w", { type: "snapshot", ts: 3_000, threadId: "a", visible: true, focused: true, target: thread("a") });
    assert.equal(store.rows.length, 1);
    assert.equal(store.rows[0]!.endedAt, undefined);
  });

  it("expires windows that stop reporting and closes their visit at last sight", () => {
    tracker.touch("w", 10_000);
    assert.deepEqual(tracker.expireStale(10_000 + 3 * 60_000 + 1), ["w"]);
    assert.equal(store.rows[0]!.endedAt, 10_000);
    assert.equal(tracker.knows("w"), false);
  });

  it("ends the visit at the last input when the PC is left with bb in front", () => {
    const MIN = 60_000;
    tracker.apply("w", { type: "input", ts: 2 * MIN });
    // Heartbeats keep coming, nobody is there.
    for (let t = 3 * MIN; t <= 12 * MIN; t += MIN) {
      tracker.touch("w", t);
      tracker.expireStale(t);
    }
    assert.equal(store.rows[0]!.endedAt, 2 * MIN);
    assert.equal(store.rows[0]!.idle, true);
    assert.equal(store.rows[0]!.cls, "dwell");
    // A repeated snapshot is not the user coming back; input is.
    tracker.apply("w", { type: "snapshot", ts: 14 * MIN, threadId: "a", visible: true, focused: true, target: thread("a") });
    assert.equal(store.rows.length, 1);
    tracker.apply("w", { type: "input", ts: 20 * MIN });
    assert.equal(store.rows.length, 2);
    assert.equal(store.rows[1]!.startedAt, 20 * MIN);
    assert.equal(store.rows[1]!.via, "resume");
  });

  it("splits the visit when the first report after sleep is an input", () => {
    tracker.apply("w", { type: "input", ts: 1_000 });
    tracker.apply("w", { type: "input", ts: 40 * 60_000 });
    assert.equal(store.rows[0]!.endedAt, 1_000);
    assert.equal(store.rows[1]!.startedAt, 40 * 60_000);
  });

  it("keeps one visit through pauses shorter than the idle limit", () => {
    for (let t = 0; t <= 60; t += 9) tracker.apply("w", { type: "input", ts: t * 60_000 });
    assert.equal(store.rows.length, 1);
  });

  it("tracks windows independently", () => {
    tracker.apply("v", { type: "snapshot", ts: 100, threadId: "b", visible: true, focused: true, target: thread("b") });
    focus(2_000, "c", thread("c"));
    assert.equal(store.rows.filter((r) => r.endedAt === undefined).map((r) => r.threadId).sort().join(), "b,c");
  });
});
