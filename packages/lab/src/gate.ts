import { GATE_JOBS, gateReadsFor, lawGate, type GateJob, type GateRead, type Law, type LawGate, type LawGateOptions, type NoReadJob } from "@mark1russell7/capacity";
import { cpuEntry } from "@mark1russell7/rigor-bench";
import { escapeMarkdown } from "@mark1russell7/text";
import { arrivalsOf, caseCost, sideOf, type Case } from "./case.ts";
import { FLOOR_IDS, floorLimit, floorCheck } from "./floor.ts";
import type { JobIdleBase } from "./idle.ts";
import {
  CPU_IDS,
  OVERHEAD_SUFFIX,
  casePointOf,
  differences,
  lawDifferences,
  lawPointOf,
  loadConditionsOf,
  tailNeed,
  type CutPoint,
  type LawMeasure,
  type LawPoint,
  type LawSet,
  type LawsProblem,
} from "./laws.ts";
import type { Plan, PlanProblem } from "./plan.ts";
import { rateCheck } from "./rate.ts";
import { worstLag } from "./reads.ts";
import { QUANTILE_MEASURES, RECORD_FORMAT, type CaseRecord, type QuantileMeasure } from "./record.ts";
import { isStartCase } from "./start.ts";
import type { Check } from "./verdict.ts";
import { jobName, jobProblem, type LawJob, type Timed } from "./manifest.ts";

/** The plan gate options are the options of `lawGate`, and the idle bases of the jobs (`idleBasesOf`) for a law net of its idle base. */
export interface PlanGateOptions extends LawGateOptions {
  readonly idle?: readonly JobIdleBase[];
}

/** This function tells if a record is a record of a case of the A/A pairs of the plan `floor`. */
const isFloor = (record: CaseRecord): boolean => FLOOR_IDS.includes(record.case.id);

/**
 * This check is the check of a gate plan. A gate plan has the A/A pairs of the plan `floor` and some cases of the plan of
 * its laws, on one runner.
 *
 * - The A/A pairs give the values and the problems of the check `floor`, other than its limits. A noise floor over its
 *   limit is not a problem of the job. The gate of the laws gives no read of the job for the laws of that measure (`planGate`).
 * - The other cases give the values and the problems of the check `rate`.
 * - `lag.max.worst` is the largest lag of the driver in a run of each case.
 */
export const gateCheck: Check = (records) => {
  const floor = floorCheck(records.filter(isFloor));
  const load = rateCheck(records.filter((record) => !isFloor(record)));
  const values: Record<string, number> = { ...floor.values, ...load.values };
  const lag = worstLag(records);
  if (lag === undefined) delete values["lag.max.worst"];
  else values["lag.max.worst"] = lag;
  return { values, problems: [...floor.problems.filter((each) => each.code !== "limit"), ...load.problems] };
};

/** The outcome that a gate plan expects. */
export type GateExpected = "pass" | "block";

/**
 * This function gives the outcome that a gate plan expects. A plan with an added cost in a case (`caseCost`) is a slower
 * subject, thus its gate must block. Each other plan measures the subject of its laws, thus its gate must pass.
 */
export const expectedOf = (plan: Plan): GateExpected => (plan.cases.some((value) => !isStartCase(value) && caseCost(value) > 0) ? "block" : "pass");

/** A plan gate is the gate of the laws of one gate plan, from the jobs of the plan. */
export interface PlanGate {
  readonly plan: string;
  /** This id is the id of the plan of the laws. */
  readonly laws: string;
  readonly expected: GateExpected;
  readonly gate: LawGate;
  /** These jobs are the jobs that no law reads: a job with a problem, or a job on a CPU model with no law. */
  readonly unread: readonly NoReadJob[];
  /** These names are the CPU model of each job of the plan with a machine, in the order of the jobs. */
  readonly cpus: readonly string[];
}

/** This function gives the order of two texts by their code units. It does not change with the locale. */
const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** This function gives the text of a number with at most 3 significant digits. */
const short = (value: number): string => (Number.isInteger(value) ? String(value) : value.toPrecision(3));

/** This function gives the text of a point that a rule of a law leaves out. */
const cutText = (cut: CutPoint, measure: LawMeasure): string =>
  cut.rule === "served"
    ? `${cut.case}: the subject served ${short(cut.served)} of the offered rate. The law reads only a point with ${measure.served ?? 0} or more.`
    : `${cut.case}: a run has ${cut.count} arrivals. The tail of the law needs ${cut.need} or more.`;

