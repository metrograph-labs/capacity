/**
 * This module gives the gate of the start laws. A start ladder measures the app again at a new commit, for example the head
 * of its main branch. The gate compares each reading with the law of its ladder, thus it tells when a law is out of date.
 */
import { GATE_JOBS, gateReadsFor, lawGate, type GateJob, type GateRead, type Law, type LawGateOptions, type NoReadJob } from "@mark1russell7/capacity";
import { valueIn } from "@mark1russell7/quantity";
import { cpuEntry } from "@mark1russell7/rigor-bench";
import { canonicalHash } from "@mark1russell7/rigor-generators";
import type { PlanGate } from "./gate.ts";
import { CPU_IDS, differences } from "./laws.ts";
import { jobName, jobProblem, type LawJob, type Timed } from "./manifest.ts";
import { withNoPackages } from "./packages.ts";
import type { Plan, PlanProblem } from "./plan.ts";
import { groupsOf, readingValue, startConditionsOf, type StartGroup, type StartKind, type StartLawMeasure, type StartLawSet } from "./start-laws.ts";
import { START_RECORD_FORMAT, type StartRecord } from "./start-measure.ts";
import { isStartCase, type StartArm } from "./start.ts";

/** The options of `startLawGateOf` are the options of `lawGate`, and the commit that the jobs measured. */
export interface StartLawGateOptions extends LawGateOptions {
  /** This commit is the commit of the arm that the jobs measured. A record of another commit gives no read. */
  readonly commit: string;
}

/** The place of a start law is the parts of its id, `<subject>/<plan>/<cpu>/<arm>/<start>/<law>`. */
interface StartLawPlace {
  readonly plan: string;
  readonly cpu: string;
  readonly arm: string;
  readonly start: string;
  readonly law: string;
}

const placeOf = (law: Law): StartLawPlace => {
  const [plan = "", cpu = "", arm = "", start = "", ...rest] = law.id.slice(law.subject.length + 1).split("/");
  return { plan, cpu, arm, start, law: rest.join("/") };
};

/**
 * This function gives the names of the conditions in which a record differs from a law. The commit of the arm can differ,
 * because the gate measures a new commit. Each other fact of the arm must be equal. Thus the function gives the arm the
 * commit of the law, and compares its hash. The versions of the packages of the start program can differ too.
 */
const changedOf = (law: Law, record: StartRecord, arm: StartArm, start: StartKind, set: StartLawSet): readonly string[] => {
  const commit = law.conditions["commit"];
  const asLaw = typeof commit === "string" ? { ...arm, commit } : arm;
  return differences({ subject: law.subject, conditions: withNoPackages(law.conditions) }, { subject: record.case.subject, conditions: startConditionsOf(record, asLaw, start, set) });
};

/** This function gives the reads of one job for one law, or the reason of no read. */
const jobReadsOf = (law: Law, measure: StartLawMeasure, set: StartLawSet, timed: Timed, group: StartGroup, record: StartRecord, failed: readonly string[]): GateJob => {
  const job = jobName(timed);
  const arm = record.case.arms.find((each) => each.id === group.arm);
  const changed = arm === undefined ? ["arm"] : changedOf(law, record, arm, group.start, set);
  if (changed.length > 0) return { job, reads: [], noRead: `The job differs from the conditions of the law in ${changed.join(", ")}.` };
  const reads: GateRead[] = [];
  const unread: string[] = [...failed];
  for (const { reading, x } of group.points) {
    const value = readingValue(reading, measure.id);
    if (value === null) unread.push(`The reading of the point "${reading.point}" in round ${reading.round} has no value of ${measure.id}.`);
    else reads.push({ point: { [set.variable.id]: x }, value });
  }
  return { job, reads, unread };
};

/**
 * This function gives the gate of the laws of a start ladder. The jobs measured the plan of the laws again, with the arm at
 * `options.commit`. The gate compares each reading with the run range of its law (`lawGate` of `@mark1russell7/capacity`).
 *
 * - **The laws:** a job reads each law of the plan on its CPU model, for its arm and its kind of start. A job on a CPU model with
 *   no law goes into `unread`. A law with no job is not a case of the gate.
 * - **The conditions:** a job must have each condition of the law. Only the commit of the arm can differ (`changedOf`).
 * - **The reads:** a rung outside the range of the law gives no read. A start that failed has no reading, and `unread` tells it.
 * - **The outcome:** the gate blocks when two jobs or more show the same side. A high side is a cost that the app added. On a
 *   low side, the app costs less than its law. In the two cases, the law is out of date, and a new fit must replace it.
 * - **No read:** a gate with too few jobs on the CPU models of the laws does not pass.
 *
 * The function throws a `RangeError` for a plan with no start law set.
 */
