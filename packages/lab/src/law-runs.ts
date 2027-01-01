/**
 * The Lab runs that the laws wait for. A plan with a law set needs jobs on one CPU model, and its laws hold for one version of
 * each package that ran. This module compares the plans with the law files, and it gives the dispatches that make the runs.
 */
import type { Composition, Law } from "@mark1russell7/capacity";
import { FLOOR_LIMIT_JOBS, measuresWithNoLimit } from "./floor-limits.ts";
import { GC_FLOOR_MEASURES, floorLimit, type FloorMeasure } from "./floor.ts";
import { staleLaws, type LockedPackages } from "./law-packages.ts";
import { FLOOR_PLAN, LAW_PLAN_JOBS, MAX_JOBS, lawChance, planMinutes, type Plan } from "./plan.ts";
import { TOGETHER_PLAN } from "./together.ts";

/** This text is the CPU id of the model with laws: the Intel Xeon 6975P-C of `CPU_IDS`. */
export const LAW_CPU = "xeon-6975p-c";

/** This id is the id of the plan that gives the noise floor of the GC measures (`GC_FLOOR_MEASURES`). */
export const GC_FLOOR_PLAN = "floor-gc";

/** This id is the plan that gives the idle base of each net measure (`LawMeasure.net`). */
export const IDLE_PLAN = "idle";

/**
 * The reason that a plan waits for runs. It has no law on the CPU model, or one of its laws is from other packages (`staleLaws`).
 * The plan `together` has no law set. It has the reason `composition` when the CPU model has no composition of its check.
 */
export type WaitReason = "none" | "packages" | "composition";

/** A plan that waits for the runs of its laws. */
export interface WaitingPlan {
  readonly plan: string;
  readonly reason: WaitReason;
  /** This count is the laws of the plan on the CPU model that a new run replaces. */
  readonly laws: number;
  /** This number is the time limit of one job of the plan, in minutes (`planMinutes`). */
  readonly minutes: number;
  /** These ids are the plans that give the noise and the idle base of its laws (`floorPlansOf`). A fit with no job of them gives no law. */
  readonly floors: readonly string[];
}

/** The facts that `waitingPlans` compares the laws with. */
export interface LawState extends LockedPackages {
  /** This text is the CPU id of the laws. The default is `LAW_CPU`. */
  readonly cpu?: string;
  /** These compositions are the compositions of the catalog. With none given, the function does not examine the plan `together`. */
  readonly compositions?: readonly Composition[];
}

/**
 * This function gives the ids of the plans that give the noise of the laws of a plan. The GC measures get their noise from
 * the plan `floor-gc`, and each other measure gets it from the plan `floor`. The start laws and the plan `together` need none:
 * the A/A pairs of the base give the noise of a start law. A net measure (`LawMeasure.net`) also needs the plan `idle`.
 * A fit with no idle job has no idle base, thus it gives no law of that measure.
 */
export const floorPlansOf = ({ laws }: Pick<Plan, "laws">): readonly string[] => {
  const gc = (id: string): boolean => (GC_FLOOR_MEASURES as readonly string[]).includes(id);
  const ids = (laws?.measures ?? []).map((measure) => measure.id);
  const net = laws?.measures.some((measure) => measure.net === true) === true;
  return [...(ids.some((id) => !gc(id)) ? [FLOOR_PLAN] : []), ...(ids.some(gc) ? [GC_FLOOR_PLAN] : []), ...(net ? [IDLE_PLAN] : [])];
};

/**
 * This function gives each plan with a law set or a start law set that waits for runs, in the order of the plans. The plan
 * `together` comes last, because its check reads the laws of the other plans.
 *
 * - A plan with no law on the CPU model has the reason `none`.
 * - A plan with a law from other packages than the lockfile has the reason `packages` (`staleLaws`).
 * - The plan `together` has the reason `composition` when no composition of the CPU model comes from it.
 *
 * The id of a law starts with `<subject>/<plan>/<cpu>/`. The function does not examine the measures of a plan.
 * A fit can give no law for one measure.
 */
export const waitingPlans = (plans: readonly Plan[], laws: readonly Law[], { cpu = LAW_CPU, compositions, ...locked }: LawState): readonly WaitingPlan[] => {
  const isOf = (id: string, plan: string): boolean => {
    const [, name, model] = id.split("/");
    return name === plan && model === cpu;
  };
  const ladders = plans.flatMap((plan): WaitingPlan[] => {
    if (plan.laws === undefined && plan.startLaws === undefined) return [];
    const own = laws.filter((law) => isOf(law.id, plan.id));
    const facts = { minutes: planMinutes(plan), floors: floorPlansOf(plan) };
    if (own.length === 0) return [{ plan: plan.id, reason: "none", laws: 0, ...facts }];
    const old = new Set(staleLaws(own, locked).map((each) => each.law));
    return old.size === 0 ? [] : [{ plan: plan.id, reason: "packages", laws: old.size, ...facts }];
  });
  const together = plans.find((plan) => plan.id === TOGETHER_PLAN);
  if (together === undefined || compositions === undefined || compositions.some((each) => isOf(each.id, TOGETHER_PLAN))) return ladders;
  return [...ladders, { plan: TOGETHER_PLAN, reason: "composition", laws: 0, minutes: planMinutes(together), floors: [] }];
};

