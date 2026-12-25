// node --expose-gc [the options of Node of the run] app-start --run FILE --case POINT (--seeded DIR | --home DIR)
//   --watch MS [--ballast BYTES@MOMENT ...] [--samples MS] [--profile DIR]
//
// The start program of an app case. The lab writes the run file --run from the contract `capacity-app.json` of a tree.
// The program starts the run of the contract in its own process: it sets the arguments, the folder and the environment of
// the run, and it imports the script of the run. Thus the container holds the process of the app and no second process
// of the lab, as the target does. The child has the same measures as the start programs of the other subjects.
//
// With --seeded, the program copies the store into a new folder, and the app opens the copy. With --home, the app opens
// the folder in place: the lab copied the store before the child. The folder is the placeholder `{store}` of the run.
// A run with the placeholder `{port}` gets the port 0, thus the system gives the app a free port at its bind. The program
// reads that port from the server in its own process. At a point with a load of HTTP, the run gets the port of
// the run file, and the driver in the sidecar sends its requests to that port. When the port of the run file is 0, the
// program tells the driver the port that the app got. Each --ballast starts a process that holds BYTES
// of resident memory, at the MOMENT `start` (before the import of the app) or `ready` (at the ready signal). With
// --samples, a worker samples the reads, the major faults and the resident set of the process.
//
// With --profile, the program keeps a CPU profile of its own process from the import of the app to the ready signal
// (CAP-115). It writes the profile into DIR as `<run>.<case>.<pid>.cpuprofile`, in the format of Chrome DevTools. The
// profiler slows the start, thus the lab does not judge the measures of such a child.
//
// The app is ready at its ready signal. A signal `line` is a write of the text of the signal to stdout or to stderr. A
// signal `http` is the first status 200 of the path on a port of the app, with a probe each 10 milliseconds. After the signal, the program
// watches the memory for --watch milliseconds. At a point with a load of HTTP, the program starts the load at the start of
// the watch, and it waits for the read of the driver after the watch. Then it stops the ballasts and the samples, and it sends SIGTERM to its
// own process: the listeners of the app close it. The close ends at the exit of the process.
//
// The last line of the program is one JSON line, as a child line of `@mark1russell7/rigor-bench/fresh`:
// - `ms` is the time from the import of the app to the ready signal.
// - `readiness` is the time from the start of the process to the ready signal, less the copy and the ballasts of the
//   moment `start`. `firstPass` is null, because the lab does not time the first pass of an app.
// - `startHeap` and `watchHeap` are the heap peaks of the start and of the watch.
// - `watchCpu` is the CPU time of the process over the watch, in milliseconds, and `watchMs` is the time of the watch. The
//   CPU time has the load of the fakes on the app, and the small work of the watch of the memory.
// - `startCpu` is the CPU time of the process from the import of the app to the ready signal, in milliseconds.
// - `startLoop` and `watchLoop` are the blocks of the event loop from the import to ready, and over the watch. Each has
//   `longestMs`, the longest gap between two ticks of the timer of the watch of the loop, and `blockCount`, the count of
//   gaps over `LOOP_BLOCK_MS`. `longestAt` is the start of the longest block from the start of the process, or null
//   when no gap is over the limit. The full GC of the program at ready is in neither of the two.
// - `peakRss` is VmHWM at ready. `ready` and `watch` are the memory at ready and the peak over the watch.
// - `io` is the reads and the faults of the process at ready. `live` is the used heap after a full GC at ready.
// - `limit` is the heap size limit of V8. `copyMs` and `ballastMs` are the times of the copy and of the ballasts of the
//   moment `start`.
// - `closeMs` is the time from SIGTERM to the exit. It is null when the app has no listener of SIGTERM, because then
//   the signal ends the process at once. It is also null when the app does not end in 10 seconds. `closeCode` is the
//   exit code of the app after the close.
// - `passes` is the count of the lines `pass` of the run in the watch, and `writes` is each line `write` of the run, with its
//   times and `ms` from the start of the process. `readings` is each line `readings` of the run, with its readings and
//   `ms`. `amounts` is the last line `amounts` of the run in the watch: each run variable of the contract, as an amount in
//   its unit. The lines of the run in the contract name them. With no such line, each is null.
// - `load` is the read of each class of HTTP by the driver (`LoadRead`), by the id of the class. It is null at a point with
//   no load of HTTP.
// - `ballasts` is each ballast, and `samples` is each sample of the worker, with `ms` from the start of the process.
// - `open` names the resources at the line. `endMs` is the time from the start of the process to the line.
//
// An app that ends before the end of the watch, or whose import fails, ends the child with the exit code 1. A driver with
// no read also does this.

