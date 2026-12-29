import { lawValue, retryFactor, type Law, type Range, type Run } from "@mark1russell7/capacity";
import { canonicalJson } from "@mark1russell7/rigor-generators";
import { escapeMarkdown } from "@mark1russell7/text";
import type { LawsProblem } from "./laws.ts";
import { LAW_PACKAGES } from "./packages.ts";
import { PART_LADDERS, PART_RATE, partCostsOf, type PartCost, type PartId } from "./parts.ts";
import { NODE_HTTP, NODE_HTTP_PARTS, NODE_HTTP_SERVICE } from "./subjects.ts";

/** This text is the format of a border file. */
export const BORDER_FORMAT = "capacity-border/1";

/** This text is the end of the name of a border file. */
export const BORDER_SUFFIX = ".border.json";

/** This ladder gives the CPU time of a request with no part: its law at its first rung, less the units of that rung. */
const REQUEST_PLAN = "parts-decisions";

/** This number converts core-milliseconds to core-microseconds. */
const MICRO = 1000;

/** This number is the microseconds of one second. */
const SECOND = 1_000_000;

/** A weight is a measured CPU time in core-microseconds, with its interval and the laws that gave it. */
export interface Weight {
  readonly value: number;
  readonly interval: Range;
  readonly laws: readonly string[];
}

/**
 * The measured weights of the stability border of the service runner on one CPU model, as data. A system is stable if and only if
 * `L < C / (wL · wC)` (Huang and others, OSDI 2022). `borderOf` gives the terms from these weights and from the parts of a service.
 */
export interface BorderWeights {
  readonly format: typeof BORDER_FORMAT;
  readonly subject: string;
  readonly cpu: string;
  readonly unit: "{core}·us";
  /** This weight is the CPU time of one request with no part. It holds the idle work of the runner at the rate of the ladders. */
  readonly request: Weight;
  /** These weights are the CPU time of one round, one poll, one decision and one retry. */
  readonly parts: Readonly<Record<PartId, Weight>>;
  /** These runs gave the laws. */
  readonly runs: readonly Run[];
}

/** The weights of each CPU model, with each problem. A CPU model with no law of a part is in `missing`, because its runs are not done. */
export interface BorderResult {
  readonly weights: readonly BorderWeights[];
  readonly missing: readonly { readonly cpu: string; readonly parts: readonly PartId[] }[];
  readonly problems: readonly LawsProblem[];
}

const PARTS: readonly PartId[] = ["loop", "check", "decision", "retry"];

/**
 * This function gives the weight of a part from the costs of its ladders. The value is the cost of the first ladder. The interval holds the
 * interval of each ladder, thus two ladders that do not agree give a wide interval.
 */
export const partWeightOf = (costs: readonly PartCost[]): Weight | undefined => {
  const [first] = costs;
  if (first === undefined) return undefined;
  return {
    value: first.cost,
    interval: { low: Math.min(...costs.map((each) => each.interval.low)), high: Math.max(...costs.map((each) => each.interval.high)) },
    laws: costs.map((each) => each.law),
  };
};

/**
 * This function gives the weights of the stability border for each CPU model that has a law of each part of the runner.
 * It reads the costs of `partCostsOf`, in the order of the ladders.
 */
