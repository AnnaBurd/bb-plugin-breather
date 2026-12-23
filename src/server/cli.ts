// Text for `bb breather …`: usage, and formatting for status, stats, visits
// and breaks. Output is bounded to what bb accepts.
import { PLUGIN_CLI_OUTPUT_MAX_BYTES, type PluginCliResult } from "@get-bb/plugin-sdk";
import type { NudgeDecision, NudgeHistory } from "../core/nudge.ts";
import type { Stats, Status } from "../core/report.ts";
import type { BreakPlan } from "../shared/contract.ts";
import type { BreakRow, NudgeRow, VisitRow } from "./db.ts";

export const CLI_USAGE = [
  "Usage:",
  "  bb breather status [--json]                 Loop score, watched threads, quiet window",
  "  bb breather stats [--day | --week] [--json] Checking and focus summary (default: today)",
  "  bb breather visits [--limit <n>] [--json]   Most recent thread visits (default 30)",
  "  bb breather break [--calm | --move]         Start a break now in the bb window",
  "  bb breather snooze <minutes> | off          Pause break suggestions",
  "  bb breather forget --yes                    Delete all recorded history",
].join("\n");

export const CLI_COMMANDS = [
  { name: "status", summary: "Show the loop score, watched threads and quiet window", usage: "bb breather status [--json]" },
  { name: "stats", summary: "Summarize checking and focus for today or the last 7 days", usage: "bb breather stats [--day | --week] [--json]" },
  { name: "visits", summary: "List the most recent thread visits", usage: "bb breather visits [--limit <n>] [--json]" },
  { name: "break", summary: "Start a break now in the bb window", usage: "bb breather break [--calm | --move] [--json]" },
  { name: "snooze", summary: "Pause break suggestions for a while, or resume them", usage: "bb breather snooze <minutes> | off" },
  { name: "forget", summary: "Delete all recorded visits, turns, suggestions and breaks", usage: "bb breather forget --yes" },
];

export function duration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "-";
  if (ms < 1_000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1_000).toFixed(1)}s`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m`;
  const h = Math.floor(ms / 3_600_000);
  const m = Math.round((ms % 3_600_000) / 60_000);
  return `${h}h${m.toString().padStart(2, "0")}m`;
}

