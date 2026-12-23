// Breather: backend entry.
//
// Each bb window's overlay reports which thread is in focus, whether the
// window is in front, and the live thread list. The server turns that into
// visits (stored in SQLite and classified as skim, peek, productive,
// attention or dwell) and records how long agent turns take from thread
// lifecycle events. The coach (src/server/coach.ts) suggests a short break
// when the user keeps checking threads that are all busy, and records the
// breaks taken. Only ids, statuses, titles and timestamps are stored, never
// thread content, and nothing leaves the machine.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { buildStats, buildStatus, DEFAULT_STATUS_OPTIONS, type ReportWindow } from "./src/core/report.ts";
import { DEFAULT_TRACKER_OPTIONS, isPresent, VisitTracker } from "./src/core/visits.ts";
import { CLI_COMMANDS } from "./src/server/cli.ts";
import { createCoach } from "./src/server/coach.ts";
import { createCommands } from "./src/server/commands.ts";
import { openDatabase } from "./src/server/db.ts";
import { coachSettings, defineSettings } from "./src/server/settings.ts";
import { REALTIME, rpcContract } from "./src/shared/contract.ts";

export type { rpcContract } from "./src/shared/contract.ts";

const MIN = 60_000;
const DAY_MS = 24 * 60 * MIN;
/** Client timestamps more than this far from the server clock get corrected. */
const MAX_SKEW_MS = 2_000;
/** An open turn older than this at load is assumed lost (crash, long outage). */
const STALE_TURN_MS = 6 * 60 * MIN;

export default async function plugin(bb: BbPluginApi) {
  const settings = defineSettings(bb);
  let current = await settings.get();
  settings.onChange((next) => {
    current = next;
  });
  let snoozedUntil = (await bb.storage.kv.get<number | null>("snoozedUntil")) ?? null;

  const db = openDatabase(bb);
  const dangling = db.closeDangling(Date.now(), {
    recentMs: DEFAULT_TRACKER_OPTIONS.staleMs,
    staleTurnMs: STALE_TURN_MS,
  });
  if (dangling.visits + dangling.turns > 0) {
    bb.log.info(
      `closed ${dangling.visits} visits left open by the last run (${dangling.measured} measured), ` +
        `wrote off ${dangling.turns} stale turns`,
    );
  }
  const tracker = new VisitTracker(db.visitStore);
  const coach = createCoach({
    db,
    settings: () => coachSettings(current),
    status: () => status(),
    publish: (channel, payload) => bb.realtime.publish(channel, payload),
    snoozedUntil: () => snoozedUntil,
    setSnoozedUntil: async (until) => {
      snoozedUntil = until;
      await bb.storage.kv.set("snoozedUntil", until);
    },
    log: (message) => bb.log.info(message),
  });

  // ---- thread lifecycle -----------------------------------------------------
  // Registered before anything else; events while unloaded are not replayed.
  bb.events.on("thread.active", ({ thread }) => {
    db.startTurn(thread.id, thread.providerId, Date.now());
    // A turn starting while the user looks at the thread means they sent
    // something (or answered): that visit was productive.
    tracker.markActed(thread.id, Date.now());
  });
  bb.events.on("experimental_thread.settled", (event) => {
    db.endTurn(event.thread.id, Date.now(), event.outcome);
  });

  // ---- window reports and the break UI ---------------------------------------
  bb.rpc.register(rpcContract, {
    track: ({ windowId, sentAt, events }) => {
      const receivedAt = Date.now();
      const known = tracker.knows(windowId);
      // Correct client clock skew (remote clients); keep local precision.
      const skew = receivedAt - sentAt;
      const offset = Math.abs(skew) > MAX_SKEW_MS ? skew : 0;
      tracker.touch(windowId, receivedAt);
      for (const event of events) {
        const ts = Math.min(event.ts + offset, receivedAt);
        tracker.apply(windowId, { ...event, ts });
      }
      tracker.expireStale(receivedAt);
      try {
        coach.evaluate();
      } catch (error) {
        bb.log.error(`suggestion check failed: ${String(error)}`);
      }
      const sentSnapshot = events.some((e) => e.type === "snapshot");
      return { needsSnapshot: !known && !sentSnapshot };
    },
    nudge_respond: async ({ nudgeId, action, activityId }) => ({
      plan: await coach.respond(nudgeId, action, activityId),
    }),
    break_start: ({ style, activityId }) => ({ plan: coach.startManual(style, activityId).plan }),
    suggestion_facts: () => coach.facts(),
    break_finish: ({ breakId, endedBy, items }) => ({ ok: coach.finish(breakId, endedBy, items) }),
  });

  // ---- retention --------------------------------------------------------------
  bb.background.schedule("prune", "17 4 * * *", () => {
    const days = Math.max(1, Math.round(current.retainDays));
    const removed = db.prune(Date.now() - days * DAY_MS);
    bb.log.info(`pruned ${removed.visits} visits and ${removed.turns} turns older than ${days} days`);
  });

  // ---- reports ----------------------------------------------------------------
  function status() {
    const now = Date.now();
    tracker.expireStale(now);
    const windows: ReportWindow[] = [...tracker.windows.values()].map((w) => ({
      windowId: w.windowId,
      present: isPresent(w),
      threadId: w.threadId,
      lastInputAt: w.lastInputAt,
      lastSeenAt: w.lastSeenAt,
    }));
    return buildStatus({
      now,
      windows,
      visits: db.visitsSince(now - DEFAULT_STATUS_OPTIONS.watchedMs).map((v) => ({ ...v })),
      threads: tracker.threads?.list ?? null,
      openTurns: db.openTurns(),
      samples: db.turnSamples(),
    });
  }

  function stats(range: "day" | "week") {
    const to = Date.now();
    const midnight = new Date(to);
    midnight.setHours(0, 0, 0, 0);
    const from = range === "day" ? midnight.getTime() : midnight.getTime() - 6 * DAY_MS;
    return buildStats({
      from,
      to,
      visits: db.visitsSince(from),
      turns: db.turnsSince(from),
      hourOf: (ts) => new Date(ts).getHours(),
    });
  }

  // ---- CLI ----------------------------------------------------------------------
  bb.cli.register({
    name: "breather",
    summary: "Breather: notice thread-checking loops and suggest a short break",
    commands: CLI_COMMANDS,
    run: createCommands({
      db,
      coach,
      tracker,
      status,
      stats,
      showBreak: (plan, windowId) => bb.realtime.publish(REALTIME.breakStart, { windowId, plan }),
    }),
  });

  bb.onDispose(() => {
    // Usually a no-op: on reload the next instance has already closed these
    // rows (closeDangling), and the store only updates rows still open.
    tracker.closeAll(Date.now());
  });

  bb.log.info("loaded");
}
