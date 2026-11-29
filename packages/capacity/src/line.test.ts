import type { Result } from "@mark1russell7/optional";
import { app, ref } from "@mark1russell7/vex";
import { describe, expect, it } from "vitest";
import { rowsOf } from "./composition.fixture.ts";
import type { Law, LawProblem } from "./law.ts";
import { ceilingLine, lineAt, lineFileOf, LINE_FORMAT, type CeilingLine, type LineInput, type LineSpec } from "./line.ts";
import { sampleLimits } from "./instance.fixture.ts";
import type { LimitSet } from "./instance.ts";
import { sampleLaw } from "./sample.fixture.ts";

/** The heap limits of the cloud target, a container of 2 GiB and a container of 8 GiB, in bytes. */
const CLOUD = 556_269_568;
const MID = 1_174_405_120;
const HOME = 2_348_810_240;

/** This function gives a law of the heap peak of a start against its routes: `h0 + h1 * routes`, at one heap limit. */
const heapLaw = (limit: number, h0 = 1e8, h1 = 2500, unit = "B"): Law => ({
  ...sampleLaw(),
  id: `alerts/start/${limit}/heap-peak`,
  title: "The heap peak of a start",
  measure: { id: "heap-peak", unit: "B" },
  variables: [{ id: "routes", unit: "{route}", min: 1000, max: 1_000_000, scale: "linear" }],
  form: { id: "linear", program: app("add", ref("h0"), app("multiply", ref("h1"), ref("routes"))) },
  constants: [
    { id: "h0", value: h0 },
    { id: "h1", value: h1 },
  ],
  replicates: rowsOf([h0, h1], 200, 7),
  conditions: { ...sampleLaw().conditions, "heap.limit": { value: limit, unit } },
});

const input = (laws: readonly Law[], headroom = 0.2): LineInput => ({ laws, variable: "routes", condition: "heap.limit", headroom });

const must = <T>(result: Result<T, LawProblem>): T => {
  if (result.tag === "err") throw new Error(`${result.error.path}: ${result.error.message}`);
  return result.value;
};

const problemOf = (result: Result<unknown, LawProblem>): LawProblem => {
  if (result.tag === "ok") throw new Error("The function gave a value, not a problem.");
  return result.error;
};

describe("ceilingLine", () => {
  it("gives the routes where each law reaches 0.8 of its heap limit, in the order of the limits", () => {
    const line = must(ceilingLine(input([heapLaw(HOME), heapLaw(CLOUD), heapLaw(MID)])));
    expect(LINE_FORMAT).toBe("capacity-line/1");
    expect(line).toMatchObject({ variable: { id: "routes", unit: "{route}" }, measure: { id: "heap-peak", unit: "B" }, condition: "heap.limit", unit: "B", headroom: 0.2, level: 0.95 });
    expect(line.points.map((point) => point.ceiling)).toEqual([CLOUD, MID, HOME]);
    for (const point of line.points) {
      expect(point.amount).toBeCloseTo(0.8 * point.ceiling, 3);
      expect(point.line).toBeCloseTo((0.8 * point.ceiling - 1e8) / 2500, 3);
      expect(point.hold).toBe(point.interval.low);
      expect(point.hold).toBeLessThanOrEqual(point.line);
      expect(point.interval.high as number).toBeGreaterThanOrEqual(point.line);
      expect(point.outside).toBe(false);
    }
  });

  it("converts each ceiling to the unit of the first ceiling", () => {
    const line = must(ceilingLine(input([heapLaw(CLOUD), heapLaw(MID / 2 ** 20, 1e8, 2500, "MiB")])));
    expect(line.unit).toBe("B");
    expect(line.points[1]?.ceiling).toBeCloseTo(MID, 3);
    expect(line.points[1]?.line).toBeCloseTo((0.8 * MID - 1e8) / 2500, 3);
  });

  it("gives a problem for a wrong headroom, no law, a law with no ceiling, or a ceiling in another dimension", () => {
    expect(problemOf(ceilingLine(input([heapLaw(CLOUD)], 1)))).toMatchObject({ code: "range", path: "headroom" });
    expect(problemOf(ceilingLine(input([heapLaw(CLOUD)], -0.1)))).toMatchObject({ code: "range", path: "headroom" });
    expect(problemOf(ceilingLine(input([])))).toMatchObject({ code: "shape", path: "laws" });
    const bare = { ...heapLaw(MID), conditions: { "heap.limit": "none" } };
    expect(problemOf(ceilingLine(input([heapLaw(CLOUD), bare])))).toMatchObject({ code: "condition", path: "laws[1].conditions.heap.limit" });
    expect(problemOf(ceilingLine(input([heapLaw(CLOUD), heapLaw(60, 1e8, 2500, "s")])))).toMatchObject({ code: "unit", path: "laws[1].conditions.heap.limit" });
    expect(problemOf(ceilingLine({ ...input([heapLaw(CLOUD)]), variable: "persons" }))).toMatchObject({ code: "shape", path: "laws[0].variables" });
  });

  it("gives a problem for two laws with one ceiling, or a larger ceiling with a smaller line", () => {
    expect(problemOf(ceilingLine(input([heapLaw(CLOUD), heapLaw(CLOUD)])))).toMatchObject({ code: "condition", path: "laws" });
    // A cost of 9000 B for each route at the larger limit gives fewer routes than 2500 B at the smaller limit.
    expect(problemOf(ceilingLine(input([heapLaw(CLOUD), heapLaw(MID, 1e8, 9000)])))).toMatchObject({ code: "value", path: "laws" });
  });

  it("gives a problem when a law holds the amount on all of the search", () => {
    expect(problemOf(ceilingLine(input([heapLaw(1e12)])))).toMatchObject({ code: "knee", path: "laws[0]" });
  });
});

