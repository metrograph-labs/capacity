/**
 * The changes of the laws after a raise of the packages. The folder `baselines` holds each law from before the raise, with the package versions
 * of its runs. Each new law of the same id gets its change from this older law, with an interval.
 *
 * The two laws come from different runs. Their other conditions can differ too, for example the duration of a run. Each change names these
 * conditions, because a change is then not only a change of the packages.
 */
import { lawDifference, type ConditionValue, type Law, type Range } from "@mark1russell7/capacity";
import { escapeMarkdown } from "@mark1russell7/text";
import { CHECKED_PACKAGES } from "./law-packages.ts";
import { slugOf } from "./parts-sum.ts";

/** This name is the format of a changes file. */
export const CHANGES_FORMAT = "capacity-changes/1";

/** This text is the end of the name of a changes file. */
export const CHANGES_SUFFIX = ".changes.json";

/** These conditions name a run and not its load or its program. A difference of them is not a reason for a change. */
const RUN_CONDITIONS: ReadonlySet<string> = new Set(["commit"]);

/** A value with its interval. */
export interface ChangeTerm {
  readonly value: number;
  readonly interval: Range;
}

/** The change of a law at one load point. */
export interface ChangePoint {
  readonly load: Readonly<Record<string, number>>;
  readonly before: number;
  readonly after: number;
  readonly change: ChangeTerm;
  /** This term is the change as a share of the older value. It is null when the older law can be zero or less at the point. */
  readonly share: ChangeTerm | null;
}

/**
 * The state of the change of a law.
 *
 * - `waits`: the repository still has the older law. The new packages have no run of it.
 * - `new`: the lab had no such law before the raise.
 * - `larger` and `smaller`: at one or more load points, the interval of the change is on that side of zero. No interval is on the other side.
 * - `mixed`: the cost is larger at one load point and smaller at another.
 * - `same`: each interval holds zero. The runs do not show a change.
 * - `apart`: the two laws have no load point in common, or a law gives a problem. The field `why` tells it.
 * - `gone`: the older law has no new law of its id. The new runs gave no law.
 */
export type ChangeState = "waits" | "new" | "larger" | "smaller" | "mixed" | "same" | "apart" | "gone";

/** A law with one of these states needs a cause. A comparison that fails, or a law that is gone, can hide a larger cost. */
const CAUSE_STATES: ReadonlySet<ChangeState> = new Set(["larger", "mixed", "apart", "gone"]);

/** The change of one law. */
export interface LawChangeRead {
  readonly law: string;
  readonly title: string;
  readonly state: ChangeState;
  readonly unit: string;
  /** This list has each package of the two runs whose version differs. Null tells that the program did not load it, or that no record tells it. */
  readonly packages: readonly { readonly name: string; readonly before: string | null; readonly after: string | null }[];
  /** These names are the other conditions that differ between the two runs. */
  readonly conditions: readonly string[];
  readonly points: readonly ChangePoint[];
  readonly why?: string;
  /** This text is the cause of a larger cost, of a comparison that fails or of a law that is gone (`causes.json` of the folder of the baselines). */
  readonly cause?: string;
}

/** The changes of the laws of one CPU model. */
export interface ChangesFile {
  readonly format: typeof CHANGES_FORMAT;
  readonly cpu: string;
  readonly level: number;
  readonly laws: readonly LawChangeRead[];
}

const sameValue = (a: ConditionValue | undefined, b: ConditionValue | undefined): boolean =>
  typeof a === "object" && typeof b === "object" ? a.value === b.value && a.unit === b.unit : a === b;

const conditionText = (value: ConditionValue | undefined): string | null => (value === undefined ? null : typeof value === "object" ? `${value.value} ${value.unit}` : String(value));

/** This function gives the low end, the middle and the high end of the loads that the two laws share. Two laws with no load in common give a text. */
const sharedLoads = (before: Law, after: Law): readonly Readonly<Record<string, number>>[] | string => {
  const ranges = after.variables.map((variable) => {
    const older = before.variables.find((each) => each.id === variable.id && each.unit === variable.unit);
    return older === undefined ? undefined : { id: variable.id, log: variable.scale === "log", low: Math.max(older.min, variable.min), high: Math.min(older.max, variable.max) };
  });
  if (before.variables.length !== after.variables.length || ranges.some((each) => each === undefined)) return "The two laws have different variables.";
  if (ranges.some((each) => each!.low > each!.high)) return "The two laws have no load in common.";
  const at = (place: "low" | "middle" | "high"): Readonly<Record<string, number>> =>
    Object.fromEntries(ranges.map((each) => [each!.id, place === "low" ? each!.low : place === "high" ? each!.high : each!.log ? Math.sqrt(each!.low * each!.high) : (each!.low + each!.high) / 2]));
  return [at("low"), at("middle"), at("high")];
};

const stateOf = (points: readonly ChangePoint[]): ChangeState => {
  const larger = points.some((each) => each.change.interval.low > 0);
  const smaller = points.some((each) => each.change.interval.high < 0);
  return larger ? (smaller ? "mixed" : "larger") : smaller ? "smaller" : "same";
};

const isSameRun = (before: Law, after: Law): boolean => {
  const urls = new Set(before.evidence.runs.map((run) => run.url));
  return after.evidence.runs.every((run) => urls.has(run.url));
};

/**
 * This function gives the change of one law from its older law. A law whose runs are the runs of its older law has the state `waits`.
 *
 * It reads each law at three loads: the two ends and the middle of the range that the laws share.
 */
