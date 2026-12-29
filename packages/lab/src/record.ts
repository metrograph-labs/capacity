import {
  resourceChange,
  streamsLoadOf,
  type CellResult,
  type CpuShares,
  type CpuState,
  type ResourceChange,
  type Run,
  type RunCpus,
  type RunLoad,
  type RunResources,
} from "@mark1russell7/harness";
import { quantity, valueIn, type Quantity } from "@mark1russell7/quantity";
import { latencyQuantile } from "@mark1russell7/rigor-chaos";
import { labSubjectOf, type Case } from "./case.ts";
import type { PackageVersions } from "./packages.ts";
import { subjectDigest, subjectPackages } from "./subjects.ts";

/** This text is the format of the record of a case. */
export const RECORD_FORMAT = "capacity-record/1";

/**
 * These measures are the measures of the container of the subject in one run, with the unit of
 * each. They come from the readings of the control group before and after the schedule.
 *
 * - The control group adds the CPU time of each core. Thus a CPU time is in `{core}·s`.
 * - `cpu.throttled` is the time that the CPU quota stopped the subject.
 * - `memory` is the usage at the end. `memory.peak` is the peak of the control group, only when it
 *   rose in the run. `memory.high` is the highest reading of the series of the run.
 * - `memory.own` is `memory` less the page cache (`file` of `memory.stat`) at the end. `memory.own.high` is the highest
 *   of the same difference over the readings. The page cache goes to the control group that reads a file first. Thus it
 *   changes with the order of the cases, and it is not a cost of the subject (CAP-83).
 * - A measure for each request divides by the answered requests of the run.
 */
export const RUN_MEASURES = {
  elapsed: "s",
  cpu: "{core}·s",
  "cpu.user": "{core}·s",
  "cpu.system": "{core}·s",
  "cpu.throttled": "s",
  "cpu.request": "{core}·ms/{request}",
  memory: "B",
  "memory.peak": "B",
  "memory.high": "B",
  "memory.own": "B",
  "memory.own.high": "B",
  "network.rx": "B",
  "network.tx": "B",
  "network.rx.request": "B/{request}",
  "network.tx.request": "B/{request}",
} as const;

/**
 * These measures are the measures of the driver in one run, with the unit of each. A record gives
 * them for all classes together, and for each class.
 *
 * - An answered request has a reply. A failed request has a reply with a status outside 200 to 299.
 * - A latency is the reply less the planned time. A request with no reply counts at its age at the
 *   end. Thus a quantile of a run with an unfinished request is a lower bound.
 * - `lag.max` is the largest delay of a send after its planned time.
 */
export const LOAD_MEASURES = {
  planned: "{request}",
  answered: "{request}",
  failed: "{request}",
  unsent: "{request}",
  unfinished: "{request}",
  "latency.p50": "ms",
  "latency.p90": "ms",
  "latency.p99": "ms",
  "latency.max": "ms",
  "lag.max": "ms",
} as const;

/**
 * These measures are the use of the CPUs of the CPU sets of one run, in cores, with the unit of each. They
 * come from `/proc/stat` between the readings of the resources, in the window of `elapsed`.
 *
 * - `cpuset.*` are the CPUs of the subject. `others.cpuset.*` are the CPUs of the driver and of the reader.
 * - The time of each process and of each interrupt on the CPUs counts, also the time outside the control group.
 * - `busy` is the CPUs less their idle time and their wait for the disk. The other measures are the parts of `busy`.
 */
export const CPUSET_MEASURES = {
  "cpuset.busy": "{core}",
  "cpuset.user": "{core}",
  "cpuset.nice": "{core}",
  "cpuset.system": "{core}",
  "cpuset.irq": "{core}",
  "cpuset.softirq": "{core}",
  "cpuset.steal": "{core}",
  "others.cpuset.busy": "{core}",
  "others.cpuset.user": "{core}",
  "others.cpuset.nice": "{core}",
  "others.cpuset.system": "{core}",
  "others.cpuset.irq": "{core}",
  "others.cpuset.softirq": "{core}",
  "others.cpuset.steal": "{core}",
} as const;

