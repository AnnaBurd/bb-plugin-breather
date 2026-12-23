// `bb breather <command>`: parses arguments and answers from the live
// tracker, the coach and the database. Formatting lives in cli.ts.
import type { PluginCliResult } from "@get-bb/plugin-sdk";
import { activityById } from "../core/activities.ts";
import type { Stats, Status } from "../core/report.ts";
import type { VisitTracker } from "../core/visits.ts";
import type { BreakPlan } from "../shared/schemas.ts";
import { CLI_USAGE, fail, formatBreakStats, formatNudge, formatStats, formatStatus, formatVisits, ok } from "./cli.ts";
import type { Coach } from "./coach.ts";
import type { BreatherDb } from "./db.ts";

export type CommandDeps = {
  db: BreatherDb;
  coach: Coach;
  tracker: VisitTracker;
  status: () => Status;
  stats: (range: "day" | "week") => Stats;
  /** Show a break that started here in a bb window (null: the one in front). */
  showBreak: (plan: BreakPlan, windowId: string | null) => void;
};

export function createCommands(deps: CommandDeps) {
  const { db, coach, tracker } = deps;

  return async function run(argv: readonly string[]): Promise<PluginCliResult> {
    const json = argv.includes("--json");
    const [command, ...rest] = argv.filter((arg) => arg !== "--json");
    switch (command) {
      case undefined:
      case "help":
      case "--help":
        return ok(CLI_USAGE);

      case "status": {
        if (rest.length > 0) return fail(`Unexpected argument: ${rest[0]}`);
        const result = deps.status();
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
        const result = deps.stats(range);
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
        deps.showBreak(plan, windowId);
        const titles = plan.activityIds.map((id) => activityById(id)?.title ?? id).join(", ");
        return ok(
          json
            ? JSON.stringify({ plan, windowId })
            : windowId === null
              ? "Started a break, but no bb window is open to show it."
              : `Started a break in the bb window: ${titles}.`,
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
  };
}
