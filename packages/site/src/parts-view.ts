/**
 * The cards of the parts of the service runner: a loop, a limiter decision, a retry, a check and their sum. This module has no browser code.
 * The command `laws.main.ts fit` of the lab writes the parts file, and the page reads only that file and the laws. A part with no run
 * gives a card with no curve and no number.
 */
import { retryLoad } from "@mark1russell7/capacity";
import type { LawEntry } from "./coverage.ts";
import { amountText, stepsOf, type Curve, type CurvePoint } from "./curves.ts";
import { RATE_UNIT, bandText } from "./stack.ts";

/** A term is a value with its interval, as the lab writes it. */
export interface PartTerm {
  readonly value: number;
  readonly interval: { readonly low: number; readonly high: number };
}

/** The costs of the parts of the runner and their sum on one CPU model, as the lab writes them (`capacity-parts/1`). */
export interface PartsFile {
  readonly cpu: string;
  readonly unit: string;
  readonly parts: readonly {
    readonly part: string;
    readonly plan: string;
    readonly law: string;
    readonly cost: PartTerm;
    readonly prediction: { readonly low: number; readonly high: number; readonly why: string };
    readonly holds: boolean;
  }[];
  readonly sum: {
    readonly agrees: boolean;
    readonly rest: readonly string[];
    /** These ids are the laws of the parts in the sum and the law of the overhead. */
    readonly laws: readonly string[];
    readonly points: readonly { readonly rate: number; readonly sum: PartTerm; readonly rest: PartTerm }[];
  } | null;
}

/** A part chart is a curve that the page draws, or a law of the catalog that gives its own curve. The caption tells what the reader sees. */
export type PartChart =
  | { readonly kind: "law"; readonly title: string; readonly law: LawEntry; readonly caption: string }
  | { readonly kind: "curve"; readonly title: string; readonly curve: Curve };

/** A part card is one part of the runner on the page. A card with no chart has no run yet. */
export interface PartCard {
  readonly id: string;
  readonly title: string;
  readonly text: string;
  readonly charts: readonly PartChart[];
}

/** This text is the whole state of a part with no run. It has no number, because the page has none. */
export const NO_RUN = "No run of this part is there yet on this CPU model.";

/** This text is the state of the sum with no run. */
export const NO_SUM = "No sum is there yet on this CPU model: it needs the runs of the parts.";

/** These texts tell each part and its ladders. The order is the order on the page. */
const PARTS: readonly { readonly id: string; readonly title: string; readonly text: string; readonly unit: string; readonly plans: Readonly<Record<string, string>> }[] = [
  { id: "loop", title: "A loop", text: "A loop does its work again after each period.", unit: "One round", plans: { "parts-loops": "Over the count of loops", "parts-loops-period": "Over the period of each loop" } },
  { id: "decision", title: "A limiter decision", text: "A limiter tells for each request if the service takes it.", unit: "One decision", plans: { "parts-decisions": "Over the decisions for each request" } },
  { id: "retry", title: "A retry", text: "A client that tries again uses its own CPU, and it sends more load to the service.", unit: "One retry", plans: { "parts-retries": "Over the retries for each request" } },
  { id: "check", title: "A check", text: "A check asks a dependency for its state after each period.", unit: "One poll", plans: { "parts-checks": "Over the count of checks", "parts-checks-period": "Over the period of each check" } },
];

/** The largest share of failures of the load chart. At a share of 1, no request gets a good answer. */
const MOST_FAILURES = 0.9;

const pointOf = (x: number, { value, interval }: PartTerm): CurvePoint => ({ x, value, low: interval.low, high: interval.high });

/** This function gives a curve with no run points and no knee. The caption is its sentence. */
const curveWith = (variable: Curve["variable"], unit: string, points: readonly CurvePoint[], caption: string): Curve => ({ variable, unit, level: 0.95, points, runs: [], bounds: [], knee: undefined, noKnee: caption });

