import type { Result } from "@mark1russell7/optional";
import { describe, expect, it } from "vitest";
import { costLaw, cpuComposition, memoryLaw } from "./composition.fixture.ts";
import { checkComposition, compositionValue, flatPartsOf, preparedOf, rowValuesOf, type Catalog, type Composition, type CompositionProblem } from "./composition.ts";
import { sampleInstance } from "./instance.fixture.ts";
import type { Law } from "./law.ts";
import { scaleRule } from "./scale.ts";
import { compositionSchema, readComposition } from "./schema.ts";
import type { Demand } from "./workload.ts";

const MEBI = 2 ** 20;

/** This function gives a law net of an idle base with these measures. */
const netLaw = (law: Law, measures: NonNullable<Law["idle"]>["measures"]): Law => ({
  ...law,
  conditions: { ...law.conditions, idle: "net" },
  idle: { load: "{}", cpu: "Intel(R) Xeon(R) 6975P-C", bases: 5, runs: 15, measures },
});

const cost = netLaw(costLaw("bare/cost", 0.1), { "cpu.rate": { value: 0.02, unit: "{core}" }, "memory.own": { value: 60 * MEBI, unit: "B" } });
const runner = netLaw(costLaw("runner/cost", 0.05), { "cpu.rate": { value: 0.05, unit: "{core}" } });
const memory = netLaw(memoryLaw(), { "memory.own.high": { value: 60 * MEBI, unit: "B" } });

const bare = cpuComposition("bare/cpu", [
  { law: cost.id, over: "each" },
  { law: cost.id, over: "instance", idle: "cpu.rate" },
]);
/** The runner has its own idle base. Thus it adds that base and takes the base of the bare server off. */
const service = cpuComposition("runner/cpu", [
  { composition: "bare/cpu" },
  { law: runner.id, over: "each" },
  { law: runner.id, over: "instance", idle: "cpu.rate" },
  { law: cost.id, over: "instance", idle: "cpu.rate", factor: -1 },
]);
const catalog: Catalog = { laws: [cost, runner, memory], compositions: [bare, service] };

const at = (...rates: readonly number[]): Demand => ({
  classes: rates.map((rate, index) => ({ id: `c${index}`, rate: { value: rate, unit: "{request}/s" }, request: {} })),
  levels: { connections: { value: 100, unit: "{connection}" } },
});

const must = <T, E extends { code: string; path: string; message: string }>(result: Result<T, E>): T => {
  if (result.tag === "err") throw new Error(`${result.error.code} at ${result.error.path}: ${result.error.message}`);
  return result.value;
};
const problemOf = (composition: Composition): CompositionProblem => {
  const result = compositionValue(composition, catalog, at(100));
  if (result.tag === "ok") throw new Error("The result has a value.");
  return result.error;
};

describe("a term with an idle measure", () => {
  it("adds the idle base one time for an instance, for each count of classes", () => {
    // 1000 requests each second at 0.1 ms use 0.1 core, and the idle instance uses 0.02 core.
    expect(must(compositionValue(bare, catalog, at(1000))).value).toBeCloseTo(0.12, 12);
    expect(must(compositionValue(bare, catalog, at(400, 300, 300))).value).toBeCloseTo(0.12, 12);
  });

  it("changes the unit of the idle measure to the unit of the composition", () => {
    const composition: Composition = {
      ...cpuComposition("bare/memory", [
        { law: memory.id, over: "instance" },
        { law: memory.id, over: "instance", idle: "memory.own.high" },
      ], "MiB"),
      measure: { id: "memory", unit: "MiB" },
    };
    expect(must(compositionValue(composition, catalog, at(1))).value).toBeCloseTo(40 + 0.05 * 100 + 60, 9);
  });

  it("gives a part with no doubt of its own, and names the measure", () => {
    const found = must(compositionValue(bare, catalog, at(1000)));
    const [net, idle] = found.parts;
    expect(net).not.toHaveProperty("idle");
    expect(idle).toMatchObject({ kind: "law", law: cost.id, class: null, base: false, idle: "cpu.rate", value: 0.02, interval: { low: 0.02, high: 0.02 }, run: { low: 0.02, high: 0.02 } });
    expect(found.interval.low - 0.02).toBeCloseTo(net!.interval.low, 12);
    expect(found.interval.high - 0.02).toBeCloseTo(net!.interval.high, 12);
  });

  it("changes the idle base of a layer to the idle base of the next layer", () => {
    // 0.15 core of requests and the 0.05 core of the idle runner. The 0.02 core of the bare server goes off.
    expect(must(compositionValue(service, catalog, at(1000))).value).toBeCloseTo(0.2, 12);
  });

  it("gives the same rows on the path of the scale query", () => {
    const prepared = must(preparedOf(service, catalog, 0.95));
    const rows = rowValuesOf(must(flatPartsOf(prepared, at(700, 300))), 0, prepared.rows);
    const found = must(compositionValue(service, catalog, at(700, 300)));
    expect(rows[0]).toBeCloseTo(found.value, 12);
    for (const [row, draw] of found.replicates.entries()) expect(rows[row + 1]).toBeCloseTo(draw, 12);
  });

  it("counts the idle base in each instance of the scale rule", () => {
    // The limit is 1 core. One instance holds (1 - 0.02) / 0.1 ms = 9800 requests each second. With the net values alone, it holds 10000.
    const model = { instance: sampleInstance(), limits: [{ id: "cpu", measure: "cpu", ceiling: { kind: "resource", resource: "cpu" }, headroom: 0.5 }], compositions: [bare], catalog } as const;
    const countOf = (rate: number): number | null => must(scaleRule(model, at(rate))).count.value;
    expect([9700, 9900, 19_500, 19_700].map(countOf)).toEqual([1, 2, 2, 3]);
  });
});

