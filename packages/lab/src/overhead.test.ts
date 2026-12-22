import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { arrivalsOf, sideOf, type Case } from "./case.ts";
import { verdictOf } from "./check.ts";
import { HOST_SIDES, OVERHEAD_MEASURES, OVERHEAD_SIDES, hostOverheadCheck, overheadCheck } from "./overhead.ts";
import { MAX_JOB_MINUTES, planMinutes, planProblems, type Plan } from "./plan.ts";
import { caseValue } from "./reads.ts";
import { CPUSET_MEASURES, LOOP_MEASURES, type CaseRecord, type RunRecord } from "./record.ts";
import { NODE_HTTP, NODE_HTTP_SERVICE } from "./subjects.ts";

/** The record of the case control/base of the Lab run 44453927945 on main. Its lab had no cpuset measures. */
const OLDER = JSON.parse(readFileSync(new URL("../test/fixtures/control-base.record.json", import.meta.url), "utf8")) as CaseRecord;

/** The record `OLDER` with cpuset and loop measures, as in the tests of the check rate. Each case of these tests has its runs. */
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

/** The plan `overhead`, as its file has it. */
const PLAN = JSON.parse(readFileSync(new URL("../plans/overhead.json", import.meta.url), "utf8")) as Plan;

/** This function gives a copy of `BASE` for the case `id` of the subject `subject`. Each run has `delta` more CPU time for each request. */
const caseOf = (id: string, subject: string, delta = 0): CaseRecord => ({
  ...BASE,
  case: { ...BASE.case, id, subject },
  runs: BASE.runs.map((run): RunRecord => {
    const cpu = run.measures["cpu.request"];
    return cpu === null ? run : { ...run, measures: { ...run.measures, "cpu.request": { ...cpu, value: cpu.value + delta } } };
  }),
});

/** This function gives the two records of the pair `name`. The service case has `delta` more CPU time in each run. */
const pairOf = (name: string, delta = 0): CaseRecord[] => [caseOf(`${name}/bare`, NODE_HTTP.name), caseOf(`${name}/service`, NODE_HTTP_SERVICE.name, delta)];

describe("overheadCheck", () => {
  it("gives the overhead of each pair, the median of the pairs, and each value of the check rate", () => {
    const records = [...pairOf("overhead/100", 0), ...pairOf("overhead/500", 0.5), ...pairOf("overhead/1000", 2)];
    const { values, problems } = overheadCheck(records);
    expect(problems).toEqual([]);
    const bare = caseValue(records[0] as CaseRecord, "cpu.request") as number;
    const more = caseValue(records[3] as CaseRecord, "cpu.request") as number;
    expect(values["overhead/100.cpu.request"]).toBe(0);
    expect(values["overhead/500.cpu.request"]).toBeCloseTo(more - bare, 12);
    expect(values["overhead/500.cpu.request"]).toBeGreaterThan(0);
    // the median of the three overheads is the overhead of the middle pair
    expect(values["cpu.request.overhead"]).toBe(values["overhead/500.cpu.request"]);
    for (const measure of OVERHEAD_MEASURES) expect(values[`${measure}.overhead`]).toBeTypeOf("number");
    expect(values["overhead/100/bare.cpu.request"]).toBe(bare);
    expect(values["lag.max.worst"]).toBeTypeOf("number");
  });

  it("gives a problem for a case with no partner, a case of another subject, a case that is not a side, and a pair of two loads", () => {
    const larger = { ...BASE.case, id: "overhead/2000/service", subject: NODE_HTTP_SERVICE.name, instance: { resources: { cpu: { value: 1, unit: "{core}" }, memory: { value: 1, unit: "GiB" } } } };
    const records: CaseRecord[] = [
      caseOf("overhead/100/bare", NODE_HTTP.name),
      caseOf("overhead/500/bare", NODE_HTTP_SERVICE.name),
      caseOf("overhead/500/service", NODE_HTTP_SERVICE.name),
      caseOf("overhead/1000/other", NODE_HTTP.name),
      caseOf("overhead/2000/bare", NODE_HTTP.name),
      { ...BASE, case: larger },
    ];
    const paths = overheadCheck(records).problems.map((problem) => problem.path);
    expect(paths).toEqual(["overhead/500/bare", "overhead/1000/other", "overhead/100", "overhead/2000"]);
    expect(verdictOf("overhead", records).problems.length).toBe(4);
  });
});

