import { err, ok, type Result } from "@mark1russell7/optional";
import { gateOf, type Gate, type GateCaseOutcome, type LimitOutcome } from "@mark1russell7/rigor-bench";
import { binomialTest, holm, partialConjunction } from "@mark1russell7/rigor-statistics";
import { DEFAULT_LEVEL, type Law, type LawProblem } from "./law.ts";
import { lawValue, type LoadPoint, type Range, type ValueOptions } from "./value.ts";

/** This level is the level of the family of tests of a gate. It is the chance of one false block or more in one run of the gate. */
export const GATE_ALPHA = 0.01;

/**
 * This count is the jobs that each must show the same side before the gate blocks. One job on a slow runner
 * cannot block alone. It is the default of `jobs` of `notSlowerVerdict` of `@mark1russell7/rigor-bench`.
 */
export const GATE_JOBS = 2;

/** The side of a measured value against the run range of its law. */
export type ReadSide = "within" | "high" | "low";

/** A law read tells where one measured value falls against the run range of its law at one load point. */
export interface LawRead {
  readonly value: number;
  /** This range is the range `run` of `lawValue`: where one measured run falls. */
  readonly run: Range;
  readonly side: ReadSide;
}

const problem = (code: LawProblem["code"], path: string, message: string): LawProblem => ({ code, path, message });

/**
 * This function tells where one measured value falls against the run range of a law at a load point. The range is
 * the range `run` of `lawValue`. A value above the range is `high`, and a value below it is `low`.
 *
 * The function gives a problem for a point outside the range of a variable, because there the law has no value to
 * compare. It also gives each problem of `lawValue`, and a problem for a value that is not finite.
 */
export const lawRead = (law: Law, point: LoadPoint, value: number, options: ValueOptions = {}): Result<LawRead, LawProblem> => {
  if (!Number.isFinite(value)) return err(problem("value", "value", `The measured value ${value} is not finite.`));
  const found = lawValue(law, point, options);
  if (found.tag === "err") return found;
  const [outside] = found.value.outside;
  if (outside !== undefined) {
    const variable = law.variables.find((each) => each.id === outside);
    const range = variable === undefined ? "" : ` from ${variable.min} to ${variable.max}`;
    return err(problem("point", outside, `The point is outside the range of the variable "${outside}"${range}. The law has no value there to compare.`));
  }
  const { run } = found.value;
  return ok({ value, run, side: value > run.high ? "high" : value < run.low ? "low" : "within" });
};

/** A gate read is one measured value of one job at one load point. */
export interface GateRead {
  readonly point: LoadPoint;
  readonly value: number;
}

/**
 * A gate job is the reads of one job for one law. A job with a reason in `noRead` gives no read, for example a job with a
 * noise floor over its limit. The caller gives only the reads in the conditions of the law.
 */
export interface GateJob {
  /** This name is the name of the job, for example the address of its CI run and its start. */
  readonly job: string;
  readonly reads: readonly GateRead[];
  readonly noRead?: string;
  /** These texts tell each read that the caller left out, for example a point that the law leaves out. The counts do not use them. */
  readonly unread?: readonly string[];
}

/** A gate case is one law and the jobs that measured its subject in its conditions. */
export interface GateCase {
  readonly law: Law;
  readonly jobs: readonly GateJob[];
  /** This count is the reads of the law in a new job, for example the points of the plan that the law reads. It gives `LawGateCase.more`. */
  readonly again?: number;
}

/** These options set the run range (its level and its spread), the level of the family of tests and the jobs of a side. */
export interface LawGateOptions extends ValueOptions {
  /** This level is the level of the family of tests. The default is `GATE_ALPHA`. */
  readonly alpha?: number;
  /** This count is the jobs that each must show a side. The default is `GATE_JOBS`. */
  readonly jobs?: number;
  /**
   * This count is the laws of the family of tests. Each law gives two tests. A case that this look does not test adds two
   * tests with a p of 1. The default is the count of cases. It cannot be less than the count of cases.
   */
  readonly family?: number;
  /**
   * These cases are the outcomes of the earlier looks of the same gate. A case with an outcome other than "cannot decide"
   * keeps it, and this look does not test it. Give the same family to each look.
   */
  readonly decided?: readonly LawGateCase[];
}

/** A job count tells the reads of one job for one law, and the p of the count of each side. */
export interface JobCount {
  readonly job: string;
  /** This count is the reads in the range of the law. */
  readonly reads: number;
  readonly high: number;
  readonly low: number;
  /** This p is the p of the binomial test of the count `high`, with the chance of one side under the claim. */
  readonly pHigh: number;
  readonly pLow: number;
  /** These texts tell each read that the caller left out (`GateJob.unread`), and each read that the law cannot compare. */
  readonly unread: readonly string[];
}

