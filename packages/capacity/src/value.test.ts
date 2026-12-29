import { quantile } from "@mark1russell7/rigor-statistics";
import { app, lit, ref } from "@mark1russell7/vex";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Law } from "./law.ts";
import { fallingLaw, hinge, hingeOf, sampleLaw, wave } from "./sample.fixture.ts";
import { constantIntervals, edgeValuesOf, lawValue, type LawValue, type Range } from "./value.ts";

const valueOf = (law: Law, rate: number, level?: number): LawValue => {
  const result = lawValue(law, { rate }, level === undefined ? {} : { level });
  if (result.tag === "err") throw new Error(result.error.message);
  return result.value;
};

describe("lawValue", () => {
  it("gives the value of the program with the constants, below and above the knee", () => {
    const law = sampleLaw();
    expect(valueOf(law, 1000).value).toBeCloseTo(0.09, 12);
    expect(valueOf(law, 3000).value).toBeCloseTo(0.135, 12);
    expect(valueOf(law, 1000).unit).toBe("{core}·ms/{request}");
  });

  it("gives the interval of the values of the replicates, as plain arithmetic gives them", () => {
    const law = sampleLaw();
    for (const rate of [100, 1000, 3000, 4000]) {
      const spread = law.replicates.map(([c0, c1, c2, knee]) => hingeOf(c0 as number, c1 as number, c2 as number, knee as number, rate));
      const answer = valueOf(law, rate);
      expect(answer.interval.low).toBeCloseTo(quantile(spread, 0.025), 12);
      expect(answer.interval.high).toBeCloseTo(quantile(spread, 0.975), 12);
      expect(answer.interval.low).toBeLessThan(answer.value);
      expect(answer.interval.high).toBeGreaterThan(answer.value);
      expect(answer.level).toBe(0.95);
    }
  });

  it("holds the value in the interval at the knee, where the replicates are above the value", () => {
    // At the knee, a replicate with a lower knee adds cost and a replicate with a higher knee adds none.
    const law = sampleLaw();
    const spread = law.replicates.map(([c0, c1, c2, knee]) => hingeOf(c0 as number, c1 as number, c2 as number, knee as number, 2500));
    const answer = valueOf(law, 2500);
    expect(answer.value).toBeCloseTo(0.105, 12);
    expect(quantile(spread, 0.025)).toBeGreaterThan(answer.value);
    expect(answer.interval.low).toBe(answer.value);
    expect(answer.interval.high).toBeCloseTo(quantile(spread, 0.975), 12);
  });

  it("gives a wider interval for a higher level", () => {
    const law = sampleLaw();
    const narrow = valueOf(law, 3000, 0.8).interval;
    const wide = valueOf(law, 3000, 0.95).interval;
    expect(wide.low).toBeLessThan(narrow.low);
    expect(wide.high).toBeGreaterThan(narrow.high);
  });

  it("gives an interval of no width when each replicate is the estimate", () => {
    const law = sampleLaw();
    const exact: Law = { ...law, replicates: law.replicates.map(() => law.constants.map((constant) => constant.value)) };
    const answer = valueOf(exact, 3000);
    expect(answer.interval).toEqual({ low: answer.value, high: answer.value });
  });

  it("makes the range of a run wider by the relative residuals", () => {
    const law = sampleLaw();
    const answer = valueOf(law, 3000);
    const low = quantile(law.fit.residuals, 0.025);
    const high = quantile(law.fit.residuals, 0.975);
    expect(low).toBeLessThan(0);
    expect(high).toBeGreaterThan(0);
    expect(answer.run.low).toBeCloseTo(answer.interval.low * (1 + low), 12);
    expect(answer.run.high).toBeCloseTo(answer.interval.high * (1 + high), 12);
  });

  it("makes the range of a run wider by the absolute residuals", () => {
    const law = sampleLaw();
    const absolute: Law = { ...law, fit: { ...law.fit, residual: "absolute", residuals: law.fit.residuals.map((value) => value / 10) } };
    const answer = valueOf(absolute, 3000);
    expect(answer.run.low).toBeCloseTo(answer.interval.low + quantile(absolute.fit.residuals, 0.025), 12);
    expect(answer.run.high).toBeCloseTo(answer.interval.high + quantile(absolute.fit.residuals, 0.975), 12);
  });

  it("keeps the range of a run in order for a law with values below 0", () => {
    const law = sampleLaw();
    const below: Law = { ...law, form: { id: "hinge", program: app("subtract", hinge, lit(1)) } };
    const answer = valueOf(below, 1000);
    expect(answer.value).toBeCloseTo(-0.91, 12);
    expect(answer.run.low).toBeLessThan(answer.interval.low);
    expect(answer.run.high).toBeGreaterThan(answer.interval.high);
  });

  it("names each variable outside its range", () => {
    const law = sampleLaw();
    expect(valueOf(law, 100).outside).toEqual([]);
    expect(valueOf(law, 4000).outside).toEqual([]);
    expect(valueOf(law, 99).outside).toEqual(["rate"]);
    expect(valueOf(law, 5000).outside).toEqual(["rate"]);
  });

  it("gives the value of a law with no variable", () => {
    const law = sampleLaw();
    const constant: Law = {
      ...law,
      variables: [],
      form: { id: "constant", program: ref("c0") },
      constants: law.constants.slice(0, 1),
      replicates: law.replicates.map((row) => row.slice(0, 1)),
    };
    const answer = lawValue(constant, {});
    expect(answer).toMatchObject({ tag: "ok", value: { value: 0.08, outside: [] } });
  });

  it("gives a problem for a point that the law cannot read", () => {
    const law = sampleLaw();
    expect(lawValue(law, {})).toMatchObject({ tag: "err", error: { code: "point", path: "rate" } });
    expect(lawValue(law, { rate: Number.NaN })).toMatchObject({ tag: "err", error: { code: "point", path: "rate" } });
    expect(lawValue(law, { rate: 1000, size: 10 })).toMatchObject({ tag: "err", error: { code: "point", path: "size" } });
    expect(lawValue(law, { rate: 1000, c0: 10 })).toMatchObject({ tag: "err", error: { code: "point", path: "c0" } });
  });

  it("gives a problem for a level that the law cannot show", () => {
    const law = sampleLaw();
    expect(lawValue(law, { rate: 1000 }, { level: 1 })).toMatchObject({ tag: "err", error: { code: "level", path: "level" } });
    expect(lawValue(law, { rate: 1000 }, { level: 0 })).toMatchObject({ tag: "err", error: { code: "level", path: "level" } });
    // The level 0.99 needs 200 values: the law has 200 replicates and 60 residuals.
    expect(lawValue(law, { rate: 1000 }, { level: 0.99 })).toMatchObject({ tag: "err", error: { code: "level", path: "fit.residuals" } });
    expect(lawValue(law, { rate: 1000 }, { level: 0.999 })).toMatchObject({ tag: "err", error: { code: "level", path: "replicates" } });
  });

  it("gives a problem where the program has no finite value", () => {
    const law = sampleLaw();
    const pole: Law = {
      ...law,
      form: { id: "pole", program: app("add", hinge, app("divide", lit(1), app("subtract", ref("rate"), lit(50)))) },
    };
    expect(lawValue(pole, { rate: 1000 })).toMatchObject({ tag: "ok" });
    expect(lawValue(pole, { rate: 50 })).toMatchObject({ tag: "err", error: { code: "value", path: "form.program" } });
  });
});

