import { describe, expect, it } from "vitest";
import { checkLaw } from "./check.ts";
import { formOf, FORMS } from "./forms.ts";
import { lawHistory, runFits, withHistory } from "./history.ts";
import type { Law, Run, RunPoint } from "./law.ts";
import { sampleLaw, samplePoints, wave } from "./sample.fixture.ts";
import { readLaw } from "./schema.ts";

const runAt = (id: number, date: string): Run => ({ url: `https://github.com/mark1russell7/capacity/actions/runs/${id}`, commit: "0123456789abcdef0123456789abcdef01234567", date });
const FIRST = runAt(11, "2026-11-18T14:00:00Z");
const SECOND = runAt(12, "2026-11-25T14:00:00Z");
const THIRD = runAt(13, "2026-12-02T14:00:00Z");

/** This function gives 30 points of the line `base + slope · rate` in one run, with a noise of 0.1 %. */
const lineOf = (run: number, base: number, slope: number, count = 30): RunPoint[] =>
  Array.from({ length: count }, (_, row) => {
    const rate = 100 + 100 * (row % 10);
    return { load: { rate }, value: (base + slope * rate) * (1 + 0.001 * wave(row, run)), run, job: "2026-11-18T14:00:00.000Z" };
  });

/** This function gives a law of a line with some points. The list `runs` is the evidence of the points. */
const lineLaw = (runs: readonly Run[], points: readonly RunPoint[]): Law => {
  const law = sampleLaw();
  return {
    ...law,
    variables: [{ ...law.variables[0]!, max: 1000 }],
    form: formOf(FORMS.find((form) => form.id === "linear")!, { variable: "rate" }),
    constants: [
      { id: "base", value: 1 },
      { id: "slope", value: 0.001 },
    ],
    replicates: law.replicates.map((row) => [1 + row[0]!, 0.001 * (1 + row[1]!)].map((value, at) => value - (at === 0 ? 0.08 : 0.000_000_01))),
    fit: { ...law.fit, residuals: points.map(() => 0), losers: [] },
    points,
    evidence: { runs },
  };
};
const NODE_24 = lineLaw([FIRST, SECOND], [...lineOf(0, 1, 0.001), ...lineOf(1, 1, 0.001)]);