/** A side test is the test of one side of one law over the jobs, after the Holm correction of the family. */
export interface SideTest {
  readonly side: "high" | "low";
  /** This p is the p of the claim "`jobs` jobs or more show this side" (`partialConjunction`). */
  readonly p: number;
  /** This p is the p after the Holm correction of the family. */
  readonly adjusted: number;
  readonly reject: boolean;
}

/** A job with no read tells the job and the reason. */
export interface NoReadJob {
  readonly job: string;
  readonly reason: string;
}

/** A law gate case is the outcome of one law, with the counts of each job and the test of each side. */
export interface LawGateCase extends GateCaseOutcome {
  /** This name is the id of the law. */
  readonly case: string;
  readonly outcome: LimitOutcome;
  /** This text tells the reason of the outcome, in one sentence. */
  readonly reason: string;
  readonly jobs: readonly JobCount[];
  readonly noRead: readonly NoReadJob[];
  /** These tests are the two sides, or an empty list for a case with too few jobs. */
  readonly sides: readonly SideTest[];
  /**
   * This count is the least count of new jobs with which the case can decide, each with `GateCase.again` reads. Only a
   * case that cannot decide has it. A case with no `again`, or with no count up to `MAX_MORE_JOBS`, does not have it.
   */
  readonly more?: number;
}

/** This count is the most new jobs of one case that `lawGate` examines for `LawGateCase.more`. */
export const MAX_MORE_JOBS = 16;

/** A law gate is the gate of `@mark1russell7/rigor-bench` over the laws, with the facts that it uses. */
export interface LawGate extends Gate {
  readonly level: number;
  readonly alpha: number;
  /** This count is the jobs that each must show a side. */
  readonly need: number;
  /** This chance is the chance of one side for one read of a job that agrees with its law: `(1 - level) / 2`. */
  readonly share: number;
  /** This count is the laws of the family of tests (`LawGateOptions.family`). */
  readonly family: number;
  readonly cases: readonly LawGateCase[];
}

/** This function gives the text of a number with at most 3 significant digits. */
const short = (value: number): string => (Number.isInteger(value) ? String(value) : value.toPrecision(3));

/** This function gives the counts of one job for one law, or the reason that the job gives no read. */
const countOf = (law: Law, job: GateJob, range: ValueOptions, share: number): JobCount | NoReadJob => {
  if (job.noRead !== undefined) return { job: job.job, reason: job.noRead };
  let high = 0;
  let low = 0;
  let reads = 0;
  const unread: string[] = [...(job.unread ?? [])];
  for (const each of job.reads) {
    const found = lawRead(law, each.point, each.value, range);
    if (found.tag === "err") {
      unread.push(`${JSON.stringify(each.point)}: ${found.error.message}`);
      continue;
    }
    reads += 1;
    if (found.value.side === "high") high += 1;
    if (found.value.side === "low") low += 1;
  }
  if (reads === 0) return { job: job.job, reason: `The job has no read in the range of the law. ${unread[0] ?? "The job has no read."}` };
  return { job: job.job, reads, high, low, pHigh: binomialTest(high, reads, share, "greater"), pLow: binomialTest(low, reads, share, "greater"), unread };
};

/** The counts of one case before the family test. */
interface Counted {
  readonly law: Law;
  readonly jobs: readonly JobCount[];
  readonly noRead: readonly NoReadJob[];
  readonly again: number | undefined;
}

/** This function gives the best p of a side: the p with each read of each job on that side. */
const bestOf = (reads: readonly number[], share: number, need: number): number =>
  partialConjunction(
    reads.map((count) => binomialTest(count, count, share, "greater")),
    need,
  );

/**
 * This function gives the least count of new jobs with which a case can decide. Each new job gives `again` reads.
 * The case has jobs with `reads` reads. To decide, it needs `need` jobs or more, and a best p of `bound` or less.
 * The function gives nothing when no count up to `MAX_MORE_JOBS` can decide.
 */
const moreOf = (reads: readonly number[], again: number, share: number, need: number, bound: number): number | undefined => {
  if (!Number.isInteger(again) || again < 1) return undefined;
  for (let more = 1; more <= MAX_MORE_JOBS; more += 1) {
    const all = [...reads, ...Array.from({ length: more }, () => again)];
    if (all.length >= need && bestOf(all, share, need) <= bound) return more;
  }
  return undefined;
};

