import type { Result } from "@mark1russell7/optional";
import { uniformDouble } from "@mark1russell7/rigor-testkit/arbitrary";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { costLaw, cpuComposition, memoryLaw, rowsOf } from "./composition.fixture.ts";
import type { Composition } from "./composition.ts";
import { scaleDemand } from "./demand.ts";
import type { Limit } from "./instance.ts";
import { sampleInstance } from "./instance.fixture.ts";
import { countReach, scaleLadder, scaleRule, type ScaleModel, type ScaleProblem } from "./scale.ts";
import type { Demand } from "./workload.ts";

// The model of the tests. The CPU of one request costs 0.5 core·ms, and the memory of an instance
// is 40 MiB + 0.05 MiB for each connection. The instance has 2 cores and 4 GiB. The CPU limit keeps
// half of the cores, and the memory limit keeps 20 % of the memory.
//
// At 9000 requests each second, the service needs 4.5 cores, and 1 core for each instance. Thus the
// share of one instance breaks the CPU limit above 1 / 4.5, and the service needs 5 instances. The
// memory of 200 000 connections breaks its limit above the share (3276.8 - 40) / 10 000, and needs 4.

const ROWS = 40;
const cost = costLaw("web/reply/cpu", 0.5, "{core}·ms/{request}", ROWS);
const memory = { ...memoryLaw(), replicates: rowsOf([40, 0.05], ROWS, 7) };
const cpuOf = cpuComposition("web/cpu", [{ law: cost.id, over: "each" }]);
const memoryOf: Composition = {
  ...cpuComposition("web/memory", [{ law: memory.id, over: "instance" }], "MiB"),
  measure: { id: "memory", unit: "MiB" },
};
const LIMITS: readonly Limit[] = [
  { id: "cpu", measure: "cpu", ceiling: { kind: "resource", resource: "cpu" }, headroom: 0.5 },
  { id: "memory", measure: "memory", ceiling: { kind: "resource", resource: "memory" }, headroom: 0.2 },
];
const MODEL: ScaleModel = { instance: sampleInstance(), limits: LIMITS, compositions: [cpuOf, memoryOf], catalog: { laws: [cost, memory] } };

const demandOf = (rate: number, connections: number): Demand => ({
  classes: [{ id: "read", rate: { value: rate, unit: "{request}/s" }, request: {} }],
  levels: { connections: { value: connections, unit: "{connection}" } },
});
const DEMAND = demandOf(9000, 200_000);
/** The share of one instance where the memory limit breaks, in the estimate. */
const MEMORY_SHARE = (4 * 1024 * 0.8 - 40) / (0.05 * 200_000);

/** This function gives the value of a result. It throws the problem of a result with none. */
const must = <T>(result: Result<T, ScaleProblem>): T => {
  if (result.tag === "err") throw new Error(`${result.error.code} at ${result.error.path}: ${result.error.message}`);
  return result.value;
};

