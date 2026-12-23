// The driver of the requests of HTTP, for the program `fakes` of the sidecar of an app case. It sends the requests of
// each class of HTTP of a point to the app, on the CPUs that the child does not use.
//
// The load is an open loop: a schedule of `@mark1russell7/rigor-chaos` has the time of each request before the first one
// starts. Thus a slow app does not make its own load smaller. The requests of a class come at equal steps, as the events
// of a fake do. Thus each child of a point gets the same count of requests.
//
// The program `app-start` tells the driver when the load starts, on the control port. It writes the time of the load in
// milliseconds and the port of the app as one line. The driver sends the requests for that time. It waits `DRAIN_MS` at most for the last
// replies, and it answers with one JSON line: the read of each class (`LoadRead`).

import { Agent, request as httpRequest } from "node:http";
import { createServer, type Server } from "node:net";
import { bodyMaker } from "@mark1russell7/capacity";
import { constant, latencyQuantile, measureLoad, schedule, type Completion, type Schedule } from "@mark1russell7/rigor-chaos";
import { errorMessage } from "@mark1russell7/text";
import type { AppLoad, HttpLoad } from "../start-app.ts";

/** This time is the longest wait for the last replies after the end of a load, in milliseconds. It is in the margin of the time limit of a child. */
export const DRAIN_MS = 5000;

/** This name is the header of a request that names its class. An app can ignore it, and a log of the app can show it. */
export const CLASS_HEADER = "x-capacity-class";

/** The read of the load of one class of HTTP, as the driver saw it. Each time is in milliseconds, from the planned time of a request. */
export interface LoadRead {
  /** This count is the requests that the schedule planned in the time of the load. */
  readonly planned: number;
  readonly unsent: number;
  /** This count is the requests with no full reply at the end of the wait. */
  readonly unanswered: number;
  /** This count is the requests with an error of the connection, or with a status that is not 200 to 299. */
  readonly failed: number;
  /** This text is the first failure, or null. */
  readonly failure: string | null;
  /** This time is the largest lag of the driver: the time of a send less its planned time. It is null with no send. */
  readonly lagMs: number | null;
  /** These times are the median and the p99 of the latency. They are null with no planned request. */
  readonly p50Ms: number | null;
  readonly p99Ms: number | null;
  /** This count is the bytes of the bodies of the replies. */
  readonly replyBytes: number;
}

/** The state of the load of one class while the driver sends it. */
interface ClassRun {
  readonly load: HttpLoad;
  readonly plan: Schedule;
  /** This function gives the body of the request at an index of the plan. */
  readonly bodyOf: (index: number) => Buffer;
  readonly sent: number[];
  readonly done: (number | null)[];
  next: number;
  open: number;
  failed: number;
  failure: string | null;
  replyBytes: number;
}

/**
 * This function gives the bodies of the requests of a class. A class with a content gets a new body for each request, because
 * the body has the time and the ids of its request. The function throws a `RangeError` for bytes that do not hold one item.
 */
const bodiesOf = ({ id, bytes, content }: HttpLoad): ((index: number) => Buffer) => {
  if (content === undefined) {
    const body = Buffer.alloc(bytes, "x");
    return () => body;
  }
  const maker = bodyMaker(content, bytes);
  if (maker === undefined) throw new RangeError(`The ${bytes} B of a body of the class "${id}" do not hold one item of its content.`);
  return (index) => Buffer.from(maker.bodyOf({ index, ms: Date.now() }), "latin1");
};

/**
 * This function sends the requests of each class to the port of the loopback for `ms` milliseconds. It gives the read
 * of each class by its id. The first request of a class starts at the first time of its schedule.
 */