/**
 * These measures are the lag and the busy part of the event loop of the subject in one run, with the unit of each. They
 * come from the lines `loop` of the subject (`subject/loop.ts`), one line for each span of 100 ms.
 *
 * - The lag of a sample is its delay less the resolution of the histogram of the watch.
 * - `loop.lag.mean` is the mean lag of the samples of the spans. Each span adds its mean times its count, thus the mean has no error.
 * - `loop.lag.max` is the largest lag of a span. `loop.busy` is the busy time of the loop over the time of the spans.
 * - Only the spans inside the window of `elapsed` count. A run with no such span gives null.
 */
export const LOOP_MEASURES = {
  "loop.lag.mean": "ms",
  "loop.lag.max": "ms",
  "loop.busy": "%",
} as const;

/**
 * These measures are the pauses of the garbage collector of the subject in one run, with the unit of each. They come from the
 * lines `gc` of the subject `node-http-gc` (`subject/gc.ts`). Each other subject writes no such line, thus its measures are null.
 *
 * - `gc.share` is the time of the pauses over the time of the spans.
 * - `gc.pause.max` is the longest pause. A run with no pause gives 0 for the two measures.
 * - `gc.heap.limit` is the heap limit of V8 that the lines give. Lines of an older subject have no limit, thus it is null.
 * - Only the spans inside the window of `elapsed` count, as for the loop measures.
 */
export const GC_MEASURES = {
  "gc.share": "%",
  "gc.pause.max": "ms",
  "gc.heap.limit": "B",
} as const;

/** A run measure is the name of a measure of the container. */
export type RunMeasure = keyof typeof RUN_MEASURES;

/** A load measure is the name of a measure of the driver. */
export type LoadMeasure = keyof typeof LOAD_MEASURES;

/** A loop measure is the name of a measure of the event loop of the subject. */
export type LoopMeasure = keyof typeof LOOP_MEASURES;

/** A GC measure is the name of a measure of the garbage collector of the subject. */
export type GcMeasure = keyof typeof GC_MEASURES;

/** A quantile measure is the name of a quantile measure of the driver. */
export type QuantileMeasure = "latency.p50" | "latency.p90" | "latency.p99";

/**
 * These levels are the levels of the quantile measures of the driver, by name. The quantile of a run
 * comes from each arrival of the run (`planned`), with the nearest rank.
 */
export const QUANTILE_MEASURES: Readonly<Record<QuantileMeasure, number>> = {
  "latency.p50": 0.5,
  "latency.p90": 0.9,
  "latency.p99": 0.99,
} satisfies Record<QuantileMeasure & LoadMeasure, number>;

/** A cpuset measure is the name of a measure of the CPUs of a CPU set. */
export type CpusetMeasure = keyof typeof CPUSET_MEASURES;

/** A record measure is the name of a measure that each run record has. */
export type RecordMeasure = RunMeasure | LoadMeasure | CpusetMeasure | LoopMeasure | GcMeasure;

/** These measures are the values of a set of measures. A measure that the run did not read is `null`, not 0. */
export type Measures<Name extends string> = Readonly<Record<Name, Quantity | null>>;

/** The machine of a record: the host of the lab and its software. */
export interface Machine {
  /** This name is the CPU model of the host. */
  readonly cpu: string;
  /** This count is the CPUs of the host. */
  readonly cores: number;
  readonly runner?: string;
  readonly kernel: string;
  readonly architecture: string;
  readonly docker: string;
  /** This text is the version of `@mark1russell7/harness`, or null when its manifest has none. */
  readonly harness: string | null;
}

/** The host of a record gives the CPU model, for example from `benchEnv()` of `@mark1russell7/rigor-bench/fresh`. */
export interface Host {
  readonly cpu: string;
  readonly cores: number;
  readonly runner?: string;
}

/**
 * The record of one run: the measures of the container, of the driver and of the CPUs of the CPU sets. It also has the
 * measures of the event loop and of the garbage collector of the subject. A record of an older lab has no cpuset measures, no
 * loop measures and no GC measures.
 */
export interface RunRecord {
  readonly environment: number;
  readonly index: number;
  readonly measures: Measures<RecordMeasure>;
  /** These measures are the measures of the driver for each class, by the id of the class. */
  readonly classes: Readonly<Record<string, Measures<LoadMeasure>>>;
  /** These names are the counters that went back between the two readings. Their measures are null. */
  readonly resets: readonly string[];
  /** This text tells a part of the run that the harness did not record, or null. */
  readonly missing: string | null;
}

