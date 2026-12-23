import { err, ok, type Result } from "@mark1russell7/optional";
import {
  RESPONSE_RECORDS_SCHEMA,
  SEPARABLE_BOOTSTRAP_RUNS,
  binomialTest,
  bootstrapSeparable,
  fitError,
  fitResponse,
  heldOutError,
  heldOutSeparable,
  holm,
  median,
  pairedPermutation,
  sobolIndices,
  type SeparableModel,
} from "@mark1russell7/rigor-statistics";
import { app, lit, ref } from "@mark1russell7/vex";
import { compositionValue, type Catalog, type Composition, type CompositionOptions, type CompositionProblem, type CompositionValue } from "./composition.ts";
import { loadPointOf } from "./demand.ts";
import { DEFAULT_LEVEL, bootstrapDraws, leastCount, leastGroups, type FitError, type Form, type Law, type Problem, type Variable } from "./law.ts";
import type { LoadPoint, Range } from "./value.ts";
import type { Amounts, Demand } from "./workload.ts";

/**
 * A held-out point is one measured value at a demand that moves many load variables. No fit of a law used it. The points
 * with one `id` have one demand, and each of them comes from its own `job`: one machine that measured each demand.
 */
export interface HeldOutPoint {
  readonly id: string;
  readonly job: string;
  readonly demand: Demand;
  /** This number is the measured value, in the unit of the measure of the composition. */
  readonly value: number;
}

/** A held-out read compares the measured value of one demand with the composed value. */
export interface HeldOutRead {
  readonly id: string;
  readonly demand: Demand;
  /** This count is the jobs that measured the demand. */
  readonly jobs: number;
  /** This number is the median of the measured values of the jobs. */
  readonly measured: number;
  /** This number is the value of the composition at the demand. */
  readonly predicted: number;
  /** This range is the range of one more measured value (`bandOf`). */
  readonly run: Range;
  readonly inside: boolean;
  /** This flag tells that the demand is outside the range of a variable of a law. */
  readonly extrapolated: boolean;
}

/** A held-out check tells if a composition predicts the points where all the variables move together. */
export interface HeldOutCheck {
  readonly level: number;
  readonly reads: readonly HeldOutRead[];
  /** This error is the error of the ratio `measured / predicted - 1` of the reads. */
  readonly error: FitError;
  /** This count is the reads with a measured value inside their run range. */
  readonly inside: number;
  /** This number is the chance of this count or a smaller one, when each read is inside with the chance `level`. */
  readonly p: number;
  /** This flag is false when `p` is below `1 - level`. Then the composition does not predict the points. */
  readonly holds: boolean;
}

/** A together problem is a problem of a composition, or a problem of the points (`point`) or of a fit (`fit`). */
export type TogetherProblem = CompositionProblem | Problem<"point" | "fit">;

const problem = (code: "point" | "fit", path: string, message: string): Problem<"point" | "fit"> => ({ code, path, message });

/** This function groups the points by their id, in the order of the first point of each id. */
const byId = (points: readonly HeldOutPoint[]): ReadonlyMap<string, readonly HeldOutPoint[]> => {
  const groups = new Map<string, HeldOutPoint[]>();
  for (const point of points) {
    const group = groups.get(point.id);
    if (group === undefined) groups.set(point.id, [point]);
    else group.push(point);
  }
  return groups;
};

/**
 * This function gives the range of one more measured value from a composition. It is the interval of the composition and the
 * noise of one part: the part with the most noise. One measured value has one noise. The range `run` of a composition adds the noise of
 * each part. That sum is on the safe side for a limit. But for many ladders it is so wide that no point is outside it.
 */
const bandOf = ({ interval, parts }: Pick<CompositionValue, "interval" | "parts">): Range => ({
  low: interval.low + Math.min(0, ...parts.map((part) => part.run.low - part.interval.low)),
  high: interval.high + Math.max(0, ...parts.map((part) => part.run.high - part.interval.high)),
});

/**
 * This function compares a composition with points that no fit of its laws used. Each demand gives one read: the median of
 * its measured values against the range of one more measured value.
 *
 * Use it on a design that moves all the variables together. The laws come from ladders that move one variable at a time.
 * Thus a composition that fails here misses a term of two variables or more (`pairLaw`).
 *
 * The function gives each problem of `compositionValue`. It also gives a problem for no point, for a value that is not finite and for a composed value of 0.
 */
