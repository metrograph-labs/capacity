import { uniformDouble } from "@mark1russell7/rigor-testkit/arbitrary";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { costLaw, cpuComposition, memoryLaw, rowsOf } from "./composition.fixture.ts";
import type { Composition } from "./composition.ts";
import { sampleInstance } from "./instance.fixture.ts";
import type { Limit } from "./instance.ts";
import { limitUse } from "./limit.ts";
import { scaleRule } from "./scale.ts";
import { checkScalePolicy, scalePolicy, type ScalePolicy, type ScalePolicyModel, type ScalePolicyOptions } from "./scale-policy.ts";
import { readScalePolicy } from "./schema.ts";
import type { Demand } from "./workload.ts";

// The model of the tests. One request costs 0.5 core·ms, and an instance holds 1 of its 2 cores. The memory of an instance is
// 40 MiB + 0.05 MiB for each connection, and it holds 3276.8 MiB. The rows of each law change it by 2 % or less.

const ROWS = 40;
const cost = costLaw("web/reply/cpu", 0.5, "{core}·ms/{request}", ROWS);
const memory = { ...memoryLaw(), replicates: rowsOf([40, 0.05], ROWS, 7) };
const memoryOf: Composition = { ...cpuComposition("web/memory", [{ law: memory.id, over: "instance" }], "MiB"), measure: { id: "memory", unit: "MiB" } };
const LIMITS: readonly Limit[] = [
  { id: "memory-limit", measure: "memory", ceiling: { kind: "resource", resource: "memory" }, headroom: 0.2 },
  { id: "cpu-limit", measure: "cpu", ceiling: { kind: "resource", resource: "cpu" }, headroom: 0.5 },
];
const MODEL: ScalePolicyModel = {
  instance: sampleInstance(),
  limits: LIMITS,
  compositions: [cpuComposition("web/cpu", [{ law: cost.id, over: "each" }]), memoryOf],
  catalog: { laws: [cost, memory] },
};
const NAME = { id: "web", title: "The scale rule of a web service", source: { limits: "web", compositions: "web" } };

const demandOf = (rate: number, connections: number): Demand => ({
  classes: [{ id: "read", rate: { value: rate, unit: "{request}/s" }, request: {} }],
  levels: { connections: { value: connections, unit: "{connection}" } },
});

/** This function gives the policy between two loads. It throws the problem of a policy with one. */
const policyOf = (low: Demand, high: Demand, options: ScalePolicyOptions = {}): ScalePolicy => {
  const policy = scalePolicy(NAME, MODEL, { low, high }, options);
  if (policy.tag === "err") throw new Error(`${policy.error.path}: ${policy.error.message}`);
  return policy.value;
};

