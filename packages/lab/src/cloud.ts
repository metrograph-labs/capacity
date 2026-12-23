import { checkPrices, cpuFactor, type CpuFactor, type Law, type PriceList } from "@mark1russell7/capacity";
import { atomAbove, compare, convert, format, isQuantity, kindOf, quantity, sum, valueIn, type Quantity } from "@mark1russell7/quantity";
import { escapeMarkdown } from "@mark1russell7/text";
import type { LawsProblem } from "./laws.ts";
import { planMinutes, type Plan } from "./plan.ts";

/** This count is the jobs of a plan on one machine type when the caller gives none. A law needs 5 jobs on one CPU model. */
export const CLOUD_JOBS = 5;

/** The most cost of the runs on one machine type. */
export interface MachineBudget {
  readonly instance: string;
  readonly price: Quantity;
  readonly cost: Quantity;
}

/** The most cost of the runs of some plans on cloud machines, against a monthly cap. */
export interface CloudBudget {
  readonly plans: readonly string[];
  readonly jobs: number;
  /** This amount is the most time of the runs on one machine type: the time limit of each job (`planMinutes`), times the jobs. */
  readonly time: Quantity;
  readonly machines: readonly MachineBudget[];
  readonly total: Quantity;
  readonly cap: Quantity;
  /** This flag tells that the total is at the cap or below it. Runs start only when it is true. */
  readonly holds: boolean;
}

/**
 * This function gives the most cost of the runs of some plans on each machine type of a price list. It compares the total with a monthly cap.
 *
 * Each job has its own machine, and its cost counts the time limit of the job. Thus a real cost is at most this cost.
 * The start of a machine before its job is not in the time limit. A provider can bill a least time for each machine too.
 *
 * The function throws a `RangeError` for a list that is not correct and for no plan. It throws one for a count of jobs that is not a whole
 * number above 0. It throws one for a cap that is not money in the currency of each price.
 */
export const cloudBudget = (plans: readonly Plan[], list: PriceList, cap: Quantity, jobs: number = CLOUD_JOBS): CloudBudget => {
  const [bad] = checkPrices(list);
  if (bad !== undefined) throw new RangeError(`The price list is not correct at ${bad.path}: ${bad.message}`);
  if (plans.length === 0) throw new RangeError("The budget has no plan.");
  if (!Number.isInteger(jobs) || jobs < 1) throw new RangeError(`The count of jobs is ${jobs}. It is a whole number above 0.`);
  if (!isQuantity(cap) || kindOf(cap.unit) !== "money" || !(cap.value >= 0)) throw new RangeError("The cap is not an amount of money of 0 or more, for example 10 USD.");
  const currency = atomAbove(cap.unit, "money");
  const time = quantity(jobs * plans.reduce((minutes, plan) => minutes + planMinutes(plan), 0), "min");
  const hours = valueIn(time, "h");
  const machines = list.prices.map(({ instance, price }): MachineBudget => {
    if (atomAbove(price.unit, "money") !== currency) throw new RangeError(`The price of "${instance}" is in "${price.unit}", and the cap is in "${cap.unit}".`);
    return { instance, price, cost: quantity(convert(price, `${currency}/h`).value * hours, cap.unit) };
  });
  const total = sum(machines.map((each) => each.cost));
  return { plans: plans.map((plan) => plan.id), jobs, time, machines, total, cap, holds: compare(total, cap) <= 0 };
};

/** This function gives a budget as Markdown: one row for each machine type, then the total and the cap. */
export const cloudBudgetSummary = ({ plans, jobs, time, machines, total, cap, holds }: CloudBudget): string => {
  const rows = machines.map(({ instance, price, cost }) => `| ${[escapeMarkdown(instance), format(price), format(cost)].join(" | ")} |`);
  return [
    "### The budget of the runs on cloud machines",
    "",
    `The plans are ${plans.join(", ")}, with ${jobs} jobs each. On one machine type, the runs need at most ${format(quantity(Number(valueIn(time, "h").toFixed(1)), "h"))}.`,
    "",
    "| Machine type | Price | Most cost |",
    "| --- | --- | --- |",
    ...rows,
    "",
    `The total is at most ${format(total)}, and the cap is ${format(cap)} each month. ${holds ? "The runs are in the cap." : "The runs are above the cap, thus do not start them."}`,
    "",
  ].join("\n");
};

/** The factor of one measure from one CPU model to a different one, with the two laws that gave it. */
export interface MachineFactor extends CpuFactor {
  readonly subject: string;
  readonly measure: string;
  readonly variable: string;
  readonly laws: readonly [from: string, to: string];
}

/** The factors of the CPU models, with a problem for each pair of laws that gives none. */
export interface MachineFactors {
  readonly factors: readonly MachineFactor[];
  readonly problems: readonly LawsProblem[];
}

/** This function gives a text that is equal for the laws of one measure of one subject against one variable. The plan of a law is the second part of its id. */
const setOf = (law: Law): string => JSON.stringify([law.id.split("/")[1], law.subject, law.measure.id, law.variables.map((each) => each.id)]);

/**
 * This function gives the factor of each CPU model against the CPU model `from`, for each measure that has a law on both (`cpuFactor`).
 * It reads the laws of one variable. With the laws of a cloud machine, the factor moves each other law to that machine (`moveLaw`).
 */
export const machineFactors = (laws: readonly Law[], from: string): MachineFactors => {
  const factors: MachineFactor[] = [];
  const problems: LawsProblem[] = [];
  const single = laws.filter((law) => law.variables.length === 1);
  for (const base of single.filter((law) => law.conditions["cpu.model"] === from)) {
    for (const other of single.filter((law) => law.conditions["cpu.model"] !== from && setOf(law) === setOf(base))) {
      const found = cpuFactor(base, other);
      if (found.tag === "err") problems.push({ code: "law", path: other.id, message: found.error.message });
      else factors.push({ subject: base.subject, measure: base.measure.id, variable: base.variables[0]?.id ?? "", laws: [base.id, other.id], ...found.value });
    }
  }
  return { factors, problems };
};

/** This function gives the factors as Markdown: one row for each measure and CPU model. */
export const machineFactorSummary = ({ factors, problems }: MachineFactors): string => {
  const lines = ["### The factors of the CPU models", ""];
  if (factors.length > 0) {
    lines.push("| Subject | Measure | Against | From | To | Factor | Interval | Shape |", "| --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const { subject, measure, variable, from, to, factor, interval, shape } of factors) {
      const range = ({ low, high }: { readonly low: number; readonly high: number }): string => `${low.toPrecision(3)} to ${high.toPrecision(3)}`;
      lines.push(`| ${[subject, measure, variable, from, to, factor.toPrecision(3), range(interval), range(shape)].map((cell) => escapeMarkdown(cell)).join(" | ")} |`);
    }
  } else lines.push("No measure has a law on two CPU models.");
  if (problems.length > 0) lines.push("", ...problems.map((each) => `- ${escapeMarkdown(`${each.path}: ${each.message}`)}`));
  return `${lines.join("\n")}\n`;
};
