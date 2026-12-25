import {
  LAW_FORMAT,
  checkLaw,
  heldOutCheck,
  ladderComposition,
  pairLaw,
  variableRanking,
  type Composition,
  type HeldOutCheck,
  type HeldOutPoint,
  type Law,
  type PairFit,
  type Variable,
  type VariableRanking,
} from "@mark1russell7/capacity";
import { cpuEntry } from "@mark1russell7/rigor-bench";
import { canonicalJson } from "@mark1russell7/rigor-generators";
import { escapeMarkdown } from "@mark1russell7/text";
import type { Case } from "./case.ts";
import { LOAD_UNITS, type GridVariable, type LoadDesign, type LoadVariableId } from "./grid.ts";
import { CPU_IDS, POOL_VARIABLE, uniqueRuns, type LawsOptions, type LawsProblem } from "./laws.ts";
import { jobName, jobProblem, type LawJob } from "./manifest.ts";
import { caseValue } from "./reads.ts";
import { LOAD_MEASURES, RECORD_FORMAT, RUN_MEASURES, type CaseRecord } from "./record.ts";

/** This id is the plan that moves all the load variables together. */
export const TOGETHER_PLAN = "together";

/** This id is the class of the requests of the plan. */
export const TOGETHER_CLASS = "together";

/** These measures are the measures that the ladders have a law of. */
export const TOGETHER_MEASURES = ["cpu.request", "memory.high", "latency.p50"] as const;

/** A measure of the plan `together`. */
export type TogetherMeasure = (typeof TOGETHER_MEASURES)[number];

/** A ladder is one plan that moves one load variable from a base point, with the amount of that variable at the base point. */
export interface Ladder {
  readonly plan: string;
  readonly variable: LoadVariableId;
  /** This amount is in the unit of the variable (`LOAD_UNITS`). It is one rung of the ladder. */
  readonly base: number;
  /** These measures have a law in the plan. With no value, the plan has a law of each measure of `TOGETHER_MEASURES`. */
  readonly measures?: readonly TogetherMeasure[];
}

/**
 * This ladder is the ladder of the request rate at the base point: each other variable has the base amount of its ladder. Its law
 * is the first term of the composition, with no base. The plan `rate` cannot be this term. Its request has no work, no body and no heap,
 * thus the sum has no cost of the base amounts.
 */
export const RATE_LADDER: Ladder = { plan: "base-rate", variable: "rate", base: 100 };

/**
 * These ladders are the ladders of each other load variable. The law of a ladder gives the change of the measure from its
 * base. The base is the smallest rung. For the pool of connections, it is the pool of most of the ladders. The plan `block-work`
 * has no law of the highest memory. When the work changes the memory, the held-out check shows it.
 */
export const LADDERS: readonly Ladder[] = [
  { plan: "size-body", variable: "body", base: 16 },
  { plan: "alloc", variable: "alloc", base: 1024 },
  { plan: "block-work", variable: "work", base: 100, measures: ["cpu.request", "latency.p50"] },
  { plan: "inflight", variable: "wait", base: 1 },
  { plan: "size-reply", variable: "reply", base: 16 },
  { plan: "connections", variable: "concurrency", base: 64 },
  { plan: "heap", variable: "heap", base: 8 * 1024 * 1024 },
];

/**
 * This grid is the range of each variable of the plan. Each range is in the range of its ladder, thus no point is an extrapolation.
 *
 * - The subject has one core. The largest rate and the largest work need 0.6 cores, thus the queue of a run is stable.
 * - The smallest pool is larger than the requests in flight at the largest rate and the largest wait: 400 each second times 0.25 s.
 * - The live heap and the garbage of the largest allocation stay below the limit of the container.
 */