import { tracingChannel } from "node:diagnostics_channel";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { Session } from "node:inspector/promises";
import { connect, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { getHeapStatistics } from "node:v8";
import { heapAfterGc, processIo, processMemory, startBallast, watchHeap, watchIo, watchMemory, type Ballast, type IoWatch } from "@mark1russell7/rigor-bench/fresh";
import { watchEventLoop, type LoopSpan } from "@mark1russell7/lag/node";
import { errorMessage } from "@mark1russell7/text";
import type { AppRunFile } from "../start-app.ts";
import { PHASE_LINES, openLine } from "./heap-stop.ts";
import { READY_POLL_MS, httpProbe, lineRecorder, runLineFields, textWatch, type LineRecorder } from "./ready.ts";
/** This time is the longest close, in milliseconds. It is in the margin of the time limit of a child. */
const CLOSE_GRACE_MS = 10_000;

/** A gap of the event loop over this time, in milliseconds, is a block in the fields `startLoop` and `watchLoop`. */
const LOOP_BLOCK_MS = 50;

/** This function gives the fields of the blocks of one span of the watch of the event loop. */
const blocksOf = (span: LoopSpan): { readonly longestMs: number; readonly blockCount: number; readonly longestAt: number | null } => {
  const longest = span.blocks.reduce<LoopSpan["blocks"][number] | undefined>((top, each) => (top === undefined || each.durationMs > top.durationMs ? each : top), undefined);
  return { longestMs: span.longestMs, blockCount: span.blockCount, longestAt: longest?.startedAt ?? null };
};

const { values } = parseArgs({
  options: {
    run: { type: "string" },
    case: { type: "string" },
    seeded: { type: "string" },
    home: { type: "string" },
    watch: { type: "string" },
    ballast: { type: "string", multiple: true },
    samples: { type: "string" },
    profile: { type: "string" },
  },
});
// The lab gives --case to each start program. The run of an app is the same at each point. The program reads the point only
// for the load of HTTP and for the name of a profile.
if (values.run === undefined || (values.seeded === undefined) === (values.home === undefined)) throw new RangeError("The program needs --run, and --seeded or --home.");
const watchMs = Number(values.watch);
if (!(Number.isFinite(watchMs) && watchMs > 0)) throw new RangeError("--watch is a time above 0.");

// The samples start first, thus they have the import of the app.
const sampleMs = values.samples === undefined ? undefined : Number(values.samples);
if (sampleMs !== undefined && !(Number.isFinite(sampleMs) && sampleMs > 0)) throw new RangeError("--samples is a time above 0.");
const sampler: IoWatch | undefined = sampleMs === undefined ? undefined : watchIo(sampleMs);

/** A ballast flag is a whole number of bytes and a moment, for example `337641472@start`. */
interface BallastFlag {
  readonly bytes: number;
  readonly at: "start" | "ready";
}
const flags: readonly BallastFlag[] = (values.ballast ?? []).map((text) => {
  const [bytes = "", at = ""] = text.split("@");
  const value = Number(bytes);
  if (!(Number.isSafeInteger(value) && value > 0) || (at !== "start" && at !== "ready")) throw new RangeError(`The ballast "${text}" is not BYTES@start or BYTES@ready.`);
  return { bytes: value, at };
});

const run = JSON.parse(readFileSync(values.run, "utf8")) as AppRunFile;

let home: string;
let copyMs = 0;
if (values.home === undefined) {
  home = mkdtempSync(join(tmpdir(), "app-start-"));
  const copied = performance.now();
  cpSync(values.seeded!, home, { recursive: true });
  copyMs = performance.now() - copied;
} else {
  home = values.home;
}

const load = run.load?.points.includes(values.case ?? "") === true ? run.load : undefined;
const port = run.slots.port === undefined ? undefined : String(load?.port ?? 0);

/** This function puts the folder of the store and the port into a text of the run, in place of the tokens of the lab. */
const filled = (text: string): string => {
  let out = text.replaceAll(run.slots.store, () => home);
  if (run.slots.port !== undefined && port !== undefined) out = out.replaceAll(run.slots.port, () => port);
  return out;
};

// The ballasts of the moment `start` are the other processes of the target. They hold their memory before the start.
const ballasts: { readonly flag: BallastFlag; readonly ballast: Promise<Ballast> }[] = [];
const filling = performance.now();
for (const flag of flags.filter((each) => each.at === "start")) {
  const ballast = startBallast(flag.bytes);
  ballasts.push({ flag, ballast });
  await ballast;
}
const ballastMs = performance.now() - filling;

// The state of the child: the exit of the app before the line is a failure of the app.
let state: "start" | "close" | "done" = "start";
const fail = (why: string): void => {
  if (state !== "start") return;
  state = "done";
  writeSync(2, `app-start: ${why}\n`);
  process.exitCode = 1;
};
process.on("exit", (code) => fail(`The app "${run.app}" ended with the code ${code} before the end of the watch.`));

let readyAt: number | undefined;
let signal: () => void = () => undefined;
const signalled = new Promise<void>((resolve) => {
  signal = resolve;
});
const mark = (): void => {
  if (readyAt !== undefined) return;
  readyAt = performance.now();
  signal();
};
const { ready } = run;
const kinds = run.lines;
const recorders: LineRecorder[] = [];
if (ready.kind === "line" || kinds.length > 0) {
  // Each write of the app to stdout or to stderr goes through the check of the ready signal and the recorder of the lines.
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream) as (...args: unknown[]) => boolean;
    const seen = ready.kind === "line" ? textWatch(ready.text) : undefined;
    const recorder = kinds.length > 0 ? lineRecorder(kinds) : undefined;
    if (recorder !== undefined) recorders.push(recorder);
    stream.write = ((chunk: unknown, ...rest: unknown[]): boolean => {
      const text = typeof chunk === "string" ? chunk : Buffer.from(chunk as Uint8Array).toString("utf8");
      if (seen !== undefined && readyAt === undefined && seen(text)) mark();
      recorder?.write(text, performance.now());
      return write(chunk, ...rest);
    }) as typeof stream.write;
  }
}
const http = ready.kind === "http" ? await import("node:http") : undefined;

