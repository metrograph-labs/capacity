import { err, ok, type Result } from "@mark1russell7/optional";
import { quantile } from "@mark1russell7/rigor-statistics";
import { DEFAULT_LEVEL, leastCount, type Law, type LawProblem } from "./law.ts";
import { recordOf, valuesAt, valuesOf } from "./program.ts";

/** A load point gives one value for each variable of a law, in the unit of the variable. */
export type LoadPoint = Readonly<Record<string, number>>;

/** A range goes from `low` to `high`. */
export interface Range {
  readonly low: number;
  readonly high: number;
}

/**
 * A run spread tells which residuals give the range of one run of a law.
 *
 * - `all`: each residual counts in the same way at each load. A load with a low spread then gets a range that is too wide.
 * - `load`: the residuals at the load give the width of the range there. The points of the law (`Law.points`) tell the
 *   load of each residual.
 */
export type RunSpread = "all" | "load";

/** These options set the level of the intervals of a query. The level is 0.95 when a query gives none. */
export interface LevelOptions {
  readonly level?: number;
}

/** These options are the options of the value of a law at one load point. */
export interface ValueOptions extends LevelOptions {
  /**
   * This spread is the spread of the range of one run. The default is `all`. A law with no points, or with more than one
   * variable, cannot tell the residuals of a load. Its range then has the spread `all`, as `LawValue.spread` tells.
   */
  readonly spread?: RunSpread;
}

/**
 * A law value is the answer of a law at one load point, in the unit of the measure.
 *
 * The `interval` is the doubt of the law: the spread of its replicates at the point. It always
 * holds the value. The range `run` is where one measured run falls: the interval, made wider by
 * the residuals of the fit. The field `spread` tells which residuals give it. The list `outside` names each variable whose value is outside its
 * range. With a name in this list, the value is an extrapolation.
 */
export interface LawValue {
  readonly value: number;
  readonly unit: string;
  readonly level: number;
  readonly interval: Range;
  readonly run: Range;
  readonly spread: RunSpread;
  readonly outside: readonly string[];
}

/** A constant interval is the value of one constant of a law and the interval of its replicates. */
export interface ConstantInterval {
  readonly id: string;
  readonly value: number;
  readonly level: number;
  readonly interval: Range;
}

const problem = (code: LawProblem["code"], path: string, message: string): LawProblem => ({ code, path, message });

/** This function gives the two ends of the share `level` of some values. */
export const rangeOf = (values: readonly number[], level: number): Range => ({
  low: quantile(values, (1 - level) / 2),
  high: quantile(values, (1 + level) / 2),
});

/** This function gives the problem of a level that the law cannot show, or undefined. */
export const levelProblem = (law: Law, level: number, residuals: boolean): LawProblem | undefined => {
  if (!(level > 0 && level < 1)) return problem("level", "level", `The level ${level} is not between 0 and 1.`);
  const least = leastCount(level);
  if (law.replicates.length < least) {
    return problem("level", "replicates", `The level ${level} needs ${least} replicates. The law has ${law.replicates.length}.`);
  }
  if (residuals && law.fit.residuals.length < least) {
    return problem("level", "fit.residuals", `The level ${level} needs ${least} residuals. The law has ${law.fit.residuals.length}.`);
  }
  return undefined;
};

/**
 * This share is the least mean square at one load, as a share of the mean square of all residuals. Some runs with equal
 * values at one load then do not give a range of no width.
 */
const LEAST_SQUARE = 1e-4;

/** The size of the residuals at each load of a law, and each residual in units of its size. */
interface LoadSpread {
  /** These loads go up. A law with a log variable gives the logarithm of each load. */
  readonly loads: readonly number[];
  readonly sizes: readonly number[];
  readonly units: readonly number[];
  readonly at: (load: number) => number;
}

/** This cache keeps the spread of each law, because a gate reads the same law at each load of each job. */
const spreads = new WeakMap<Law, LoadSpread | null>();

