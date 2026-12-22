import type { Result } from "@mark1russell7/optional";
import { app, ref } from "@mark1russell7/vex";
import { describe, expect, it } from "vitest";
import { checkComposition, compositionValue, type Composition } from "./composition.ts";
import { rowsOf } from "./composition.fixture.ts";
import { checkLaw } from "./check.ts";
import type { Law, Variable } from "./law.ts";
import { sampleLaw, wave } from "./sample.fixture.ts";
import { heldOutCheck, ladderComposition, pairLaw, variableRanking, type HeldOutPoint } from "./together.ts";

const must = <T>(result: Result<T, { readonly path: string; readonly message: string }>): T => {
  if (result.tag === "err") throw new Error(`${result.error.path}: ${result.error.message}`);
  return result.value;
};
const failed = <T>(result: Result<T, { readonly code: string; readonly path: string; readonly message: string }>): string => {
  if (result.tag === "ok") throw new Error("The result has no problem.");
  return `${result.error.code} ${result.error.path}: ${result.error.message}`;
};

const UNIT = "{core}·ms/{request}";
const VARIABLES: readonly Variable[] = [
  { id: "rate", unit: "{request}/s", min: 100, max: 400, scale: "log" },
  { id: "body", unit: "B", min: 16, max: 262_144, scale: "log" },
  { id: "work", unit: "us", min: 100, max: 1500, scale: "log" },
];
const BASE = { rate: 100, body: 16, work: 100 };
/** The true cost of one unit of each variable, in ms for each request. */
const SLOPES = { rate: 0.0001, body: 0.000_000_5, work: 0.001 };
/** The true cost of the two variables together, in ms for each byte and each microsecond. */
const TOGETHER = 0.000_000_002;

/** A law of one ladder: `level + slope · x`. The level of each ladder is the cost of its base point. */
const ladder = (id: keyof typeof SLOPES): Law => {
  const level = 0.2 + (Object.keys(SLOPES) as (keyof typeof SLOPES)[]).filter((each) => each !== id).reduce((sum, each) => sum + SLOPES[each] * BASE[each], 0);
  return {
    ...sampleLaw(),
    id: `node-http/${id}/cpu`,
    measure: { id: "cpu.request", unit: UNIT },
    variables: VARIABLES.filter((each) => each.id === id),
    form: { id: "linear", program: app("add", ref("c0"), app("multiply", ref("c1"), ref(id))) },
    constants: [
      { id: "c0", value: level },
      { id: "c1", value: SLOPES[id] },
    ],
    replicates: rowsOf([level, SLOPES[id]], 200, 11),
    fit: { method: "least-squares", residual: "relative", residuals: Array.from({ length: 60 }, (_, row) => 0.02 * wave(row, 5)), losers: [] },
  };
};
const LAWS = [ladder("rate"), ladder("body"), ladder("work")];
const COMPOSED: Composition = ladderComposition({ id: "node-http/together", title: "The cost of a request", subject: "node-http", measure: { id: "cpu.request", unit: UNIT } }, LAWS[0]!.id, [
  { law: LAWS[1]!.id, base: { body: { value: BASE.body, unit: "B" } } },
  { law: LAWS[2]!.id, base: { work: { value: BASE.work, unit: "us" } } },
]);

/** The fraction part of `k` times an irrational number: a design with no random source, a different number for each variable. */
const part = (k: number, by: number): number => (k * by) % 1;
const at = ({ min, max }: Variable, share: number): number => min * (max / min) ** share;

/** This function gives the points of 40 demands in 5 jobs, from the true costs and a term of two variables of the size `together`. */
const pointsOf = (together: number, first = 1): readonly HeldOutPoint[] =>
  Array.from({ length: 40 }, (_, index) => index + first).flatMap((k) => {
    const [rate, body, work] = [Math.SQRT2, Math.sqrt(3), Math.sqrt(5)].map((by, index) => at(VARIABLES[index]!, part(k, by))) as [number, number, number];
    const cost = 0.2 + SLOPES.rate * rate + SLOPES.body * body + SLOPES.work * work + together * (body - BASE.body) * (work - BASE.work);
    return Array.from({ length: 5 }, (_, job): HeldOutPoint => ({
      id: `together/${k}`,
      job: `job-${job}`,
      demand: { classes: [{ id: "all", rate: { value: rate, unit: "{request}/s" }, request: { body: { value: body, unit: "B" }, work: { value: work, unit: "us" } } }], levels: {} },
      value: cost * (1 + 0.02 * wave(k, job)),
    }));
  });
const OPTIONS = { class: "all", variables: VARIABLES, base: BASE, runs: 200 };

