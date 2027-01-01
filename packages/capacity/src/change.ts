import { err, ok, type Result } from "@mark1russell7/optional";
import { DEFAULT_LEVEL, type Law, type LawProblem } from "./law.ts";
import { intervalOf, levelProblem, pointValuesOf, type LevelOptions, type LoadPoint, type Range } from "./value.ts";

/** A law change is the difference of two values of a law: the value at the last load point less the value at the first. */
export interface LawChange {
  readonly change: number;
  /** This range is the doubt of the change. Each replicate gives the two values, thus a doubt that they share goes out. */
  readonly interval: Range;
  readonly unit: string;
  readonly level: number;
}

/**
 * This function gives the change of a law from one load point to a different one, with the interval of its replicates.
 * Divide the change by the count of the added parts to get the cost of one part, for example of one check.
 *
 * The function gives a problem for a level that the replicates cannot show, and for a point with no value.
 */
export const lawChange = (law: Law, from: LoadPoint, to: LoadPoint, options: LevelOptions = {}): Result<LawChange, LawProblem> => {
  const { level = DEFAULT_LEVEL } = options;
  const bad = levelProblem(law, level, false);
  if (bad !== undefined) return err(bad);
  const first = pointValuesOf(law, from);
  if (first.tag === "err") return first;
  const last = pointValuesOf(law, to);
  if (last.tag === "err") return last;
  const [change, ...replicates] = last.value.values.map((value, row) => value - (first.value.values[row] as number)) as [number, ...number[]];
  return ok({ change, interval: intervalOf(change, replicates, level), unit: law.measure.unit, level });
};

/** A law difference tells how a cost changed from an older law to a newer law of the same measure, at one load point. */
export interface LawDifference extends LawChange {
  readonly before: number;
  readonly after: number;
  /** This value is the change as a share of the older value, with its interval. A law that can be zero or less at the point has no share. */
  readonly share?: { readonly value: number; readonly interval: Range };
}

/**
 * This function gives the change of the cost at a load point from the law `before` to the law `after`, with its interval. A cost that got larger
 * has a positive change. The two laws come from different runs. Thus each pair of replicates, one of each law, gives one value of the change.
 *
 * The function gives a problem for two units and for a point that a law cannot read. A level that the replicates of a law cannot show is a problem too.
 */
export const lawDifference = (before: Law, after: Law, point: LoadPoint, options: LevelOptions = {}): Result<LawDifference, LawProblem> => {
  const { level = DEFAULT_LEVEL } = options;
  if (before.measure.unit !== after.measure.unit) {
    return err({ code: "unit", path: "measure.unit", message: `The older law has the unit "${before.measure.unit}", and the newer law has the unit "${after.measure.unit}".` });
  }
  const bad = levelProblem(before, level, false) ?? levelProblem(after, level, false);
  if (bad !== undefined) return err(bad);
  const older = pointValuesOf(before, point);
  if (older.tag === "err") return older;
  const newer = pointValuesOf(after, point);
  if (newer.tag === "err") return newer;
  const [from, ...olds] = older.value.values;
  const [to, ...news] = newer.value.values;
  const pairs = olds.slice(0, news.length).map((value, row) => [value, news[row] as number] as const);
  const change = to - from;
  const found = { before: from, after: to, change, interval: intervalOf(change, pairs.map(([a, b]) => b - a), level), unit: after.measure.unit, level };
  if (from <= 0 || pairs.some(([a]) => a <= 0)) return ok(found);
  return ok({ ...found, share: { value: change / from, interval: intervalOf(change / from, pairs.map(([a, b]) => (b - a) / a), level) } });
};