export const lawChangeRead = (law: Law, before: Law | undefined, cause?: string): LawChangeRead => {
  const head = { law: law.id, title: law.title, unit: law.measure.unit };
  if (before === undefined) return { ...head, state: "new", packages: [], conditions: [], points: [] };
  if (isSameRun(before, law)) return { ...head, state: "waits", packages: [], conditions: [], points: [] };
  const names = [...new Set([...Object.keys(before.conditions), ...Object.keys(law.conditions)])].filter((name) => !RUN_CONDITIONS.has(name) && !sameValue(before.conditions[name], law.conditions[name])).sort();
  const facts = {
    packages: names.filter((name) => CHECKED_PACKAGES.includes(name)).map((name) => ({ name, before: conditionText(before.conditions[name]), after: conditionText(law.conditions[name]) })),
    conditions: names.filter((name) => !CHECKED_PACKAGES.includes(name)),
  };
  const reason = cause === undefined ? {} : { cause };
  const loads = sharedLoads(before, law);
  if (typeof loads === "string") return { ...head, ...facts, state: "apart", points: [], why: loads, ...reason };
  const points: ChangePoint[] = [];
  for (const load of loads) {
    const read = lawDifference(before, law, load);
    if (read.tag === "err") return { ...head, ...facts, state: "apart", points: [], why: read.error.message, ...reason };
    const { before: from, after, change, interval, share } = read.value;
    points.push({ load, before: from, after, change: { value: change, interval }, share: share ?? null });
  }
  return { ...head, ...facts, state: stateOf(points), points, ...reason };
};

const goneRead = (before: Law, cause: string | undefined): LawChangeRead => ({
  law: before.id,
  title: before.title,
  unit: before.measure.unit,
  state: "gone",
  packages: [],
  conditions: [],
  points: [],
  why: "The new runs gave no law of this cost.",
  ...(cause === undefined ? {} : { cause }),
});

/**
 * This function gives the changes file of each CPU model with a law, by its path in the folder of the laws: `changes/<cpu>.changes.json`.
 * An older law of the CPU model with no new law has the state `gone`. `causes` holds the cause of each state that needs one, by the id of the law.
 */
export const changesFilesOf = (laws: readonly Law[], baselines: readonly Law[], causes: Readonly<Record<string, string>> = {}): ReadonlyMap<string, ChangesFile> => {
  const older = new Map(baselines.map((law) => [law.id, law]));
  const files = new Map<string, ChangesFile>();
  for (const slug of [...new Set(laws.map((law) => slugOf(law.id)))].sort()) {
    const own = laws.filter((law) => slugOf(law.id) === slug);
    const ids = new Set(own.map((law) => law.id));
    const gone = baselines.filter((law) => slugOf(law.id) === slug && !ids.has(law.id));
    const reads = [...own.map((law) => lawChangeRead(law, older.get(law.id), causes[law.id])), ...gone.map((law) => goneRead(law, causes[law.id]))];
    files.set(`changes/${slug}${CHANGES_SUFFIX}`, {
      format: CHANGES_FORMAT,
      cpu: String(own[0]!.conditions["cpu.model"]),
      level: 0.95,
      laws: reads.sort((a, b) => (a.law < b.law ? -1 : 1)),
    });
  }
  return files;
};

/** This function tells if a law needs a cause: its cost is larger, its comparison fails, or its new runs gave no law. */
export const needsCause = (read: LawChangeRead): boolean => CAUSE_STATES.has(read.state);

/** This function gives the ids of the laws that need a cause and have none. A cause is a text, or the item that finds it. */
export const lawsWithNoCause = (file: ChangesFile): readonly string[] => file.laws.filter((each) => needsCause(each) && each.cause === undefined).map((each) => each.law);

/** These texts name each state in a summary. */
const STATE_TEXTS: Readonly<Record<ChangeState, string>> = {
  larger: "larger",
  smaller: "smaller",
  mixed: "larger at one load and smaller at another",
  same: "no change that the runs show",
  new: "new",
  apart: "no comparison",
  gone: "no new law",
  waits: "waits for its run",
};

/** This function gives the changes of a CPU model as Markdown: the count of each state, and each law with a comparison. */
export const changesSummaryOf = (file: ChangesFile): string => {
  const counts = (Object.keys(STATE_TEXTS) as ChangeState[]).map((state) => [state, file.laws.filter((each) => each.state === state).length] as const).filter(([, count]) => count > 0);
  const share = (term: ChangeTerm | null): string => (term === null ? "no share" : `${percent(term.value)} (${percent(term.interval.low)} to ${percent(term.interval.high)})`);
  const rows = file.laws.filter((each) => each.points.length > 0).map((each) => `| ${[each.law, STATE_TEXTS[each.state], ...each.points.map((point) => share(point.share)), each.conditions.join(", ") || "none"].map((cell) => escapeMarkdown(cell)).join(" | ")} |`);
  const lines = [`### The changes of the laws on ${escapeMarkdown(file.cpu)}`, "", ...counts.map(([state, count]) => `- ${STATE_TEXTS[state]}: ${count}`)];
  if (rows.length > 0) lines.push("", "| Law | Change | At the low load | At the middle | At the high load | Other conditions that differ |", "| --- | --- | --- | --- | --- | --- |", ...rows);
  const open = lawsWithNoCause(file);
  if (open.length > 0) lines.push("", "These laws have no cause for a larger cost, for a comparison that fails or for a law that is gone. Write each cause into the file `causes.json` of the baselines:", "", ...open.map((id) => `- ${escapeMarkdown(id)}`));
  return `${lines.join("\n")}\n`;
};

const percent = (share: number): string => `${share > 0 ? "+" : ""}${(100 * share).toFixed(1)} %`;
