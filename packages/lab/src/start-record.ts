// This module has no import. A plan of load reads it for the check of a plan file, and it does not read the code of a start.

/** This text is the format of the record of a start case. */
export const START_RECORD_FORMAT = "capacity-start-record/1";

/**
 * These measures are the measures of one start, with their units. The program `app-start` reads them in a fresh process.
 *
 * - `ready` is the time to the ready signal of the app. `readiness` is that time from the start of the process, less the copy and the ballasts.
 * - `firstPass` is null: the lab does not time the first pass of an app.
 * - `copy` and `close` are the times of the copy of the store before the start and of the close after the watch.
 *   `ballast` is the time of the ballasts of the moment `start`, before the start. A child with a cold cache has no copy: it opens its home in place.
 * - `end` is the time from the start of the process to the line of the child.
 * - `peak`, `rss`, `anon`, `file`, `heap` and `external` are the memory at ready. `peak` is VmHWM, the peak of the resident set.
 * - `live` is the used heap after a full GC at ready.
 * - `read` is the bytes that the process read from the disk up to ready. `faults` is the count of its major faults up to ready.
 * - `heapPeak` and `livePeak` are the peaks of the used heap and of the live heap over the start, from the GC profiler.
 * - `gc` is the GC time of the start, and `fullGc` is the count of its full GC events.
 * - The measures `watch...` are the peaks over the watch after ready, and `passes` is the count of passes in the watch.
 * - `watchCpu` is the CPU time of the process over the watch, and `watchCores` is that time over the time of the watch.
 *   At a point with a load, the law of `watchCores` over the rate of a class gives the CPU time of one request.
 * - `startCpu` is the CPU time of the process from the import of the app to ready.
 * - `startLongest` and `watchLongest` are the longest blocks of the event loop from the import to ready, and over the watch.
 *   `startBlocks` and `watchBlocks` are their counts of blocks over 50 ms. A liveness probe fails in such a block.
 * - `limit` is the heap size limit of V8 in the child.
 * - `writes` is the count of the writes of the snapshot of the start, in the start and the watch.
 * - `writeLongest` is the longest block of the event loop in one write: the longest time between two pauses of the write.
 * - `writeStore`, `writeRows`, `writeWall` and `writeCpu` are the longest times of one write. They are the time of the store, the build of the rows, the wall time and the CPU time.
 * - A tree with no record of the writes gives null for each measure of the writes.
 */
export const START_MEASURES = {
  ready: "ms",
  readiness: "ms",
  firstPass: "ms",
  copy: "ms",
  ballast: "ms",
  close: "ms",
  end: "ms",
  peak: "B",
  rss: "B",
  anon: "B",
  file: "B",
  heap: "B",
  external: "B",
  live: "B",
  read: "B",
  faults: "{fault}",
  heapPeak: "B",
  livePeak: "B",
  gc: "ms",
  fullGc: "{gc}",
  watchPeak: "B",
  watchRss: "B",
  watchAnon: "B",
  watchHeap: "B",
  watchHeapPeak: "B",
  watchLive: "B",
  watchGc: "ms",
  watchCpu: "ms",
  watchCores: "{core}",
  startCpu: "ms",
  startLongest: "ms",
  startBlocks: "{block}",
  watchLongest: "ms",
  watchBlocks: "{block}",
  passes: "{pass}",
  limit: "B",
  writes: "{write}",
  writeLongest: "ms",
  writeStore: "ms",
  writeRows: "ms",
  writeWall: "ms",
  writeCpu: "ms",
} as const;

/** A start measure is the name of a measure of a start. */
export type StartMeasure = keyof typeof START_MEASURES;
