// The open loop of the Node drivers of the lab: it sends the arrivals of a plan over the links of one protocol. The driver
// `load` of @mark1russell7/harness sends only whole HTTP/1.1 texts on plain TCP. A driver of this file reads the plan of `load`
// and writes the lines of `load`, thus the harness reads its runs in the same way.
//
//   HOST PORT --wire WIRE --plan PATH [--go PATH] [--max-s N] [--processes N] [--ca=PEM]
//
// - The driver opens each connection of each pool, and it makes `WARM_CALLS` calls on each. It makes the calls that the server
//   needs before the plan (`seeds`). Then it writes `ready` and waits for the file --go.
// - It sends each arrival at its time. A send does not wait for the replies of other connections (coordinated omission).
// - `sent` and `replied` name the stream (k) and the arrival (i). `wait` is the time that the arrival waited for an idle
//   connection, in ns. That wait is not a lag of the driver.
// - A fresh stream opens a new connection for each arrival at its time. The connect is a part of the latency.
// - `done` tells that each stream has each reply, or has no connection. `deadline` ends a run after --max-s seconds.
// - `--ca` is the certificate that the driver trusts, as PEM text. Only a wire on TLS reads it. The text starts with `-----`,
//   thus it is in one argument with its name.
// - With --processes, some copies of the driver send the plan together (driver-processes.ts).

import { existsSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { partOf, processesOf, readPart, readProcesses, readStart, runCopies } from "./driver-processes.ts";
import type { Emit, StreamOf } from "./stream.ts";

export type { Emit, StreamConnections, StreamOf } from "./stream.ts";

/** This text is the format of the plan: the format of the client `load` of the harness. */
const PLAN_FORMAT = "systems-load/1";

/** In this time before an arrival, in ms, the driver turns its loop and uses no timer. A timer of Node can be 1 ms late. */
const SPIN = 2;

/** This count is the calls of each connection before a run. A new process of Node starts with slow code, and that code makes a send late. */
export const WARM_CALLS = 8;

/** An answer is the status of a call and the time at which its last byte came, in ns. A call that failed on its wire has the status 500. */
export interface Answer {
  readonly status: number;
  readonly t: bigint;
}

/** A link is one open connection. Its caller waits for the answer of a call before it sends the next call. */
export interface LinkOf<C> {
  readonly call: (call: C) => Promise<Answer>;
  readonly close: () => void;
}

/** The address of a server. */
export interface Address {
  readonly host: string;
  readonly port: number;
}

/** A way is how a driver speaks to its server: how it opens a link, and the calls that it makes before a plan. */
export interface Way<C> {
  readonly open: (address: Address) => Promise<LinkOf<C>>;
  /** This call warms each connection. */
  readonly warm: C;
  /** This function gives the calls that the server needs one time before the calls of a plan. */
  readonly seeds: (calls: readonly C[]) => readonly C[];
}

/**
 * This function reads the streams of the text of a plan. `callOf` reads each request of a stream. It throws for another
 * format, and for a stream with a pipeline: a link has one call in flight.
 */
export const readStreams = <C>(text: string, callOf: (request: string) => C): readonly StreamOf<C>[] => {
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
    const size = connections?.mode === "fresh" ? "fresh" : connections?.mode === "pool" ? connections.size : undefined;
    if (size === undefined) throw new Error(`The stream ${key} has no pool of connections.`);
    return { key, times: schedule.times, calls: requests.map(callOf), size };
  });
};

/** The options of one run of an open loop. */
export interface OpenLoopOptions<C> {
  readonly address: Address;
  readonly way: Way<C>;
  readonly streams: readonly StreamOf<C>[];
  /** This promise resolves when the run can start, after the line `ready`. It can give the time of the start, in ns on CLOCK_MONOTONIC. */
  readonly go: () => Promise<bigint | void>;
  readonly emit: Emit;
}

const now = (): bigint => process.hrtime.bigint();

/** This function opens a link for one call, and it closes the link after the call. */
const callOnce = async <C>({ way, address }: Pick<OpenLoopOptions<C>, "way" | "address">, call: C): Promise<Answer> => {
  const link = await way.open(address);
  try {
    return await link.call(call);
  } finally {
    link.close();
  }
};

/** This function starts `send` for each arrival at its time, with the number of the arrival. It stops when `ended` gives true. */
const atEach = ({ times, numbers }: Pick<StreamOf<unknown>, "times" | "numbers">, start: bigint, ended: () => boolean, send: (i: number) => void): void => {
  let next = 0;
  const turn = (): void => {
    if (ended()) return;
    const at = Number(now() - start) / 1e6;
    while (next < times.length && (times[next] as number) <= at) {
      send(numbers?.[next] ?? next);
      next += 1;
    }
    if (next === times.length) return;
    const left = (times[next] as number) - Number(now() - start) / 1e6;
    if (left > SPIN) setTimeout(turn, Math.floor(left - 1));
    else setImmediate(turn);
  };
  turn();
};

