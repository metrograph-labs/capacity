/**
 * The prediction of a knee. A person writes it into the law set of a plan before the first run of the plan. The fit compares the knee
 * of the law with it, and tells if the runs refute it. A refuted prediction is a result, not a problem of the fit.
 */
import type { Knee, OpenRange } from "@mark1russell7/capacity";
import { isRecord } from "@mark1russell7/optional/read";

/**
 * A knee prediction is an interval on the variable of a law set, in the unit of the variable. The writer expects the knee in it. An
 * interval past the last case of the plan predicts that the law has no knee in its range.
 */
export interface KneePrediction {
  readonly low: number;
  readonly high: number;
  /** This text tells the reason of the interval, and the read that proves it wrong. */
  readonly why: string;
}

/** The names of the fields of a prediction. */
const PREDICTION_FIELDS: readonly string[] = ["low", "high", "why"];

/** This function gives each problem of a prediction as a text, or an empty list. */
export const predictionProblems = (value: unknown): readonly string[] => {
  if (!isRecord(value)) return ["The prediction is not a record."];
  const { low, high, why } = value;
  const problems = Object.keys(value).filter((name) => !PREDICTION_FIELDS.includes(name)).map((name) => `The prediction has no field "${name}".`);
  if (!(typeof low === "number" && typeof high === "number" && Number.isFinite(high) && low > 0 && low < high)) problems.push("The prediction is not an interval of two numbers above 0, the low end first.");
  if (typeof why !== "string" || why.trim() === "") problems.push("The prediction has no reason in the field why.");
  return problems;
};

/** The comparison of a prediction with the knee of a law. */
export interface PredictionRead {
  /** This value is true when the interval of the runs and the interval of the prediction have no common load. */
  readonly refuted: boolean;
  /** This interval holds the knee by the runs. A null end is past the end of the search. */
  readonly seen: OpenRange;
}

/**
 * This function compares a prediction with the knee of a law. The interval of the knee is the read of the runs. A law with no knee in the
 * search puts the high end past the end of the search. Its low end is the low end of the replicates, or the end of the search. The runs refute the prediction when the two intervals have no common load.
 */
export const readPrediction = ({ low, high }: KneePrediction, { knee, search }: Pick<Knee, "knee" | "search">): PredictionRead => {
  const seen: OpenRange = { low: knee.interval.low ?? knee.value ?? search.high, high: knee.value === null ? null : knee.interval.high };
  return { refuted: high <= (seen.low ?? search.high) || (seen.high !== null && low > seen.high), seen };
};
