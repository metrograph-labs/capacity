import { lawChange, type Law, type Range } from "@mark1russell7/capacity";
import { escapeMarkdown } from "@mark1russell7/text";
import { caseLevel, type Case } from "./case.ts";
import type { LawsProblem } from "./laws.ts";
import { NODE_HTTP_PARTS, NODE_HTTP_RUNS } from "./subjects.ts";

/** The parts of the service runner that a ladder counts. */
export type PartId = "loop" | "check" | "decision" | "retry";

/** The parts of a workflow runner that a ladder counts. */
export type RunPartId = "open" | "run" | "step";

/** Each part that a ladder counts. */
export type LadderPart = PartId | RunPartId;

/** This title tells what one unit of each part is. */
const UNIT_TITLES: Readonly<Record<LadderPart, string>> = {
  loop: "one round of a loop",
  check: "one poll of a check",
  decision: "one decision of a limiter",
  retry: "one retry",
  open: "one read of an open run in a sweep",
  run: "one run with one step",
  step: "one more step of a run",
};

/** A part ladder is one plan that moves one amount of a part, with each other amount held. */
export interface PartLadder<Part extends LadderPart = LadderPart> {
  readonly plan: string;
  readonly title: string;
  readonly part: Part;
  /** This level is the variable of the ladder: a level of the subject. */
  readonly variable: "loops" | "checks" | "period" | "decisions" | "retries" | "open" | "starts" | "steps";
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
export const PART_LADDERS: readonly PartLadder<PartId>[] = [
  { plan: "parts-loops", title: "a count of loops from 10 to 700, each with a period of 100 ms", part: "loop", variable: "loops", rungs: [10, 25, 50, 100, 150, 200, 300, 400, 500, 700], held: { period: 100 } },
  { plan: "parts-loops-period", title: "100 loops with a period from 20 ms to 1 s", part: "loop", variable: "period", rungs: [20, 30, 40, 60, 80, 100, 150, 250, 500, 1000], held: { loops: 100 } },
  { plan: "parts-checks", title: "a count of checks from 10 to 700, each with a period of 100 ms", part: "check", variable: "checks", rungs: [10, 25, 50, 100, 150, 200, 300, 400, 500, 700], held: { period: 100 } },
  { plan: "parts-checks-period", title: "100 checks with a period from 20 ms to 1 s", part: "check", variable: "period", rungs: [20, 30, 40, 60, 80, 100, 150, 250, 500, 1000], held: { checks: 100 } },
  { plan: "parts-decisions", title: "1 to 1000 decisions of a limiter for each request", part: "decision", variable: "decisions", rungs: [1, 25, 50, 100, 200, 300, 400, 600, 800, 1000], held: {} },
  { plan: "parts-retries", title: "1 to 10 retries for each request", part: "retry", variable: "retries", rungs: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], held: {} },
];

/**
 * These ladders give the laws of a workflow runner. The read of an open run has two ladders, as a loop has. One moves the count of the
 * open runs, and one moves the period of the sweep. The runs of the other ladders end at once, because their procedure does no work.
 */
export const RUN_LADDERS: readonly PartLadder<RunPartId>[] = [
  { plan: "runs-open", title: "50 to 3000 open runs of another runner, with a sweep each 100 ms", part: "open", variable: "open", rungs: [50, 100, 200, 400, 600, 800, 1000, 1500, 2000, 3000], held: { period: 100, steps: 1 } },
  { plan: "runs-open-period", title: "500 open runs of another runner, with a sweep each 20 ms to 1 s", part: "open", variable: "period", rungs: [20, 30, 40, 60, 80, 100, 150, 250, 500, 1000], held: { open: 500, steps: 1 } },
  { plan: "runs-starts", title: "1 to 10 runs for each request, each with one step", part: "run", variable: "starts", rungs: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], held: { steps: 1 } },
  { plan: "runs-steps", title: "1 run with 1 to 25 steps for each request", part: "step", variable: "steps", rungs: [1, 2, 4, 6, 8, 10, 12, 15, 20, 25], held: { starts: 1 } },
];

/** These ladders are the ladders of each subject, by the name of the subject. */
const LADDERS: ReadonlyMap<string, readonly PartLadder[]> = new Map<string, readonly PartLadder[]>([
  [NODE_HTTP_PARTS.name, PART_LADDERS],
  [NODE_HTTP_RUNS.name, RUN_LADDERS],
]);

