/**
 * This module gives a ceiling line. A ceiling line has one point for each law of a set. Each law has its ceiling in one of
 * its conditions, for example `heap.limit`. The point of a law is the load where the law reaches a share of that ceiling.
 *
 * Thus the laws of the heap peak of a start at three heap limits give the routes that each heap limit holds. A copy with
 * a ceiling between two points of the line takes the point below its ceiling (`lineAt`).
 */
import { err, ok, type Result } from "@mark1russell7/optional";
import { convertible, isQuantity, valueIn, whyNotConvertible, type Quantity } from "@mark1russell7/quantity";
import { lawReach, type KneeOptions, type OpenRange } from "./knee.ts";
import type { LimitSet } from "./instance.ts";
import { DEFAULT_LEVEL, type Law, type LawProblem } from "./law.ts";

/** This text is the format of a ceiling line. */
export const LINE_FORMAT = "capacity-line/1";

/**
 * A line point is the reach of one law at a share of its ceiling. The ceiling is in the unit of the line. The `amount` is
 * the share of the ceiling, in the unit of the measure. The `line` is the load where the law reaches the amount.
 *
 * The `interval` is the interval of the line at the level of the line. The `hold` is its low end: the load that the
 * ceiling holds at that level. The flag `outside` tells that the line is outside the range of the variable.
 */
export interface LinePoint {
  readonly law: string;
  readonly ceiling: number;
  readonly amount: number;
  readonly line: number;
  readonly interval: OpenRange;
  readonly hold: number;
  readonly outside: boolean;
}

/** A line input tells the laws of a line, the variable of the search, the condition of the ceiling and the headroom. */
export interface LineInput {
  readonly laws: readonly Law[];
  readonly variable: string;
  readonly condition: string;
  readonly headroom: number;
}

/** A ceiling line holds its points in the order of their ceilings, with the facts that the points share. */
export interface CeilingLine {
  readonly variable: { readonly id: string; readonly unit: string };
  readonly measure: { readonly id: string; readonly unit: string };
  readonly condition: string;
  /** This unit is the unit of each ceiling of the line: the unit of the ceiling of the first law. */
  readonly unit: string;
  readonly headroom: number;
  readonly level: number;
  readonly points: readonly LinePoint[];
}

const problem = (code: LawProblem["code"], path: string, message: string): LawProblem => ({ code, path, message });

/** This function gives the ceiling of a law from its condition, or a problem when the condition is not a quantity. */
const ceilingOf = (law: Law, condition: string, path: string): Result<Quantity, LawProblem> => {
  const value = law.conditions[condition];
  if (!isQuantity(value) || !Number.isFinite(value.value) || value.value <= 0) {
    return err(problem("condition", `${path}.conditions.${condition}`, `The law "${law.id}" has no ceiling: its condition "${condition}" is not a positive quantity.`));
  }
  return ok(value);
};

/**
 * This function gives the ceiling line of a set of laws. For each law, the point is the first load along the variable
 * where the law is above `(1 - headroom)` times its ceiling (`lawReach`). The options are the options of `lawReach`.
 *
 * The laws must have one measure and the variable. Each ceiling must convert to the unit of the first ceiling. Two laws
 * with one ceiling give a problem. A larger ceiling must give a larger line, otherwise the laws do not agree. A law
 * that holds the amount on all of the search gives a problem, because the line is past the end of the search.
 */
