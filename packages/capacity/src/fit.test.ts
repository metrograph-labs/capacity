import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkLaw } from "./check.ts";
import { fitLaw, type LawFit, type LawFitOptions } from "./fit.ts";
import { FORMS, catalogForm, formOf, gridOf, type CatalogForm, type Points } from "./forms.ts";
import { lawKnee } from "./knee.ts";
import { bootstrapDraws, leastGroups, type Law } from "./law.ts";
import { sampleLaw, wave } from "./sample.fixture.ts";
import { constantIntervals, lawValue } from "./value.ts";

const form = (id: string): CatalogForm => {
  const found = catalogForm(id);
  if (found === undefined) throw new Error(`no form ${id}`);
  return found;
};

describe("a shape at an end of its search", () => {
  const x = [100, 200, 400, 700, 1000, 1400, 1800, 2200, 2600, 3000, 3500, 4000].flatMap((rate) => Array.from({ length: 8 }, () => rate));
  const jobs = x.map((_, index) => index % 8);
  const points = (exponent: number): Points => ({ x, y: x.map((rate, index) => 1 + 0.5 * (rate / 1000) ** exponent * (1 + 0.1 * wave(index, 3))) });

  /** This function gives the measured points of a median and the job of each. The fixture keeps them, because a new Lab run replaces a law file. */
  const recordedPoints = (plan: "rate" | "overhead"): { readonly points: Points; readonly groups: readonly string[] } => {
    const file = JSON.parse(readFileSync(new URL("../test/fixtures/edge-medians.json", import.meta.url), "utf8")) as Record<typeof plan, { readonly points: readonly (readonly [number, number, string])[] }>;
    const rows = file[plan].points;
    return { points: { x: rows.map(([x]) => x), y: rows.map(([, y]) => y) }, groups: rows.map(([, , job]) => job) };
  };

  it("gives a reason, not a law, for the form, and the next form wins", () => {
    const fit = fitLaw(points(6), { forms: [form("linear"), form("power")], bootstrapGroups: jobs, runs: 60 });
    if (fit.tag === "err") throw new Error(fit.error);
    expect(fit.value.form.id).toBe("linear");
    expect(fit.value.ranks[1]).toMatchObject({ form: "power", reason: expect.stringMatching(/^The shape "exponent" of the form "power" is .+, the high end of its search\.$/) });
    expect(fit.value.fit.losers).toEqual([]);
    expect(fitLaw(points(6), { forms: [form("power")], bootstrapGroups: jobs, runs: 60 })).toMatchObject({
      tag: "err",
      error: expect.stringContaining("Each form with a fit has a shape at an end of its search."),
    });
  });

  it("does not give the recorded median of the overhead an exponent at an end, and the hinge wins", () => {
    // The points are 77 pairs of 10 CI jobs on the Intel Xeon 6975P-C. Before the rule, `power` won with the exponent 4 in each replicate.
    const { points: overhead, groups } = recordedPoints("overhead");
    expect(overhead.x.length).toBe(77);
    const fit = fitLaw(overhead, { forms: ["linear", "power", "fall-power", "hinge"].map(form), bootstrapGroups: groups, runs: 60 });
    if (fit.tag === "err") throw new Error(fit.error);
    const { ranks } = fit.value;
    const power = ranks.find((rank) => rank.form === "power");
    expect(power?.reason).toMatch(/^The shape "exponent" of the form "power" is 3\.99\d+, the high end of its search\.$/);
    expect(ranks.find((rank) => rank.form === "fall-power")?.reason).toContain("the high end of its search.");
    // The held-out error of the form at the end is smaller, thus only the rule stops it.
    expect(power?.error.rmse).toBeLessThan(ranks[0]?.error.rmse ?? 0);
    expect(fit.value.form.id).toBe("hinge");
    expect(fit.value.constants.find((constant) => constant.id === "knee")?.value).toBeCloseTo(5675.7, 0);
  });

  it("gives the median latency of the bare server the form queue and its knee, not a power with the exponent 4", { timeout: 20_000 }, () => {
    // The points are the medians of 8 CI jobs on the Intel Xeon 6975P-C, from the first two Lab runs of the plan `rate`. Before the rule, a power
    // won with the exponent 4 in each replicate, and the law had no correct interval.
    const { points: measured, groups } = recordedPoints("rate");
    expect(measured.x.length).toBe(190);
    const forms = ["constant", "linear", "power", "fall-power", "logarithm", "hinge", "queue"].map(form);
    const fit = fitLaw(measured, { forms, residual: "relative", bootstrapGroups: groups, binding: { variable: "rate" }, runs: 60 });
    if (fit.tag === "err") throw new Error(fit.error);
    const reasonOf = (id: string) => fit.value.ranks.find((rank) => rank.form === id)?.reason;
    expect(reasonOf("power")).toMatch(/^The shape "exponent" of the form "power" is (?:4|3\.99\d*), the high end of its search\.$/);
    expect(reasonOf("fall-power")).toMatch(/^The shape "exponent" of the form "fall-power" is (?:4|3\.99\d*), the high end of its search\.$/);
    expect(fit.value.form.id).toBe("queue");
    const law = lawOf(fit.value);
    const knee = lawKnee({ ...law, variables: [{ ...law.variables[0]!, min: 100, max: 33_000 }] }, "rate", { kind: "floor", share: 1 });
    if (knee.tag === "err") throw new Error(knee.error.message);
    const { value, interval } = knee.value.knee;
    expect(Math.abs((value ?? 0) - 12_750)).toBeLessThan(250);
    expect(interval.low).toBeLessThanOrEqual(12_750);
    expect(interval.high).toBeGreaterThanOrEqual(12_750);
  });

  it("gives an error when the interval cannot leave out each replicate at an end", () => {
    // the noise moves the exponent of the estimate to 3.96, near the end 4 of the search
    const fit = fitLaw(points(4.2), { forms: [form("power")], bootstrapGroups: jobs, runs: 100 });
    expect(fit).toMatchObject({ tag: "err", error: expect.stringMatching(/in \d+ of 100 replicates\. The interval of the level 0\.95 leaves out 2 at each end/) });
  });
});

