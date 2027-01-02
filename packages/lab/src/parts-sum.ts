import { lawValue, type Law } from "@mark1russell7/capacity";
import { escapeMarkdown } from "@mark1russell7/text";
import { SERVICE_ROUNDS, overheadIdOf, partWeightOf, termText, type Term } from "./border.ts";
import type { LawsProblem } from "./laws.ts";
import { PART_LADDERS, PART_PREDICTIONS, PART_RATE, holdsPrediction, partCostsOf, type CostPrediction, type PartCost, type PartId } from "./parts.ts";
import { NODE_HTTP_PARTS } from "./subjects.ts";

/** This text is the format of a parts file. */
export const PARTS_FORMAT = "capacity-parts/1";

/** This text is the end of the name of a parts file. */
export const PARTS_SUFFIX = ".parts.json";

/** This number converts core-milliseconds to core-microseconds. */
const MICRO = 1000;

/** The sum reads the law of the overhead at these rates that are in its range, in requests each second. */
const SUM_RATES: readonly number[] = [100, 200, 500, 1000, 2000, 4000, 8000];

/**
 * The units of each part in the service subject with no added part. A loop has its rounds each second, and the other parts have their units for each
 * request. The subject has the sweep of its idle connections, and it has no check, no limiter and no retry.
 */
export const SERVICE_UNITS: Readonly<Record<PartId, { readonly each: "second" | "request"; readonly count: number }>> = {
  loop: { each: "second", count: SERVICE_ROUNDS },
  check: { each: "second", count: 0 },
  decision: { each: "request", count: 0 },
  retry: { each: "request", count: 0 },
};

/** This text names a cost for one request that falls when the rate goes up. Thus it is not work that each request adds. */
export const FALLING_COST = "a cost that falls with the rate: the fixed CPU time of a run, the idle work of the runner, and the work that requests share";

/** This text names the cost that stays for each request at the highest rate, and that no law of a part holds. */
export const ADMITTED_PATH = "at most the rest at the highest rate, for the path of an admitted request: its admission, its deadline timer, its scope, its counters and its end";

/** This text names the opposite fault: the laws of the parts hold more than the runner uses. */
export const COUNTED_TWICE = "a cost that the parts have and the runner does not have: a law of a part holds other work too";

/** One rate of the sum. Each term is in core-microseconds for one request. */
export interface SumPoint {
  readonly rate: number;
  /** This term is the units of each part at this rate, times the cost of one unit. */
  readonly sum: Term;
  /** This term is the cost of the runner from the pairs of the plan `overhead`. */
  readonly overhead: Term;
  /** This term is `overhead` less `sum`: the cost that no law of a part holds. */
  readonly rest: Term;
  /** This flag is true when the intervals of `sum` and `overhead` have a value in common. */
  readonly agrees: boolean;
}

/** The sum of the parts of the service subject against the measured cost of its runner, on one CPU model. */
export interface PartsSum {
  readonly cpu: string;
  readonly points: readonly SumPoint[];
  /** This flag is true when each point agrees. */
  readonly agrees: boolean;
  /** These texts name each cost that makes the sum not agree. There is none when the sum agrees. */
  readonly rest: readonly string[];
  /** These ids are the laws of the parts in the sum and the law of the overhead. */
  readonly laws: readonly string[];
}

/** The sum of each CPU model with a cost of a part, with each problem. A law that is missing or that has another harness is in `missing`. */
export interface PartsSumResult {
  readonly sums: readonly PartsSum[];
  readonly missing: readonly { readonly cpu: string; readonly laws: readonly string[] }[];
  readonly problems: readonly LawsProblem[];
}

/** This function gives the slug of the CPU model from the id of a law. */
export const slugOf = (law: string): string => law.split("/")[2] ?? "cpu";

/** This function gives the costs of one part, in the order of its ladders. The count of units comes before the period. */
const costsOf = (costs: readonly PartCost[], part: PartId): readonly PartCost[] =>
  PART_LADDERS.filter((ladder) => ladder.part === part).flatMap((ladder) => costs.filter((each) => each.plan === ladder.plan));

/**
 * This function names the costs of the points that do not agree, from the change of the rest over the rates.
 *
 * - The rest falls when its interval at the lowest rate is above its interval at the highest rate. Then `FALLING_COST` has the difference.
 * - The rest at the highest rate is the most that the path of an admitted request can cost. `ADMITTED_PATH` is for this rest when it is above 0.
 * - `COUNTED_TWICE` is for a sum that is too large.
 */