/** This port is the port of the app: the port of its ready path, or the port of its first server. The run file gives it when it is not 0. */
let appPort = load?.port === 0 ? undefined : load?.port;
/** This function probes the ready path on one port until the app is ready. Each port has its own loop, thus a slow server holds no other probe back. */
const probe = async (each: number): Promise<void> => {
  while (http !== undefined && ready.kind === "http" && readyAt === undefined) {
    if (await httpProbe(http, each, ready.path)) {
      if (readyAt === undefined) appPort = each;
      mark();
    } else await sleep(READY_POLL_MS);
  }
};
if (appPort === undefined) {
  // Node tells each bind of a server of this process. Thus the port has one owner from its bind to the end.
  tracingChannel("net.server.listen").asyncEnd.subscribe((message) => {
    const address = (message as { readonly server: Server }).server.address();
    if (typeof address !== "object" || address === null) return;
    appPort ??= address.port;
    void probe(address.port);
  });
}

// The arguments, the folder and the environment of the run. The script of the run reads them as the main module does.
process.chdir(run.cwd);
process.argv = [process.argv[0] ?? process.execPath, run.script, ...run.args.map(filled)];
for (const [name, text] of Object.entries(run.env)) process.env[name] = filled(text);

// The profiler starts before the import, thus the profile has the load and the compile of the modules of the app.
const profiler = values.profile === undefined ? undefined : new Session();
if (profiler !== undefined) {
  profiler.connect();
  await profiler.post("Profiler.enable");
  await profiler.post("Profiler.start");
}
const startHeap = watchHeap();
// The watch of the loop starts before the import, thus its first span has each block of the start of the app.
const loop = watchEventLoop({ limitMs: LOOP_BLOCK_MS });
// A child over its time limit prints no JSON line. This line tells the lab when the app started (`openedOf`).
writeSync(1, `${openLine(performance.now())}\n`);
const cpuOfImport = process.cpuUsage();
const started = performance.now();
void import(pathToFileURL(run.script).href).catch((error: unknown) => {
  fail(`The import of the app "${run.app}" failed: ${error instanceof Error && error.stack !== undefined ? error.stack : errorMessage(error)}`);
  process.exit(1);
});

if (appPort !== undefined) void probe(appPort);
await signalled;
const at = readyAt ?? performance.now();
const startLoop = blocksOf(loop.span());
const cpuToReady = process.cpuUsage(cpuOfImport);
const startCpu = (cpuToReady.user + cpuToReady.system) / 1000;
const ms = at - started;
const readiness = at - copyMs - ballastMs;
const heapOfStart = startHeap.stop();
// A child that V8 stops at its heap limit prints no JSON line. The line of each phase tells the lab where V8 stopped it (`heapStopOf`).
writeSync(1, `${PHASE_LINES.ready}\n`);
const io = processIo();
const memory = processMemory();
const live = heapAfterGc();
// The profile ends at ready. Its write is in the span that the program drops below.
if (profiler !== undefined && values.profile !== undefined) {
  const { profile } = await profiler.post("Profiler.stop");
  profiler.disconnect();
  const name = `${basename(values.run, ".json")}.${values.case ?? "case"}.${process.pid}.cpuprofile`;
  writeFileSync(join(values.profile, name), JSON.stringify(profile));
}

