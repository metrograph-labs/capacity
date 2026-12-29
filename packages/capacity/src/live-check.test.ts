import { uniformDouble } from "@mark1russell7/rigor-testkit/arbitrary";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { costLaw, cpuComposition, memoryLaw, rowsOf } from "./composition.fixture.ts";
import type { Composition } from "./composition.ts";
import { sampleInstance } from "./instance.fixture.ts";
import { DRIFT_ALPHA, liveCheck, liveDrift, type LiveCheck, type LiveState } from "./live-check.ts";
import { countReach, scaleRule, type ScaleModel, type ScaleOptions } from "./scale.ts";
import type { Demand } from "./workload.ts";

// One request costs 0.5 core·ms, and an instance holds 1 of its 2 cores. The memory of an instance is 40 MiB + 0.05 MiB for each
// connection, and it holds 3276.8 MiB. Thus the cores bind.

const ROWS = 40;
const cost = costLaw("web/reply/cpu", 0.5, "{core}·ms/{request}", ROWS);
const memory = { ...memoryLaw(), replicates: rowsOf([40, 0.05], ROWS, 7) };
const memoryOf: Composition = { ...cpuComposition("web/memory", [{ law: memory.id, over: "instance" }], "MiB"), measure: { id: "memory", unit: "MiB" } };
const MODEL: ScaleModel = {
  instance: sampleInstance(),
  limits: [
    { id: "memory-limit", measure: "memory", ceiling: { kind: "resource", resource: "memory" }, headroom: 0.2 },
    { id: "cpu-limit", measure: "cpu", ceiling: { kind: "resource", resource: "cpu" }, headroom: 0.5 },
  ],
  compositions: [cpuComposition("web/cpu", [{ law: cost.id, over: "each" }]), memoryOf],
  catalog: { laws: [cost, memory] },
};

const demandOf = (rate: number, connections = 400): Demand => ({
  classes: [{ id: "read", rate: { value: rate, unit: "{request}/s" }, request: {} }],
  levels: { connections: { value: connections, unit: "{connection}" } },
});

/** This function gives the live state of `running` instances, with the CPU time and the memory of one of them. */
const stateOf = (running: number, cores: number, mib = 50): LiveState => ({ running, values: { cpu: { value: cores, unit: "{core}" }, memory: { value: mib, unit: "MiB" } } });

const checkOf = (demand: Demand, state: LiveState, options?: ScaleOptions): LiveCheck => {
  const check = liveCheck(MODEL, demand, state, options);
  if (check.tag === "err") throw new Error(`${check.error.path}: ${check.error.message}`);
  return check.value;
};

