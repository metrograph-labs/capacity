/**
 * This module gives the ceiling line of an app from its start brackets (CAP-114). A start bracket holds the starts of the
 * points of a start case at one heap limit. For each point, it has the starts and the failures. It also has the largest
 * value of a measure and the amount of a variable, for example the routes of alerts.
 *
 * The line gives the hold of each heap limit. The hold is the largest amount where each start of each point held, below a
 * share of the limit. A smooth law does not see the failure. Thus the line uses no law.
 *
 * A failed start gives no amount. Thus the hold compares the points by their inputs. A point with each input equal or
 * larger, and one input larger, has a larger amount.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Amounts, LimitSet } from "@mark1russell7/capacity";
import { readLimits } from "@mark1russell7/capacity/schema";
import { isRecord } from "@mark1russell7/optional/read";
import { convertible, valueIn, whyNotConvertible, type Quantity } from "@mark1russell7/quantity";
import type { Plan } from "./plan.ts";
import { startCaseOf, startRunsOf, type StartLimitRun } from "./start-limits.ts";
import { START_MEASURES, type StartMeasure } from "./start-measure.ts";
import type { StartTarget } from "./start.ts";
import type { LawJob } from "./manifest.ts";

/** This text is the format of a start bracket file. */
export const START_BRACKET_FORMAT = "capacity-start-bracket/1";
/** This text is the format of a line file. */
export const START_LINE_FORMAT = "capacity-line/1";
/** This folder holds the limit sets, the start brackets and the line files of the package `capacity`. */
export const LIMITS_FOLDER: string = fileURLToPath(new URL("../../capacity/limits/", import.meta.url));
/** This suffix is the suffix of a start bracket file. The name of the file is the id of its plan and the suffix. */
export const BRACKET_SUFFIX = ".bracket.json";
/** This suffix is the suffix of a line file. The name of the file is the id of its line and the suffix. */
export const LINE_SUFFIX = ".line.json";

/** A start bracket point is one point of a start case. It has the children of the arm and its A/A copy over the jobs and the rounds. */
export interface StartBracketPoint {
  readonly id: string;
  readonly at: Amounts;
  /** This count is the children of the point: the readings and the failures. */
  readonly starts: number;
  /** This count is the children that did not fit the target. */
  readonly failures: number;
  /** These kinds are the kinds of the failures, each one time, in order. */
  readonly kinds: readonly string[];
  /** This value is the largest value of the measure over the readings, in the unit of the measure, or null for no reading. */
  readonly worst: number | null;
  /** This amount is the amount of the variable that the readings gave, in the unit of the variable, or null for no reading. */
  readonly amount: number | null;
}

/** A start bracket holds the starts of each point of a start case at the heap limit of its target. They come from 5 or more CI runs. */
export interface StartBracket {
  readonly format: typeof START_BRACKET_FORMAT;
  readonly plan: string;
  readonly case: string;
  readonly subject: string;
  readonly app: string | null;
  readonly arm: string;
  readonly commit: string;
  readonly target: StartTarget;
  /** This ceiling is the heap limit of V8 on the target. */
  readonly ceiling: Quantity;
  /** This variable is a run variable of the app, from the line `amounts` of each reading. */
  readonly variable: { readonly id: string; readonly unit: string };
  readonly measure: { readonly id: StartMeasure; readonly unit: string };
  readonly runs: readonly StartLimitRun[];
  /** These names are the CPU models of the runs, each one time, in order. */
  readonly cpus: readonly string[];
  readonly points: readonly StartBracketPoint[];
}

/** The options of `startBracketOf`: the start case, the run variable of the amount and the measure of the ceiling. */
export interface StartBracketOptions {
  /** This id is the start case. The default is the only start case of the plan. */
  readonly case?: string;
  readonly variable: { readonly id: string; readonly unit: string };
  readonly measure: StartMeasure;
}

/**
 * This function gives the start bracket of a start case from the CI jobs of its plan. The jobs come from `readJobs`, and
 * `startRunsOf` reads their records. A failed child is a fact of the bracket, not a problem.
 *
 * It throws an `Error` for a case with no heap limit, and for two amounts of the variable at one point. It also throws
 * for a reading with no value of the measure or no amount of the variable.
 */