export const TOGETHER_GRID: readonly GridVariable[] = [
  { id: "rate", title: "The rate of the requests", min: 100, max: 400, scale: "log" },
  { id: "body", title: "The bytes of the body of a request", min: 16, max: 262_144, scale: "log" },
  { id: "alloc", title: "The bytes that a request allocates and then drops", min: 1024, max: 1_048_576, scale: "log" },
  { id: "work", title: "The CPU time of a request on the main thread", min: 100, max: 1500, scale: "log" },
  { id: "wait", title: "The wait of a request with no CPU time", min: 1, max: 250, scale: "log" },
  { id: "reply", title: "The bytes of the body of a reply", min: 16, max: 262_144, scale: "log" },
  { id: "concurrency", title: "The connections of the pool, each with one request in flight", min: 128, max: 1024, scale: "log" },
  { id: "heap", title: "The live heap that the subject holds", min: 8_388_608, max: 134_217_728, scale: "log" },
];

/** This design gives the cases of the plan: 40 points of a Latin hypercube of the 8 variables. */
export const TOGETHER_DESIGN: LoadDesign = { seed: "together", variables: TOGETHER_GRID.map((each) => each.id), alone: 0, together: 40 };

/** This case is the base point of the ladders. The design moves each of its variables. */
export const TOGETHER_BASE: Case = {
  format: "capacity-case/1",
  id: "base",
  title: "The bare request",
  subject: "node-http",
  instance: { resources: { cpu: { value: 1, unit: "{core}" }, memory: { value: 512, unit: "MiB" } } },
  demand: { classes: [{ id: TOGETHER_CLASS, rate: { value: 100, unit: "{request}/s" }, request: {} }], levels: {} },
  duration: { value: 4, unit: "s" },
  arrivals: { arrivals: "poisson", seed: TOGETHER_PLAN },
  connections: { mode: "pool", size: 64 },
  runs: 3,
};

/** These variables are the variables of the grid as variables of a law. */
const VARIABLES: readonly Variable[] = TOGETHER_GRID.map(({ id, min, max, scale }) => ({ id, unit: LOAD_UNITS[id], min, max, scale }));

/** The unit of each measure. */
const UNITS_OF: Readonly<Record<TogetherMeasure, string>> = { "cpu.request": RUN_MEASURES["cpu.request"], "memory.high": RUN_MEASURES["memory.high"], "latency.p50": LOAD_MEASURES["latency.p50"] };

/** The base amount of each variable, in its unit. */
const BASE: Readonly<Record<string, number>> = Object.fromEntries([RATE_LADDER, ...LADDERS].map(({ variable, base }) => [variable, base]));

/** The result of one measure on one CPU model. */
export interface TogetherResult {
  readonly cpu: string;
  readonly measure: TogetherMeasure;
  readonly composition: Composition;
  readonly check: HeldOutCheck;
  readonly ranking: VariableRanking;
  /** This fit is the search of the pair that the composition misses. A composition that holds has none. */
  readonly pairs?: PairFit;
  /** This law is the term of the best pair. The next composition of the subject takes it. */
  readonly law?: Law;
}

/** The results of the plan `together`, with each job that it did not use and each problem. */
export interface Together {
  readonly results: readonly TogetherResult[];
  readonly skipped: readonly LawsProblem[];
  readonly problems: readonly LawsProblem[];
}

/** This function gives the id of the law of a measure from a ladder on a CPU model. */
const lawIdOf = (subject: string, plan: string, model: string, measure: TogetherMeasure): string => `${subject}/${plan}/${model}/${measure}`;

/**
 * This function gives the composition of a measure from the laws of the ladders. The first term is the law of the rate. Each other
 * term is the change of the law of a ladder from its base point.
 */
export const togetherComposition = (subject: string, model: string, measure: TogetherMeasure): Composition =>
  ladderComposition(
    { id: `${subject}/${TOGETHER_PLAN}/${model}/${measure}`, title: `The laws of the ladders of ${measure}, on the CPU ${model}`, subject, measure: { id: measure, unit: UNITS_OF[measure] } },
    lawIdOf(subject, RATE_LADDER.plan, model, measure),
    LADDERS.filter(({ measures }) => measures === undefined || measures.includes(measure)).map(({ plan, variable, base }) => ({ law: lawIdOf(subject, plan, model, measure), base: { [variable]: { value: base, unit: LOAD_UNITS[variable] } } })),
  );