const restOf = (points: readonly SumPoint[]): readonly string[] => {
  const off = points.filter((each) => !each.agrees);
  const [first, last] = [points[0]!, points.at(-1)!];
  const small = off.some((each) => each.rest.value > 0);
  const falls = small && first.rest.interval.low > last.rest.interval.high;
  const stays = small && (!falls || (!last.agrees && last.rest.value > 0));
  return [...(falls ? [FALLING_COST] : []), ...(stays ? [ADMITTED_PATH] : []), ...(off.some((each) => each.rest.value < 0) ? [COUNTED_TWICE] : [])];
};

/**
 * This function adds the parts of the service subject and compares the sum with the law of the overhead at each rate. The cost of a part is a change
 * of its law. Thus the fixed CPU time of a run is not in it, and the durations of the two laws can be different.
 *
 * - A part with no unit in the subject adds 0, and it needs no law.
 * - A law of the overhead that is net of its idle base holds no work of a loop or a check. Thus these parts then add 0.
 * - The interval of the sum adds the ends of the intervals of the parts. The interval of the rest uses the opposite ends. Thus the two are wide on purpose.
 * - When a point does not agree, `rest` names each cost: `FALLING_COST`, `ADMITTED_PATH` or `COUNTED_TWICE`.
 * - A cost from a law with another harness than the law of the overhead has a different driver. Thus the sum does not use it, and its law is in `missing`.
 */
export const partsSumOf = (costs: readonly PartCost[], laws: readonly Law[]): PartsSumResult => {
  const sums: PartsSum[] = [];
  const missing: { cpu: string; laws: readonly string[] }[] = [];
  const problems: LawsProblem[] = [];
  const slugs = new Map(costs.map((each) => [slugOf(each.law), each.cpu]));
  for (const [slug, cpu] of [...slugs].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const id = overheadIdOf(slug);
    const overhead = laws.find((law) => law.id === id);
    const net = overhead?.conditions["idle"] === "net";
    const used = (Object.keys(SERVICE_UNITS) as PartId[]).filter((part) => SERVICE_UNITS[part].count > 0 && !(net && SERVICE_UNITS[part].each === "second"));
    const otherHarness = ({ law: from }: PartCost): boolean => {
      const law = laws.find((each) => each.id === from);
      return law !== undefined && overhead !== undefined && law.conditions["harness"] !== overhead.conditions["harness"];
    };
    const own = costs.filter((each) => slugOf(each.law) === slug && !otherHarness(each));
    const weights = used.map((part) => ({ part, weight: partWeightOf(costsOf(own, part)) }));
    const absent = [
      ...weights.filter(({ weight }) => weight === undefined).map(({ part }) => `${NODE_HTTP_PARTS.name}/${PART_LADDERS.find((ladder) => ladder.part === part)!.plan}/${slug}/cpu.request`),
      ...(overhead === undefined ? [id] : []),
    ];
    if (overhead === undefined || absent.length > 0) {
      missing.push({ cpu, laws: absent });
      continue;
    }
    const range = overhead.variables[0];
    const points: SumPoint[] = [];
    let failed = false;
    for (const rate of SUM_RATES.filter((each) => range !== undefined && each >= range.min && each <= range.max)) {
      const read = lawValue(overhead, { rate });
      if (read.tag === "err") {
        problems.push({ code: "law", path: id, message: read.error.message });
        failed = true;
        break;
      }
      const cost: Term = { value: read.value.value * MICRO, interval: { low: read.value.interval.low * MICRO, high: read.value.interval.high * MICRO } };
      const at = (end: (term: Term) => number): number =>
        weights.reduce((total, { part, weight }) => total + (SERVICE_UNITS[part].count / (SERVICE_UNITS[part].each === "second" ? rate : 1)) * end(weight!), 0);
      const sum: Term = { value: at((each) => each.value), interval: { low: at((each) => each.interval.low), high: at((each) => each.interval.high) } };
      const rest: Term = { value: cost.value - sum.value, interval: { low: cost.interval.low - sum.interval.high, high: cost.interval.high - sum.interval.low } };
      points.push({ rate, sum, overhead: cost, rest, agrees: rest.interval.low <= 0 && rest.interval.high >= 0 });
    }
    if (failed) continue;
    if (points.length === 0) {
      problems.push({ code: "law", path: id, message: "The law of the overhead holds no rate of the sum." });
      continue;
    }
    sums.push({
      cpu,
      points,
      agrees: points.every((each) => each.agrees),
      rest: restOf(points),
      laws: [...weights.flatMap(({ weight }) => weight!.laws), id],
    });
  }
  return { sums, missing, problems };
};