export const startBracketOf = (plan: Plan, jobs: readonly LawJob[], options: StartBracketOptions): StartBracket => {
  const value = startCaseOf(plan, options.case);
  const ceiling = value.target.heapLimit;
  if (ceiling === null) throw new Error(`The case "${value.id}" has no heap limit. A bracket needs the ceiling of its target.`);
  const arm = value.arms[0]?.id ?? "";
  const children = new Set([arm, `${arm}~aa`]);
  const unit = START_MEASURES[options.measure];
  const { id: variable, unit: variableUnit } = options.variable;
  const read = startRunsOf(plan, jobs, value);
  const points = value.points.map((point): StartBracketPoint => {
    const readings = read.flatMap(({ record }) => record.readings.filter((each) => each.point === point.id && children.has(each.arm)));
    const failed = read.flatMap(({ record }) => record.failures.filter((each) => each.case === point.id && children.has(each.arm)));
    const values = readings.map((reading) => {
      const amount = reading.measures[options.measure];
      if (amount === null || amount === undefined) throw new Error(`A reading of the arm "${reading.arm}" at the point "${point.id}" has no ${options.measure}.`);
      return valueIn(amount, unit);
    });
    const amounts = [
      ...new Set(
        readings.map((reading) => {
          const amount = reading.amounts?.[variable];
          if (amount === undefined) throw new Error(`A reading of the arm "${reading.arm}" at the point "${point.id}" has no amount of the variable "${variable}".`);
          return valueIn(amount, variableUnit);
        }),
      ),
    ];
    if (amounts.length > 1) throw new Error(`The readings of the point "${point.id}" give the amounts ${amounts.join(", ")} of "${variable}". A point has one amount.`);
    return {
      id: point.id,
      at: point.at,
      starts: readings.length + failed.length,
      failures: failed.length,
      kinds: [...new Set(failed.map((each) => each.kind))].sort(),
      worst: values.length === 0 ? null : Math.max(...values),
      amount: amounts[0] ?? null,
    };
  });
  return {
    format: START_BRACKET_FORMAT,
    plan: plan.id,
    case: value.id,
    subject: value.subject,
    app: value.app ?? null,
    arm,
    commit: value.arms[0]?.commit ?? "",
    target: value.target,
    ceiling,
    variable: options.variable,
    measure: { id: options.measure, unit },
    runs: read.map((each) => each.run),
    cpus: [...new Set(read.map((each) => each.run.cpu))].sort(),
    points,
  };
};

/** A bracket hold is the hold of one bracket at a headroom: the largest amount that held, and the points that did not hold. */
export interface BracketHold {
  /** This amount is the hold, in the unit of the variable. */
  readonly hold: number;
  /** This id is the point of the hold. */
  readonly held: string;
  /** This amount is the smallest amount of a point that did not hold, or null when no such point gave an amount. */
  readonly fail: number | null;
  /** These ids are the points that did not hold, in order. */
  readonly failed: readonly string[];
}

/** This function gives the inputs of a set of points that do not have one value at each point, in order. */
const varyingOf = (points: readonly StartBracketPoint[]): readonly string[] => {
  const names = [...new Set(points.flatMap((point) => Object.keys(point.at)))].sort();
  return names.filter((name) => new Set(points.map((point) => (point.at[name] === undefined ? "none" : JSON.stringify(point.at[name])))).size > 1);
};

/** This function tells if the point `low` is below the point `high`: each varying input equal or smaller, and one smaller. */
const isBelow = (low: StartBracketPoint, high: StartBracketPoint, inputs: readonly string[]): boolean => {
  let smaller = false;
  for (const name of inputs) {
    const a = low.at[name];
    const b = high.at[name];
    if (a === undefined || b === undefined || !convertible(a.unit, b.unit)) return false;
    const x = valueIn(a, b.unit);
    if (x > b.value) return false;
    if (x < b.value) smaller = true;
  }
  return smaller;
};

/**
 * This function gives the hold of a bracket at a headroom. A point holds when it has a start, no child failed, and its worst
 * value is not above `(1 - headroom)` times the ceiling. The hold is the largest amount of a point that holds, such that:
 *
 * - Each point with an amount that does not hold has a larger amount.
 * - Each point with no amount that does not hold is above a point with an equal or larger amount.
 *
 * It throws a `RangeError` for a headroom out of the range. It throws an `Error` for a ceiling that does not convert to
 * the unit of the measure, and for a bracket with no hold. Then the plan needs a smaller point.
 */
