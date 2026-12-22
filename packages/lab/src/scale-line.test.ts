import { readdirSync } from "node:fs";
import { join } from "node:path";
import { COMPOSITION_FORMAT, INSTANCE_FORMAT, LAW_FORMAT, LIMITS_FORMAT, catalogForm, formOf, type Composition, type InstanceType, type Law, type LimitSet } from "@mark1russell7/capacity";
import { describe, expect, it } from "vitest";
import { expectedScaleLine, isScaleLine, scaleLineOf, scaleLineSpecOf, type ScaleLineSpec } from "./scale-line.ts";
import { LIMITS_FOLDER, LINE_SUFFIX, START_LINE_FORMAT } from "./start-line.ts";

// The model of the tests. The memory of one copy is 100 MB, and 1 MB for each person. Its CPU is 0.001 core for each person.
// The rows of the laws change the slope by 4 % or less. The laws end at 500 persons.

/** This function gives a law of a measure over the persons: `base + slope * persons`. */
const lawOf = (measure: string, unit: string, base: number, slope: number): Law => ({
  format: LAW_FORMAT,
  id: `shop/persons/${measure}`,
  title: `The ${measure} of a shop`,
  subject: "shop",
  measure: { id: measure, unit },
  variables: [{ id: "persons", unit: "{person}", min: 0, max: 500, scale: "linear" }],
  conditions: {},
  form: formOf(catalogForm("linear")!, { variable: "persons" }),
  constants: [
    { id: "base", value: base },
    { id: "slope", value: slope },
  ],
  replicates: Array.from({ length: 41 }, (_, row) => [base, slope * (1 + (row - 20) / 500)]),
  fit: { method: "least-squares", residual: "absolute", residuals: Array.from({ length: 41 }, () => 0), losers: [] },
  evidence: { runs: [] },
  noise: { floor: 0, cpu: "a CPU", runs: [] },
});

const compositionOf = (measure: string, unit: string): Composition => ({
  format: COMPOSITION_FORMAT,
  id: `shop/a-cpu/${measure}`,
  title: `The ${measure} of a shop`,
  subject: "shop",
  measure: { id: measure, unit },
  terms: [{ law: `shop/persons/${measure}`, over: "instance" }],
});

const instanceOf = (id: string, cores: number, memory: number): InstanceType => ({
  format: INSTANCE_FORMAT,
  id,
  title: id,
  resources: { cpu: { value: cores, unit: "{core}" }, memory: { value: memory, unit: "MB" }, heap: { value: 512, unit: "MB" } },
});

const LIMITS: LimitSet = {
  format: LIMITS_FORMAT,
  id: "shop",
  title: "The limits of a shop",
  limits: [
    { id: "cpu", measure: "cpu", ceiling: { kind: "resource", resource: "cpu" }, headroom: 0 },
    { id: "memory", measure: "memory", ceiling: { kind: "resource", resource: "memory" }, headroom: 0.2 },
  ],
};
const PARTS = {
  instances: [instanceOf("large", 2, 2000), instanceOf("small", 2, 500), instanceOf("slow", 0.1, 1000)],
  limits: [LIMITS],
  catalog: { laws: [lawOf("memory", "MB", 100, 1), lawOf("cpu", "{core}", 0, 0.001)], compositions: [compositionOf("memory", "MB"), compositionOf("cpu", "{core}")] },
};
const SPEC: ScaleLineSpec = {
  format: START_LINE_FORMAT,
  id: "shop",
  title: "The scale line of a shop",
  instances: ["large", "small", "slow"],
  compositions: "shop/a-cpu",
  limits: "shop",
  given: {},
  variables: [{ id: "persons", unit: "{person}" }],
};

describe("the scale line of the laws", () => {
  const line = scaleLineOf(SPEC, PARTS);
  const holdOf = (instance: string) => line.points.find((each) => each.instance === instance)!.holds["persons"]!;

  it("gives one point for each instance, in the order of the memory, with its CPU, its memory and its heap limit", () => {
    expect(line).toMatchObject({ ...SPEC, unit: "B" });
    expect(line.points.map((each) => [each.instance, each.cpu, each.memory, each.heap])).toEqual([
      ["small", 2, 500_000_000, 512_000_000],
      ["slow", 0.1, 1_000_000_000, 512_000_000],
      ["large", 2, 2_000_000_000, 512_000_000],
    ]);
  });

  it("holds the low end of the interval, and names the limit that binds first", () => {
    // The small instance has 400 MB below its headroom. Thus the estimate is 300 persons, and the largest slope gives 288.
    const small = holdOf("small");
    expect(small).toMatchObject({ binding: "memory", end: 500, extrapolated: false });
    expect(small.estimate).toBeGreaterThanOrEqual(299);
    expect(small.estimate).toBeLessThanOrEqual(300);
    expect(small.hold).toBe(small.low);
    expect(small.hold).toBeGreaterThanOrEqual(288);
    expect(small.hold).toBeLessThan(296);
    // 0.1 core is 100 persons, before the memory binds.
    expect(holdOf("slow")).toMatchObject({ binding: "cpu", extrapolated: false });
  });

  it("does not hold more than the end of the laws", () => {
    // The large instance has a reach of 1500 persons, and the laws end at 500.
    const large = holdOf("large");
    expect(large).toMatchObject({ hold: 500, end: 500, extrapolated: true });
    expect(large.low).toBeGreaterThan(1400);
  });

  it("refuses an instance, a limit set and a variable that are not there", () => {
    expect(() => scaleLineOf({ ...SPEC, instances: ["none"] }, PARTS)).toThrow('names the instance "none"');
    expect(() => scaleLineOf({ ...SPEC, limits: "none" }, PARTS)).toThrow('names the limit set "none"');
    expect(() => scaleLineOf({ ...SPEC, variables: [{ id: "feeds", unit: "{feed}" }] }, PARTS)).toThrow('No law of the compositions reads the variable "feeds"');
  });

  it("gives the spec of a line with no point", () => {
    expect(scaleLineSpecOf(line)).toEqual(SPEC);
  });
});

/** One reach of alerts takes approximately 7 s, and the file has 6. */
const LINE_TIME = 300_000;

describe("the scale line files of the package capacity", () => {
  const files = readdirSync(LIMITS_FOLDER)
    .filter((name) => name.endsWith(LINE_SUFFIX))
    .filter((name) => isScaleLine(join(LIMITS_FOLDER, name)));

  it("has the scale line of alerts", () => {
    expect(files).toContain(`alerts-scale${LINE_SUFFIX}`);
  });

  it.each(files)("%s is the line of its laws, its compositions and its limits", (name) => {
    const { read, expected } = expectedScaleLine(join(LIMITS_FOLDER, name));
    expect(`${read.id}${LINE_SUFFIX}`, "The name of a line file is its id.").toBe(name);
    // A difference tells that a law, a composition, an instance or a limit changed. Write the file again with `node src/start-line.main.ts line`.
    expect(read).toEqual(expected);
  }, LINE_TIME);
});