/**
 * The record of a case is the measures of each counted run of its cell. It has no warm-up run. The
 * case gives the load of each run, thus a law gets its load points from the demand of the case.
 */
export interface CaseRecord {
  readonly format: typeof RECORD_FORMAT;
  readonly case: Case;
  readonly machine: Machine;
  /** This text is the digest of the files of the subject (`subjectDigest`). A record of an older lab has none. */
  readonly files?: string;
  /** These versions are the versions of the packages that the subject loads (`subjectPackages`). A record of an older lab has none. */
  readonly packages?: PackageVersions;
  /** This value tells that the cell had no prober (`Cell.prober`). A record of an older lab has no value: its cell had a prober. */
  readonly prober?: false;
  readonly at: { readonly started: string; readonly ended: string };
  /** This count is the number of warm-up runs before the counted runs. */
  readonly warmups: number;
  readonly runs: readonly RunRecord[];
}

const none = <Name extends string>(units: Readonly<Record<Name, string>>): Measures<Name> =>
  Object.fromEntries(Object.keys(units).map((name) => [name, null])) as Record<Name, null>;

const count = (value: number): Quantity => quantity(value, "{request}");

/** This function gives an amount for each request, or null when no request has a reply. */
const each = (total: number | null, answered: number | null, unit: string): Quantity | null =>
  total === null || answered === null || answered === 0 ? null : quantity(total / answered, unit);

/** This function gives the measures of the driver from the load of one stream, or of all streams. */
export const loadMeasures = (load: RunLoad | null): Measures<LoadMeasure> => {
  if (load === null) return none(LOAD_MEASURES);
  const answered = load.planned - load.unsent - load.unfinished;
  const late = (p: number): Quantity | null => (load.planned === 0 ? null : quantity(latencyQuantile(load, p), "ms"));
  return {
    planned: count(load.planned),
    answered: count(answered),
    failed: count(load.failed ?? 0),
    unsent: count(load.unsent),
    unfinished: count(load.unfinished),
    "latency.p50": late(QUANTILE_MEASURES["latency.p50"]),
    "latency.p90": late(QUANTILE_MEASURES["latency.p90"]),
    "latency.p99": late(QUANTILE_MEASURES["latency.p99"]),
    "latency.max": late(1),
    // a reduce, not a spread: a run of 600 s at 10000 requests each second has 6 million lags
    "lag.max": load.lag.length === 0 ? null : quantity(load.lag.reduce((most, lag) => Math.max(most, lag), Number.NEGATIVE_INFINITY), "ms"),
  };
};

/**
 * This function gives the measures of the container in one run from its readings and their change,
 * with `answered` requests. A run with no readings gives null for each measure.
 */
export const runMeasures = (readings: RunResources | undefined, change: ResourceChange | null, answered: number | null): Measures<RunMeasure> => {
  if (readings === undefined || change === null) return none(RUN_MEASURES);
  const seconds = (amount: Quantity | null | undefined): number | null => (amount === null || amount === undefined ? null : valueIn(amount, "s"));
  const cores = (amount: Quantity | null | undefined): Quantity | null => {
    const value = seconds(amount);
    return value === null ? null : quantity(value, "{core}·s");
  };
  const cpu = seconds(change.cpu?.total);
  // the memory less the page cache: the page cache goes to the container that reads a file first (CAP-83)
  const own = (memory: RunResources["end"]["memory"]): number | null => (memory.current === null || memory.file === null ? null : memory.current - memory.file);
  // a reading of a different cgroup is of a different container
  const same = [readings.start, ...readings.series, readings.end].filter((reading) => reading.cgroup === readings.end.cgroup);
  const currents = same.flatMap((reading) => (reading.memory.current === null ? [] : [reading.memory.current]));
  const owns = same.flatMap((reading) => {
    const value = own(reading.memory);
    return value === null ? [] : [value];
  });
  const bytes = (value: number | null | undefined): Quantity | null => (value === null || value === undefined ? null : quantity(value, "B"));
  const rx = change.network?.rx.bytes ?? null;
  const tx = change.network?.tx.bytes ?? null;
  return {
    elapsed: change.elapsed,
    cpu: cores(change.cpu?.total),
    "cpu.user": cores(change.cpu?.user),
    "cpu.system": cores(change.cpu?.system),
    "cpu.throttled": change.cpu?.throttled ?? null,
    "cpu.request": each(cpu === null ? null : cpu * 1000, answered, "{core}·ms/{request}"),
    memory: bytes(change.memory.last),
    "memory.peak": change.memory.peakBetween === true ? bytes(change.memory.peak) : null,
    "memory.high": currents.length === 0 ? null : bytes(currents.reduce((most, current) => Math.max(most, current), 0)),
    "memory.own": bytes(own(readings.end.memory)),
    "memory.own.high": owns.length === 0 ? null : bytes(owns.reduce((most, value) => Math.max(most, value), 0)),
    "network.rx": bytes(rx),
    "network.tx": bytes(tx),
    "network.rx.request": each(rx, answered, "B/{request}"),
    "network.tx.request": each(tx, answered, "B/{request}"),
  };
};

