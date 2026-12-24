import type { Result } from "@mark1russell7/optional";
import { describe, expect, it } from "vitest";
import { checkLaw } from "./check.ts";
import { MEASURED_CPU, cpuFactor, moveLaw } from "./factor.ts";
import type { Law, LawProblem } from "./law.ts";
import { sampleLaw, samplePoints, wave } from "./sample.fixture.ts";
import { lawValue } from "./value.ts";

const must = <T>(result: Result<T, LawProblem>): T => {
  if (result.tag === "err") throw new Error(`${result.error.code} at ${result.error.path}: ${result.error.message}`);
  return result.value;
};

const SLOW = "Intel(R) Xeon(R) Platinum 8370C CPU @ 2.80GHz";

/** This function gives the sample law on a machine where each cost is `by` times higher. Its replicates are not the replicates of the sample law. */
const onSlow = (by: number, slopeBy = by): Law => {
  const law = sampleLaw();
  const scales = [by, slopeBy, by, 1];
  const constants = law.constants.map((constant, index) => ({ ...constant, value: constant.value * scales[index]! }));
  return {
    ...law,
    conditions: { ...law.conditions, "cpu.model": SLOW },
    constants,
    replicates: law.replicates.map((_, row) => constants.map(({ value }, column) => value * (1 + 0.02 * wave(row + 31, column + 5)))),
  };
};

const valueAt = (law: Law, rate: number) => must(lawValue(law, { rate }));

describe("the CPU factor", () => {
  it("gives the factor between two machines, with an interval that holds it and one shape for each load", () => {
    const factor = must(cpuFactor(sampleLaw(), onSlow(1.6)));
    expect(factor).toMatchObject({ from: "AMD EPYC 7763", to: SLOW, level: 0.95 });
    expect(factor.factor).toBeCloseTo(1.6, 10);
    expect(factor.interval.low).toBeLessThan(1.6);
    expect(factor.interval.high).toBeGreaterThan(1.6);
    expect(factor.interval.low).toBeGreaterThan(1.5);
    expect(factor.shape.low).toBeCloseTo(1, 10);
    expect(factor.shape.high).toBeCloseTo(1, 10);
  });

  it("is the inverse in the other direction", () => {
    const there = must(cpuFactor(sampleLaw(), onSlow(1.6)));
    const back = must(cpuFactor(onSlow(1.6), sampleLaw()));
    expect(there.factor * back.factor).toBeCloseTo(1, 10);
  });

  it("tells in its shape that the ratio changes with the load", () => {
    const { shape } = must(cpuFactor(sampleLaw(), onSlow(1.6, 3.2)));
    expect(shape.low).toBeLessThan(0.99);
    expect(shape.high).toBeGreaterThan(1.05);
  });

  it("reads only the range that the two laws share", () => {
    const short = { ...onSlow(1.6, 3.2), variables: [{ ...sampleLaw().variables[0]!, min: 100, max: 200 }] };
    const all = must(cpuFactor(sampleLaw(), onSlow(1.6, 3.2)));
    expect(must(cpuFactor(sampleLaw(), short)).factor).toBeLessThan(all.factor);
  });

  it("gives a problem for two laws that differ in more than the CPU model", () => {
    const slow = onSlow(1.6);
    const other = (change: Partial<Law>): Result<unknown, LawProblem> => cpuFactor(sampleLaw(), { ...slow, ...change });
    expect(cpuFactor(sampleLaw(), sampleLaw())).toMatchObject({ error: { code: "condition", path: "conditions.cpu.model" } });
    expect(other({ conditions: { ...slow.conditions, node: "26.0.0" } })).toMatchObject({ error: { code: "condition", message: expect.stringContaining("differ in node too") } });
    expect(other({ conditions: { ...slow.conditions, "cpu.limit": { value: 2, unit: "{core}" } } })).toMatchObject({ error: { message: expect.stringContaining("cpu.limit") } });
    expect(other({ subject: "other" })).toMatchObject({ error: { path: "subject" } });
    expect(other({ measure: { id: "memory", unit: "B" } })).toMatchObject({ error: { code: "unit" } });
    expect(other({ variables: [{ ...slow.variables[0]!, min: 5000, max: 9000 }] })).toMatchObject({ error: { code: "range" } });
    expect(other({ variables: [{ ...slow.variables[0]!, id: "age" }] })).toMatchObject({ error: { code: "shape" } });
    expect(other({ constants: slow.constants.map((constant) => ({ ...constant, value: -constant.value })) })).toMatchObject({ error: { code: "value" } });
  });
});

describe("a moved law", () => {
  const factor = must(cpuFactor(sampleLaw(), onSlow(1.6)));

  it("has the value of the other machine at each load, and passes the check of a law", () => {
    const measured = { ...sampleLaw(), points: samplePoints(), bounds: samplePoints().slice(0, 1) };
    const moved = must(moveLaw(measured, factor, "node-http/reply/xeon-8370c/cpu"));
    expect(checkLaw(moved)).toEqual([]);
    expect(moved.conditions).toMatchObject({ "cpu.model": SLOW, [MEASURED_CPU]: "AMD EPYC 7763" });
    expect(moved.points).toBeUndefined();
    expect(moved.bounds).toBeUndefined();
    for (const rate of [100, 700, 2500, 4000]) expect(valueAt(moved, rate).value).toBeCloseTo(valueAt(onSlow(1.6), rate).value, 10);
  });

  it("holds the uncertainty of the factor in its interval", () => {
    const wide = { ...factor, replicates: factor.replicates.map((value, row) => value * (1 + 0.2 * wave(row, 11))) };
    const width = (law: Law): number => valueAt(law, 700).interval.high - valueAt(law, 700).interval.low;
    expect(width(must(moveLaw(sampleLaw(), wide, "a/b/c")))).toBeGreaterThan(3 * width(must(moveLaw(sampleLaw(), factor, "a/b/c"))));
  });

  it("scales the noise floor and the absolute residuals, and keeps the relative residuals", () => {
    const law = sampleLaw();
    const absolute = { ...law, fit: { ...law.fit, residual: "absolute" as const } };
    expect(must(moveLaw(law, factor, "a/b/c")).fit.residuals).toEqual(law.fit.residuals);
    expect(must(moveLaw(absolute, factor, "a/b/c")).fit.residuals[3]).toBeCloseTo(1.6 * law.fit.residuals[3]!, 10);
    expect(must(moveLaw(law, factor, "a/b/c")).noise.floor).toBeCloseTo(1.6 * law.noise.floor, 10);
  });

  it("gives a problem for a law of another machine and for a law that is moved already", () => {
    expect(moveLaw(onSlow(1.6), factor, "a/b/c")).toMatchObject({ error: { code: "condition", path: "conditions.cpu.model" } });
    const twice = { ...must(moveLaw(sampleLaw(), factor, "a/b/c")), conditions: { ...sampleLaw().conditions, [MEASURED_CPU]: "x" } };
    expect(moveLaw(twice, factor, "a/b/c")).toMatchObject({ error: { message: expect.stringContaining("moved already") } });
    const net = { ...sampleLaw(), idle: { load: "a", cpu: "b", bases: 1, runs: 1, measures: {} } } as unknown as Law;
    expect(moveLaw(net, factor, "a/b/c")).toMatchObject({ error: { code: "idle" } });
  });
});
