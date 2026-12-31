import { fileURLToPath } from "node:url";
import { lawValue, type Law } from "@mark1russell7/capacity";
import { cpuEntry } from "@mark1russell7/rigor-bench";
import { valueIn } from "@mark1russell7/quantity";
import { random } from "@mark1russell7/rigor-generators";
import { describe, expect, it } from "vitest";
import { EPYC, runOf, timedOf, wave } from "./law-fixtures.ts";
import { CPU_IDS, lawsSummaryOf } from "./laws.ts";
import { readPlans } from "./plan.ts";
import { START_CONDITIONS, startLawSetProblems, startLawsOf, type StartLawSet } from "./start-laws.ts";
import { START_RECORD_FORMAT, type StartReading, type StartRecord } from "./start-measure.ts";
import { childLimitOf, type StartCase } from "./start.ts";
import type { LawJob } from "./manifest.ts";
import type { HeapPhase } from "./subject/heap-stop.ts";

// The start records of the tests. Each job starts each arm of the case of the log at each of its 9
// points, in 2 rounds. The time to ready is 100 ms + about 3 ms for each MiB of the log. The slope of each
// arm changes a little from job to job, thus the bootstrap of whole jobs gives an interval of the slope.
// The A/A copy of the base has the slope of the base, with a different small noise. Thus the laws are
// linear, and the noise floor is small.

const PLANS = fileURLToPath(new URL("../plans/", import.meta.url));
// The case is the first starts of the log ladder of the plans, with two arms of its own. Thus a law of each arm and the A/A pair of the base are in the tests.
// The second starts of the ladder (CAP-107) have their own test below.
const LADDER = readPlans(PLANS).plans.find((each) => each.id === "alerts-start-log")!.cases[0] as StartCase;
const CASE: StartCase = { ...LADDER, arms: [{ id: "cloud", commit: "1".repeat(40) }, { id: "new", commit: "2".repeat(40) }], rounds: 2, points: LADDER.points.filter((each) => each.after === undefined) };
const SET: StartLawSet = {
  variable: { id: "log", unit: "MiB", scale: "log" },
  measures: [{ id: "ready", law: "ready", title: "The time to ready", residual: "absolute", forms: ["constant", "linear"] }],
};
const PLAN = { id: "alerts-start-log", startLaws: SET };
const OPTIONS = { runs: 40, seed: 1 };
const ARMS = ["cloud", "new", "cloud~aa"] as const;

/** These versions are the packages of the start program of each record. */
const PACKAGES = { "@mark1russell7/service": "0.15.8", "@mark1russell7/lag": "0.6.3", "@mark1russell7/otel-ts": "0.21.12", "@mark1russell7/rigor-bench": "0.5.9", typescript: "7.0.0" };

/** This function gives the time to ready of a start, in ms, on a log of `mib` MiB. The arm 2 is the A/A copy of the arm 0. */
const readyOf = (mib: number, job: number, arm: number, round: number): number =>
  100 + (3 + 0.5 * wave(job, arm === 2 ? 0 : arm, 1)) * mib + 2 * wave(job, arm * 7 + round, Math.round(mib));

/**
 * This function gives the start record of one job. The record has only the fields that the fit of the laws reads, thus the
 * cast. The other fields are the fields of the run, and the tests of `start-measure.ts` examine them.
 */
const recordOf = (job: number, cpu: string, drop: (reading: StartReading) => boolean = () => false, value: StartCase = CASE): StartRecord => {
  const readings: StartReading[] = [];
  value.points.forEach((point, place) => {
    const mib = (point.at["log"]?.value ?? 0) / 2 ** 20;
    for (let round = 0; round < CASE.rounds; round += 1) {
      ARMS.forEach((arm, index) => {
        const reading = {
          arm,
          point: point.id,
          round,
          position: place * CASE.rounds + round,
          measures: { ready: { value: readyOf(mib, job, index, round), unit: "ms" } },
          open: [],
          stalled: false,
          ballasts: [],
          samples: [],
        } as unknown as StartReading;
        if (!drop(reading)) readings.push(reading);
      });
    }
  });
  const points = value.points.map((point) => ({ id: point.id, sizes: { log: point.at["log"] }, events: 0, time: { value: 1, unit: "s" }, args: [] }));
  return { format: START_RECORD_FORMAT, case: value, machine: { cpu }, packages: PACKAGES, readings, points, failures: [] } as unknown as StartRecord;
};