export const bracketHoldOf = (bracket: StartBracket, headroom: number): BracketHold => {
  if (!Number.isFinite(headroom) || headroom < 0 || headroom >= 1) throw new RangeError(`The headroom ${headroom} is not in the range from 0 to 1, with 1 not in the range.`);
  const { ceiling, measure } = bracket;
  if (!convertible(ceiling.unit, measure.unit)) {
    throw new Error(`The ceiling of "${bracket.plan}" is in "${ceiling.unit}", and the measure is in "${measure.unit}": ${whyNotConvertible(ceiling.unit, measure.unit) ?? "the units are different"}.`);
  }
  const top = (1 - headroom) * valueIn(ceiling, measure.unit);
  const holds = (point: StartBracketPoint): boolean => point.starts > 0 && point.failures === 0 && point.worst !== null && point.worst <= top;
  const inputs = varyingOf(bracket.points);
  const failed = bracket.points.filter((point) => !holds(point));
  // The amount of a point with no amount is larger than each amount of a point below it.
  const bound = (point: StartBracketPoint): number =>
    Math.max(0, ...bracket.points.filter((other) => other.amount !== null && isBelow(other, point, inputs)).map((other) => other.amount as number));
  const candidates = bracket.points.filter((point) => holds(point) && point.amount !== null).sort((a, b) => (b.amount as number) - (a.amount as number));
  const found = candidates.find((point) => failed.every((other) => (other.amount === null ? bound(other) >= (point.amount as number) : other.amount > (point.amount as number))));
  if (found === undefined) {
    throw new Error(`The bracket of "${bracket.plan}" holds no point at the headroom ${headroom}. The points that did not hold: ${failed.map((each) => each.id).join(", ")}. Add a smaller point.`);
  }
  const known = failed.flatMap((point) => (point.amount === null ? [] : [point.amount]));
  return {
    hold: found.amount as number,
    held: found.id,
    fail: known.length === 0 ? null : Math.min(...known),
    failed: failed.map((each) => each.id).sort(),
  };
};

/** A line spec tells the inputs of a line file: the plans of its brackets, and the limit that gives its headroom. */
export interface StartLineSpec {
  readonly format: typeof START_LINE_FORMAT;
  readonly id: string;
  readonly title: string;
  /** These ids are the plans of the brackets. The bracket of a plan is the file `<plan>.bracket.json` of the folder of the line. */
  readonly brackets: readonly string[];
  /** This id is the limit set of the headroom: the file `<limits>.limits.json` of the folder of the line. */
  readonly limits: string;
  readonly limit: string;
}

/** A line point is the hold of the bracket of one plan, at the ceiling of its target. */
export interface StartLinePoint extends BracketHold {
  readonly plan: string;
  /** This amount is the ceiling of the bracket, in the unit of the line. */
  readonly ceiling: number;
  readonly cpus: readonly string[];
}

/** A line file is a line spec with the hold of each bracket, in the order of the ceilings. The line comes from the brackets, not by hand. */
export interface StartLine extends StartLineSpec {
  readonly variable: { readonly id: string; readonly unit: string };
  readonly measure: { readonly id: string; readonly unit: string };
  /** This unit is the unit of each ceiling of the line: the unit of the ceiling of the first bracket. */
  readonly unit: string;
  readonly headroom: number;
  readonly points: readonly StartLinePoint[];
}

/**
 * This function gives the line of a spec from its brackets and the limit sets. The headroom comes from the limit of the spec,
 * thus the line and the scale rule of a service use one headroom.
 *
 * It throws an `Error` for a bracket or a limit that is not there, and for brackets of another variable or measure. It
 * also throws for a ceiling that does not convert, for two brackets with one ceiling, and for brackets that do not agree.
 * A smaller ceiling that holds an amount that a larger ceiling does not hold is a disagreement.
 */