/** This function gives the measure of a law with the rules `served`, `tail` and `idle` of the law file: the rules of its fit. */
const rulesOf = (measure: LawMeasure, law: Law): LawMeasure => {
  const served = law.conditions["served"];
  const tail = law.conditions["tail"];
  const net = law.conditions["idle"] === "net" ? { net: true as const } : {};
  const rules = { ...(typeof served === "number" ? { served } : {}), ...(typeof tail === "number" ? { tail } : {}), ...net };
  return { id: measure.id, title: measure.title, residual: measure.residual, ...rules };
};

/** This function tells if a record is a record of the base side of the pairs of a set with a base. */
const isBaseSide = (set: LawSet, record: CaseRecord): boolean => set.base !== undefined && sideOf(record.case.id).side === set.base;

/** This function gives the measure of the law set of a law. The measure of an overhead law ends with `.overhead`. */
const setMeasureOf = (set: LawSet, law: Law): string =>
  set.base !== undefined && law.measure.id.endsWith(OVERHEAD_SUFFIX) ? law.measure.id.slice(0, -OVERHEAD_SUFFIX.length) : law.measure.id;

/** This function gives the text of a point that is not a law point: a cut of a rule, or a problem of a read. */
const missText = (found: CutPoint | LawsProblem, measure: LawMeasure): string => ("rule" in found ? cutText(found, measure) : `${found.path}: ${found.message}`);

/**
 * This function gives the point of an overhead law at a record of a side. The point is the side less the base side of
 * its pair, in one job. The base record must have the subject `base` of the law, the conditions of the side and the
 * same value of the variable. A rule that cuts either record cuts the point. Else the function gives the text of no read.
 */
const overheadPointOf = (set: LawSet, law: Law, rules: LawMeasure, record: CaseRecord, records: readonly CaseRecord[], job: string, bases: readonly JobIdleBase[]): LawPoint | string => {
  const { pair } = sideOf(record.case.id);
  const base = records.find((each) => isBaseSide(set, each) && sideOf(each.case.id).pair === pair);
  if (base === undefined) return `${record.case.id}: the job has no record of its base side "${pair}/${String(set.base)}".`;
  if (base.case.subject !== law.conditions["base"]) return `${base.case.id}: the base side has the subject ${base.case.subject}. The law is an overhead over ${String(law.conditions["base"])}.`;
  const changed = differences({ subject: "", conditions: loadConditionsOf(base, set) }, { subject: "", conditions: loadConditionsOf(record, set) });
  if (changed.length > 0) return `${base.case.id}: the base side differs from the case ${record.case.id} in ${changed.join(", ")}.`;
  const side = lawPointOf(set, rules, record, job, bases, law);
  if (!("x" in side)) return missText(side, rules);
  const under = lawPointOf(set, rules, base, job, bases, law);
  if (!("x" in under)) return missText(under, rules);
  if (under.x !== side.x) return `${base.case.id}: the base side has the ${set.variable.id} ${short(under.x)}, and the case ${record.case.id} has ${short(side.x)}.`;
  return { x: side.x, value: side.value - under.value };
};

/**
 * This function gives the job of one law: a read of each record in the conditions of the law, or the reason of no read.
 * A noise floor of the job over its limit (`FLOOR_LIMITS`) and a job with no noise floor give no read.
 *
 * For an overhead law, each read is a pair of the job (`overheadPointOf`). The records of the base side give no read of their own.
 * A net law gives its idle base (`Law.idle`) to each read. A record with no base of its own job reads the law net of it (`idleBaseFor`).
 */
const gateJobOf = (set: LawSet, law: Law, job: string, timed: Timed, records: readonly CaseRecord[], bases: readonly JobIdleBase[]): GateJob => {
  const id = setMeasureOf(set, law);
  const measure = set.measures.find((each) => each.id === id);
  if (measure === undefined) return { job, reads: [], noRead: `The law set of the plan has no measure "${id}".` };
  const floor = timed.verdict.values[`${measure.id}.floor`];
  const limit = floorLimit(measure.id, timed.machine?.cpu ?? "");
  if (floor === undefined || !Number.isFinite(floor)) return { job, reads: [], noRead: `The job has no noise floor of ${measure.id}. A job with no read of its noise gives no read.` };
  if (limit === undefined) return { job, reads: [], noRead: `The noise floor of ${measure.id} has no limit on this CPU model. A gate needs a limit of the noise.` };
  if (floor > limit) return { job, reads: [], noRead: `The noise floor of ${measure.id} in the job is ${short(floor)}. Its limit is ${limit}, thus the runner is too noisy.` };
  const rules = rulesOf(measure, law);
  const reads: GateRead[] = [];
  const unread: string[] = [];
  for (const record of records) {
    if (isBaseSide(set, record)) continue;
    const changed = lawDifferences(law, record, set);
    if (changed.length > 0) {
      unread.push(`${record.case.id}: the case differs from the conditions of the law in ${changed.join(", ")}.`);
      continue;
    }
    const found = set.base === undefined ? lawPointOf(set, rules, record, job, bases, law) : overheadPointOf(set, law, rules, record, records, job, bases);
    if (typeof found === "string") unread.push(found);
    else if ("x" in found) reads.push({ point: { [set.variable.id]: found.x }, value: found.value });
    else unread.push(missText(found, rules));
  }
  return { job, reads, unread };
};

