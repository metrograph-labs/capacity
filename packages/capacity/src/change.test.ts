import type { Result } from "@mark1russell7/optional";
import { describe, expect, it } from "vitest";
import { lawChange } from "./change.ts";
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
