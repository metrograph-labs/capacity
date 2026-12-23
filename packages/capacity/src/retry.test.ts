import { describe, expect, it } from "vitest";
import { scaleDemand } from "./demand.ts";
import { retryFactor } from "./retry.ts";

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