/** This function gives `count` jobs of the plan, each in its own CI run, with one start record. */
const jobsOf = (count: number, cpu = EPYC, change: (record: StartRecord, job: number) => StartRecord = (record) => record): LawJob[] =>
  Array.from({ length: count }, (_, job) => ({
    timed: timedOf(PLAN.id, runOf(30 + job), cpu, `2026-11-22T07:${String(job).padStart(2, "0")}:00Z`),
    records: [],
    starts: [change(recordOf(job, cpu), job)],
  }));

const MODEL = cpuEntry(CPU_IDS, EPYC).value;

describe("the laws of the start records", () => {
  it("gives one law for each arm and each kind of start, with the conditions of the records", () => {
    const result = startLawsOf(PLAN, jobsOf(5), OPTIONS);
    expect(result.problems).toEqual([]);
    expect(result.laws.map(({ law }) => law.id)).toEqual([`alerts-runtime/alerts-start-log/${MODEL}/cloud/first/ready`, `alerts-runtime/alerts-start-log/${MODEL}/new/first/ready`]);
    for (const { law } of result.laws) {
      expect(law.form.id).toBe("linear");
      expect(law.measure).toEqual({ id: "ready", unit: "ms" });
      // the range of the law is the range of the rungs: 2 MiB to the largest log of the contract, 400,000,000 B
      expect(law.variables[0]).toMatchObject({ id: "log", unit: "MiB", scale: "log", min: 2, max: 400_000_000 / 2 ** 20 });
      expect(Object.keys(law.conditions)).toEqual(expect.arrayContaining([...START_CONDITIONS]));
      expect(law.conditions).toMatchObject({ "cpu.model": EPYC, start: "first", seeder: CASE.seeder, watch: CASE.watch, lag: "0.6.3", service: "0.15.8" });
      expect(law.points).toHaveLength(law.fit.residuals.length);
      expect(law.points?.every((point) => point.run >= 0 && point.load["log"] !== undefined)).toBe(true);
    }
  });

  it("gives the laws of the second starts of the ladder (CAP-107): each second start reads the home of a first start with the same amounts", () => {
    const seconds = LADDER.points.filter((each) => each.after !== undefined);
    expect(seconds).toHaveLength(9);
    for (const point of seconds) expect(LADDER.points.find((each) => each.id === point.after)?.at).toEqual(point.at);
    const full: StartCase = { ...CASE, points: LADDER.points };
    const result = startLawsOf(PLAN, jobsOf(5, EPYC, (_record, job) => recordOf(job, EPYC, undefined, full)), OPTIONS);
    expect(result.problems).toEqual([]);
    const ids = result.laws.map(({ law }) => law.id);
    expect([...ids].sort()).toEqual(["cloud/first", "cloud/second", "new/first", "new/second"].map((each) => `alerts-runtime/alerts-start-log/${MODEL}/${each}/ready`));
    for (const { law } of result.laws) expect(law.conditions["start"]).toBe(law.id.includes("/second/") ? "second" : "first");
  });

  it("gives a problem for a plan with no start law set, and no law for too few jobs", () => {
    expect(startLawsOf({ id: "alerts-start-log" }, jobsOf(5), OPTIONS).problems.map((each) => each.code)).toEqual(["plan"]);
    const few = startLawsOf(PLAN, jobsOf(4), OPTIONS);
    expect(few.laws).toEqual([]);
    expect(few.skipped.map((each) => each.path)).toEqual([`alerts-runtime/alerts-start-log/${MODEL}/cloud/first`, `alerts-runtime/alerts-start-log/${MODEL}/new/first`]);
  });

  it("skips a job of another plan, and tells each failure of a start", () => {
    const other = { ...jobsOf(1)[0]!, timed: timedOf("alerts-start-bytes-mean", runOf(99), EPYC, "2026-11-22T08:00:00Z") };
    const failed = jobsOf(5, EPYC, (record, job) =>
      job === 0 ? { ...record, failures: [{ arm: "new", case: "log-max", round: 1, reason: "passed the memory limit of its container.", kind: "memory" }] } : record,
    );
    const result = startLawsOf(PLAN, [...failed, other], OPTIONS);
    expect(result.skipped.map((each) => each.code)).toEqual(["job", "case"]);
    expect(result.skipped[1]?.path).toBe(`alerts-runtime/alerts-start-log/${MODEL}/new/first`);
    expect(result.laws).toHaveLength(2);
  });

  it("gives a problem for a reading of an arm that the case does not have, and for a base with too few A/A pairs", () => {
    const strange = jobsOf(5, EPYC, (record, job) => (job === 0 ? { ...record, readings: [...record.readings, { ...record.readings[0]!, arm: "old" }] } : record));
    expect(startLawsOf(PLAN, strange, OPTIONS).problems.map((each) => each.code)).toEqual(["read"]);
    const lonely = jobsOf(5, EPYC, (record) => ({ ...record, readings: record.readings.filter((reading) => reading.arm !== "cloud~aa" || reading.round > 0 || reading.point !== "log-16") }));
    expect(startLawsOf(PLAN, lonely, OPTIONS).problems).toEqual([]);
    const none = jobsOf(5, EPYC, (record) => ({ ...record, readings: record.readings.filter((reading) => reading.arm !== "cloud~aa") }));
    const result = startLawsOf(PLAN, none, OPTIONS);
    expect(result.problems.map((each) => each.code)).toEqual(["noise", "noise"]);
    expect(result.laws).toEqual([]);
  });

  it("gives a problem for two jobs whose records differ in a condition", () => {
    const moved = jobsOf(5, EPYC, (record, job) => (job === 4 ? { ...record, case: { ...record.case, seeder: "0".repeat(40) } } : record));
    const problems = startLawsOf(PLAN, moved, OPTIONS).problems;
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.every((each) => each.code === "case" && each.message.includes("seeder"))).toBe(true);
  });
});