/** This function gives the held-out points of a measure: one for each record of each job. The pool of a case is a level of its demand. */
const pointsOf = (jobs: readonly LawJob[], measure: TogetherMeasure): readonly HeldOutPoint[] | LawsProblem => {
  const points: HeldOutPoint[] = [];
  for (const { timed, records } of jobs) {
    for (const record of records) {
      const value = caseValue(record, measure);
      if (typeof value !== "number") return { code: "read", path: value.path, message: value.message };
      const { demand, connections } = record.case;
      const pool = connections?.mode === "pool" ? { [POOL_VARIABLE]: { value: connections.size, unit: LOAD_UNITS.concurrency } } : {};
      points.push({ id: record.case.id, job: jobName(timed), demand: { ...demand, levels: { ...demand.levels, ...pool } }, value });
    }
  }
  return points;
};

/** This function gives the result of one measure from the jobs of one CPU model, or the first problem. */
const resultOf = (subject: string, cpu: string, model: string, measure: TogetherMeasure, jobs: readonly LawJob[], laws: readonly Law[], options: LawsOptions): TogetherResult | LawsProblem => {
  const composition = togetherComposition(subject, model, measure);
  const missing = composition.terms.flatMap((term) => ("law" in term && !laws.some((law) => law.id === term.law) ? [term.law] : []));
  if (missing.length > 0) return { code: "law", path: composition.id, message: `The composition needs the laws of the ladders. These laws are missing: ${missing.join(", ")}.` };
  const points = pointsOf(jobs, measure);
  if ("code" in points) return points;
  const fail = (each: { readonly path: string; readonly message: string }): LawsProblem => ({ code: "fit", path: composition.id, message: `${each.path}: ${each.message}` });
  const check = heldOutCheck(composition, { laws }, points);
  if (check.tag === "err") return fail(check.error);
  const seed = options.seed === undefined ? {} : { seed: options.seed };
  const ranking = variableRanking(points, { class: TOGETHER_CLASS, variables: VARIABLES, ...seed });
  if (ranking.tag === "err") return fail(ranking.error);
  const result = { cpu, measure, composition, check: check.value, ranking: ranking.value };
  if (check.value.holds) return result;
  const pairs = pairLaw(check.value, points, { class: TOGETHER_CLASS, variables: VARIABLES, base: BASE, ...seed, ...(options.runs === undefined ? {} : { runs: options.runs }) });
  if (pairs.tag === "err") return fail(pairs.error);
  if (pairs.value.law === undefined) return { ...result, pairs: pairs.value };
  const first = laws.find((law) => law.id === lawIdOf(subject, RATE_LADDER.plan, model, measure)) as Law;
  const law: Law = {
    format: LAW_FORMAT,
    id: composition.id,
    title: `The part of ${measure} that ${pairs.value.law.variables.map((each) => each.id).join(" and ")} make together, on the CPU ${cpu}`,
    subject,
    measure: composition.measure,
    conditions: first.conditions,
    ...pairs.value.law,
    evidence: { runs: uniqueRuns(jobs.flatMap(({ timed }) => (timed.run === null ? [] : [timed.run]))) },
    noise: first.noise,
  };
  const [found] = checkLaw(law);
  return found === undefined ? { ...result, pairs: pairs.value, law } : { code: "law", path: law.id, message: `${found.path}: ${found.message}` };
};

/**
 * This function compares the laws of the ladders with the jobs of the plan `together`, on each CPU model of the jobs. The
 * points of the plan are held out: no law used them.
 *
 * - `heldOutCheck` tells if the composed laws predict the points.
 * - Where they do not, `pairLaw` gives the term of the two variables that the laws miss.
 * - `variableRanking` tells which variables matter in the ranges of the plan.
 *
 * The points on another Node (`Case.node`) have their own subject. Thus they compare only with the laws of that subject.
 * A job with no CI run, or with a problem in its verdict, goes into `skipped`. A missing law is a problem that names it.
 */
