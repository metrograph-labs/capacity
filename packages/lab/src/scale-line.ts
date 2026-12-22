/**
 * This module gives the scale line of an app: the load that one instance holds, from the laws of the app. A scale line is a
 * line file of the format `capacity-line/1`. Each point is one instance file. For each variable of the line, the point has
 * the hold of one copy, the estimate and the limit that binds first.
 *
 * The other line files come from start brackets (`start-line.ts`). A scale line comes from `countReach` over the laws, the
 * compositions and the limits of the package `capacity`. Thus an app reads the answer, and it does not fit a law.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { countReach, isLawTerm, type Amounts, type Catalog, type Composition, type InstanceType, type LimitSet, type ScaleModel } from "@mark1russell7/capacity";
import { readInstance, readLimits } from "@mark1russell7/capacity/schema";
import { isRecord } from "@mark1russell7/optional/read";
import { convertible, valueIn } from "@mark1russell7/quantity";
import { readCompositions, readLaws } from "./jobs.ts";
import { START_LINE_FORMAT } from "./start-line.ts";

/** This number is the largest amount of a variable that the search of a scale line reads. */
export const SCALE_LINE_MOST = 100_000;

/** A scale line spec tells the inputs of a scale line: the instances, the compositions, the limits and the variables. */
export interface ScaleLineSpec {
  readonly format: typeof START_LINE_FORMAT;
  readonly id: string;
  readonly title: string;
  /** These ids are instance files of the folder `instances`. */
  readonly instances: readonly string[];
  /** This id is the folder of the compositions, for example `alerts-runtime/xeon-6975p-c`. Each composition of the folder gives one measure. */
  readonly compositions: string;
  /** This id is the limit set of the folder `limits`. */
  readonly limits: string;
  /** These amounts hold each other variable of the laws. A variable with no amount stays at the base point of its law. */
  readonly given: Amounts;
  readonly variables: readonly { readonly id: string; readonly unit: string }[];
}

/** A scale hold is the amount of one variable that one instance holds, with each other variable at its base. */
export interface ScaleHold {
  /** This amount is the amount to use. It is the low end of the interval, and it is not past the end of the laws. */
  readonly hold: number;
  /** This amount is the low end of the interval of the reach. Null is past the search. */
  readonly low: number | null;
  /** This amount is the reach of the estimate. Null is past the search. */
  readonly estimate: number | null;
  /** This id is the limit that binds first. Null tells that no limit binds in the search. */
  readonly binding: string | null;
  /** This amount is the end of the laws: the smallest range end of the variable over the laws of the compositions. */
  readonly end: number;
  /** This flag tells that the estimate is past the end of the laws. Then `hold` is an amount that the lab measured. */
  readonly extrapolated: boolean;
}

/** A scale line point is one instance: its CPU, its memory and its heap limit, with the hold of each variable. */
export interface ScaleLinePoint {
  readonly instance: string;
  /** This number is the CPU in `{core}`. */
  readonly cpu: number;
  /** This number is the memory ceiling, in the unit of the line. */
  readonly memory: number;
  /** This number is the heap limit of V8, in the unit of the line. */
  readonly heap: number;
  /** The key of each hold is the id of its variable. */
  readonly holds: Readonly<Record<string, ScaleHold>>;
}

/** A scale line is its spec with the points of its instances, in the order of the memory. The line comes from the laws, not by hand. */
export interface ScaleLine extends ScaleLineSpec {
  /** This unit is the unit of the memory and the heap of each point. */
  readonly unit: "B";
  readonly points: readonly ScaleLinePoint[];
}

/** The parts of the package `capacity` that a scale line reads. */
export interface ScaleLineParts {
  readonly instances: readonly InstanceType[];
  readonly limits: readonly LimitSet[];
  readonly catalog: Catalog;
}

/** This function gives an amount of an instance in a unit, or throws an `Error`. */
const resourceOf = (instance: InstanceType, resource: string, unit: string): number => {
  const amount = instance.resources[resource];
  if (amount === undefined || !convertible(amount.unit, unit)) throw new Error(`The instance "${instance.id}" has no resource "${resource}" in "${unit}".`);
  return valueIn(amount, unit);
};

/** This function gives the smallest range end of a variable over the laws of the compositions, or throws when no law reads it. */
const endOf = (variable: ScaleLineSpec["variables"][number], compositions: readonly Composition[], catalog: Catalog): number => {
  const names = new Set(compositions.flatMap((each) => each.terms.filter(isLawTerm).map((term) => term.law)));
  const ends = catalog.laws
    .filter((law) => names.has(law.id))
    .flatMap((law) => law.variables)
    .filter((each) => each.id === variable.id)
    .map((each) => valueIn({ value: each.max, unit: each.unit }, variable.unit));
  if (ends.length === 0) throw new Error(`No law of the compositions reads the variable "${variable.id}".`);
  return Math.min(...ends);
};

/** This function rounds an amount down to a whole amount. A hold is a count, for example of persons. */
const down = (value: number | null): number | null => (value === null ? null : Math.floor(value));