// The ballasts of the moment `ready` start at the ready signal. The watch does not wait for them.
for (const flag of flags.filter((each) => each.at === "ready")) ballasts.push({ flag, ballast: startBallast(flag.bytes) });

/** This function connects to the driver of the load of HTTP. The program ends with the code 1 when the driver does not answer. */
const driverOf = (control: number): Promise<{ readonly socket: Socket; readonly answer: Promise<string> }> =>
  new Promise((resolve) => {
    const refuse = (error: Error): void => {
      fail(`The driver of the load of HTTP gave no read: ${error.message}`);
      process.exit(1);
    };
    const socket = connect(control, "127.0.0.1", () => {
      const answer = new Promise<string>((done) => {
        let text = "";
        socket.setEncoding("utf8");
        socket.on("data", (chunk: string) => (text += chunk));
        socket.on("end", () => done(text));
      });
      resolve({ socket, answer });
    });
    socket.on("error", refuse);
  });
const driver = load === undefined ? undefined : await driverOf(load.control);

// This span holds the full GC of the program at ready. It is not a block of the app, thus the program drops it.
loop.span();
const watch = watchMemory();
const heapOfWatch = watchHeap();
writeSync(1, `${PHASE_LINES.watch}\n`);
const cpuOfReady = process.cpuUsage();
const watchStarted = performance.now();
driver?.socket.write(`${watchMs} ${appPort ?? 0}\n`);
await sleep(watchMs);
const cpuOfWatch = process.cpuUsage(cpuOfReady);
const watchCpu = (cpuOfWatch.user + cpuOfWatch.system) / 1000;
const watchLoop = blocksOf(loop.span());
loop.stop();
const watchEnd = performance.now();
const watchedMs = watchEnd - watchStarted;
const recorded = runLineFields(kinds, recorders.flatMap((each) => each.lines()), at, watchEnd, run.units);
const watched = watch.peak();
watch.stop();
const watchedHeap = heapOfWatch.stop();
writeSync(1, `${PHASE_LINES.close}\n`);

// The driver answers after the last reply. The app is still open, thus it can give the replies of the end of the watch.
let loadReads: unknown = null;
if (driver !== undefined) {
  const text = await driver.answer;
  const answer = (text.trim() === "" ? { error: "The answer is empty." } : JSON.parse(text)) as { readonly load?: unknown; readonly error?: string };
  if (answer.load === undefined) {
    fail(`The driver of the load of HTTP gave no read: ${answer.error ?? text}`);
    process.exit(1);
  }
  loadReads = answer.load;
}

// The ballasts and the samples stop before the close, because they keep the process alive.
const held = [];
for (const { flag, ballast } of ballasts) {
  const each = await ballast;
  await each.stop();
  held.push({ bytes: flag.bytes, at: flag.at, rss: each.rss, ms: each.ms });
}
const samples = sampler === undefined ? [] : (await sampler.stop()).map(({ at: time, ...sample }) => ({ ms: time - performance.timeOrigin, ...sample }));

const line = {
  ms,
  readiness,
  firstPass: null,
  peakRss: memory.peakRss,
  ready: memory,
  io,
  live,
  startHeap: heapOfStart,
  watch: watched,
  watchHeap: watchedHeap,
  watchCpu,
  watchMs: watchedMs,
  startCpu,
  startLoop,
  watchLoop,
  passes: recorded.passes,
  stalled: false,
  limit: getHeapStatistics().heap_size_limit,
  copyMs,
  ballastMs,
  ballasts: held,
  samples,
  writes: recorded.writes,
  readings: recorded.readings,
  amounts: recorded.amounts,
  load: loadReads,
};

/** This function writes the line of the child, and it removes the copy of --seeded. It does only synchronous work, for the event `exit`. */
const finish = (closeMs: number | null, closeCode: number | null): void => {
  if (state === "done") return;
  state = "done";
  if (values.home === undefined) rmSync(home, { recursive: true, force: true });
  writeSync(1, `${JSON.stringify({ ...line, closeMs, closeCode, open: process.getActiveResourcesInfo(), endMs: performance.now() })}\n`);
};

if (process.listenerCount("SIGTERM") === 0) {
  // With no listener, SIGTERM ends the process at once. The close has no time to measure.
  finish(null, null);
  process.exit(0);
} else {
  state = "close";
  const closing = performance.now();
  process.once("exit", (code) => {
    finish(performance.now() - closing, code);
    process.exitCode = 0;
  });
  // A resource that the close left open keeps the process alive. The line names it after the grace time.
  setTimeout(() => {
    finish(null, null);
    process.exit(0);
  }, CLOSE_GRACE_MS).unref();
  process.kill(process.pid, "SIGTERM");
}
