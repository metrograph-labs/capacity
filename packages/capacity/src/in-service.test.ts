import { readFileSync } from "node:fs";
import { join } from "node:path";
import { kaplanMeier } from "@mark1russell7/rigor-statistics";
import { describe, expect, it } from "vitest";
import { arrivalWindows, IN_SERVICE_LAST, inService, inServiceExpected, type Stay } from "./in-service.ts";

/** The true most stays in service at one time: a stay holds the times from its start up to, but not at, its end. */
function mostAtOnce(stays: readonly Stay[]): number {
  const edges = stays.flatMap((stay) => [
    [stay.start, 1],
    [stay.end ?? stay.start, -1],
  ]);
  edges.sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0) || (a[1] ?? 0) - (b[1] ?? 0));
  let now = 0;
  let most = 0;
  for (const [, step] of edges) {
    now += step ?? 0;
    most = Math.max(most, now);
  }
  return most;
}

describe("arrivalWindows", () => {
  it("gives the shortest window that holds each count of starts", () => {
    expect(arrivalWindows([10, 0, 1, 2, 30])).toEqual([0, 1, 2, 10, 30]);
    expect(arrivalWindows([])).toEqual([]);
    expect(arrivalWindows([5])).toEqual([0]);
  });

  it("stops after the first window past the limit", () => {
    expect(arrivalWindows([0, 1, 2, 10, 30], 1.5)).toEqual([0, 1, 2]);
  });

  it("refuses a start that is not a finite number", () => {
    expect(() => arrivalWindows([0, Number.NaN])).toThrow(RangeError);
  });
});

describe("inServiceExpected", () => {
  it("adds the chance that a stay is longer than each window", () => {
    // Stays of 1, 2, 3 and 4. S(0) = 1, S(1) = 0.75, S(2) = 0.5, S(10) = 0.
    const curve = kaplanMeier([1, 2, 3, 4].map((time) => ({ time })));
    expect(inServiceExpected([0, 1, 2, 10], curve)).toBeCloseTo(2.25, 12);
  });

  it("uses the last chance after the last time of a censored curve, an upper bound", () => {
    const curve = kaplanMeier([{ time: 1 }, { time: 2, censored: true }]);
    expect(inServiceExpected([0, 5], curve)).toBeCloseTo(1.5, 12);
  });
});

describe("inService", () => {
  it("gives Little's law for even arrivals of one stay time", () => {
    // A start each minute, each stay 3.5 minutes: 3 or 4 in service at one time.
    const stays = Array.from({ length: 20 }, (_, i): Stay => ({ key: "a", start: i, end: i + 3.5 }));
    const [read] = inService(stays);
    expect(read).toEqual({ key: "a", stays: 20, expected: 4, peak: 4 });
    expect(mostAtOnce(stays)).toBe(4);
  });

  it("reads a burst of starts: all in service at one time", () => {
    const stays = [0, 0, 0, 0, 0, 100].map((start): Stay => ({ key: "b", start, end: start + 10 }));
    expect(inService(stays)[0]?.peak).toBe(5);
  });

  it("takes the curve from the latest stays of the key only", () => {
    const old = Array.from({ length: 10 }, (_, i): Stay => ({ key: "c", start: i * 100, end: i * 100 + 50 }));
    const fresh = Array.from({ length: 2 }, (_, i): Stay => ({ key: "c", start: 2000 + i, end: 2000 + i + 0.5 }));
    // With the latest 2 stays, each stay is 0.5 long, so no two stays overlap.
    expect(inService([...old, ...fresh], { last: 2 })[0]?.peak).toBe(1);
    expect(inService([...old, ...fresh])[0]?.peak).toBe(2);
  });

  it("censors a job with no end at the time of the read", () => {
    const stays: Stay[] = [
      { key: "d", start: 0, end: 1 },
      { key: "d", start: 0.5 },
    ];
    expect(inService(stays, { now: 10 })[0]).toEqual({ key: "d", stays: 2, expected: 2, peak: 2 });
  });

  it("gives one read for each key, in the order of the keys", () => {
    const stays: Stay[] = [
      { key: "z", start: 0, end: 1 },
      { key: "a", start: 0, end: 1 },
    ];
    expect(inService(stays).map((read) => read.key)).toEqual(["a", "z"]);
    expect(inService([])).toEqual([]);
  });

  it("refuses an end before its start, a job with no end after the read, and a bad count", () => {
    expect(() => inService([{ key: "e", start: 2, end: 1 }])).toThrow(RangeError);
    expect(() => inService([{ key: "e", start: 2 }], { now: 1 })).toThrow(RangeError);
    expect(() => inService([{ key: "e", start: 0, end: 1 }], { last: 0 })).toThrow(RangeError);
  });
});

/**
 * The gate of the model against the runs of a real CI repository from 2026-11-25 to 2026-12-01. A key is a workflow
 * file and the class of its event (push, pull or other). The bound holds each key between the true most runs at one
 * time and two times it, with the curve of the latest 30 runs.
 *
 * The records of 2026-11-24 are out. The pool of runners was full that day, so runs waited for runners.
 */
describe("the bound against the runs of a CI repository", () => {
  const file = JSON.parse(readFileSync(join(import.meta.dirname, "..", "test", "fixtures", "ci-runs.json"), "utf8")) as {
    readonly keys: readonly string[];
    readonly stays: readonly (readonly [number, number, number])[];
  };
  const stays = file.stays.map(([key, start, seconds]): Stay => ({ key: file.keys[key] ?? "", start: start / 60, end: (start + seconds) / 60 }));
  const reads = inService(stays, { last: IN_SERVICE_LAST });

  it("has a read for each key", () => {
    expect(reads.map((read) => read.key)).toEqual([...file.keys]);
  });

  it.each(file.keys)("holds %s between the true peak and two times it", (key) => {
    const truth = mostAtOnce(stays.filter((stay) => stay.key === key));
    const peak = reads.find((read) => read.key === key)?.peak ?? 0;
    expect(peak).toBeGreaterThanOrEqual(truth);
    expect(peak).toBeLessThanOrEqual(2 * truth);
  });
});
