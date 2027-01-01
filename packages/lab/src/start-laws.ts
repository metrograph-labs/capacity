/**
 * This module gives the laws of the start cases. Each law gives a start measure over the size of a store, for one arm,
 * one kind of start and one CPU model. The fit, the knee and the examination of each law are the fit of the laws of load (`fitLawFrom`).
 */
import { DEFAULT_LEVEL, SLUG, leastCount, leastGroups, type ConditionValue, type KneeRule, type Noise, type ResidualKind, type Run } from "@mark1russell7/capacity";
import { isRecord } from "@mark1russell7/optional/read";
import { valueIn } from "@mark1russell7/quantity";
import { cpuEntry } from "@mark1russell7/rigor-bench";
import { canonicalHash } from "@mark1russell7/rigor-generators";
import { noiseFloor } from "@mark1russell7/rigor-statistics";
import type { Case } from "./case.ts";
import { FLOOR_K, FLOOR_PAIRS } from "./floor.ts";
import {
  CPU_IDS,
  conditionProblems,
  differences,
  fitFieldProblems,
  fitLawFrom,
  isProblems,
  kneeFieldProblems,
  kneeOf,
  uniqueRuns,
  variableProblems,
  type Facts,
  type FittedLaw,
  type Laws,
  type LawSetProblem,
  type LawsOptions,
  type LawsProblem,
  type LawVariable,
} from "./laws.ts";
import { LAW_PACKAGES, packageConditionsOf } from "./packages.ts";
import type { StartReading, StartRecord } from "./start-measure.ts";
import { START_MEASURES, START_RECORD_FORMAT, type StartMeasure } from "./start-record.ts";
import type { HeapPhase } from "./subject/heap-stop.ts";
import { childLimitOf, isStartCase, type StartArm, type StartCase } from "./start.ts";
import { jobName, jobProblem, type LawJob, type Timed } from "./manifest.ts";

/** A start law measure is one measure of the start readings that gets a law. The A/A pair of the base gives its noise. */
export interface StartLawMeasure {
  readonly id: StartMeasure;
  /** This slug is the last part of the id of each law of the measure, for example `live-peak` for `livePeak`. */
  readonly law: string;
  /** This text is the start of the title of each law of the measure, for example "The peak memory of a start". */
  readonly title: string;
  readonly residual: ResidualKind;
  /** These ids name the forms of `FORMS` that compete. With no value, each form of `FORMS` competes. */
  readonly forms?: readonly string[];
  /** This rule gives the knee of each law of the measure, with `lawKnee` of `@mark1russell7/capacity`. */
  readonly knee?: KneeRule;
}

/**
 * A start law set tells the laws that the start records of a plan give. The field `startLaws` of a plan holds it.
 * The variable is a variable of the subject. The field `from` tells where each point gets the value of the variable.
 *
 * - `seed` (the default): the amount that the seed wrote in the store of the point.
 * - `run`: the amount that the run gave in its last line `amounts`, for a run variable of the contract. No point sets it.
 */
export interface StartLawSet {
  readonly variable: LawVariable;
  readonly from?: StartLawSource;
  readonly measures: readonly StartLawMeasure[];
  readonly conditions?: Readonly<Record<string, ConditionValue>>;
}

/** These sources give the value of the variable of a start law: the seed of the store, or the run of the app. */
export const START_LAW_SOURCES = ["seed", "run"] as const;

/** A start law source tells where each point of a start law gets the value of its variable. */
export type StartLawSource = (typeof START_LAW_SOURCES)[number];

/** A start kind tells if a start opens the store of the seed (`first`) or the store after an earlier start (`second`). */
export type StartKind = "first" | "second";

/**
 * These names are the conditions of a start law that come from the records. The hash `target` holds each fact of the target,
 * and the hash `arm` holds each fact of the arm. The other names show the main facts in plain values. The last names are the
 * packages of the start program (`packageConditionsOf`).
 */
export const START_CONDITIONS: readonly string[] = ["cpu.model", "node", "image", "memory.limit", "swap.limit", "cpus.limit", "heap.limit", "target", "seeder", "commit", "arm", "start", "watch", ...Object.keys(LAW_PACKAGES)];

