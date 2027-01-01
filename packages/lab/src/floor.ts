import { mean, median, noiseFloor } from "@mark1russell7/rigor-statistics";
import { caseValue, countProblems, lagProblems, measured, worstLag } from "./reads.ts";
import { heapLimitOf } from "./heap-limit.ts";
import type { CaseRecord, GcMeasure } from "./record.ts";
import type { Check, CheckProblem } from "./verdict.ts";

/**
 * This count is the A/A pairs of the plan `floor`. It is the fewest values that give a noise floor:
 * the rule of 5 seeds of `noiseFloor` of `@mark1russell7/rigor-statistics`.
 */
export const FLOOR_PAIRS = 5;

/** This number is the count of standard deviations of a noise floor. */
export const FLOOR_K = 2;

/**
 * A plain measure is the name of a measure of each subject that gets a noise floor from the plan `floor`. The last
 * three are the event loop of the subject (`LOOP_MEASURES`). A lab before CAP-68 does not give them.
 */
export type PlainMeasure =
  | "cpu.request"
  | "memory"
  | "memory.high"
  | "network.rx.request"
  | "network.tx.request"
  | "latency.p50"
  | "latency.p90"
  | "latency.p99"
  | "loop.lag.mean"
  | "loop.lag.max"
  | "loop.busy";

/**
 * A floor measure is the name of a measure that gets a noise floor: a measure of the laws. The GC measures get their noise
 * floor from the plan `floor-gc`, because only its subject gives them.
 */
export type FloorMeasure = PlainMeasure | GcMeasure;

/** These measures are the measures that get a noise floor from the plan `floor`, in the order of the summary. */
export const FLOOR_MEASURES: readonly PlainMeasure[] = [
  "cpu.request",
  "memory",
  "memory.high",
  "network.rx.request",
  "network.tx.request",
  "latency.p50",
  "latency.p90",
  "latency.p99",
  "loop.lag.mean",
  "loop.lag.max",
  "loop.busy",
];

/** These measures are the measures that get a noise floor from the plan `floor-gc`, in the order of the summary. */
export const GC_FLOOR_MEASURES: readonly Exclude<GcMeasure, "gc.heap.limit">[] = ["gc.share", "gc.pause.max"];

/** These measures are the measures that a law can have: each measure with a noise floor. */
export const LAW_MEASURES: readonly FloorMeasure[] = [...FLOOR_MEASURES, ...GC_FLOOR_MEASURES];

/** These names are the checks that give noise floors: `floorCheck` and `gcFloorCheck`. */
export const FLOOR_CHECKS: readonly string[] = ["floor", "floor-gc"];

/**
 * These limits are the highest noise floor of each measure that the check accepts. A higher floor
 * tells that the runners became noisier. Then a law cannot see a change of that size.
 *
 * The first eight limits come from the 5 runs of the plan `floor` in the Lab run 44467543161. These runs used
 * four CPU models: AMD EPYC 9V45 and 9V74, Intel Xeon 6975P-C and Xeon Platinum 8573C. The limits of the loop measures
 * come from the 5 runs of the plan `floor` in the Lab run 45467258929 at 581de05. These runs used three CPU models:
 * AMD EPYC 9V74 and 7763, and Intel Xeon 6975P-C in three runs. Each limit is the worst floor plus the spread of the
 * floors (the highest less the lowest), rounded outward.
 *
 * The limit of `loop.busy` comes from 20 nights of `main`, 2026-11-25 to 2026-12-24 (`test/fixtures/floor-nights.json`). The
 * limit of the first 5 runs, 0.801, refused 2 of these nights. Each other limit accepts each night.
 *
 * The limits of the GC measures come from the 7 jobs of the plan `floor-gc` in the Lab run 52347290868 at b4a5238. Each job used the
 * Intel Xeon 6975P-C, thus these two limits hold only for that model (`FLOOR_LIMIT_CPUS`).
 */
