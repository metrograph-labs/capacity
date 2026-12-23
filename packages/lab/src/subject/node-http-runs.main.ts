// node-http-runs --port N [--ballast BYTES] [--keep-alive-timeout MS] [--cost US]
//   [--open N] [--period MS] [--starts N] [--steps N]
//
// The program of the service subject with the runs of a workflow runner (runs.ts). It has the flags and the lines of the
// service subject (node-http-service.main.ts). The line `listening` also has the amounts of the runs. At the signal, the
// line `runs` has the counts of their work. A reader of the lines can thus examine that the runner did its work.

import { emit, fail, numberFlag } from "./lines.ts";
import { watchLoop } from "./loop.ts";
import { nodeHttpService } from "./node-http-service.ts";
import { BALLAST_PIECE, ballastOf, usedHeap } from "./perform.ts";
import { NO_RUNS, addRuns, type RunAmounts } from "./runs.ts";

const port = numberFlag("--port") ?? fail("no --port. Usage: node-http-runs --port N [--open N] [--period MS] [--starts N] [--steps N]");
const keepAlive = numberFlag("--keep-alive-timeout");
const ballast = numberFlag("--ballast") ?? 0;
const cost = numberFlag("--cost") ?? 0;
const amounts = Object.fromEntries(Object.keys(NO_RUNS).map((name) => [name, numberFlag(`--${name}`) ?? 0])) as unknown as RunAmounts;
if (amounts.open > 0 && amounts.period === 0) fail("--open needs --period above 0");
if (amounts.open + amounts.starts > 0 && amounts.steps === 0) fail("--open and --starts need --steps above 0");
const held = ballastOf(ballast);
const stopLoop = watchLoop();

const subject = nodeHttpService({ port, cost, ...(keepAlive === undefined ? {} : { keepAliveTimeout: keepAlive }) });
const runs = await addRuns(subject, amounts);
const stopping = (signal: string): void => {
  emit("runs", { ...runs.counts });
  emit("stopping", { signal });
  stopLoop();
  void runs.stop();
};
process.once("SIGTERM", () => stopping("SIGTERM"));
process.once("SIGINT", () => stopping("SIGINT"));

const life = await subject.service.run();
if (life.errors.length > 0) fail(life.errors.join(" "));
runs.start();
const address = subject.server.address();
emit("listening", {
  port: typeof address === "object" && address !== null ? address.port : port,
  node: process.version,
  pid: process.pid,
  keepAliveTimeout: subject.server.keepAliveTimeout,
  ballast,
  cost,
  objects: held.length * BALLAST_PIECE,
  heap: usedHeap(),
  state: life.state,
  runs: amounts,
});