export const heldOutCheck = (
  composition: Composition,
  catalog: Catalog,
  points: readonly HeldOutPoint[],
  options: CompositionOptions = {},
): Result<HeldOutCheck, TogetherProblem> => {
  if (points.length === 0) return err(problem("point", "points", "The check has no point."));
  const bad = points.findIndex((point) => !Number.isFinite(point.value));
  if (bad >= 0) return err(problem("point", `points[${bad}].value`, `The value of the point "${points[bad]?.id}" is not a finite number.`));
  const level = options.level ?? DEFAULT_LEVEL;
  const reads: HeldOutRead[] = [];
  for (const [id, group] of byId(points)) {
    const { demand } = group[0] as HeldOutPoint;
    const composed = compositionValue(composition, catalog, demand, options);
    if (composed.tag === "err") return err({ ...composed.error, path: `${id}.${composed.error.path}` });
    const { value: predicted, extrapolated } = composed.value;
    const run = bandOf(composed.value);
    if (predicted === 0) return err(problem("point", id, `The composed value of the point "${id}" is 0, thus it has no relative error.`));
    const measured = median(group.map((point) => point.value));
    reads.push({ id, demand, jobs: group.length, measured, predicted, run, inside: measured >= run.low && measured <= run.high, extrapolated });
  }
  const inside = reads.filter((read) => read.inside).length;
  const { mae, rmse } = fitError(reads.map((read) => read.measured / read.predicted - 1));
  const p = binomialTest(inside, reads.length, level, "less");
  return ok({ level, reads, error: { mae, rmse }, inside, p, holds: p >= 1 - level });
};

/** A pair rank is one pair of variables that competed for the term of two variables, with the error of its held-out residuals. */
export interface PairRank {
  readonly pair: readonly [string, string];
  /** This error is the held-out error of the composition with the term of the pair, relative to the composed value. */
  readonly error: FitError;
  /** This number is the p of the change of the error, after the Holm correction of all the pairs. */
  readonly p: number;
}

/** The options of `pairLaw`. */
export interface PairOptions {
  /** This id is the class of the demand that has the variables. */
  readonly class: string;
  /** These variables make the pairs. Each amount is in the unit of its variable. */
  readonly variables: readonly Variable[];
  /** This point is the base point of the ladders. The term is 0 where one variable of the pair is at its base. */
  readonly base: LoadPoint;
  readonly level?: number;
  /** This number is the number of runs of the bootstrap. The default is `SEPARABLE_BOOTSTRAP_RUNS` of rigor-statistics. */
  readonly runs?: number;
  /** This seed starts the draws of the bootstrap. The default is 1. */
  readonly seed?: number;
}

/** A pair fit gives the rank of each pair, and the term of the best pair when that pair makes the error smaller. */
export interface PairFit {
  /** This error is the error of the composition with no term of two variables. */
  readonly before: FitError;
  readonly ranks: readonly PairRank[];
  /** This part of a law is the term of the best pair. With no pair that helps, it is undefined. */
  readonly law?: Pick<Law, "variables" | "form" | "constants" | "replicates" | "fit">;
}

/** This name is the constant of a term of two variables. */
const PAIR_CONSTANT = "scale";

/** This function gives the form of a term of two variables: `scale · (a − a0) · (b − b0)`. */
const pairForm = (pair: readonly [string, string], base: LoadPoint): Form => {
  const [a, b] = pair.map((id) => app("subtract", ref(id), lit(base[id] as number))) as [ReturnType<typeof app>, ReturnType<typeof app>];
  return { id: "product", program: app("multiply", ref(PAIR_CONSTANT), app("multiply", a, b)) };
};

/** This function gives a term of two variables as a separable model over load points. */
const pairModel = (pair: readonly [string, string], base: LoadPoint): SeparableModel<LoadPoint> => ({
  terms: [PAIR_CONSTANT],
  shapes: [],
  design: (_, xs) => xs.map((x) => [pair.reduce((product, id) => product * ((x[id] as number) - (base[id] as number)), 1)]),
});

/** This function gives the point of each variable at each held-out point, in the unit of the variable, or the first problem. */
const loadsOf = (points: readonly HeldOutPoint[], id: string, variables: readonly Variable[]): Result<readonly LoadPoint[], TogetherProblem> => {
  const loads: LoadPoint[] = [];
  for (const point of points) {
    const found = loadPointOf(point.demand, id, { id: "together", variables });
    if (found.tag === "err") return err({ ...found.error, path: `${point.id}.${found.error.path}` });
    loads.push(found.value);
  }
  return ok(loads);
};