describe("the variables together", () => {
  it("holds for held-out points when no two variables have a cost together, and finds no pair", () => {
    expect(checkComposition(COMPOSED)).toEqual([]);
    const points = pointsOf(0);
    const check = must(heldOutCheck(COMPOSED, { laws: LAWS }, points));
    expect(check.reads).toHaveLength(40);
    expect(check.reads.every((read) => read.jobs === 5 && !read.extrapolated)).toBe(true);
    expect(check.holds).toBe(true);
    expect(check.inside).toBe(40);
    expect(check.error.rmse).toBeLessThan(0.02);
    const pairs = must(pairLaw(check, points, OPTIONS));
    expect(pairs.ranks).toHaveLength(3);
    expect(pairs.law).toBeUndefined();
  });

  it("fails when two variables have a cost together, and gives the term of that pair", () => {
    const points = pointsOf(TOGETHER);
    const check = must(heldOutCheck(COMPOSED, { laws: LAWS }, points));
    expect(check.holds).toBe(false);
    expect(check.p).toBeLessThan(0.01);
    const { before, ranks, law } = must(pairLaw(check, points, OPTIONS));
    expect(ranks[0]!.pair).toEqual(["body", "work"]);
    expect(ranks[0]!.p).toBeLessThan(0.05);
    // the noise of the points has an rmse near 0.0115: the term leaves only the noise
    expect(before.rmse).toBeGreaterThan(0.04);
    expect(ranks[0]!.error.rmse).toBeLessThan(0.013);
    expect(law!.constants[0]!.value / TOGETHER).toBeCloseTo(1, 1);
    expect(law!.variables.map((each) => each.id)).toEqual(["body", "work"]);

    // the law with this term predicts new points, and it changes no value of a ladder
    const term: Law = { ...LAWS[0]!, id: "node-http/together/cpu", ...law! };
    expect(checkLaw(term)).toEqual([]);
    const next: Composition = { ...COMPOSED, terms: [...COMPOSED.terms, { law: term.id, over: "each" }] };
    const laws = [...LAWS, term];
    expect(must(heldOutCheck(next, { laws }, pointsOf(TOGETHER, 100))).holds).toBe(true);
    const demand = points[0]!.demand;
    const alone = { ...demand, classes: [{ ...demand.classes[0]!, request: { ...demand.classes[0]!.request, work: { value: BASE.work, unit: "us" } } }] };
    expect(must(compositionValue(next, { laws }, alone)).value).toBeCloseTo(must(compositionValue(COMPOSED, { laws: LAWS }, alone)).value, 12);
  });

  it("ranks the variables by their share of the variance", () => {
    const ranking = must(variableRanking(pointsOf(0), { ...OPTIONS, rows: 1024 }));
    expect(ranking.ranks.map((each) => each.id)).toEqual(["work", "body", "rate"]);
    expect(ranking.ranks[0]!.total).toBeGreaterThan(0.9);
    expect(ranking.ranks[2]!.total).toBeLessThan(0.02);
    expect(ranking.skill).toBeGreaterThan(0.8);
  });

  it("gives a problem for points that it cannot read", () => {
    const points = pointsOf(0);
    const catalog = { laws: LAWS };
    expect(failed(heldOutCheck(COMPOSED, catalog, []))).toBe("point points: The check has no point.");
    expect(failed(heldOutCheck(COMPOSED, catalog, [{ ...points[0]!, value: Number.NaN }]))).toContain("points[0].value");
    expect(failed(heldOutCheck(COMPOSED, { laws: LAWS.slice(1) }, points))).toContain("together/1.");
    expect(failed(heldOutCheck({ ...COMPOSED, terms: [1, -1].map((factor) => ({ law: LAWS[0]!.id, over: "each" as const, factor })) }, catalog, points))).toContain("is 0");
    const check = must(heldOutCheck(COMPOSED, catalog, points));
    expect(failed(pairLaw(check, points, { ...OPTIONS, variables: VARIABLES.slice(1, 2) }))).toContain("A pair needs two.");
    expect(failed(pairLaw(check, points, { ...OPTIONS, base: { rate: 100, body: 16 } }))).toContain("base.work");
    expect(failed(pairLaw(check, [{ ...points[0]!, id: "other" }], OPTIONS))).toContain('no read of the point "other"');
    expect(failed(pairLaw(check, points.filter((point) => point.job !== "job-4"), OPTIONS))).toContain("4 of them");
    expect(failed(pairLaw(check, points, { ...OPTIONS, class: "none" }))).toContain('no class "none"');
    expect(failed(variableRanking(points.slice(0, 10), OPTIONS))).toContain("2 demands");
    expect(failed(variableRanking(points, { ...OPTIONS, variables: [{ ...VARIABLES[0]!, max: 110 }] }))).toContain("outside its range");
  });
});
