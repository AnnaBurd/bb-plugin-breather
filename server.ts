// bb-plugin-breather — backend entry.
//
// Phase 1: observe only. Each bb window's overlay reports which thread is in
// focus, whether the window is in front, and the live thread list. The server
// turns that into *visits* (stored in SQLite and classified as skim, peek,
// productive, attention or dwell) and records turn durations from thread
// lifecycle events. No nudges yet; `bb breather status|stats|visits` show
// what it sees. Stores ids, statuses, titles and timestamps, never content.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { buildStats, buildStatus, type ReportWindow } from "./src/core/report.ts";
import { DEFAULT_TRACKER_OPTIONS, isPresent, VisitTracker } from "./src/core/visits.ts";
import { rpcContract } from "./src/shared/contract.ts";
import {
  CLI_COMMANDS,
  CLI_USAGE,
  fail,
  formatStats,
  formatStatus,
  formatVisits,
  ok,
} from "./src/server/cli.ts";
import { openDatabase } from "./src/server/db.ts";

export type { rpcContract } from "./src/shared/contract.ts";

const DAY_MS = 24 * 60 * 60_000;
/** Client timestamps more than this far from the server clock get corrected. */
const MAX_SKEW_MS = 2_000;
/** An open turn older than this at load is assumed lost (crash, long outage). */
const STALE_TURN_MS = 6 * 60 * 60_000;

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    retainDays: {
      type: "number",
      label: "Keep history for (days)",
      description: "Visits and turn timings older than this are deleted once a day.",
      default: 30,
    },
  });
  let { retainDays } = await settings.get();
  settings.onChange((next) => {
    retainDays = next.retainDays;
  });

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

  // ---- server lifecycle events ------------------------------------------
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

  // ---- window reports ---------------------------------------------------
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
      const sentSnapshot = events.some((e) => e.type === "snapshot");
      return { needsSnapshot: !known && !sentSnapshot };
    },
  });

  // ---- retention ----------------------------------------------------------
  bb.background.schedule("prune", "17 4 * * *", () => {
    const days = Math.max(1, Math.round(retainDays));
    const removed = db.prune(Date.now() - days * DAY_MS);
    bb.log.info(`pruned ${removed.visits} visits and ${removed.turns} turns older than ${days} days`);
  });

  // ---- reports -------------------------------------------------------------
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
      visits: db.visitsSince(now - 60 * 60_000).map((v) => ({ ...v })),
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

  // ---- CLI ------------------------------------------------------------------
  bb.cli.register({
    name: "breather",
    summary: "Breather: notice thread-checking loops and suggest a break (Phase 1: observe only)",
    commands: CLI_COMMANDS,
    run(argv) {
      const json = argv.includes("--json");
      const [command, ...rest] = argv.filter((arg) => arg !== "--json");
      switch (command) {
        case undefined:
        case "help":
        case "--help":
          return ok(CLI_USAGE);
        case "status": {
          if (rest.length > 0) return fail(`Unexpected argument: ${rest[0]}`);
          const result = status();
          return ok(json ? JSON.stringify(result) : formatStatus(result));
        }
        case "stats": {
          const unknown = rest.find((arg) => arg !== "--day" && arg !== "--week");
          if (unknown !== undefined) return fail(`Unexpected argument: ${unknown}`);
          const range = rest.includes("--week") ? "week" : "day";
          const result = stats(range);
          return ok(
            json
              ? JSON.stringify(result)
              : formatStats(result, range === "day" ? "today" : "last 7 days"),
          );
        }
        case "visits": {
          let limit = 30;
          if (rest.length > 0) {
            const parsed = Number(rest[1]);
            if (rest[0] !== "--limit" || rest.length !== 2 || !Number.isInteger(parsed) || parsed < 1 || parsed > 500) {
              return fail("visits takes --limit <1..500>.");
            }
            limit = parsed;
          }
          const rows = db.recentVisits(limit).reverse();
          return ok(json ? JSON.stringify(rows) : formatVisits(rows));
        }
        case "forget": {
          if (!rest.includes("--yes")) {
            return fail("This deletes all recorded visits and turns. Re-run with --yes.");
          }
          tracker.closeAll(Date.now());
          db.forget();
          return ok("Deleted all recorded visits and turns.");
        }
        default:
          return fail(`Unknown command: ${command}`);
      }
    },
  });

  bb.onDispose(() => {
    // Usually a no-op: on reload the next instance has already closed these
    // rows (closeDangling), and the store only updates rows still open.
    tracker.closeAll(Date.now());
  });

  bb.log.info("loaded (phase 1: observe only)");
}