describe("the scale rule", () => {
  it("gives the lowest count of instances that holds each limit, and the limit that binds", () => {
    const rule = must(scaleRule(MODEL, DEMAND));
    expect(rule).toMatchObject({ level: 0.95, most: 2 ** 20, count: { value: 5, interval: { low: 5, high: 5 } }, binding: "cpu" });
    expect(rule.limits.map(({ limit, count, binds, edge }) => ({ limit, count: count.value, binds, edge }))).toEqual([
      { limit: "cpu", count: 5, binds: 1, edge: false },
      { limit: "memory", count: Math.floor(1 / MEMORY_SHARE) + 1, binds: 0, edge: false },
    ]);
  });

  it("tells that a law reads a variable outside its range at the count", () => {
    const rule = must(scaleRule(MODEL, DEMAND));
    expect(rule.extrapolated).toBe(true);
    expect(rule.limits.map(({ limit, extrapolated }) => [limit, extrapolated])).toEqual([
      ["cpu", false],
      ["memory", true],
    ]);
  });

  it("gives the load of the next step: the highest load of the count", () => {
    const next = must(scaleRule(MODEL, DEMAND)).next;
    expect(next).toMatchObject({ count: 5, binding: "cpu" });
    expect(next?.factor.value).toBeCloseTo(5 / 4.5, 9);
    expect(next?.limits.map(({ limit }) => limit)).toEqual(["cpu", "memory"]);
    expect(next?.limits[1]?.factor.value).toBeCloseTo(5 * MEMORY_SHARE, 9);
  });

  it("gives one instance and no binding limit for a small load", () => {
    const rule = must(scaleRule(MODEL, demandOf(1, 100)));
    expect(rule).toMatchObject({ count: { value: 1, interval: { low: 1, high: 1 } }, binding: null });
    expect(rule.next).toMatchObject({ count: 1, binding: "memory" });
    expect(rule.next?.factor.value).toBeCloseTo((4 * 1024 * 0.8 - 40) / 5, 6);
  });

  it("does not divide a level that each instance holds whole", () => {
    const rule = must(scaleRule(MODEL, DEMAND, { whole: ["connections"] }));
    expect(rule).toMatchObject({ count: { value: null, interval: { low: null, high: null } }, binding: "memory", next: null });
    expect(rule.limits.map(({ limit, count }) => [limit, count.value])).toEqual([
      ["memory", null],
      ["cpu", 5],
    ]);
  });

  it("gives replicas no more reach: each replica does each request, and holds each level", () => {
    const whole = ["read", "connections"];
    // One instance holds 1 core at a headroom of 0.5, thus 2000 requests each second.
    const small = must(scaleRule(MODEL, demandOf(1000, 100), { whole }));
    expect(small).toMatchObject({ count: { value: 1 }, binding: null, next: { count: 1, binding: "cpu" } });
    expect(small.next?.factor.value).toBeCloseTo(2, 6);
    expect(must(countReach(MODEL, 3, demandOf(1000, 100), { whole })).factor.value).toBeCloseTo(2, 6);
    // No count of replicas holds a load past the reach of one: the step is a larger instance.
    expect(must(scaleRule(MODEL, DEMAND, { whole }))).toMatchObject({ count: { value: null }, binding: "cpu", next: null });
  });

  it("gives a null count past the largest count of the search", () => {
    const rule = must(scaleRule(MODEL, DEMAND, { most: 4 }));
    expect(rule).toMatchObject({ most: 4, count: { value: null }, binding: "cpu", next: null });
  });

  it("gives an interval from the doubt of the laws", () => {
    // At 8008 requests each second, the estimate needs 4.004 cores, thus 5 instances. The replicates of the cost change it by 2 %.
    const rule = must(scaleRule(MODEL, demandOf(8000 * 1.001, 100)));
    expect(rule.count.value).toBe(5);
    expect(rule.count.interval.low).toBeLessThanOrEqual(4);
    expect(rule.count.interval.high).toBe(5);
  });
});

describe("the share where a limit binds", () => {
  const sum = (limits: readonly { readonly binds: number }[]): number => limits.reduce((total, { binds }) => total + binds, 0);
  const cpuOnly: ScaleModel = { ...MODEL, limits: LIMITS.slice(0, 1) };

  it("is 1 for the only limit, also when one instance holds it in the replicates", () => {
    // At 1990 requests each second, one instance has a use of 0.995. The replicates of the cost change it by 2 %, thus only some break.
    const rule = must(scaleRule(cpuOnly, demandOf(1990, 100)));
    expect(rule).toMatchObject({ count: { value: 1 }, binding: null });
    expect(rule.limits.map(({ limit, binds }) => [limit, binds])).toEqual([["cpu", 1]]);
  });

  it("counts a replicate where one instance holds each limit for the limit with the largest use", () => {
    // One instance uses 0.05 of the CPU limit, and (40 + 0.05 * 40 000) / 3276.8 = 0.62 of the memory limit.
    const rule = must(scaleRule(MODEL, demandOf(100, 40_000)));
    expect(rule).toMatchObject({ count: { value: 1 }, binding: null });
    expect(Object.fromEntries(rule.limits.map(({ limit, binds }) => [limit, binds]))).toEqual({ cpu: 0, memory: 1 });
  });

  it("counts a replicate that no limit breaks at the end of the search of a reach", () => {
    // With 4 as the end of the search, 4 times the demand uses 0.2 of the CPU limit and 0.26 of the memory limit.
    const reach = must(countReach(MODEL, 1, demandOf(100, 4000), { most: 4 }));
    expect(reach.factor.value).toBeNull();
    expect(Object.fromEntries(reach.limits.map(({ limit, binds }) => [limit, binds]))).toEqual({ cpu: 0, memory: 1 });
  });

  it("adds to 1 over the limits at each demand", async () => {
    await fc.assert(
      fc.property(uniformDouble({ min: 1, max: 4000 }), uniformDouble({ min: 1, max: 80_000 }), (rate, connections) => {
        const rule = must(scaleRule(MODEL, demandOf(rate, connections), { steps: 16, most: 8 }));
        expect(sum(rule.limits)).toBeCloseTo(1, 12);
        if (rule.next !== null) expect(sum(rule.next.limits)).toBeCloseTo(1, 12);
      }),
      { numRuns: 25 },
    );
  });
});