/**
 * This law is the sample law with `jobs` residuals at each rate: a wave times the size of the rate. The replicates are the
 * estimate, thus the run range has the residuals only.
 */
const spreadLaw = (sizes: Readonly<Record<number, number>>, jobs = 20): Law => {
  const law = sampleLaw();
  const rows = Object.entries(sizes).flatMap(([rate, size], column) =>
    Array.from({ length: jobs }, (_, job) => ({ rate: Number(rate), residual: size * wave(job, column + 1), job })),
  );
  return {
    ...law,
    replicates: law.replicates.map(() => law.constants.map((constant) => constant.value)),
    fit: { ...law.fit, residuals: rows.map((row) => row.residual) },
    points: rows.map((row) => ({ load: { rate: row.rate }, value: 1, run: 0, job: `2026-11-18T14:${String(row.job).padStart(2, "0")}:00.000Z` })),
  };
};

describe("the run range at one load", () => {
  const at = (law: Law, rate: number, spread: "all" | "load"): LawValue => {
    const result = lawValue(law, { rate }, { spread });
    if (result.tag === "err") throw new Error(result.error.message);
    return result.value;
  };
  const width = ({ low, high }: Range): number => high - low;
  /** This function gives the width of the run range as a share of the value. */
  const share = (answer: LawValue): number => width(answer.run) / answer.value;

  it("is narrow at a load with a low spread, and wide at a load with a high spread", () => {
    const law = spreadLaw({ 100: 0.02, 1000: 0.02, 4000: 0.3 });
    expect(share(at(law, 1000, "load"))).toBeLessThan(0.5 * share(at(law, 1000, "all")));
    expect(share(at(law, 4000, "load"))).toBeGreaterThan(share(at(law, 4000, "all")));
    expect(at(law, 1000, "load").spread).toBe("load");
  });

  it("holds the share of the level at each load, where the range of all loads misses the runs of the wide load", () => {
    const law = spreadLaw({ 100: 0.02, 1000: 0.02, 2000: 0.02, 4000: 0.3 }, 60);
    const outside = (rate: number, spread: "all" | "load"): number => {
      const { value, run } = at(law, rate, spread);
      const own = law.fit.residuals.filter((_, index) => law.points?.[index]?.load["rate"] === rate);
      return own.filter((residual) => value * (1 + residual) < run.low || value * (1 + residual) > run.high).length / own.length;
    };
    expect(outside(4000, "all")).toBeGreaterThan(0.15);
    for (const rate of [100, 1000, 2000, 4000]) expect(outside(rate, "load")).toBeLessThanOrEqual(0.1);
  });

  it("goes from the size of one load to the size of the next load on the scale of the variable", () => {
    const law = spreadLaw({ 100: 0.02, 1000: 0.02, 4000: 0.3 });
    const middle = share(at(law, 2000, "load"));
    expect(middle).toBeCloseTo((share(at(law, 1000, "load")) + share(at(law, 4000, "load"))) / 2, 10);
    // Past the last load, the size of the last load holds.
    expect(share(at(law, 9000, "load"))).toBeCloseTo(share(at(law, 4000, "load")), 10);
  });

  it("uses the residuals of all loads for a law with no points, with two variables or with one residual that is not zero", () => {
    const { points: _, ...bare } = spreadLaw({ 100: 0.02, 4000: 0.3 }, 40);
    expect(at(bare, 1000, "load")).toEqual(at(bare, 1000, "all"));
    expect(at(bare, 1000, "load").spread).toBe("all");
    const law = spreadLaw({ 100: 0.02, 4000: 0.3 }, 40);
    const two: Law = { ...law, variables: [...law.variables, { id: "size", unit: "B", min: 1, max: 9, scale: "linear" }] };
    expect(lawValue(two, { rate: 1000, size: 1 }, { spread: "load" })).toMatchObject({ tag: "ok", value: { spread: "all" } });
    const one: Law = { ...law, fit: { ...law.fit, residuals: law.fit.residuals.map((_value, index) => (index === 3 ? 0.1 : 0)) } };
    expect(at(one, 1000, "load").spread).toBe("all");
  });

  it("has the size of the residuals as its scale, and does not change with the order of the points (property test)", async () => {
    const law = spreadLaw({ 100: 0.02, 1000: 0.05, 4000: 0.3 });
    const base = at(law, 1500, "load");
    const order = law.fit.residuals.map((_, index) => index);
    await fc.assert(
      fc.property(fc.shuffledSubarray(order, { minLength: order.length }), fc.double({ min: 0.1, max: 3, noNaN: true }), (rows, factor) => {
        const other: Law = {
          ...law,
          fit: { ...law.fit, residuals: rows.map((row) => factor * (law.fit.residuals[row] as number)) },
          points: rows.map((row) => (law.points as NonNullable<Law["points"]>)[row] as NonNullable<Law["points"]>[number]),
        };
        const answer = at(other, 1500, "load");
        expect(answer.run.high - answer.value).toBeCloseTo(factor * (base.run.high - base.value), 10);
        expect(answer.run.low - answer.value).toBeCloseTo(factor * (base.run.low - base.value), 10);
      }),
      { seed: 61, numRuns: 50 },
    );
  });
});

