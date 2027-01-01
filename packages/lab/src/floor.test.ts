import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { verdictOf } from "./check.ts";
import { FLOOR_LIMITS, FLOOR_MEASURES, FLOOR_PAIRS, GC_FLOOR_MEASURES, floorCheck, floorLimit, floorPair, gcFloorCheck, type FloorMeasure } from "./floor.ts";
import { LAG_LIMIT, caseValue, worstLag } from "./reads.ts";
import { LOOP_MEASURES, type CaseRecord, type LoadMeasure, type LoopMeasure, type RunMeasure, type RunRecord } from "./record.ts";

/** The record of the case control/base of the Lab run 44453927945 on main. Each case of the plan floor has its load. */
const BASE = JSON.parse(readFileSync(new URL("../test/fixtures/control-base.record.json", import.meta.url), "utf8")) as CaseRecord;

/** The CPU model of the jobs that gave the limits of the collector. */
const XEON = "Intel(R) Xeon(R) 6975P-C";

/** The noise floors of the plan floor in each nightly Lab run on main, from the summary of its job. */
const { nights: NIGHTS } = JSON.parse(readFileSync(new URL("../test/fixtures/floor-nights.json", import.meta.url), "utf8")) as {
  readonly nights: readonly { readonly run: number; readonly floors: Readonly<Partial<Record<FloorMeasure, number>>> }[];
};

/** This function gives a copy of a record with a change to each run. */
const eachRun = (record: CaseRecord, change: (run: RunRecord) => RunRecord): CaseRecord => ({ ...record, runs: record.runs.map(change) });

/** This function gives a copy of a run with new values of some measures. */
const withMeasures = (run: RunRecord, measures: Partial<RunRecord["measures"]>): RunRecord => ({ ...run, measures: { ...run.measures, ...measures } });

/** This function gives a copy of a record with `delta` added to the measure `name` in each run. */
const shifted = (record: CaseRecord, name: RunMeasure | LoadMeasure | LoopMeasure, delta: number): CaseRecord =>
  eachRun(record, (run) => {
    const amount = run.measures[name];
    return amount === null ? run : withMeasures(run, { [name]: { ...amount, value: amount.value + delta } } as Partial<RunRecord["measures"]>);
  });

/** This function gives the copy of the record `BASE` for the case `id`. */
const caseOf = (id: string): CaseRecord => ({ ...BASE, case: { ...BASE.case, id } });

/**
 * This function gives the 10 records of the plan floor. The case b of the pair p has the difference
 * `differences[name][p - 1]` in the measure `name`. Each other value is the value of `BASE`.
 */
const plan = (differences: Partial<Record<FloorMeasure, readonly number[]>> = {}): CaseRecord[] =>
  Array.from({ length: FLOOR_PAIRS }, (_, index) => floorPair(index + 1)).flatMap(({ a, b }, index) => {
    let more = caseOf(b);
    for (const name of FLOOR_MEASURES) {
      const list = differences[name];
      if (list !== undefined) more = shifted(more, name, list[index] ?? 0);
    }
    return [caseOf(a), more];
  });

/** This function gives the run `index` of the case `id` of some records, with a change. */
const changeRun = (records: readonly CaseRecord[], id: string, index: number, change: (run: RunRecord) => RunRecord): CaseRecord[] =>
  records.map((record) => (record.case.id === id ? eachRun(record, (run) => (run.index === index ? change(run) : run)) : record));

/** This function gives 2 sample standard deviations of some values: the noise floor, with its own formula. */
const twoSd = (values: readonly number[]): number => {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return 2 * Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1));
};

const level = (name: FloorMeasure): number => caseValue(BASE, name) as number;

/** These measures are the floor measures of the fixture: a lab before CAP-68 gives no loop measures. */
const FIXTURE_MEASURES = FLOOR_MEASURES.filter((name) => !Object.hasOwn(LOOP_MEASURES, name));

const CPU = [0.004, -0.002, 0.001, 0.003, -0.001];
const P99 = [0.05, -0.03, 0.02, 0.04, -0.01];