/**
 * This function finds the term of two variables that a composition misses. The term is `scale · (a − a0) · (b − b0)`, thus
 * it changes no value of a ladder that moves one variable from the base point.
 *
 * - Each pair fits the difference between the measured values and the composed values of `check`, relative to the composed value.
 * - The error of a pair is the error of its held-out residuals. The fit holds out each demand.
 * - The p of a pair compares the held-out error of each demand with and without the term (`pairedPermutation`). `holm` corrects the p of all the pairs.
 * - The best pair gives the term when its error is smaller and its p is below `1 - level`. Its replicates draw whole jobs.
 *
 * Add the law of the term to the composition with the scope of its class. Then the points of this fit are no longer held out,
 * thus a new check needs new points. The held-out error of the pair in `ranks` is an honest estimate for one pair. The best of many pairs is a little better than its true error.
 *
 * The function gives a problem for points that are not the points of `check` and for fewer than two variables. A
 * variable with no base and too few jobs of the bootstrap are also problems.
 */
export const pairLaw = (check: HeldOutCheck, points: readonly HeldOutPoint[], options: PairOptions): Result<PairFit, TogetherProblem> => {
  const { variables, base } = options;
  const level = options.level ?? DEFAULT_LEVEL;
  if (variables.length < 2) return err(problem("fit", "variables", `The fit has ${variables.length} variables. A pair needs two.`));
  const noBase = variables.find((variable) => !Number.isFinite(base[variable.id]));
  if (noBase !== undefined) return err(problem("fit", `base.${noBase.id}`, `The base point has no amount of the variable "${noBase.id}".`));
  const predicted = new Map(check.reads.map((read) => [read.id, read.predicted]));
  const stranger = points.find((point) => !predicted.has(point.id));
  if (stranger !== undefined) return err(problem("point", stranger.id, `The check has no read of the point "${stranger.id}".`));
  const loads = loadsOf(points, options.class, variables);
  if (loads.tag === "err") return loads;
  const jobs = points.map((point) => point.job);
  const count = new Set(jobs).size;
  if (count < leastGroups(level)) {
    return err(problem("fit", "points", `The bootstrap draws whole jobs, and the points have ${count} of them. The level ${level} needs ${leastGroups(level)} (${bootstrapDraws(count)} draws are too few).`));
  }

  const composed = points.map((point) => predicted.get(point.id) as number);
  const y = points.map((point, index) => point.value - (composed[index] as number));
  const weights = composed.map((value) => 1 / (value * value));
  const groups = points.map((point) => point.id);
  const ids = [...new Set(groups)];
  const relative = (residuals: readonly number[]): readonly number[] => residuals.map((residual, index) => residual / (composed[index] as number));
  /** The size of the relative residual of each demand: the median of the sizes of its jobs. */
  const sizes = (residuals: readonly number[]): readonly number[] => ids.map((id) => median(residuals.filter((_, index) => groups[index] === id).map(Math.abs)));
  const before = relative(y);
  const beforeSizes = sizes(before);

  const pairs = variables.flatMap((first, index) => variables.slice(index + 1).map((second): readonly [string, string] => [first.id, second.id]));
  const tried = pairs.flatMap((pair) => {
    const held = relative(heldOutSeparable(pairModel(pair, base), loads.value, y, { groups, weights }).residuals);
    // a pair with no fit, for example with a variable that stays at its base, does not compete
    if (!held.every(Number.isFinite)) return [];
    const { mae, rmse } = fitError(held);
    return [{ pair, held, error: { mae, rmse }, p: pairedPermutation(sizes(held), beforeSizes, { seed: options.seed ?? 1 }).p }];
  });
  if (tried.length === 0) return err(problem("fit", "variables", `No pair of the ${variables.length} variables has a fit to the points.`));
  const corrected = holm(
    tried.map((each) => each.p),
    1 - level,
  );
  const ranked = tried.map((each, index) => ({ ...each, p: corrected[index]?.adjusted ?? 1 })).sort((a, b) => a.error.rmse - b.error.rmse);
  const { mae, rmse } = fitError(before);
  const result: PairFit = { before: { mae, rmse }, ranks: ranked.map(({ pair, error, p }) => ({ pair, error, p })) };
  const best = ranked[0] as (typeof ranked)[number];
  if (best.error.rmse >= rmse || best.p >= 1 - level) return ok(result);

  const boot = bootstrapSeparable(pairModel(best.pair, base), loads.value, y, { groups: jobs, weights, runs: options.runs ?? SEPARABLE_BOOTSTRAP_RUNS, seed: options.seed ?? 1 });
  if (boot === null || boot.replicates.length < leastCount(level)) {
    return err(problem("fit", best.pair.join("×"), `The bootstrap gave ${boot?.replicates.length ?? 0} fits. The level ${level} needs ${leastCount(level)}.`));
  }
  return ok({
    ...result,
    law: {
      variables: best.pair.map((id) => variables.find((variable) => variable.id === id) as Variable),
      form: pairForm(best.pair, base),
      constants: [{ id: PAIR_CONSTANT, value: boot.estimate.coefficients[0] as number }],
      replicates: boot.replicates,
      fit: {
        method:
          `least squares of a product of two variables on the difference from a composition: ${ranked.length} pairs ranked by the rmse of the held-out residuals of ${ids.length} demands, ` +
          `${boot.replicates.length} fits in ${boot.runs} bootstrap runs of ${count} whole jobs (seed ${boot.seed})`,
        residual: "absolute",
        residuals: best.held.map((residual, index) => residual * (composed[index] as number)),
        losers: [],
      },
    },
  });
};