/** The loads of the points: 12 rates in the range of the sample law, each with 4 runs. */
const RATES = [100, 200, 400, 700, 1000, 1400, 1800, 2200, 2600, 3000, 3500, 4000];
const RUNS = 4;
const X = RATES.flatMap((rate) => Array.from({ length: RUNS }, () => rate));

/** The true hinge. Its knee 2100 is not on the grid of the rates. */
const KNEE = 2100;
const hinge = (x: number): number => 0.2 + 0.0001 * x + 0.0005 * Math.max(0, x - KNEE);

/** The points of a law: the value of `truth` at each load, with a fixed noise of `noise` at each run. */
const pointsOf = (truth: (x: number) => number, noise: number, relative = false): Points => ({
  x: X,
  y: X.map((x, row) => (relative ? truth(x) * (1 + noise * wave(row, 1)) : truth(x) + noise * wave(row, 1))),
});

const fitted = (points: Points, options: LawFitOptions = {}): LawFit => {
  const result = fitLaw(points, { runs: 60, ...options });
  if (result.tag === "err") throw new Error(result.error);
  return result.value;
};

/** This function puts the parts of a fit into the sample law. Its variable is the rate. */
const lawOf = (fit: LawFit): Law => ({ ...sampleLaw(), form: fit.form, constants: fit.constants, replicates: fit.replicates, fit: fit.fit });