export const startLawGateOf = (plan: Plan, jobs: readonly LawJob[], laws: readonly Law[], options: StartLawGateOptions): PlanGate => {
  const { commit, ...levels } = options;
  const set = plan.startLaws;
  if (set === undefined) throw new RangeError(`The plan "${plan.id}" has no start law set.`);
  const own = laws.filter((law) => placeOf(law).plan === plan.id).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const unread: NoReadJob[] = [];
  const cpus: string[] = [];
  const byLaw = new Map<string, GateJob[]>();
  const mine = jobs.filter((each) => each.timed.plan === plan.id).sort((a, b) => (jobName(a.timed) < jobName(b.timed) ? -1 : 1));
  for (const { timed, starts: all } of mine) {
    const job = jobName(timed);
    if (timed.machine !== null) cpus.push(timed.machine.cpu);
    const starts = (all ?? []).filter((record) => record.format === START_RECORD_FORMAT);
    const why = jobProblem(plan.id, timed, starts, "a start case");
    if (why !== null || timed.machine === null) {
      unread.push({ job, reason: why ?? "The manifest of the job has no machine." });
      continue;
    }
    const other = starts.flatMap((record) => record.case.arms).find((arm) => arm.commit !== commit);
    if (other !== undefined) {
      unread.push({ job, reason: `The job measured the arm "${other.id}" at the commit ${other.commit}, not at ${commit}.` });
      continue;
    }
    const cpu = timed.machine.cpu;
    const model = cpuEntry(CPU_IDS, cpu).value;
    const found = model === null ? [] : own.filter((law) => placeOf(law).cpu === model);
    if (found.length === 0) {
      unread.push({ job, reason: `The plan "${plan.id}" has no law on the CPU model "${cpu}".` });
      continue;
    }
    const { groups, failures, problems } = groupsOf(set, `${plan.id}/${model ?? ""}`, [{ timed, starts }]);
    if (problems.length > 0) {
      unread.push({ job, reason: problems.map((each) => each.message).join(" ") });
      continue;
    }
    for (const law of found) {
      const place = placeOf(law);
      const measure = set.measures.find((each) => each.law === place.law);
      const group = groups.find((each) => each.arm === place.arm && each.start === place.start);
      const record = starts.find((each) => each.case.arms.some((arm) => arm.id === place.arm));
      const failed = failures.filter((each) => each.path.endsWith(`/${place.arm}/${place.start}`)).map((each) => each.message);
      const read: GateJob =
        measure === undefined
          ? { job, reads: [], noRead: `The start law set of the plan has no measure "${place.law}".` }
          : group === undefined || group.points.length === 0 || record === undefined
            ? { job, reads: [], noRead: `The job has no reading of the arm "${place.arm}" at the ${place.start} start. ${failed[0] ?? ""}`.trim() }
            : jobReadsOf(law, measure, set, timed, group, record, failed);
      byLaw.set(law.id, [...(byLaw.get(law.id) ?? []), read]);
    }
  }
  const cases = own.filter((law) => byLaw.has(law.id)).map((law) => ({ law, jobs: byLaw.get(law.id) ?? [], again: startLawRungsOf(plan, law) }));
  return { plan: plan.id, laws: plan.id, expected: "pass", gate: lawGate(cases, levels), unread, cpus };
};

/** This function gives the count of readings of one job that a start law can compare: the rounds of each rung in its range. */
const startLawRungsOf = (plan: Plan, law: Law): number => {
  const variable = plan.startLaws?.variable;
  const range = law.variables.find((each) => each.id === variable?.id);
  if (variable === undefined || range === undefined) return 0;
  const { arm, start } = placeOf(law);
  return plan.cases.filter(isStartCase).reduce((sum, value) => {
    if (!value.arms.some((each) => each.id === arm)) return sum;
    const inside = value.points.filter((point) => {
      const amount = point.at[variable.id];
      if (amount === undefined || (point.after === undefined ? "first" : "second") !== start) return false;
      const x = valueIn(amount, variable.unit);
      return x >= range.min && x <= range.max;
    });
    return sum + inside.length * value.rounds;
  }, 0);
};

/**
 * This function gives the problems of a start plan as a gate of its laws. The plan must have a law on one CPU model or more. For
 * each law, each job must read `gateReadsFor` rungs or more in the range of the law, with `GATE_JOBS` jobs on its CPU model.
 * With fewer rungs, the gate gives no read also when each value is on one side. A law must also have the arm and the target
 * of the plan, because a difference gives no read in each job.
 */
export const startLawGateProblems = (plan: Plan, laws: readonly Law[]): readonly PlanProblem[] => {
  const own = laws.filter((law) => placeOf(law).plan === plan.id);
  if (plan.startLaws === undefined || own.length === 0) return [{ code: "gate", path: "startLaws", message: `The plan "${plan.id}" has no start law to hold.` }];
  const problems: PlanProblem[] = [];
  for (const law of own) {
    const { cpu, arm } = placeOf(law);
    const need = gateReadsFor(GATE_JOBS, own.filter((each) => placeOf(each).cpu === cpu).length);
    const rungs = startLawRungsOf(plan, law);
    if (rungs < need) problems.push({ code: "gate", path: "cases", message: `The law ${law.id} reads ${rungs} rungs of the plan in each job, and the gate needs ${need}.` });
    const value = plan.cases.filter(isStartCase).find((each) => each.arms.some((one) => one.id === arm));
    if (value !== undefined && canonicalHash(value.target) !== law.conditions["target"]) {
      problems.push({ code: "gate", path: "cases", message: `The target of the plan is not the target of the law ${law.id}. Each job gives no read.` });
    }
  }
  return problems;
};