/**
 * This function gives the gate of some laws. For each law, it tells if the measured values of the jobs stay in the run
 * range of the law. It is the rule of a gate of the laws of a subject, for example on a pull request.
 *
 * - **A read:** each value of a job falls `within`, `high` or `low` against the run range of its law (`lawRead`).
 *   A read of a job that agrees with its law falls on one side with a chance of `share`, `(1 - level) / 2`, or less.
 *   With the spread `load`, this chance holds at each load, not only in the mean over the loads of the law.
 * - **A job:** for each side, the binomial test of the count of reads on that side gives the p of the job.
 *   A job with `noRead`, or with no read in the range of the law, gives no read.
 * - **A side:** `partialConjunction` joins the p of the jobs for the claim "`jobs` jobs or more show this side". Thus one
 *   job on an odd runner cannot block alone. The claim has no condition on how the reads of one job depend on each other.
 * - **The family:** `holm` corrects the tests of the two sides of each law at the level `alpha`. The family has two tests
 *   for each of `family` laws. A rejected side makes the case `beyond`. A low side is a block too: the law is no longer
 *   the law of the subject, and a new fit must replace it.
 * - **No read:** a case with fewer than `jobs` jobs that read is `cannot decide`. So is a case with too few reads to reject
 *   a side at the first step of Holm, with each read on that side. These cases are not tested: each has a p of 1.
 *   The gate of `@mark1russell7/rigor-bench` (`gateOf`) joins the cases. A gate with no case, or with a case that cannot
 *   decide and no block, is "no read". It does not pass.
 * - **More jobs:** a case that cannot decide has `more` when its `again` gives the reads of a new job. It is the least count
 *   of new jobs with which the case can decide.
 * - **Looks:** the option `decided` gives the outcomes of the earlier looks, for example before the new jobs. Each look
 *   tests only the cases that no earlier look decided, with one family for all looks. A case without power at a look is
 *   not tested at that look. Thus each case is tested at one look at most. The count a(t) is the tests of look t with a law
 *   that holds, and A is the sum over all looks. Look t gives a false block with a chance of `alpha` × a(t) / A or less. The sum is
 *   `alpha` or less.
 *
 * The function throws a `RangeError` for a level, an alpha or a count of jobs that is not valid.
 */