export const drive = async (loads: readonly HttpLoad[], port: number, ms: number, drainMs: number = DRAIN_MS): Promise<Readonly<Record<string, LoadRead>>> => {
  // Each connection stays open for the next request, as the connections of a proxy do. No limit holds a request back.
  const agent = new Agent({ keepAlive: true });
  const runs = loads.map(
    (load): ClassRun => ({ load, plan: schedule(constant(load.rate, ms), { arrivals: "uniform" }), bodyOf: bodiesOf(load), sent: [], done: [], next: 0, open: 0, failed: 0, failure: null, replyBytes: 0 }),
  );
  const started = performance.now();
  const clock = (): number => performance.now() - started;
  let idle: () => void = () => undefined;

  const send = (run: ClassRun): void => {
    const index = run.next;
    run.next += 1;
    run.open += 1;
    const body = run.bodyOf(index);
    run.sent[index] = clock();
    run.done[index] = null;
    let ended = false;
    const end = (failure: string | null): void => {
      if (ended) return;
      ended = true;
      run.done[index] = clock();
      run.open -= 1;
      if (failure !== null) {
        run.failed += 1;
        run.failure ??= failure;
      }
      idle();
    };
    const { method, path } = run.load;
    const headers = { [CLASS_HEADER]: run.load.id, ...(body.length > 0 || method === "POST" || method === "PUT" || method === "PATCH" ? { "content-length": String(body.length) } : {}), ...(run.load.content === undefined ? {} : { "content-type": run.load.content.type }) };
    const request = httpRequest({ host: "127.0.0.1", port, method, path, agent, headers }, (response) => {
      const status = response.statusCode ?? 0;
      response.on("data", (chunk: Buffer) => (run.replyBytes += chunk.length));
      response.on("end", () => end(status >= 200 && status <= 299 ? null : `the status ${status}`));
      response.on("error", (error) => end(errorMessage(error)));
    });
    request.on("error", (error) => end(errorMessage(error)));
    request.end(body.length > 0 ? body : undefined);
  };

  // One timer sends each request that is due. A late timer sends all of them at once, and the lag of each one tells it.
  await new Promise<void>((resolve) => {
    const step = (): void => {
      for (const run of runs) while ((run.plan.times[run.next] ?? Number.POSITIVE_INFINITY) <= clock()) send(run);
      const due = Math.min(...runs.map((run) => run.plan.times[run.next] ?? Number.POSITIVE_INFINITY), ms);
      if (clock() >= ms) resolve();
      else setTimeout(step, Math.max(0, due - clock()));
    };
    step();
  });
  if (runs.some((run) => run.open > 0)) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, drainMs);
      idle = () => {
        if (runs.some((run) => run.open > 0)) return;
        clearTimeout(timer);
        resolve();
      };
    });
  }
  const end = clock();
  const reads = runs.map((run): [string, LoadRead] => {
    const completions = run.sent.map((sent, index): Completion => ({ index, sent, done: run.done[index] ?? null }));
    const measure = measureLoad(run.plan, completions, end);
    const quantileOf = (p: number): number | null => (measure.planned === 0 ? null : latencyQuantile(measure, p));
    return [
      run.load.id,
      {
        planned: measure.planned,
        unsent: measure.unsent,
        unanswered: measure.unfinished,
        failed: run.failed,
        failure: run.failure,
        lagMs: measure.lag.length === 0 ? null : measure.lag.reduce((most, lag) => Math.max(most, lag), 0),
        p50Ms: quantileOf(0.5),
        p99Ms: quantileOf(0.99),
        replyBytes: run.replyBytes,
      },
    ];
  });
  agent.destroy();
  return Object.fromEntries(reads);
};

/**
 * This function starts the control server of the driver on the loopback. Each connection gives one load. The client writes
 * the time of the load in milliseconds as one line. A port after the time replaces the port of the load. The server
 * answers with one JSON line. The line has the field `load`, or the field `error` for a time that is not above 0.
 */
export const serveDriver = (load: AppLoad): Promise<Server> =>
  new Promise((resolve, reject) => {
    const server = createServer((socket) => {
      let text = "";
      let begun = false;
      socket.setEncoding("utf8");
      // The app can end before the end of its load. Then nobody reads the answer.
      socket.on("error", () => undefined);
      socket.on("data", (chunk: string) => {
        text += chunk;
        if (begun || !text.includes("\n")) return;
        begun = true;
        const [ms = Number.NaN, port = load.port] = text.slice(0, text.indexOf("\n")).split(" ").map(Number);
        if (!(Number.isFinite(ms) && ms > 0)) {
          socket.end(`${JSON.stringify({ error: "The time of the load is not above 0." })}\n`);
          return;
        }
        void drive(load.classes, port, ms).then(
          (reads) => socket.end(`${JSON.stringify({ load: reads })}\n`),
          (error: unknown) => socket.end(`${JSON.stringify({ error: errorMessage(error) })}\n`),
        );
      });
    });
    server.once("error", reject);
    server.listen(load.control, "127.0.0.1", () => resolve(server));
  });
