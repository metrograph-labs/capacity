import { uniformDouble } from "@mark1russell7/rigor-testkit/arbitrary";
import { space } from "@mark1russell7/vex";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { amountRowOf, amountTest, rowOf, searchGrid, type Curve } from "./knee.ts";
import { KEY_LISTS, listSpace } from "./program.ts";

// The scale search reads one row with `amountRowOf`, and the knee search reads it with `rowOf`. The two give the same first
// load of a break. The tests also hold the count of the reads of a row, because that count is the cost of a scale query.

/** A row is one curve of the load: its text for a failed test and its value at a load. */
interface Row {
  readonly name: string;
  readonly at: (load: number) => number | undefined;
}

/** These curves are the shapes of the laws: a power, a pole, a hump, a hinge, a curve that falls, and a region with no value. */
const rows: fc.Arbitrary<Row> = fc
  .record({
    shape: fc.constantFrom("power", "pole", "hump", "hinge", "fall", "gap"),
    start: uniformDouble({ min: 0, max: 0.9 }),
    size: uniformDouble({ min: 0.001, max: 0.2 }),
    middle: uniformDouble({ min: 2, max: 95 }),
    power: uniformDouble({ min: 0.3, max: 3 }),
  })
  .map(({ shape, start, size, middle, power }): Row => {
    const name = `${shape} ${start} ${size} ${middle} ${power}`;
    if (shape === "power") return { name, at: (load) => start + size * load ** power };
    if (shape === "pole") return { name, at: (load) => (load >= middle ? undefined : start + (size * load) / (1 - load / middle)) };
    if (shape === "hump") return { name, at: (load) => start + size * 10 * Math.exp(-(((load - middle) / 20) ** 2)) };
    if (shape === "hinge") return { name, at: (load) => start + size * Math.max(0, load - middle) };
    if (shape === "fall") return { name, at: (load) => start - size * load };
    return { name, at: (load) => (load > middle ? undefined : start + size * load) };
  });

/** This function gives the grid of a search from 0 to 100, or throws an error. */
const gridOf = (steps: number): readonly number[] => {
  const grid = searchGrid(0, 100, steps, false, "test");
  if (grid.tag === "err") throw new Error(grid.error.message);
  return grid.value;
};

/** This function gives a curve that counts each load that it reads. */
const counted = (row: Row): { readonly curve: Curve; readonly reads: () => number } => {
  let reads = 0;
  return {
    curve: (loads) => {
      reads += loads.length;
      return loads.map(row.at);
    },
    reads: () => reads,
  };
};

describe("amountRowOf", () => {
  it("gives the first break of rowOf with amountTest, and tells the same reason of the break", async () => {
    await fc.assert(
      fc.property(rows, fc.constantFrom(16, 64), (row, steps) => {
        const grid = gridOf(steps);
        const curve: Curve = (loads) => loads.map(row.at);
        const fast = amountRowOf(curve, "row", 1, grid, "law");
        const slow = rowOf(curve, "row", amountTest(1), grid, 0);
        if (fast.tag === "err" || slow.tag === "err") {
          expect(fast).toEqual(slow);
          return;
        }
        const crossing = slow.value.crossing ?? Infinity;
        const expected = Math.min(crossing, slow.value.edge);
        const found = Math.min(fast.value.crossing, fast.value.edge);
        if (Number.isFinite(expected)) expect(Math.abs(found - expected)).toBeLessThanOrEqual(1e-9 * expected);
        else expect(found).toBe(Infinity);
        const atEdge = (edge: number, at: number): boolean => Number.isFinite(edge) && edge <= at;
        expect(atEdge(fast.value.edge, fast.value.crossing)).toBe(atEdge(slow.value.edge, crossing));
      }),
      { numRuns: 500 },
    );
  });

  it("reads a row that grows in a third of the loads of rowOf or fewer, past the loads of the grid", () => {
    const grid = gridOf(16);
    for (const power of [0.5, 1, 1.5, 2.5]) {
      const row: Row = { name: `${power}`, at: (load) => 0.2 + 1.7 * (load / 100) ** power };
      const [fast, slow] = [counted(row), counted(row)];
      amountRowOf(fast.curve, "row", 1, grid, "law");
      rowOf(slow.curve, "row", amountTest(1), grid, 0);
      expect(fast.reads() - grid.length).toBeLessThanOrEqual((slow.reads() - grid.length) / 3);
    }
  });

  it("gives a problem for a row with no value at the start", () => {
    expect(amountRowOf((loads) => loads.map(() => undefined), "row", 1, gridOf(16), "law")).toMatchObject({ tag: "err", error: { code: "value", path: "row" } });
  });
});

describe("listSpace", () => {
  it("gives the keys, the records and the coordinates of space.array", () => {
    for (const count of [0, 1, 3, 2]) {
      const records = Array.from({ length: count }, (_, index) => ({ x: index }));
      const [own, vex] = [listSpace(records), space.array(records)];
      expect([...own.keys]).toEqual([...vex.keys]);
      for (const key of ["0", "1", "2", "3", "01", "-1", "x", ""]) {
        expect(own.has(key)).toBe(vex.has(key));
        expect(own.get(key)).toEqual(vex.get(key));
        expect(own.coords?.(key)).toEqual(vex.coords?.(key));
      }
      for (const at of [[0], [2], [5], [-1], [0, 0], []]) expect(own.keyAt?.(at)).toEqual(vex.keyAt?.(at));
    }
  });

  // A fit reads lists of its count of points many times. A copy of the keys at each read made it 10 % slower after a law with a longer list.
  it("shares the keys of each count, also after a longer list", () => {
    const keysAt = (count: number): readonly string[] => listSpace(Array.from({ length: count }, (_, x) => ({ x }))).keys;
    const [short, held] = [keysAt(16), keysAt(14)];
    keysAt(1000);
    expect(keysAt(16)).toBe(short);
    expect(keysAt(14)).toBe(held);
  });

  it("gives the correct keys after more counts than it keeps", () => {
    for (let count = 0; count <= 3 * KEY_LISTS; count += 1) {
      const records = Array.from({ length: count }, (_, x) => ({ x }));
      expect(listSpace(records).keys).toEqual(space.array(records).keys);
    }
  });
});
