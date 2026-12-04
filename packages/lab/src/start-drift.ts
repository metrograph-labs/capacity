import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { isRecord } from "@mark1russell7/optional/read";
import { median } from "@mark1russell7/rigor-statistics";
import { errorMessage, escapeMarkdown } from "@mark1russell7/text";
import { START_BASE_ARM, START_GROWTH_BUDGET, startPassesBlock, type StartGate, type StartGateUse } from "./start-gate.ts";
import type { StartLimits } from "./start-limits.ts";

/** This format is the format of a start gate record: the verdict of one gate job, with the facts of its CI run (CAP-132). */
export const START_GATE_RECORD_FORMAT = "capacity-start-gate/1";

/** The gate job writes its record into a file with this name. The drift check reads each file with this name in a folder. */
export const START_GATE_RECORD_FILE = "start-gate.record.json";

/**
 * This share is the fewest share of the gate records of a day that pass the limits on main. Then main is past the limits on
 * that day. One slow runner gives a pass in one record, thus the rule needs half of the records of the day.
 */
export const START_DRIFT_SHARE = 0.5;

/** The limits derive again when main is past them on this count of days in a row (CAP-132). */
export const START_DRIFT_DAYS = 2;

/** A start gate record is the verdict of one gate job, with the facts of the CI run that started it. */
export interface StartGateRecord {
  readonly format: typeof START_GATE_RECORD_FORMAT;
  /** This name is the name of the limits file in `packages/capacity/limits`, for example `alerts-tail-gate.limits.json`. */
  readonly limits: string;
  /** This name is the event of the CI run of the app, for example `pull_request` or `schedule`. */
  readonly event: string;
  /** This ref is the ref of the CI run of the app, for example `refs/heads/main`. */
  readonly ref: string;
  /** This name is the default branch of the app, for example `main`. */
  readonly main: string;
  /** This time is the time of the gate, in ISO 8601 form. */
  readonly at: string;
  /** This URL is the URL of the CI run. A run outside CI has none. */
  readonly url: string | null;
  readonly gate: StartGate;
}

/** The facts of the CI run of a start gate record. */
export interface StartGateRun {
  readonly limits: string;
  readonly event: string;
  readonly ref: string;
  readonly main: string;
  readonly at: string;
  readonly url: string | null;
}

/** This function gives the record of a start gate and the facts of its CI run. */
export const startGateRecordOf = (gate: StartGate, run: StartGateRun): StartGateRecord => ({ format: START_GATE_RECORD_FORMAT, ...run, gate });

/** This function tells if a record measured a head on the default branch of the app: a run that is not of a pull request. */
export const onMain = (record: StartGateRecord): boolean => !record.event.startsWith("pull_request") && record.ref === `refs/heads/${record.main}`;

/**
 * This function gives the passes of the limits by a commit of main in a gate record. Such a pass tells that main is past
 * the limits.
 *
 * - The arm `START_BASE_ARM` is always a commit of main: the merge base of a pull request, or the commit of the limits.
 * - The head is a commit of main only in a run on the default branch (`onMain`), for example the nightly run.
 * - The passes of one measure at one point count only when they block (`startPassesBlock`). Thus one slow runner does not count.
 */
export const startPastOf = (record: StartGateRecord): readonly StartGateUse[] => {
  const arms = onMain(record) ? [START_BASE_ARM, record.gate.arm] : [START_BASE_ARM];
  const groups = new Map<string, StartGateUse[]>();
  for (const each of record.gate.uses) {
    if (each.use.holds || !arms.includes(each.arm)) continue;
    const key = `${each.arm} ${each.point} ${each.use.measure}`;
    groups.set(key, [...(groups.get(key) ?? []), each]);
  }
  return [...groups.values()].filter((group) => startPassesBlock(group)).flat();
};

/** A start drift day is one UTC day of gate records: the count of records with a read, and the count past the limits. */
export interface StartDriftDay {
  /** This date is the UTC date, in the form `YYYY-MM-DD`. */
  readonly date: string;
  /** This count is the count of records of the day with one use or more. */
  readonly reads: number;
  /** This count is the count of records of the day with a pass by main (`startPastOf`). */
  readonly past: number;
  /** This flag tells that main is past the limits on the day: `past` is `START_DRIFT_SHARE` of `reads` or more. */
  readonly drift: boolean;
  /** These URLs are the CI runs of the records past the limits. */
  readonly runs: readonly string[];
}

/**
 * The outcome of the drift check for one limits file. `derive` tells that main is past the limits. `keep` tells that main
 * holds the limits on a day of the check. `no-read` tells that the records cannot decide: too few days with a read, or no
 * fresh day. A no read is not a keep (CAP-141).
 */
export type StartDriftOutcome = "derive" | "keep" | "no-read";

/** A start drift is the decision of the drift check for one limits file. */
export interface StartDrift {
  readonly limits: string;
  readonly case: string;
  readonly commit: string;
  readonly outcome: StartDriftOutcome;
  /** This flag tells that the limits derive again: the outcome is `derive`. */
  readonly derive: boolean;
  readonly reason: string;
  /** These days are the days with records of the limits, the latest first. */
  readonly days: readonly StartDriftDay[];
  /** This count is the count of records of other limits: another case, or the limits of another commit. */
  readonly ignored: number;
}

