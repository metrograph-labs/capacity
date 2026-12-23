/**
 * The Lab runs that the laws wait for. A plan with a law set needs jobs on one CPU model, and its laws hold for one version of
 * the harness. This module compares the plans with the law files, and it gives the dispatches that make the runs.
 */
import type { Law } from "@mark1russell7/capacity";
import { LAW_PLAN_JOBS, MAX_JOBS, planMinutes, type Plan } from "./plan.ts";

/** This text is the CPU id of the model with laws: the Intel Xeon 6975P-C of `CPU_IDS`. */
export const LAW_CPU = "xeon-6975p-c";

/** The reason that a plan waits for runs. It has no law on the CPU model, or one of its laws is from another harness. */
export type WaitReason = "none" | "harness";

/** A plan that waits for the runs of its laws. */
export interface WaitingPlan {
  readonly plan: string;
  readonly reason: WaitReason;
  /** This count is the laws of the plan on the CPU model that a new run replaces. */
  readonly laws: number;
  /** This number is the time limit of one job of the plan, in minutes (`planMinutes`). */
  readonly minutes: number;
}

/** The facts that `waitingPlans` compares the laws with. */
export interface LawState {
  /** This text is the CPU id of the laws. The default is `LAW_CPU`. */
  readonly cpu?: string;
  /** This text is the version of `@mark1russell7/harness` of the lab. */
  readonly harness: string;
}

/**
 * This function gives each plan with a law set or a start law set that waits for runs, in the order of the plans.
 *
 * - A plan with no law on the CPU model has the reason `none`.
 * - A plan with a law from another version of the harness has the reason `harness`. A start law has no such condition.
 *
 * The id of a law starts with `<subject>/<plan>/<cpu>/`. The function does not examine the measures of a plan.
 * A fit can give no law for one measure.
 */
export const waitingPlans = (plans: readonly Plan[], laws: readonly Law[], { cpu = LAW_CPU, harness }: LawState): readonly WaitingPlan[] =>
  plans.flatMap((plan): WaitingPlan[] => {
    if (plan.laws === undefined && plan.startLaws === undefined) return [];
    const own = laws.filter((law) => {
      const [, name, model] = law.id.split("/");
      return name === plan.id && model === cpu;
    });
    const minutes = planMinutes(plan);
    if (own.length === 0) return [{ plan: plan.id, reason: "none", laws: 0, minutes }];
    const old = own.filter((law) => law.conditions["harness"] !== undefined && law.conditions["harness"] !== harness);
    return old.length === 0 ? [] : [{ plan: plan.id, reason: "harness", laws: old.length, minutes }];
  });

/**
 * This function puts plan ids into groups. The matrix of a group with `jobs` jobs for each plan has at most `MAX_JOBS` jobs.
 * It throws a `RangeError` for a count of jobs that is not a whole number from 1 to `MAX_JOBS`.
 */
export const runGroups = (ids: readonly string[], jobs: number = LAW_PLAN_JOBS): readonly (readonly string[])[] => {
  if (!Number.isInteger(jobs) || jobs < 1 || jobs > MAX_JOBS) throw new RangeError(`The count of jobs ${jobs} is not a whole number from 1 to ${MAX_JOBS}.`);
  const size = Math.floor(MAX_JOBS / jobs);
  return Array.from({ length: Math.ceil(ids.length / size) }, (_, index) => ids.slice(index * size, (index + 1) * size));
};

/** This function gives the command that starts the Lab runs of some plans on one CPU model, with no bench. */
export const dispatchOf = (ids: readonly string[], cpu: string = LAW_CPU, jobs: number = LAW_PLAN_JOBS): string =>
  `gh workflow run lab.yml -R metrograph-labs/capacity --ref main -f plans=${ids.join(",")} -f runs=${jobs} -f models=${cpu} -f bench=none`;

const REASONS: Readonly<Record<WaitReason, string>> = { none: "No law", harness: "Another harness" };

/** This function gives the plans that wait as Markdown: a table, and one command for each group of plans (`runGroups`). */
export const waitingSummaryOf = (waiting: readonly WaitingPlan[], cpu: string = LAW_CPU): string => {
  if (waiting.length === 0) return `Each plan with laws has its laws on ${cpu}.\n`;
  const rows = waiting.map((each) => `| \`${each.plan}\` | ${REASONS[each.reason]} | ${each.laws} | ${each.minutes} |`);
  const commands = runGroups(waiting.map((each) => each.plan)).map((ids) => dispatchOf(ids, cpu));
  return [
    `### The plans that wait for runs on ${cpu}: ${waiting.length}`,
    "",
    "| Plan | Reason | Old laws | Limit of one job in minutes |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
    "```sh",
    ...commands,
    "```",
    "",
  ].join("\n");
};
