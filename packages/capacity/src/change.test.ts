import type { Result } from "@mark1russell7/optional";
import { describe, expect, it } from "vitest";
import { lawChange, lawDifference } from "./change.ts";
import type { LawProblem } from "./law.ts";
import { sampleLaw } from "./sample.fixture.ts";
import { lawValue } from "./value.ts";

const must = <T>(result: Result<T, LawProblem>): T => {
  if (result.tag === "err") throw new Error(`${result.error.code} at ${result.error.path}: ${result.error.message}`);
  return result.value;
};

describe("the change of a law", () => {
  it("is the difference of the two values of the law, in the unit of its measure", () => {
    const law = sampleLaw();
    const [low, high] = [500, 2000].map((rate) => must(lawValue(law, { rate })));
    const found = must(lawChange(law, { rate: 500 }, { rate: 2000 }));
    expect(found.change).toBeCloseTo(high!.value - low!.value, 12);
    expect(found).toMatchObject({ unit: law.measure.unit, level: 0.95 });
    expect(found.interval.low).toBeLessThanOrEqual(found.change);
    expect(found.interval.high).toBeGreaterThanOrEqual(found.change);
  });

  it("takes out the doubt that the two points share: a base that moves in each replicate gives no width", () => {
    const law = sampleLaw();
    const base = law.constants.findIndex((each) => each.id === "c0");
    const moved = { ...law, replicates: law.replicates.map((_, row) => law.constants.map(({ value }, column) => (column === base ? value * (1 + 0.1 * Math.sin(row)) : value))) };
    const { change, interval } = must(lawChange(moved, { rate: 500 }, { rate: 2000 }));
    expect(interval.high - interval.low).toBeLessThan(1e-9);
    expect(interval.low).toBeCloseTo(change, 9);
    const value = must(lawValue(moved, { rate: 2000 }));
    expect(value.interval.high - value.interval.low).toBeGreaterThan(0.01 * value.value);
  });

  it("is zero between a point and itself, and changes its sign with the direction", () => {
    const law = sampleLaw();
    expect(must(lawChange(law, { rate: 500 }, { rate: 500 })).change).toBe(0);
    expect(must(lawChange(law, { rate: 2000 }, { rate: 500 })).change).toBeCloseTo(-must(lawChange(law, { rate: 500 }, { rate: 2000 })).change, 12);
  });

  it("gives a problem for a point with no variable, on each side, and for a level that the replicates cannot show", () => {
    const law = sampleLaw();
    expect(lawChange(law, {}, { rate: 500 }).tag).toBe("err");
    expect(lawChange(law, { rate: 500 }, {}).tag).toBe("err");
    expect(lawChange(law, { rate: 500 }, { rate: 600 }, { level: 0.9999 })).toMatchObject({ tag: "err", error: { code: "level" } });
  });
});

describe("the difference of two laws", () => {
  /** This function gives the sample law with each linear constant times a factor, and with replicates that move by a share of their constant. */
  const timesLaw = (factor: number, spread = 0.01) => {
    const law = sampleLaw();
    const constants = law.constants.map((each) => (each.id.startsWith("c") ? { ...each, value: each.value * factor } : each));
    return { ...law, constants, replicates: law.replicates.map((_, row) => constants.map(({ id, value }) => (id.startsWith("c") ? value * (1 + spread * Math.sin(row * factor)) : value))) };
  };

  it("is the newer value less the older value, with its share of the older value and an interval that holds each", () => {
    const [before, after] = [timesLaw(1), timesLaw(1.2)];
    const [low, high] = [before, after].map((law) => must(lawValue(law, { rate: 1000 })).value);
    const found = must(lawDifference(before, after, { rate: 1000 }));
    expect(found).toMatchObject({ before: low, after: high, unit: before.measure.unit, level: 0.95 });
    expect(found.change).toBeCloseTo(high! - low!, 12);
    expect(found.share!.value).toBeCloseTo(0.2, 9);
    expect(found.share!.interval.low).toBeGreaterThan(0.17);
    expect(found.share!.interval.high).toBeLessThan(0.23);
    expect(found.interval.low).toBeGreaterThan(0);
  });

  it("changes its sign with the order of the laws, and it is zero for one law", () => {
    const [before, after] = [timesLaw(1), timesLaw(1.2)];
    expect(must(lawDifference(after, before, { rate: 1000 })).change).toBeCloseTo(-must(lawDifference(before, after, { rate: 1000 })).change, 12);
    expect(must(lawDifference(before, before, { rate: 1000 })).change).toBe(0);
  });

  it("has the doubt of the two laws: a law with a wide spread gives an interval that holds zero", () => {
    const { interval } = must(lawDifference(timesLaw(1), timesLaw(1.05, 0.5), { rate: 1000 }));
    expect(interval.low).toBeLessThan(0);
    expect(interval.high).toBeGreaterThan(0);
  });

  it("has no share when the older law can be zero or less at the point", () => {
    expect(must(lawDifference(timesLaw(-1), timesLaw(1), { rate: 1000 })).share).toBeUndefined();
    expect(must(lawDifference(timesLaw(1, 1.5), timesLaw(1), { rate: 1000 })).share).toBeUndefined();
  });

  it("gives a problem for two units, for a point with no variable, and for a level that the replicates of one law cannot show", () => {
    const law = timesLaw(1);
    expect(lawDifference(law, { ...law, measure: { ...law.measure, unit: "s" } }, { rate: 500 })).toMatchObject({ tag: "err", error: { code: "unit" } });
    expect(lawDifference(law, law, {}).tag).toBe("err");
    expect(lawDifference({ ...law, replicates: law.replicates.slice(0, 5) }, law, { rate: 500 })).toMatchObject({ tag: "err", error: { code: "level" } });
    expect(lawDifference(law, { ...law, replicates: law.replicates.slice(0, 5) }, { rate: 500 })).toMatchObject({ tag: "err", error: { code: "level" } });
  });
});