describe("the live check", () => {
  it("gives the instances that the load needs now, the headroom and the load of the next step", () => {
    // 3000 requests each second need 1.5 cores, thus 2 instances with 0.75 cores each.
    const check = checkOf(demandOf(3000), stateOf(2, 0.75));
    expect(check).toMatchObject({ running: 2, needed: { value: 2 }, enough: true, outside: false, unread: [] });
    expect(check.headroom).toBeCloseTo(0.25, 10);
    expect(check.uses.map((use) => use.limit)).toEqual(["cpu-limit", "memory-limit"]);
    // Two instances hold 4000 requests each second.
    expect(check.next).toMatchObject({ count: 2, binding: "cpu-limit" });
    expect(check.next.factor.value).toBeCloseTo(4 / 3, 6);
  });

  it("tells that the running count is not enough, with a next step below the live load", () => {
    const check = checkOf(demandOf(3000), stateOf(1, 1.5));
    expect(check).toMatchObject({ running: 1, needed: { value: 2 }, enough: false });
    expect(check.next.factor.value).toBeCloseTo(2 / 3, 6);
    expect(check.headroom).toBeCloseTo(-0.5, 10);
  });

  it("gives the next step of the running count, and not of the count that the load needs", () => {
    const demand = demandOf(3000);
    const four = checkOf(demand, stateOf(4, 0.375));
    expect(four.enough).toBe(true);
    expect({ tag: "ok", value: four.next }).toEqual(countReach(MODEL, 4, demand));
    expect({ tag: "ok", value: four.rule }).toEqual(scaleRule(MODEL, demand));
    expect({ tag: "ok", value: checkOf(demand, stateOf(2, 0.75)).next }).toEqual(countReach(MODEL, 2, demand));
  });

  it("raises the flag of a live value outside the range of one run, on its side, and takes the headroom from the live value", () => {
    const high = checkOf(demandOf(3000), stateOf(2, 0.95));
    expect(high.outside).toBe(true);
    expect(high.reads.map((read) => [read.measure, read.side])).toEqual([
      ["cpu", "high"],
      ["memory", "inside"],
    ]);
    expect(high.reads[0]?.ratio).toBeCloseTo(0.95 / 0.75, 10);
    expect(high.headroom).toBeCloseTo(0.05, 10);
    const low = checkOf(demandOf(3000), stateOf(2, 0.5));
    expect(low.reads[0]?.side).toBe("low");
    // A low live value does not add headroom: the laws give the larger use.
    expect(low.headroom).toBeCloseTo(0.25, 10);
  });

  it("reads the laws at the load of one instance, with the levels in whole not divided", () => {
    const shared = checkOf(demandOf(3000, 800), stateOf(2, 0.75, 60));
    expect(shared.reads[1]?.law.value).toBeCloseTo(60, 10);
    const whole = checkOf(demandOf(3000, 800), stateOf(2, 0.75, 80), { whole: ["connections"] });
    expect(whole.reads[1]?.law.value).toBeCloseTo(80, 10);
  });

  it("converts the unit of a live value", () => {
    const values = { cpu: { value: 750, unit: "{core}·ms/s" }, memory: { value: 60 * 1024 * 1024, unit: "B" } };
    const check = checkOf(demandOf(3000), { running: 2, values });
    expect(check.reads[0]?.live).toEqual({ value: 0.75, unit: "{core}" });
    expect(check.reads[1]?.live).toEqual({ value: 60, unit: "MiB" });
  });

  it("does not raise the flag past the range of a law: the law, and not the app, has its end there", () => {
    const check = checkOf(demandOf(3000, 4000), stateOf(2, 0.75, 400));
    expect(check.reads[1]).toMatchObject({ side: "high", extrapolated: true });
    expect(check.outside).toBe(false);
  });

  it("gives each measure with no law, and each limit with no live value", () => {
    const check = checkOf(demandOf(3000), { running: 2, values: { lag: { value: 2, unit: "ms" } } });
    expect(check).toMatchObject({ unread: ["lag"], reads: [], outside: false });
    expect(check.uses.every((use) => use.live === null)).toBe(true);
    expect(check.headroom).toBeCloseTo(0.25, 10);
  });

  it.each<[string, LiveState, string]>([
    ["a running count of 0", stateOf(0, 0.75), "running"],
    ["a live value in a wrong unit", { running: 2, values: { cpu: { value: 1, unit: "MiB" } } }, "values.cpu"],
    ["a live value that is not finite", { running: 2, values: { cpu: { value: Number.NaN, unit: "{core}" } } }, "values.cpu"],
    ["a live value below 0", stateOf(2, -1), "values.cpu"],
  ])("refuses %s", (_, state, path) => {
    expect(liveCheck(MODEL, demandOf(3000), state)).toMatchObject({ tag: "err", error: { path } });
  });

  it("gives the problem of a model with no composition for a limit", () => {
    expect(liveCheck({ ...MODEL, compositions: [memoryOf] }, demandOf(3000), stateOf(2, 1))).toMatchObject({ tag: "err", error: { code: "measure" } });
  });

  it("holds its laws at each load: the load of the next step does not depend on the live load", async () => {
    await fc.assert(
      fc.property(uniformDouble({ min: 100, max: 3900 }), (rate) => {
        const check = checkOf(demandOf(rate, 10), stateOf(2, (rate * 0.5) / 2000, 40.25));
        expect((check.next.factor.value ?? Number.NaN) * rate).toBeCloseTo(4000, 2);
        expect(check.outside).toBe(false);
        expect(check.headroom).toBeCloseTo(1 - rate / 4000, 8);
      }),
      { numRuns: 25 },
    );
  });
});

describe("the drift of a law over many windows", () => {
  const good = checkOf(demandOf(3000), stateOf(2, 0.75));
  const high = checkOf(demandOf(3000), stateOf(2, 0.95));
  const low = checkOf(demandOf(3000), stateOf(2, 0.5));
  const past = checkOf(demandOf(3000, 4000), stateOf(2, 0.75, 400));
  const times = (count: number, check: LiveCheck): readonly LiveCheck[] => Array.from({ length: count }, () => check);

  it("raises the flag for a law that is wrong in each window, with its side", () => {
    expect(liveDrift(times(12, high))).toMatchObject({ drifts: true, measures: [{ measure: "cpu", windows: 12, high: 12, low: 0, drifts: "high" }, { measure: "memory", drifts: null }] });
    expect(liveDrift(times(12, low)).measures[0]).toMatchObject({ measure: "cpu", drifts: "low" });
  });

  it("raises no flag for one window outside, because a correct law has some", () => {
    expect(liveDrift([high]).drifts).toBe(false);
    expect(liveDrift([...times(39, good), high]).drifts).toBe(false);
    expect(liveDrift(times(40, good))).toMatchObject({ drifts: false, measures: [{ p: 1 }, { p: 1 }] });
  });

  it("does not count a window past the range of a law", () => {
    expect(liveDrift(times(12, past))).toMatchObject({ drifts: false, measures: [{ measure: "cpu", windows: 12 }, { measure: "memory", windows: 0, p: 1 }] });
  });

  it("gives an empty answer for no check, and refuses two levels and a wrong alpha", () => {
    expect(DRIFT_ALPHA).toBe(0.01);
    expect(liveDrift([])).toEqual({ measures: [], drifts: false });
    expect(() => liveDrift([good, { ...good, level: 0.9 }])).toThrow(RangeError);
    expect(() => liveDrift([good], 0)).toThrow(RangeError);
  });
});