export const togetherOf = (jobs: readonly LawJob[], laws: readonly Law[], options: LawsOptions = {}): Together => {
  const skipped: LawsProblem[] = [];
  const problems: LawsProblem[] = [];
  const results: TogetherResult[] = [];
  const groups = new Map<string, { readonly cpu: string; readonly subject: string; readonly jobs: LawJob[] }>();
  for (const { timed, records: all } of jobs) {
    const records = all.filter((record: CaseRecord) => record.format === RECORD_FORMAT);
    const why = jobProblem(TOGETHER_PLAN, timed, records);
    if (why !== null || timed.machine === null) skipped.push({ code: "job", path: jobName(timed), message: why ?? "" });
    else {
      const { cpu } = timed.machine;
      const subject = records[0]?.case.subject ?? TOGETHER_BASE.subject;
      const key = canonicalJson([cpu, subject]);
      const group = groups.get(key) ?? { cpu, subject, jobs: [] };
      group.jobs.push({ timed, records });
      groups.set(key, group);
    }
  }
  if (groups.size === 0) problems.push({ code: "job", path: TOGETHER_PLAN, message: `No job of the plan "${TOGETHER_PLAN}" gave points.` });
  for (const { cpu, subject, jobs: group } of groups.values()) {
    const model = cpuEntry(CPU_IDS, cpu).value;
    if (model === null) {
      problems.push({ code: "cpu", path: cpu, message: `The lab has no id for the CPU model "${cpu}". Add a part of its name to CPU_IDS.` });
      continue;
    }
    for (const measure of TOGETHER_MEASURES) {
      const result = resultOf(subject, cpu, model, measure, group, laws, options);
      if ("code" in result) problems.push(result);
      else results.push(result);
    }
  }
  return { results, skipped, problems };
};

const percent = (share: number): string => `${(100 * share).toFixed(1)} %`;

/** This function gives the summary of the plan `together` as Markdown: each check, the best pairs and the ranking of the variables. */
export const togetherSummaryOf = ({ results, skipped, problems }: Together): string => {
  const lines = ["### The variables together", ""];
  if (results.length > 0) {
    lines.push("| Measure | CPU | Demands inside | p | The composed laws | rmse of the ratio | The term of two variables |", "| --- | --- | --- | --- | --- | --- | --- |");
    for (const { cpu, measure, check, pairs, law } of results) {
      const [best] = pairs?.ranks ?? [];
      const term = law !== undefined && best !== undefined ? `${best.pair.join(" × ")}, rmse ${percent(best.error.rmse)}, p ${best.p.toPrecision(2)}` : pairs === undefined ? "not necessary" : "no pair helps";
      lines.push(`| ${[measure, cpu, `${check.inside} of ${check.reads.length}`, check.p.toPrecision(2), check.holds ? "hold" : "do not hold", percent(check.error.rmse), term].map((cell) => escapeMarkdown(cell)).join(" | ")} |`);
    }
    lines.push("", "The share of the variance of each variable, alone and with its products:", "", "| Measure | CPU | Skill | Variables |", "| --- | --- | --- | --- |");
    for (const { cpu, measure, ranking } of results) {
      const ranks = ranking.ranks.map((each) => `${each.id} ${percent(each.alone)} / ${percent(each.total)}`).join(", ");
      lines.push(`| ${[measure, cpu, ranking.skill === null ? "none" : ranking.skill.toFixed(2), ranks].map((cell) => escapeMarkdown(cell)).join(" | ")} |`);
    }
    lines.push("");
  }
  for (const [title, items] of [["The problems", problems], ["The jobs with no points", skipped]] as const) {
    if (items.length > 0) lines.push(`${title}:`, "", ...items.map((each) => `- ${escapeMarkdown(`${each.path}: ${each.message}`)}`), "");
  }
  return `${lines.join("\n")}\n`;
};