describe("hostOverheadCheck", () => {
  /** This function gives the four records of a pair. Each side after the bare handler has one more `delta` of CPU time. */
  const four = (name: string, delta: number): CaseRecord[] => Object.entries(HOST_SIDES).map(([side, subject], index) => caseOf(`${name}/${side}`, subject, index * delta));

  it("gives the overhead of each wire over the bare handler, in each pair and as the median", () => {
    const { values, problems } = hostOverheadCheck([...four("overhead-host/100", 0.5), ...four("overhead-host/200", 1), ...four("overhead-host/300", 2)]);
    expect(problems).toEqual([]);
    const http = values["overhead-host/200/http.cpu.request.overhead"] as number;
    expect(http).toBeGreaterThan(0);
    expect(values["overhead-host/200/mcp.cpu.request.overhead"]).toBeCloseTo(3 * http, 9);
    expect([values["http.cpu.request.overhead"], values["bare.cpu.request.overhead"]]).toEqual([http, undefined]);
    for (const side of ["http", "websocket", "mcp"]) for (const measure of OVERHEAD_MEASURES) expect(values[`${side}.${measure}.overhead`]).toBeTypeOf("number");
    // the value of the case itself stays the value of the check rate
    expect(values["overhead-host/200/http.cpu.request"]).toBeGreaterThan(http);
  });

  it("gives a problem for an absent side and for another load, and still reads the other sides", () => {
    const [bare, http, websocket, mcp] = four("overhead-host/100", 1) as [CaseRecord, CaseRecord, CaseRecord, CaseRecord];
    const absent = verdictOf("overhead-host", [bare, http, mcp]);
    expect(absent.problems.map((each) => each.message)).toEqual(["The pair overhead-host/100 has no record of the case overhead-host/100/websocket."]);
    expect(absent.values["mcp.cpu.request.overhead"]).toBeTypeOf("number");
    const other: CaseRecord = { ...websocket, case: { ...websocket.case, arrivals: { arrivals: "poisson", seed: "other" } } };
    const apart = hostOverheadCheck([bare, http, other, mcp]);
    expect(apart.problems.map((each) => each.path)).toEqual(["overhead-host/100"]);
    expect(apart.values["websocket.cpu.request.overhead"]).toBeUndefined();
    expect(hostOverheadCheck([http, websocket, mcp]).problems.map((each) => each.path)).toEqual(["overhead-host/100"]);
  });
});

describe("the plan overhead-host", () => {
  const plan = JSON.parse(readFileSync(new URL("../plans/overhead-host.json", import.meta.url), "utf8")) as Plan;
  const cases = plan.cases as readonly Case[];

  it("sends one load to the four sides at each of 10 rates, and starts each side first in turn", () => {
    expect(planProblems(plan)).toEqual([]);
    expect([plan.check, plan.triggers]).toEqual(["overhead-host", []]);
    const sides = Object.keys(HOST_SIDES);
    expect(cases.map((each) => sideOf(each.id).side)).toEqual(Array.from({ length: 10 }, (_, pair) => sides.map((_side, index) => sides[(index + pair) % 4])).flat());
    for (const each of cases) expect(each.subject).toBe(HOST_SIDES[sideOf(each.id).side as keyof typeof HOST_SIDES]);
    const loads = new Map<string, Set<string>>();
    for (const { id, title: _title, subject: _subject, ...load } of cases) {
      const { pair } = sideOf(id);
      loads.set(pair, (loads.get(pair) ?? new Set()).add(JSON.stringify(load)));
    }
    expect([...loads.values()].map((each) => each.size)).toEqual(Array.from({ length: 10 }, () => 1));
    expect(planMinutes(plan)).toBeLessThanOrEqual(MAX_JOB_MINUTES);
  });

  it("gives the law of the 99th percentile 40 points or more from 5 jobs: 10 replies above it in a run at 8 rates", () => {
    const counts = cases.filter((each) => each.id.endsWith("/mcp")).map((each) => arrivalsOf(each) / 100);
    expect(counts.filter((count) => count >= 10).length * 5).toBeGreaterThanOrEqual(40);
  });
});

describe("the plan overhead", () => {
  it("has a pair of one load for each rate, the two sides in alternate order, and no problem", () => {
    expect(planProblems(PLAN)).toEqual([]);
    expect(PLAN.check).toBe("overhead");
    const ids = PLAN.cases.map((each) => each.id);
    const sides = ids.map((id) => id.slice(id.lastIndexOf("/") + 1));
    expect(sides).toEqual(Array.from({ length: 10 }, (_, pair) => (pair % 2 === 0 ? ["bare", "service"] : ["service", "bare"])).flat());
    for (const each of PLAN.cases) {
      const side = each.id.slice(each.id.lastIndexOf("/") + 1) as keyof typeof OVERHEAD_SIDES;
      expect("subject" in each && each.subject).toBe(OVERHEAD_SIDES[side]);
    }
    // a law needs 40 points or more from 5 jobs: 8 rates or more in each job. The pairs 1500 and 2500 give the gate of p99 its points (CAP-121).
    expect(new Set(ids.map((id) => id.slice(0, id.lastIndexOf("/")))).size).toBe(10);
  });
});
