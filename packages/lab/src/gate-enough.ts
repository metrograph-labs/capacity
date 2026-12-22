import { existsSync } from "node:fs";
import type { Law } from "@mark1russell7/capacity";
import { planGate, type PlanGateOptions } from "./gate.ts";
import { idleBasesOf } from "./idle.ts";
import { readJobs, readLaws } from "./jobs.ts";
import type { LawJob } from "./manifest.ts";
import type { Plan } from "./plan.ts";

/**
 * This function tells if the finished jobs of a gate plan are enough for its gate. It gives a text with the reason, or
 * nothing when a new job must measure.
 *
 * - **Enough:** the gate of the jobs (`planGate`) has a case, and each case can decide. Thus each law of the CPU model has
 *   2 jobs (`GATE_JOBS`) with enough reads. A job with a problem, or with a noise floor over its limit, does not count.
 * - **The other CPU models:** a job on a CPU model with no law gives no read. Its records give only the share of the CPU
 *   models to the second look (`gateAgainOf`). Thus more of these jobs do not help the gate.
 * - **The error level stays:** a case can decide by its count of jobs and reads, not by the side of a read (`lawGate`). Thus
 *   the stop does not depend on the outcome, and a false block has the same chance as with all jobs.
 */
export const gateEnoughOf = (plan: Plan, lawPlan: Plan, jobs: readonly LawJob[], laws: readonly Law[], options: PlanGateOptions = {}): string | undefined => {
  const { gate, cpus } = planGate(plan, lawPlan, jobs, laws, options);
  if (gate.cases.length === 0 || gate.cases.some((each) => each.outcome === "cannot decide")) return undefined;
  const reads = Math.min(...gate.cases.map((each) => each.jobs.length));
  return `The run has ${cpus.length} finished jobs of the plan ${plan.id}, and each of its ${gate.cases.length} laws has ${reads} jobs or more with reads. The gate can decide each law, thus this job measures nothing.`;
};

/**
 * This function gives `gateEnoughOf` for the job folders in `folder`, against the law files of the folder `laws`. Only the
 * latest try of each job counts. It gives nothing for a plan that is not a gate plan.
 * It also gives nothing for a folder that does not exist, because the first jobs of a run have no earlier job.
 */
export const enoughBefore = (plan: Plan, plans: readonly Plan[], folder: string, laws: string): string | undefined => {
  const lawPlan = plans.find((each) => each.id === plan.gate?.laws);
  if (lawPlan === undefined || !existsSync(folder)) return undefined;
  const jobs = readJobs(folder, { latest: true });
  return gateEnoughOf(plan, lawPlan, jobs, readLaws(laws), { idle: idleBasesOf(jobs).bases });
};