describe("the scale policy", () => {
  it("gives the size of an instance, the lowest and the highest count, and the metric that adds an instance", () => {
    // 9000 requests each second need 4.5 cores, thus 5 instances. The memory of 200 connections stays in one instance.
    const policy = policyOf(demandOf(100, 200), demandOf(9000, 200));
    expect(policy).toMatchObject({ format: "capacity-scale/1", ...NAME, instance: { id: "container/small", resources: MODEL.instance.resources }, count: { low: 1, high: 5 }, extrapolated: false });
    expect(policy.steps).toEqual([{ limit: "cpu-limit", metric: "cpu", threshold: { value: 1, unit: "{core}" }, share: 0.5 }]);
  });

  it("gives a step for each limit that needs more than the lowest count, the limit with the most instances first", () => {
    const policy = policyOf(demandOf(100, 200), demandOf(9000, 200_000));
    expect(policy.count.high).toBe(5);
    expect(policy.steps.map((step) => [step.limit, step.metric, step.share])).toEqual([
      ["cpu-limit", "cpu", 0.5],
      ["memory-limit", "memory", 0.8],
    ]);
    // The law of the memory ends at 1000 connections.
    expect(policy.extrapolated).toBe(true);
  });

  it("gives the high end of the interval of the count, and not the estimate", () => {
    // 7990 requests each second need 3.995 cores in the estimate, and more than 4 in some rows.
    const high = demandOf(7990, 100);
    const rule = scaleRule(MODEL, high);
    expect(rule).toMatchObject({ tag: "ok", value: { count: { value: 4, interval: { high: 5 } } } });
    expect(policyOf(demandOf(10, 100), high).count.high).toBe(5);
  });

  it("holds the smallest count of the owner, and gives no step for one count", () => {
    const load = demandOf(100, 200);
    expect(policyOf(load, load, { least: 2 })).toMatchObject({ count: { low: 2, high: 2 }, steps: [], least: 2 });
    expect(policyOf(load, demandOf(9000, 200), { least: 3 })).toMatchObject({ count: { low: 3, high: 5 }, steps: [{ metric: "cpu" }] });
  });

  it("refuses a load that no count holds: the next step is a larger instance", () => {
    const policy = scalePolicy(NAME, MODEL, { low: demandOf(100, 200), high: demandOf(9000, 200) }, { whole: ["read"] });
    expect(policy).toMatchObject({ tag: "err", error: { code: "factor", path: "loads.high" } });
    expect(policy.tag === "err" && policy.error.message).toContain("A larger instance is the next step.");
  });

  it("refuses loads in the wrong order, a smallest count of 0 and a demand with a problem", () => {
    expect(scalePolicy(NAME, MODEL, { low: demandOf(9000, 200), high: demandOf(100, 200) })).toMatchObject({ tag: "err", error: { path: "loads" } });
    expect(scalePolicy(NAME, MODEL, { low: demandOf(1, 1), high: demandOf(1, 1) }, { least: 0 })).toMatchObject({ tag: "err", error: { path: "least" } });
    expect(scalePolicy(NAME, MODEL, { low: demandOf(1, 1), high: demandOf(-1, 1) })).toMatchObject({ tag: "err", error: { path: "loads.high.classes[0].rate" } });
  });

  it("adds instances until the count holds the load, when a scaler obeys the threshold", async () => {
    // A scaler with the target `threshold` starts `ceil(count * metric / threshold)` instances, as the horizontal autoscaler of Kubernetes.
    const policy = policyOf(demandOf(10, 10), demandOf(9000, 10));
    await fc.assert(
      fc.property(uniformDouble({ min: 10, max: 9000 }), (rate) => {
        const [step] = policy.steps;
        const cores = (rate * 0.5) / 1000;
        const count = Math.min(policy.count.high, Math.max(policy.count.low, Math.ceil(cores / step!.threshold.value)));
        const use = limitUse(LIMITS[1]!, MODEL.instance, { value: cores / count, unit: "{core}" });
        expect(use).toMatchObject({ tag: "ok", value: { holds: true } });
      }),
      { numRuns: 200 },
    );
  });
});

describe("the check of a scale policy", () => {
  const policy = policyOf(demandOf(100, 200), demandOf(9000, 200));

  it("accepts a policy through JSON, as infrastructure code reads it", () => {
    expect(readScalePolicy(JSON.parse(JSON.stringify(policy)))).toEqual({ tag: "ok", value: policy });
    expect(readScalePolicy({ ...policy, price: 1 })).toMatchObject({ tag: "err", error: [{ code: "shape" }] });
  });

  const step = policy.steps[0]!;
  it.each<[string, Partial<ScalePolicy>, string]>([
    ["a wrong format", { format: "capacity-scale/2" as "capacity-scale/1" }, "format"],
    ["a wrong id", { id: "The Web" }, "id"],
    ["an empty title", { title: " " }, "title"],
    ["an instance with no resource", { instance: { id: "small", resources: {} } }, "instance.resources"],
    ["a count that is not whole", { count: { low: 1.5, high: 5 } }, "count.low"],
    ["a count below the smallest count", { least: 2 }, "count.low"],
    ["counts in the wrong order", { count: { low: 6, high: 5 } }, "count"],
    ["two counts with no step", { steps: [] }, "steps"],
    ["one count with a step", { count: { low: 5, high: 5 } }, "steps"],
    ["two steps with one limit", { steps: [step, step] }, "steps"],
    ["a step with a wrong metric", { steps: [{ ...step, metric: "The CPU" }] }, "steps[0]"],
    ["a threshold of 0", { steps: [{ ...step, threshold: { value: 0, unit: "{core}" } }] }, "steps[0].threshold"],
    ["a share above 1", { steps: [{ ...step, share: 1.2 }] }, "steps[0].share"],
    ["a load with a problem", { loads: { low: demandOf(-1, 1), high: demandOf(1, 1) } }, "loads.low.classes[0].rate"],
  ])("refuses %s", (_, change, path) => {
    expect(checkScalePolicy({ ...policy, ...change }).map((each) => each.path)).toEqual([path]);
  });
});