/**
 * This function gives the scale line of a spec. For each instance and each variable, `countReach` gives the load of one copy
 * with an interval. The hold is the low end of the interval, and it is not past the end of the laws.
 *
 * It throws an `Error` for an instance, a limit set or a variable that is not there, and for a problem of `countReach`.
 */
export const scaleLineOf = (spec: ScaleLineSpec, parts: ScaleLineParts): ScaleLine => {
  const { catalog } = parts;
  const set = parts.limits.find((each) => each.id === spec.limits);
  if (set === undefined) throw new Error(`The line "${spec.id}" names the limit set "${spec.limits}", and it is not there.`);
  const compositions = compositionsOf(catalog, spec.compositions);
  const ends = spec.variables.map((variable) => endOf(variable, compositions, catalog));
  const points = spec.instances.map((id): ScaleLinePoint => {
    const instance = parts.instances.find((each) => each.id === id);
    if (instance === undefined) throw new Error(`The line "${spec.id}" names the instance "${id}", and it has no file.`);
    const model: ScaleModel = { instance, limits: set.limits, compositions, catalog };
    const holds = spec.variables.map((variable, index): [string, ScaleHold] => {
      const reach = countReach(model, 1, { classes: [], levels: { [variable.id]: { value: 1, unit: variable.unit } } }, { given: spec.given, most: SCALE_LINE_MOST });
      if (reach.tag === "err") throw new Error(`The instance "${id}" has no reach of "${variable.id}": ${reach.error.path}: ${reach.error.message}`);
      const { factor, binding } = reach.value;
      const end = ends[index] as number;
      const low = down(factor.interval.low);
      return [
        variable.id,
        { hold: Math.min(low ?? end, end), low, estimate: down(factor.value), binding, end, extrapolated: factor.value === null || factor.value > end },
      ];
    });
    return { instance: id, cpu: resourceOf(instance, "cpu", "{core}"), memory: resourceOf(instance, "memory", "B"), heap: resourceOf(instance, "heap", "B"), holds: Object.fromEntries(holds) };
  });
  points.sort((a, b) => a.memory - b.memory);
  return { ...scaleLineSpecOf(spec), unit: "B", points };
};

/** This function gives the spec of a scale line: its inputs, with no point. */
export const scaleLineSpecOf = (line: ScaleLineSpec): ScaleLineSpec => ({
  format: line.format,
  id: line.id,
  title: line.title,
  instances: line.instances,
  compositions: line.compositions,
  limits: line.limits,
  given: line.given,
  variables: line.variables,
});

/** This function reads a JSON file, or throws an `Error` when it is not there. */
const readJson = (file: string): unknown => {
  if (!existsSync(file)) throw new Error(`The file ${file} does not exist.`);
  return JSON.parse(readFileSync(file, "utf8"));
};

/**
 * This function reads the parts of a scale query from the folder of the package `capacity`. The parts are the instance
 * files, one limit set, each law and each composition. It throws an `Error` for a file that is not there or not correct.
 */
export const scalePartsOf = (root: string, instances: readonly string[], limits: string): ScaleLineParts => {
  const set = readLimits(readJson(join(root, "limits", `${limits}.limits.json`)));
  if (set.tag === "err") throw new Error(`The limit set "${limits}" is not correct: ${set.error[0]?.message ?? ""}`);
  const types = instances.map((id) => {
    const instance = readInstance(readJson(join(root, "instances", `${id}.instance.json`)));
    if (instance.tag === "err") throw new Error(`The instance "${id}" is not correct: ${instance.error[0]?.message ?? ""}`);
    return instance.value;
  });
  return { instances: types, limits: [set.value], catalog: { laws: readLaws(join(root, "laws")), compositions: readCompositions(join(root, "compositions")) } };
};

/** This function gives the compositions of a folder of the catalog, for example `alerts-runtime/xeon-6975p-c`. */
export const compositionsOf = (catalog: Catalog, folder: string): readonly Composition[] =>
  (catalog.compositions ?? []).filter((each) => each.id.startsWith(`${folder}/`));

/** This function tells if a line file is a scale line. A scale line names its instances, and a start line names its brackets. */
export const isScaleLine = (file: string): boolean => {
  const found = readJson(file);
  return isRecord(found) && found["format"] === START_LINE_FORMAT && Array.isArray(found["instances"]);
};

/**
 * This function reads a scale line, and it gives the line of its spec. The laws, the compositions, the instances and the
 * limits come from the package of the file.
 *
 * It throws an `Error` for a file that is not a scale line, and for a file of the package with a problem. It also throws
 * for a problem of `scaleLineOf`.
 */
export const expectedScaleLine = (file: string): { readonly read: ScaleLine; readonly expected: ScaleLine } => {
  if (!isScaleLine(file)) throw new Error(`The file ${file} is not a scale line of the format "${START_LINE_FORMAT}".`);
  const read = readJson(file) as ScaleLine;
  return { read, expected: scaleLineOf(scaleLineSpecOf(read), scalePartsOf(join(file, "..", ".."), read.instances, read.limits)) };
};
