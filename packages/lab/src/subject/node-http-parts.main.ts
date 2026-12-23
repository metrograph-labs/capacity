// node-http-parts --port N [--ballast BYTES] [--keep-alive-timeout MS] [--cost US]
//   [--loops N] [--checks N] [--period MS] [--decisions N] [--retries N]
//
// The program of the service subject with added parts of the runner (parts.ts). It has the flags and the lines of the
// service subject (node-http-service.main.ts). The line `listening` also has the amounts of the parts. At the signal, the
// line `parts` has the counts of their work. A reader of the lines can thus examine that each part did its work.

import { emit, fail, numberFlag } from "./lines.ts";
import { watchLoop } from "./loop.ts";
import { nodeHttpService } from "./node-http-service.ts";
import { NO_PARTS, addParts, type PartAmounts } from "./parts.ts";
import { BALLAST_PIECE, ballastOf, usedHeap } from "./perform.ts";

const port = numberFlag("--port") ?? fail("no --port. Usage: node-http-parts --port N [--loops N] [--checks N] [--period MS] [--decisions N] [--retries N]");
const keepAlive = numberFlag("--keep-alive-timeout");
const ballast = numberFlag("--ballast") ?? 0;
const cost = numberFlag("--cost") ?? 0;
const amounts = Object.fromEntries(Object.keys(NO_PARTS).map((name) => [name, numberFlag(`--${name}`) ?? 0])) as unknown as PartAmounts;
if (amounts.loops + amounts.checks > 0 && amounts.period === 0) fail("--loops and --checks need --period above 0");
const held = ballastOf(ballast);
const stopLoop = watchLoop();

const subject = nodeHttpService({ port, cost, ...(keepAlive === undefined ? {} : { keepAliveTimeout: keepAlive }) });
const parts = addParts(subject, amounts);
const stopping = (signal: string): void => {
  emit("parts", { ...parts.counts });
  emit("stopping", { signal });
  stopLoop();
  void parts.stop();
};
process.once("SIGTERM", () => stopping("SIGTERM"));
process.once("SIGINT", () => stopping("SIGINT"));

const life = await subject.service.run();
if (life.errors.length > 0) fail(life.errors.join(" "));
parts.start();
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
  parts: amounts,
});