/** These levels give the count of a part. */
const COUNTS: Readonly<Record<LadderPart, string>> = { loop: "loops", check: "checks", decision: "decisions", retry: "retries", open: "open", run: "starts", step: "steps" };

/** These parts have one unit in each period. Each other part has its count for each request. */
const PERIODIC: ReadonlySet<LadderPart> = new Set<LadderPart>(["loop", "check", "open"]);

/** This function gives the count of units of the part for each request, at one rung of a ladder. A loop, a check and an open run have one unit in each period. */
export const unitsOf = (ladder: PartLadder, rung: number): number => {
  const levels: Readonly<Record<string, number>> = { ...ladder.held, [ladder.variable]: rung };
  const count = levels[COUNTS[ladder.part]] as number;
  if (!PERIODIC.has(ladder.part)) return count;
  return (count * 1000) / (levels["period"] as number) / PART_RATE;
};

/** This function gives the count of units of a part for each request of a case. */
export const caseUnits = (ladder: PartLadder, value: Case): number => unitsOf(ladder, caseLevel(value, ladder.variable));

/** A cost prediction is the range of the CPU time of one unit of a part, from before the runs, in core-microseconds. A cost with no value in the range refutes it. */
export interface CostPrediction {
  readonly low: number;
  readonly high: number;
  /** This text tells which measured laws or which work give the range. */
  readonly why: string;
}

/**
 * These predictions come from the laws of the Intel Xeon 6975P-C on 2026-12-29, before the first run of a ladder of the parts. A new law
 * does not change them. The high end is the cost of one more event at the same count of events each second, from the law of a request.
 */
export const PART_PREDICTIONS: Readonly<Record<PartId, CostPrediction>> = {
  loop: { low: 2, high: 33, why: "One more request to the bare server costs 33 us from 100 to 7000 requests each second. A round starts a timer at the same rate, and it has no socket and no reply." },
  check: { low: 3, high: 67, why: "The runner adds 67 us for one more request from 100 to 7000 requests each second, with a deadline timer. A poll has two timers and no request." },
  decision: { low: 0.05, high: 2, why: "A decision is one read of a map and some arithmetic in the same call. It has no timer and no promise." },
  retry: { low: 5, high: 70, why: "One more request to the bare server costs 70 us from 100 to 1000 requests each second. A retry has a timer, an error and some promises, and no socket." },
};

/** This function gives the prediction of the cost of a part, or undefined for a part of a workflow runner. */
const predictionOf = (part: LadderPart): CostPrediction | undefined => (Object.hasOwn(PART_PREDICTIONS, part) ? PART_PREDICTIONS[part as PartId] : undefined);

/** This function tells if a cost holds the prediction of its part: the interval and the range have a value in common. A part with no prediction gives undefined. */
export const holdsPrediction = ({ part, interval }: Pick<PartCost, "part" | "interval">): boolean | undefined => {
  const range = predictionOf(part);
  return range === undefined ? undefined : interval.low <= range.high && range.low <= interval.high;
};

/** A part cost is the CPU time of one unit of a part on one CPU model, from the law of one ladder. */
export interface PartCost {
  readonly plan: string;
  readonly part: LadderPart;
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
    const ladder = LADDERS.get(law.subject)?.find((each) => each.plan === plan);
    const [variable] = law.variables;
    if (ladder === undefined || variable === undefined || law.measure.id !== MEASURE) continue;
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
    lines.push("| One unit | Plan | CPU | CPU time | Interval | Prediction |", "| --- | --- | --- | --- | --- | --- |");
    for (const each of costs) {
      const { part, plan, cpu, cost, interval, unit } = each;
      const range = predictionOf(part);
      const verdict = range === undefined ? "none" : `${range.low} to ${range.high}, ${holdsPrediction(each) === true ? "it holds" : "refuted"}`;
      lines.push(`| ${[UNIT_TITLES[part], plan, cpu, `${cost.toPrecision(3)} ${unit}`, `${interval.low.toPrecision(3)} to ${interval.high.toPrecision(3)}`, verdict].map((cell) => escapeMarkdown(cell)).join(" | ")} |`);
    }
    lines.push("");
  }
  if (problems.length > 0) lines.push("The problems:", "", ...problems.map((each) => `- ${escapeMarkdown(`${each.path}: ${each.message}`)}`), "");
  return `${lines.join("\n")}\n`;
};
