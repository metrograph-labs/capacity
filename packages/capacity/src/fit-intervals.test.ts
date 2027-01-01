import { uniformDouble } from "@mark1russell7/rigor-testkit/arbitrary";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { intervalProblems } from "./check.ts";
import { fitLaw, type LawFit, type LawFitOptions } from "./fit.ts";
import { FORMS, type CatalogForm, type Points } from "./forms.ts";
import type { Law } from "./law.ts";
import { sampleLaw, wave } from "./sample.fixture.ts";
import { readLaw } from "./schema.ts";

// The option `intervals` of `fitLaw`: each constant of the law has an interval, thus `readLaw` accepts the law.

const SIZES = [10, 30, 100, 300, 1000, 3000, 10_000];
const ROUNDS = 8;
/** The runs of each bootstrap. The level 0.95 needs 40 replicates, and a bootstrap with more runs makes a slow test, not a stricter one. */
const RUNS = 60;

const formsOf = (...ids: readonly string[]): readonly CatalogForm[] => FORMS.filter((form) => ids.includes(form.id));
const BENCH_FORMS = formsOf("linear", "power", "hinge");

/** The points of some rounds, each with one value at each size, and the round of each point. */
interface Rounds extends Points {
  readonly rounds: readonly number[];
}

/** This function gives the points of a curve. The error is different in each round and is not more than the share `noise`. */
const roundsOf = (curve: (size: number, index: number) => number, noise: number, errorOf: (round: number, index: number) => number): Rounds => {
  const rows = Array.from({ length: ROUNDS }, (_, round) => SIZES.map((size, index) => ({ size, round, value: curve(size, index) * (1 + noise * errorOf(round, index)) }))).flat();
  return { x: rows.map((row) => row.size), y: rows.map((row) => row.value), rounds: rows.map((row) => row.round) };
};
const sine = (round: number, index: number): number => Math.sin(7 * round + 3 * index);

/** The median times of a read in a speed gate, in ms: one for each size. The hinge has its knee at the size 100 in each replicate. */
const MEASURED = [0.0126, 0.0219, 0.0521, 0.164, 0.527, 1.58, 5.27];
const measured = roundsOf((_, index) => MEASURED[index] as number, 0.01, sine);

/** A cost that is almost flat, with a small extra cost at the smallest size. The exponent of a power is at an end of its search in many replicates. */
const flat = roundsOf((size) => 1 + 0.5 * (size / 10) ** -1.4, 0.05, sine);

const optionsOf = ({ rounds }: Rounds): LawFitOptions => ({ forms: BENCH_FORMS, binding: { variable: "rate" }, residual: "relative", bootstrapGroups: rounds, runs: RUNS });

/** This function puts a fit into the sample law. The range of its variable is the range of the points. */
const lawOf = (fit: LawFit, points: Points, scale: "linear" | "log" = "log"): Law => {
  const law = sampleLaw();
  return {
    ...law,
    variables: [{ ...law.variables[0]!, min: Math.min(...points.x), max: Math.max(...points.x), scale }],
    form: fit.form,
    constants: fit.constants,
    replicates: fit.replicates,
    fit: fit.fit,
  };
};

/** This function gives the problems that `readLaw` finds in the law file of a fit. */
const problemsOf = (fit: LawFit, points: Points, scale?: "linear" | "log"): readonly string[] => {
  const read = readLaw(JSON.parse(JSON.stringify(lawOf(fit, points, scale))));
  return read.tag === "ok" ? [] : read.error.map((problem) => `${problem.code} ${problem.path}`);
};

const fitted = (points: Points, options: LawFitOptions): LawFit => {
  const result = fitLaw(points, options);
  if (result.tag === "err") throw new Error(result.error);
  return result.value;
};