function clock(ts: number): string {
  const d = new Date(ts);
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((n) => n.toString().padStart(2, "0"))
    .join(":");
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** Keep output under bb's ceiling by dropping trailing lines. */
export function bounded(text: string): string {
  const budget = PLUGIN_CLI_OUTPUT_MAX_BYTES - 1024;
  if (Buffer.byteLength(text) <= budget) return text;
  const lines = text.split("\n");
  const kept: string[] = [];
  let size = 0;
  for (const line of lines) {
    size += Buffer.byteLength(line) + 1;
    if (size > budget) break;
    kept.push(line);
  }
  return `${kept.join("\n")}\n… (truncated)`;
}

export function ok(stdout: string): PluginCliResult {
  return { exitCode: 0, stdout: bounded(stdout) };
}

export function fail(message: string): PluginCliResult {
  return { exitCode: 1, stderr: `${message}\n${CLI_USAGE}` };
}

export function formatStatus(status: Status): string {
  const lines: string[] = [];
  const present = status.windows.filter((w) => w.present).length;
  lines.push(
    status.windows.length === 0
      ? "Windows: none reporting (open bb to start tracking)"
      : `Windows: ${status.windows.length} reporting, ${present} in front`,
  );
  const r = status.loop.recent;
  lines.push(
    `Loop score: ${status.loop.score.toFixed(1)}  ` +
      `(last 10 min: ${r.skim} skims, ${r.peek} peeks, ${r.productive} productive, ${r.attention} attention, ${r.dwell} dwell)`,
  );
  if (!status.threadsKnown) {
    lines.push("Watched threads: unknown until a bb window reports its thread list");
  } else if (status.watched.length === 0) {
    lines.push("Watched threads: none visited in the last hour");
  } else {
    lines.push(`Watched threads (visited in the last hour): ${status.watched.length}`);
    for (const t of status.watched) {
      const p = t.prediction;
      const eta =
        p === null
          ? ""
          : `  ~${duration(p.remainingMs ?? p.expectedMs)} left` +
            ` (${p.basis}${p.samples > 0 ? `, ${p.samples} turns` : ""}${p.remainingMs === null ? ", start unknown" : ""})`;
      lines.push(`  ${t.id}  ${t.state.padEnd(11)} ${truncate(t.title, 48)}${eta}`);
    }
  }
  const q = status.quiet;
  if (q.quiet) {
    lines.push(`Quiet window: yes, next thread likely needs you in ~${duration(q.untilMs)}`);
  } else if (q.reason === "attention") {
    lines.push(`Quiet window: no, ${q.ids.length} thread(s) need you: ${q.ids.join(", ")}`);
  } else if (q.reason === "nothing-running") {
    lines.push("Quiet window: no, nothing is running");
  } else {
    lines.push("Quiet window: no watched threads yet");
  }
  return lines.join("\n");
}

export function formatStats(stats: Stats, label: string): string {
  const c = stats.byClass;
  const v = stats.byVia;
  const hours = stats.checksByHour
    .map((n, h) => (n === 0 ? null : `${h.toString().padStart(2, "0")}h:${n}`))
    .filter((x) => x !== null)
    .join("  ");
  return [
    `Breather stats: ${label}`,
    `Thread visits: ${stats.visits}${stats.openVisits > 0 ? ` (${stats.openVisits} in progress)` : ""}  (navigate ${v.navigate}, pane ${v.pane}, return ${v.return}, resume ${v.resume})`,
    `  checks (nothing new for you): ${stats.checks}  = ${c.skim} skims + ${c.peek} peeks`,
    `  productive: ${c.productive}   attention: ${c.attention}   dwell: ${c.dwell}   unknown: ${c.unknown}`,
    `Time looking at threads: ${duration(stats.presentMs)}` +
      (stats.checksPerHour === null ? "" : `   checks per hour: ${stats.checksPerHour.toFixed(0)}`),
    `Busiest 5 min: ${stats.busiestBurst.checks} checks` +
      (stats.busiestBurst.at === null ? "" : ` from ${clock(stats.busiestBurst.at)}`),
    `Longest focused visit: ${duration(stats.longestVisitMs)}`,
    hours === "" ? "Checks by hour: -" : `Checks by hour: ${hours}`,
    `Agent turns: ${stats.turns.completed} completed, ${stats.turns.failed} failed, ` +
      `median ${duration(stats.turns.medianMs)}, agent time ${duration(stats.turns.agentMs)}`,
  ].join("\n");
}

export function formatVisits(visits: readonly VisitRow[]): string {
  if (visits.length === 0) return "No visits recorded yet.";
  return visits
    .map((v) =>
      [
        clock(v.startedAt),
        v.threadId.padEnd(16),
        v.via.padEnd(8),
        v.arrival.padEnd(11),
        duration(v.dwellMs).padStart(6),
        (v.cls ?? "open").padEnd(10),
        v.acted ? "acted" : "",
      ].join("  ").trimEnd(),
    )
    .join("\n");
}

const BLOCKER_TEXT: Record<Exclude<NudgeDecision, { nudge: true }>["blockedBy"], string> = {
  disabled: "suggestions are turned off",
  "break-active": "a break is running",
  pending: "a suggestion is on screen",
  snoozed: "snoozed",
  "daily-cap": "today's limit is reached",
  cooldown: "waiting out the cooldown",
  "not-present": "you're not at the bb window",
  reading: "you're reading a finished thread",
  "loop-low": "you're not looping",
  "not-quiet": "no quiet window",
  "quiet-too-short": "the quiet window is too short",
};

export function formatNudge(
  decision: NudgeDecision,
  history: NudgeHistory,
  activeBreak: BreakPlan | null,
): string {
  const facts = `(${history.shownToday} today${history.consecutiveDismissals > 0 ? `, ${history.consecutiveDismissals} dismissed in a row` : ""})`;
  if (activeBreak !== null) {
    return `Break: running since ${clock(activeBreak.startedAt)} (${activeBreak.activityIds.join(", ")})`;
  }
  if (decision.nudge) return `Suggestion: would suggest a break now ${facts}`;
  const until = decision.untilAt === undefined ? "" : ` until ${clock(decision.untilAt)}`;
  return `Suggestion: no, ${BLOCKER_TEXT[decision.blockedBy]}${until} ${facts}`;
}

export function formatBreakStats(breaks: readonly BreakRow[], nudges: readonly NudgeRow[]): string {
  const count = (outcome: string) => nudges.filter((n) => n.outcome === outcome).length;
  const finished = breaks.filter((b) => b.endedAt !== null);
  const minutes = finished.reduce((sum, b) => sum + (b.endedAt! - b.startedAt), 0);
  const byEnd = (endedBy: string) => breaks.filter((b) => b.endedBy === endedBy).length;
  return [
    `Suggestions: ${nudges.length} shown, ${count("accepted")} accepted, ${count("dismissed")} not now, ` +
      `${count("snoozed")} snoozed, ${count("ignored")} ignored` +
      (count("withdrawn") > 0 ? `, ${count("withdrawn")} taken back` : ""),
    `Breaks: ${breaks.length} (${breaks.filter((b) => b.source === "manual").length} on your own), ` +
      `${duration(minutes)} in total; ${byEnd("completed")} finished, ` +
      `${byEnd("user")} ended early`,
  ].join("\n");
}