/** This function gives the spread of a law at each of its loads, or null when the law does not tell the load of each residual. */
const spreadOf = (law: Law): LoadSpread | null => {
  const { residuals } = law.fit;
  const [variable, second] = law.variables;
  if (law.points === undefined || law.points.length !== residuals.length || variable === undefined || second !== undefined) return null;
  const at = variable.scale === "log" ? Math.log : (load: number): number => load;
  const squares = new Map<number, { count: number; sum: number }>();
  const keys = law.points.map((point) => at(point.load[variable.id] ?? Number.NaN));
  if (!keys.every(Number.isFinite)) return null;
  let total = 0;
  keys.forEach((key, index) => {
    const square = (residuals[index] as number) ** 2;
    const held = squares.get(key) ?? { count: 0, sum: 0 };
    squares.set(key, { count: held.count + 1, sum: held.sum + square });
    total += square;
  });
  // The size at a load is a mean of logarithms. Each residual of the load has the weight 1. All residuals together have the
  // weight of one more residual. A mean of the squares is not used: at a load with a low
  // spread, it is too near the size of the loads with a high spread.
  const sizeOf = (count: number, sum: number, all: number, of: number): number => {
    const pooled = all / of;
    if (!(pooled > 0)) return 0;
    const own = count === 0 ? pooled : Math.max(sum / count, pooled * LEAST_SQUARE);
    return Math.exp((count * Math.log(own) + Math.log(pooled)) / (2 * (count + 1)));
  };
  // Each residual is compared with the size of the other residuals, as a new run is compared with a size that it did not make.
  const units = keys.map((key, index) => {
    const value = residuals[index] as number;
    const { count, sum } = squares.get(key) as { count: number; sum: number };
    const size = sizeOf(count - 1, Math.max(0, sum - value ** 2), Math.max(0, total - value ** 2), Math.max(1, residuals.length - 1));
    return size > 0 ? value / size : 0;
  });
  // One residual that is not zero has no size from the others, thus no spread at a load can hold it.
  if (units.some((unit, index) => unit === 0 && residuals[index] !== 0)) return null;
  const loads = [...squares.keys()].sort((a, b) => a - b);
  const sizes = loads.map((key) => {
    const { count, sum } = squares.get(key) as { count: number; sum: number };
    return sizeOf(count, sum, total, residuals.length);
  });
  return { loads, sizes, units, at };
};

/** This function gives the size of the residuals at a load: a line between the two nearest loads, and the end size past the ends. */
const sizeAt = ({ loads, sizes }: LoadSpread, load: number): number => {
  const next = loads.findIndex((each) => each >= load);
  if (next === -1) return sizes[sizes.length - 1] as number;
  if (next === 0 || loads[next] === load) return sizes[next] as number;
  const from = loads[next - 1] as number;
  const share = (load - from) / ((loads[next] as number) - from);
  return (sizes[next - 1] as number) * (1 - share) + (sizes[next] as number) * share;
};

/** This function gives the range of the residuals of a law at a load point, and the spread that it could use. */
const bandOf = (law: Law, point: LoadPoint, level: number, spread: RunSpread): { readonly band: Range; readonly spread: RunSpread } => {
  if (spread === "load") {
    let own = spreads.get(law);
    if (own === undefined) spreads.set(law, (own = spreadOf(law)));
    if (own !== null) {
      const units = rangeOf(own.units, level);
      const size = sizeAt(own, own.at(point[(law.variables[0] as Law["variables"][number]).id] as number));
      return { band: { low: units.low * size, high: units.high * size }, spread: "load" };
    }
  }
  return { band: rangeOf(law.fit.residuals, level), spread: "all" };
};

/** This function gives the range of one measured run: the interval of the law, made wider by a band of residuals. */
export const runOf = (law: Law, interval: Range, band: Range): Range => {
  if (law.fit.residual === "absolute") return { low: interval.low + band.low, high: interval.high + band.high };
  const corners = [interval.low, interval.high].flatMap((end) => [end * (1 + band.low), end * (1 + band.high)]);
  return { low: Math.min(...corners), high: Math.max(...corners) };
};

/**
 * This function gives the nearest point of a load point in the ranges of the variables of a law. A point in each range
 * gives undefined. A name that is not a variable of the law, or a value that is not a number, does not change.
 */
export const edgePointOf = (law: Law, point: LoadPoint): LoadPoint | undefined => {
  let edge: Record<string, number> | undefined;
  for (const variable of law.variables) {
    const value = point[variable.id];
    if (typeof value !== "number" || Number.isNaN(value)) continue;
    const held = Math.min(variable.max, Math.max(variable.min, value));
    if (held !== value) (edge ??= { ...point })[variable.id] = held;
  }
  return edge;
};

/**
 * This function holds a value of a law past its measures. Each measure of a law is a cost, and no run measured the
 * cost past the edge. Thus the value is the higher of the value of the law and its value at the nearest edge. A
 * cost that falls with the load then stays flat past the edge, and a cost that rises keeps its law. A missing value
 * stays missing, and a missing value at the edge keeps the value of the law.
 */
export const heldValue = (value: number | undefined, edge: number | undefined): number | undefined =>
  value === undefined || edge === undefined || !Number.isFinite(edge) ? value : Math.max(value, edge);

/** This count is the most edge points that the cache keeps for one law. A law with one variable has at most two. */
const EDGE_POINTS = 64;

/** This cache keeps the values of each law at each edge point, one value for each row: the constants, then each replicate. */
const edges = new WeakMap<Law, Map<string, readonly (number | undefined)[]>>();

/**
 * This function gives the values of a law at an edge point, one for each row: row 0 with the constants, then each
 * replicate. Each load past the top of a variable has the same edge point. Thus a search past the measures evaluates
 * the law at the edge one time, and the cache gives the values after that.
 */