/** This function gives the problems of one measure of a start law set. `seen` holds the ids and `laws` holds the slugs. */
const startMeasureProblems = (value: unknown, path: string, seen: Set<string>, laws: Set<string>): readonly LawSetProblem[] => {
  if (!isRecord(value)) return [{ code: "laws", path, message: "The measure is not a record." }];
  const problems: LawSetProblem[] = [];
  const add = (at: string, message: string): void => void problems.push({ code: "laws", path: `${path}${at}`, message });
  const { id, law } = value;
  if (typeof id !== "string" || !Object.hasOwn(START_MEASURES, id)) add(".id", `The measure is not one of ${Object.keys(START_MEASURES).join(", ")}.`);
  else if (seen.has(id)) add(".id", `The measure "${id}" is in the set two times.`);
  else seen.add(id);
  if (typeof law !== "string" || !SLUG.test(law)) add(".law", 'The law slug is not lower-case words joined by ".", "-" or "/".');
  else if (laws.has(law)) add(".law", `The law slug "${law}" is in the set two times.`);
  else laws.add(law);
  if (value["prediction"] !== undefined) add(".prediction", "A start law set has no prediction of a knee. The summary does not read it.");
  problems.push(...fitFieldProblems(value, path), ...kneeFieldProblems(value["knee"], path));
  return problems;
};

/**
 * This function examines the start law set of a plan and gives each problem that it finds. Each case must be a start case.
 * For a variable from the seed, each point of each case must have an amount of the variable. The points of a case have one
 * amount of each other variable. Otherwise a law of the variable also holds the effect of another variable. For a variable
 * from the run, no point sets the variable, and the other variables of the points make it move. A correct set gives an empty list.
 */
export const startLawSetProblems = (laws: unknown, cases: readonly (Case | StartCase)[]): readonly LawSetProblem[] => {
  if (!isRecord(laws)) return [{ code: "laws", path: "startLaws", message: "The start law set is not a record." }];
  const problems: LawSetProblem[] = [];
  const { variable, measures, conditions, from } = laws;
  problems.push(...variableProblems(variable, "startLaws.variable"));
  if (from !== undefined && !START_LAW_SOURCES.includes(from as StartLawSource)) {
    problems.push({ code: "laws", path: "startLaws.from", message: `The source of the variable is not one of ${START_LAW_SOURCES.join(", ")}.` });
  }
  if (!Array.isArray(measures) || measures.length === 0) {
    problems.push({ code: "laws", path: "startLaws.measures", message: "The set has no measure. A start law set gives a law for one measure or more." });
  } else {
    const seen = new Set<string>();
    const slugs = new Set<string>();
    measures.forEach((value: unknown, index) => problems.push(...startMeasureProblems(value, `startLaws.measures[${index}]`, seen, slugs)));
  }
  problems.push(...conditionProblems(conditions, "startLaws.conditions", (name) => START_CONDITIONS.includes(name)));
  if (problems.length > 0) return problems;
  const id = (variable as LawVariable).id;
  cases.forEach((value, index) => {
    const path = `cases[${index}]`;
    if (!isStartCase(value)) return void problems.push({ code: "laws", path, message: `The case "${value.id}" is a case of load. A plan with start laws has only start cases.` });
    if (from === "run") {
      value.points.forEach((point, at) => {
        if (point.at[id] !== undefined) problems.push({ code: "laws", path: `${path}.points[${at}].at`, message: `The point "${point.id}" sets the variable "${id}". The variable comes from the run, thus no point sets it.` });
      });
      return;
    }
    value.points.forEach((point, at) => {
      if (point.at[id] === undefined) problems.push({ code: "laws", path: `${path}.points[${at}].at`, message: `The point "${point.id}" has no amount of the variable "${id}".` });
    });
    const others = new Set(value.points.flatMap((point) => Object.keys(point.at)).filter((name) => name !== id));
    for (const name of others) {
      const amounts = new Set(value.points.map((point) => (point.at[name] === undefined ? "none" : canonicalHash(point.at[name]))));
      if (amounts.size > 1) {
        problems.push({ code: "laws", path: `${path}.points`, message: `The points have more than one amount of the variable "${name}". A start law moves only "${id}", thus each other variable stays at one amount.` });
      }
    }
  });
  return problems;
};

