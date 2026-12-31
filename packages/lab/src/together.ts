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
  type Run,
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

/**
 * This case is the base point of the ladders. The design moves each of its variables. Its arrivals have the seed of the design, thus
 * each record tells its design.
 */
export const TOGETHER_BASE: Case = {
  format: "capacity-case/1",
  id: "base",
  title: "The bare request",
  subject: "node-http",
  instance: { resources: { cpu: { value: 1, unit: "{core}" }, memory: { value: 512, unit: "MiB" } } },
  demand: { classes: [{ id: TOGETHER_CLASS, rate: { value: 100, unit: "{request}/s" }, request: {} }], levels: {} },
  duration: { value: 4, unit: "s" },
  arrivals: { arrivals: "poisson", seed: TOGETHER_DESIGN.seed },
  connections: { mode: "pool", size: 64 },
  runs: 3,
};

/** These variables are the variables of the grid as variables of a law. */
const VARIABLES: readonly Variable[] = TOGETHER_GRID.map(({ id, min, max, scale }) => ({ id, unit: LOAD_UNITS[id], min, max, scale }));

/** The unit of each measure. */
const UNITS_OF: Readonly<Record<TogetherMeasure, string>> = { "cpu.request": RUN_MEASURES["cpu.request"], "memory.high": RUN_MEASURES["memory.high"], "latency.p50": LOAD_MEASURES["latency.p50"] };

/** The base amount of each variable, in its unit. */
const BASE: Readonly<Record<string, number>> = Object.fromEntries([RATE_LADDER, ...LADDERS].map(({ variable, base }) => [variable, base]));

/** This name is the condition of a pair law that holds the seed of its design. The points of that design are not held out from the law. */
export const DESIGN_CONDITION = "design";

/** A prediction of the plan `together`: the verdict of one measure, the first variable of its ranking, and the pair of a check that fails. */
export interface TogetherPrediction {
  readonly holds: boolean;
  readonly first: LoadVariableId;
  readonly pair?: readonly [LoadVariableId, LoadVariableId];
  readonly why: string;
}

/** These predictions are from before the first run of the plan. A wrong prediction is a result, not a problem of the fit. */
export const TOGETHER_PREDICTIONS: Readonly<Record<TogetherMeasure, TogetherPrediction>> = {
  "cpu.request": { holds: true, first: "work", why: "The work of a request is CPU time of the main thread, and it adds to each other part. No part makes a different part more expensive in these ranges." },
  "memory.high": {
    holds: false,
    first: "heap",
    pair: ["alloc", "heap"],
    why: "V8 lets the garbage grow with the live heap before it collects. Thus the garbage of an allocation is larger with a larger heap, and the noise floor of the memory is only 1.7 MB.",
  },
  "latency.p50": { holds: true, first: "wait", why: "The wait is up to 250 ms. The queue of the work needs a high rate and a long work at the same time, and few of the 40 points have both." },
};