describe("the starts that V8 stopped at its heap limit", () => {
  // The heap peak of the watch is 40 MiB + 0.5 MiB for each MiB of the log, with a seeded normal noise of 15 MiB in each
  // start. V8 stops a start at 165 MiB. Thus on the log of 256 MiB only the starts with a small need give a reading.
  const HEAP_SET: StartLawSet = { ...SET, measures: [{ id: "watchHeapPeak", law: "watch-heap-peak", title: "The heap peak of the watch", residual: "absolute", forms: ["linear"] }] };
  const HEAP_PLAN = { id: PLAN.id, startLaws: HEAP_SET };
  const STOP = 165;
  const MIB = 2 ** 20;
  const mibOf = (id: string): number => (CASE.points.find((point) => point.id === id)?.at["log"]?.value ?? 0) / MIB;
  const trueHeap = (mib: number): number => 40 + 0.5 * mib;
  const needOf = ({ arm, point, round }: StartReading, job: number): number => trueHeap(mibOf(point)) + random(`heap-stop/${job}/${arm}/${point}/${round}`).normal(0, 15);

  /** This function gives the record of a job where V8 stops each start that needs more than the limit. With `told`, its failure has the used heap. */
  const stoppedAt = (told: boolean, phase: HeapPhase = "watch") => (record: StartRecord, job: number): StartRecord => {
    const fits = record.readings.filter((reading) => needOf(reading, job) < STOP);
    const failures = record.readings
      .filter((reading) => needOf(reading, job) >= STOP)
      .map(({ arm, point, round }) => ({ arm, case: point, round, reason: "reached the heap limit of V8.", kind: "heap" as const, ...(told ? { heap: { phase, used: { value: STOP * MIB, unit: "B" } } } : {}) }));
    const readings = fits.map((reading) => ({ ...reading, measures: { ...reading.measures, watchHeapPeak: { value: needOf(reading, job) * MIB, unit: "B" } } }));
    return { ...record, readings, failures };
  };
  const cloudOf = (told: boolean, phase?: HeapPhase) => {
    const result = startLawsOf(HEAP_PLAN, jobsOf(8, EPYC, stoppedAt(told, phase)), OPTIONS);
    expect(result.problems).toEqual([]);
    return { result, law: result.laws.find(({ law }) => law.id.includes("/cloud/"))!.law };
  };
  const heapAt = (law: Law, mib: number): { readonly value: number; readonly low: number; readonly high: number } => {
    const value = lawValue(law, { log: mib });
    if (value.tag === "err") throw new Error(value.error.message);
    return { value: value.value.value / MIB, low: value.value.interval.low / MIB, high: value.value.interval.high / MIB };
  };

  it("reads each failure of the arm as a lower bound, and the law holds the true heap at the limit. Without the bounds the law is too low", () => {
    const { law, result } = cloudOf(true);
    const without = cloudOf(false).law;
    const last = law.variables[0]!.max;
    expect(law.bounds?.length).toBeGreaterThan(5);
    expect(law.bounds?.every((bound) => bound.value === STOP * MIB && bound.run >= 0)).toBe(true);
    expect(law.points).toHaveLength(law.fit.residuals.length);
    expect(without.bounds).toBeUndefined();
    expect(heapAt(law, last).low).toBeLessThanOrEqual(trueHeap(last));
    expect(heapAt(law, last).high).toBeGreaterThanOrEqual(trueHeap(last));
    expect(heapAt(without, last).high).toBeLessThan(trueHeap(last));
    expect(Math.abs(heapAt(law, last).value - trueHeap(last))).toBeLessThan(Math.abs(heapAt(without, last).value - trueHeap(last)) / 2);
    // The result still tells each failure, and the summary tells the count of the bounds.
    expect(result.skipped.some((each) => each.message.includes(`It gives the lower bound ${STOP * MIB} B of watchHeapPeak.`))).toBe(true);
    expect(lawsSummaryOf(PLAN.id, result)).toContain(`${law.fit.residuals.length} and ${law.bounds!.length} lower bounds`);
  });

  it("ends the range at the last measured rung when each start of the last rung of the plan fails", () => {
    const rungs = [...new Set(CASE.points.map((point) => mibOf(point.id)))].sort((a, b) => a - b);
    const [measured, last] = rungs.slice(-2) as [number, number];
    // No start of the last rung gives a reading. Each one gives a lower bound there.
    const early = jobsOf(8, EPYC, (record, job) => {
      const ends = record.readings.filter((reading) => mibOf(reading.point) === last);
      const stopped = stoppedAt(true)({ ...record, readings: record.readings.filter((reading) => !ends.includes(reading)) }, job);
      const failures = ends.map(({ arm, point, round }) => ({ arm, case: point, round, reason: "reached the heap limit of V8.", kind: "heap" as const, heap: { phase: "watch" as const, used: { value: STOP * MIB, unit: "B" } } }));
      return { ...stopped, failures: [...(stopped.failures ?? []), ...failures] };
    });
    const result = startLawsOf(HEAP_PLAN, early, OPTIONS);
    expect(result.problems).toEqual([]);
    const law = result.laws.find((each) => each.law.id.includes("/cloud/"))!.law;
    expect(law.bounds!.some((bound) => bound.load["log"] === last)).toBe(true);
    expect(Math.max(...law.points!.map((point) => point.load["log"]!))).toBe(measured);
    expect(law.variables[0]!.max).toBe(measured);
  });

  it("reads no bound for a measure of another phase, and none from the A/A copy", () => {
    for (const phase of ["start", "ready", "close"] as const) expect(cloudOf(true, phase).law.bounds).toBeUndefined();
    const copies = jobsOf(8, EPYC, (record, job) => {
      const stopped = stoppedAt(true)(record, job);
      return { ...stopped, failures: stopped.failures.filter((each) => each.arm === "cloud~aa") };
    });
    for (const { law } of startLawsOf(HEAP_PLAN, copies, OPTIONS).laws) expect(law.bounds).toBeUndefined();
  });

  it("reads the amount of a variable from the run from the finished starts of the point, only when they agree", () => {
    const plan = { id: PLAN.id, startLaws: { ...HEAP_SET, variable: { id: "routes", unit: "{route}", scale: "log" as const }, from: "run" as const } };
    const routed = (spread: number) => (record: StartRecord, job: number): StartRecord => {
      const stopped = stoppedAt(true)(record, job);
      return { ...stopped, readings: stopped.readings.map((reading) => ({ ...reading, amounts: { routes: { value: Math.round(1001 * mibOf(reading.point)) + spread * job, unit: "{route}" } } })) };
    };
    const same = startLawsOf(plan, jobsOf(8, EPYC, routed(0)), OPTIONS);
    expect(same.laws.some(({ law }) => (law.bounds?.length ?? 0) > 0)).toBe(true);
    const spread = startLawsOf(plan, jobsOf(8, EPYC, routed(1)), OPTIONS);
    expect(spread.laws.every(({ law }) => law.bounds === undefined)).toBe(true);
    expect(spread.skipped.some((each) => each.message.includes('has no amount of the variable "routes"'))).toBe(true);
  });
});