describe("the check of an idle measure", () => {
  it("refuses a composition of net values with no idle measure, because its value is too low", () => {
    const found = problemOf(cpuComposition("low/cpu", [{ law: cost.id, over: "each" }]));
    expect(found).toMatchObject({ code: "term", path: "terms[0]" });
    expect(found.message).toContain("cpu.rate");
    expect(problemOf(cpuComposition("low/nested", [{ composition: "bare/cpu" }, { law: runner.id, over: "each" }]))).toMatchObject({ code: "term", path: "terms[1]" });
  });

  it("accepts a change from a base point, because the idle base goes off in the change", () => {
    const change = cpuComposition("change/memory", [{ law: memory.id, over: "instance", base: { connections: { value: 0, unit: "{connection}" } } }], "MiB");
    expect(must(compositionValue(change, catalog, at(1))).value).toBeCloseTo(5, 9);
  });

  it("refuses a measure that the law does not have, and a law of gross values", () => {
    expect(problemOf(cpuComposition("a/cpu", [{ law: cost.id, over: "instance", idle: "cpu.time" }]))).toMatchObject({ code: "term", path: "terms[0].idle" });
    const gross = compositionValue(cpuComposition("a/cpu", [{ law: "gross/cost", over: "instance", idle: "cpu.rate" }]), { laws: [costLaw("gross/cost", 0.1)] }, at(1));
    expect(gross).toMatchObject({ tag: "err", error: { code: "term", path: "terms[0].idle" } });
  });

  it("refuses a measure in a unit that does not give the unit of the composition", () => {
    expect(problemOf(cpuComposition("a/cpu", [{ law: cost.id, over: "instance", idle: "memory.own" }]))).toMatchObject({ code: "unit", path: "terms[0].idle" });
    // The CPU of an idle instance is not a cost of each request.
    expect(problemOf(cpuComposition("a/cpu", [{ law: cost.id, over: "instance", idle: "cpu.rate" }], "{core}·{request}/s"))).toMatchObject({ code: "unit", path: "terms[0].idle" });
  });

  const broken: readonly [string, Record<string, unknown>, string][] = [
    ["an empty name", { over: "instance", idle: " " }, "terms[0].idle"],
    ["each class", { over: "each", idle: "cpu.rate" }, "terms[0].over"],
    ["a base", { over: "instance", idle: "cpu.rate", base: { connections: { value: 1, unit: "{connection}" } } }, "terms[0].base"],
  ];
  it.each(broken)("finds an idle measure with %s", (_, term, path) => {
    expect(checkComposition(cpuComposition("a/cpu", [{ law: cost.id, ...term } as Composition["terms"][number]]))).toContainEqual(expect.objectContaining({ code: "term", path }));
  });

  it("reads the field from a composition file", () => {
    expect(readComposition(JSON.parse(JSON.stringify(service)))).toEqual({ tag: "ok", value: service });
    expect(compositionSchema.safeParse({ ...bare, terms: [{ law: cost.id, over: "instance", idle: 1 }] }).success).toBe(false);
  });
});
