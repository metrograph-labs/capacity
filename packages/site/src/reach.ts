/**
 * The reach files of the package capacity as text for the page: at which amount of a variable does a law pass a limit?
 * For example, at which count of events does a full fold of alerts pass 60 minutes? This module has no browser code. The
 * lab writes the answers of a reach file from its laws, and the page reads only the file.
 */
import { amountText } from "./curves.ts";

/** A reach question names a law of the plan and the amount that the law passes. */
export interface ReachQuestion {
  readonly id: string;
  readonly title: string;
  readonly amount: { readonly value: number; readonly unit: string };
}

/** A reach answer is the reach of one question on one CPU model, in the unit of the variable. Null is past the end of the search. */
export interface ReachAnswer {
  readonly question: string;
  readonly law: string;
  readonly cpu: string;
  readonly reach: number | null;
  readonly low: number | null;
  readonly high: number | null;
  /** This amount is the end of the runs of the law. */
  readonly end: number;
  readonly extrapolated: boolean;
}

/** A reach need names an amount of the variable. Its answer is the value of a law there. */
export interface ReachNeed {
  readonly id: string;
  readonly title: string;
  readonly at: { readonly value: number; readonly unit: string };
}

/** A reach amount is the value of one need on one CPU model, in the unit of the law. */
export interface ReachAmount {
  readonly need: string;
  readonly cpu: string;
  readonly value: number;
  readonly low: number;
  readonly high: number;
  readonly unit: string;
  readonly extrapolated: boolean;
}

/** A reach file is the part of a file `limits/*.reach.json` that the page reads. */
export interface ReachFile {
  readonly id: string;
  readonly title: string;
  /** This id is the folder of the laws, `<subject>/<plan>`. */
  readonly plan: string;
  readonly variable: { readonly id: string; readonly unit: string };
  /** This amount is the end of the search. */
  readonly to: number;
  readonly questions: readonly ReachQuestion[];
  readonly answers: readonly ReachAnswer[];
  readonly needs?: readonly ReachNeed[];
  readonly amounts?: readonly ReachAmount[];
}

/** The state of a row: an answer in the range of the runs, a forecast past them, or no law. */
export type ReachState = "measured" | "forecast" | "none";

/** A reach row is one question on one CPU model as text. */
export interface ReachRow {
  readonly question: string;
  readonly title: string;
  /** This text is the limit, for example "60 min". For a need, it is the amount of the variable. */
  readonly limit: string;
  readonly state: ReachState;
  /** This text is the amount of the variable where the law passes the limit, or the value of a need. With no law, it is the reason. */
  readonly reach: string;
  /** This text is the interval and the end of the runs. A row with no law has none. */
  readonly note: string;
}

/**
 * This function gives the rows of a reach file on one CPU model: its questions in order, then its needs. A question with no answer
 * gives one row with the state `none`. It is no answer of 0, and it is no promise that the law holds the limit.
 */
export const reachRows = (file: ReachFile, cpu: string): readonly ReachRow[] => {
  const text = (value: number): string => amountText(value, file.variable.unit);
  const past = `more than ${text(file.to)}`;
  const plan = file.plan.split("/").at(-1)!;
  const noLaw = file.answers.length === 0 ? `No law yet. The plan ${plan} of the lab has no runs.` : "No law on this CPU model yet.";
  const needs = (file.needs ?? []).flatMap((need): readonly ReachRow[] => {
    const head = { question: need.id, title: need.title, limit: `At ${text(need.at.value)}` };
    const amounts = (file.amounts ?? []).filter((each) => each.need === need.id && each.cpu === cpu);
    if (amounts.length === 0) return [{ ...head, state: "none", reach: noLaw, note: "" }];
    return amounts.map((each): ReachRow => {
      const interval = `The interval is ${amountText(each.low, each.unit)} to ${amountText(each.high, each.unit)}.`;
      return { ...head, state: each.extrapolated ? "forecast" : "measured", reach: amountText(each.value, each.unit), note: each.extrapolated ? `${interval} The amount is out of the range of the runs, thus this is a forecast.` : interval };
    });
  });
  const questions = file.questions.flatMap((question): readonly ReachRow[] => {
    const head = { question: question.id, title: question.title, limit: amountText(question.amount.value, question.amount.unit) };
    const answers = file.answers.filter((each) => each.question === question.id && each.cpu === cpu);
    if (answers.length === 0) return [{ ...head, state: "none", reach: noLaw, note: "" }];
    return answers.map((answer): ReachRow => {
      const interval = `The interval is ${answer.low === null ? past : text(answer.low)} to ${answer.high === null ? past : text(answer.high)}.`;
      // The amount can be in the range of the runs, and the high end of its interval past them. A null end is past the search, thus past the runs too.
      const open = answer.high === null || answer.high > answer.end ? " The high end of the interval is past the runs, thus that end is a forecast." : "";
      const end = answer.extrapolated ? ` The runs end at ${text(answer.end)}, thus this is a forecast.` : ` The runs go up to ${text(answer.end)}.${open}`;
      return { ...head, state: answer.extrapolated ? "forecast" : "measured", reach: answer.reach === null ? past : text(answer.reach), note: interval + end };
    });
  });
  return [...questions, ...needs];
};