describe("the starts over their time limit", () => {
  // The time to ready is 100 ms and 3 ms for each MiB of the log, with a seeded normal noise of 60 ms. The limit is 800 ms.
  const LIMIT = 800;
  const CONTAINER = 300;
  const CASE_LIMIT: StartCase = { ...CASE, limit: { value: LIMIT / 1000, unit: "s" } };
  const LINE_PLAN = { id: PLAN.id, startLaws: { ...SET, measures: [{ ...SET.measures[0]!, forms: ["linear"] }] } };
  const mibOf = (id: string): number => (CASE.points.find((point) => point.id === id)?.at["log"]?.value ?? 0) / 2 ** 20;
  const trueReady = (mib: number): number => 100 + 3 * mib;
  const lawOf = (opened?: number, seed = 0): Law => {
    const timed = (record: StartRecord, job: number): StartRecord => {
      const needOf = ({ arm, point, round }: StartReading): number => trueReady(mibOf(point)) + random(`time-stop/${seed}/${job}/${arm}/${point}/${round}`).normal(0, 60);
      const readings = record.readings.filter((each) => needOf(each) < LIMIT).map((each) => ({ ...each, measures: { ...each.measures, ready: { value: needOf(each), unit: "ms" } } }));
      const failures = record.readings
        .filter((each) => needOf(each) >= LIMIT)
        .map(({ arm, point, round }) => ({ arm, case: point, round, reason: "took more than 61500 ms", kind: "time" as const, ...(opened === undefined ? {} : { opened: { value: opened, unit: "ms" } }) }));
      return { ...record, case: CASE_LIMIT, check: { start: { value: CONTAINER, unit: "ms" } } as StartRecord["check"], readings, failures };
    };
    const result = startLawsOf(LINE_PLAN, jobsOf(8, EPYC, timed), OPTIONS);
    expect(result.problems).toEqual([]);
    return result.laws.find(({ law }) => law.id.includes("/cloud/"))!.law;
  };
  /** This function gives the error of a law at the last rung of the log, in milliseconds. */
  const errorOf = (law: Law): number => {
    const last = law.variables[0]!.max;
    const value = lawValue(law, { log: last });
    if (value.tag === "err") throw new Error(value.error.message);
    return value.value.value - trueReady(last);
  };

  it("give the limit of the case as a lower bound of the time to ready, and the laws are not too low", () => {
    const law = lawOf(200);
    const without = lawOf();
    expect(law.bounds?.length).toBeGreaterThan(5);
    expect(law.bounds?.every((bound) => bound.value === LIMIT)).toBe(true);
    expect(without.bounds).toBeUndefined();
    // One law has an error of about 14 ms from its noise. The mean over the seeds shows the bias.
    const seeds = Array.from({ length: 12 }, (_, seed) => seed);
    const biasOf = (opened?: number): number => seeds.reduce((sum, seed) => sum + errorOf(lawOf(opened, seed)), 0) / seeds.length;
    const [bias, biasWithout] = [biasOf(200), biasOf()];
    expect(biasWithout).toBeLessThan(-15);
    expect(Math.abs(bias)).toBeLessThan(Math.abs(biasWithout) / 2);
  });

  it("give a lower bound below the limit of the case when the time before the app was longer than the margin of the child", () => {
    // The child has the limit, the watch and the margin. A long copy takes all but 700 ms of them.
    const child = valueIn(childLimitOf(CASE_LIMIT), "ms");
    expect(new Set(lawOf(child - CONTAINER - 700).bounds?.map((bound) => Math.round(bound.value)))).toEqual(new Set([700]));
    expect(lawOf(child).bounds).toBeUndefined();
  });
});