export const FLOOR_LIMITS: Readonly<Record<Exclude<FloorMeasure, "gc.heap.limit">, number>> = {
  // the floors 0.011546 to 0.079390 ms, spread 0.067844: 0.147233
  "cpu.request": 0.148,
  // the floors 1137509 to 1414011 B, spread 276503: 1690514
  memory: 1_690_514,
  // the floors 1011498 to 1333040 B, spread 321542: 1654582.02
  "memory.high": 1_654_583,
  // the floors 0 to 0.096191 B, spread 0.096191: 0.192383. Two runs have the floor 0.
  "network.rx.request": 0.193,
  // the floor 0 in each run: each of the 50 cases sends 165.132 B for each request. Thus a floor above 0 is a change.
  "network.tx.request": 0,
  // the floors 0.021488 to 0.115659 ms, spread 0.094171: 0.209829
  "latency.p50": 0.21,
  // the floors 0.023403 to 0.364098 ms, spread 0.340695: 0.704793
  "latency.p90": 0.705,
  // the floors 0.116415 to 1.709008 ms, spread 1.592593: 3.301601
  "latency.p99": 3.302,
  // the floors 0.054121 to 0.226360 ms, spread 0.172239: 0.398599
  "loop.lag.mean": 0.399,
  // the floors 0.463467 to 1.782471 ms, spread 1.319003: 3.101474
  "loop.lag.max": 3.102,
  // the floors 0.091365 to 1.063633 %, spread 0.972268: 2.035901
  "loop.busy": 2.036,
  // the floors 0.263059 to 1.907469 %, spread 1.644410: 3.551879. The level is 1.5 to 2.0 %, thus a job sees only a large change.
  "gc.share": 3.552,
  // the floors 2.522273 to 12.979527 ms, spread 10.457254: 23.436782
  "gc.pause.max": 23.437,
};

/** These texts are the part of the name and of the id of the CPU model that a limit holds for. A measure that is not here has one limit for each CPU model. */
export const FLOOR_LIMIT_CPUS: Readonly<Partial<Record<FloorMeasure, string>>> = { "gc.share": "6975p-c", "gc.pause.max": "6975p-c" };

/**
 * This function gives the limit of the noise floor of a measure (`FLOOR_LIMITS`) on the CPU `cpu`, a name or an id. A measure with no limit gives undefined.
 * A limit from the runs of one CPU model gives undefined on each other model (`FLOOR_LIMIT_CPUS`).
 */
export const floorLimit = (measure: FloorMeasure, cpu: string): number | undefined =>
  cpu.toLowerCase().includes(FLOOR_LIMIT_CPUS[measure] ?? "") ? (FLOOR_LIMITS as Readonly<Partial<Record<FloorMeasure, number>>>)[measure] : undefined;

/** The ids of the two cases of one A/A pair. */
export interface FloorPair {
  readonly a: string;
  readonly b: string;
}

/**
 * This function gives the ids of the cases of the A/A pair `pair`, from 1 to `FLOOR_PAIRS`, in a plan of A/A pairs. The
 * default is the plan `plans/floor.json`.
 */
export const floorPair = (pair: number, plan = "floor"): FloorPair => ({ a: `${plan}/a${pair}`, b: `${plan}/b${pair}` });

/** These ids are the ids of the cases of each A/A pair, in the order of the plan `plans/floor.json`. */
export const FLOOR_IDS: readonly string[] = Array.from({ length: FLOOR_PAIRS }, (_, index) => floorPair(index + 1)).flatMap((pair) => [pair.a, pair.b]);

/**
 * This function gives the values and the problems of the A/A pairs of the plan `plan` for some measures. `floorCheck` tells
 * the values.
 */