describe("the check of the noise floor", () => {
  it("gives the floor, the level and the bias of each measure from the A/A pairs", () => {
    const { values, problems } = floorCheck(plan({ "cpu.request": CPU, "latency.p99": P99 }));
    expect(problems).toEqual([]);
    expect(values["cpu.request.floor"]).toBeCloseTo(twoSd(CPU), 9);
    expect(values["cpu.request.bias"]).toBeCloseTo(0.001, 9);
    expect(values["cpu.request.level"]).toBeCloseTo(level("cpu.request"), 9);
    expect(values["latency.p99.floor"]).toBeCloseTo(twoSd(P99), 9);
    expect(values["latency.p99.bias"]).toBeCloseTo(0.014, 9);
    for (const name of FIXTURE_MEASURES.filter((each) => each !== "cpu.request" && each !== "latency.p99")) {
      expect(values[`${name}.floor`]).toBe(0);
      expect(values[`${name}.bias`]).toBe(0);
      expect(values[`${name}.level`]).toBe(level(name));
    }
    expect(values["lag.max.worst"]).toBe(worstLag([BASE]));
    expect(Object.keys(values)).toHaveLength(3 * FIXTURE_MEASURES.length + 1);
  });

  it("gives the floor, the level and the bias of each loop measure, and skips them for a lab before CAP-68", () => {
    // each run of the case b of the pair p has a lag 1000 ms larger than the case a: far above any limit
    const withLoop = (record: CaseRecord, lag: number): CaseRecord =>
      eachRun(record, (run) => withMeasures(run, { "loop.lag.mean": { value: lag, unit: "ms" }, "loop.lag.max": { value: 2 * lag, unit: "ms" }, "loop.busy": { value: 50, unit: "%" } }));
    const records = plan().map((record, index) => withLoop(record, index % 2 === 0 ? 1 : 1001 + index));
    const { values, problems } = floorCheck(records);
    expect(problems.map((each) => `${each.code} ${each.path}`)).toEqual(["limit loop.lag.mean.floor", "limit loop.lag.max.floor"]);
    expect(values["loop.lag.mean.floor"]).toBeCloseTo(twoSd([1001, 1003, 1005, 1007, 1009]), 9);
    expect(values["loop.lag.mean.bias"]).toBeCloseTo(1005, 9);
    expect(values["loop.busy.floor"]).toBe(0);
    expect(values["loop.busy.level"]).toBe(50);
    expect(Object.keys(values)).toHaveLength(3 * FLOOR_MEASURES.length + 1);
    // the fixture is of a lab before CAP-68: no loop value, and no problem
    expect(Object.keys(floorCheck(plan()).values).filter((name) => name.startsWith("loop."))).toEqual([]);
  });

  it("accepts loop floors inside their limits", () => {
    // the lag of the case b of the pair p is larger by 0.01 times p ms: a floor of 0.0316 ms, inside the limit of 0.399 ms
    const withLoop = (record: CaseRecord, lag: number): CaseRecord =>
      eachRun(record, (run) => withMeasures(run, { "loop.lag.mean": { value: lag, unit: "ms" }, "loop.lag.max": { value: 2 + lag, unit: "ms" }, "loop.busy": { value: 2, unit: "%" } }));
    const records = plan().map((record, index) => withLoop(record, 0.02 + (index % 2) * 0.01 * Math.ceil(index / 2)));
    const { values, problems } = floorCheck(records);
    expect(problems).toEqual([]);
    expect(values["loop.lag.mean.floor"]).toBeCloseTo(twoSd([0.01, 0.02, 0.03, 0.04, 0.05]), 9);
    expect(values["loop.lag.mean.floor"]).toBeLessThan(FLOOR_LIMITS["loop.lag.mean"]);
  });

  it("gives the floors of the GC measures from the plan floor-gc, and refuses a floor above its limit", () => {
    const pairs = Array.from({ length: FLOOR_PAIRS }, (_, index) => floorPair(index + 1, "floor-gc"));
    const withGc = (id: string, share: number): CaseRecord =>
      eachRun(caseOf(id), (run) => withMeasures(run, { "gc.share": { value: share, unit: "%" }, "gc.pause.max": { value: 4, unit: "ms" } }));
    const records = pairs.flatMap(({ a, b }, index) => [withGc(a, 2), withGc(b, 2.01 + 0.01 * index)]);
    const { values, problems } = gcFloorCheck(records);
    expect(problems).toEqual([]);
    expect(values["gc.share.floor"]).toBeCloseTo(twoSd([0.01, 0.02, 0.03, 0.04, 0.05]), 9);
    expect(values["gc.pause.max.floor"]).toBe(0);
    // only the GC measures: the other measures keep the floor of the plan floor
    expect(Object.keys(values).sort()).toEqual([...GC_FLOOR_MEASURES.flatMap((name) => [`${name}.bias`, `${name}.floor`, `${name}.level`]), "lag.max.worst"].sort());
    expect(verdictOf("floor-gc", records).problems).toEqual([]);
    // the differences of the pairs are 1 to 9 points of share: more noise than the limit
    const noisy = pairs.flatMap(({ a, b }, index) => [withGc(a, 2), withGc(b, 3 + 2 * index)]);
    const on = (cpu: string): readonly CaseRecord[] => noisy.map((record) => ({ ...record, machine: { ...record.machine, cpu } }));
    expect(verdictOf("floor-gc", on(XEON)).problems.map((each) => `${each.code} ${each.path}`)).toEqual(["limit gc.share.floor"]);
    // the limits come from the jobs of one CPU model, thus the check has no limit on another one
    expect(verdictOf("floor-gc", on("AMD EPYC 7763 64-Core Processor")).problems).toEqual([]);
    expect([floorLimit("gc.share", XEON), floorLimit("gc.share", "AMD EPYC 7763 64-Core Processor")]).toEqual([FLOOR_LIMITS["gc.share"], undefined]);
    expect(floorLimit("cpu.request", "each CPU")).toBe(FLOOR_LIMITS["cpu.request"]);
    // a run of a subject with no watch of its collector has the key with no value: a problem
    const silent = records.map((record, index) => (index === 0 ? eachRun(record, (run) => withMeasures(run, { "gc.share": null })) : record));
    expect(gcFloorCheck(silent).problems.map((each) => `${each.code} ${each.path}`)).toEqual(["read floor-gc/a1 run 0"]);
    // the records of the plan floor are not the pairs of this plan
    expect(gcFloorCheck(plan()).problems).toHaveLength(2 * FLOOR_PAIRS);
  });

  it("is the check floor of the plans", () => {
    const verdict = verdictOf("floor", plan({ "cpu.request": CPU }));
    expect(verdict.check).toBe("floor");
    expect(verdict.problems).toEqual([]);
    expect(verdict.values["cpu.request.floor"]).toBeCloseTo(twoSd(CPU), 9);
  });

  it("accepts the noise of each night of main, and refuses more noise than the nights plus their spread", () => {
    for (const { run, floors } of NIGHTS) {
      const over = Object.entries(floors).filter(([name, floor]) => floor > (floorLimit(name as FloorMeasure, "each CPU") ?? 0));
      expect({ run, over }).toEqual({ run, over: [] });
    }
    // the worst night plus the spread of the nights, rounded outward
    const busy = NIGHTS.flatMap(({ floors }) => floors["loop.busy"] ?? []);
    expect(busy).toHaveLength(20);
    const limit = 2 * Math.max(...busy) - Math.min(...busy);
    expect(FLOOR_LIMITS["loop.busy"]).toBeGreaterThanOrEqual(limit);
    expect(FLOOR_LIMITS["loop.busy"]).toBeLessThan(limit + 0.001);
  });

  it("fails a floor above its limit", () => {
    const limit = FLOOR_LIMITS["cpu.request"];
    const noisy = [3 * limit, -3 * limit, 3 * limit, -3 * limit, 0];
    const { values, problems } = floorCheck(plan({ "cpu.request": noisy }));
    expect(values["cpu.request.floor"]).toBeCloseTo(6 * limit, 9);
    expect(problems.map((each) => `${each.code} ${each.path}`)).toEqual(["limit cpu.request.floor"]);
  });

  it("fails a run with a lag of the driver above its limit, and a run with no read of the lag", () => {
    let records = changeRun(plan(), "floor/b3", 0, (run) => withMeasures(run, { "lag.max": { value: LAG_LIMIT + 1, unit: "ms" } }));
    records = changeRun(records, "floor/a4", 2, (run) => withMeasures(run, { "lag.max": null }));
    const { values, problems } = floorCheck(records);
    expect(problems).toEqual([
      { code: "limit", path: "floor/b3 run 0", message: `The lag of the driver is ${LAG_LIMIT + 1} ms. Its limit is ${LAG_LIMIT} ms.` },
      { code: "read", path: "floor/a4 run 2", message: "The run has no read of lag.max." },
    ]);
    expect(values["lag.max.worst"]).toBe(LAG_LIMIT + 1);
  });

  it("gives a problem of the code read, and no value of the measure, for a run with no read of a measure", () => {
    const records = changeRun(plan(), "floor/a2", 1, (run) => withMeasures(run, { "memory.high": null }));
    const { values, problems } = floorCheck(records);
    expect(problems).toEqual([{ code: "read", path: "floor/a2 run 1", message: "The run has no read of memory.high." }]);
    expect(Object.keys(values).filter((name) => name.startsWith("memory.high."))).toEqual([]);
    expect(values["cpu.request.floor"]).toBe(0);
  });

  it("fails a run with a request that has no reply", () => {
    const records = changeRun(plan(), "floor/a1", 0, (run) =>
      withMeasures(run, { answered: { value: 999, unit: "{request}" }, unfinished: { value: 1, unit: "{request}" } }),
    );
    expect(floorCheck(records).problems.map((each) => `${each.path}: ${each.message}`)).toEqual([
      "floor/a1 run 0: The run answered 999 of 1000 requests.",
      "floor/a1 run 0: The run has 1 unfinished requests, not 0.",
    ]);
  });

  it("fails a plan with a record that is not there, and gives no value", () => {
    const records = plan().filter((record) => record.case.id !== "floor/b5");
    expect(floorCheck(records)).toEqual({ values: {}, problems: [{ code: "record", path: "floor/b5", message: "The plan has no record of the case floor/b5." }] });
    expect(floorCheck([]).problems).toHaveLength(2 * FLOOR_PAIRS);
  });
});