/**
 * This function keeps the plans `ids` of the plans that wait, in the order of the list. With no id, it keeps each plan. It throws a `RangeError`
 * for an id that does not wait, because a dispatch of that plan gives no new law.
 */
export const chosenWaiting = (waiting: readonly WaitingPlan[], ids: readonly string[]): readonly WaitingPlan[] => {
  const other = ids.filter((id) => !waiting.some((each) => each.plan === id));
  if (other.length > 0) throw new RangeError(`These plans do not wait for runs: ${other.join(", ")}.`);
  return ids.length === 0 ? waiting : waiting.filter((each) => ids.includes(each.plan));
};

/**
 * This function puts the plans that wait into groups for one dispatch each. Each group has the floor plans of its laws at its end.
 * The reason is that the fit of a group reads only the jobs of its own runs. No group has more than `MAX_JOBS` jobs with its floor plans.
 * It throws a `RangeError` for a count of jobs that leaves no place for a plan and its floor plans.
 */
export const waitingGroups = (waiting: readonly WaitingPlan[], jobs: number = LAW_PLAN_JOBS): readonly (readonly string[])[] => {
  if (!Number.isInteger(jobs) || jobs < 1 || jobs > MAX_JOBS) throw new RangeError(`The count of jobs ${jobs} is not a whole number from 1 to ${MAX_JOBS}.`);
  const size = Math.floor(MAX_JOBS / jobs);
  const groups: { readonly plans: string[]; floors: ReadonlySet<string> }[] = [];
  for (const { plan, floors } of waiting) {
    if (1 + floors.length > size) throw new RangeError(`With ${jobs} jobs for each plan, the plan ${plan} and its floor plans are more than ${MAX_JOBS} jobs.`);
    const last = groups.at(-1);
    const joined = new Set([...(last?.floors ?? []), ...floors]);
    if (last !== undefined && last.plans.length + 1 + joined.size <= size) {
      last.plans.push(plan);
      last.floors = joined;
    } else groups.push({ plans: [plan], floors: new Set(floors) });
  }
  return groups.map((group) => [...group.plans, ...[FLOOR_PLAN, GC_FLOOR_PLAN, IDLE_PLAN].filter((id) => group.floors.has(id))]);
};

/**
 * This function gives the command that starts the Lab runs of some plans on one CPU model, with no bench. The branch `ref` gives the code
 * and the harness of the runs. The default is `main`. A new harness needs the runs of its own branch.
 */
export const dispatchOf = (ids: readonly string[], cpu: string = LAW_CPU, jobs: number = LAW_PLAN_JOBS, ref: string = "main"): string =>
  `gh workflow run lab.yml -R metrograph-labs/capacity --ref ${ref} -f plans=${ids.join(",")} -f runs=${jobs} -f models=${cpu} -f bench=none`;

const REASONS: Readonly<Record<WaitReason, string>> = { none: "No law", packages: "Other packages", composition: "No composition" };

/**
 * This function gives the plans that wait as Markdown: a table, and one command for each group of plans (`waitingGroups`). A list with a plan
 * of the GC measures also names each measure `noLimit`, which has a noise floor with no limit. The commands start `jobs` runs of each plan, of the branch `ref`.
 * The summary gives the chance that a plan then gets the jobs of a law (`lawChance`). Only the CPU model `LAW_CPU` has a known share.
 */
export const waitingSummaryOf = (
  waiting: readonly WaitingPlan[],
  cpu: string = LAW_CPU,
  noLimit: readonly FloorMeasure[] = measuresWithNoLimit((measure) => floorLimit(measure, cpu)),
  ref: string = "main",
  jobs: number = LAW_PLAN_JOBS,
): string => {
  if (waiting.length === 0) return `Each plan with laws has its laws on ${cpu}.\n`;
  const rows = waiting.map((each) => `| \`${each.plan}\` | ${REASONS[each.reason]} | ${each.laws} | ${each.minutes} |`);
  const commands = waitingGroups(waiting, jobs).map((ids) => dispatchOf(ids, cpu, jobs, ref));
  return [
    `### The plans that wait for runs on ${cpu}: ${waiting.length}`,
    "",
    "| Plan | Reason | Old laws | Limit of one job in minutes |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
    `Each command also starts the plans that give the noise of its laws: \`${FLOOR_PLAN}\` and \`${GC_FLOOR_PLAN}\`. The plan \`${IDLE_PLAN}\` gives the idle base of the net laws.`,
    "",
    `${cpu === LAW_CPU ? `With ${jobs} jobs, a plan gets the jobs of a law ${Math.floor(lawChance(jobs) * 100)} times in 100.` : `The share of the jobs on ${cpu} is not known, thus ${jobs} jobs can be too few for a law.`} When a plan gets too few, start it again, and give \`laws.yml\` the two runs.`,
    "",
    "```sh",
    ...commands,
    "```",
    "",
    ...(noLimit.length === 0 || !waiting.some((each) => each.floors.includes(GC_FLOOR_PLAN)) ? [] : [`The noise floor of ${noLimit.map((each) => `\`${each}\``).join(" and ")} has no limit. The summary of a fit gives it from ${FLOOR_LIMIT_JOBS} floor jobs or more.`, ""]),
  ].join("\n");
};