/** A variable rank tells how much of the spread of a measure comes from one load variable. */
export interface VariableRank {
  readonly id: string;
  /** This share is the part of the variance from the variable alone (the first-order Sobol index). */
  readonly alone: number;
  /** This share is the part of the variance from the variable with all its products (the total Sobol index). */
  readonly total: number;
}

/** A variable ranking has the rank of each variable, the largest total share first. */
export interface VariableRanking {
  readonly ranks: readonly VariableRank[];
  /**
   * This number is `1 - mae / mae of the mean` for the held-out points of the model of the ranking. The value 1 is a model with no error, and
   * 0 is no better than the mean. A ranking with a skill near 0 tells nothing. Points with one value give null.
   */
  readonly skill: number | null;
}

/** The options of `variableRanking`. */
export interface RankingOptions extends Pick<PairOptions, "class" | "variables" | "seed"> {
  /** This number is the rows of each base matrix of the Sobol indices. The default is the default of rigor-statistics. */
  readonly rows?: number;
}

/**
 * This function ranks the load variables by their effect on a measure, from points that move all the variables together.
 * It fits a response surface to the points (`fitResponse` of `@mark1russell7/rigor-statistics`): each variable, its square
 * and each product of two variables. Then the Sobol indices of the surface give the share of each variable.
 *
 * The range of each variable is its `min` and `max`. A different range gives a different ranking. The function gives a problem for
 * fewer than 3 demands and for a point outside the range of a variable.
 */
export const variableRanking = (points: readonly HeldOutPoint[], options: RankingOptions): Result<VariableRanking, TogetherProblem> => {
  const { variables } = options;
  if (byId(points).size < 3) return err(problem("point", "points", `The points have ${byId(points).size} demands. A ranking needs 3 or more.`));
  const loads = loadsOf(points, options.class, variables);
  if (loads.tag === "err") return loads;
  for (const [index, load] of loads.value.entries()) {
    const out = variables.find(({ id, min, max }) => (load[id] as number) < min || (load[id] as number) > max);
    if (out !== undefined) return err(problem("point", points[index]?.id ?? "", `The amount ${load[out.id]} of the variable "${out.id}" is outside its range, from ${out.min} to ${out.max}.`));
  }
  const measure = "value";
  const seed = options.seed ?? 1;
  const record = fitResponse(
    {
      schema: RESPONSE_RECORDS_SCHEMA,
      name: "together",
      dimensions: variables.map(({ id, unit, min, max, scale }) => ({ id, label: id, unit, kind: "continuous", range: [min, max], log: scale === "log" })),
      measures: [{ id: measure, label: measure, unit: "", direction: "none" }],
      points: points.map((point, index) => ({ id: `${point.id}#${index}`, values: loads.value[index] as LoadPoint, measures: { [measure]: point.value }, group: point.id })),
    },
    { seed },
  );
  const { indices } = sobolIndices(record, measure, { seed, ...(options.rows === undefined ? {} : { n: options.rows }) });
  return ok({
    ranks: indices.map(({ dimension, first, total }) => ({ id: dimension, alone: first, total })).sort((a, b) => b.total - a.total),
    skill: heldOutError(record, measure).skill,
  });
};

/** This function gives a composition of some ladders: the first law, and the change of each other law from the base point. */
export const ladderComposition = (name: Pick<Composition, "id" | "title" | "subject" | "measure">, first: string, others: readonly { readonly law: string; readonly base: Amounts }[]): Composition => ({
  format: "capacity-composition/1",
  ...name,
  terms: [{ law: first, over: "each" }, ...others.map(({ law, base }) => ({ law, over: "each" as const, base }))],
});
