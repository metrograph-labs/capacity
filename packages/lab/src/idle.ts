import type { Law } from "@mark1russell7/capacity";
import { convertible, quantity, valueIn, type Quantity } from "@mark1russell7/quantity";
import { canonicalJson } from "@mark1russell7/rigor-generators";
import { median } from "@mark1russell7/rigor-statistics";
import { connectionsOf, isIdleCase, sideOf, subjectNameOf, type Case } from "./case.ts";
import { OVERHEAD_SIDES } from "./overhead.ts";
import type { CaseRecord, Measures, RunRecord } from "./record.ts";
import type { Check, CheckProblem } from "./verdict.ts";
import { jobName, type LawJob } from "./manifest.ts";

/**
 * These measures are the idle base of a subject, with the unit of each. They come from the runs of an idle case.
 *
 * - `cpu.rate` is the CPU time of the container over the elapsed time of the run: the cores that the idle process uses.
 * - `memory.own` is the usage at the end of the run less the page cache. `memory.own.high` is the highest of the same
 *   difference over the readings of the run. The page cache goes to the case that reads a file first, thus a base leaves it out (CAP-83).
 * - An idle run answers no request. Thus it has no measure for each request.
 */
export const IDLE_MEASURES = { "cpu.rate": "{core}", "memory.own": "B", "memory.own.high": "B" } as const;

/** An idle measure is the name of a measure of the idle base. */
export type IdleMeasure = keyof typeof IDLE_MEASURES;

/** These names are the idle measures, in the order of `IDLE_MEASURES`. */
const NAMES = Object.keys(IDLE_MEASURES) as IdleMeasure[];

/**
 * The idle base of a subject is the median of each idle measure over the runs of one record of an idle case. A
 * later fit subtracts it from the totals of a record of load of the same subject (`netRequestCpu`).
 */
export interface IdleBase {
  readonly subject: string;
  /** This id is the id of the idle case. */
  readonly case: string;
  /** This count is the runs of the record. */
  readonly runs: number;
  /** This text is the load of the idle case: its instance and its connections (`loadOf`). A base applies only to a record with the same load. */
  readonly load: string;
  /** This text is the digest of the files of the subject (`CaseRecord.files`). A base of an older record has none. */
  readonly files?: string;
  /** This value tells that the cell of the base had no prober (`CaseRecord.prober`). A prober uses CPU time of the host, thus a base applies only to a record with the same value. */
  readonly prober?: false;
  readonly measures: Readonly<Record<IdleMeasure, Quantity>>;
}

/**
 * This function gives the load of a case. An idle base must have the load of its record. The load is the canonical JSON of the instance
 * and the connections (`connectionsOf`). The rate, the duration and the runs of the case are not part of it.
 */
export const loadOf = (value: Pick<Case, "instance" | "connections">): string => canonicalJson({ instance: value.instance, connections: connectionsOf(value) });

/**
 * This function gives the idle measures of one run. The CPU rate is the CPU time over the elapsed time. A run with no
 * read of the CPU time or of the elapsed time, or with no elapsed time, gives null for the CPU rate.
 */
export const idleRunMeasures = (run: RunRecord): Measures<IdleMeasure> => {
  const cpu = run.measures.cpu ?? null;
  const elapsed = run.measures.elapsed ?? null;
  const seconds = elapsed === null ? 0 : valueIn(elapsed, "s");
  return {
    "cpu.rate": cpu === null || !(seconds > 0) ? null : quantity(valueIn(cpu, "{core}·s") / seconds, IDLE_MEASURES["cpu.rate"]),
    "memory.own": run.measures["memory.own"] ?? null,
    "memory.own.high": run.measures["memory.own.high"] ?? null,
  };
};

/**
 * This function gives the problems of a record of an idle case. The case is idle. Each run sends no request and lasts
 * the hold of the case or more. Each run has a read of each idle measure. A record with no run is a problem.
 */
export const idleProblems = (record: CaseRecord): readonly CheckProblem[] => {
  const id = record.case.id;
  if (!isIdleCase(record.case)) return [{ code: "record", path: id, message: `The case ${id} is not an idle case. An idle base comes only from an idle case.` }];
  if (record.runs.length === 0) return [{ code: "read", path: id, message: "The record has no run, thus no idle base." }];
  const hold = valueIn(record.case.duration, "s");
  return record.runs.flatMap((run) => {
    const path = `${id} run ${run.index}`;
    const problems: CheckProblem[] = [];
    const planned = run.measures.planned?.value ?? 0;
    if (planned > 0) problems.push({ code: "run", path, message: `The run planned ${planned} requests. An idle run sends no request.` });
    const elapsed = run.measures.elapsed ?? null;
    if (elapsed !== null && valueIn(elapsed, "s") < hold) {
      problems.push({ code: "run", path, message: `The run lasted ${valueIn(elapsed, "s")} s, less than the hold of ${hold} s. The harness did not hold the run.` });
    }
    const measures = idleRunMeasures(run);
    for (const name of NAMES) if (measures[name] === null) problems.push({ code: "read", path, message: `The run has no read of ${name}.` });
    return problems;
  });
};