/** This function gives the conditions of a start law from one record, one arm and one kind of start (`START_CONDITIONS`), with no package. */
export const startConditionsOf = (record: StartRecord, arm: StartArm, start: StartKind, set: StartLawSet): Readonly<Record<string, ConditionValue>> => {
  const { target } = record.case;
  return {
    "cpu.model": record.machine.cpu,
    node: target.node,
    image: target.image,
    "memory.limit": target.memory,
    "swap.limit": target.swap,
    "cpus.limit": target.cpus,
    "heap.limit": target.heapLimit ?? "none",
    target: canonicalHash(target),
    seeder: record.case.seeder,
    commit: arm.commit,
    arm: canonicalHash(arm),
    start,
    watch: record.case.watch,
    ...set.conditions,
  };
};

/** A start law point is one reading of an arm, with the value of the variable and its job. */
export interface StartLawPoint {
  readonly reading: StartReading;
  readonly x: number;
  readonly timed: Timed;
}

/** A start law bound is a start that passed its heap limit or its time limit. The measure was `value` or more, in the unit of `START_MEASURES`. */
export interface StartLawBound {
  readonly measure: StartMeasure;
  readonly value: number;
  readonly x: number;
  readonly timed: Timed;
}

/**
 * This table gives the measure of the heap in each phase of a child. V8 can stop a child at the work of the program between
 * the two phases, or at its close. No measure reads the heap at these times.
 */
const PHASE_MEASURES: Readonly<Record<HeapPhase, StartMeasure | undefined>> = { start: "heapPeak", ready: undefined, watch: "watchHeapPeak", close: undefined };

/**
 * This function gives the measure of a failure and the amount that the measure passed. It gives undefined for a failure that tells no amount.
 *
 * The time limit of a child starts before its container. Thus the time to ready was more than the time limit without the start of the
 * container and without the time before the app. The bound is not above the limit of the case, because one check gives the start of the container.
 */
const stopOf = (record: StartRecord, { heap, opened }: StartRecord["failures"][number]): { readonly measure: StartMeasure; readonly value: number } | undefined => {
  if (opened !== undefined) {
    const unit = START_MEASURES.ready;
    const value = Math.min(valueIn(record.case.limit, unit), valueIn(childLimitOf(record.case), unit) - valueIn(record.check.start, unit) - valueIn(opened, unit));
    return value > 0 ? { measure: "ready", value } : undefined;
  }
  const measure = heap === undefined ? undefined : PHASE_MEASURES[heap.phase];
  return heap === undefined || measure === undefined ? undefined : { measure, value: valueIn(heap.used, START_MEASURES[measure]) };
};

/** A start group holds the points of one arm and one kind of start on one CPU model. It also has the lower bounds of its failures, and the facts that they share. */
export interface StartGroup {
  readonly arm: string;
  readonly start: StartKind;
  readonly facts: Facts;
  readonly first: string;
  readonly points: StartLawPoint[];
  readonly bounds: StartLawBound[];
}

/** An A/A pair is the reading of the base and the reading of its A/A copy, on one point in one round of one job. */
export interface AaPair {
  readonly base: StartReading;
  readonly aa: StartReading;
  readonly timed: Timed;
}

/**
 * The start groups of one CPU model hold the group of each arm and kind of start. They also hold the A/A pairs of
 * each kind of start, each failure and each problem of the records.
 */
export interface StartGroups {
  readonly groups: readonly StartGroup[];
  readonly pairs: ReadonlyMap<StartKind, readonly AaPair[]>;
  readonly failures: readonly LawsProblem[];
  readonly problems: readonly LawsProblem[];
}

/** This function gives the value of a measure in a reading, in the unit of `START_MEASURES`, or null for a reading with no value. */
export const readingValue = (reading: StartReading, measure: StartMeasure): number | null => {
  const amount = reading.measures[measure];
  return amount === null || amount === undefined ? null : valueIn(amount, START_MEASURES[measure]);
};

/**
 * This function gives the noise of a start measure from the A/A pairs of a group. It applies `noiseFloor` of
 * `@mark1russell7/rigor-statistics` to the differences of the A/A copy and the base. It uses `FLOOR_K` and `FLOOR_PAIRS` pairs or more.
 */
const startNoiseOf = (measure: StartMeasure, cpu: string, pairs: readonly AaPair[]): Noise | string => {
  const differences: number[] = [];
  const runs: Run[] = [];
  for (const { base, aa, timed } of pairs) {
    const low = readingValue(base, measure);
    const high = readingValue(aa, measure);
    if (low === null || high === null) continue;
    differences.push(high - low);
    if (timed.run !== null) runs.push(timed.run);
  }
  if (differences.length < FLOOR_PAIRS) return `The A/A pairs of the base give ${differences.length} differences of ${measure}. A noise floor needs ${FLOOR_PAIRS} or more.`;
  return { floor: noiseFloor(differences, { k: FLOOR_K, minimum: FLOOR_PAIRS }), cpu, runs: uniqueRuns(runs) };
};

