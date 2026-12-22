// The processes of a driver. One process of Node sends its arrivals from one core, thus a cheap server is faster than its driver.
// With `--processes N`, the driver starts N copies of itself. Each copy sends its part of the arrivals over its part of the pool.
//
// - A copy opens its connections and writes `ready`. The first process writes one `ready` for all copies, and it waits for `go`.
// - The first process gives each copy one start time on its standard input. All processes of a host read the same CLOCK_MONOTONIC.
// - An arrival keeps its number in the plan. Thus the lines of all copies are the lines of one driver.

import { spawn } from "node:child_process";
import { text } from "node:stream/consumers";
import type { Emit, StreamOf } from "./stream.ts";

/** The part of one copy of a driver: its index from 0, and the count of the copies. */
export interface Part {
  readonly index: number;
  readonly count: number;
}

/** This time is from the start text to the first arrival, in ns. In this time, each copy reads the text. */
const START_MARGIN = 10_000_000n;

/** The lines of an arrival start with these texts. The first process passes them on and does not parse them. */
const ARRIVAL_LINES: readonly string[] = ["sent", "replied", "error"].map((ev) => `{"ev":"${ev}"`);

/** This function gives the count of the copies that a stream can use. Each copy has a minimum of one connection of a pool. */
const copiesOf = ({ size }: Pick<StreamOf<unknown>, "size">, count: number): number => (size === "fresh" ? count : Math.min(count, size));

/** This function gives the count of the copies for some streams: `count`, or less when no stream has a connection for each copy. */
export const processesOf = (streams: readonly Pick<StreamOf<unknown>, "size">[], count: number): number => Math.max(1, ...streams.map((stream) => copiesOf(stream, count)));

/**
 * This function gives the part of each stream that one copy sends. The arrivals go to the copies in turn, and the pool
 * is in parts of almost one size. A stream with fewer connections than copies has no part in the last copies.
 */
export const partOf = <C>(streams: readonly StreamOf<C>[], { index, count }: Part): readonly StreamOf<C>[] =>
  streams.flatMap((stream) => {
    const copies = copiesOf(stream, count);
    if (index >= copies) return [];
    const numbers = stream.times.flatMap((_, i) => (i % copies === index ? [i] : []));
    const size = stream.size === "fresh" ? stream.size : Math.floor(stream.size / copies) + (index < stream.size % copies ? 1 : 0);
    return [{ ...stream, size, numbers, times: numbers.map((i) => stream.times[i] as number) }];
  });

/** This function reads the text of a part: `INDEX/COUNT`. It throws for another text. */
export const readPart = (value: string): Part => {
  const [, index, count] = /^(\d+)\/(\d+)$/.exec(value) ?? [];
  if (index === undefined || Number(index) >= Number(count)) throw new Error(`The part ${value} is not INDEX/COUNT.`);
  return { index: Number(index), count: Number(count) };
};

/** This function reads the count of the processes. It throws for a text that is not a whole number from 1 to 64. */
export const readProcesses = (value: string): number => {
  const count = Number(value);
  if (!Number.isInteger(count) || count < 1 || count > 64) throw new Error(`The count of the processes is ${value}, not a whole number from 1 to 64.`);
  return count;
};

/** This function reads the time of the start of a copy from its standard input. It throws when the first process ends with no start. */
export const readStart = async (input: NodeJS.ReadableStream): Promise<bigint> => {
  const at = await text(input);
  if (!/^\d+$/.test(at)) throw new Error("The first process of the driver gave no start.");
  return BigInt(at);
};

/** The options of the copies of a driver. */
export interface CopiesOptions {
  /** The arguments of the driver. Each copy gets them, and its part. */
  readonly argv: readonly string[];
  readonly count: number;
  readonly go: () => Promise<void>;
  readonly emit: Emit;
  /** This function writes the lines of a copy with no change. Its text ends with a line feed. */
  readonly pass: (text: string) => void;
  /** This signal stops the copies. */
  readonly signal: AbortSignal;
}

/** This function starts one copy. `ready` resolves at its line `ready`, and `ended` resolves when all its lines are read and it told `done`. */
const startCopy = (index: number, { argv, count, pass, signal }: CopiesOptions): { readonly ready: Promise<void>; readonly ended: Promise<void>; readonly start: (at: bigint) => void } => {
  // the program of a driver is the text of `node -e`, which is one of the arguments of Node
  const child = spawn(process.execPath, [...process.execArgv, "--", ...argv, "--part", `${index}/${count}`], { stdio: ["pipe", "pipe", "inherit"], signal });
  const ready = Promise.withResolvers<void>();
  const ended = Promise.withResolvers<void>();
  let told: { readonly ev?: string; readonly why?: string } = {};
  let rest = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop() as string;
    const arrivals = lines.filter((line) => {
      if (ARRIVAL_LINES.some((start) => line.startsWith(start))) return true;
      told = JSON.parse(line) as typeof told;
      if (told.ev === "ready") ready.resolve();
      return false;
    });
    if (arrivals.length > 0) pass(`${arrivals.join("\n")}\n`);
  });
  const fail = (why: string): void => {
    const error = new Error(`The driver process ${index} of ${count}: ${why}`);
    ready.reject(error);
    ended.reject(error);
  };
  child.on("error", (error) => fail(error.message));
  // a copy that is gone does not read its start: its end tells the cause
  child.stdin.on("error", () => undefined);
  child.on("close", (code) => (told.ev === "done" ? ended.resolve() : fail(told.why ?? `it ended with the code ${String(code)} and no line done.`)));
  return { ready: ready.promise, ended: ended.promise, start: (at) => void child.stdin.end(String(at)) };
};

/** This function does one run with some copies of the driver. It rejects when one copy does not end its part. */
export const runCopies = async (options: CopiesOptions): Promise<void> => {
  const { count, go, emit } = options;
  const copies = Array.from({ length: count }, (_, index) => startCopy(index, options));
  const ended = Promise.all(copies.map((copy) => copy.ended));
  // the first await is for the lines `ready`: a copy that fails before them rejects the two
  ended.catch(() => undefined);
  await Promise.all(copies.map((copy) => copy.ready));
  emit("ready", process.hrtime.bigint(), { processes: count });
  await Promise.race([go(), ended]);
  const start = process.hrtime.bigint() + START_MARGIN;
  emit("scheduled", start);
  for (const copy of copies) copy.start(start);
  await ended;
  emit("done", process.hrtime.bigint());
};