/** The options of `startDriftOf`. */
export interface StartDriftOptions {
  /** This date is the UTC date of the check, in the form `YYYY-MM-DD`. */
  readonly today: string;
}

/** This function gives the UTC date of the day before a date, both in the form `YYYY-MM-DD`. */
const dayBefore = (date: string): string => new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * This function gives the decision of the drift check for one limits file, from the gate records of the app (CAP-132).
 *
 * - The function reads only the records of the case of the limits, against the limits of the same commit. A record of
 *   an older pin of the app does not count. Thus a new derivation does not start again before the app moves its pin.
 * - A day of records is past the limits when `START_DRIFT_SHARE` of its records with a read have a pass by main (`startPastOf`).
 * - The limits derive again when the `START_DRIFT_DAYS` latest days with a read are days in a row, and each is past the limits.
 *   Also, the latest day is today or the day before.
 * - Fewer than `START_DRIFT_DAYS` days with a read, or a latest day before the day before `today`, give no read. Then
 *   no gate of the app gave a record of these limits. Its pin of capacity can be older than the records (CAP-132).
 */
export const startDriftOf = (limits: StartLimits, file: string, records: readonly StartGateRecord[], options: StartDriftOptions): StartDrift => {
  const own = records.filter((each) => each.limits === file && each.gate.case === limits.case && each.gate.limitsCommit === limits.commit);
  const byDate = new Map<string, StartGateRecord[]>();
  for (const each of own) {
    const date = each.at.slice(0, 10);
    byDate.set(date, [...(byDate.get(date) ?? []), each]);
  }
  const days = [...byDate.entries()]
    .map(([date, found]): StartDriftDay => {
      const read = found.filter((each) => each.gate.uses.length > 0);
      const past = read.filter((each) => startPastOf(each).length > 0);
      return { date, reads: read.length, past: past.length, drift: read.length > 0 && past.length >= START_DRIFT_SHARE * read.length, runs: past.map((each) => each.url ?? each.at) };
    })
    .filter((day) => day.reads > 0)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const latest = days.slice(0, START_DRIFT_DAYS);
  const ignored = records.filter((each) => each.limits === file).length - own.length;
  const base = { limits: file, case: limits.case, commit: limits.commit, days, ignored };
  const keep = (reason: string): StartDrift => ({ ...base, outcome: "keep", derive: false, reason });
  const noRead = (reason: string): StartDrift => ({ ...base, outcome: "no-read", derive: false, reason: `${reason} ${noReadCauseOf(ignored, limits.commit)}` });
  if (latest.length < START_DRIFT_DAYS) return noRead(`The records of the limits have reads on ${latest.length} days, and the check needs ${START_DRIFT_DAYS}.`);
  const fresh = latest[0]!.date === options.today || latest[0]!.date === dayBefore(options.today);
  if (!fresh) return noRead(`The latest day with a read is ${latest[0]!.date}, before the day before ${options.today}.`);
  for (let index = 1; index < latest.length; index += 1) {
    if (latest[index]!.date !== dayBefore(latest[index - 1]!.date)) {
      return keep(`The days ${latest[index]!.date} and ${latest[index - 1]!.date} are not days in a row.`);
    }
  }
  const held = latest.filter((day) => !day.drift);
  if (held.length > 0) return keep(`Main holds the limits on ${held.map((day) => day.date).join(", ")}.`);
  return { ...base, outcome: "derive", derive: true, reason: `Main is past the limits on ${latest.map((day) => day.date).join(", ")}: the ${START_DRIFT_DAYS} latest days with a read.` };
};

/** This function gives the probable cause of a no read of the drift check, from the count of ignored records. */
const noReadCauseOf = (ignored: number, commit: string): string =>
  ignored > 0
    ? `${ignored} records are of the limits of another commit than ${commit.slice(0, 7)}: the gates of the app use older limits.`
    : "No gate of the app gave a record of these limits. Its pin of capacity can be older than the records, or its gate did not run.";

/** These words tell each outcome of the drift check in its summary. */
const DRIFT_WORDS: Readonly<Record<StartDriftOutcome, string>> = { derive: "derive again", keep: "keep", "no-read": "no read" };

/** This function gives the summary of a drift check, in Markdown. */
export const startDriftSummaryOf = (drift: StartDrift): string => {
  const lines = [
    `The limits ${escapeMarkdown(drift.limits)} of ${escapeMarkdown(drift.case)} at ${drift.commit.slice(0, 7)}: ${DRIFT_WORDS[drift.outcome]}. ${drift.reason}`,
    "",
  ];
  if (drift.days.length > 0) {
    lines.push("| Day | Records with a read | Past the limits | Past |", "| --- | --- | --- | --- |");
    for (const day of drift.days) lines.push(`| ${day.date} | ${day.reads} | ${day.past} | ${day.drift ? "yes" : "no"} |`);
    lines.push("");
  }
  if (drift.ignored > 0) lines.push(`The check ignored ${drift.ignored} records of the limits of another commit or case.`, "");
  return `${lines.join("\n")}\n`;
};

