import { err, ok, type Result } from "@mark1russell7/optional";
import { divideUnits } from "@mark1russell7/quantity";
import type { Law, LawProblem } from "./law.ts";
import { constantIntervals, type LevelOptions, type Range } from "./value.ts";

/**
 * A drift verdict tells what the interval of a slope gives.
 *
 * - `none`: the interval holds zero. The runs show no drift.
 * - `rise`: the full interval is above zero. For the memory of a process over its age, this is a leak.
 * - `fall`: the full interval is below zero.
 */
export type DriftVerdict = "none" | "rise" | "fall";

/** A law drift is the steady change of a measure for each unit of its variable, with its interval and its verdict. */
export interface LawDrift {
  /** This id is the variable of the law, for example the age of a process. */
  readonly variable: string;
  readonly verdict: DriftVerdict;
  /** This rate is the slope of the law after its warm-up, in the unit `unit`. */
  readonly rate: number;
  readonly interval: Range;
  /** This unit is the unit of the measure divided by the unit of the variable, for example `B/s`. */
  readonly unit: string;
  readonly level: number;
}

/**
 * These forms of the catalog have one steady slope over their full range, after a warm-up that settles. The value is the id of the constant
 * of the slope.
 */
const SLOPE_OF: Readonly<Record<string, string>> = { linear: "slope", drift: "drift" };

/**
 * This function gives the drift of a law of one variable: its steady slope, with the interval of the bootstrap replicates.
 * A slope with an interval that holds zero is no drift. A slope with its full interval above zero is a rise, with its rate.
 *
 * The law must have the form `linear` or `drift` of the catalog. The warm-up of the form `drift` is not part of the rate. The function gives a
 * problem for each other form, for a law of more variables and for a level that the replicates cannot show.
 */
export const lawDrift = (law: Law, options: LevelOptions = {}): Result<LawDrift, LawProblem> => {
  const [variable, ...others] = law.variables;
  if (variable === undefined || others.length > 0) {
    return err({ code: "shape", path: "variables", message: `The law has ${law.variables.length} variables. A drift is the slope of a law of one variable.` });
  }
  const id = Object.hasOwn(SLOPE_OF, law.form.id) ? SLOPE_OF[law.form.id] : undefined;
  if (id === undefined) {
    return err({ code: "shape", path: "form.id", message: `The form "${law.form.id}" has no steady slope. The forms with a drift are ${Object.keys(SLOPE_OF).join(" and ")}.` });
  }
  const intervals = constantIntervals(law, options);
  if (intervals.tag === "err") return intervals;
  const found = intervals.value.find((each) => each.id === id);
  if (found === undefined) return err({ code: "constant", path: "constants", message: `The law has no constant "${id}".` });
  const { low, high } = found.interval;
  const verdict: DriftVerdict = low > 0 ? "rise" : high < 0 ? "fall" : "none";
  return ok({ variable: variable.id, verdict, rate: found.value, interval: found.interval, unit: divideUnits(law.measure.unit, variable.unit), level: found.level });
};
