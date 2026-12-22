import { lawChange, type Law, type Range } from "@mark1russell7/capacity";
import { escapeMarkdown } from "@mark1russell7/text";
import { caseLevel, type Case } from "./case.ts";
import type { LawsProblem } from "./laws.ts";
import { NODE_HTTP_PARTS } from "./subjects.ts";

/** The parts of the runner that a ladder counts. */
export type PartId = "loop" | "check" | "decision" | "retry";

/** This title tells what one unit of each part is. */
const UNIT_TITLES: Readonly<Record<PartId, string>> = {
  loop: "one round of a loop",
  check: "one poll of a check",
  decision: "one decision of a limiter",
  retry: "one retry",
};

/** A part ladder is one plan that moves one amount of a part, with each other amount held. */
export interface PartLadder {
  readonly plan: string;
  readonly title: string;
  readonly part: PartId;
  /** This level is the variable of the ladder: a level of the subject. */
  readonly variable: "loops" | "checks" | "period" | "decisions" | "retries";
  readonly rungs: readonly number[];
  /** These levels stay in each case of the ladder. */
  readonly held: Readonly<Record<string, number>>;
}

/** This rate is the rate of the requests of each case, in requests each second. It is light, thus no request waits for a different one. */
export const PART_RATE = 100;

/**
 * These ladders give the laws of the parts of the runner. A loop and a check have two ladders: one moves the count, and one moves the
 * period. The two give the cost of one round in two ways. A cost that is not the same tells that the count or the period has its own cost.
 */
export const PART_LADDERS: readonly PartLadder[] = [
  { plan: "parts-loops", title: "a count of loops from 10 to 700, each with a period of 100 ms", part: "loop", variable: "loops", rungs: [10, 25, 50, 100, 150, 200, 300, 400, 500, 700], held: { period: 100 } },
  { plan: "parts-loops-period", title: "100 loops with a period from 20 ms to 1 s", part: "loop", variable: "period", rungs: [20, 30, 40, 60, 80, 100, 150, 250, 500, 1000], held: { loops: 100 } },
  { plan: "parts-checks", title: "a count of checks from 10 to 700, each with a period of 100 ms", part: "check", variable: "checks", rungs: [10, 25, 50, 100, 150, 200, 300, 400, 500, 700], held: { period: 100 } },
  { plan: "parts-checks-period", title: "100 checks with a period from 20 ms to 1 s", part: "check", variable: "period", rungs: [20, 30, 40, 60, 80, 100, 150, 250, 500, 1000], held: { checks: 100 } },
  { plan: "parts-decisions", title: "1 to 1000 decisions of a limiter for each request", part: "decision", variable: "decisions", rungs: [1, 25, 50, 100, 200, 300, 400, 600, 800, 1000], held: {} },
  { plan: "parts-retries", title: "1 to 10 retries for each request", part: "retry", variable: "retries", rungs: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], held: {} },
];

/** This function gives the count of units of the part for each request, at one rung of a ladder. A loop and a check have one unit in each period. */
export const unitsOf = (ladder: PartLadder, rung: number): number => {
  const levels: Readonly<Record<string, number>> = { ...ladder.held, [ladder.variable]: rung };
  if (ladder.part === "decision") return levels["decisions"] as number;
  if (ladder.part === "retry") return levels["retries"] as number;
  const count = levels[ladder.part === "loop" ? "loops" : "checks"] as number;
  return (count * 1000) / (levels["period"] as number) / PART_RATE;
};

/** This function gives the count of units of a part for each request of a case. */
export const caseUnits = (ladder: PartLadder, value: Case): number => unitsOf(ladder, caseLevel(value, ladder.variable));

/** A part cost is the CPU time of one unit of a part on one CPU model, from the law of one ladder. */
export interface PartCost {
  readonly plan: string;
  readonly part: PartId;
  /** This id is the id of the law that gave the cost. */
  readonly law: string;
  readonly cpu: string;
  /** This cost is in the unit `unit`. It is the mean over the range of the ladder. */
  readonly cost: number;
  readonly interval: Range;
  readonly unit: string;
}

/** The costs of the parts, with each problem. */
export interface PartCosts {
  readonly costs: readonly PartCost[];
  readonly problems: readonly LawsProblem[];
}

const MEASURE = "cpu.request";

/** This number converts the unit of the CPU time of a request, core-milliseconds, to core-microseconds. */
const MICRO = 1000;

/**
 * This function gives the CPU time of one unit of each part, from the laws of the ladders of the parts. The cost is the change of the
 * law of `cpu.request` over its ladder, divided by the units that the ladder adds for each request. Thus the cost of the request
 * and of the idle runner goes out.
 *
 * A law of a different plan, subject or measure is not in the result.
 */
export const partCostsOf = (laws: readonly Law[]): PartCosts => {
  const costs: PartCost[] = [];
  const problems: LawsProblem[] = [];
  for (const law of laws) {
    const [, plan] = law.id.split("/");
    const ladder = PART_LADDERS.find((each) => each.plan === plan);
    const [variable] = law.variables;
    if (ladder === undefined || variable === undefined || law.subject !== NODE_HTTP_PARTS.name || law.measure.id !== MEASURE) continue;
    const change = lawChange(law, { [variable.id]: variable.min }, { [variable.id]: variable.max });
    if (change.tag === "err") {
      problems.push({ code: "law", path: law.id, message: change.error.message });
      continue;
    }
    const by = MICRO / (unitsOf(ladder, variable.max) - unitsOf(ladder, variable.min));
    const ends = [change.value.interval.low * by, change.value.interval.high * by];
    costs.push({
      plan: ladder.plan,
      part: ladder.part,
      law: law.id,
      cpu: String(law.conditions["cpu.model"] ?? ""),
      cost: change.value.change * by,
      interval: { low: Math.min(...ends), high: Math.max(...ends) },
      unit: "{core}·us",
    });
  }
  return { costs, problems };
};

/** This function gives the summary of the costs of the parts as Markdown: one row for each ladder with a law of the CPU time. */
export const partSummaryOf = ({ costs, problems }: PartCosts): string => {
  const lines = ["### The cost of the parts of the runner", ""];
  if (costs.length > 0) {
    lines.push("| One unit | Plan | CPU | CPU time | Interval |", "| --- | --- | --- | --- | --- |");
    for (const { part, plan, cpu, cost, interval, unit } of costs) {
      lines.push(`| ${[UNIT_TITLES[part], plan, cpu, `${cost.toPrecision(3)} ${unit}`, `${interval.low.toPrecision(3)} to ${interval.high.toPrecision(3)}`].map((cell) => escapeMarkdown(cell)).join(" | ")} |`);
    }
    lines.push("");
  }
  if (problems.length > 0) lines.push("The problems:", "", ...problems.map((each) => `- ${escapeMarkdown(`${each.path}: ${each.message}`)}`), "");
  return `${lines.join("\n")}\n`;
};