describe("the reach of a count", () => {
  it("gives the first factor of the demand where a limit breaks", () => {
    const reach = must(countReach(MODEL, 4, DEMAND));
    expect(reach).toMatchObject({ count: 4, level: 0.95, search: { low: 2 ** -20, high: 2 ** 20 }, binding: "cpu", extrapolated: true });
    expect(reach.factor.value).toBeCloseTo(4 / 4.5, 9);
    expect(reach.factor.interval.low).toBeLessThan(4 / 4.5);
    expect(reach.factor.interval.high).toBeGreaterThan(4 / 4.5);
    expect(reach.limits.map(({ limit, binds }) => [limit, binds])).toEqual([
      ["cpu", 1],
      ["memory", 0],
    ]);
  });

  it("holds the whole level at each factor of the demand", () => {
    const reach = must(countReach(MODEL, 4, demandOf(9000, 2000), { whole: ["connections"] }));
    // The memory of one instance is 40 + 0.05 * 2000 * f, and the memory limit is 3276.8 MiB.
    expect(reach.limits.find(({ limit }) => limit === "memory")?.factor.value).toBeCloseTo((4 * 1024 * 0.8 - 40) / 100, 6);
  });

  it("agrees with the scale rule: the count holds the load, and one less instance does not", async () => {
    await fc.assert(
      fc.property(uniformDouble({ min: 0.05, max: 40 }), (factor) => {
        const demand = must(scaleDemand(DEMAND, factor));
        const rule = must(scaleRule(MODEL, demand, { steps: 32 }));
        const count = rule.count.value;
        if (count === null) return;
        // The reach `next` is the reach of the count, with the same options.
        expect(rule.next?.factor.value).toBeGreaterThan(1);
        if (count > 1) expect(must(countReach(MODEL, count - 1, demand, { steps: 32 })).factor.value).toBeLessThanOrEqual(1);
      }),
      { numRuns: 8, seed: 6 },
    );
  }, 120_000);
});

/**
 * This function compares two values of a query. A number agrees with a relative difference of 1e-9 at most, because the
 * bisections of two searches end at different floats. Each other value must be equal.
 */
const agree = (a: unknown, b: unknown, path = "value"): void => {
  if (typeof a === "number" && typeof b === "number") {
    if (a === b || Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b))) return;
    throw new Error(`${path}: ${a} and ${b} do not agree.`);
  }
  if (typeof a === "object" && a !== null && typeof b === "object" && b !== null) {
    expect(Object.keys(a).sort(), path).toEqual(Object.keys(b).sort());
    for (const [key, value] of Object.entries(a)) agree(value, (b as Record<string, unknown>)[key], `${path}.${key}`);
    return;
  }
  expect(a, path).toEqual(b);
};