describe("the problems of a start law set", () => {
  it("examines the variable, each measure and the conditions, then the cases", () => {
    expect(startLawSetProblems(SET, [CASE])).toEqual([]);
    expect(startLawSetProblems(null, [CASE]).map((each) => each.path)).toEqual(["startLaws"]);
    const twice = { ...SET, measures: [SET.measures[0], { ...SET.measures[0], law: "ready-2" }] };
    expect(startLawSetProblems(twice, [CASE]).map((each) => each.path)).toEqual(["startLaws.measures[1].id"]);
    expect(startLawSetProblems({ ...SET, measures: [{ ...SET.measures[0], prediction: { low: 1, high: 2, why: "a reason" } }] }, [CASE]).map((each) => each.path)).toEqual(["startLaws.measures[0].prediction"]);
    expect(startLawSetProblems({ ...SET, measures: [{ ...SET.measures[0], id: "speed" }] }, [CASE]).map((each) => each.path)).toEqual(["startLaws.measures[0].id"]);
    expect(startLawSetProblems({ ...SET, conditions: { start: "warm" } }, [CASE]).map((each) => each.path)).toEqual(["startLaws.conditions.start"]);
    const point = { ...CASE.points[0]!, at: {} };
    expect(startLawSetProblems(SET, [{ ...CASE, points: [point] }]).map((each) => each.path)).toEqual(["cases[0].points[0].at"]);
  });

  it("refuses the points of a case that move a variable other than the variable of the set", () => {
    const feeds = (value: number) => ({ value, unit: "{feed}" });
    const held = CASE.points.map((each) => ({ ...each, at: { ...each.at, feeds: feeds(10) } }));
    expect(startLawSetProblems(SET, [{ ...CASE, points: held }])).toEqual([]);
    const moved = held.map((each, index) => ({ ...each, at: { ...each.at, feeds: feeds(index === 0 ? 1 : 10) } }));
    const problems = startLawSetProblems(SET, [{ ...CASE, points: moved }]);
    expect(problems.map((each) => each.path)).toEqual(["cases[0].points"]);
    expect(problems[0]?.message).toContain('"feeds"');
    // a variable that only some points name is a variable that moves
    const some = held.map((each, index) => (index === 0 ? { ...each, at: Object.fromEntries(Object.entries(each.at).filter(([name]) => name !== "feeds")) } : each));
    expect(startLawSetProblems(SET, [{ ...CASE, points: some }]).map((each) => each.path)).toEqual(["cases[0].points"]);
  });
});

