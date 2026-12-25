/**
 * This module makes the reach files of the package `capacity`. A reach file answers questions about the laws of one start
 * plan: at which amount of the variable does a law pass a limit? For example, at which count of events does a full fold of
 * alerts pass 60 minutes? An app reads the answer, and it fits no law.
 *
 * A reach file can also hold the opposite question, a need: which amount does a law give at one amount of the variable? For
 * example, which memory does a burst of 34.7 events each second need?
 *
 * The questions are in the file before the laws are in the catalog. Then the list of the answers is empty, and an empty list
 * is no read. A test compares the file with the laws, thus it fails when laws come and the answers stay empty.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { lawReach, lawValue, type Law } from "@mark1russell7/capacity";
import { isRecord } from "@mark1russell7/optional/read";
import { convertible, valueIn, type Quantity } from "@mark1russell7/quantity";
import { readLaws } from "./jobs.ts";

/** This text is the format of a reach file. */
export const REACH_FORMAT = "capacity-reach/1";
/** This suffix is the suffix of a reach file of the folder `limits`. The name of the file is the id of the file and the suffix. */
export const REACH_SUFFIX = ".reach.json";

/** A reach question names a law of the plan and the amount that the law passes. */
export interface ReachQuestion {
  readonly id: string;
  readonly title: string;
  /** This name is the last part of the id of the law, for example `ready`. */
  readonly law: string;
  readonly amount: Quantity;
}

/** A reach need names a law of the plan and an amount of the variable. The answer is the value of the law there. */
export interface ReachNeed {
  readonly id: string;
  readonly title: string;
  /** This name is the last part of the id of the law, for example `watch-peak`. */
  readonly law: string;
  /** This amount is the amount of the variable of the file. */
  readonly at: Quantity;
}

/** A reach spec tells the inputs of a reach file: the start plan of the laws, the variable and the questions. */
export interface ReachSpec {
  readonly format: typeof REACH_FORMAT;
  readonly id: string;
  readonly title: string;
  /** This id is the folder of the laws, `<subject>/<plan>`. The laws of each CPU model of the folder give answers. */
  readonly plan: string;
  /** This id is the arm of the laws. */
  readonly arm: string;
  readonly variable: { readonly id: string; readonly unit: string };
  /** This amount is the end of the search, in the unit of the variable. */
  readonly to: number;
  readonly questions: readonly ReachQuestion[];
  /** These questions ask for the value of a law at an amount of the variable. A file with none has no field `needs`. */
  readonly needs?: readonly ReachNeed[];
}

/** A reach answer is the reach of one question on one CPU model, in the unit of the variable. Null is past the end of the search. */
export interface ReachAnswer {
  readonly question: string;
  readonly law: string;
  readonly cpu: string;
  /** This text is the commit of the app that the law measures, or null for a law with no such condition. */
  readonly commit: string | null;
  /** This amount is the largest whole amount where the law holds the limit. */
  readonly reach: number | null;
  readonly low: number | null;
  readonly high: number | null;
  /** This amount is the end of the range of the law. */
  readonly end: number;
  /** With true, the reach is past the end of the law. Then it is a forecast. */
  readonly extrapolated: boolean;
}

/** A reach amount is the value of one need on one CPU model, with its interval, in the unit of the law. */
export interface ReachAmount {
  readonly need: string;
  readonly law: string;
  readonly cpu: string;
  /** This text is the commit of the app that the law measures, or null for a law with no such condition. */
  readonly commit: string | null;
  readonly value: number;
  readonly low: number;
  readonly high: number;
  readonly unit: string;
  /** With true, the amount of the variable is out of the range of the law. Then the value is a forecast. */
  readonly extrapolated: boolean;
}

/** A reach file is a reach spec with its answers. The answers come from the laws, not by hand. */
export interface ReachFile extends ReachSpec {
  readonly answers: readonly ReachAnswer[];
  /** This list has the answers of the needs. A file with no field `needs` has no list. */
  readonly amounts?: readonly ReachAmount[];
}

const down = (value: number | null): number | null => (value === null ? null : Math.floor(value));

/** This function gives the spec of a reach file: its inputs, with no answer. */
export const reachSpecOf = (file: ReachSpec): ReachSpec => ({
  format: file.format,
  id: file.id,
  title: file.title,
  plan: file.plan,
  arm: file.arm,
  variable: file.variable,
  to: file.to,
  questions: file.questions,
  ...(file.needs === undefined ? {} : { needs: file.needs }),
});