describe("the scale ladder", () => {
  const RANGE = { low: 0.01, high: 100 };
  const ladder = must(scaleLadder(MODEL, DEMAND, RANGE, { steps: 32 }));

  it("gives the first load on one instance where each row of each limit breaks", () => {
    expect(ladder).toMatchObject({ level: 0.95, most: 2 ** 20, range: RANGE, search: { low: 0.01 / 2 ** 20, high: 100 * 2 ** 20 } });
    expect(ladder.limits.map(({ limit, rows }) => [limit, rows.length])).toEqual([
      ["cpu", ROWS + 1],
      ["memory", ROWS + 1],
    ]);
    expect(ladder.limits[0]?.rows[0]).toBeCloseTo(1 / 4.5, 9);
    expect(ladder.limits[1]?.rows[0]).toBeCloseTo(MEMORY_SHARE, 9);
  });

  it("agrees with the scale rule and the reach of a count at each factor of its range", async () => {
    await fc.assert(
      fc.property(uniformDouble({ min: 0.01, max: 100 }), fc.integer({ min: 1, max: 600 }), (factor, count) => {
        const demand = must(scaleDemand(DEMAND, factor));
        agree(must(ladder.ruleAt(factor)), must(scaleRule(MODEL, demand, { steps: 32 })), "rule");
        agree(must(ladder.reachAt(count, factor)), must(countReach(MODEL, count, demand, { steps: 32 })), "reach");
      }),
      { numRuns: 12, seed: 11 },
    );
  }, 120_000);

  describe("with a level or a class that does not divide", () => {
    // Each instance keeps the whole level of 2000 connections, thus its memory grows with the load and not with the share.
    const HELD = demandOf(9000, 2000);
    const wholes: readonly (readonly string[])[] = [["connections"], ["read"], ["read", "connections"]];

    it("agrees with the scale rule and the reach of a count at each factor of its range", async () => {
      for (const whole of wholes) {
        const options = { steps: 32, most: 64, whole };
        const held = must(scaleLadder(MODEL, HELD, RANGE, options));
        await fc.assert(
          fc.property(uniformDouble({ min: 0.01, max: 100 }), fc.integer({ min: 1, max: 6 }), (factor, count) => {
            const demand = must(scaleDemand(HELD, factor));
            agree(must(held.ruleAt(factor)), must(scaleRule(MODEL, demand, options)), `rule of ${whole.join()}`);
            agree(must(held.reachAt(count, factor)), must(countReach(MODEL, count, demand, options)), `reach of ${whole.join()}`);
          }),
          { numRuns: 6, seed: 12 },
        );
      }
    }, 120_000);

    it("gives no count at a load where the whole level alone breaks a limit", () => {
      const small = demandOf(900, 2000);
      const options = { steps: 32, most: 64, whole: ["connections"] };
      const held = must(scaleLadder(MODEL, small, RANGE, options));
      // The memory of one instance is 40 + 100 f, and the limit is 3276.8 MiB. Thus no count holds a factor above 32.4.
      const edge = (4 * 1024 * 0.8 - 40) / 100;
      expect(must(held.ruleAt(edge * 0.9)).count.value).not.toBeNull();
      const past = must(held.ruleAt(edge * 1.1));
      expect(past).toMatchObject({ count: { value: null }, binding: "memory" });
      agree(past, must(scaleRule(MODEL, must(scaleDemand(small, edge * 1.1)), options)));
      expect(held.limits[1]?.rows[0]).toBeCloseTo(edge, 6);
    });

    it("keeps the search of a count: a second reach does not read the laws again for its rows", () => {
      let reads = 0;
      const counted = { ...memory, get replicates() {
        reads += 1;
        return rowsOf([40, 0.05], ROWS, 7);
      } };
      const model: ScaleModel = { ...MODEL, catalog: { laws: [cost, counted] } };
      const held = must(scaleLadder(model, HELD, RANGE, { steps: 32, most: 64, whole: ["connections"] }));
      const readsOf = (run: () => unknown): number => {
        const before = reads;
        run();
        return reads - before;
      };
      const start = readsOf(() => must(held.reachAt(3, 1)));
      const next = readsOf(() => must(held.reachAt(3, 1.5)));
      expect(start).toBeGreaterThan(100);
      expect(next).toBeLessThan(start / 10);
    });
  });

  it("agrees with the scale rule past the largest count of the search", () => {
    const small = must(scaleLadder(MODEL, DEMAND, RANGE, { most: 4, steps: 32 }));
    agree(must(small.ruleAt(1)), must(scaleRule(MODEL, DEMAND, { most: 4, steps: 32 })), "rule");
    expect(must(small.ruleAt(1)).count.value).toBeNull();
  });

  it("gives a problem for a whole level that the demand does not have, a range that is not correct, a factor outside the range and a bad count", () => {
    const codeOf = (result: Result<unknown, ScaleProblem>): string => (result.tag === "err" ? `${result.error.code} at ${result.error.path}` : "no problem");
    expect(codeOf(scaleLadder(MODEL, DEMAND, RANGE, { whole: ["heap"] }))).toBe("variable at whole");
    expect(codeOf(scaleLadder(MODEL, DEMAND, { low: 0, high: 1 }))).toBe("factor at range");
    expect(codeOf(scaleLadder(MODEL, DEMAND, { low: 2, high: 1 }))).toBe("factor at range");
    expect(codeOf(ladder.ruleAt(200))).toBe("factor at factor");
    expect(codeOf(ladder.reachAt(0, 1))).toBe("factor at count");
    expect(codeOf(ladder.reachAt(2, 0.001))).toBe("factor at factor");
  });
});