export const borderWeightsOf = (laws: readonly Law[]): BorderResult => {
  // the costs of a workflow runner are not weights of the border
  const { costs, problems: found } = partCostsOf(laws.filter((each) => each.subject === NODE_HTTP_PARTS.name));
  const problems = [...found];
  const weights: BorderWeights[] = [];
  const missing: { cpu: string; parts: readonly PartId[] }[] = [];
  const order = (each: PartCost): number => PART_LADDERS.findIndex((ladder) => ladder.plan === each.plan);
  for (const cpu of [...new Set(costs.map((each) => each.cpu))].sort()) {
    const own = costs.filter((each) => each.cpu === cpu).sort((a, b) => order(a) - order(b));
    const parts = Object.fromEntries(PARTS.map((part) => [part, partWeightOf(own.filter((each) => each.part === part))])) as Record<PartId, Weight | undefined>;
    const absent = PARTS.filter((part) => parts[part] === undefined);
    const law = laws.find((each) => each.id === own.find((cost) => cost.plan === REQUEST_PLAN)?.law);
    const decision = parts.decision;
    if (absent.length > 0 || law === undefined || decision === undefined) {
      missing.push({ cpu, parts: absent });
      continue;
    }
    const [variable] = law.variables;
    const first = variable?.min ?? 0;
    const value = lawValue(law, { [variable?.id ?? ""]: first });
    if (value.tag === "err") {
      problems.push({ code: "law", path: law.id, message: value.error.message });
      continue;
    }
    const request: Weight = {
      value: value.value.value * MICRO - first * decision.value,
      interval: { low: value.value.interval.low * MICRO - first * decision.interval.high, high: value.value.interval.high * MICRO - first * decision.interval.low },
      laws: [law.id],
    };
    const used = new Set([law.id, ...own.map((each) => each.law)]);
    const runs = laws.filter((each) => used.has(each.id)).flatMap((each) => each.evidence.runs);
    weights.push({
      format: BORDER_FORMAT,
      subject: law.subject,
      cpu,
      unit: "{core}·us",
      request,
      parts: parts as Record<PartId, Weight>,
      runs: [...new Map(runs.map((run) => [run.url, run])).values()],
    });
  }
  return { weights, missing, problems };
};

/**
 * This function gives the laws that the weights and the agreement read. These are the new laws, and each law of the catalog that they
 * do not replace, from the same harness. Thus the ladders of the parts can come from two fits. A law from another harness has a different driver.
 */
export const borderLawsOf = (fresh: readonly Law[], catalog: readonly Law[]): readonly Law[] => {
  const ids = new Set(fresh.map((law) => law.id));
  const harnesses = new Set(fresh.map((law) => law.conditions["harness"]));
  return [...fresh, ...catalog.filter((law) => !ids.has(law.id) && harnesses.has(law.conditions["harness"]))];
};

/** This number is the rounds of a loop each second in the service subject with no added part. Its one loop is the sweep of its idle connections. */
export const SERVICE_ROUNDS = 1;

/**
 * The agreement of the two ways to the cost of the runner on one CPU model, at `PART_RATE` requests each second. Each term is in
 * core-microseconds for one request.
 */
export interface OverheadAgreement {
  readonly cpu: string;
  /** This term is the cost from the ladders of the parts: the request with no part, less the request of the bare server. */
  readonly parts: Term;
  /** This term is the cost from the pairs of the plan `overhead`. */
  readonly overhead: Term;
  /** This term is the share of `parts` that the loop of the service gives. The rest is not a part. */
  readonly loops: Term;
  /** This flag is true when the intervals of `parts` and `overhead` have a value in common. */
  readonly agrees: boolean;
  /** These ids are the laws of the bare server and of the overhead. */
  readonly laws: readonly string[];
}

/** The agreement of each CPU model with weights, with each law that is missing and each problem. */
export interface AgreementResult {
  readonly agreements: readonly OverheadAgreement[];
  /** These laws have a condition that the ladder does not have. Thus their difference is not the cost of the runner. */
  readonly unlike: readonly { readonly cpu: string; readonly law: string; readonly conditions: readonly string[] }[];
  readonly missing: readonly { readonly cpu: string; readonly laws: readonly string[] }[];
  readonly problems: readonly LawsProblem[];
}

/** This function gives the id of the law of the overhead on one CPU model: the CPU time that the runner adds to a request. */
export const overheadIdOf = (slug: string): string => `${NODE_HTTP_SERVICE.name}/overhead/${slug}/cpu.request.overhead`;