/** This function gives the summary of the sums as Markdown: one row for each rate. A sentence names each cost of a sum that does not agree. */
export const partsSumSummaryOf = ({ sums, missing, problems }: PartsSumResult): string => {
  const lines = ["### The sum of the parts against the cost of the runner", ""];
  if (sums.length > 0) {
    lines.push("| CPU | Rate | Sum of the parts | Cost of the runner | Rest | Verdict |", "| --- | --- | --- | --- | --- | --- |");
    for (const { cpu, points } of sums) {
      for (const { rate, sum, overhead, rest, agrees } of points) {
        lines.push(`| ${[cpu, `${rate} {request}/s`, ...[sum, overhead, rest].map((each) => termText(each, "{core}·us")), agrees ? "agrees" : "does not agree"].map((cell) => escapeMarkdown(cell)).join(" | ")} |`);
      }
    }
    lines.push("");
  }
  for (const { cpu, rest } of sums) for (const each of rest) lines.push(`- The sum does not agree on ${escapeMarkdown(cpu)}. It leaves this cost: ${each}.`);
  for (const { cpu, laws } of missing) lines.push(`- ${escapeMarkdown(cpu)} has no sum. These laws are missing or have another harness: ${escapeMarkdown(laws.join(", "))}.`);
  for (const each of problems) lines.push(`- ${escapeMarkdown(`${each.path}: ${each.message}`)}`);
  return `${lines.join("\n").trimEnd()}\n`;
};

/** A part read is the cost of one unit of a part from one ladder, with its prediction from before the runs. */
export interface PartRead {
  readonly part: PartId;
  readonly plan: string;
  readonly law: string;
  readonly cost: Term;
  readonly prediction: CostPrediction;
  readonly holds: boolean;
}

/** The costs of the parts of the runner and their sum on one CPU model, as data. The page of the site reads this file. */
export interface PartsFile {
  readonly format: typeof PARTS_FORMAT;
  readonly subject: string;
  readonly cpu: string;
  readonly unit: "{core}·us";
  /** This rate is the rate of each ladder, in requests each second. */
  readonly rate: number;
  readonly parts: readonly PartRead[];
  /** This sum is null when a law that it needs is missing. */
  readonly sum: PartsSum | null;
}

/** The parts file of each CPU model with a cost, by its path in the folder of the laws, with the sums. */
export interface PartsFiles {
  readonly files: ReadonlyMap<string, PartsFile>;
  readonly sums: PartsSumResult;
}

/**
 * This function gives the parts file of each CPU model that has a law of a part of the runner. The path is `<subject>/parts/<cpu>.parts.json`.
 *
 * - `fresh` holds the laws of a fit, and `catalog` holds the older laws. A new law replaces the older law with its id.
 * - A CPU model gets a new file when `fresh` has a law of a part or the law of the overhead. Thus a new overhead also gives a new sum.
 * - A CPU model with some of the ladders gets a file with these parts.
 */
export const partsFilesOf = (fresh: readonly Law[], catalog: readonly Law[] = []): PartsFiles => {
  const ids = new Set(fresh.map((law) => law.id));
  const laws = [...fresh, ...catalog.filter((law) => !ids.has(law.id))];
  const touched = new Set(fresh.filter((law) => law.subject === NODE_HTTP_PARTS.name || law.id === overheadIdOf(slugOf(law.id))).map((law) => slugOf(law.id)));
  const costs = partCostsOf(laws.filter((each) => each.subject === NODE_HTTP_PARTS.name)).costs.filter((each) => touched.has(slugOf(each.law)));
  const sums = partsSumOf(costs, laws);
  const files = new Map<string, PartsFile>();
  for (const slug of [...new Set(costs.map((each) => slugOf(each.law)))].sort()) {
    const own = costs.filter((each) => slugOf(each.law) === slug);
    const parts = PART_LADDERS.flatMap(({ plan, part }) =>
      own.filter((each) => each.plan === plan).map((each): PartRead => ({ part, plan, law: each.law, cost: { value: each.cost, interval: each.interval }, prediction: PART_PREDICTIONS[part], holds: holdsPrediction(each) === true })),
    );
    const cpu = own[0]!.cpu;
    files.set(`${NODE_HTTP_PARTS.name}/parts/${slug}${PARTS_SUFFIX}`, {
      format: PARTS_FORMAT,
      subject: NODE_HTTP_PARTS.name,
      cpu,
      unit: "{core}·us",
      rate: PART_RATE,
      parts,
      sum: sums.sums.find((each) => each.cpu === cpu) ?? null,
    });
  }
  return { files, sums };
};
