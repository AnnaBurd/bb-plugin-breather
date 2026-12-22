// bb-plugin-breather — backend entry.
//
// Each bb window's overlay reports which thread is in focus, whether the
// window is in front, and the live thread list. The server turns that into
// *visits* (stored in SQLite and classified as skim, peek, productive,
// attention or dwell) and records turn durations from thread lifecycle
// events. Phase 2: the coach (src/server/coach.ts) nudges a looping user
// during a quiet window and runs breaks. Stores ids, statuses, titles and
// timestamps, never content.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { buildStats, buildStatus, type ReportWindow } from "./src/core/report.ts";
import { DEFAULT_TRACKER_OPTIONS, isPresent, VisitTracker } from "./src/core/visits.ts";
import { REALTIME, rpcContract } from "./src/shared/contract.ts";
import { createCoach, type CoachSettings } from "./src/server/coach.ts";
import type { Sensitivity } from "./src/core/nudge.ts";
import type { ActivityStyle, PostureSetting } from "./src/core/routine.ts";
import {
  CLI_COMMANDS,
  CLI_USAGE,
  fail,
  formatStats,
  formatStatus,
  formatBreakStats,
  formatNudge,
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
    nudgesEnabled: {
      type: "boolean",
      label: "Suggest breaks",
      description: "Suggest a short break when you keep checking threads that are all busy.",
      default: true,
    },
    sensitivity: {
      type: "select",
      label: "Sensitivity",
      description: "How much thread-checking it takes before Breather suggests a break.",
      options: ["low", "normal", "high"],
      experimental_optionLabels: { low: "Low (only obvious loops)", normal: "Normal", high: "High (suggest sooner)" },
      default: "normal",
    },
    minQuietMinutes: {
      type: "number",
      label: "Minimum quiet time (minutes)",
      description: "Only suggest a break when no thread is expected to need you for at least this long.",
      default: 3,
    },
    cooldownMinutes: {
      type: "number",
      label: "Minutes between suggestions",
      description: "Doubled after three suggestions in a row are dismissed.",
      default: 25,
    },
    dailyCap: {
      type: "number",
      label: "Most suggestions per day",
      default: 6,
    },
    breakMinutes: {
      type: "number",
      label: "Break length (minutes)",
      default: 3,
    },
    activityStyle: {
      type: "select",
      label: "Break style",
      options: ["mixed", "move", "calm"],
      experimental_optionLabels: {
        mixed: "Mixed: exercises, then something calm",
        move: "Move: desk exercises and stretches",
        calm: "Calm: breathing, eye rest, water, a walk",
      },
      default: "mixed",
    },
    posture: {
      type: "select",
      label: "Exercises",
      options: ["any", "seated"],
      experimental_optionLabels: { any: "Seated and standing", seated: "Seated only" },
      default: "any",
    },
    countingMode: {
      type: "select",
      label: "Rep counting",
      options: ["auto", "manual"],
      experimental_optionLabels: { auto: "Auto-pace (counts on a tempo)", manual: "Manual (tap or Space per rep)" },
      default: "auto",
    },
    retainDays: {
      type: "number",
      label: "Keep history for (days)",
      description: "Visits, turn timings, suggestions and breaks older than this are deleted once a day.",
      default: 30,
    },
  });
  let current = await settings.get();
  settings.onChange((next) => {
    current = next;
  });
  const coachSettings = (): CoachSettings => ({
    nudgesEnabled: current.nudgesEnabled,
    sensitivity: current.sensitivity as Sensitivity,
    minQuietMinutes: current.minQuietMinutes,
    cooldownMinutes: current.cooldownMinutes,
    dailyCap: current.dailyCap,
    breakMinutes: current.breakMinutes,
    activityStyle: current.activityStyle as ActivityStyle,
    posture: current.posture as PostureSetting,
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
    settings: coachSettings,
    status: () => status(),
    publish: (channel, payload) => bb.realtime.publish(channel, payload),
    snoozedUntil: () => snoozedUntil,
    setSnoozedUntil: async (until) => {
      snoozedUntil = until;
      await bb.storage.kv.set("snoozedUntil", until);
    },
    log: (message) => bb.log.info(message),
  });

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
      try {
        coach.evaluate();
      } catch (error) {
        bb.log.error(`nudge evaluation failed: ${String(error)}`);
      }
      const sentSnapshot = events.some((e) => e.type === "snapshot");
      return { needsSnapshot: !known && !sentSnapshot };
    },
    nudge_respond: async ({ nudgeId, action }) => ({ plan: await coach.respond(nudgeId, action) }),
    break_start: ({ style }) => ({ plan: coach.startManual(style).plan }),
    break_finish: ({ breakId, endedBy, items }) => ({ ok: coach.finish(breakId, endedBy, items) }),
  });

  // ---- retention ----------------------------------------------------------
  bb.background.schedule("prune", "17 4 * * *", () => {
    const days = Math.max(1, Math.round(current.retainDays));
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
    summary: "Breather: notice thread-checking loops and suggest a short break",
    commands: CLI_COMMANDS,
    async run(argv) {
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
          const { decision, history } = coach.decide(result);
          const activeBreak = coach.activeBreak;
          return ok(
            json
              ? JSON.stringify({ ...result, nudge: { decision, history, activeBreak } })
              : `${formatStatus(result)}\n${formatNudge(decision, history, activeBreak)}`,
          );
        }
        case "stats": {
          const unknown = rest.find((arg) => arg !== "--day" && arg !== "--week");
          if (unknown !== undefined) return fail(`Unexpected argument: ${unknown}`);
          const range = rest.includes("--week") ? "week" : "day";
          const result = stats(range);
          const breaks = db.breaksSince(result.from);
          const nudges = db.nudgesSince(result.from);
          return ok(
            json
              ? JSON.stringify({ ...result, breaks, nudges })
              : `${formatStats(result, range === "day" ? "today" : "last 7 days")}\n${formatBreakStats(breaks, nudges)}`,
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
        case "break": {
          const unknown = rest.find((arg) => arg !== "--calm" && arg !== "--move");
          if (unknown !== undefined) return fail(`Unexpected argument: ${unknown}`);
          const style = rest.includes("--calm") ? "calm" : rest.includes("--move") ? "move" : "surprise";
          const { plan, windowId } = coach.startManual(style);
          bb.realtime.publish(REALTIME.breakStart, { windowId, plan });
          return ok(
            json
              ? JSON.stringify({ plan, windowId })
              : windowId === null
                ? "Started a break, but no bb window is open to show it."
                : `Started a ${Math.round(plan.plannedSec / 60)}-minute break in the bb window: ${plan.activityIds.join(", ")}`,
          );
        }
        case "snooze": {
          const [arg] = rest;
          if (rest.length !== 1 || arg === undefined) return fail("snooze takes <minutes> or off.");
          if (arg === "off") {
            await coach.snooze(null);
            return ok("Suggestions are back on.");
          }
          const minutes = Number(arg);
          if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 24 * 60) {
            return fail("snooze takes 1..1440 minutes, or off.");
          }
          const until = Date.now() + minutes * 60_000;
          await coach.snooze(until);
          return ok(`No break suggestions until ${new Date(until).toLocaleTimeString()}.`);
        }
        case "forget": {
          if (!rest.includes("--yes")) {
            return fail("This deletes all recorded visits, turns, suggestions and breaks. Re-run with --yes.");
          }
          tracker.closeAll(Date.now());
          db.forget();
          return ok("Deleted all recorded visits, turns, suggestions and breaks.");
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

  bb.log.info("loaded (phase 2: nudges and breaks)");
}
