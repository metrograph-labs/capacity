/**
 * The choice of the plans of a pull request. The action `select` of the template reads the job rules of the plans (`planRules`)
 * and writes the record `selection/1`. The record tells for each job if the change can reach it. This file reads that record.
 *
 * A plan stops only when the record tells that the change does not reach it. A record that this file cannot read, a record with
 * no read, and a plan with no choice each keep the plan. The runs of `main` do not use the record: each night measures each plan.
 */
import { readFileSync } from "node:fs";
import { isRecord } from "@mark1russell7/optional/read";
import { errorMessage } from "@mark1russell7/text";
import { planJob, type Plan } from "./plan.ts";

/** This text is the format of the record of the selector. */
export const SELECTION_FORMAT = "selection/1";

/** The choice of the plans of a run: the plans that start, and a line for the log with the cause. */
export interface PlanChoice {
  readonly plans: readonly Plan[];
  readonly note: string;
}

/** This function gives the choice of each job of a record by its workflow and its name. For a record with no choice, it gives the cause. */
const readChoices = (text: string): ReadonlyMap<string, boolean> | string => {
  let record: unknown;
  try {
    record = JSON.parse(text);
  } catch (error) {
    return errorMessage(error);
  }
  if (!isRecord(record) || record["format"] !== SELECTION_FORMAT) return `the record does not have the format ${SELECTION_FORMAT}`;
  if (record["noRead"] !== undefined) return `the selector has no read: ${String(record["noRead"])}`;
  const jobs = record["jobs"];
  if (!Array.isArray(jobs)) return "the record has no jobs";
  return new Map(jobs.filter(isRecord).flatMap(({ workflow, job, run }) => (typeof run === "boolean" ? [[`${String(workflow)} ${String(job)}`, run] as const] : [])));
};

/** This function gives the plans that the change can reach, from the text of the record of the selector. */
export const choosePlans = (plans: readonly Plan[], text: string): PlanChoice => {
  const choices = readChoices(text);
  if (typeof choices === "string") return { plans, note: `Each plan starts: ${choices}.` };
  const kept = plans.filter((plan) => {
    const { workflow, job } = planJob(plan);
    return choices.get(`${workflow} ${job}`) !== false;
  });
  const left = plans.filter((plan) => !kept.includes(plan)).map((plan) => plan.id);
  return { plans: kept, note: left.length === 0 ? "Each plan starts: the change can reach each one." : `The change does not reach these plans, thus they do not start: ${left.join(", ")}.` };
};

/** This function gives the plans that the change can reach, from the file of the record. A file that is not there keeps each plan. */
export const choosePlansFrom = (plans: readonly Plan[], path: string): PlanChoice => {
  try {
    return choosePlans(plans, readFileSync(path, "utf8"));
  } catch (error) {
    return { plans, note: `Each plan starts: ${errorMessage(error)}.` };
  }
};
