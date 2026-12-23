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