/** This function gives the cases of load of a gate plan that a law can read. It skips start cases, A/A pairs and base sides. */
const gateLoadCases = (plan: Plan, set: LawSet): readonly Case[] =>
  plan.cases.filter((value): value is Case => !isStartCase(value) && !FLOOR_IDS.includes(value.id) && !(set.base !== undefined && sideOf(value.id).side === set.base));

/**
 * This function gives the gate of the laws of a gate plan. The plan measures the subject again at some points of the laws
 * of the plan `lawPlan`. The gate compares each measured value with the run range of its law (`lawGate` of
 * `@mark1russell7/capacity`).
 *
 * - **The jobs:** each job of the plan with no problem (`jobProblem`) gives the reads of its cases of load. The A/A pairs
 *   give only the noise of the job.
 * - **The laws:** a job reads each law of its CPU model, with the id `<subject>/<plan of the laws>/<cpu>/<measure>`.
 *   For a plan of the laws with a base, the subject is the subject of each side other than the base side.
 *   A job on a CPU model with no law goes into `unread`. A law with no job is not a case of the gate.
 * - **The noise:** a job with a noise floor of a measure over its limit gives no read of the laws of that measure.
 * - **The reads:** a record must have the subject and the conditions of the law (`lawDifferences`). A point that the
 *   rules of the law leave out (`served`, `tail`) gives no read. Each such record goes into the list `unread` of its job.
 * - **The overhead:** a read of an overhead law is a side less the base side of its pair, in one job.
 * - **The run range:** the residuals at the load of a read give the width of its range (the spread `load`). A law file with
 *   no points gives one width for all loads.
 * - **No read:** a gate with no case, or with too few jobs for a case, is "no read". It does not pass (`lawGate`).
 * - **More jobs:** each case gives `again`, the count of reads of one new job at the load points of the plan. A case with no
 *   power then gets `more` of `lawGate`. `gateAgainOf` makes the new jobs from it (CAP-122).
 * - **The second look:** with `options.decided`, the cases of the first look, the gate keeps only the laws of those cases.
 *   Thus the family stays the same. Each decided case keeps its outcome, and `lawGate` tests the others with all jobs.
 * - **The idle base:** a law with the condition `idle` "net" reads each point net of its idle base (`netValueOf`). The base of the
 *   same job in `options.idle` comes first. The idle base of the law (`Law.idle`) is next, and the bases of the CPU model are last.
 *
 * The function throws a `RangeError` for a plan of the laws with no law set.
 */
export const planGate = (plan: Plan, lawPlan: Plan, jobs: readonly LawJob[], laws: readonly Law[], options: PlanGateOptions = {}): PlanGate => {
  const { idle = [], ...levels } = options;
  const set = lawPlan.laws;
  if (set === undefined) throw new RangeError(`The plan "${lawPlan.id}" has no law set.`);
  const own = jobs.filter((each) => each.timed.plan === plan.id).sort((a, b) => order(jobName(a.timed), jobName(b.timed)));
  const unread: NoReadJob[] = [];
  const cpus: string[] = [];
  const byLaw = new Map<string, GateJob[]>();
  for (const { timed, records: all } of own) {
    const job = jobName(timed);
    if (timed.machine !== null) cpus.push(timed.machine.cpu);
    const records = all.filter((record) => record.format === RECORD_FORMAT && !isFloor(record));
    const why = jobProblem(plan.id, timed, records);
    if (why !== null || timed.machine === null) {
      unread.push({ job, reason: why ?? "The manifest of the job has no machine." });
      continue;
    }
    const cpu = timed.machine.cpu;
    const model = cpuEntry(CPU_IDS, cpu).value;
    const prefixes = [...new Set(records.filter((record) => !isBaseSide(set, record)).map((record) => `${record.case.subject}/${lawPlan.id}/${model ?? ""}/`))];
    const found = model === null ? [] : laws.filter((law) => prefixes.some((prefix) => law.id.startsWith(prefix)));
    if (found.length === 0) {
      unread.push({ job, reason: `The plan "${lawPlan.id}" has no law on the CPU model "${cpu}".` });
      continue;
    }
    for (const law of found) byLaw.set(law.id, [...(byLaw.get(law.id) ?? []), gateJobOf(set, law, job, timed, records, idle)]);
  }
  // A later look keeps the cases of the first look, thus each look has the same family.
  const first = levels.decided === undefined ? undefined : new Set(levels.decided.map((each) => each.case));
  const points = gateLoadCases(plan, set);
  const cases = laws
    .filter((law) => byLaw.has(law.id) && (first === undefined || first.has(law.id)))
    .sort((a, b) => order(a.id, b.id))
    .map((law) => ({ law, jobs: byLaw.get(law.id) ?? [], again: lawPointsOf(set, law, points).read.length }));
  return { plan: plan.id, laws: lawPlan.id, expected: expectedOf(plan), gate: lawGate(cases, { spread: "load", ...levels }), unread, cpus };
};