/** This function tells if a value is a start gate record. It examines the fields that the drift check reads. */
const isStartGateRecord = (value: unknown): value is StartGateRecord =>
  isRecord(value) &&
  value["format"] === START_GATE_RECORD_FORMAT &&
  ["limits", "event", "ref", "main", "at"].every((key) => typeof value[key] === "string") &&
  isRecord(value["gate"]) &&
  typeof value["gate"]["case"] === "string" &&
  typeof value["gate"]["limitsCommit"] === "string" &&
  Array.isArray(value["gate"]["uses"]);

/** The start gate records of a folder, and the problems of the files that are not records. */
export interface StartGateRecords {
  readonly records: readonly StartGateRecord[];
  readonly problems: readonly string[];
}

/** This function reads each file `START_GATE_RECORD_FILE` in a folder and in its subfolders. */
export const readStartGateRecords = (folder: string): StartGateRecords => {
  const records: StartGateRecord[] = [];
  const problems: string[] = [];
  for (const path of readdirSync(folder, { recursive: true, encoding: "utf8" })) {
    if (basename(path) !== START_GATE_RECORD_FILE) continue;
    try {
      const value: unknown = JSON.parse(readFileSync(join(folder, path), "utf8"));
      if (isStartGateRecord(value)) records.push(value);
      else problems.push(`${path}: The file is not a record of the format ${START_GATE_RECORD_FORMAT}.`);
    } catch (error: unknown) {
      problems.push(`${path}: ${errorMessage(error)}`);
    }
  }
  return { records, problems };
};

/** A start growth is the growth of the median of one measure at one point, from the limits of an earlier file to new limits. */
export interface StartGrowth {
  readonly point: string;
  readonly measure: string;
  readonly unit: string;
  readonly earlier: number;
  readonly now: number;
  /** This share is `now / earlier - 1`. */
  readonly growth: number;
  /** This flag tells that the growth is above `START_GROWTH_BUDGET`. Then the new limits need the yes of the app. */
  readonly over: boolean;
}

/**
 * This function gives the growth of the median of each measure at each point from earlier limits to new limits. The median
 * is the median of the runs of the derivation. A point or a measure that is not in the two files gives no growth.
 */
export const startGrowthOf = (earlier: StartLimits, limits: StartLimits): readonly StartGrowth[] =>
  limits.points.flatMap((point) => {
    const old = earlier.points.find((each) => each.id === point.id);
    if (old === undefined) return [];
    return Object.entries(point.derivations).flatMap(([measure, derivation]): StartGrowth[] => {
      const before = old.derivations[measure];
      if (before === undefined || before.values.length === 0 || derivation.values.length === 0 || before.unit !== derivation.unit) return [];
      const was = median(before.values);
      if (!(was > 0)) return [];
      const now = median(derivation.values);
      const growth = now / was - 1;
      return [{ point: point.id, measure, unit: derivation.unit, earlier: was, now, growth, over: growth > START_GROWTH_BUDGET }];
    });
  });

/** This function gives the table of the growths of new limits, in Markdown. */
export const startGrowthSummaryOf = (growths: readonly StartGrowth[]): string => {
  const over = growths.filter((each) => each.over);
  const lines = [
    over.length === 0
      ? `Each median grew by ${START_GROWTH_BUDGET * 100} % or less since the earlier limits.`
      : `${over.length} medians grew by more than ${START_GROWTH_BUDGET * 100} % since the earlier limits: the new limits need the yes of the app.`,
    "",
    "| Point | Measure | Earlier median | New median | Growth |",
    "| --- | --- | --- | --- | --- |",
    ...growths.map((each) => `| \`${each.point}\` | \`${each.measure}\` | ${each.earlier} ${each.unit} | ${each.now} ${each.unit} | ${(each.growth * 100).toFixed(1)} %${each.over ? " (above the budget)" : ""} |`),
  ];
  return `${lines.join("\n")}\n`;
};

/**
 * This function gives the JSON value of a plan file with the commit `commit` in each arm of the case `id`. A new derivation
 * of the limits measures each arm at the new commit of the app: the arm of the limits and its A/A copy.
 * It throws an `Error` when the plan has no case `id` or the case has no arms.
 */
export const withStartCommit = (plan: unknown, id: string, commit: string): unknown => {
  if (!isRecord(plan) || !Array.isArray(plan["cases"])) throw new Error("The plan has no list of cases.");
  let found = false;
  const cases = plan["cases"].map((each: unknown) => {
    if (!isRecord(each) || each["id"] !== id) return each;
    if (!Array.isArray(each["arms"]) || each["arms"].length === 0) throw new Error(`The case "${id}" has no arms.`);
    found = true;
    return { ...each, arms: each["arms"].map((arm: unknown) => (isRecord(arm) ? { ...arm, commit } : arm)) };
  });
  if (!found) throw new Error(`The plan has no case "${id}".`);
  return { ...plan, cases };
};