export const edgeValuesOf = (law: Law, edge: LoadPoint): readonly (number | undefined)[] => {
  const key = law.variables.map((variable) => edge[variable.id]).join(",");
  let byPoint = edges.get(law);
  const known = byPoint?.get(key);
  if (known !== undefined) return known;
  const names = law.constants.map((constant) => constant.id);
  const rows = [law.constants.map((constant) => constant.value), ...law.replicates];
  const values = valuesAt(law.form.program, rows.map((row) => recordOf(names, row, edge)));
  if (byPoint === undefined || byPoint.size >= EDGE_POINTS) edges.set(law, (byPoint = new Map()));
  byPoint.set(key, values);
  return values;
};

/** These values are the value of a law at a point with its constants, then with each replicate, and the variables outside their ranges. */
export interface PointValues {
  readonly values: readonly [number, ...number[]];
  readonly outside: readonly string[];
}

/**
 * This function evaluates a law at a load point with its constants, then with each replicate. The
 * point gives each variable of the law, and no other name.
 *
 * Past the range of a variable, each value holds, as heldValue tells.
 * It gives a problem for a point that the law cannot read, and for a value that is not finite.
 */
export const pointValuesOf = (law: Law, point: LoadPoint): Result<PointValues, LawProblem> => {
  const variables = law.variables.map((variable) => variable.id);
  const unknown = Object.keys(point).find((name) => !variables.includes(name));
  if (unknown !== undefined) return err(problem("point", unknown, `The law has no variable "${unknown}".`));
  const load: Record<string, number> = {};
  for (const name of variables) {
    const value = point[name];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return err(problem("point", name, `The point gives no finite value for the variable "${name}".`));
    }
    load[name] = value;
  }

  const names = law.constants.map((constant) => constant.id);
  const constants = law.constants.map((constant) => constant.value);
  const values = valuesOf(law.form.program, [recordOf(names, constants, load), ...law.replicates.map((row) => recordOf(names, row, load))]);
  if (values.tag === "err") return err(problem("value", "form.program", `The law has no value at this point: ${values.error}.`));
  const outside = law.variables
    .filter((variable) => (load[variable.id] as number) < variable.min || (load[variable.id] as number) > variable.max)
    .map((variable) => variable.id);
  const edge = outside.length === 0 ? undefined : edgePointOf(law, load);
  if (edge === undefined) return ok({ values: values.value as readonly [number, ...number[]], outside });
  const atEdge = edgeValuesOf(law, edge);
  const held = values.value.map((value, row) => heldValue(value, atEdge[row]) ?? value);
  return ok({ values: held as readonly number[] as readonly [number, ...number[]], outside });
};

/** This function gives the interval of some replicate values at the share `level`, made wider to hold `value`. */
export const intervalOf = (value: number, spread: readonly number[], level: number): Range => {
  // At a bend of a form, each replicate can be on one side of the value. The interval then starts at the value.
  const share = rangeOf(spread, level);
  return { low: Math.min(share.low, value), high: Math.max(share.high, value) };
};

/**
 * This function gives the value of a law at a load point, with its interval. The point gives each
 * variable of the law, and no other name.
 *
 * The function evaluates the program with the constants, then with each replicate. The interval is
 * the share `level` of the values of the replicates, made wider to hold the value.
 *
 * The option `spread` tells which residuals make the range `run` wider than the interval.
 *
 * The function gives a problem for a point that the law cannot read. It also gives a problem for a
 * level that the law cannot show, and for a value that is not finite.
 */
export const lawValue = (law: Law, point: LoadPoint, options: ValueOptions = {}): Result<LawValue, LawProblem> => {
  const level = options.level ?? DEFAULT_LEVEL;
  const noLevel = levelProblem(law, level, true);
  if (noLevel !== undefined) return err(noLevel);
  const evaluated = pointValuesOf(law, point);
  if (evaluated.tag === "err") return evaluated;
  const [value, ...spread] = evaluated.value.values;
  const interval = intervalOf(value, spread, level);
  const { band, spread: used } = bandOf(law, point, level, options.spread ?? "all");
  return ok({ value, unit: law.measure.unit, level, interval, run: runOf(law, interval, band), spread: used, outside: evaluated.value.outside });
};

/**
 * This function gives each constant of a law with the interval of its replicates. It gives a
 * problem for a level that the law cannot show.
 */
export const constantIntervals = (law: Law, options: LevelOptions = {}): Result<readonly ConstantInterval[], LawProblem> => {
  const level = options.level ?? DEFAULT_LEVEL;
  const noLevel = levelProblem(law, level, false);
  if (noLevel !== undefined) return err(noLevel);
  return ok(
    law.constants.map((constant, index) => ({
      id: constant.id,
      value: constant.value,
      level,
      interval: rangeOf(law.replicates.map((row) => row[index] as number), level),
    })),
  );
};