/** These states are the parts of the busy time of a CPU. The idle time and the wait for the disk are not busy. */
const BUSY_STATES = ["user", "nice", "system", "irq", "softirq", "steal"] as const satisfies readonly CpuState[];

/** This function gives the cpuset measures of one CPU set with the prefix of its names, or null for each measure without shares. */
const setMeasures = (prefix: "cpuset" | "others.cpuset", shares: CpuShares | undefined): [string, Quantity | null][] => [
  [`${prefix}.busy`, shares === undefined ? null : quantity(shares.busy, "{core}")],
  ...BUSY_STATES.map((state): [string, Quantity | null] => [`${prefix}.${state}`, shares === undefined ? null : quantity(shares[state] * shares.count, "{core}")]),
];

/**
 * This function gives the cpuset measures of one run from the CPU shares of the target and of the client
 * (`RunResources.cpus`). A share times the count of the CPUs of its set is in cores.
 */
export const cpusetMeasures = (cpus: RunCpus | undefined): Measures<CpusetMeasure> =>
  Object.fromEntries([...setMeasures("cpuset", cpus?.target), ...setMeasures("others.cpuset", cpus?.client)]) as Record<CpusetMeasure, Quantity | null>;

/** The fields of a line `loop` of a subject that a record reads. A delay or a time that the span did not read is null. */
interface LoopLine {
  readonly t: number;
  readonly ms: number;
  readonly resolution: number;
  readonly count: number;
  readonly mean: number | null;
  readonly max: number | null;
  readonly active: number | null;
  readonly idle: number | null;
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** This function gives the fields of a line `loop`, or undefined for another line or a line with no length or resolution. */
const loopLineOf = (line: Readonly<Record<string, unknown>>): LoopLine | undefined => {
  const { ev, t, ms, resolution } = line;
  if (ev !== "loop" || !isNumber(t) || !isNumber(ms) || !isNumber(resolution)) return undefined;
  const read = (value: unknown): number | null => (isNumber(value) ? value : null);
  return { t, ms, resolution, count: read(line["count"]) ?? 0, mean: read(line["mean"]), max: read(line["max"]), active: read(line["active"]), idle: read(line["idle"]) };
};

/**
 * This function gives the loop measures of one run from the lines of its subject (`Run.server`) and the readings of its
 * container. A span counts when it starts after the first reading and ends before the last reading, on CLOCK_MONOTONIC in ns.
 * A run with no lines, no readings or no span in the window gives null for each measure.
 */
export const loopMeasures = (lines: Run["server"], readings: RunResources | undefined): Measures<LoopMeasure> => {
  if (lines === undefined || readings === undefined) return none(LOOP_MEASURES);
  const spans = lines.flatMap((line) => {
    const span = loopLineOf(line);
    return span !== undefined && inWindow(span.t, span.ms, readings) ? [span] : [];
  });
  let samples = 0;
  let lagSum = 0;
  let most: number | null = null;
  let active = 0;
  let total = 0;
  for (const span of spans) {
    if (span.mean !== null && span.count > 0) {
      samples += span.count;
      lagSum += span.count * (span.mean - span.resolution);
    }
    if (span.max !== null) most = Math.max(most ?? 0, span.max - span.resolution);
    if (span.active !== null && span.idle !== null) {
      active += span.active;
      total += span.active + span.idle;
    }
  }
  // a delay below the resolution is a timer that fired early: its lag is 0
  return {
    "loop.lag.mean": samples === 0 ? null : quantity(Math.max(0, lagSum / samples), "ms"),
    "loop.lag.max": most === null ? null : quantity(Math.max(0, most), "ms"),
    "loop.busy": total > 0 ? quantity((100 * active) / total, "%") : null,
  };
};

/** This function tells if a span of `ms` ms that ends at `t` is between the first reading and the last reading of a run. */
const inWindow = (t: number, ms: number, readings: RunResources): boolean => t - ms * 1e6 >= readings.start.t1 && t <= readings.end.t0;

/**
 * This function gives the GC measures of one run from the lines `gc` of its subject (`Run.server`) and the readings of its
 * container. The window of the spans is the window of `loopMeasures`. A run with no span in the window gives null for each measure.
 */
export const gcMeasures = (lines: Run["server"], readings: RunResources | undefined): Measures<GcMeasure> => {
  if (lines === undefined || readings === undefined) return none(GC_MEASURES);
  let time = 0;
  let paused = 0;
  let most = 0;
  let heapLimit: number | null = null;
  for (const { ev, t, ms, total, max, limit } of lines) {
    if (ev !== "gc" || !isNumber(t) || !isNumber(ms) || !isNumber(total) || !isNumber(max) || !inWindow(t, ms, readings)) continue;
    time += ms;
    paused += total;
    most = Math.max(most, max);
    if (isNumber(limit)) heapLimit = limit;
  }
  return time > 0 ? { "gc.share": quantity((100 * paused) / time, "%"), "gc.pause.max": quantity(most, "ms"), "gc.heap.limit": heapLimit === null ? null : quantity(heapLimit, "B") } : none(GC_MEASURES);
};

/**
 * This function gives the record of one run. It has the load of each stream from its lines and the readings of the container.
 * It also has the event loop and the garbage collector of the subject from the lines of the subject.
 */
export const runRecordOf = (run: Run): RunRecord => {
  const loads = run.streams === undefined ? null : streamsLoadOf(run.events, run.streams);
  const pool = loadMeasures(loads?.pool ?? null);
  const answered = pool.answered === null ? null : pool.answered.value;
  const change = run.resources === undefined ? null : resourceChange(run.resources.start, run.resources.end);
  return {
    environment: run.environment,
    index: run.index,
    measures: { ...runMeasures(run.resources, change, answered), ...pool, ...cpusetMeasures(run.resources?.cpus), ...loopMeasures(run.server, run.resources), ...gcMeasures(run.server, run.resources) },
    classes: Object.fromEntries(Object.entries(loads?.streams ?? {}).map(([key, load]) => [key, loadMeasures(load)])),
    resets: change?.resets ?? [],
    missing: run.missing ?? null,
  };
};

/**
 * This function gives the record of a case from the result of its cell (`cellOf`), on `host`. The
 * manifest of the first environment gives the kernel, the architecture, Docker and the harness.
 * The record keeps the digest of the files of its subject, thus a later fit knows the version of the subject.
 *
 * It throws a `RangeError` for a result with no manifest: no environment opened.
 */
export const recordOf = (value: Case, result: CellResult, host: Host): CaseRecord => {
  const manifest = result.manifests[0];
  if (manifest === undefined) throw new RangeError(`The result of the cell "${result.cell.name}" has no manifest.`);
  const subject = labSubjectOf(value);
  return {
    format: RECORD_FORMAT,
    case: value,
    machine: {
      cpu: host.cpu,
      cores: host.cores,
      ...(host.runner === undefined ? {} : { runner: host.runner }),
      kernel: manifest.kernel,
      architecture: manifest.architecture,
      docker: manifest.docker,
      harness: manifest.harness.version ?? null,
    },
    ...(subject === undefined ? {} : { files: subjectDigest(subject), packages: subjectPackages(subject) }),
    ...(result.cell.prober === false ? { prober: false as const } : {}),
    at: result.at,
    warmups: result.warmups.length,
    runs: result.runs.map(runRecordOf),
  };
};