describe("a start law of a variable from the run", () => {
  // The run of each arm gives 1001 routes for each MiB of the log: the routes move with the log of the points.
  const RUN_SET: StartLawSet = { ...SET, variable: { id: "routes", unit: "{route}", scale: "log" }, from: "run" };
  const RUN_PLAN = { id: PLAN.id, startLaws: RUN_SET };
  const mibOf = (id: string): number => (CASE.points.find((point) => point.id === id)?.at["log"]?.value ?? 0) / 2 ** 20;
  const routed = (record: StartRecord): StartRecord => ({
    ...record,
    readings: record.readings.map((reading) => ({ ...reading, amounts: { routes: { value: 1001 * mibOf(reading.point), unit: "{route}" } } })),
  });

  it("reads the amount that the run gave in each reading as the variable of the law", () => {
    const result = startLawsOf(RUN_PLAN, jobsOf(5, EPYC, routed), OPTIONS);
    expect(result.problems).toEqual([]);
    expect(result.laws).toHaveLength(2);
    for (const { law } of result.laws) {
      expect(law.form.id).toBe("linear");
      expect(law.variables[0]).toMatchObject({ id: "routes", unit: "{route}" });
      expect(law.points?.every((point) => point.load["routes"] !== undefined && point.load["log"] === undefined)).toBe(true);
    }
  });

  it("gives a problem for a reading with no amount of the variable, and does not read the seeded store", () => {
    const result = startLawsOf(RUN_PLAN, jobsOf(5), OPTIONS);
    expect(result.laws).toEqual([]);
    expect(result.problems.length).toBeGreaterThan(0);
    expect(result.problems.every((each) => each.code === "read" && each.message.includes('gave no amount of the variable "routes"'))).toBe(true);
  });

  it("refuses a point that sets the variable and a source that is not known, and lets the points move the other variables", () => {
    expect(startLawSetProblems(RUN_SET, [CASE])).toEqual([]);
    const set = CASE.points.map((each, index) => (index === 0 ? { ...each, at: { ...each.at, routes: { value: 5, unit: "{route}" } } } : each));
    expect(startLawSetProblems(RUN_SET, [{ ...CASE, points: set }]).map((each) => each.path)).toEqual(["cases[0].points[0].at"]);
    expect(startLawSetProblems({ ...RUN_SET, from: "store" }, [CASE]).map((each) => each.path)).toEqual(["startLaws.from"]);
  });
});