/** This function gives the CPU model of the weights as a slug, as in the id of a law. */
const slugOf = ({ request }: BorderWeights): string => request.laws[0]?.split("/")[2] ?? "cpu";

/** These conditions can be different in a comparison: the class, the base of a pair, and the files of the subjects and the base. */
const FREE_CONDITIONS: ReadonlySet<string> = new Set(["class", "base", "base.files", "subject.files"]);

/**
 * This function gives the names of the conditions that are different between two laws of `cpu.request`. The values of such laws are not comparable.
 * A run has a fixed CPU time, for example of its start. A longer run divides it by more requests, thus the duration must be the same.
 * When the two laws are net of their idle base, the duration is free. A package that only one of the two subjects loads is not a difference of the load.
 */
export const unlikeConditions = (a: Law, b: Law): readonly string[] => {
  const net = a.conditions["idle"] === "net" && b.conditions["idle"] === "net";
  const names = new Set([...Object.keys(a.conditions), ...Object.keys(b.conditions)]);
  const oneSided = (name: string): boolean => Object.hasOwn(LAW_PACKAGES, name) && (a.conditions[name] === undefined || b.conditions[name] === undefined);
  return [...names].filter((name) => !FREE_CONDITIONS.has(name) && !oneSided(name) && !(net && name === "duration") && canonicalJson(a.conditions[name] ?? null) !== canonicalJson(b.conditions[name] ?? null)).sort();
};

/**
 * This function compares the two ways to the cost of the runner. The ladders of the parts give one way: the CPU time of a request with no part,
 * less the law of the bare server. The pairs of the plan `overhead` give the other way. The ladders and the pairs come from different jobs.
 * Thus an agreement tells that no work of the runner is missing, and that no part has it two times.
 *
 * The laws need the same conditions as the ladder (`unlikeConditions`). A law with a different condition is in `unlike`, and its CPU model has no agreement.
 * `laws` must hold the law of the request of the weights.
 */
export const overheadAgreementOf = (weights: readonly BorderWeights[], laws: readonly Law[]): AgreementResult => {
  const agreements: OverheadAgreement[] = [];
  const unlike: { cpu: string; law: string; conditions: readonly string[] }[] = [];
  const missing: { cpu: string; laws: readonly string[] }[] = [];
  const problems: LawsProblem[] = [];
  for (const each of weights) {
    const slug = slugOf(each);
    const ids = [`${NODE_HTTP.name}/rate/${slug}/cpu.request`, overheadIdOf(slug)];
    const ladder = laws.find((law) => law.id === each.request.laws[0]);
    const absent = [...(ladder === undefined ? each.request.laws : []), ...ids.filter((id) => !laws.some((law) => law.id === id))];
    if (ladder === undefined || absent.length > 0) {
      missing.push({ cpu: each.cpu, laws: absent });
      continue;
    }
    const others = ids.map((id) => ({ cpu: each.cpu, law: id, conditions: unlikeConditions(ladder, laws.find((law) => law.id === id) as Law) })).filter(({ conditions }) => conditions.length > 0);
    if (others.length > 0) {
      unlike.push(...others);
      continue;
    }
    const terms = ids.flatMap((id): Term[] => {
      const value = lawValue(laws.find((law) => law.id === id) as Law, { rate: PART_RATE });
      if (value.tag === "ok") return [{ value: value.value.value * MICRO, interval: { low: value.value.interval.low * MICRO, high: value.value.interval.high * MICRO } }];
      problems.push({ code: "law", path: id, message: value.error.message });
      return [];
    });
    const [bare, overhead] = terms;
    if (bare === undefined || overhead === undefined) continue;
    const { request } = each;
    const parts: Term = { value: request.value - bare.value, interval: { low: request.interval.low - bare.interval.high, high: request.interval.high - bare.interval.low } };
    const rounds = SERVICE_ROUNDS / PART_RATE;
    const { loop } = each.parts;
    const loops: Term = { value: loop.value * rounds, interval: { low: loop.interval.low * rounds, high: loop.interval.high * rounds } };
    const agrees = parts.interval.low <= overhead.interval.high && overhead.interval.low <= parts.interval.high;
    agreements.push({ cpu: each.cpu, parts, overhead, loops, agrees, laws: ids });
  }
  return { agreements, unlike, missing, problems };
};