/** This function gives the groups of the start records of one CPU model, by arm and kind of start, or the problems of the records. */
export const groupsOf = (set: StartLawSet, base: string, jobs: readonly { readonly timed: Timed; readonly starts: readonly StartRecord[] }[]): StartGroups => {
  const problems: LawsProblem[] = [];
  const failures: LawsProblem[] = [];
  const groups = new Map<string, StartGroup>();
  const pairs = new Map<StartKind, AaPair[]>();
  /** This function gives the amount of the variable in the seeded store of a point. */
  const seededSize = (record: StartRecord, id: string) => {
    const after = record.case.points.find((point) => point.id === id)?.after;
    return (record.points.find((point) => point.id === id) ?? record.points.find((point) => point.id === after))?.sizes[set.variable.id];
  };
  /** This function gives the group of an arm and a kind of start, or undefined. A record with other facts than the group is a problem. */
  const groupOf = (record: StartRecord, arm: StartArm, start: StartKind, job: string): StartGroup | undefined => {
    const key = `${arm.id}/${start}`;
    const facts: Facts = { subject: record.case.subject, conditions: { ...startConditionsOf(record, arm, start, set), ...packageConditionsOf(record.packages) } };
    const group = groups.get(key) ?? { arm: arm.id, start, facts, first: job, points: [], bounds: [] };
    groups.set(key, group);
    const changed = differences(group.facts, facts);
    if (changed.length === 0) return group;
    problems.push({ code: "case", path: `${base}/${key}`, message: `The record of ${job} differs from the record of ${group.first} in ${changed.join(", ")}.` });
    return undefined;
  };
  // A failed start gives no amount of a variable from the run. The amounts of the finished starts stand for it, by arm and point.
  const runAmounts = new Map<string, Map<string, Set<number>>>();
  for (const { timed, starts } of jobs) {
    const job = jobName(timed);
    for (const record of starts) {
      const kinds = new Map(record.case.points.map((point) => [point.id, point.after === undefined ? ("first" as const) : ("second" as const)]));
      const baseArm = record.case.arms[0]?.id;
      for (const reading of record.readings) {
        const arm = record.case.arms.find((each) => each.id === reading.arm);
        const start = kinds.get(reading.point);
        if (start === undefined) {
          problems.push({ code: "read", path: base, message: `The reading of the arm "${reading.arm}" in ${job} has the point "${reading.point}". The case has no such point.` });
          continue;
        }
        if (arm === undefined) {
          if (reading.arm !== `${baseArm}~aa`) problems.push({ code: "read", path: base, message: `The reading of the point "${reading.point}" in ${job} has the arm "${reading.arm}". The case has no such arm.` });
          continue;
        }
        const group = groupOf(record, arm, start, job);
        if (group === undefined) continue;
        const size = set.from === "run" ? reading.amounts?.[set.variable.id] : seededSize(record, reading.point);
        if (size === undefined) {
          const where = set.from === "run" ? `The run of the arm "${reading.arm}" on the point "${reading.point}" in ${job} gave no amount` : `The store of the point "${reading.point}" in ${job} has no size`;
          problems.push({ code: "read", path: `${base}/${arm.id}/${start}`, message: `${where} of the variable "${set.variable.id}".` });
          continue;
        }
        const x = valueIn(size, set.variable.unit);
        group.points.push({ reading, x, timed });
        const ofArm = runAmounts.get(arm.id) ?? new Map<string, Set<number>>();
        runAmounts.set(arm.id, ofArm.set(reading.point, (ofArm.get(reading.point) ?? new Set<number>()).add(x)));
        if (arm.id === baseArm) {
          const aa = record.readings.find((each) => each.arm === `${baseArm}~aa` && each.point === reading.point && each.round === reading.round);
          if (aa !== undefined) pairs.set(start, [...(pairs.get(start) ?? []), { base: reading, aa, timed }]);
        }
      }
    }
  }
  /** This function gives the amount of the variable in the seeded store of a point, in the unit of the set. */
  const seededAmountOf = (record: StartRecord, point: string): number | undefined => {
    const size = seededSize(record, point);
    return size === undefined ? undefined : valueIn(size, set.variable.unit);
  };
  /**
   * This function gives the amount of the finished starts of an arm on a point. It gives none when a point of the arm has two
   * amounts or more. The amount then moves from start to start, thus nobody knows the amount of the failed start.
   */
  const runAmountOf = (arm: string, point: string): number | undefined => {
    const ofArm = runAmounts.get(arm);
    if (ofArm === undefined || [...ofArm.values()].some((amounts) => amounts.size > 1)) return undefined;
    return [...(ofArm.get(point) ?? [])][0];
  };
  /** This function puts the lower bound of a failure in its group. It gives the text of what the laws read from the failure. */
  const boundText = (record: StartRecord, failure: StartRecord["failures"][number], start: StartKind, timed: Timed): string => {
    const none = "A failure has no reading.";
    const arm = record.case.arms.find((each) => each.id === failure.arm);
    // The A/A copy gives only the noise. A failure of the copy has no pair, thus the laws read nothing from it.
    const stop = arm === undefined ? undefined : stopOf(record, failure);
    if (stop === undefined || arm === undefined) return none;
    const { measure, value } = stop;
    const x = set.from === "run" ? runAmountOf(arm.id, failure.case) : seededAmountOf(record, failure.case);
    if (x === undefined) return `${none} Its lower bound of ${measure} has no amount of the variable "${set.variable.id}".`;
    const group = groupOf(record, arm, start, jobName(timed));
    if (group === undefined) return none;
    group.bounds.push({ measure, value, x, timed });
    return `${none} It gives the lower bound ${value} ${START_MEASURES[measure]} of ${measure}.`;
  };
  for (const { timed, starts } of jobs) {
    for (const record of starts) {
      for (const failure of record.failures) {
        const start = record.case.points.find((point) => point.id === failure.case)?.after === undefined ? "first" : "second";
        const text = boundText(record, failure, start, timed);
        failures.push({ code: "case", path: `${base}/${failure.arm}/${start}`, message: `The start on the point "${failure.case}" in round ${failure.round} of ${jobName(timed)} failed with the kind ${failure.kind}: ${failure.reason} ${text}` });
      }
    }
  }
  const sorted = [...groups.values()].sort((a, b) => (a.arm === b.arm ? (a.start < b.start ? -1 : 1) : a.arm < b.arm ? -1 : 1));
  return { groups: sorted, pairs, failures, problems };
};