describe("the problems of a scale query", () => {
  const problemOf = (result: Result<unknown, ScaleProblem>): Pick<ScaleProblem, "code" | "path"> => {
    if (result.tag === "ok") throw new Error("The query has no problem.");
    return { code: result.error.code, path: result.error.path };
  };
  const cases: readonly [string, () => Result<unknown, ScaleProblem>, string, string][] = [
    ["a largest count below 2", () => scaleRule(MODEL, DEMAND, { most: 1 }), "factor", "most"],
    ["a largest count that is not whole", () => scaleRule(MODEL, DEMAND, { most: 2.5 }), "factor", "most"],
    ["a demand that is not correct", () => scaleRule(MODEL, demandOf(-1, 100)), "rate", "demand.classes[0].rate"],
    ["a whole level that the demand does not have", () => scaleRule(MODEL, DEMAND, { whole: ["heap"] }), "variable", "whole"],
    ["a model with no limit", () => scaleRule({ ...MODEL, limits: [] }, DEMAND), "measure", "limits"],
    ["two limits with one id", () => scaleRule({ ...MODEL, limits: [LIMITS[0] as Limit, { ...(LIMITS[1] as Limit), id: "cpu" }] }, DEMAND), "id", "limits"],
    ["two compositions of one measure", () => scaleRule({ ...MODEL, compositions: [cpuOf, { ...cpuOf, id: "web/cpu2" }] }, DEMAND), "measure", "compositions[1].measure.id"],
    ["a limit with no composition", () => scaleRule({ ...MODEL, compositions: [cpuOf] }, DEMAND), "measure", "limits[1].measure"],
    ["a limit with a bad headroom", () => scaleRule({ ...MODEL, limits: [{ ...(LIMITS[0] as Limit), headroom: 1.5 }] }, DEMAND), "headroom", "limits[0].headroom"],
    [
      "an instance with no resource for a limit",
      () => scaleRule({ ...MODEL, instance: { resources: { cpu: { value: 2, unit: "{core}" } } } }, DEMAND),
      "resource",
      "instance.resources.memory",
    ],
    [
      "a composition in a unit that does not convert to the ceiling",
      () => scaleRule({ ...MODEL, limits: [{ ...(LIMITS[1] as Limit), ceiling: { kind: "resource", resource: "cpu" } }] }, DEMAND),
      "unit",
      "compositions[1].measure.unit",
    ],
    ["a law that the catalog does not have", () => scaleRule({ ...MODEL, catalog: { laws: [memory] } }, DEMAND), "law", "compositions[0].terms[0].law"],
    [
      "a law with too few replicates for the level",
      () => scaleRule({ ...MODEL, catalog: { laws: [{ ...cost, replicates: rowsOf([0.5], 10) }, memory] } }, DEMAND),
      "level",
      "catalog.laws.web/reply/cpu.replicates",
    ],
    [
      "a level of the demand that a law needs",
      () => scaleRule(MODEL, { ...DEMAND, levels: {} }),
      "variable",
      "compositions[1].terms[0].instance.connections",
    ],
    ["a count of 0", () => countReach(MODEL, 0, DEMAND), "factor", "count"],
    ["a count that is not whole", () => countReach(MODEL, 1.5, DEMAND), "factor", "count"],
    ["a grid with too few steps", () => countReach(MODEL, 2, DEMAND, { steps: 1 }), "knee", "steps"],
  ];

  it.each(cases)("gives a problem for %s", (_, query, code, path) => {
    expect(problemOf(query())).toEqual({ code, path });
  });
});