/**
 * This function gives the idle base of a record of an idle case: the median of each idle measure over its runs. A
 * record with a problem of `idleProblems` gives its problems.
 */
export const idleBaseOf = (record: CaseRecord): IdleBase | readonly CheckProblem[] => {
  const problems = idleProblems(record);
  if (problems.length > 0) return problems;
  const runs = record.runs.map(idleRunMeasures);
  const measures = Object.fromEntries(
    NAMES.map((name) => [name, quantity(median(runs.map((each) => (each[name] as Quantity).value)), IDLE_MEASURES[name])]),
  ) as Record<IdleMeasure, Quantity>;
  return { subject: record.case.subject, case: record.case.id, runs: record.runs.length, load: loadOf(record.case), ...(record.files === undefined ? {} : { files: record.files }), ...(record.prober === undefined ? {} : { prober: record.prober }), measures };
};

/**
 * This check is the check of the plan `idle`. Each case of the plan is an idle case.
 *
 * - `<case>.<measure>` is the idle base of the case, for each measure of `IDLE_MEASURES`, in the unit of the measure.
 * - A pair is the cases `<pair>/bare` and `<pair>/service` on one Node, as in the plan `overhead`. `<pair>.<measure>.overhead` is the
 *   base of the service side less the base of the bare side. A case with no partner gives no overhead.
 * - A record with a problem of `idleProblems` gives its problems and no value.
 */
export const idleCheck: Check = (records) => {
  const values: Record<string, number> = {};
  const problems: CheckProblem[] = [];
  const bases = new Map<string, { readonly base: IdleBase; readonly of: Case }>();
  for (const record of records) {
    const base = idleBaseOf(record);
    if (Array.isArray(base)) {
      problems.push(...base);
      continue;
    }
    const found = base as IdleBase;
    bases.set(found.case, { base: found, of: record.case });
    for (const name of NAMES) values[`${found.case}.${name}`] = found.measures[name].value;
  }
  for (const [id, service] of bases) {
    const { pair, side } = sideOf(id);
    if (pair === "" || side !== "service") continue;
    const bare = bases.get(`${pair}/bare`);
    if (bare === undefined || bare.of.node !== service.of.node) continue;
    if (subjectNameOf(bare.of) !== OVERHEAD_SIDES.bare || subjectNameOf(service.of) !== OVERHEAD_SIDES.service) continue;
    for (const name of NAMES) values[`${pair}.${name}.overhead`] = service.base.measures[name].value - bare.base.measures[name].value;
  }
  return { values, problems };
};

/** A job idle base is the idle base of one record of a job. It has the name of the job and the CPU model of the record. */
export interface JobIdleBase extends IdleBase {
  /** This name is the name of the job (`jobName`). */
  readonly job: string;
  readonly cpu: string;
}

/** The idle bases of some jobs, and the problems of the records and the jobs that gave no base. */
export interface IdleBases {
  readonly bases: readonly JobIdleBase[];
  readonly problems: readonly CheckProblem[];
}

/**
 * This function gives the idle base of each record of an idle case in some jobs (`readJobs`), in the order of the jobs.
 * It ignores the records of load. A job with a problem in its verdict gives a problem and no base. Thus a fit reads only
 * the bases of good jobs. The path of each problem starts with the name of its job.
 */
export const idleBasesOf = (jobs: readonly LawJob[]): IdleBases => {
  const bases: JobIdleBase[] = [];
  const problems: CheckProblem[] = [];
  for (const { timed, records } of jobs) {
    const job = jobName(timed);
    const idle = records.filter((record) => isIdleCase(record.case));
    if (idle.length === 0) continue;
    if (timed.verdict.problems.length > 0) {
      problems.push({ code: "record", path: job, message: `The verdict of the job has ${timed.verdict.problems.length} problems. An idle base comes only from a job with no problem.` });
      continue;
    }
    for (const record of idle) {
      const base = idleBaseOf(record);
      if (Array.isArray(base)) problems.push(...base.map((each) => ({ ...each, path: `${job}: ${each.path}` })));
      else bases.push({ ...(base as IdleBase), job, cpu: record.machine.cpu });
    }
  }
  return { bases, problems };
};

/**
 * This function gives the CPU time of one request less the idle base, in each run of a record of load, in
 * `{core}·ms/{request}`. The value of a run is its `cpu.request` less the base CPU rate times its elapsed time over its answered requests.
 *
 * The CPU time of a request (`cpu.request`) includes the idle CPU time of the run. At a low rate, that part is large. This
 * value removes it. The record and the base must have one subject. Use a base of the same job, or of the same CPU model.
 * An idle record, another subject, and a run with no read or no answered request give a problem.
 */