/** The result of one measure on one CPU model. */
export interface TogetherResult {
  readonly cpu: string;
  readonly measure: TogetherMeasure;
  /** These runs measured the points. */
  readonly runs: readonly Run[];
  /** These laws of two variables are terms of the composition. They come from checks of earlier designs. */
  readonly terms: readonly Law[];
  readonly composition: Composition;
  readonly check: HeldOutCheck;
  readonly ranking: VariableRanking;
  /** This fit is the search of the pair that the composition misses. A composition that holds has none. */
  readonly pairs?: PairFit;
  /** This law is the term of the best pair. The check of the next design takes it from the law files. */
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
 * The state of the law of one measure on one ladder. A law that is not there is `missing`. A law of another version of the harness is
 * `harness`: its values do not compare with the points. The check uses only a law that is `ready`.
 */
export type LadderState = "ready" | "missing" | "harness";

/** One law that the composition of a measure needs, with its state. */
export interface LadderLaw {
  readonly variable: LoadVariableId;
  readonly plan: string;
  readonly measure: TogetherMeasure;
  readonly law: string;
  readonly state: LadderState;
}

/** The facts of the points that the laws of the ladders must agree with. */
export interface LadderFacts {
  readonly subject?: string;
  /** This text is the CPU id of the laws. */
  readonly model: string;
  /** This text is the version of the harness of the points. With null, the function does not compare it. */
  readonly harness: string | null;
}

/** This function tells if a law is from another version of the harness. A law or points with no version give false. */
const otherHarness = (law: Law, harness: string | null): boolean => {
  const own = law.conditions["harness"];
  return harness !== null && own !== undefined && own !== harness;
};

/** This function gives the state of each law that the plan `together` needs, one ladder after the other. */
export const ladderLawsOf = (laws: readonly Law[], { subject = TOGETHER_BASE.subject, model, harness }: LadderFacts): readonly LadderLaw[] =>
  [RATE_LADDER, ...LADDERS].flatMap(({ plan, variable, measures = TOGETHER_MEASURES }) =>
    measures.map((measure): LadderLaw => {
      const id = lawIdOf(subject, plan, model, measure);
      const found = laws.find((law) => law.id === id);
      const state = found === undefined ? "missing" : otherHarness(found, harness) ? "harness" : "ready";
      return { variable, plan, measure, law: id, state };
    }),
  );

const STATES: Readonly<Record<LadderState, string>> = { ready: "ready", missing: "missing", harness: "another harness" };

/** This function gives the states of the laws of the ladders as Markdown. It has one row for each variable, and the count of the laws that are ready. */
export const ladderLawsSummaryOf = (states: readonly LadderLaw[], model: string): string => {
  const rows = [RATE_LADDER, ...LADDERS].map(({ plan, variable }) => {
    const cells = TOGETHER_MEASURES.map((measure) => states.find((each) => each.plan === plan && each.measure === measure)).map((each) => (each === undefined ? "no term" : STATES[each.state]));
    return `| ${[variable, `\`${plan}\``, ...cells].join(" | ")} |`;
  });
  return [
    `The check needs ${states.length} laws on ${model}. ${states.filter((each) => each.state === "ready").length} of them are ready.`,
    "",
    `| Variable | Ladder | ${TOGETHER_MEASURES.map((measure) => `\`${measure}\``).join(" | ")} |`,
    "| --- | --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
};

/**
 * This function gives the laws of two variables that earlier checks of a composition gave, in their order. The first one has the id of the
 * composition, and the next ones have the ends `.2`, `.3` and so on.
 */
const pairLawsOf = (id: string, laws: readonly Law[]): readonly Law[] => {
  const found: Law[] = [];
  for (;;) {
    const next = laws.find((law) => law.id === (found.length === 0 ? id : `${id}.${found.length + 1}`));
    if (next === undefined) return found;
    found.push(next);
  }
};

/**
 * This function gives the composition of a measure from the laws of the ladders. The first term is the law of the rate. Each other
 * term is the change of the law of a ladder from its base point. The laws `pairs` of two variables come last. Each one is 0 where one of its
 * variables is at its base.
 */
export const togetherComposition = (subject: string, model: string, measure: TogetherMeasure, pairs: readonly Law[] = []): Composition => {
  const composition = ladderComposition(
    { id: `${subject}/${TOGETHER_PLAN}/${model}/${measure}`, title: `The laws of the ladders of ${measure}, on the CPU ${model}`, subject, measure: { id: measure, unit: UNITS_OF[measure] } },
    lawIdOf(subject, RATE_LADDER.plan, model, measure),
    LADDERS.filter(({ measures }) => measures === undefined || measures.includes(measure)).map(({ plan, variable, base }) => ({ law: lawIdOf(subject, plan, model, measure), base: { [variable]: { value: base, unit: LOAD_UNITS[variable] } } })),
  );
  return pairs.length === 0 ? composition : { ...composition, terms: [...composition.terms, ...pairs.map((law) => ({ law: law.id, over: "each" as const }))] };
};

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

/** This function gives the seed of the design of the jobs, or a problem for the jobs of two designs. Two designs have different points with one id. */
const designOf = (path: string, jobs: readonly LawJob[]): string | LawsProblem => {
  const seeds = [...new Set(jobs.flatMap(({ records }) => records.map(({ case: { arrivals } }) => ("seed" in arrivals ? String(arrivals.seed) : "none"))))];
  return seeds.length === 1 ? (seeds[0] as string) : { code: "job", path, message: `The jobs are from ${seeds.length} designs: ${seeds.join(", ")}. Give the runs of one design to the fit.` };
};

/** This function gives the version of the harness of the jobs, or a problem for the jobs of two versions. Records with no version give null. */
const harnessOf = (path: string, jobs: readonly LawJob[]): { readonly harness: string | null } | LawsProblem => {
  const versions = [...new Set(jobs.flatMap(({ records }) => records.map(({ machine }) => machine.harness ?? null)))];
  return versions.length <= 1 ? { harness: versions[0] ?? null } : { code: "job", path, message: `The jobs are from ${versions.length} versions of the harness: ${versions.map((each) => each ?? "no version").join(", ")}. Give the runs of one version to the fit.` };
};

/** This function gives the result of one measure from the jobs of one CPU model, or the first problem. */
const resultOf = (subject: string, cpu: string, model: string, measure: TogetherMeasure, jobs: readonly LawJob[], laws: readonly Law[], options: LawsOptions): TogetherResult | LawsProblem => {
  const terms = pairLawsOf(togetherComposition(subject, model, measure).id, laws);
  const composition = togetherComposition(subject, model, measure, terms);
  const version = harnessOf(composition.id, jobs);
  if ("code" in version) return version;
  const { harness } = version;
  const needs = ladderLawsOf(laws, { subject, model, harness }).filter((each) => each.measure === measure && each.state !== "ready");
  if (needs.length > 0) {
    const list = (state: LadderState, text: string): readonly string[] => {
      const ids = needs.filter((each) => each.state === state).map((each) => each.law);
      return ids.length === 0 ? [] : [`${text}: ${ids.join(", ")}.`];
    };
    return { code: "law", path: composition.id, message: ["The composition needs the laws of the ladders.", ...list("missing", "These laws are missing"), ...list("harness", `These laws are not from the harness ${harness} of the points`)].join(" ") };
  }
  const design = designOf(composition.id, jobs);
  if (typeof design !== "string") return design;
  const old = terms.filter((law) => otherHarness(law, harness));
  if (old.length > 0) return { code: "law", path: composition.id, message: `These laws of two variables are not from the harness ${harness} of the points: ${old.map((law) => law.id).join(", ")}.` };
  const seen = terms.find((law) => law.conditions[DESIGN_CONDITION] === undefined || law.conditions[DESIGN_CONDITION] === design);
  if (seen !== undefined) return { code: "law", path: composition.id, message: `The points of the design "${design}" are not held out: the law ${seen.id} comes from them. Give jobs of a design with a new seed (\`TOGETHER_DESIGN\`).` };
  const points = pointsOf(jobs, measure);
  if ("code" in points) return points;
  const fail = (each: { readonly path: string; readonly message: string }): LawsProblem => ({ code: "fit", path: composition.id, message: `${each.path}: ${each.message}` });
  const check = heldOutCheck(composition, { laws }, points);
  if (check.tag === "err") return fail(check.error);
  const seed = options.seed === undefined ? {} : { seed: options.seed };
  const ranking = variableRanking(points, { class: TOGETHER_CLASS, variables: VARIABLES, ...seed });
  if (ranking.tag === "err") return fail(ranking.error);
  const runs = uniqueRuns(jobs.flatMap(({ timed }) => (timed.run === null ? [] : [timed.run])));
  const result = { cpu, measure, runs, terms, composition, check: check.value, ranking: ranking.value };
  if (check.value.holds) return result;
  const pairs = pairLaw(check.value, points, { class: TOGETHER_CLASS, variables: VARIABLES, base: BASE, ...seed, ...(options.runs === undefined ? {} : { runs: options.runs }) });
  if (pairs.tag === "err") return fail(pairs.error);
  if (pairs.value.law === undefined) return { ...result, pairs: pairs.value };
  const first = laws.find((law) => law.id === lawIdOf(subject, RATE_LADDER.plan, model, measure)) as Law;
  const law: Law = {
    format: LAW_FORMAT,
    id: terms.length === 0 ? composition.id : `${composition.id}.${terms.length + 1}`,
    title: `The part of ${measure} that ${pairs.value.law.variables.map((each) => each.id).join(" and ")} make together, on the CPU ${cpu}`,
    subject,
    measure: composition.measure,
    conditions: { ...first.conditions, [DESIGN_CONDITION]: design },
    ...pairs.value.law,
    evidence: { runs },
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
 * - A pair law of `laws` is a term of the composed laws. The points of the design that gave the law are not held out from it, thus the
 *   function gives no verdict of them. A design with a new seed gives the verdict.
 *
 * The points on another Node (`Case.node`) have their own subject. Thus they compare only with the laws of that subject.
 * A job with no CI run, or with a problem in its verdict, goes into `skipped`. A missing law, or a law of another harness, is a problem that names it.
 * Then the measure has no verdict.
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

/** This function gives the id of a CI run from its address. */
const runIdOf = ({ url }: Run): string => url.split("/").at(-1) ?? url;

/** This function compares a result with its prediction. An empty list tells that the prediction is correct. */
export const predictionMisses = ({ measure, terms, check, ranking, pairs }: Pick<TogetherResult, "measure" | "terms" | "check" | "ranking" | "pairs">): readonly string[] => {
  const { holds, first, pair } = TOGETHER_PREDICTIONS[measure];
  const best = pairs?.ranks[0]?.pair;
  return [
    // a composition with the term of a pair is not the composition of the prediction
    ...(terms.length > 0 || check.holds === holds ? [] : [holds ? "the laws do not hold" : "the laws hold"]),
    ...(ranking.ranks[0]?.id === first ? [] : [`the first variable is ${ranking.ranks[0]?.id ?? "none"}, not ${first}`]),
    ...(terms.length > 0 || pair === undefined || best === undefined || [...best].sort().join() === [...pair].sort().join() ? [] : [`the pair is ${best.join(" × ")}, not ${pair.join(" × ")}`]),
  ];
};

/**
 * This function gives the share of the variance of each load variable as Markdown, with the ids of the runs. The first number is the variable alone, and
 * the second number has its products too. With no result, it tells that no run exists. The README of the lab has this text.
 */
export const togetherSharesOf = (results: readonly TogetherResult[]): string => {
  if (results.length === 0) return `No run of the plan \`${TOGETHER_PLAN}\` has a result. Thus the share of each of the ${TOGETHER_GRID.length} variables is not known.\n`;
  return [...new Set(results.map((each) => each.cpu))]
    .map((cpu) => {
      const own = results.filter((each) => each.cpu === cpu);
      const cells = (cell: (each: TogetherResult) => string): string => own.map(cell).join(" | ");
      const share = ({ ranking }: TogetherResult, id: string): string => {
        const rank = ranking.ranks.find((each) => each.id === id);
        return rank === undefined ? "none" : `${percent(rank.alone)} / ${percent(rank.total)}`;
      };
      return [
        `The Lab runs ${uniqueRuns(own.flatMap((each) => each.runs)).map(runIdOf).join(", ")}, on the CPU ${escapeMarkdown(cpu)}:`,
        "",
        `| Variable | ${cells((each) => `\`${each.composition.subject}\`: \`${each.measure}\``)} |`,
        `| --- | ${cells(() => "---")} |`,
        ...TOGETHER_GRID.map(({ id }) => `| ${id} | ${cells((each) => share(each, id))} |`),
        `| Skill of the ranking | ${cells(({ ranking }) => (ranking.skill === null ? "none" : ranking.skill.toFixed(2)))} |`,
        "",
      ].join("\n");
    })
    .join("\n");
};

/** This function gives the summary of the plan `together` as Markdown: each check, the best pairs and the ranking of the variables. */
export const togetherSummaryOf = ({ results, skipped, problems }: Together): string => {
  const lines = ["### The variables together", ""];
  if (results.length > 0) {
    lines.push("| Measure | CPU | Demands inside | p | The composed laws | rmse of the ratio | The term of two variables | The prediction |", "| --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const result of results) {
      const { cpu, measure, terms, check, pairs, law } = result;
      const [best] = pairs?.ranks ?? [];
      const term = law !== undefined && best !== undefined ? `${best.pair.join(" × ")}, rmse ${percent(best.error.rmse)}, p ${best.p.toPrecision(2)}` : pairs === undefined ? "not necessary" : "no pair helps";
      lines.push(`| ${[measure, cpu, `${check.inside} of ${check.reads.length}`, check.p.toPrecision(2), `${check.holds ? "hold" : "do not hold"}${terms.map((each) => `, with the term ${each.variables.map(({ id }) => id).join(" × ")}`).join("")}`, percent(check.error.rmse), term, predictionMisses(result).join(", ") || "correct"].map((cell) => escapeMarkdown(cell)).join(" | ")} |`);
    }
    lines.push("", "The share of the variance of each variable, alone and with its products:", "", togetherSharesOf(results));
  }
  for (const [title, items] of [["The problems", problems], ["The jobs with no points", skipped]] as const) {
    if (items.length > 0) lines.push(`${title}:`, "", ...items.map((each) => `- ${escapeMarkdown(`${each.path}: ${each.message}`)}`), "");
  }
  return `${lines.join("\n")}\n`;
};
