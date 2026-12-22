// The driver of the document service: an open-loop client that sends the same calls on each wire. The driver `load` of
// @mark1russell7/harness sends only whole HTTP/1.1 texts. It cannot open a session of MCP or a WebSocket. This driver
// reads the plan of `load` and writes the lines of `load`, thus the harness reads its runs in the same way.
//
//   HOST PORT --wire WIRE --plan PATH [--go PATH] [--max-s N]
//
// - The driver opens each connection of each pool, and it makes `WARM_CALLS` calls on each. It writes the documents that the plan
//   reads. Then it writes `ready` and waits for the file --go.
// - It sends each arrival at its time. A send does not wait for the replies of other connections (coordinated omission).
// - `sent` and `replied` name the stream (k) and the arrival (i). `wait` is the time that the arrival waited for an idle
//   connection, in ns. That wait is not a lag of the driver.
// - `done` tells that each stream has each reply, or has no connection. `deadline` ends a run after --max-s seconds.

import { existsSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { WIRES, seedsOf, type DocumentCall, type Wire } from "./calls.ts";
import { openLink, type Link } from "./links.ts";

/** This text is the format of the plan: the format of the client `load` of the harness. */
const PLAN_FORMAT = "systems-load/1";

/** In this time before an arrival, in ms, the driver turns its loop and uses no timer. A timer of Node can be 1 ms late. */
const SPIN = 2;

/** This count is the calls of each connection before a run. A new process of Node starts with slow code, and that code makes a send late. */
export const WARM_CALLS = 8;

/** A stream of a plan is its key, its calls and the size of its pool. The times of its arrivals are in ms from the start. */
export interface DriverStream {
  readonly key: string;
  readonly times: readonly number[];
  readonly calls: readonly DocumentCall[];
  readonly size: number;
}

/**
 * This function reads the streams of the text of a plan. Each request of a stream is a `DocumentCall` as JSON. It throws
 * for another format, and for a stream with no pool: this driver has one call in flight on each connection.
 */
export const streamsOf = (text: string): readonly DriverStream[] => {
  const plan = JSON.parse(text) as {
    readonly format?: string;
    readonly streams: readonly {
      readonly key: string;
      readonly schedule: { readonly times: readonly number[] };
      readonly requests: readonly string[];
      readonly connections?: { readonly mode: string; readonly size?: number };
    }[];
  };
  if (plan.format !== PLAN_FORMAT) throw new Error(`The plan has the format ${String(plan.format)}, not ${PLAN_FORMAT}.`);
  return plan.streams.map(({ key, schedule, requests, connections }) => {
    if (connections?.mode !== "pool" || connections.size === undefined) throw new Error(`The stream ${key} has no pool of connections.`);
    return { key, times: schedule.times, calls: requests.map((request) => JSON.parse(request) as DocumentCall), size: connections.size };
  });
};

/** This function writes one line of the driver: the event, its time in ns on CLOCK_MONOTONIC, and its fields. */
export type Emit = (ev: string, t: bigint, fields?: Readonly<Record<string, unknown>>) => void;

/** The options of one run of the driver. */
export interface DriveOptions {
  readonly host: string;
  readonly port: number;
  readonly wire: Wire;
  readonly streams: readonly DriverStream[];
  /** This promise resolves when the run can start, after the line `ready`. */
  readonly go: () => Promise<void>;
  readonly emit: Emit;
}

const now = (): bigint => process.hrtime.bigint();

/** This function sends the arrivals of one stream over its links. It resolves when each arrival has its reply, or no link is open. */
const driveStream = ({ key, times, calls }: DriverStream, links: readonly Link[], start: bigint, emit: Emit): Promise<void> =>
  new Promise((resolve) => {
    const idle = [...links];
    // The arrivals that are due and wait for a connection, each with the time from which it waits
    const queue: { readonly i: number; readonly since: bigint }[] = [];
    let next = 0;
    let open = links.length;
    let answered = 0;
    const ended = (): boolean => answered === times.length || open === 0;
    const send = (link: Link, i: number, since: bigint | undefined): void => {
      const t = now();
      emit("sent", t, { k: key, i, wait: since === undefined ? 0 : Number(t - since) });
      link.call(calls[i % calls.length] as DocumentCall).then(
        (answer) => {
          emit("replied", answer.t, { k: key, i, status: answer.status });
          answered += 1;
          const waiting = queue.shift();
          if (waiting === undefined) idle.push(link);
          else send(link, waiting.i, waiting.since);
          if (ended()) resolve();
        },
        (error: unknown) => {
          emit("error", now(), { k: key, i, why: String(error) });
          open -= 1;
          if (ended()) resolve();
        },
      );
    };
    const turn = (): void => {
      if (ended()) return resolve();
      const at = Number(now() - start) / 1e6;
      while (next < times.length && (times[next] as number) <= at) {
        const link = idle.shift();
        if (link === undefined) queue.push({ i: next, since: now() });
        else send(link, next, undefined);
        next += 1;
      }
      if (next === times.length) return;
      const left = (times[next] as number) - Number(now() - start) / 1e6;
      if (left > SPIN) setTimeout(turn, Math.floor(left - 1));
      else setImmediate(turn);
    };
    turn();
  });

/** This function does one run: it opens the connections, writes the documents, waits for `go` and sends each stream. */
export const drive = async ({ host, port, wire, streams, go, emit }: DriveOptions): Promise<void> => {
  const pools = await Promise.all(streams.map(({ size }) => Promise.all(Array.from({ length: size }, () => openLink(wire, { host, port })))));
  const links = pools.flat();
  const [first] = links;
  if (first === undefined) throw new Error("The plan has no stream.");
  try {
    const expect = async (link: Link, call: DocumentCall): Promise<void> => {
      const { status } = await link.call(call);
      if (status !== 200) throw new Error(`The call doc.${call.operation} before the run has the status ${status}.`);
    };
    for (const seed of seedsOf(streams.flatMap(({ calls }) => calls))) await expect(first, seed);
    // The first call on each link opens its connection
    await Promise.all(
      links.map(async (link) => {
        for (let count = 0; count < WARM_CALLS; count += 1) await expect(link, { operation: "get", input: { id: "absent" } });
      }),
    );
    emit("ready", now());
    await go();
    const start = now();
    emit("scheduled", start);
    await Promise.all(streams.map((stream, index) => driveStream(stream, pools[index] as readonly Link[], start, emit)));
    emit("done", now());
  } finally {
    for (const link of links) link.close();
  }
};

/**
 * This function starts the driver from a command line and gives its exit code. `write` gets the text of the lines. The
 * lines of one turn of the event loop go out as one text. A write for each line takes too much time of the driver.
 */
export const main = async (argv: readonly string[], write: (text: string) => void): Promise<number> => {
  const { values, positionals } = parseArgs({ args: [...argv], options: { wire: { type: "string" }, plan: { type: "string" }, go: { type: "string" }, "max-s": { type: "string" }, mode: { type: "string" } }, allowPositionals: true });
  let lines: string[] = [];
  const flush = (): void => {
    if (lines.length > 0) write(lines.join(""));
    lines = [];
  };
  const emit: Emit = (ev, t, fields = {}) => {
    if (lines.length === 0) setImmediate(flush);
    lines.push(`${JSON.stringify({ ev, t: Number(t), ...fields })}\n`);
  };
  const [host, port] = positionals;
  const wire = WIRES.find((each) => each === values.wire);
  const goPath = values.go ?? "/tmp/go";
  const ended = new AbortController();
  try {
    if (host === undefined || port === undefined || wire === undefined || values.plan === undefined) throw new Error(`The usage is HOST PORT --wire ${WIRES.join("|")} --plan PATH [--go PATH] [--max-s N].`);
    const go = async (): Promise<void> => {
      while (!existsSync(goPath)) await sleep(1);
    };
    const run = drive({ host, port: Number(port), wire, streams: streamsOf(readFileSync(values.plan, "utf8")), go, emit });
    const deadline = sleep(Number(values["max-s"] ?? 600) * 1000, "deadline" as const, { signal: ended.signal });
    deadline.catch(() => undefined);
    if ((await Promise.race([run, deadline])) === "deadline") emit("deadline", now());
    return 0;
  } catch (error) {
    emit("fail", now(), { why: error instanceof Error ? error.message : String(error) });
    return 1;
  } finally {
    ended.abort();
    flush();
  }
};