export const netRequestCpu = (record: CaseRecord, base: IdleBase): readonly number[] | CheckProblem => {
  const id = record.case.id;
  if (isIdleCase(record.case)) return { code: "record", path: id, message: `The case ${id} is an idle case. It has no request.` };
  if (record.case.subject !== base.subject) {
    return { code: "record", path: id, message: `The case ${id} has the subject ${record.case.subject}. The idle base ${base.case} has the subject ${base.subject}.` };
  }
  if (record.runs.length === 0) return { code: "read", path: id, message: "The record has no run, thus no CPU time of a request." };
  const rate = valueIn(base.measures["cpu.rate"], IDLE_MEASURES["cpu.rate"]);
  const values: number[] = [];
  for (const run of record.runs) {
    const path = `${id} run ${run.index}`;
    const request = run.measures["cpu.request"] ?? null;
    const elapsed = run.measures.elapsed ?? null;
    const answered = run.measures.answered?.value ?? null;
    if (elapsed === null || answered === null) return { code: "read", path, message: "The run has no read of elapsed or answered." };
    if (answered === 0) return { code: "read", path, message: "The run answered no request." };
    if (request === null) return { code: "read", path, message: "The run has no read of cpu.request." };
    values.push(valueIn(request, "{core}·ms/{request}") - (rate * valueIn(elapsed, "s") * 1000) / answered);
  }
  return values;
};

/** This function gives the median of each idle measure over some idle bases. The list must have a base. */
export const medianMeasures = (bases: readonly IdleBase[]): Record<IdleMeasure, Quantity> =>
  Object.fromEntries(NAMES.map((name) => [name, quantity(median(bases.map((each) => each.measures[name].value)), IDLE_MEASURES[name])])) as Record<IdleMeasure, Quantity>;

/**
 * A point base is the idle base of one record of load, with its rule. The rule is the same job, the idle base of the law
 * (`Law.idle`), or the same CPU model.
 */
export interface PointBase {
  readonly base: IdleBase;
  readonly rule: "job" | "law" | "cpu";
  /** This count is the bases that the rule took. It is 1 for the same job, the bases of the law or the bases of the CPU model. */
  readonly count: number;
}

/** A law base is the part of a law that `idleBaseFor` reads: its id, its subject and the idle base of its fit. */
export type LawBase = Pick<Law, "id" | "subject" | "idle">;

/**
 * This function gives the idle base of a law as an idle base of the lab. Each idle measure must have an amount in a unit of
 * its kind. A law with no idle base, or with no amount of an idle measure, gives undefined.
 */
export const lawIdleBase = (law: LawBase): IdleBase | undefined => {
  const { idle } = law;
  if (idle === undefined) return undefined;
  const measures: Partial<Record<IdleMeasure, Quantity>> = {};
  for (const name of NAMES) {
    const amount = idle.measures[name];
    if (amount === undefined || !convertible(amount.unit, IDLE_MEASURES[name])) return undefined;
    measures[name] = quantity(valueIn(amount, IDLE_MEASURES[name]), IDLE_MEASURES[name]);
  }
  return { subject: law.subject, case: law.id, runs: idle.runs, load: idle.load, measures: measures as Record<IdleMeasure, Quantity> };
};

/**
 * This function gives the idle base of a record of load in the job `job` (CAP-83). Each base must have the subject and the
 * load (`loadOf`) of the record. A base and its record both have a prober, or both have none. The rules apply in this sequence:
 *
 * 1. **`job`:** the base of the same job.
 * 2. **`law`:** the idle base of the law `law` (`lawIdleBase`), when the law has the subject and the load of the record.
 *    A gate run with no idle case reads the points of a net law with it.
 * 3. **`cpu`:** the median of each idle measure over the bases of the CPU model of the record. Each base has the version of
 *    the subject of the record (`files`). Thus the median does not mix two versions.
 *
 * With no such base, the function gives undefined.
 */
export const idleBaseFor = (bases: readonly JobIdleBase[], record: CaseRecord, job: string, law?: LawBase): PointBase | undefined => {
  const load = loadOf(record.case);
  const fits = bases.filter((each) => each.subject === record.case.subject && each.load === load && each.prober === record.prober);
  const own = fits.find((each) => each.job === job);
  if (own !== undefined) return { base: own, rule: "job", count: 1 };
  const kept = law === undefined ? undefined : lawIdleBase(law);
  if (kept !== undefined && kept.subject === record.case.subject && kept.load === load) return { base: kept, rule: "law", count: law?.idle?.bases ?? 1 };
  const model = fits.filter((each) => each.cpu === record.machine.cpu && each.files === record.files);
  const [first] = model;
  if (first === undefined) return undefined;
  const runs = model.reduce((sum, each) => sum + each.runs, 0);
  return { base: { subject: first.subject, case: first.case, runs, load, measures: medianMeasures(model) }, rule: "cpu", count: model.length };
};