export const ceilingLine = (input: LineInput, options: KneeOptions = {}): Result<CeilingLine, LawProblem> => {
  const { laws, variable, condition, headroom } = input;
  if (!Number.isFinite(headroom) || headroom < 0 || headroom >= 1) {
    return err(problem("range", "headroom", `The headroom ${headroom} is not in the range from 0 to 1, with 1 not in the range.`));
  }
  const first = laws[0];
  if (first === undefined) return err(problem("shape", "laws", "The line has no law."));
  const firstCeiling = ceilingOf(first, condition, "laws[0]");
  if (firstCeiling.tag === "err") return firstCeiling;
  const unit = firstCeiling.value.unit;
  const target = first.variables.find((each) => each.id === variable);
  if (target === undefined) return err(problem("shape", "laws[0].variables", `The law "${first.id}" has no variable "${variable}".`));
  const points: LinePoint[] = [];
  let level = options.level ?? DEFAULT_LEVEL;
  for (const [index, law] of laws.entries()) {
    const path = `laws[${index}]`;
    if (law.measure.id !== first.measure.id || law.measure.unit !== first.measure.unit) {
      return err(problem("unit", `${path}.measure`, `The law "${law.id}" has the measure "${law.measure.id}" in "${law.measure.unit}", not the measure of the first law.`));
    }
    const ceiling = ceilingOf(law, condition, path);
    if (ceiling.tag === "err") return ceiling;
    if (!convertible(ceiling.value.unit, unit)) {
      const why = whyNotConvertible(ceiling.value.unit, unit) ?? "the units are different";
      return err(problem("unit", `${path}.conditions.${condition}`, `The ceiling of "${law.id}" is in "${ceiling.value.unit}", not in "${unit}": ${why}.`));
    }
    const amount: Quantity = { value: ceiling.value.value * (1 - headroom), unit: ceiling.value.unit };
    const reach = lawReach(law, variable, amount, options);
    if (reach.tag === "err") return err({ ...reach.error, path: `${path}.${reach.error.path}` });
    const { crossing } = reach.value;
    if (crossing.value === null || crossing.interval.low === null) {
      return err(problem("knee", path, `The law "${law.id}" holds ${amount.value} ${amount.unit} on all of the search: the line is past the end of the search.`));
    }
    level = reach.value.level;
    points.push({
      law: law.id,
      ceiling: valueIn(ceiling.value, unit),
      amount: reach.value.amount,
      line: crossing.value,
      interval: crossing.interval,
      hold: crossing.interval.low,
      outside: crossing.outside,
    });
  }
  points.sort((a, b) => a.ceiling - b.ceiling);
  for (let index = 1; index < points.length; index += 1) {
    const below = points[index - 1] as LinePoint;
    const above = points[index] as LinePoint;
    if (above.ceiling === below.ceiling) {
      return err(problem("condition", "laws", `The laws "${below.law}" and "${above.law}" have one ceiling, ${above.ceiling} ${unit}.`));
    }
    if (above.line <= below.line) {
      return err(problem("value", "laws", `The ceiling ${above.ceiling} ${unit} gives the line ${above.line}, and the smaller ceiling ${below.ceiling} ${unit} gives ${below.line}.`));
    }
  }
  return ok({
    variable: { id: target.id, unit: target.unit },
    measure: { id: first.measure.id, unit: first.measure.unit },
    condition,
    unit,
    headroom,
    level,
    points,
  });
};

/**
 * This function gives the point of a line for a ceiling: the point with the largest ceiling that is not above it. A
 * ceiling below each point of the line gives no point (`undefined`). A ceiling in another unit converts to the unit of
 * the line. A ceiling that does not convert gives a problem.
 */
export const lineAt = (line: Pick<CeilingLine, "unit" | "points">, ceiling: Quantity): Result<LinePoint | undefined, LawProblem> => {
  if (!isQuantity(ceiling) || !Number.isFinite(ceiling.value)) return err(problem("value", "ceiling", "The ceiling is not a finite quantity."));
  if (!convertible(ceiling.unit, line.unit)) {
    const why = whyNotConvertible(ceiling.unit, line.unit) ?? "the units are different";
    return err(problem("unit", "ceiling", `The ceiling is in "${ceiling.unit}", and the line is in "${line.unit}": ${why}.`));
  }
  const value = valueIn(ceiling, line.unit);
  let found: LinePoint | undefined;
  for (const point of line.points) if (point.ceiling <= value && (found === undefined || point.ceiling > found.ceiling)) found = point;
  return ok(found);
};

/**
 * A line spec tells the inputs of a line file. The headroom comes from the limit `limit` of the limit set `limits`, thus
 * the line and the scale rule of a service use one headroom. Each law of `laws` is the id of a law file.
 */
export interface LineSpec {
  readonly format: typeof LINE_FORMAT;
  readonly id: string;
  readonly title: string;
  readonly laws: readonly string[];
  readonly variable: string;
  readonly condition: string;
  readonly limits: string;
  readonly limit: string;
}

/** A line file is a line spec with its ceiling line. The line comes from the spec and the law files, never by hand. */
export interface LineFile extends LineSpec {
  readonly line: CeilingLine;
}

/** The catalog of a line file holds the law files and the limit sets that its spec names. */
export interface LineCatalog {
  readonly laws: readonly Law[];
  readonly limits: readonly LimitSet[];
}

/**
 * This function gives the line file of a spec from a catalog. Each law of the spec and the limit of the spec must be in
 * the catalog. The other problems are the problems of `ceilingLine`. The options are the options of `lawReach`.
 */
export const lineFileOf = (spec: LineSpec, catalog: LineCatalog, options: KneeOptions = {}): Result<LineFile, LawProblem> => {
  const laws: Law[] = [];
  for (const [index, id] of spec.laws.entries()) {
    const law = catalog.laws.find((each) => each.id === id);
    if (law === undefined) return err(problem("id", `laws[${index}]`, `The catalog has no law "${id}".`));
    laws.push(law);
  }
  const limit = catalog.limits.find((each) => each.id === spec.limits)?.limits.find((each) => each.id === spec.limit);
  if (limit === undefined) return err(problem("id", "limit", `The catalog has no limit "${spec.limit}" in the limit set "${spec.limits}".`));
  const line = ceilingLine({ laws, variable: spec.variable, condition: spec.condition, headroom: limit.headroom }, options);
  if (line.tag === "err") return line;
  return ok({ ...spec, line: line.value });
};