/** This function gives the path of the border file in the folder of the laws: `<subject>/border/<cpu>.border.json`. The CPU model is a slug, as in the id of a law. */
export const borderPathOf = (weights: BorderWeights): string => `${weights.subject}/border/${slugOf(weights)}${BORDER_SUFFIX}`;

/** The parts of a service and the retries of its clients. Each count is 0 with no value. */
export interface ServiceParts {
  /** These counts are the loops and the checks of the service. Each one operates one time in each `period`, in ms. */
  readonly loops?: number;
  readonly checks?: number;
  readonly period?: number;
  /** These counts are the decisions of a limiter and the retries to other services, for each request. */
  readonly decisions?: number;
  readonly retries?: number;
  /** These numbers are the chance that a request to the service fails, and the most tries of its clients. They multiply the load (`retryFactor`). */
  readonly failure?: number;
  readonly tries?: number;
  /** This number is the CPU of the instance, in cores. The default is 1. */
  readonly cores?: number;
}

/** A term is a value with the interval of the weights. */
export interface Term {
  readonly value: number;
  readonly interval: Range;
}

/** The terms of the stability border: the capacity and the border in requests each second, and the two weights. */
export interface Border {
  /** This term is the capacity of the instance for requests with no part. */
  readonly capacity: Term;
  /** This term is the work that one arrival adds, as a factor of the work of a request with no part. */
  readonly wL: Term;
  /** This term is the loss of capacity to the loops and the checks, as a factor. It is `Infinity` when they use the whole instance. */
  readonly wC: Term;
  /** This term is `C / (wL · wC)`. The service is stable below it. */
  readonly border: Term;
}

/**
 * This function gives the terms of the stability border of a service from the measured weights.
 *
 * - `C` is the CPU of the instance, divided by the CPU time of one request.
 * - `wL` is the CPU time of a request with its decisions and its retries, divided by the CPU time of one request. The retries of the
 *   clients multiply it.
 * - `wC` is the CPU of the instance, divided by the CPU that the loops and the checks leave.
 *
 * Each end of the interval of a term uses the ends of the weights that move it the most. Thus the interval is wide on purpose.
 * The function throws a `RangeError` for a count below 0, and for loops or checks with no period above 0.
 */
export const borderOf = (weights: BorderWeights, service: ServiceParts = {}): Border => {
  const { loops = 0, checks = 0, period = 0, decisions = 0, retries = 0, failure = 0, tries = 1, cores = 1 } = service;
  for (const [name, value] of Object.entries({ loops, checks, period, decisions, retries })) {
    if (!(value >= 0 && Number.isFinite(value))) throw new RangeError(`The value of ${name} is ${value}. It is a finite number of 0 or more.`);
  }
  if (!(cores > 0 && Number.isFinite(cores))) throw new RangeError(`The value of cores is ${cores}. It is a finite number above 0.`);
  if (loops + checks > 0 && period === 0) throw new RangeError("The service has loops or checks, and no period above 0.");
  const factor = retryFactor(failure, tries);
  const { request, parts } = weights;
  const turns = period === 0 ? 0 : MICRO / period;
  // the CPU time of the parts that one request adds, and the cores that the loops and the checks use, at one read of the weights
  const at = (read: (weight: Weight) => number): { readonly added: number; readonly used: number } => ({
    added: decisions * read(parts.decision) + retries * read(parts.retry),
    used: ((loops * read(parts.loop) + checks * read(parts.check)) * turns) / SECOND,
  });
  const [mid, low, high] = [at((each) => each.value), at((each) => each.interval.low), at((each) => each.interval.high)];
  const capacityAt = (cost: number): number => (cores * SECOND) / cost;
  const wLAt = (added: number, cost: number): number => factor * (1 + added / cost);
  const wCAt = (used: number): number => (used < cores ? cores / (cores - used) : Number.POSITIVE_INFINITY);
  const borderAt = ({ added, used }: { readonly added: number; readonly used: number }, cost: number): number => (Math.max(0, cores - used) * SECOND) / (factor * (cost + added));
  return {
    capacity: { value: capacityAt(request.value), interval: { low: capacityAt(request.interval.high), high: capacityAt(request.interval.low) } },
    wL: { value: wLAt(mid.added, request.value), interval: { low: wLAt(low.added, request.interval.high), high: wLAt(high.added, request.interval.low) } },
    wC: { value: wCAt(mid.used), interval: { low: wCAt(low.used), high: wCAt(high.used) } },
    border: { value: borderAt(mid, request.value), interval: { low: borderAt(high, request.interval.high), high: borderAt(low, request.interval.low) } },
  };
};