describe("constantIntervals", () => {
  it("gives each constant with the interval of its column of the replicates", () => {
    const law = sampleLaw();
    const result = constantIntervals(law);
    if (result.tag === "err") throw new Error(result.error.message);
    expect(result.value.map((constant) => constant.id)).toEqual(["c0", "c1", "c2", "knee"]);
    result.value.forEach((constant, index) => {
      const column = law.replicates.map((row) => row[index] as number);
      expect(constant.interval).toEqual({ low: quantile(column, 0.025), high: quantile(column, 0.975) });
      expect(constant.interval.low).toBeLessThan(constant.value);
      expect(constant.interval.high).toBeGreaterThan(constant.value);
    });
  });

  it("needs replicates for the level, and no residuals", () => {
    const law = sampleLaw();
    expect(constantIntervals(law, { level: 0.99 })).toMatchObject({ tag: "ok" });
    expect(constantIntervals(law, { level: 0.999 })).toMatchObject({ tag: "err", error: { code: "level", path: "replicates" } });
  });
});

describe("lawValue past the measures", () => {
  it("holds a cost that falls with the load at its value at the edge of the range", () => {
    const law = fallingLaw();
    const edge = valueOf(law, 4000);
    const past = valueOf(law, 10_000);
    // The program gives 0.08 - 0.1 = -0.02 at 10000. No run measured a cost below the cost at 4000.
    expect(edge.value).toBeCloseTo(0.04, 12);
    expect(past).toEqual({ ...edge, outside: ["rate"] });
  });

  it("keeps the law of a cost that rises past the range", () => {
    const law = sampleLaw();
    const spread = law.replicates.map(([c0, c1, c2, knee]) => hingeOf(c0 as number, c1 as number, c2 as number, knee as number, 6000));
    const past = valueOf(law, 6000);
    expect(past.value).toBeCloseTo(hingeOf(0.08, 0.000_01, 0.000_05, 2500, 6000), 12);
    expect(past.interval.low).toBeCloseTo(quantile(spread, 0.025), 12);
    expect(past.interval.high).toBeCloseTo(quantile(spread, 0.975), 12);
    expect(past.outside).toEqual(["rate"]);
  });

  it("holds a cost below the range at its value at the lower edge", () => {
    const law = sampleLaw();
    expect(valueOf(law, 50)).toEqual({ ...valueOf(law, 100), outside: ["rate"] });
  });

  it("holds each replicate by itself", () => {
    // Half of the replicates fall with the rate and half rise. Only the rows that fall hold at the edge.
    const rows = Array.from({ length: 200 }, (_, row) => [0.08 + row * 1e-5, row % 2 === 0 ? 0.000_01 : -0.000_01]);
    const law = fallingLaw(rows);
    const spread = rows.map(([c0, c1]) => Math.max((c0 as number) - (c1 as number) * 10_000, (c0 as number) - (c1 as number) * 4000));
    const past = valueOf(law, 10_000);
    expect(past.interval.low).toBeCloseTo(Math.min(quantile(spread, 0.025), past.value), 12);
    expect(past.interval.high).toBeCloseTo(quantile(spread, 0.975), 12);
  });
});

describe("edgeValuesOf", () => {
  it("evaluates a law at an edge point one time, and keeps the values when the cache clears", () => {
    const law = fallingLaw();
    const first = edgeValuesOf(law, { rate: 4000 });
    expect(edgeValuesOf(law, { rate: 4000 })).toBe(first);
    expect(first[0]).toBeCloseTo(0.04, 12);
    expect(first).toHaveLength(law.replicates.length + 1);
    for (let index = 0; index < 100; index += 1) expect(edgeValuesOf(law, { rate: 100 + index })[0]).toBeCloseTo(0.08 - 0.000_01 * (100 + index), 12);
    expect(edgeValuesOf(law, { rate: 4000 })).toEqual(first);
  });
});
