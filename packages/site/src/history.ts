/**
 * The history of a law: the value of each constant for each run, as one line for each constant. This module has no browser code.
 * The law file keeps the constants of each run (`withHistory` of `@mark1russell7/capacity`), thus the page fits nothing.
 */
import { catalogForm, constantIntervals, formValues, lawValue, type ConditionValue, type Law, type LawRunFit } from "@mark1russell7/capacity";
import { amountText, significant } from "./curves.ts";

/** A history point is the value of one line in one run. */
export interface HistoryPoint {
  readonly value: number;
  readonly date: string;
  readonly url: string;
  /** This number is the count of points of the run in its fit. A run with few points moves more. */
  readonly points: number;
  /** These texts name each condition that changed after the run before this one, for example "node from v24.0.0 to v24.21.0". */
  readonly changes: readonly string[];
}

/** A history line is one constant of the law, or the value of the law at the middle of its range, over the runs. */
export interface HistoryLine {
  readonly id: string;
  readonly title: string;
  /** This unit is the unit of the value of the law. A constant has no unit in a law file. */
  readonly unit: string | undefined;
  /** This value is the value in the law, from the points of each run of its evidence together. */
  readonly law: number;
  readonly low: number;
  readonly high: number;
  readonly points: readonly HistoryPoint[];
}

/** A text of a condition that is longer than this count of characters is a digest or a commit. The page names its condition only. */
const LONG = 32;

/** This function gives the text of the value of a condition. */
const conditionText = (value: ConditionValue | undefined): string =>
  value === undefined ? "no value" : typeof value === "object" ? amountText(value.value, value.unit) : String(value);

/** This function gives the conditions of the run of an entry: the conditions of the law, with the values that differ. */
const conditionsAt = (law: Law, entry: LawRunFit): Readonly<Record<string, ConditionValue>> => ({ ...law.conditions, ...entry.conditions });

/** This function names each condition that differs between two entries of the history of a law. */
export const changesOf = (law: Law, before: LawRunFit, after: LawRunFit): readonly string[] => {
  const [from, to] = [conditionsAt(law, before), conditionsAt(law, after)];
  return [...new Set([...Object.keys(from), ...Object.keys(to)])].flatMap((name) => {
    const [a, b] = [conditionText(from[name]), conditionText(to[name])];
    if (a === b) return [];
    return [a.length > LONG || b.length > LONG ? `${name} changed` : `${name} from ${a} to ${b}`];
  });
};

/**
 * This function gives the lines of the history of a law: the value of the law at the middle of its range, then each
 * constant. The constants of one fit move together. Thus the first line tells a change of the cost, and the others tell where it is.
 *
 * Only the entries with the form of the law are in the lines. A law with fewer than two of them gives a text.
 */
export const historyOf = (law: Law): readonly HistoryLine[] | string => {
  const entries = (law.history ?? []).filter((entry) => entry.form === law.form.id);
  if (entries.length < 2) return entries.length === 1 ? "The history of this law has one run. A line needs two runs." : "This law file has no history yet. The next fit of the law gives it.";
  const changes = entries.map((entry, index) => (index === 0 ? [] : changesOf(law, entries[index - 1]!, entry)));
  const pointsOf = (values: readonly number[]): readonly HistoryPoint[] =>
    entries.map((entry, index) => ({ value: values[index]!, date: entry.run.date, url: entry.run.url, points: entry.points, changes: changes[index]! }));
  const lines: HistoryLine[] = [];

  const [variable] = law.variables;
  const form = catalogForm(law.form.id);
  if (variable !== undefined && form !== undefined) {
    const middle = variable.scale === "log" ? Math.sqrt(variable.min * variable.max) : (variable.min + variable.max) / 2;
    const read = lawValue(law, { [variable.id]: middle });
    const values = entries.map((entry) => formValues(form, [middle], Object.fromEntries(entry.constants.map((each) => [each.id, each.value]))));
    if (read.tag === "ok" && values.every((each) => each.tag === "ok")) {
      const { value, interval } = read.value;
      const title = `The value at ${amountText(middle, variable.unit)}`;
      lines.push({ id: "value", title, unit: law.measure.unit, law: value, low: interval.low, high: interval.high, points: pointsOf(values.map((each) => each.value[0]!)) });
    }
  }
  const intervals = constantIntervals(law);
  if (intervals.tag === "ok") {
    intervals.value.forEach((each, at) => {
      const values = entries.map((entry) => entry.constants[at]!.value);
      lines.push({ id: each.id, title: `The constant ${each.id}`, unit: undefined, law: each.value, low: each.interval.low, high: each.interval.high, points: pointsOf(values) });
    });
  }
  return lines.length === 0 ? "The law has no interval, thus its history has no line." : lines;
};

/** This function gives the text of a value of a line, with the unit of the line when it has one. */
export const lineText = (line: Pick<HistoryLine, "unit">, value: number): string => (line.unit === undefined ? significant(value) : amountText(value, line.unit));

/** This function gives the label of each run: its day, or its day and time when two runs are on one day. */
export const runLabels = (dates: readonly string[]): readonly string[] => {
  const days = dates.map((date) => date.slice(0, 10));
  return new Set(days).size === days.length ? days : dates.map((date) => date.slice(0, 16).replace("T", " "));
};

/** This function tells a line in plain sentences: its last run against the law, and each change of a condition. */
export const historySentence = (line: HistoryLine): string => {
  const last = line.points.at(-1)!;
  const inside = last.value >= line.low && last.value <= line.high;
  const changed = line.points.flatMap((point) => (point.changes.length === 0 ? [] : [`At ${point.date.slice(0, 10)}: ${point.changes.join(", ")}.`]));
  return [`The last run gives ${lineText(line, last.value)}, ${inside ? "inside" : "outside"} the interval of the law, ${lineText(line, line.low)} to ${lineText(line, line.high)}.`, ...changed].join(" ");
};
