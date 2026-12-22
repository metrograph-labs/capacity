import { err, ok, type Result } from "@mark1russell7/optional";
import { isQuantity, type Quantity } from "@mark1russell7/quantity";
import { instanceProblems } from "./instance-check.ts";
import type { InstanceType, Limit } from "./instance.ts";
import type { Problem } from "./law.ts";
import { limitAmount } from "./limit.ts";
import { SLUG, finite, repeated } from "./names.ts";
import { scaleRule, type ScaleModel, type ScaleOptions, type ScaleProblem, type ScaleRule } from "./scale.ts";
import { demandProblems } from "./workload-check.ts";
import type { Amounts, Demand } from "./workload.ts";

/** This text is the format of a scale policy file. */
export const SCALE_POLICY_FORMAT = "capacity-scale/1";

/** This number is the largest count of instances of the search of a policy when the options give none. */
export const SCALE_POLICY_MOST = 1024;

/**
 * A scale step is a metric and the threshold that adds an instance. The metric is a measure of one instance. Add an instance
 * when the mean of the metric over the instances is above the threshold.
 */
export interface ScaleStep {
  /** This id is the limit of the step. */
  readonly limit: string;
  /** This id is the measure of the limit, for example `cpu`. */
  readonly metric: string;
  /** This amount is the ceiling of the limit, less its headroom. */
  readonly threshold: Quantity;
  /** This number is the threshold as a share of the ceiling, for a scaler that reads a use in percent. */
  readonly share: number;
}

/** The loads of a policy are the lowest and the highest load that the service gets. Each of them is the load of the whole service. */
export interface ScaleLoads {
  readonly low: Demand;
  readonly high: Demand;
}

/** The source of a policy tells which files gave it: the id of the limit set, and the id of the folder of the compositions. */
export interface ScalePolicySource {
  readonly limits: string;
  readonly compositions: string;
}

/**
 * A scale policy is the scale rule of a service as a file that infrastructure code reads. It gives the size of an instance,
 * the lowest and the highest count of instances, and the steps. The other fields tell the inputs of the rule. Thus a test
 * can make the policy again from the laws.
 */
export interface ScalePolicy {
  readonly format: typeof SCALE_POLICY_FORMAT;
  readonly id: string;
  readonly title: string;
  /** This record is the size of one instance: the id of its instance file and its resources. */
  readonly instance: { readonly id: string; readonly resources: Amounts };
  readonly count: { readonly low: number; readonly high: number };
  /**
   * The steps are in the order of the limits that need the most instances at the highest load. The list is empty when the lowest
   * and the highest count are equal. Then no metric adds an instance.
   */
  readonly steps: readonly ScaleStep[];
  /** This flag tells that a law reads a variable outside its range at one of the loads. Then the counts are a forecast. */
  readonly extrapolated: boolean;
  readonly source: ScalePolicySource;
  readonly loads: ScaleLoads;
  readonly given: Amounts;
  /** These names are the levels and the classes that do not divide between the instances, as in `shareOf`. */
  readonly whole: readonly string[];
  /** This number is the smallest count that the owner accepts, for example 2 for two failure domains. */
  readonly least: number;
}

/** The name of a policy is its id, its title and its source. */
export interface ScalePolicyName {
  readonly id: string;
  readonly title: string;
  readonly source: ScalePolicySource;
}

/** These options set a policy. The field `least` is the smallest count that the owner accepts, and it is 1 when the options give none. */
export interface ScalePolicyOptions extends ScaleOptions {
  readonly least?: number;
}

/** A policy model is a scale model on an instance type, because the policy names the instance file. */
export interface ScalePolicyModel extends ScaleModel {
  readonly instance: InstanceType;
}

/** A policy problem tells what is not correct in a policy file, and where. */
export type ScalePolicyProblem = Problem<"format" | "id" | "instance" | "count" | "step" | "demand">;

const isCount = (value: number): boolean => Number.isSafeInteger(value) && value >= 1;

/** This function gives the count of a rule for a policy: the high end of its interval. A load that no count holds gives a problem. */
const countOf = (rule: ScaleRule, at: keyof ScaleLoads): Result<number, ScaleProblem> => {
  const count = rule.count.interval.high;
  if (count !== null) return ok(count);
  const binding = rule.binding ?? "no limit";
  return err({
    code: "factor",
    path: `loads.${at}`,
    message: `No count of 1 to ${rule.most} instances holds the load in the whole interval of the laws ("${binding}" binds). A larger instance is the next step.`,
  });
};

/** This function gives the step of a limit on an instance, or the problem of the limit. */
const stepOf = (limit: Limit, instance: InstanceType): Result<ScaleStep, ScaleProblem> => {
  const threshold = limitAmount(limit, instance);
  return threshold.tag === "err" ? threshold : ok({ limit: limit.id, metric: limit.measure, threshold: threshold.value, share: 1 - limit.headroom });
};

/**
 * This function gives the scale policy of a service between its lowest and its highest load. Each count is the high end of the
 * interval of `scaleRule` at its load, and not below `options.least`. Thus the count holds each limit in the doubt of the laws.
 *
 * A step is a limit that needs more instances at the highest load than the lowest count. A limit that the lowest count holds at
 * each load gives no step. The threshold is the amount of the limit on one instance.
 *
 * The function gives each problem of `scaleRule`. The path of a problem of a load starts with `loads.low` or `loads.high`. It
 * gives a problem for a load that no count holds: the service then needs a larger instance.
 *
 * It gives a problem for a value of `least` that is not a whole number of 1 or more. It also gives a problem for a low load
 * that needs more instances than the high load.
 */
