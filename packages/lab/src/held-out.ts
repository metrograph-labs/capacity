/**
 * The check of a law against a job that its fit did not use (CAP-22). A law file keeps the points of its fit, each with its job. Thus the
 * check needs no new Lab run. It leaves out one job and fits the form of the law to the other jobs. Then it reads the job against that fit.
 */
import { DEFAULT_LEVEL, lawValue, type Law } from "@mark1russell7/capacity";
import { err, ok, type Result } from "@mark1russell7/optional";
import { binomialTest } from "@mark1russell7/rigor-statistics";
import { escapeMarkdown } from "@mark1russell7/text";
import { refitLaw, type RefitOptions } from "./refit.ts";

/** This number is the default count of the bootstrap runs of each fit. The check does one fit for each job. */
export const HELD_OUT_RUNS = 200;

/** One job that a fit left out, with the count of its points in the range of one more measured value. */
export interface HeldOutJob {
  /** This text is `<run>/<job>`: the index of the run in the evidence of the law, and the start time of the job. */
  readonly job: string;
  readonly points: number;
  readonly inside: number;
}

/** The check of a law against each of its jobs, one job at a time. */
export interface HeldOutJobs {
  readonly law: string;
  readonly level: number;
  readonly jobs: readonly HeldOutJob[];
  readonly points: number;
  /** This number is the count of the points in their range. */
  readonly inside: number;
  /** This number is the chance of this count or a smaller one, when each point is in its range with the chance `level`. */
  readonly p: number;
  /** This flag is false when `p` is below `1 - level`. Then the law does not predict a job that it did not see. */
  readonly holds: boolean;
}

/**
 * This function reads each job of a law against a fit of the other jobs. The fit keeps the form of the law. A point is inside when it is
 * in the range of one more measured value (`run` of `lawValue`). The points of one job move together, thus the check is on the strict side.
 *
 * The function gives an error for a law with no points. A law also needs 6 jobs or more, because each fit needs 5.
 */
export const heldOutJobs = (law: Law, options: RefitOptions = {}): Result<HeldOutJobs, string> => {
  const jobOf = (point: { readonly run: number; readonly job: string }): string => `${point.run}/${point.job}`;
  const { bounds = [], points = [], ...bare } = law;
  const jobs: HeldOutJob[] = [];
  for (const [job, own] of Map.groupBy(points, jobOf)) {
    const others = bounds.filter((point) => jobOf(point) !== job);
    const fitted = refitLaw({ ...bare, points: points.filter((point) => jobOf(point) !== job), ...(others.length === 0 ? {} : { bounds: others }) }, [law.form.id], { runs: HELD_OUT_RUNS, ...options });
    if (fitted.tag === "err") return err(`Without the job ${job}: ${fitted.error}`);
    let inside = 0;
    for (const point of own) {
      const read = lawValue(fitted.value.law, point.load);
      if (read.tag === "err") return err(`Without the job ${job}: ${read.error.message}`);
      if (point.value >= read.value.run.low && point.value <= read.value.run.high) inside += 1;
    }
    jobs.push({ job, points: own.length, inside });
  }
  if (jobs.length === 0) return err(`The law ${law.id} has no points. Only a Lab run gives them.`);
  const inside = jobs.reduce((sum, each) => sum + each.inside, 0);
  const p = binomialTest(inside, points.length, DEFAULT_LEVEL, "less");
  return ok({ law: law.id, level: DEFAULT_LEVEL, jobs, points: points.length, inside, p, holds: p >= 1 - DEFAULT_LEVEL });
};

/** This function gives the summary of the check of each law as Markdown. A law with no check gives its cause. */
export const heldOutSummaryOf = (laws: readonly Law[], options: RefitOptions = {}): string => {
  const lines = [
    "### The laws against a job that they did not see",
    "",
    `Each fit leaves out one job. A law holds when the share ${DEFAULT_LEVEL} of the points of the jobs is in the range of one more measured value, by a binomial test.`,
    "",
    "| Law | Jobs | Points in the range | Verdict |",
    "| --- | --- | --- | --- |",
  ];
  for (const law of laws) {
    const check = heldOutJobs(law, options);
    const cells =
      check.tag === "err"
        ? ["", "", `no read: ${check.error}`]
        : [String(check.value.jobs.length), `${check.value.inside} of ${check.value.points}`, check.value.holds ? "holds" : `does not hold (p ${check.value.p.toPrecision(2)})`];
    lines.push(`| ${[law.id, ...cells].map((cell) => escapeMarkdown(cell)).join(" | ")} |`);
  }
  return `${lines.join("\n")}\n`;
};