const pairFloors = (records: readonly CaseRecord[], plan: string, measures: readonly FloorMeasure[]): ReturnType<Check> => {
  const find = (id: string): CaseRecord | undefined => records.find((record) => record.case.id === id);
  const problems: CheckProblem[] = [];
  const pairs: { readonly a: CaseRecord; readonly b: CaseRecord }[] = [];
  for (let pair = 1; pair <= FLOOR_PAIRS; pair += 1) {
    const ids = floorPair(pair, plan);
    const a = find(ids.a);
    const b = find(ids.b);
    if (a === undefined) problems.push({ code: "record", path: ids.a, message: `The plan has no record of the case ${ids.a}.` });
    if (b === undefined) problems.push({ code: "record", path: ids.b, message: `The plan has no record of the case ${ids.b}.` });
    if (a !== undefined && b !== undefined) pairs.push({ a, b });
  }
  if (problems.length > 0) return { values: {}, problems };
  const cases = pairs.flatMap(({ a, b }) => [a, b]);
  problems.push(...cases.flatMap((record) => [...countProblems(record), ...lagProblems(record), ...heapLimitOf(record).problems]));
  const values: Record<string, number> = {};
  for (const name of measures) {
    const differences: number[] = [];
    const levels: number[] = [];
    for (const { a, b } of pairs) {
      if (!measured(a, name) || !measured(b, name)) continue;
      const low = caseValue(a, name);
      const high = caseValue(b, name);
      if (typeof low !== "number") problems.push(low);
      if (typeof high !== "number") problems.push(high);
      if (typeof low === "number" && typeof high === "number") {
        differences.push(high - low);
        levels.push(low, high);
      }
    }
    if (differences.length < FLOOR_PAIRS) continue;
    const floor = noiseFloor(differences, { k: FLOOR_K, minimum: FLOOR_PAIRS });
    values[`${name}.floor`] = floor;
    values[`${name}.level`] = median(levels);
    values[`${name}.bias`] = mean(differences);
    const limit = floorLimit(name, cases[0]!.machine.cpu);
    if (limit !== undefined && !(floor <= limit)) problems.push({ code: "limit", path: `${name}.floor`, message: `The noise floor of ${name} is ${floor}. Its limit is ${limit}.` });
  }
  const lag = worstLag(cases);
  if (lag !== undefined) values["lag.max.worst"] = lag;
  return { values, problems };
};

/**
 * This check is the check of the noise floor. The plan `floor` has `FLOOR_PAIRS` A/A pairs. The two
 * cases of a pair are equal, and each one has its own container. Each case sends the load of `control/base`.
 *
 * - Each run must answer each request with no failure. Its driver must have a lag of `LAG_LIMIT` or less.
 * - The difference of a pair is the median of its case b less the median of its case a.
 * - `<measure>.floor` is the noise floor of the differences: `FLOOR_K` standard deviations. It must be inside its limit of `FLOOR_LIMITS`.
 * - `<measure>.level` is the median of the medians of the cases: the level of the measure at this load.
 * - `<measure>.bias` is the mean of the differences. A bias far from 0 is an effect of the order of the cases.
 * - `lag.max.worst` is the largest lag of the driver in a run.
 *
 * Each measure of `FLOOR_MEASURES` gets these values. A record that is not there, and a run with no
 * read of a measure, are problems. A measure with no read in a pair gets no value. A record of a lab
 * before CAP-68 has no loop measures, thus they get no value and give no problem.
 */
export const floorCheck: Check = (records) => pairFloors(records, "floor", FLOOR_MEASURES);

/**
 * This check is the check of the noise floor of the GC measures. The plan `floor-gc` has `FLOOR_PAIRS` A/A pairs of the subject
 * `node-http-gc`. Their live heap and their allocation are in the middle of the plans `gc-heap` and `gc-alloc`. The check has the
 * rules and the values of `floorCheck` for the measures of `GC_FLOOR_MEASURES`. Their limits hold on one CPU model (`FLOOR_LIMIT_CPUS`). A record with no read of the collector is a problem,
 * and a heap limit of V8 that `heapLimitOf` refuses is a problem.
 */
export const gcFloorCheck: Check = (records) => pairFloors(records, "floor-gc", GC_FLOOR_MEASURES);