describe("the starts that failed at a limit", () => {
  // Eight jobs start at 11 loads, 2 times each. The heap is 100 MiB + 4 MiB for each unit of the load, with a noise of 40 MiB or less.
  // The limit is 500 MiB: a start whose heap passes it fails, and its heap has no reading. The true heap reaches the limit at the load 100.
  const LIMIT = 500;
  const heapOf = (load: number): number => 100 + 4 * load;
  const starts = Array.from({ length: 11 }, (_, at) => 10 + 10 * at).flatMap((load) =>
    Array.from({ length: 16 }, (_, start) => ({ load, job: start % 8, heap: heapOf(load) + 40 * wave(load, start + 1) })),
  );
  const failed = starts.map((start) => start.heap >= LIMIT);
  const forms = [form("constant"), form("linear")];
  const all: LawFitOptions = { forms, bootstrapGroups: starts.map((start) => start.job), binding: { variable: "rate" }, runs: 200 };
  const points: Points = { x: starts.map((start) => start.load), y: starts.map((start) => Math.min(LIMIT, start.heap)) };
  const intervalAt = (fit: LawFit, rate: number): { readonly low: number; readonly high: number } => {
    const law = lawOf(fit);
    const read = lawValue({ ...law, variables: [{ ...law.variables[0]!, min: 10, max: 110 }] }, { rate });
    if (read.tag === "err") throw new Error(read.error.message);
    return read.value.interval;
  };

  it("holds the true heap near the limit when each failed start is a lower bound, and is too low without them", () => {
    expect(failed.filter(Boolean).length).toBeGreaterThan(15);
    const fit = fitted(points, { ...all, atLeast: failed });
    expect(fit.form.id).toBe("linear");
    for (const load of [90, 100, 110]) {
      const { low, high } = intervalAt(fit, load);
      expect(low).toBeLessThanOrEqual(heapOf(load));
      expect(high).toBeGreaterThanOrEqual(heapOf(load));
    }
    // the fit of the readings only: each heap past the limit is not in it, thus the law is too low at the limit
    const kept = starts.filter((_, index) => !failed[index]);
    const low = fitted({ x: kept.map((start) => start.load), y: kept.map((start) => start.heap) }, { ...all, bootstrapGroups: kept.map((start) => start.job) });
    expect(intervalAt(low, 100).high).toBeLessThan(heapOf(100));
    // the fit that takes a bound as a measured value is also too low
    expect(intervalAt(fitted(points, all), 110).high).toBeLessThan(heapOf(110));
  });

  it("keeps the residuals of the measured points only, and its method tells the count of the bounds", () => {
    const fit = fitted(points, { ...all, atLeast: failed });
    const bounds = failed.filter(Boolean).length;
    expect(fit.fit.residuals).toHaveLength(starts.length - bounds);
    expect(fit.fit.method).toContain(`maximum likelihood with ${bounds} lower bounds in ${starts.length} points`);
  });

  it("gives the fit with no bound for marks that are all false, and an error for wrong marks", () => {
    const measured = pointsOf((x) => 0.3 + 0.0002 * x, 0.01);
    expect(fitted(measured, { forms, atLeast: X.map(() => false) })).toEqual(fitted(measured, { forms }));
    expect(fitLaw(measured, { forms, atLeast: [true] })).toEqual({ tag: "err", error: "The fit has 1 marks of a lower bound for 48 points." });
    expect(fitLaw(measured, { forms, atLeast: X.map(() => true) })).toEqual({ tag: "err", error: "Each point is a lower bound. A fit needs measured points." });
  });
});

