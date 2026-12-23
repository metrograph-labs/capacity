/**
 * This module makes the reach files of the package `capacity`. A reach file answers questions about the laws of one start
 * plan: at which amount of the variable does a law pass a limit? For example, at which count of events does a full fold of
 * alerts pass 60 minutes? An app reads the answer, and it fits no law.
 *
 * The questions are in the file before the laws are in the catalog. Then the list of the answers is empty, and an empty list
 * is no read. A test compares the file with the laws, thus it fails when laws come and the answers stay empty.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { lawReach, type Law } from "@mark1russell7/capacity";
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

/** A reach file is a reach spec with its answers. The answers come from the laws, not by hand. */
export interface ReachFile extends ReachSpec {
  readonly answers: readonly ReachAnswer[];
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
});

/**
 * This function gives the reach file of a spec from the laws. The order of the answers is the order of the questions, then
 * of the ids of the laws. The laws are those of the first start. A plan with no law gives no answer.
 *
 * It throws an `Error` for a plan that has laws but no law of a question, and for a problem of `lawReach`.
 */
export const reachFileOf = (spec: ReachSpec, laws: readonly Law[]): ReachFile => {
  const own = laws.filter((law) => {
    const [subject, plan, , arm, start] = law.id.split("/");
    return `${subject}/${plan}` === spec.plan && arm === spec.arm && start === "first";
  });
  const { id: variable, unit } = spec.variable;
  const answers = spec.questions.flatMap((question): readonly ReachAnswer[] => {
    const found = own.filter((law) => law.id.split("/").at(-1) === question.law).sort((a, b) => (a.id < b.id ? -1 : 1));
    if (found.length === 0 && own.length > 0) throw new Error(`The plan "${spec.plan}" has laws, and it has no law "${question.law}" for the question "${question.id}".`);
    return found.map((law): ReachAnswer => {
      const read = law.variables.find((each) => each.id === variable);
      if (read === undefined || !convertible(read.unit, unit)) throw new Error(`The law "${law.id}" does not read the variable "${variable}" in "${unit}".`);
      const inUnit = (value: number): number => valueIn({ value, unit: read.unit }, unit);
      const reach = lawReach(law, variable, question.amount, { to: valueIn({ value: spec.to, unit }, read.unit) });
      if (reach.tag === "err") throw new Error(`The law "${law.id}" has no reach for "${question.id}": ${reach.error.path}: ${reach.error.message}`);
      const { value, interval, outside } = reach.value.crossing;
      const amount = (each: number | null): number | null => down(each === null ? null : inUnit(each));
      const { commit } = law.conditions;
      return {
        question: question.id,
        law: law.id,
        cpu: law.noise.cpu,
        commit: typeof commit === "string" ? commit : null,
        reach: amount(value),
        low: amount(interval.low),
        high: amount(interval.high),
        end: inUnit(read.max),
        extrapolated: value === null || outside,
      };
    });
  });
  return { ...reachSpecOf(spec), answers };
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