/** This function gives the two charts of a client that retries. One has the requests that arrive for one good answer, and one has the CPU time of the client for it. */
export const retryCharts = (cost: PartTerm, unit: string): readonly PartChart[] => {
  const variable: Curve["variable"] = { id: "failures", unit: "1", min: 0, max: MOST_FAILURES, scale: "linear" };
  const loads = stepsOf(0, MOST_FAILURES, "linear", 46).map((failure) => ({ failure, arrivals: retryLoad(failure, 1).arrivals }));
  const half = retryLoad(0.5, 1).arrivals;
  const scaled = (retries: number): PartTerm => ({ value: retries * cost.value, interval: { low: retries * cost.interval.low, high: retries * cost.interval.high } });
  return [
    {
      kind: "curve",
      title: "The load of the retries, over the share of tries that fail",
      curve: curveWith(variable, "{request}", loads.map(({ failure, arrivals }) => ({ x: failure, value: arrivals, low: arrivals, high: arrivals })), `When half of the tries fail, ${amountText(half, "{request}")} arrive for one good answer. This line is a count from the share of failures, thus it has no band.`),
    },
    {
      kind: "curve",
      title: "The CPU time of the client for one good answer",
      curve: curveWith(variable, unit, loads.map(({ failure, arrivals }) => pointOf(failure, scaled(arrivals - 1))), `When half of the tries fail, the retries for one good answer use ${bandText(bandOf(scaled(half - 1)), unit)}.`),
    },
  ];
};

const bandOf = ({ value, interval }: PartTerm): { readonly value: number; readonly low: number; readonly high: number } => ({ value, low: interval.low, high: interval.high });

/** This function gives the charts of the sum: the parts together, and the cost that no law of a part holds. */
const sumCharts = ({ parts, unit }: PartsFile, sum: NonNullable<PartsFile["sum"]>): readonly PartChart[] => {
  const rates = sum.points.map((each) => each.rate);
  const variable: Curve["variable"] = { id: "rate", unit: RATE_UNIT, min: Math.min(...rates), max: Math.max(...rates), scale: "log" };
  const verdict = sum.agrees ? "The sum agrees with the measured cost of the runner." : `The sum does not agree with the measured cost of the runner. It leaves ${sum.rest.join("; and ")}.`;
  // a measured cost with no idle work in it has no loop, thus the sum then has no law of a loop
  const loop = parts.some((each) => each.part === "loop" && sum.laws.includes(each.law)) ? "The loop of the service gives this cost." : "The measured cost has no idle work in it, thus the loop of the service adds nothing here.";
  return [
    { kind: "curve", title: "The parts together, for each request", curve: curveWith(variable, unit, sum.points.map((each) => pointOf(each.rate, each.sum)), `${loop} The service has no check, no limiter and no retry of its own.`) },
    { kind: "curve", title: "The measured cost of the runner, less the parts", curve: curveWith(variable, unit, sum.points.map((each) => pointOf(each.rate, each.rest)), verdict) },
  ];
};

/**
 * This function gives the five cards of a CPU model. A part has a card with charts when the parts file holds its cost and the catalog has its law. The
 * sum has charts when the file holds it. Each other card has the text that no run is there.
 */
export const partCards = (files: readonly PartsFile[], laws: readonly LawEntry[], cpu: string): readonly PartCard[] => {
  const file = files.find((each) => each.cpu === cpu);
  const cards = PARTS.map(({ id, title, text, unit: one, plans }): PartCard => {
    const reads = (file?.parts ?? []).filter((each) => each.part === id);
    const charts = reads.flatMap((read): readonly PartChart[] => {
      const law = laws.find((each) => each.id === read.law);
      if (law === undefined) return [];
      const { low, high } = read.prediction;
      const caption = `${one} uses ${bandText(bandOf(read.cost), file!.unit)}. The prediction from before the runs was ${amountText(low, file!.unit)} to ${amountText(high, file!.unit)}, and the measured cost ${read.holds ? "holds" : "refutes"} it.`;
      return [{ kind: "law", title: plans[read.plan] ?? read.plan, law, caption }];
    });
    const [first] = reads;
    const load = id === "retry" && charts.length > 0 && first !== undefined ? retryCharts(first.cost, file!.unit) : [];
    return { id, title, text: charts.length === 0 ? `${text} ${NO_RUN}` : text, charts: [...charts, ...load] };
  });
  const sum = file?.sum ?? null;
  const text = "The parts together must give the cost that the runner adds to a bare server.";
  return [...cards, { id: "sum", title: "The sum of the parts", text: sum === null ? `${text} ${NO_SUM}` : text, charts: sum === null ? [] : sumCharts(file!, sum) }];
};
