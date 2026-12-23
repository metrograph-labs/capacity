// The runs of workflows that a case can add to the service subject: the starts of short runs, and a sweep over the open
// runs of another runner. The runner is `@mark1russell7/workflow-runner`. The procedure of each step does no work, and the
// store is in memory. Thus the added cost is the cost of the runner.

import { realClock } from "@mark1russell7/service/clock";
import { loop } from "@mark1russell7/service/loop";
import { memoryStore, workflowRunner, type RunEntry, type RunStore, type WorkflowRunner } from "@mark1russell7/workflow-runner";
import type { NodeHttpService } from "./node-http-service.ts";
import { partSchedule } from "./parts.ts";

/** This record tells how much work the runner of a subject has. Each value is a whole number, 0 or more. */
export interface RunAmounts {
  /** This count is the open runs that another runner holds. Each sweep reads the record of each one, and it takes none. */
  readonly open: number;
  /** This time is the period of the sweep, in ms. A subject with an open run needs a value above 0. With 0, the subject has no sweep. */
  readonly period: number;
  /** This count is the runs that each request starts. */
  readonly starts: number;
  /** This count is the steps of each run, also of an open run. Each step calls one procedure. A subject with a run needs a value above 0. */
  readonly steps: number;
}

/** This record is a subject with no run and no sweep. */
export const NO_RUNS: RunAmounts = { open: 0, period: 0, starts: 0, steps: 0 };

/** This record counts the work of the runner from the start of the subject. */
export interface RunCounts {
  sweeps: number;
  /** This count is the open runs that the sweeps read and left, because the lease of another runner is live. */
  held: number;
  /** This count is the runs that a sweep took. It stays 0, because each lease is live. */
  taken: number;
  started: number;
  succeeded: number;
  failed: number;
  calls: number;
}

/** The runs of a subject are their counts, the store, a function that starts them, and a function that stops the sweep. */
export interface Runs {
  readonly counts: RunCounts;
  readonly store: RunStore;
  start(): void;
  stop(): Promise<void>;
}

/** This name is the workspace of each run. */
const WORKSPACE = "lab";

/** This time is the lease of the other runner, in ms. It is longer than each case of the lab. */
const LEASE = 86_400_000;

/** This function gives a workflow document with one job and `steps` steps. Each step calls the same procedure. */
export const workflowOf = (steps: number): unknown => ({
  type: "workflow",
  value: {
    name: "lab-run",
    workspace: WORKSPACE,
    triggers: [],
    jobs: {
      main: {
        type: "job",
        value: { steps: Array.from({ length: steps }, (_, index) => ({ type: "step", value: { id: `s${index}`, do: { type: ["procedure", "lab", "echo"], value: {} } } })) },
      },
    },
  },
});

/** This function gives the runner of the subject on a store. `called` operates at each call of the procedure. */
const runnerOn = (store: RunStore, called: () => void): WorkflowRunner =>
  workflowRunner({
    procedures: { "lab.echo": { idempotent: true } },
    call: () => {
      called();
      return Promise.resolve(null);
    },
    access: () => ({ ok: true, why: "The lab permits each call." }),
    redact: (value) => value,
    store,
    clock: realClock,
    // The budget is not a part of the measurement. Its short window also keeps the list of the starts short.
    limits: { starts: Number.MAX_SAFE_INTEGER, startWindow: 1, share: 1 },
  });

/**
 * This function gives a store with `open` runs of another runner. It drops the record of each other run at its end. Thus
 * the memory of the subject does not grow with the count of the runs that ended.
 */
const storeOf = (held: RunStore & { readonly runs: () => readonly string[] }): RunStore => {
  const live = new Map<string, RunStore>();
  const others = new Set(held.runs());
  return {
    append: (run, seq, entry) => {
      if (others.has(run)) return held.append(run, seq, entry);
      const own = live.get(run) ?? memoryStore();
      const written = own.append(run, seq, entry);
      if (entry.type === "end") live.delete(run);
      else live.set(run, own);
      return written;
    },
    read: (run) => (live.get(run) ?? held).read(run),
    // no run of `held` ends, thus the list of its records is the list of its open runs
    open: () => [...others, ...live.keys()],
  };
};

/** This function gives the records of `open` runs that stopped before their end. Each one has the live lease of another runner. */
const heldRuns = async (open: number, steps: number): Promise<ReturnType<typeof memoryStore>> => {
  const held = memoryStore();
  if (open === 0) return held;
  const { entries } = await runnerOn(memoryStore(), () => undefined).start({ doc: workflowOf(steps), owner: WORKSPACE, trigger: { kind: "manual", id: "held" } });
  const time = Date.now();
  const record: readonly RunEntry[] = [...entries.filter((entry) => entry.type !== "end" && entry.type !== "lease"), { type: "lease", holder: "another-runner", until: time + LEASE, time }];
  for (let index = 0; index < open; index += 1) {
    const run = `held-${index}`;
    for (const [seq, entry] of record.entries()) await held.append(run, seq, entry.type === "start" ? { ...entry, run } : entry);
  }
  return held;
};

/**
 * This function adds runs to a service that did not start. It gives the runs, with the counts of their work.
 *
 * - The sweep is a loop of the service runner. Each round calls `recover`, which reads each open run and takes each free one.
 * - The runs start at the start of each request, before its work. They do not delay the reply.
 * - `start` adds them to the server, as the parts of the runner do (`addParts`).
 * - The function throws a `RangeError` for an open run with no period, and for a run with no step.
 */
export const addRuns = async (subject: Pick<NodeHttpService, "server">, amounts: RunAmounts): Promise<Runs> => {
  const { open, period, starts, steps } = amounts;
  if (open > 0 && !(period > 0)) throw new RangeError("A subject with an open run needs a period above 0 ms.");
  if (open + starts > 0 && !(steps > 0)) throw new RangeError("A subject with a run needs a step.");
  const counts: RunCounts = { sweeps: 0, held: 0, taken: 0, started: 0, succeeded: 0, failed: 0, calls: 0 };
  const store = storeOf(await heldRuns(open, steps));
  const runner = runnerOn(store, () => {
    counts.calls += 1;
  });

  const sweep =
    period > 0
      ? loop(
          partSchedule(period, 0, 1),
          async () => {
            const report = await runner.recover();
            counts.sweeps += 1;
            counts.held += report.held.length;
            counts.taken += report.resumed.length + report.failed.length;
          },
          { name: "run-sweep" },
        )
      : undefined;

  const doc = workflowOf(steps);
  const begin = (): void => {
    for (let each = 0; each < starts; each += 1) {
      counts.started += 1;
      runner.start({ doc, owner: WORKSPACE, trigger: { kind: "manual", id: String(counts.started) } }).then(
        ({ status }) => {
          counts[status === "succeeded" ? "succeeded" : "failed"] += 1;
        },
        () => {
          counts.failed += 1;
        },
      );
    }
  };

  return {
    counts,
    store,
    start: () => {
      if (starts > 0) subject.server.prependListener("request", begin);
      sweep?.start();
    },
    stop: async () => {
      await sweep?.stop();
    },
  };
};