describe("fitLaw", () => {
  it("fits a hinge, ranks each form of the catalog, and the interval of the knee holds the knee", () => {
    const fit = fitted(pointsOf(hinge, 0.01), { binding: { variable: "rate" } });
    expect(gridOf({ kind: "inside" }, RATES)).not.toContain(KNEE);
    expect(fit.form).toEqual(formOf(form("hinge"), { variable: "rate" }));
    expect(fit.ranks.map((rank) => rank.form).sort()).toEqual(FORMS.map((each) => each.id).sort());
    expect(fit.ranks[0]!.form).toBe("hinge");
    const knee = fit.constants.find((constant) => constant.id === "knee")!.value;
    expect(Math.abs(knee - KNEE)).toBeLessThan(100);
    // the losers are the other forms with a held-out prediction at each point
    expect(fit.fit.losers.map((loser) => loser.form)).not.toContain("hinge");
    for (const loser of fit.fit.losers) expect(loser.error.rmse).toBeGreaterThanOrEqual(fit.ranks[0]!.error.rmse);
    expect(fit.fit.residuals).toHaveLength(X.length);
    expect(fit.replicates.length).toBeGreaterThanOrEqual(40);
    for (const row of fit.replicates) expect(row).toHaveLength(fit.constants.length);

    const law = lawOf(fit);
    expect(checkLaw(law)).toEqual([]);
    const intervals = constantIntervals(law);
    if (intervals.tag === "err") throw new Error(intervals.error.message);
    const { interval } = intervals.value.find((each) => each.id === "knee")!;
    expect(interval.low).toBeLessThanOrEqual(KNEE);
    expect(interval.high).toBeGreaterThanOrEqual(KNEE);
  });

  it("ranks the true form first", () => {
    const fit = fitted(pointsOf((x) => 0.3 + 0.0002 * x, 0.01), { forms: [form("constant"), form("linear")] });
    expect(fit.form.id).toBe("linear");
    expect(fit.fit.losers).toEqual([{ form: "constant", error: fit.ranks[1]!.error }]);
  });

  it("fits relative residuals with the weights 1 / y^2", () => {
    const fit = fitted(pointsOf((x) => 0.3 + 0.0002 * x, 0.02, true), { forms: [form("constant"), form("linear")], residual: "relative" });
    expect(fit.fit.residual).toBe("relative");
    for (const residual of fit.fit.residuals) expect(Math.abs(residual)).toBeLessThan(0.05);
    expect(fitLaw({ x: [1, 2, 3], y: [1, 0, 3] }, { residual: "relative" })).toEqual({ tag: "err", error: "A relative fit needs values that are not 0." });
  });

  it("renames the constants and the variable with the binding", () => {
    const binding = { variable: "rate", constants: { base: "c0", slope: "c1" } };
    const fit = fitted(pointsOf((x) => 0.3 + 0.0002 * x, 0.01), { forms: [form("linear")], binding });
    expect(fit.constants.map((constant) => constant.id)).toEqual(["c0", "c1"]);
    expect(fit.form).toEqual(formOf(form("linear"), binding));
    expect(fit.constants[1]!.value).toBeCloseTo(0.0002, 5);
  });

  it("keeps a form with no fit in the ranks, with its reason, and not in the losers", () => {
    // two loads: the grid of the knee has one value, 1.5, and three terms have no fit to two loads
    const x = [...Array.from({ length: 20 }, () => 1), ...Array.from({ length: 20 }, () => 2)];
    // the held-out fit holds out each of the two loads, and the bootstrap draws 5 jobs, the least count of groups
    const bootstrapGroups = x.map((_, row) => row % leastGroups(0.95));
    const fit = fitted({ x, y: x.map((value, row) => value + 0.01 * wave(row, 2)) }, { forms: [form("constant"), form("hinge")], bootstrapGroups });
    expect(fit.ranks.map((rank) => rank.form)).toEqual(["constant", "hinge"]);
    expect(fit.ranks[1]!.reason).toBe('The form "hinge" has no least-squares fit to 40 points.');
    expect(fit.ranks[1]!.missing).toBe(40);
    expect(fit.fit.losers).toEqual([]);
  });

  it("keeps a form that cannot start in the ranks, with its reason, and not in the losers", () => {
    // each load is 0: the grid of the capacity of a queue scales with the largest load, thus it has no value
    const x = Array.from({ length: 40 }, () => 0);
    // 5 groups: the least count of groups of a bootstrap of whole groups
    const groups = x.map((_, row) => row % leastGroups(0.95));
    const fit = fitted({ x, y: x.map((_, row) => 1 + 0.01 * wave(row, 2)) }, { forms: [form("constant"), form("queue")], groups });
    expect(fit.ranks.map((rank) => rank.form)).toEqual(["constant", "queue"]);
    expect(fit.ranks[1]!.reason).toBe('The form "queue" has no start value of its shape constant "capacity" for these points.');
    expect(fit.fit.losers).toEqual([]);
  });

  it("gives the same replicates for the same seed, and other replicates for another seed", () => {
    const points = pointsOf((x) => 0.3 + 0.0002 * x, 0.01);
    const forms = [form("linear")];
    expect(fitted(points, { forms, seed: 7 }).replicates).toEqual(fitted(points, { forms, seed: 7 }).replicates);
    expect(fitted(points, { forms, seed: 7 }).replicates).not.toEqual(fitted(points, { forms, seed: 8 }).replicates);
  });

  it("puts the points of one load into one group by default", () => {
    const points = pointsOf((x) => 0.3 + 0.0002 * x, 0.01);
    const forms = [form("constant"), form("linear")];
    expect(fitted(points, { forms })).toEqual(fitted(points, { forms, groups: X }));
    expect(fitted(points, { forms }).fit.method).toContain(`of ${RATES.length} groups`);
    expect(fitted(points, { forms }).fit.method).toContain(`of ${RATES.length} whole groups`);
  });

  it("draws the groups of the bootstrap apart from the groups of the held-out fit", () => {
    const points = pointsOf((x) => 0.3 + 0.0002 * x, 0.01);
    const forms = [form("constant"), form("linear")];
    // The default groups of the bootstrap are the groups of the held-out fit.
    expect(fitted(points, { forms })).toEqual(fitted(points, { forms, bootstrapGroups: X }));
    // Eight jobs: each measures half of the rates one time. The bootstrap draws whole jobs, and the held-out fit holds out whole rates.
    const jobs = X.map((x, row) => `job ${row % RUNS} of the half ${RATES.indexOf(x) % 2}`);
    const byRate = fitted(points, { forms });
    const byJob = fitted(points, { forms, bootstrapGroups: jobs });
    expect(byJob.ranks).toEqual(byRate.ranks);
    expect(byJob.fit.residuals).toEqual(byRate.fit.residuals);
    expect(byJob.replicates).not.toEqual(byRate.replicates);
    expect(byJob.fit.method).toContain(`of ${RATES.length} groups`);
    expect(byJob.fit.method).toContain(`of ${2 * RUNS} whole groups`);
  });

  it("gives the count of different draws of a bootstrap, and refuses a bootstrap of fewer groups than the level needs", () => {
    expect([1, 2, 3, 4, 5, 6].map(bootstrapDraws)).toEqual([1, 3, 10, 35, 126, 462]);
    expect(leastGroups(0.95)).toBe(5);
    expect(leastGroups(0.9)).toBe(4);
    const points = pointsOf((x) => 0.3 + 0.0002 * x, 0.01);
    const forms = [form("linear")];
    const four = X.map((_, row) => `job ${row % RUNS}`);
    expect(fitLaw(points, { forms, bootstrapGroups: four })).toEqual({
      tag: "err",
      error: "The bootstrap draws whole groups, and the fit has 4 of them. Thus the count of different draws is 35. The level 0.95 needs 40, thus 5 groups or more.",
    });
    const five = X.map((_, row) => `job ${row % 5}`);
    expect(fitLaw(points, { forms, runs: 60, bootstrapGroups: five }).tag).toBe("ok");
  });

  it("refuses points and options that a fit cannot use", () => {
    const points = pointsOf((x) => 0.3 + 0.0002 * x, 0.01);
    expect(fitLaw({ x: [], y: [] }).tag).toBe("err");
    expect(fitLaw(points, { forms: [] })).toEqual({ tag: "err", error: "The fit has no form." });
    expect(fitLaw(points, { forms: [form("linear"), form("linear")] }).tag).toBe("err");
    expect(fitLaw(points, { groups: [1, 2] }).tag).toBe("err");
    expect(fitLaw(points, { groups: X.map(() => "one") }).tag).toBe("err");
    expect(fitLaw(points, { bootstrapGroups: [1, 2] })).toEqual({ tag: "err", error: `The fit has 2 groups of the bootstrap for ${X.length} points.` });
    expect(fitLaw(points, { bootstrapGroups: X.map(() => "one") })).toEqual({
      tag: "err",
      error: "The bootstrap draws whole groups, and the fit has 1 of them. Thus the count of different draws is 1. The level 0.95 needs 40, thus 5 groups or more.",
    });
    const few = fitLaw(points, { forms: [form("linear")], runs: 10 });
    expect(few.tag === "err" && few.error).toContain("needs 40");
  });
});
