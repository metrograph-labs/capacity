import type { Knee } from "@mark1russell7/capacity";
import { describe, expect, it } from "vitest";
import { predictionProblems, readPrediction } from "./prediction.ts";

const WHY = "a reason";
/** This function gives the read of a knee search from 1 to 100. */
const kneeAt = (value: number | null, low: number | null, high: number | null): Pick<Knee, "knee" | "search"> => ({ search: { low: 1, high: 100 }, knee: { value, interval: { low, high }, outside: false } });

describe("readPrediction", () => {
  it("refutes a prediction with no load in the interval of the knee", () => {
    const seen = kneeAt(50, 40, 60);
    expect(readPrediction({ low: 70, high: 80, why: WHY }, seen).refuted).toBe(true);
    expect(readPrediction({ low: 10, high: 30, why: WHY }, seen).refuted).toBe(true);
    expect(readPrediction({ low: 55, high: 80, why: WHY }, seen)).toEqual({ refuted: false, seen: { low: 40, high: 60 } });
  });

  it("puts the knee of a law with no knee past the end of the search", () => {
    const none = kneeAt(null, null, null);
    expect(readPrediction({ low: 110, high: 120, why: WHY }, none)).toEqual({ refuted: false, seen: { low: 100, high: null } });
    expect(readPrediction({ low: 90, high: 120, why: WHY }, none).refuted).toBe(false);
    expect(readPrediction({ low: 40, high: 60, why: WHY }, none).refuted).toBe(true);
  });

  it("keeps the low end of the replicates for a law with no knee", () => {
    const open = kneeAt(null, 85, null);
    expect(readPrediction({ low: 90, high: 95, why: WHY }, open)).toEqual({ refuted: false, seen: { low: 85, high: null } });
    expect(readPrediction({ low: 40, high: 60, why: WHY }, open).refuted).toBe(true);
  });

  it("does not refute a prediction past the range when the interval of the knee has no high end", () => {
    expect(readPrediction({ low: 110, high: 120, why: WHY }, kneeAt(95, 90, null)).refuted).toBe(false);
  });
});

describe("predictionProblems", () => {
  it("refuses a field that the prediction does not have", () => {
    expect(predictionProblems({ low: 1, high: 2, why: WHY, hight: 3 })).toEqual(['The prediction has no field "hight".']);
    expect(predictionProblems(null)).toEqual(["The prediction is not a record."]);
  });
});
