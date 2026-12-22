// bb-plugin-breather — backend entry.
//
// Phase 0 (spike): a probe that records what the plugin can observe, so we
// can verify the assumptions in PLAN.md §11 before building the real thing:
//   - server lifecycle events (thread.active / idle / failed / settled / read,
//     interaction.pending) and the turn durations they imply;
//   - what each frontend window reports from its app overlay (route thread,
//     focused split pane, visibility, input presence, live thread statuses).
//
// Inspect with `bb breather probe [--limit N] [--json] [--clear]`.
// Everything is in memory and also written to the plugin log
// (`bb plugin logs breather`), so it survives nothing and stores no content.
import {
  defineRpcContract,
  PLUGIN_CLI_OUTPUT_MAX_BYTES,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import { z } from "zod";

const scalar = z.union([z.string().max(200), z.number(), z.boolean(), z.null()]);
const probeData = z.record(
  z.string().max(40),
  z.union([scalar, z.array(scalar).max(16)]),
);

const clientEventSchema = z.object({
  ts: z.number(),
  kind: z.enum(["mount", "unmount", "focus", "visibility", "input", "threads"]),
  data: probeData,
});

export const rpcContract = defineRpcContract({
  probe_report: {
    input: z.object({
      windowId: z.string().min(1).max(40),
      events: z.array(clientEventSchema).max(50),
    }),
    output: z.object({ accepted: z.number() }),
  },
});

export type ProbeClientEvent = z.infer<typeof clientEventSchema>;
type ProbeData = z.infer<typeof probeData>;

type Observation = {
  ts: number;
  source: "server" | `window:${string}`;
  kind: string;
  data: ProbeData;
};

const RING_SIZE = 1000;

export default async function plugin(bb: BbPluginApi) {
  const ring: Observation[] = [];
  /** threadId → epoch ms when the current turn entered `active`. */
  const turnStartedAt = new Map<string, number>();

  function record(observation: Observation): void {
    ring.push(observation);
    if (ring.length > RING_SIZE) ring.splice(0, ring.length - RING_SIZE);
    bb.log.info(`probe ${JSON.stringify(observation)}`);
  }

  type ThreadLike = {
    id: string;
    status: string;
    parentThreadId: string | null;
    originPluginId: string | null;
    providerId: string;
  };
  function threadFacts(thread: ThreadLike): ProbeData {
    return {
      threadId: thread.id,
      status: thread.status,
      parent: thread.parentThreadId,
      originPlugin: thread.originPluginId,
      provider: thread.providerId,
    };
  }
  const serverEvent = (kind: string, data: ProbeData) =>
    record({ ts: Date.now(), source: "server", kind, data });

  // Register handlers first; events while unloaded are not replayed.
  bb.events.on("thread.active", ({ thread }) => {
    turnStartedAt.set(thread.id, Date.now());
    serverEvent("thread.active", threadFacts(thread));
  });
  bb.events.on("thread.idle", ({ thread }) => {
    serverEvent("thread.idle", threadFacts(thread));
  });
  bb.events.on("thread.failed", ({ thread }) => {
    serverEvent("thread.failed", threadFacts(thread));
  });
  bb.events.on("interaction.pending", ({ thread }) => {
    serverEvent("interaction.pending", threadFacts(thread));
  });
  bb.events.on("experimental_thread.read", ({ thread }) => {
    serverEvent("thread.read", threadFacts(thread));
  });
  bb.events.on("experimental_thread.settled", (event) => {
    const startedAt = turnStartedAt.get(event.thread.id);
    turnStartedAt.delete(event.thread.id);
    serverEvent("thread.settled", {
      ...threadFacts(event.thread),
      outcome: event.outcome,
      turnMs: startedAt === undefined ? null : Date.now() - startedAt,
    });
  });

  bb.rpc.register(rpcContract, {
    probe_report: ({ windowId, events }) => {
      for (const event of events) {
        record({
          ts: event.ts,
          source: `window:${windowId}`,
          kind: event.kind,
          data: event.data,
        });
      }
      return { accepted: events.length };
    },
  });

  // ---- CLI -----------------------------------------------------------------
  const usage = [
    "Usage:",
    "  bb breather probe [--limit <n>] [--json]   Show recent observations (default 40)",
    "  bb breather probe --clear                  Forget all observations",
  ].join("\n");

  function formatObservation(o: Observation): string {
    const time = new Date(o.ts).toISOString().slice(11, 23);
    const data = Object.entries(o.data)
      .filter(([, value]) => value !== null)
      .map(([key, value]) =>
        `${key}=${Array.isArray(value) ? `[${value.join(",")}]` : String(value)}`,
      )
      .join(" ");
    return `${time}  ${o.source.padEnd(15)} ${o.kind.padEnd(20)} ${data}`;
  }

  /** Keep CLI output under bb's ceiling by dropping the oldest lines. */
  function bounded(lines: string[]): string {
    const budget = PLUGIN_CLI_OUTPUT_MAX_BYTES - 1024;
    const kept: string[] = [];
    let size = 0;
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i]!;
      size += Buffer.byteLength(line) + 1;
      if (size > budget) break;
      kept.unshift(line);
    }
    return kept.join("\n");
  }

  bb.cli.register({
    name: "breather",
    summary: "Breather: context-switch aware break suggestions (Phase 0 probe)",
    commands: [
      {
        name: "probe",
        summary: "Show what the probe observed (server events and app windows)",
        usage: "bb breather probe [--limit <n>] [--json] [--clear]",
      },
    ],
    async run(argv) {
      const [command, ...rest] = argv;
      if (command === undefined || command === "help" || command === "--help") {
        return { exitCode: 0, stdout: usage };
      }
      if (command !== "probe") return { exitCode: 1, stderr: usage };

      if (rest.includes("--clear")) {
        const cleared = ring.length;
        ring.length = 0;
        return { exitCode: 0, stdout: `Cleared ${cleared} observations.` };
      }
      let limit = 40;
      const limitIndex = rest.indexOf("--limit");
      if (limitIndex !== -1) {
        const parsed = Number(rest[limitIndex + 1]);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > RING_SIZE) {
          return { exitCode: 1, stderr: `--limit takes 1..${RING_SIZE}.\n${usage}` };
        }
        limit = parsed;
      }
      const recent = ring.slice(-limit);
      if (rest.includes("--json")) {
        return {
          exitCode: 0,
          stdout: bounded(recent.map((o) => JSON.stringify(o))),
        };
      }
      return {
        exitCode: 0,
        stdout:
          recent.length === 0
            ? "No observations yet. Switch threads in bb, or start a turn."
            : bounded(recent.map(formatObservation)),
      };
    },
  });

  bb.onDispose(() => {
    turnStartedAt.clear();
    ring.length = 0;
  });

  bb.log.info("loaded (phase 0 probe)");
}