/** This count is the most reads of the summary that the laws left out. The summary tells the count of the others. */
export const SUMMARY_UNREAD = 12;

/** This function gives the text of a p in a cell of a table. */
const pText = (value: number | undefined): string => (value === undefined ? "" : value < 1e-4 ? value.toExponential(1) : short(value));

/**
 * This function gives the summary of the gate of a plan in Markdown. It tells the outcome and the expected outcome, with a
 * row for each law. It lists each job that no law reads, each job with no read of a law, and the first reads that the laws left out.
 */
export const gateSummaryOf = (result: PlanGate): string => {
  const { gate } = result;
  const good = gate.outcome === result.expected;
  const lines = [
    `## The gate of the plan ${result.plan}`,
    "",
    `The plan measures the subject again at points of the laws of the plan ${result.laws}. ${
      result.expected === "block" ? "It adds a cost to the requests of its cases, thus the gate must block." : "It adds no cost, thus the gate must pass."
    } The gate gives **${gate.outcome}**${good ? "." : `, not **${result.expected}**.`}`,
    "",
    `The run range has the level ${gate.level}. The family of tests has the level ${gate.alpha}. A side needs ${gate.need} jobs or more.`,
    "",
  ];
  if (gate.cases.length > 0) {
    lines.push("| Law | Outcome | Jobs | Reads | Above | Below | Adjusted p above | Adjusted p below | Reason |", "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |");
    for (const each of gate.cases) {
      const sum = (pick: (job: (typeof each.jobs)[number]) => number): number => each.jobs.reduce((total, job) => total + pick(job), 0);
      const [high, low] = [each.sides.find((side) => side.side === "high"), each.sides.find((side) => side.side === "low")];
      const cells = [
        escapeMarkdown(each.case),
        each.outcome,
        String(each.jobs.length),
        String(sum((job) => job.reads)),
        String(sum((job) => job.high)),
        String(sum((job) => job.low)),
        pText(high?.adjusted),
        pText(low?.adjusted),
        escapeMarkdown(each.reason),
      ];
      lines.push(`| ${cells.join(" | ")} |`);
    }
    lines.push("");
  }
  if (result.unread.length > 0) {
    lines.push("Jobs that no law reads:", "", ...result.unread.map((each) => `- ${escapeMarkdown(each.job)}: ${escapeMarkdown(each.reason)}`), "");
  }
  const noRead = gate.cases.flatMap((each) => each.noRead.map((job) => `- ${escapeMarkdown(each.case)}, ${escapeMarkdown(job.job)}: ${escapeMarkdown(job.reason)}`));
  if (noRead.length > 0) lines.push("Jobs with no read of a law:", "", ...noRead, "");
  const left = gate.cases.flatMap((each) => each.jobs.flatMap((job) => job.unread.map((text) => `- ${escapeMarkdown(each.case)}, ${escapeMarkdown(job.job)}: ${escapeMarkdown(text)}`)));
  if (left.length > 0) {
    lines.push(`Reads that the laws left out: ${left.length}.`, "", ...left.slice(0, SUMMARY_UNREAD));
    if (left.length > SUMMARY_UNREAD) lines.push(`- and ${left.length - SUMMARY_UNREAD} more`);
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
};

/** This count is a margin in standard deviations of a Poisson count of arrivals. A point of a gate plan keeps it over the tail need. */
export const TAIL_MARGIN = 4;

/** The points of a gate plan that one law reads in each job, and the text of each point that the law cannot read. */
export interface LawPoints {
  readonly read: readonly string[];
  readonly cut: readonly string[];
}

/** This function gives the quantile level of a measure of a law set, or nothing for a measure that is not a quantile. */
const levelOf = (id: string): number | undefined => (Object.hasOwn(QUANTILE_MEASURES, id) ? QUANTILE_MEASURES[id as QuantileMeasure] : undefined);

/**
 * This function gives the points of the cases of a gate plan that a law reads in each job. A point is a case of the subject
 * of the law, not on the base side of a pair. Its variable is in the range of the law. For a quantile with the rule `tail`,
 * the planned arrivals of a run must reach the tail need (`tailNeed`). With Poisson arrivals, the planned count less
 * `TAIL_MARGIN` standard deviations must reach it. The rule `served` depends on the runner, thus the function does not examine it.
 */
export const lawPointsOf = (set: LawSet, law: Law, cases: readonly Case[]): LawPoints => {
  const variable = law.variables.find((each) => each.id === set.variable.id);
  const tail = law.conditions["tail"];
  const level = levelOf(setMeasureOf(set, law));
  const need = typeof tail === "number" && level !== undefined ? tailNeed(tail, level) : 0;
  const read: string[] = [];
  const cut: string[] = [];
  for (const value of cases) {
    if (value.subject !== law.subject) continue;
    const point = casePointOf(value, set, value.id);
    const x = point.tag === "ok" ? point.value[set.variable.id] : undefined;
    const arrivals = arrivalsOf(value);
    const least = value.arrivals.arrivals === "poisson" ? arrivals - TAIL_MARGIN * Math.sqrt(arrivals) : arrivals;
    if (x === undefined || variable === undefined) cut.push(`${value.id}: the case has no ${set.variable.id} of the law.`);
    else if (x < variable.min || x > variable.max) cut.push(`${value.id}: the ${set.variable.id} ${short(x)} is outside the range of the law, from ${short(variable.min)} to ${short(variable.max)}.`);
    else if (least < need) cut.push(`${value.id}: a run plans ${arrivals} arrivals. The tail of the law needs ${need}, with a margin of ${TAIL_MARGIN} standard deviations.`);
    else read.push(value.id);
  }
  return { read, cut };
};

/** This function gives the plan of the laws and the CPU id of a law with an id of the form `<subject>/<plan>/<CPU id>/<measure>`. */
const lawPlaceOf = (law: Law): { readonly plan: string; readonly cpu: string } => {
  const [plan = "", cpu = ""] = law.id.slice(law.subject.length + 1).split("/");
  return { plan, cpu };
};

/**
 * This function gives the problems of the power of a gate plan. For each law of its plan of the laws, on each CPU model, each
 * job must read the law at `gateReadsFor` points or more (`lawPointsOf`). The count of points must be enough
 * for the jobs of the plan and for 2 jobs (`GATE_JOBS`). When 2 jobs are enough, the others measure nothing (`gateEnoughOf`).
 * The count of laws is the count of laws of the plan of the laws on that CPU model. A job with fewer points cannot reject a
 * side of the law, thus the gate of the law gives no read, also with more jobs.
 *
 * The function gives no problem for a plan with no plan of the laws or too few jobs: `gatePlanProblems` and `planProblems` give them.
 */
export const gatePowerProblems = (plan: Plan, plans: readonly Plan[], laws: readonly Law[]): readonly PlanProblem[] => {
  const lawPlan = plans.find((each) => each.id === plan.gate?.laws);
  const set = lawPlan?.laws;
  const jobs = plan.jobs ?? 1;
  if (lawPlan === undefined || set === undefined || jobs < GATE_JOBS) return [];
  const cases = gateLoadCases(plan, set);
  const own = laws.filter((law) => lawPlaceOf(law).plan === lawPlan.id);
  const problems: PlanProblem[] = [];
  for (const cpu of [...new Set(own.map((law) => lawPlaceOf(law).cpu))].sort()) {
    const group = own.filter((law) => lawPlaceOf(law).cpu === cpu);
    const need = Math.max(gateReadsFor(jobs, group.length), gateReadsFor(GATE_JOBS, group.length));
    for (const law of group) {
      const { read, cut } = lawPointsOf(set, law, cases);
      if (read.length >= need) continue;
      const why = `${jobs} jobs and ${group.length} laws on ${cpu} need ${need} points in each job (gateReadsFor)`;
      const message = `The law ${law.id} reads ${read.length} points of the plan in each job, and ${why}. Fewer points cannot reject a side. ${cut.join(" ")}`;
      problems.push({ code: "gate", path: "cases", message: message.trim() });
    }
  }
  return problems;
};