/**
 * This function gives the laws of a plan from the start records of its jobs. Each CPU model gets one law for each arm, each kind
 * of start and each measure of the start law set. The id of a law is `<subject>/<plan>/<cpu>/<arm>/<start>/<law>`.
 *
 * - **The points:** each reading of an arm gives one point. The variable is the amount in the seeded store of the point, or the
 *   amount that the run gave for a variable from the run.
 *   A point with the field `after` is a second start. Its laws are the laws with the start `second`.
 * - **The jobs:** a job with no CI run, or with a problem in its verdict, gives no point. A law needs 40 points or more and
 *   5 jobs or more (`leastCount` and `leastGroups` of the level 0.95), because the bootstrap draws whole jobs.
 * - **The noise:** the A/A pairs of the base on the CPU model and the kind of start give the noise floor of each measure.
 * - **The failures:** a start that passed a limit of the target has no reading. The result tells it in `skipped`.
 *   V8 stops a start at its heap limit. The used heap at that stop is a lower bound of the heap peak of its phase. The start
 *   has the measure `heapPeak`, and the watch has `watchHeapPeak`. The fit reads the bound at the amount of the point. Without it, the law
 *   reads only the starts that fit in the limit, and its values near the limit are too low. A bound does not count as a point.
 *   A start over its time limit gives a lower bound of `ready` in the same way, when the app was not ready.
 * - **The fit and the knee:** the same as for the laws of load (`fitLawFrom`, `kneeOf`).
 */