export const scalePolicy = (name: ScalePolicyName, model: ScalePolicyModel, loads: ScaleLoads, options: ScalePolicyOptions = {}): Result<ScalePolicy, ScaleProblem> => {
  const { least = 1, ...rest } = options;
  if (!isCount(least)) return err({ code: "factor", path: "least", message: `The smallest count ${least} is not a whole number of 1 or more.` });
  const search: ScaleOptions = { ...rest, most: rest.most ?? SCALE_POLICY_MOST };
  const rules: Partial<Record<keyof ScaleLoads, ScaleRule>> = {};
  const counts: Partial<Record<keyof ScaleLoads, number>> = {};
  for (const at of ["low", "high"] as const) {
    const rule = scaleRule(model, loads[at], search);
    if (rule.tag === "err") return err({ ...rule.error, path: rule.error.path.startsWith("demand.") ? `loads.${at}.${rule.error.path.slice("demand.".length)}` : rule.error.path });
    const count = countOf(rule.value, at);
    if (count.tag === "err") return count;
    rules[at] = rule.value;
    counts[at] = Math.max(count.value, least);
  }
  const low = counts.low as number;
  const high = counts.high as number;
  const top = rules.high as ScaleRule;
  if (low > high) return err({ code: "factor", path: "loads", message: `The low load needs ${low} instances, and the high load needs ${high}. Change the places of the loads.` });
  const steps: ScaleStep[] = [];
  for (const found of top.limits) {
    if ((found.count.interval.high ?? Infinity) <= low) continue;
    const step = stepOf(model.limits.find((each) => each.id === found.limit) as Limit, model.instance);
    if (step.tag === "err") return step;
    steps.push(step.value);
  }
  return ok({
    format: SCALE_POLICY_FORMAT,
    id: name.id,
    title: name.title,
    instance: { id: model.instance.id, resources: model.instance.resources },
    count: { low, high },
    steps,
    extrapolated: (rules.low as ScaleRule).extrapolated || top.extrapolated,
    source: name.source,
    loads,
    given: options.given ?? {},
    whole: options.whole ?? [],
    least,
  });
};

/**
 * This function examines a scale policy and gives each problem that it finds. A policy with no problem gives an empty list.
 *
 * It examines the format, the ids, the title and the resources. The lowest count is not below `least` and not above the highest
 * count. A policy with two different counts has a step, and a policy with one count has none. Each threshold is above 0.
 */
export const checkScalePolicy = (policy: ScalePolicy): readonly ScalePolicyProblem[] => {
  const problems: ScalePolicyProblem[] = [];
  const add = (code: ScalePolicyProblem["code"], path: string, message: string): void => void problems.push({ code, path, message });
  if (policy.format !== SCALE_POLICY_FORMAT) add("format", "format", `The format is "${String(policy.format)}", not "${SCALE_POLICY_FORMAT}".`);
  for (const [path, id] of [["id", policy.id], ["instance.id", policy.instance.id], ["source.limits", policy.source.limits], ["source.compositions", policy.source.compositions]] as const) {
    if (!SLUG.test(id)) add("id", path, `The id "${id}" is not lower-case words joined by ".", "-" or "/".`);
  }
  if (policy.title.trim() === "") add("id", "title", "The title is empty.");
  for (const found of instanceProblems(policy.instance)) add("instance", `instance.${found.path}`, found.message);
  const { low, high } = policy.count;
  for (const [path, count] of [["least", policy.least], ["count.low", low], ["count.high", high]] as const) {
    if (!isCount(count)) add("count", path, `The count ${count} is not a whole number of 1 or more.`);
  }
  if (low < policy.least) add("count", "count.low", `The lowest count ${low} is below the smallest count ${policy.least} of the owner.`);
  if (low > high) add("count", "count", `The lowest count ${low} is above the highest count ${high}.`);
  if (low < high && policy.steps.length === 0) add("step", "steps", "The counts are different, and no metric adds an instance.");
  if (low === high && policy.steps.length > 0) add("step", "steps", "The counts are equal, and a step adds an instance.");
  const twice = repeated(policy.steps.map((step) => step.limit));
  if (twice !== undefined) add("step", "steps", `Two steps have the limit "${twice}".`);
  for (const [index, step] of policy.steps.entries()) {
    if (!SLUG.test(step.limit) || !SLUG.test(step.metric)) add("id", `steps[${index}]`, "The limit or the metric is not lower-case words joined by \".\", \"-\" or \"/\".");
    if (!isQuantity(step.threshold) || !(step.threshold.value > 0)) add("step", `steps[${index}].threshold`, "The threshold is not a finite amount above 0.");
    if (!finite(step.share) || step.share <= 0 || step.share > 1) add("step", `steps[${index}].share`, `The share ${step.share} is not above 0 and up to 1.`);
  }
  for (const at of ["low", "high"] as const) {
    for (const found of demandProblems(policy.loads[at])) add("demand", `loads.${at}.${found.path}`, found.message);
  }
  return problems;
};