describe("the plans of the levels of alerts", () => {
  const plans = readPlans(PLANS);
  // Each ladder and the id of its base point. The log ladder of CAP-62 has the base point of the level ladders of CAP-35.
  const LADDERS = [["feeds", "feeds-10"], ["persons", "persons-10"], ["incidents", "incidents-10"], ["log", "log-16"]] as const;

  it("give one ladder of 9 rungs for each level and for the log, with each other variable at the base point, and no problem", () => {
    expect(plans.problems).toEqual([]);
    const bases = LADDERS.map(([level, base]) => {
      const plan = plans.plans.find((each) => each.id === `alerts-start-${level}`);
      expect(plan?.startLaws?.variable.id).toBe(level);
      expect(plan?.cases).toHaveLength(1);
      const value = plan?.cases[0] as StartCase;
      // A rung is a first start. The log ladder also has a second start after each rung (CAP-107).
      const rungs = value.points.filter((each) => each.after === undefined);
      expect(rungs).toHaveLength(9);
      expect(value.points.length - rungs.length).toBe(level === "log" ? 9 : 0);
      expect(new Set(rungs.map((each) => valueIn(each.at[level]!, plan!.startLaws!.variable.unit))).size).toBe(9);
      return rungs.find((each) => each.id === base);
    });
    // the four ladders meet at one base point, thus their readings there can be compared
    expect(bases.every((each) => each !== undefined)).toBe(true);
    expect(new Set(bases.map((each) => JSON.stringify(each?.at))).size).toBe(1);
  });
});