export const startLawsOf = (plan: { readonly id: string; readonly startLaws?: StartLawSet }, jobs: readonly LawJob[], options: LawsOptions = {}): Laws => {
  const set = plan.startLaws;
  if (set === undefined) return { laws: [], skipped: [], problems: [{ code: "plan", path: plan.id, message: `The plan "${plan.id}" has no start law set.` }], known: [] };
  const skipped: LawsProblem[] = [];
  const problems: LawsProblem[] = [];
  const laws: FittedLaw[] = [];
  const need = leastCount(DEFAULT_LEVEL);
  const needJobs = leastGroups(DEFAULT_LEVEL);
  const byCpu = new Map<string, { readonly timed: Timed; readonly starts: readonly StartRecord[] }[]>();
  const ordered = [...jobs].sort((a, b) => (jobName(a.timed) < jobName(b.timed) ? -1 : jobName(a.timed) > jobName(b.timed) ? 1 : 0));
  for (const job of ordered) {
    const starts = (job.starts ?? []).filter((record) => record.format === START_RECORD_FORMAT);
    const why = jobProblem(plan.id, job.timed, starts, "a start case");
    if (why !== null || job.timed.machine === null) {
      skipped.push({ code: "job", path: jobName(job.timed), message: why ?? "" });
      continue;
    }
    const cpu = job.timed.machine.cpu;
    byCpu.set(cpu, [...(byCpu.get(cpu) ?? []), { timed: job.timed, starts }]);
  }
  if (byCpu.size === 0) problems.push({ code: "job", path: plan.id, message: `No job of the plan "${plan.id}" gave points.` });
  for (const [cpu, group] of [...byCpu].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const model = cpuEntry(CPU_IDS, cpu).value;
    if (model === null) {
      problems.push({ code: "cpu", path: cpu, message: `The lab has no id for the CPU model "${cpu}". Add a part of its name to CPU_IDS.` });
      continue;
    }
    const subject = group[0]?.starts[0]?.case.subject ?? "";
    const base = `${subject}/${plan.id}/${model}`;
    const found = groupsOf(set, base, group);
    skipped.push(...found.failures);
    if (found.problems.length > 0) {
      problems.push(...found.problems);
      continue;
    }
    for (const each of found.groups) {
      const path = `${base}/${each.arm}/${each.start}`;
      const count = new Set(each.points.map((point) => jobName(point.timed))).size;
      if (each.points.length < need) {
        skipped.push({ code: "case", path, message: `The jobs on the CPU model give ${each.points.length} points. A law needs ${need} points or more.` });
        continue;
      }
      if (count < needJobs) {
        skipped.push({ code: "case", path, message: `The count of jobs on the CPU model is ${count}. The bootstrap of a law draws whole jobs, thus a law needs ${needJobs} jobs or more.` });
        continue;
      }
      for (const measure of set.measures) {
        const id = `${path}/${measure.law}`;
        const noise = startNoiseOf(measure.id, cpu, found.pairs.get(each.start) ?? []);
        if (typeof noise === "string") {
          problems.push({ code: "noise", path: id, message: noise });
          continue;
        }
        const y: number[] = [];
        const missing = each.points.filter((point) => {
          const value = readingValue(point.reading, measure.id);
          if (value !== null) y.push(value);
          return value === null;
        });
        if (missing.length > 0) {
          problems.push({ code: "read", path: id, message: `${missing.length} readings have no value of ${measure.id}.` });
          continue;
        }
        const bounds = each.bounds.filter((bound) => bound.measure === measure.id);
        const runs = uniqueRuns([...each.points, ...bounds].flatMap((point) => (point.timed.run === null ? [] : [point.timed.run])));
        const result = fitLawFrom(
          {
            id,
            title: `${measure.title}, of the arm ${each.arm} at the ${each.start} start, on the CPU ${cpu}`,
            subject: each.facts.subject,
            measure: { id: measure.law, unit: START_MEASURES[measure.id] },
            residual: measure.residual,
            ...(measure.forms === undefined ? {} : { forms: measure.forms }),
            variable: set.variable,
            x: each.points.map((point) => point.x),
            y,
            jobs: each.points.map((point) => point.timed),
            bounds: { x: bounds.map((bound) => bound.x), y: bounds.map((bound) => bound.value), jobs: bounds.map((bound) => bound.timed) },
            conditions: each.facts.conditions,
            runs,
            noise,
          },
          options,
        );
        if (isProblems(result)) {
          problems.push(...result);
          continue;
        }
        const fitted: FittedLaw = { ...result, cut: [] };
        const knee = kneeOf(set.variable.id, measure.knee, fitted);
        if ("law" in knee) laws.push(knee);
        else {
          laws.push(fitted);
          problems.push(knee);
        }
      }
    }
  }
  return { laws, skipped, problems, known: [] };
};
