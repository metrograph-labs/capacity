import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pageStart, pageStartKnees, type PageDevice, type PageLoad } from "./page-start.ts";

const PHONE: PageDevice = { rttMs: 500, bytesPerMs: 200, connections: 6, textMsPerKib: 1 };
const PAGE: PageLoad = { bytes: 100_000, files: 6, levels: 2, textBytes: 204_800 };

/** This function counts the round trips file by file: each round sends at most `connections` files, and only files whose level is open. */
const byRounds = (load: PageLoad, connections: number): number => {
  let [trips, open] = [1, load.files];
  while (open > 0 || trips < load.levels) {
    open -= Math.min(open, connections);
    trips += 1;
  }
  return trips;
};

const loads = fc.record({
  bytes: fc.integer({ min: 0, max: 5_000_000 }),
  files: fc.integer({ min: 0, max: 400 }),
  levels: fc.integer({ min: 1, max: 9 }),
  textBytes: fc.integer({ min: 0, max: 10_000_000 }),
});
const devices = fc.record({
  rttMs: fc.integer({ min: 1, max: 3000 }),
  bytesPerMs: fc.integer({ min: 1, max: 20_000 }),
  connections: fc.oneof(fc.integer({ min: 1, max: 100 }), fc.constant(Number.POSITIVE_INFINITY)),
  textMsPerKib: fc.integer({ min: 0, max: 10 }),
});

describe("the cost of a page start", () => {
  it("is one round trip for each level, each byte at the speed of the link, and the text on the CPU", () => {
    expect(pageStart(PAGE, PHONE)).toEqual({ trips: 2, networkMs: 1500, cpuMs: 200 });
    expect(pageStart({ ...PAGE, levels: 5 }, PHONE).trips).toBe(5);
  });

  it("adds a round trip when the connections cannot carry the files of a page", () => {
    expect(pageStart({ ...PAGE, files: 7 }, PHONE).trips).toBe(3);
    expect(pageStart({ ...PAGE, files: 60 }, PHONE).trips).toBe(11);
    expect(pageStart({ ...PAGE, files: 60 }, { ...PHONE, connections: Number.POSITIVE_INFINITY }).trips).toBe(2);
  });

  it("gives the round trips of a count of each round", async () => {
    await fc.assert(fc.property(loads, devices, (load, device) => void expect(pageStart(load, device).trips).toBe(byRounds(load, device.connections))));
  });

  it("does not fall when a part of the load grows", async () => {
    await fc.assert(
      fc.property(loads, loads, devices, (load, more, device) => {
        const larger = { bytes: load.bytes + more.bytes, files: load.files + more.files, levels: load.levels + more.levels, textBytes: load.textBytes + more.textBytes };
        const [a, b] = [pageStart(load, device), pageStart(larger, device)];
        expect(b.trips >= a.trips && b.networkMs >= a.networkMs && b.cpuMs >= a.cpuMs).toBe(true);
      }),
    );
  });

  it("refuses a number outside its range", () => {
    for (const wrong of [{ bytes: -1 }, { files: 1.5 }, { levels: 0 }, { textBytes: Number.NaN }, { bytes: Number.POSITIVE_INFINITY }]) expect(() => pageStart({ ...PAGE, ...wrong }, PHONE), JSON.stringify(wrong)).toThrow(RangeError);
    for (const wrong of [{ rttMs: -1 }, { bytesPerMs: 0 }, { connections: 0 }, { connections: 2.5 }, { textMsPerKib: Number.NaN }]) {
      expect(() => pageStart(PAGE, { ...PHONE, ...wrong }), JSON.stringify(wrong)).toThrow(RangeError);
      expect(() => pageStartKnees(PAGE, { ...PHONE, ...wrong }), JSON.stringify(wrong)).toThrow(RangeError);
    }
  });
});

describe("the knees of a page start", () => {
  it("gives the count of files where one more file adds a round trip", async () => {
    expect(pageStartKnees({ ...PAGE, levels: 3 }, PHONE).files).toBe(12);
    await fc.assert(
      fc.property(loads, devices, (load, device) => {
        const { files } = pageStartKnees(load, device);
        const trips = pageStart(load, device).trips;
        if (files === Number.POSITIVE_INFINITY) return;
        expect(pageStart({ ...load, files }, device).trips).toBe(trips);
        expect(pageStart({ ...load, files: files + 1 }, device).trips).toBe(trips + 1);
      }),
    );
  });

  it("gives the bytes that take as long as the round trips", async () => {
    expect(pageStartKnees(PAGE, PHONE).bytes).toBe(200_000);
    await fc.assert(
      fc.property(loads, devices, (load, device) => {
        const { bytes } = pageStartKnees(load, device);
        const start = pageStart({ ...load, bytes }, device);
        expect(start.networkMs).toBeCloseTo(2 * start.trips * device.rttMs, 5);
      }),
    );
  });
});