describe("lineAt", () => {
  const line: CeilingLine = must(ceilingLine(input([heapLaw(CLOUD), heapLaw(MID), heapLaw(HOME)])));
  const [cloud, mid, home] = line.points;

  it("gives the point with the largest ceiling that is not above the ceiling of a copy", () => {
    expect(must(lineAt(line, { value: CLOUD - 1, unit: "B" }))).toBeUndefined();
    expect(must(lineAt(line, { value: CLOUD, unit: "B" }))).toEqual(cloud);
    expect(must(lineAt(line, { value: MID - 1, unit: "B" }))).toEqual(cloud);
    expect(must(lineAt(line, { value: 2, unit: "GiB" }))).toEqual(mid);
    expect(must(lineAt(line, { value: 64, unit: "GiB" }))).toEqual(home);
    expect(must(lineAt({ unit: "B", points: [...line.points].reverse() }, { value: HOME, unit: "B" }))).toEqual(home);
  });

  it("gives a problem for a ceiling that is not finite or in another dimension", () => {
    expect(problemOf(lineAt(line, { value: Number.NaN, unit: "B" }))).toMatchObject({ code: "value", path: "ceiling" });
    expect(problemOf(lineAt(line, { value: 1, unit: "s" }))).toMatchObject({ code: "unit", path: "ceiling" });
  });
});

describe("lineFileOf", () => {
  const laws = [heapLaw(CLOUD), heapLaw(MID)];
  const limits: LimitSet = { ...sampleLimits(), id: "alerts-scale", limits: [{ id: "heap", measure: "heap", ceiling: { kind: "resource", resource: "heap" }, headroom: 0.25 }] };
  const spec: LineSpec = {
    format: LINE_FORMAT,
    id: "alerts-routes",
    title: "The routes line",
    laws: laws.map((law) => law.id),
    variable: "routes",
    condition: "heap.limit",
    limits: "alerts-scale",
    limit: "heap",
  };

  it("gives the spec with the line of its laws, with the headroom of its limit", () => {
    const file = must(lineFileOf(spec, { laws, limits: [limits] }));
    expect(file).toEqual({ ...spec, line: must(ceilingLine(input(laws, 0.25))) });
    expect(file.line.points[0]?.amount).toBeCloseTo(0.75 * CLOUD, 3);
  });

  it("gives a problem for a law or a limit that is not in the catalog", () => {
    expect(problemOf(lineFileOf({ ...spec, laws: ["alerts/none"] }, { laws, limits: [limits] }))).toMatchObject({ code: "id", path: "laws[0]" });
    expect(problemOf(lineFileOf({ ...spec, limit: "cpu" }, { laws, limits: [limits] }))).toMatchObject({ code: "id", path: "limit" });
    expect(problemOf(lineFileOf(spec, { laws, limits: [] }))).toMatchObject({ code: "id", path: "limit" });
  });
});