/** This function gives the commit of the app that a law measures, or null. */
const commitOf = (law: Law): string | null => (typeof law.conditions["commit"] === "string" ? law.conditions["commit"] : null);

/**
 * This function gives the reach file of a spec from the laws. The order of the answers is the order of the questions, then
 * of the ids of the laws. The laws are those of the first start. A plan with no law gives no answer.
 *
 * It throws an `Error` for a plan that has laws but no law of a question or a need. It also throws for a problem of `lawReach` or of
 * `lawValue`.
 */
export const reachFileOf = (spec: ReachSpec, laws: readonly Law[]): ReachFile => {
  const own = laws.filter((law) => {
    const [subject, plan, , arm, start] = law.id.split("/");
    return `${subject}/${plan}` === spec.plan && arm === spec.arm && start === "first";
  });
  const { id: variable, unit } = spec.variable;
  /** This function gives the laws of one name with their variable, in the order of the ids. */
  const lawsOf = (name: string, what: string): readonly { readonly law: Law; readonly read: Law["variables"][number] }[] => {
    const found = own.filter((law) => law.id.split("/").at(-1) === name).sort((a, b) => (a.id < b.id ? -1 : 1));
    if (found.length === 0 && own.length > 0) throw new Error(`The plan "${spec.plan}" has laws, and it has no law "${name}" for ${what}.`);
    return found.map((law) => {
      const read = law.variables.find((each) => each.id === variable);
      if (read === undefined || !convertible(read.unit, unit)) throw new Error(`The law "${law.id}" does not read the variable "${variable}" in "${unit}".`);
      return { law, read };
    });
  };
  const answers = spec.questions.flatMap((question): readonly ReachAnswer[] =>
    lawsOf(question.law, `the question "${question.id}"`).map(({ law, read }): ReachAnswer => {
      const inUnit = (value: number): number => valueIn({ value, unit: read.unit }, unit);
      const reach = lawReach(law, variable, question.amount, { to: valueIn({ value: spec.to, unit }, read.unit) });
      if (reach.tag === "err") throw new Error(`The law "${law.id}" has no reach for "${question.id}": ${reach.error.path}: ${reach.error.message}`);
      const { value, interval, outside } = reach.value.crossing;
      const amount = (each: number | null): number | null => down(each === null ? null : inUnit(each));
      return {
        question: question.id,
        law: law.id,
        cpu: law.noise.cpu,
        commit: commitOf(law),
        reach: amount(value),
        low: amount(interval.low),
        high: amount(interval.high),
        end: inUnit(read.max),
        extrapolated: value === null || outside,
      };
    }),
  );
  if (spec.needs === undefined) return { ...reachSpecOf(spec), answers };
  const amounts = spec.needs.flatMap((need): readonly ReachAmount[] =>
    lawsOf(need.law, `the need "${need.id}"`).map(({ law, read }): ReachAmount => {
      if (!convertible(need.at.unit, read.unit)) throw new Error(`The need "${need.id}" is at an amount in "${need.at.unit}", and the variable "${variable}" is in "${read.unit}".`);
      const found = lawValue(law, { [variable]: valueIn(need.at, read.unit) });
      if (found.tag === "err") throw new Error(`The law "${law.id}" has no value for "${need.id}": ${found.error.path}: ${found.error.message}`);
      const { value, interval, unit: measured, outside } = found.value;
      return { need: need.id, law: law.id, cpu: law.noise.cpu, commit: commitOf(law), value, low: interval.low, high: interval.high, unit: measured, extrapolated: outside.length > 0 };
    }),
  );
  return { ...reachSpecOf(spec), answers, amounts };
};

/** This function reads a reach file, or it throws an `Error` for a file of a different format. */
export const readReachFile = (file: string): ReachFile => {
  if (!existsSync(file)) throw new Error(`The file ${file} does not exist.`);
  const found: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!isRecord(found) || found["format"] !== REACH_FORMAT || !Array.isArray(found["questions"])) throw new Error(`The file ${file} is not a file of the format "${REACH_FORMAT}".`);
  return found as unknown as ReachFile;
};

/** This function reads a reach file, and it gives the file of its spec from the laws of the package of the file. */
export const expectedReachFile = (file: string): { readonly read: ReachFile; readonly expected: ReachFile } => {
  const read = readReachFile(file);
  return { read, expected: reachFileOf(reachSpecOf(read), readLaws(join(file, "..", "..", "laws"))) };
};