describe("the option intervals of fitLaw", () => {
  it("does not change the default: the hinge of the measured medians wins, and readLaw refuses it", () => {
    const plain = fitted(measured, optionsOf(measured));
    expect(plain.form.id).toBe("hinge");
    expect(problemsOf(plain, measured)).toEqual(["flat constants[3]"]);
  });

  it("leaves out the hinge of the measured medians, whose knee is at one size in each replicate", () => {
    const fit = fitted(measured, { ...optionsOf(measured), intervals: true });
    expect(fit.form.id).not.toBe("hinge");
    expect(problemsOf(fit, measured)).toEqual([]);
    // the record tells why the best form did not win, and a refused form is not a loser
    expect(fit.ranks[0]?.form).toBe(fit.form.id);
    expect(fit.ranks.find((rank) => rank.form === "hinge")?.reason).toMatch(/^The form "hinge": Each replicate of the constant "knee" has the value 100/);
    expect(fit.fit.losers.map((loser) => loser.form)).not.toContain("hinge");
  });

  it("gives the fit of the other forms: the refused form changes only the record", () => {
    const fit = fitted(measured, { ...optionsOf(measured), intervals: true });
    const others = fitted(measured, { ...optionsOf(measured), forms: formsOf("linear", "power") });
    expect([fit.form, fit.constants, fit.replicates, fit.fit.residuals, fit.fit.losers]).toEqual([others.form, others.constants, others.replicates, others.fit.residuals, others.fit.losers]);
  });

  it("does not change the default: a winner with a shape at an end of its search in many replicates is an error", () => {
    expect(fitLaw(flat, optionsOf(flat))).toMatchObject({ tag: "err", error: expect.stringMatching(/^The form "power" has a shape at an end of its search in \d+ of 60 replicates\./) });
  });

  it("leaves out a form with a shape at an end of its search in many replicates", () => {
    const fit = fitted(flat, { ...optionsOf(flat), intervals: true });
    expect(fit.form.id).not.toBe("power");
    expect(fit.ranks.find((rank) => rank.form === "power")?.reason).toMatch(/^The form "power" has a shape at an end of its search in \d+ of 60 replicates\./);
    expect(problemsOf(fit, flat)).toEqual([]);
  });

  it("does not change a law that has its intervals", () => {
    const line = roundsOf((size) => 0.5 + 0.002 * size, 0.01, sine);
    const options = { ...optionsOf(line), forms: formsOf("linear") };
    expect(fitLaw(line, { ...options, intervals: true })).toEqual(fitLaw(line, options));
  });

  it("gives an error with the reason of the best form when no form has its intervals", () => {
    expect(fitLaw(measured, { ...optionsOf(measured), forms: formsOf("hinge"), intervals: true })).toMatchObject({
      tag: "err",
      error: expect.stringMatching(/^No form has an interval for each of its constants\. The form "hinge": Each replicate of the constant "knee" has the value 100/),
    });
    expect(fitLaw(flat, { ...optionsOf(flat), forms: formsOf("power"), intervals: true })).toMatchObject({
      tag: "err",
      error: expect.stringMatching(/^No form has an interval for each of its constants\. The form "power" has a shape at an end of its search/),
    });
  });

  it("uses the rule of readLaw: one replicate with a different value is a range, and a constant outside the range is not in it", () => {
    const replicates = Array.from({ length: 200 }, (_, row) => [row === 0 ? 101 : 100, 5 + wave(row, 1)]);
    const problemsFor = (knee: number, bend: number) => intervalProblems({ constants: [{ id: "knee", value: knee }, { id: "bend", value: bend }], replicates }).map(({ code, path }) => `${code} ${path}`);
    expect(problemsFor(100, 5)).toEqual([]);
    expect(problemsFor(100, 6.1)).toEqual(["replicates constants[1].value"]);
    expect(intervalProblems({ constants: [{ id: "knee", value: 100 }], replicates: replicates.slice(1) }).map(({ code }) => code)).toEqual(["flat"]);
  });

  it("gives an error for fewer measured points than the residuals that readLaw needs", () => {
    const few: Rounds = { x: measured.x.slice(0, 39), y: measured.y.slice(0, 39), rounds: measured.rounds.slice(0, 39) };
    const options = { ...optionsOf(few), forms: formsOf("linear") };
    expect(problemsOf(fitted(few, options), few)).toEqual(["fit fit.residuals"]);
    expect(fitLaw(few, { ...options, intervals: true })).toEqual({ tag: "err", error: "The fit has 39 measured points. The level 0.95 needs 40 residuals, one for each of them." });
    // a lower bound has no residual, thus it is not one of the 40
    const bounded = { ...optionsOf(measured), forms: formsOf("linear"), intervals: true, atLeast: measured.x.map((_, index) => index >= 39) };
    expect(fitLaw(measured, bounded)).toMatchObject({ tag: "err", error: expect.stringContaining("The fit has 39 measured points.") });
  });

  it("gives a law that readLaw accepts, for each curve, noise, group and list of forms", { timeout: 120_000 }, async () => {
    const curves = fc.oneof(
      fc.constant((_: number, index: number) => MEASURED[index] as number),
      fc.record({ base: uniformDouble({ min: 0.01, max: 2 }), slope: uniformDouble({ min: 0, max: 0.01 }) }).map(({ base, slope }) => (size: number) => base + slope * size),
      fc.record({ base: uniformDouble({ min: 0.1, max: 2 }), exponent: uniformDouble({ min: -3, max: 2 }) }).map(({ base, exponent }) => (size: number) => base + 0.5 * (size / 10) ** exponent),
      fc.record({ knee: fc.constantFrom(...SIZES.slice(1, -1)), bend: uniformDouble({ min: 0, max: 0.01 }) }).map(({ knee, bend }) => (size: number) => 0.1 + 0.0001 * size + bend * Math.max(0, size - knee)),
      fc.record({ base: uniformDouble({ min: 0.1, max: 2 }), edge: uniformDouble({ min: 10_100, max: 30_000 }) }).map(({ base, edge }) => (size: number) => base / (1 - size / edge)),
    );
    const cases = fc.record({
      curve: curves,
      noise: fc.constantFrom(0, 1e-12, 0.01, 0.1, 0.4),
      salt: fc.integer({ min: 0, max: 1000 }),
      forms: fc.subarray([...FORMS], { minLength: 1 }),
      residual: fc.constantFrom("absolute" as const, "relative" as const),
      rounds: fc.boolean(),
      seed: fc.integer({ min: 1, max: 1000 }),
      scale: fc.constantFrom("linear" as const, "log" as const),
    });
    const count = { laws: 0, repaired: 0 };
    await fc.assert(
      fc.property(cases, ({ curve, noise, salt, forms, residual, rounds, seed, scale }) => {
        const points = roundsOf(curve, noise, (round, index) => wave(round * 7 + index, salt));
        const options: LawFitOptions = { forms, residual, binding: { variable: "rate" }, runs: 60, seed, ...(rounds ? { bootstrapGroups: points.rounds } : {}) };
        const fit = fitLaw(points, { ...options, intervals: true });
        if (fit.tag === "err") return;
        count.laws += 1;
        expect(problemsOf(fit.value, points, scale)).toEqual([]);
        const plain = fitLaw(points, options);
        if (plain.tag === "err" || problemsOf(plain.value, points, scale).length > 0) count.repaired += 1;
      }),
      { seed: 142, numRuns: 40 },
    );
    // the property is not empty: many cases give a law, and the option changes some of them
    expect(count.laws).toBeGreaterThan(20);
    expect(count.repaired).toBeGreaterThan(2);
  });
});
