import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { verdictOf } from "./check.ts";
import { readPlans } from "./plan.ts";
import { RATE_LAG_LIMIT, RATE_MEASURES, coresOf, rateCheck } from "./rate.ts";
import { LAG_LIMIT, caseValue, worstLag } from "./reads.ts";
import { CPUSET_MEASURES, LOOP_MEASURES, type CaseRecord, type RunRecord } from "./record.ts";
import { isStartCase } from "./start.ts";

/** The record of the case control/base of the Lab run 44453927945 on main: 3 runs of the bare request. Its lab had no cpuset measures. */
const OLDER = JSON.parse(readFileSync(new URL("../test/fixtures/control-base.record.json", import.meta.url), "utf8")) as CaseRecord;

/** The record `OLDER` with cpuset and loop measures, a different value in each run. The values are not of a lab run. */
const BASE: CaseRecord = {
  ...OLDER,
  runs: OLDER.runs.map((run, i) => ({
    ...run,
    measures: {
      ...run.measures,
      ...Object.fromEntries(Object.keys(CPUSET_MEASURES).map((name, j) => [name, { value: (j + 1) / 10 + i / 100, unit: "{core}" }])),
      ...Object.fromEntries(Object.entries(LOOP_MEASURES).map(([name, unit], j) => [name, { value: j + 1 + i / 10, unit }])),
    },
  })),
};

const RATE = readPlans(fileURLToPath(new URL("../plans/", import.meta.url))).plans.find((each) => each.id === "rate");

/** This function gives a record of the case `index` of the plan `rate`, with the runs of `BASE`. */
const rateRecord = (index: number): CaseRecord => {
  const value = RATE?.cases[index];
  // A plan can hold start cases too. The plan rate holds only load cases.
  if (value === undefined || isStartCase(value)) throw new Error(`The plan rate has no load case ${index}.`);
  return { ...BASE, case: value };
};

/** This function gives a copy of a record with new values of some measures in its run `index`. */
const changed = (record: CaseRecord, index: number, measures: Partial<RunRecord["measures"]>): CaseRecord => ({
  ...record,
  runs: record.runs.map((run) => (run.index === index ? { ...run, measures: { ...run.measures, ...measures } } : run)),
});

/** This function gives the middle value of 3 values or more, an odd count, with its own sort. */
const middle = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[(values.length - 1) / 2]!;

const LOW = rateRecord(0);
const HIGH = rateRecord((RATE?.cases.length ?? 0) - 1);
const FIRST = BASE.runs[0]!.index;

describe("the check of the request rate", () => {
  it("gives the CPU use in cores and the median of each measure for each case", () => {
    const { values, problems } = rateCheck([LOW, HIGH]);
    expect(problems).toEqual([]);
    const cores = middle(BASE.runs.map((run) => run.measures.cpu!.value / run.measures.elapsed!.value));
    for (const id of ["rate/100", "rate/36000"]) {
      expect(values[`${id}.cores`]).toBeCloseTo(cores, 12);
      for (const name of RATE_MEASURES) expect(values[`${id}.${name}`]).toBe(caseValue(BASE, name));
    }
    expect(values["lag.max.worst"]).toBe(worstLag([LOW, HIGH]));
    expect(Object.keys(values)).toHaveLength(2 * (1 + RATE_MEASURES.length) + 1);
    expect(coresOf(LOW)).toBeCloseTo(cores, 12);
  });

  it("gives a problem for a failed request, an unfinished request and a driver with a lag above its limit", () => {
    const count = (value: number) => ({ value, unit: "{request}" });
    const failed = changed(LOW, FIRST, { failed: count(1) });
    const unfinished = changed(HIGH, FIRST, { answered: count(999), unfinished: count(1) });
    const late = changed(HIGH, FIRST, { "lag.max": { value: RATE_LAG_LIMIT + 1, unit: "ms" } });
    expect(rateCheck([failed]).problems.map((each) => `${each.code} ${each.path}`)).toEqual([`run rate/100 run ${FIRST}`]);
    expect(rateCheck([unfinished]).problems.map((each) => `${each.code} ${each.path}`)).toEqual([`run rate/36000 run ${FIRST}`, `run rate/36000 run ${FIRST}`]);
    expect(rateCheck([late]).problems).toEqual([{ code: "limit", path: `rate/36000 run ${FIRST}`, message: `The lag of the driver is ${RATE_LAG_LIMIT + 1} ms. Its limit is ${RATE_LAG_LIMIT} ms.` }]);
    expect(rateCheck([late]).values["lag.max.worst"]).toBe(RATE_LAG_LIMIT + 1);
  });

  it("has its own limit of the lag of the driver, above the limit of the light plans", () => {
    expect(RATE_LAG_LIMIT).toBeGreaterThan(LAG_LIMIT);
    // The worst lag of the Lab run 44948617847: job 5, rate/33000, past the limit of the subject.
    const busy = changed(HIGH, FIRST, { "lag.max": { value: 20.382914110810134, unit: "ms" } });
    expect(rateCheck([busy]).problems).toEqual([]);
    expect(rateCheck([changed(HIGH, FIRST, { "lag.max": { value: RATE_LAG_LIMIT, unit: "ms" } })]).problems).toEqual([]);
  });

  it("gives a problem for a run with no read, and for a plan with no record", () => {
    const { values, problems } = rateCheck([changed(LOW, FIRST, { cpu: null, "latency.p99": null })]);
    expect(problems.map((each) => `${each.code} ${each.path}`)).toEqual([`read rate/100 run ${FIRST}`, `read rate/100 run ${FIRST}`]);
    expect(values["rate/100.cores"]).toBeUndefined();
    expect(values["rate/100.latency.p99"]).toBeUndefined();
    expect(values["rate/100.latency.p50"]).toBe(caseValue(BASE, "latency.p50"));
    expect(coresOf({ ...LOW, runs: [] })).toEqual({ code: "read", path: "rate/100", message: "The record has no run, thus no read of cpu." });
    expect(rateCheck([]).problems).toEqual([{ code: "record", path: "", message: "The plan has no record." }]);
  });

  it("gives a problem, not a throw, for a record of an older lab with no cpuset measures", () => {
    const { problems } = rateCheck([{ ...OLDER, case: LOW.case }]);
    const names = RATE_MEASURES.filter((name) => name.includes("cpuset"));
    expect(names).toHaveLength(6);
    expect(problems).toEqual(names.map((name) => ({ code: "read", path: `rate/100 run ${FIRST}`, message: `The run has no read of ${name}.` })));
  });

  it("skips the loop measures of a record of a lab before CAP-68, and gives a problem for a run of a later lab with no read of them", () => {
    const older = rateCheck([{ ...OLDER, case: LOW.case }]);
    expect(Object.keys(older.values).filter((name) => name.includes(".loop."))).toEqual([]);
    expect(older.problems.some((each) => each.message.includes("loop."))).toBe(false);
    const silent = rateCheck([changed(LOW, FIRST, { "loop.lag.mean": null })]);
    expect(silent.problems).toEqual([{ code: "read", path: `rate/100 run ${FIRST}`, message: "The run has no read of loop.lag.mean." }]);
    expect(silent.values["rate/100.loop.busy"]).toBe(caseValue(BASE, "loop.busy"));
  });

  it("is the check rate of the verdict of a plan", () => {
    const verdict = verdictOf("rate", [LOW, HIGH]);
    expect(verdict.check).toBe("rate");
    expect(verdict.problems).toEqual([]);
    expect(verdict.values).toEqual(rateCheck([LOW, HIGH]).values);
  });
});