export const lawGate = (cases: readonly GateCase[], options: LawGateOptions = {}): LawGate => {
  const level = options.level ?? DEFAULT_LEVEL;
  const alpha = options.alpha ?? GATE_ALPHA;
  const need = options.jobs ?? GATE_JOBS;
  if (!(level > 0 && level < 1)) throw new RangeError(`The level ${level} is not between 0 and 1.`);
  if (!(alpha > 0 && alpha < 1)) throw new RangeError(`The alpha ${alpha} is not between 0 and 1.`);
  if (!Number.isInteger(need) || need < 1) throw new RangeError(`The count of jobs ${need} is not a whole number above 0.`);
  const share = (1 - level) / 2;
  const family = options.family ?? cases.length;
  if (!Number.isInteger(family) || family < cases.length) throw new RangeError(`The family ${family} is not a whole number of ${cases.length} cases or more.`);
  const tests = family * 2;
  const bound = alpha / tests;
  const decided = new Map((options.decided ?? []).filter((each) => each.outcome !== "cannot decide").map((each) => [each.case, each]));

  const counted: Counted[] = cases.map(({ law, jobs, again }) => {
    const found = jobs.map((job) => countOf(law, job, { level, ...(options.spread === undefined ? {} : { spread: options.spread }) }, share));
    return { law, jobs: found.filter((each): each is JobCount => "reads" in each), noRead: found.filter((each): each is NoReadJob => "reason" in each), again };
  });
  // A case of this look has enough jobs, and a best p at the first step of Holm or below. The best p depends only on the
  // count of reads, not on their sides, thus this choice does not change the level of a test. Each other case has a p of 1.
  const powered = (each: Counted): boolean => !decided.has(each.law.id) && each.jobs.length >= need && bestOf(each.jobs.map((job) => job.reads), share, need) <= bound;
  const tested = counted.filter(powered);
  const pOf = (jobs: readonly JobCount[], side: "high" | "low"): number => partialConjunction(jobs.map((job) => (side === "high" ? job.pHigh : job.pLow)), need);
  const corrected = holm(
    [...tested.flatMap((each) => [pOf(each.jobs, "high"), pOf(each.jobs, "low")]), ...Array.from({ length: tests - tested.length * 2 }, () => 1)],
    alpha,
  );

  let next = 0;
  const outcomes: LawGateCase[] = counted.map((each) => {
    const { law, jobs, noRead, again } = each;
    const earlier = decided.get(law.id);
    if (earlier !== undefined) return earlier;
    const base = { case: law.id, jobs, noRead };
    if (!powered(each)) {
      const more = again === undefined ? undefined : moreOf(jobs.map((job) => job.reads), again, share, need, bound);
      const extra = more === undefined ? {} : { more };
      if (jobs.length < need) {
        const reason = `${jobs.length} jobs read the law. The gate needs ${need} jobs or more.${noRead.length > 0 ? ` ${noRead[0]!.reason}` : ""}`;
        return { ...base, outcome: "cannot decide", reason, sides: [], ...extra };
      }
      const best = bestOf(jobs.map((job) => job.reads), share, need);
      const reason = `The reads are too few to reject a side: with each read on one side, the p is ${short(best)}, above ${short(bound)}.`;
      return { ...base, outcome: "cannot decide", reason, sides: [], ...extra };
    }
    const sides: SideTest[] = (["high", "low"] as const).map((side) => {
      const test = corrected[next];
      next += 1;
      return { side, p: test?.p ?? 1, adjusted: test?.adjusted ?? 1, reject: test?.reject ?? false };
    });
    const reads = jobs.reduce((sum, job) => sum + job.reads, 0);
    const high = jobs.reduce((sum, job) => sum + job.high, 0);
    const low = jobs.reduce((sum, job) => sum + job.low, 0);
    const counts = `${high} of ${reads} reads in ${jobs.length} jobs are above the run range and ${low} are below`;
    const rejected = sides.find((side) => side.reject);
    if (rejected !== undefined) {
      const what = rejected.side === "high" ? "The measure is above its law" : "The measure is below its law: the law is out of date, and a new fit must replace it";
      return { ...base, outcome: "beyond", reason: `${what}. ${counts}. The adjusted p is ${short(rejected.adjusted)}, below ${alpha}.`, sides };
    }
    return { ...base, outcome: "within", reason: `${counts}, as the chance ${short(share)} of each side gives.`, sides };
  });
  return { ...gateOf(outcomes), level, alpha, need, share, family, cases: outcomes };
};

/** This count is the most reads in one job that `gateReadsFor` examines. */
const MAX_GATE_READS = 64;

/**
 * This function gives the least count of reads in each job with which `lawGate` can decide a case. Let each job have r
 * reads, each on one side. The count is the least r for which `jobs` jobs give a p of `alpha / (2 × laws)` or less. This
 * bound is the first step of Holm when each of `laws` laws is a case of the gate.
 *
 * A job with fewer reads cannot reject a side, also when each of its reads is on that side. Thus a plan of a gate must
 * give each job this count of points that each law reads. More jobs do not correct too few reads in each job.
 *
 * The function throws a `RangeError` in three cases. The first is `jobs` or `laws` that is not a whole number above 0.
 * The second is `jobs` below the count of jobs of a side. The third is no count up to 64 reads that can decide.
 */
export const gateReadsFor = (jobs: number, laws: number, options: LawGateOptions = {}): number => {
  const level = options.level ?? DEFAULT_LEVEL;
  const alpha = options.alpha ?? GATE_ALPHA;
  const need = options.jobs ?? GATE_JOBS;
  if (!(level > 0 && level < 1)) throw new RangeError(`The level ${level} is not between 0 and 1.`);
  if (!(alpha > 0 && alpha < 1)) throw new RangeError(`The alpha ${alpha} is not between 0 and 1.`);
  if (!Number.isInteger(need) || need < 1) throw new RangeError(`The count of jobs ${need} is not a whole number above 0.`);
  if (!Number.isInteger(laws) || laws < 1) throw new RangeError(`The count of laws ${laws} is not a whole number above 0.`);
  if (!Number.isInteger(jobs) || jobs < need) throw new RangeError(`The count of jobs ${jobs} is not a whole number of ${need} or more.`);
  const share = (1 - level) / 2;
  for (let reads = 1; reads <= MAX_GATE_READS; reads += 1) {
    if (bestOf(Array.from({ length: jobs }, () => reads), share, need) <= alpha / (2 * laws)) return reads;
  }
  throw new RangeError(`At ${jobs} jobs and ${laws} laws, ${MAX_GATE_READS} reads in each job cannot decide a case.`);
};