export const startLineOf = (spec: StartLineSpec, brackets: readonly StartBracket[], limits: readonly LimitSet[]): StartLine => {
  const limit = limits.find((each) => each.id === spec.limits)?.limits.find((each) => each.id === spec.limit);
  if (limit === undefined) throw new Error(`The line "${spec.id}" names the limit "${spec.limit}" of the limit set "${spec.limits}", and no limit set has it.`);
  const chosen = spec.brackets.map((plan) => {
    const found = brackets.find((each) => each.plan === plan);
    if (found === undefined) throw new Error(`The line "${spec.id}" names the plan "${plan}", and it has no bracket.`);
    return found;
  });
  const first = chosen[0];
  if (first === undefined) throw new Error(`The line "${spec.id}" has no bracket.`);
  const unit = first.ceiling.unit;
  const points = chosen.map((bracket): StartLinePoint => {
    if (bracket.variable.id !== first.variable.id || bracket.variable.unit !== first.variable.unit || bracket.measure.id !== first.measure.id) {
      throw new Error(`The bracket of "${bracket.plan}" has another variable or measure than the bracket of "${first.plan}".`);
    }
    if (!convertible(bracket.ceiling.unit, unit)) throw new Error(`The ceiling of "${bracket.plan}" is in "${bracket.ceiling.unit}", not in "${unit}".`);
    return { plan: bracket.plan, ceiling: valueIn(bracket.ceiling, unit), cpus: bracket.cpus, ...bracketHoldOf(bracket, limit.headroom) };
  });
  points.sort((a, b) => a.ceiling - b.ceiling);
  points.forEach((low, index) => {
    for (const high of points.slice(index + 1)) {
      if (high.ceiling === low.ceiling) throw new Error(`The brackets of "${low.plan}" and "${high.plan}" have one ceiling, ${low.ceiling} ${unit}.`);
      if (high.fail !== null && high.fail <= low.hold) {
        throw new Error(`The brackets do not agree: "${low.plan}" holds ${low.hold} at ${low.ceiling} ${unit}, and "${high.plan}" fails at ${high.fail} at the larger ceiling ${high.ceiling} ${unit}.`);
      }
    }
  });
  return {
    format: spec.format,
    id: spec.id,
    title: spec.title,
    brackets: spec.brackets,
    limits: spec.limits,
    limit: spec.limit,
    variable: first.variable,
    measure: { id: first.measure.id, unit: first.measure.unit },
    unit,
    headroom: limit.headroom,
    points,
  };
};

/**
 * This function gives the point of a line for a ceiling: the point with the largest ceiling that is not above it. A ceiling
 * below each point gives undefined. A ceiling in another unit converts to the unit of the line. It throws a `RangeError`
 * for a ceiling that is not finite or does not convert.
 */
export const lineAt = (line: Pick<StartLine, "unit" | "points">, ceiling: Quantity): StartLinePoint | undefined => {
  if (!Number.isFinite(ceiling.value)) throw new RangeError("The ceiling is not a finite quantity.");
  if (!convertible(ceiling.unit, line.unit)) throw new RangeError(`The ceiling is in "${ceiling.unit}", and the line is in "${line.unit}".`);
  const value = valueIn(ceiling, line.unit);
  let found: StartLinePoint | undefined;
  for (const point of line.points) if (point.ceiling <= value && (found === undefined || point.ceiling > found.ceiling)) found = point;
  return found;
};

/** This function reads a JSON file of a format, or throws an `Error`. */
const readFormat = (file: string, format: string): Record<string, unknown> => {
  if (!existsSync(file)) throw new Error(`The file ${file} does not exist.`);
  const found: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!isRecord(found) || found["format"] !== format) throw new Error(`The file ${file} is not a file of the format "${format}".`);
  return found;
};

/** This function reads a start bracket file. It throws an `Error` for a file with no points. */
export const readStartBracket = (file: string): StartBracket => {
  const found = readFormat(file, START_BRACKET_FORMAT);
  if (!Array.isArray(found["points"]) || !isRecord(found["ceiling"])) throw new Error(`The start bracket ${file} has no points or no ceiling.`);
  return found as unknown as StartBracket;
};

/** This function gives the spec of a line file: its inputs, with no line. */
export const startLineSpecOf = (line: StartLineSpec): StartLineSpec => ({
  format: line.format,
  id: line.id,
  title: line.title,
  brackets: line.brackets,
  limits: line.limits,
  limit: line.limit,
});

/**
 * This function reads a line file, and it gives the line of its spec from the brackets and the limit set in its folder.
 * It throws an `Error` for a file that is not a line file, and for a problem of `startLineOf`.
 */
export const expectedStartLine = (file: string): { readonly read: StartLine; readonly expected: StartLine } => {
  const read = readFormat(file, START_LINE_FORMAT) as unknown as StartLine;
  const folder = join(file, "..");
  const brackets = read.brackets.map((plan) => readStartBracket(join(folder, `${plan}${BRACKET_SUFFIX}`)));
  const set = readLimits(JSON.parse(readFileSync(join(folder, `${read.limits}.limits.json`), "utf8")));
  if (set.tag === "err") throw new Error(`The limit set "${read.limits}" has problems: ${set.error.map((each) => `${each.path}: ${each.message}`).join(" ")}`);
  return { read, expected: startLineOf(startLineSpecOf(read), brackets, [set.value]) };
};
