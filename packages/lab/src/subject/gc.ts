// The watch of the garbage collector of a subject. Each 100 ms, the subject writes one line `gc` with the
// pauses of the span. The source of the pauses is the source of `@mark1russell7/lag/node`.
//
// - `ms` is the length of the span. The line `t` is the end of the span.
// - `count` is the pauses of the span, `total` is their time in ms, and `max` is the longest one in ms.
// - `limit` is the heap limit of V8 in bytes. V8 takes it from the memory of the container at the start of the process.
// - Node gives a pause after it ends. Thus the pause counts in the span of its report, not in the span of its start.
//
// The observer of the pauses raises the CPU time of a request (CAP-140). Thus only the subject `node-http-gc` has this
// watch, and the laws of the CPU time come from the subject with no watch.

import { performance, PerformanceObserver } from "node:perf_hooks";
import { getHeapStatistics } from "node:v8";
import type { GcPause, GcPauses } from "@mark1russell7/lag/node";
import { emit } from "./lines.ts";

/** This time is the length of each span of the watch, in ms. */
export const GC_PERIOD_MS = 100;

/** The pauses of one span: their count, their time and the longest one, in ms. */
export interface GcSpan {
  readonly count: number;
  readonly total: number;
  readonly max: number;
}

/** This function gives the count, the time and the longest pause of some pauses. No pause gives 0 for each one. */
export const gcSpanOf = (pauses: readonly GcPause[]): GcSpan => ({
  count: pauses.length,
  total: pauses.reduce((sum, pause) => sum + pause.duration, 0),
  max: pauses.reduce((most, pause) => Math.max(most, pause.duration), 0),
});

/**
 * This function starts a source of the pauses of the collector: the `gc` entries of `PerformanceObserver`. It has the type of
 * the source of lag. It ends when lag exports its own source. The observer does not keep the process alive.
 */
export const observeGc = (): GcPauses => {
  let held: GcPause[] = [];
  const observer = new PerformanceObserver((list) => {
    for (const { startTime, duration } of list.getEntries()) held.push({ startTime, duration });
  });
  observer.observe({ entryTypes: ["gc"] });
  return {
    take: () => {
      const taken = held;
      held = [];
      return taken;
    },
    stop: () => observer.disconnect(),
  };
};

/**
 * This function starts the watch of the collector, and it writes one line `gc` at each period. A span with no pause also gives a
 * line, with the count 0. The function gives the function that stops the watch. The timer does not keep the process alive.
 */
export const watchGc = (periodMs: number = GC_PERIOD_MS, source: () => GcPauses = observeGc): (() => void) => {
  const pauses = source();
  const limit = getHeapStatistics().heap_size_limit;
  let from = performance.now();
  const timer = setInterval(() => {
    const to = performance.now();
    emit("gc", { ms: to - from, ...gcSpanOf(pauses.take()), limit });
    from = to;
  }, periodMs);
  timer.unref();
  return () => {
    clearInterval(timer);
    pauses.stop();
  };
};
