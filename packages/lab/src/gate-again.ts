import { GATE_JOBS, MAX_MORE_JOBS, type Law } from "@mark1russell7/capacity";
import { cpuEntry } from "@mark1russell7/rigor-bench";
import type { PlanGate } from "./gate.ts";
import { CPU_IDS } from "./laws.ts";
import { matrixOf, type MatrixEntry, type Plan } from "./plan.ts";

/** An again entry is one more job of a gate plan. It measures only on a runner of one of its CPU models. */
export interface AgainEntry extends MatrixEntry {
  /** These ids are the CPU ids of the laws that need more jobs, separated by commas (`timed.main.ts measure --models`). */
  readonly models: string;
}

/** The second try of the gates of the plans: the new jobs, and each gate that new jobs cannot change. */
export interface GateAgain {
  readonly entries: readonly AgainEntry[];
  /** These texts tell each gate plan with a wrong outcome that new jobs cannot change. */
  readonly problems: readonly string[];
}

/** This function gives the CPU id of a law of the plan of the laws `laws`, from its id `<subject>/<plan>/<CPU id>/<measure>`. */
const cpuOfLaw = (id: string, laws: string): string => {
  const at = id.indexOf(`/${laws}/`);
  return at < 0 ? "" : (id.slice(at + laws.length + 2).split("/")[0] ?? "");
};

/**
 * This function gives the second try of the gates of the plans (CAP-122). Only a gate with no read and no block gets new jobs.
 *
 * - **A case that cannot decide:** its field `more` of `lawGate` gives the new jobs on its CPU model. The share of the
 *   jobs of the plan on that model gives the count of new jobs: `more / share`, rounded up. A case with no `more` is a problem.
 * - **A gate with no case:** each job of the plan was on a CPU model with no law. The new jobs are the jobs of the plan
 *   again, on the CPU models of the laws of its plan of the laws. A job with another problem makes it a problem.
 * - **The count:** a plan gets the count of jobs of its plan at most. The run numbers come after the runs of the plan.
 * - **A wrong outcome:** a gate that blocks or passes against the outcome of its plan is a problem. New jobs cannot change it.
 */
export const gateAgainOf = (results: readonly PlanGate[], plans: readonly Plan[], laws: readonly Law[]): GateAgain => {
  const entries: AgainEntry[] = [];
  const problems: string[] = [];
  for (const result of results) {
    const { gate } = result;
    if (gate.outcome === result.expected) continue;
    if (gate.outcome !== "no read") {
      problems.push(`The gate of the plan ${result.plan} gives "${gate.outcome}". The plan expects "${result.expected}". New jobs cannot change it.`);
      continue;
    }
    const plan = plans.find((each) => each.id === result.plan);
    if (plan === undefined) throw new RangeError(`No plan has the id "${result.plan}".`);
    const jobs = Math.max(plan.jobs ?? 1, GATE_JOBS);
    const models = result.cpus.map((cpu) => cpuEntry(CPU_IDS, cpu).value);
    const open = gate.cases.filter((each) => each.outcome === "cannot decide");
    let count = 0;
    let ids: string[] = [];
    if (open.length === 0) {
      const own = [...new Set(laws.map((law) => cpuOfLaw(law.id, result.laws)).filter((id) => id !== ""))].sort();
      const failed = result.unread.filter((each) => !each.reason.includes(`has no law on the CPU model`));
      if (own.length === 0 || failed.length > 0 || result.unread.length === 0) {
        const why = failed[0]?.reason ?? (own.length === 0 ? `The plan of the laws ${result.laws} has no law.` : "The plan has no job.");
        problems.push(`The gate of the plan ${result.plan} has no case. New jobs cannot give one: ${why}`);
        continue;
      }
      count = jobs;
      ids = own;
    } else {
      const lost = open.find((each) => each.more === undefined);
      if (lost !== undefined) {
        problems.push(`The case ${lost.case} of the plan ${result.plan} cannot decide, also with ${MAX_MORE_JOBS} new jobs. ${lost.reason}`);
        continue;
      }
      for (const each of open) {
        const cpu = cpuOfLaw(each.case, result.laws);
        const share = models.filter((model) => model === cpu).length / Math.max(models.length, 1);
        count = Math.max(count, share > 0 ? Math.ceil((each.more ?? 0) / share) : jobs);
        ids.push(cpu);
      }
      ids = [...new Set(ids)].sort();
    }
    const runs = Array.from({ length: Math.min(count, jobs) }, (_, index) => jobs + index + 1);
    entries.push(...matrixOf([plan], runs).include.map((entry) => ({ ...entry, models: ids.join(",") })));
  }
  return { entries, problems };
};
