import { uniformDouble } from "@mark1russell7/rigor-testkit/arbitrary";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { scaleDemand } from "./demand.ts";
import { retryFactor, retryLoad } from "./retry.ts";

/** This function gives the mean count of tries by a sum over each count of tries, with no closed form. */
const byOutcomes = (failure: number, tries: number): number => {
  let mean = 0;
  for (let count = 1; count <= tries; count += 1) mean += count * failure ** (count - 1) * (count === tries ? 1 : 1 - failure);
  return mean;
};

describe("the factor of retries", () => {
  it("is the mean count of tries, for each chance and each count", () => {
    for (const failure of [0, 1e-9, 0.01, 0.2, 0.5, 0.9, 0.999_999, 1]) {
      for (const tries of [1, 2, 3, 5, 10]) expect(retryFactor(failure, tries), `${failure} ${tries}`).toBeCloseTo(byOutcomes(failure, tries), 8);
    }
  });

  it("is 1 with no failure or with one try, and it is the count of tries when each try fails", () => {
    expect(retryFactor(0, 5)).toBe(1);
    expect(retryFactor(1, 5)).toBe(5);
    expect(retryFactor(0.7, 1)).toBeCloseTo(1, 12);
  });

  it("multiplies over layers of clients, and gives the demand of the service with scaleDemand", () => {
    expect(retryFactor(1, 3) ** 3).toBe(27);
    const demand = { classes: [{ id: "read", rate: { value: 100, unit: "{request}/s" }, request: {} }], levels: {} };
    const more = scaleDemand(demand, retryFactor(0.5, 3));
    expect(more).toMatchObject({ tag: "ok", value: { classes: [{ rate: { value: 175, unit: "{request}/s" } }] } });
  });

  it("refuses a chance that is not from 0 to 1, and a count that is not a whole number of 1 or more", () => {
    for (const failure of [-0.1, 1.1, Number.NaN]) expect(() => retryFactor(failure, 2)).toThrow(RangeError);
    for (const tries of [0, 1.5, Number.POSITIVE_INFINITY]) expect(() => retryFactor(0.5, tries)).toThrow(RangeError);
  });
});

describe("the load of retries for one good answer", () => {
  it("is the tries of all requests, divided by the requests that get a good answer", () => {
    for (const failure of [0, 0.01, 0.2, 0.5, 0.9, 0.999]) {
      for (const tries of [1, 2, 3, 10]) {
        // the outcomes with no closed form: the request gets its good answer at try 1, 2, …, tries
        let good = 0;
        for (let count = 1; count <= tries; count += 1) good += failure ** (count - 1) * (1 - failure);
        const load = retryLoad(failure, tries);
        expect(load.answered, `${failure} ${tries}`).toBeCloseTo(good, 9);
        expect((load.arrivals * good) / byOutcomes(failure, tries), `${failure} ${tries}`).toBeCloseTo(1, 9);
        expect(load.factor).toBe(retryFactor(failure, tries));
      }
    }
  });

  it("does not change with the count of tries, and it has no end when each try fails", () => {
    expect([1, 2, 5, 10].map((tries) => retryLoad(0.5, tries).arrivals)).toEqual([2, 2, 2, 2]);
    expect(retryLoad(0, 3)).toEqual({ factor: 1, answered: 1, arrivals: 1 });
    expect(retryLoad(1, 3)).toEqual({ factor: 3, answered: 0, arrivals: Number.POSITIVE_INFINITY });
  });

  it("holds its laws for each share of failures and each count of tries", async () => {
    await fc.assert(
      fc.property(uniformDouble({ min: 0, max: 0.99 }), uniformDouble({ min: 0, max: 0.99 }), fc.integer({ min: 1, max: 20 }), fc.integer({ min: 1, max: 20 }), (one, other, tries, more) => {
        const load = retryLoad(one, tries);
        // the tries of all requests are the good answers times the tries for one good answer
        expect(load.arrivals * load.answered).toBeCloseTo(load.factor, 8);
        // a client with more tries does not change the tries for one good answer
        expect(retryLoad(one, more).arrivals).toBe(load.arrivals);
        // more failures give more load and fewer answers
        const [low, high] = [Math.min(one, other), Math.max(one, other)].map((failure) => retryLoad(failure, tries)) as [typeof load, typeof load];
        expect(low.arrivals).toBeLessThanOrEqual(high.arrivals);
        expect(low.answered).toBeGreaterThanOrEqual(high.answered - 1e-12);
      }),
    );
  });

  it("refuses the same input as the factor", () => {
    expect(() => retryLoad(1.1, 2)).toThrow(RangeError);
    expect(() => retryLoad(0.5, 0)).toThrow(RangeError);
  });
});