describe("the fits of the runs of a law", () => {
  it("gives the constants of the form for each run from the points of that run, in the order of the dates", () => {
    // The first run of the evidence is the later one, and its base is 2.
    const fits = runFits(lineLaw([SECOND, FIRST], [...lineOf(0, 2, 0.001), ...lineOf(1, 1, 0.001)]));
    expect(fits.map((each) => [each.run.url, each.form, each.points])).toEqual([[FIRST.url, "linear", 30], [SECOND.url, "linear", 30]]);
    expect(fits.map((each) => each.constants.map((constant) => constant.id))).toEqual([["base", "slope"], ["base", "slope"]]);
    expect(fits[0]!.constants[0]!.value).toBeCloseTo(1, 2);
    expect(fits[1]!.constants[0]!.value).toBeCloseTo(2, 2);
    expect(fits[1]!.constants[1]!.value).toBeCloseTo(0.001, 5);
  });

  it("gives the shape constants also: the knee of the sample hinge", () => {
    const [only] = runFits({ ...sampleLaw(), points: samplePoints() });
    expect(only?.constants.map((constant) => constant.id)).toEqual(["c0", "c1", "c2", "knee"]);
    expect(only?.constants[3]?.value).toBeGreaterThan(2000);
    expect(only?.constants[3]?.value).toBeLessThan(3000);
  });

  it("gives no fit for a run with too few points or too few loads", () => {
    const flat = lineOf(1, 1, 0.001).map((point) => ({ ...point, load: { rate: 100 } }));
    expect(runFits(lineLaw([FIRST, SECOND], [...lineOf(0, 1, 0.001), ...lineOf(1, 1, 0.001, 2)])).map((each) => each.run)).toEqual([FIRST]);
    expect(runFits(lineLaw([FIRST, SECOND], [...lineOf(0, 1, 0.001), ...flat])).map((each) => each.run)).toEqual([FIRST]);
  });

  it("reads the lower bounds of the run of each fit", () => {
    // The line is 1 + 0.001 · rate. The limit is 1.6: each value above it is a bound at the limit, and the noise is 0.2 or less.
    const starts = lineOf(0, 1, 0.001, 200).map((point, row) => ({ ...point, value: 1 + 0.001 * point.load["rate"]! + 0.2 * wave(row, 5) }));
    const bounds = starts.filter((point) => point.value > 1.6).map((point) => ({ ...point, value: 1.6 }));
    const points = starts.filter((point) => point.value <= 1.6);
    const other = lineOf(1, 1, 0.001);
    const slopeOf = (law: Law): number => runFits(law)[0]!.constants[1]!.value;
    const law = lineLaw([FIRST, SECOND], [...points, ...other]);
    expect(slopeOf(law)).toBeLessThan(0.000_9);
    expect(Math.abs(slopeOf({ ...law, bounds }) - 0.001)).toBeLessThan(0.000_07);
    // the bounds of the first run do not move the fit of the second run, and the count is the measured points and the bounds
    expect(runFits({ ...law, bounds })[1]).toEqual(runFits(law)[1]);
    expect(runFits({ ...law, bounds })[0]!.points).toBe(200);
  });

  it("gives an empty list for a law with no points, with a form that is not in the catalog, or with two variables", () => {
    const { points: _, ...bare } = NODE_24;
    expect(runFits(bare)).toEqual([]);
    expect(runFits({ ...NODE_24, form: { ...NODE_24.form, id: "other" } })).toEqual([]);
    expect(runFits({ ...NODE_24, variables: [...NODE_24.variables, { id: "size", unit: "B", min: 1, max: 2, scale: "linear" }] })).toEqual([]);
  });
});

describe("the history of a law", () => {
  const NODE_26: Law = { ...lineLaw([THIRD], lineOf(0, 1.5, 0.001, 60)), conditions: { ...NODE_24.conditions, node: "26.13.1" } };

  it("keeps the runs of the older law, with each condition that the new law changed", () => {
    const law = withHistory(NODE_26, withHistory(NODE_24));
    expect(law.history?.map((each) => [each.run.date, each.conditions])).toEqual([
      [FIRST.date, { node: "24.11.0" }],
      [SECOND.date, { node: "24.11.0" }],
      [THIRD.date, undefined],
    ]);
    expect(law.history?.[2]?.constants[0]?.value).toBeCloseTo(1.5, 2);
    expect(checkLaw(law)).toEqual([]);
    expect(readLaw(JSON.parse(JSON.stringify(law)))).toEqual({ tag: "ok", value: law });
  });

  it("keeps the condition of each entry through a second new fit, and drops it when the law has the value again", () => {
    const second = withHistory(NODE_26, NODE_24);
    const back = withHistory({ ...lineLaw([runAt(14, "2026-12-09T14:00:00Z")], lineOf(0, 1, 0.001, 60)) }, second);
    expect(back.history?.map((each) => each.conditions)).toEqual([undefined, undefined, { node: "26.13.1" }, undefined]);
  });

  it("measures a run one time: the new fit replaces the entry of the same run", () => {
    const again = lawHistory(lineLaw([SECOND, THIRD], [...lineOf(0, 1, 0.001), ...lineOf(1, 1, 0.001)]), NODE_24);
    expect(again.map((each) => each.run.url)).toEqual([FIRST.url, SECOND.url, THIRD.url]);
  });

  it("takes no entry from a law with another id or another unit, and gives no field for a law with no entry", () => {
    expect(lawHistory(NODE_26, { ...NODE_24, id: "node-http/other" })).toHaveLength(1);
    expect(lawHistory(NODE_26, { ...NODE_24, measure: { id: "cpu", unit: "ms" } })).toHaveLength(1);
    expect(withHistory(sampleLaw())).toEqual(sampleLaw());
  });
});
