/**
 * The changes of the laws after a raise of the packages, as text for the page. This module has no browser code. The lab writes the changes file
 * from the older laws and the new laws, and the page reads only the file.
 */
import { amountText } from "./curves.ts";

/** A change term is a value with its interval, as the lab writes it. */
export interface ChangeTerm {
  readonly value: number;
  readonly interval: { readonly low: number; readonly high: number };
}

/** A change entry is the change of one law, as the lab writes it (`capacity-changes/1`). */
export interface ChangeEntry {
  readonly law: string;
  readonly title: string;
  readonly state: "waits" | "new" | "larger" | "smaller" | "mixed" | "same" | "apart" | "gone";
  readonly unit: string;
  readonly packages: readonly { readonly name: string; readonly before: string | null; readonly after: string | null }[];
  readonly conditions: readonly string[];
  readonly points: readonly {
    readonly load: Readonly<Record<string, number>>;
    readonly before: number;
    readonly after: number;
    readonly change: ChangeTerm;
    readonly share: ChangeTerm | null;
  }[];
  readonly why?: string;
  readonly cause?: string;
}

/** A changes file has the change of each law of one CPU model. */
export interface ChangesFile {
  readonly cpu: string;
  readonly laws: readonly ChangeEntry[];
}

/** A change row is one law with its change, as text. */
export interface ChangeRow {
  readonly law: string;
  readonly title: string;
  readonly state: ChangeEntry["state"];
  /** This text is the word of the state, for example "Larger". */
  readonly word: string;
  /** These texts are the change at the low end, at the middle and at the high end of the shared loads. */
  readonly points: readonly string[];
  readonly packages: string;
  readonly note: string;
}

/** The view of the changes of a CPU model: some sentences and a row for each law with a comparison. */
export interface ChangesView {
  readonly sentences: readonly string[];
  readonly rows: readonly ChangeRow[];
}

const WORDS: Readonly<Record<ChangeEntry["state"], string>> = { larger: "Larger", smaller: "Smaller", mixed: "Larger and smaller", same: "No change seen", new: "New", apart: "No comparison", gone: "No new law", waits: "Waits" };

/** This list is the order of the table. A larger cost is first, then a law whose change is not known. */
const ORDER: readonly ChangeEntry["state"][] = ["larger", "mixed", "apart", "gone", "smaller", "same"];

const percent = (share: number): string => `${share > 0 ? "+" : ""}${(100 * share).toFixed(1)} %`;

const signed = (value: number, unit: string): string => `${value > 0 ? "+" : ""}${amountText(value, unit)}`;

/** This function gives the text of a term with its interval. It is a share when the law has one, and else it is in the unit of the law. */
const termText = (point: ChangeEntry["points"][number], unit: string): string => {
  const [term, text] = point.share === null ? [point.change, (value: number) => signed(value, unit)] : [point.share, percent];
  return `${text(term.value)} (${text(term.interval.low)} to ${text(term.interval.high)})`;
};

const lawsText = (count: number): string => (count === 1 ? "1 law" : `${count} laws`);

const packagesText = (packages: ChangeEntry["packages"]): string => packages.map((each) => `${each.name} ${each.before ?? "with no version"} to ${each.after ?? "no version"}`).join(", ");

/** This function gives the note of a row: the cause, the problem, and the other conditions that differ. */
const noteOf = (entry: ChangeEntry): string =>
  [
    ...(entry.why === undefined ? [] : [entry.why]),
    ...(entry.cause === undefined ? [] : [entry.cause]),
    ...(entry.conditions.length === 0 ? [] : [`The two runs also differ in ${entry.conditions.join(", ")}.`]),
    ...(entry.state === "gone" || entry.packages.some((each) => each.name === "service") ? [] : ["This program does not load a new service."]),
  ].join(" ");

/** This function gives the view of the changes on a CPU model. A CPU model with no file has one sentence and no row. */
export const changesView = (files: readonly ChangesFile[], cpu: string): ChangesView => {
  const file = files.find((each) => each.cpu === cpu);
  if (file === undefined) return { sentences: ["This CPU model has no older law to compare with."], rows: [] };
  const count = (state: ChangeEntry["state"]): number => file.laws.filter((each) => each.state === state).length;
  const rows = ORDER.flatMap((state) => file.laws.filter((each) => each.state === state)).map((entry): ChangeRow => ({
    law: entry.law,
    title: entry.title,
    state: entry.state,
    word: WORDS[entry.state],
    points: entry.points.map((point) => termText(point, entry.unit)),
    packages: packagesText(entry.packages),
    note: noteOf(entry),
  }));
  const compared = count("larger") + count("mixed") + count("smaller") + count("same");
  const sentences = [
    ...(compared === 0 ? [] : [`${lawsText(compared)} of ${file.laws.length} have a comparison: ${count("larger") + count("mixed")} larger, ${count("smaller")} smaller and ${count("same")} with no change that the runs show.`]),
    ...(count("apart") === 0 ? [] : [`${lawsText(count("apart"))} ${count("apart") === 1 ? "has" : "have"} no comparison.`]),
    ...(count("gone") === 0 ? [] : [`${lawsText(count("gone"))} from before the raise ${count("gone") === 1 ? "has" : "have"} no new law.`]),
    ...(count("new") === 0 ? [] : [`${lawsText(count("new"))} had no older law.`]),
    ...(count("waits") === 0 ? [] : [`${lawsText(count("waits"))} still ${count("waits") === 1 ? "comes" : "come"} from the older packages and ${count("waits") === 1 ? "waits" : "wait"} for a new run.`]),
  ];
  return { sentences, rows };
};