/** This function gives the text of a term with its interval, for example `12.0 {core}·us (11.5 to 12.4)`. */
export const termText = ({ value, interval }: Term, unit: string): string => `${value.toPrecision(3)} ${unit} (${interval.low.toPrecision(3)} to ${interval.high.toPrecision(3)})`;

/** This function gives the summary of the agreement as Markdown: one row for each CPU model, and each CPU model that needs more laws. */
export const agreementSummaryOf = ({ agreements, unlike, missing, problems }: AgreementResult): string => {
  const lines = [`### The cost of the runner from its parts and from its pairs, at ${PART_RATE} requests each second`, ""];
  if (agreements.length > 0) {
    lines.push("| CPU | From the parts | From the pairs | The loop of the service | Verdict |", "| --- | --- | --- | --- | --- |");
    for (const { cpu, parts, overhead, loops, agrees } of agreements) {
      lines.push(`| ${[cpu, ...[parts, overhead, loops].map((each) => termText(each, "{core}·us")), agrees ? "agrees" : "does not agree"].map((cell) => escapeMarkdown(cell)).join(" | ")} |`);
    }
    lines.push("");
  }
  for (const { cpu, law, conditions } of unlike) lines.push(`- ${escapeMarkdown(cpu)} has no comparison with ${escapeMarkdown(law)}. These conditions are not the same: ${escapeMarkdown(conditions.join(", "))}.`);
  for (const { cpu, laws } of missing) lines.push(`- ${escapeMarkdown(cpu)} has no comparison. These laws are missing: ${escapeMarkdown(laws.join(", "))}.`);
  for (const each of problems) lines.push(`- ${escapeMarkdown(`${each.path}: ${each.message}`)}`);
  return `${lines.join("\n").trimEnd()}\n`;
};

/** This function gives the summary of the weights as Markdown: one row for each weight, and each CPU model that needs more laws. */
export const borderSummaryOf = ({ weights, missing, problems }: BorderResult): string => {
  const lines = ["### The weights of the stability border", ""];
  if (weights.length > 0) {
    lines.push("| CPU | Request | Loop round | Check poll | Decision | Retry |", "| --- | --- | --- | --- | --- | --- |");
    for (const { cpu, unit, request, parts } of weights) {
      lines.push(`| ${[cpu, ...[request, ...PARTS.map((part) => parts[part])].map((each) => termText(each, unit))].map((cell) => escapeMarkdown(cell)).join(" | ")} |`);
    }
    lines.push("");
  }
  for (const { cpu, parts } of missing) lines.push(`- ${escapeMarkdown(cpu)} has no weights. The laws of these parts are missing: ${parts.join(", ")}.`);
  for (const each of problems) lines.push(`- ${escapeMarkdown(`${each.path}: ${each.message}`)}`);
  return `${lines.join("\n").trimEnd()}\n`;
};