/** This function sends the arrivals of one stream over its links. It resolves when each arrival has its reply, or no link is open. */
const drivePool = <C>(stream: StreamOf<C>, links: readonly LinkOf<C>[], start: bigint, emit: Emit): Promise<void> =>
  new Promise((resolve) => {
    const { key, times, calls } = stream;
    const idle = [...links];
    // The arrivals that are due and wait for a connection, each with the time from which it waits
    const queue: { readonly i: number; readonly since: bigint }[] = [];
    let open = links.length;
    let answered = 0;
    const ended = (): boolean => answered === times.length || open === 0;
    const send = (link: LinkOf<C>, i: number, since: bigint | undefined): void => {
      const t = now();
      emit("sent", t, { k: key, i, wait: since === undefined ? 0 : Number(t - since) });
      link.call(calls[i % calls.length] as C).then(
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
    if (ended()) return resolve();
    atEach(stream, start, ended, (i) => {
      const link = idle.shift();
      if (link === undefined) queue.push({ i, since: now() });
      else send(link, i, undefined);
    });
  });

/** This function sends each arrival of one stream on a new connection. A failed connection is the `error` line of its arrival only. */
const driveFresh = <C>(stream: StreamOf<C>, options: OpenLoopOptions<C>, start: bigint): Promise<void> =>
  new Promise((resolve) => {
    const { key, times, calls } = stream;
    const { emit } = options;
    let ended = 0;
    const end = (): void => {
      ended += 1;
      if (ended === times.length) resolve();
    };
    if (times.length === 0) return resolve();
    atEach(stream, start, () => false, (i) => {
      emit("sent", now(), { k: key, i, wait: 0 });
      callOnce(options, calls[i % calls.length] as C)
        .then(
          (answer) => emit("replied", answer.t, { k: key, i, status: answer.status }),
          (error: unknown) => emit("error", now(), { k: key, i, why: String(error) }),
        )
        .then(end);
    });
  });

/** This function does one run: it opens the connections, makes the calls before the plan, waits for `go` and sends each stream. */
export const openLoop = async <C>(options: OpenLoopOptions<C>): Promise<void> => {
  const { address, way, streams, go, emit } = options;
  if (streams.length === 0) throw new Error("The plan has no stream.");
  const pools = await Promise.all(streams.map(({ size }) => Promise.all(Array.from({ length: size === "fresh" ? 0 : size }, () => way.open(address)))));
  const links = pools.flat();
  try {
    const expect = async (answer: Promise<Answer>, call: C): Promise<void> => {
      const { status } = await answer;
      if (status !== 200) throw new Error(`The call ${JSON.stringify(call).slice(0, 80)} before the run has the status ${status}.`);
    };
    for (const seed of way.seeds(streams.flatMap(({ calls }) => calls))) await expect(callOnce(options, seed), seed);
    // The first call on each link opens its connection
    await Promise.all(
      links.map(async (link) => {
        for (let count = 0; count < WARM_CALLS; count += 1) await expect(link.call(way.warm), way.warm);
      }),
    );
    if (streams.some(({ size }) => size === "fresh")) for (let count = 0; count < WARM_CALLS; count += 1) await expect(callOnce(options, way.warm), way.warm);
    emit("ready", now());
    const start = (await go()) ?? now();
    emit("scheduled", start);
    await Promise.all(streams.map((stream, index) => (stream.size === "fresh" ? driveFresh(stream, options, start) : drivePool(stream, pools[index] as readonly LinkOf<C>[], start, emit))));
    emit("done", now());
  } finally {
    for (const link of links) link.close();
  }
};

/** A driver program is its wires, the way of each wire, and the reader of a request of a plan. */
export interface DriverProgram<C, W extends string> {
  readonly wires: readonly W[];
  /** This function gives the way of a wire. `ca` is the certificate that the driver trusts, as PEM text. */
  readonly wayOf: (wire: W, ca?: string) => Way<C>;
  readonly callOf: (request: string) => C;
}

/**
 * This function starts a driver from a command line and gives its exit code. `write` gets the text of the lines. The
 * lines of one turn of the event loop go out as one text. A write for each line takes too much time of the driver.
 *
 * With `--processes N`, copies of the driver send the plan (`runCopies`). A copy has the option `--part`. It sends its part of each
 * stream, and it reads the time of its start from its standard input. Only the first copy makes the calls before the plan (`seeds`).
 */
export const runDriver = async <C, W extends string>(program: DriverProgram<C, W>, argv: readonly string[], write: (text: string) => void): Promise<number> => {
  const { values, positionals } = parseArgs({ args: [...argv], options: { wire: { type: "string" }, plan: { type: "string" }, go: { type: "string" }, "max-s": { type: "string" }, mode: { type: "string" }, processes: { type: "string" }, ca: { type: "string" }, part: { type: "string" } }, allowPositionals: true });
  let lines: string[] = [];
  const flush = (): void => {
    if (lines.length > 0) write(lines.join(""));
    lines = [];
  };
  const pass = (text: string): void => {
    if (lines.length === 0) setImmediate(flush);
    lines.push(text);
  };
  const emit: Emit = (ev, t, fields = {}) => pass(`${JSON.stringify({ ev, t: Number(t), ...fields })}\n`);
  const [host, port] = positionals;
  const wire = program.wires.find((each) => each === values.wire);
  const goPath = values.go ?? "/tmp/go";
  const ended = new AbortController();
  try {
    if (host === undefined || port === undefined || wire === undefined || values.plan === undefined) throw new Error(`The usage is HOST PORT --wire ${program.wires.join("|")} --plan PATH [--go PATH] [--max-s N] [--processes N] [--ca=PEM].`);
    const go = async (): Promise<void> => {
      while (!existsSync(goPath)) await sleep(1);
    };
    const streams = readStreams(readFileSync(values.plan, "utf8"), program.callOf);
    const processes = processesOf(streams, readProcesses(values.processes ?? "1"));
    const options = { address: { host, port: Number(port) }, way: program.wayOf(wire, values.ca), emit };
    const part = values.part === undefined ? undefined : readPart(values.part);
    const run =
      part !== undefined
        ? openLoop({ ...options, way: part.index === 0 ? { ...options.way, seeds: () => options.way.seeds(streams.flatMap(({ calls }) => calls)) } : { ...options.way, seeds: () => [] }, streams: partOf(streams, part), go: () => readStart(process.stdin) })
        : processes > 1
          ? runCopies({ argv, count: processes, go, emit, pass, signal: ended.signal })
          : openLoop({ ...options, streams, go });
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
