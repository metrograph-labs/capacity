import { limitUses, type LimitUse } from "@mark1russell7/capacity";
import { quantity, valueIn, type Quantity } from "@mark1russell7/quantity";
import { pooledLimitVerdict, type JobRecords, type LimitOutcome, type PairedTime, type PooledLimitVerdict } from "@mark1russell7/rigor-bench";
import { canonicalJson } from "@mark1russell7/rigor-generators";
import { median } from "@mark1russell7/rigor-statistics";
import { errorMessage, escapeMarkdown } from "@mark1russell7/text";
import { withArmCommit, type Plan } from "./plan.ts";
import { startRecordProblems, type StartReading, type StartRecord } from "./start-measure.ts";
import { START_LIMIT_MEASURES, START_LIMIT_RUNS, startCaseOf, startLimitRunOf, startValueOf, type StartLimitMeasure, type StartLimitRun, type StartLimits } from "./start-limits.ts";
import type { LawJob } from "./manifest.ts";

/**
 * This id is the arm of the base in the case of a start gate. Each job of the gate starts the head of a pull request in
 * the arm of the limits. The same job starts the base of the pull request in this arm (CAP-105).
 */
export const START_BASE_ARM = "base";

/**
 * These limits are the paired claims of a start gate, by the id of the measure. Each limit is the largest ratio of the head
 * to its base at each point, over the rounds of all runs. `pooledLimitVerdict` of `@mark1russell7/rigor-bench` decides it,
 * with the A/A pairs of the head as its noise.
 *
 * - `start.live` has the limit 1.02. In 30 A/A runs at alerts `4615e74`, the SD of the ratio of two equal builds is 0.4 to
 *   0.6 %. In 1000 draws of 5 of these runs, the claim is `within` at 1.02 in each draw. At 1.01 it is `within` in 54 %.
 * - `start.peak`, `start.readiness`, `start.longest` and `watch.longest` have no claim. Their SD is 6 to 10 %, and 5 runs cannot decide a ratio of 1.1.
 */
export const START_PAIRED_LIMITS: Readonly<Record<string, number>> = { "start.live": 1.02 };

/**
 * This level is the confidence of each paired claim over all looks of the gate. Its error budget is `1 - START_PAIRED_LEVEL`.
 *
 * Each look gets an equal share of the budget (CAP-145). Thus a gate of two looks gives a false verdict as seldom as a gate
 * of one look. A replay used the records of 24 start gates of alerts from 2026-12-31 to 2027-01-01, each with 5 runs:
 *
 * - One look at 0.95 cannot decide 4 of the 24 gates, each from the case `routes-40000`.
 * - The first of two looks at 0.975 cannot decide 7 gates. With the runs of another gate as the second look, 153 of 161
 *   pairs pass. Thus 1.4 % of the gates end with no read, not 17 %. No pair gives a block.
 * - The shares 0.04 and 0.01 start fewer second looks, 4 of 24, and 3.1 % of the gates end with no read.
 */
export const START_PAIRED_LEVEL = 0.95;

/**
 * A head blocks on a measure when it passes a ceiling of the measure in this count of runs or more (CAP-119, CAP-141).
 *
 * The limits are the worst value of 10 to 15 runs plus the spread. Thus one slow runner of 5 passes a ceiling
 * often. In 200 draws of the law of the watch block at 10 limit runs, one run over a ceiling blocked 19 equal heads.
 * Alerts PR 769 blocked two times so, on a runner with a cold start of 15 s, and its pairs showed no change.
 *
 * The rule was 2 runs until CAP-141. Alerts had 20 failed tail gates from 11-29 to 12-03. The rule of 3 runs removes
 * their 10 blocks of pull requests, and the 3 blocks of main on `start.live` stay. The tests of CAP-112 have 400 draws
 * of equal heads. The rule of 3 runs or `START_ONE_RUN_USE` blocks 3 of them. The rule of 2 runs blocked 5.
 */
export const START_BLOCK_RUNS = 3;

/**
 * A head blocks on a budget of a measure when it passes the budget in this count of runs or more (CAP-131).
 * The app sets its budget, and a pass of it is a cost of the app. Thus a budget keeps the rule of 2 runs.
 */
export const START_BUDGET_BLOCK_RUNS = 2;

/**
 * A head blocks on a measure when one run passes a ceiling of the measure with this use or more (CAP-119).
 *
 * In 200 draws at 10 limit runs, the rule of 2 runs or this use blocks 3 equal heads. It blocks 99 of 100 heads
 * with 10 times the block in a sixth of their readings. With 2 runs alone, it blocked 84 of 100.
 * The rule of 3 runs or this use blocks 97 of 100 such heads in the draws of the tests (CAP-141).
 * With 3 runs alone, it blocked 59 of 100. Thus this use stays with the rule of 3 runs.
 */
export const START_ONE_RUN_USE = 2;

/**
 * This share is the use of the room of a ceiling at which the gate gives the finding `near` (CAP-141). The room is
 * the distance from the median of the runs of the limits to the ceiling. The finding does not block.
 *
 * A share of the ceiling cannot tell it. The median of `start.live` uses 0.990 to 0.998 of its ceiling at the
 * derivation, because its spread is small. Thus a rule of 0.9 of the ceiling fires in each run.
 */
export const START_NEAR_ROOM = 0.9;

/**
 * This function tells if the passes of one measure block. They block when they are in `runs` runs or more. The default of
 * `runs` is `START_BLOCK_RUNS`. They also block when one pass has a use of `START_ONE_RUN_USE` or more. Smaller passes in
 * fewer runs are outliers: a slow runner gives them often.
 */
export const startPassesBlock = (passes: readonly { readonly run: string; readonly use: { readonly use: number } }[], runs: number = START_BLOCK_RUNS): boolean =>
  new Set(passes.map((each) => each.run)).size >= runs || passes.some((each) => each.use.use >= START_ONE_RUN_USE);

/**
 * This share is the growth budget of a start since the commit of its limits (CAP-131). A drift line tells the growth of
 * the base above the median of the runs of the limits. Above this share, a new derivation needs the yes of the app (CAP-132).
 */
export const START_GROWTH_BUDGET = 0.05;

/**
 * The outcome of a start gate. `pass` tells that the head holds each limit at each point, and each paired claim.
 * `block` tells that the head passed a ceiling that its base holds, a paired limit or the budget. A child that did not fit
 * the target also gives `block`. `no-read` tells that the records cannot decide. A no read is not a pass.
 */
export type StartGateOutcome = "pass" | "block" | "no-read";

/** A start gate use is the use of one limit by one arm of one run at one point. */
export interface StartGateUse {
  /** This id is the id of the run, `<CI run>/<job>/<attempt>`. */
  readonly run: string;
  /** This id is the arm of the limits for the head, or `START_BASE_ARM` for the base. */
  readonly arm: string;
  readonly point: string;
  readonly use: LimitUse;
}

/**
 * A start gate finding is one fact of the verdict. A finding of the whole gate has no run and no point.
 *
 * - `block` and `no-read` give the outcome.
 * - `outlier` tells that fewer than `START_BLOCK_RUNS` runs of the head pass a ceiling, each with a use below
 *   `START_ONE_RUN_USE`. An outlier does not block: a slow runner gives it often (CAP-119). The paired claims still hold the head.
 * - `drift` tells that the base also passes a ceiling. Then the ceiling cannot tell the change of the head, and the limits
 *   need a new derivation at the new main. A drift does not block, and a paired claim still holds the change of the head.
 * - `near` tells that the median of an arm over the runs uses `START_NEAR_ROOM` of the room of a ceiling or more, and
 *   holds the ceiling. Then a slow runner passes the ceiling often. When the arm is a commit of main, derive the limits again (CAP-141).
 * - `accepted` tells a block that the option `accept` removed: the app accepts this change of its start.
 * - `earlier` tells that records come from an earlier try of the CI run than the gate. A rerun of the failed jobs
 *   reads the same records, thus it does not measure again. It does not change the outcome (CAP-112).
 */
export interface StartGateFinding {
  readonly kind: "block" | "no-read" | "drift" | "accepted" | "earlier" | "outlier" | "near";
  readonly run: string | null;
  readonly point: string | null;
  readonly message: string;
}

/** A start gate pair point is the paired claim of one measure at one point. */
export interface StartGatePairPoint {
  readonly point: string;
  /** This ratio is the median ratio of the head to its base over the rounds of all runs. */
  readonly ratio: number;
  /** This bound is the high end of the interval of the ratio, times the high end of the A/A band. */
  readonly bound: number;
  readonly outcome: LimitOutcome;
}

/** A start gate pair is the paired claim of one measure: its limit, its outcome and the claim at each point. */
export interface StartGatePair {
  /** This id is the id of the measure, for example `start.live`. */
  readonly measure: string;
  readonly limit: number;
  readonly outcome: LimitOutcome;
  readonly reason: string;
  readonly points: readonly StartGatePairPoint[];
}

/** A start gate is the verdict of the runs of one start case at one head and its base, against the limits of the case. */
export interface StartGate {
  /** This id is the id of the start case. */
  readonly case: string;
  readonly arm: string;
  /** This commit is the commit of the arm that the runs measured: the head. */
  readonly commit: string;
  /** This commit is the commit of the arm `START_BASE_ARM` that the runs measured: the base of the head. */
  readonly base: string;
  /** This commit is the commit of the arm that gave the limits. */
  readonly limitsCommit: string;
  readonly outcome: StartGateOutcome;
  /** This flag tells that the option `accept` removed the blocks of the change of the head. */
  readonly accept: boolean;
  /** These runs are the runs with a record that the gate read, in the order of their ids. */
  readonly runs: readonly StartLimitRun[];
  /** These uses are the use of each limit by each arm of each run at each point. */
  readonly uses: readonly StartGateUse[];
  /** These uses are the use of each limit of the budget by the head in each run at each point of the budget. A file with no budgets gives none. */
  readonly budget: readonly StartGateUse[];
  /** These pairs are the paired claims of `START_PAIRED_LIMITS`. A gate with too few runs has no pair. */
  readonly pairs: readonly StartGatePair[];
  readonly findings: readonly StartGateFinding[];
  /** These runs are the runs of the earlier looks that the paired claims read. A gate of the first look has no such field. */
  readonly earlier?: readonly StartLimitRun[];
  /**
   * This flag tells that only the paired claims have no read, and that a look remains. Thus new runs can decide the gate.
   * A gate with another outcome, or at its last look, has no such field.
   */
  readonly again?: true;
}

/** The options of `startGateOf`. */
export interface StartGateOptions {
  /** This commit is the commit of the arm of the limits that the runs measured: the head. */
  readonly commit: string;
  /** This commit is the commit of the arm `START_BASE_ARM` that the runs measured. The default is the commit of the arm in the plan. */
  readonly base?: string;
  /** This count is the fewest runs with a record that decide the gate. The default is `START_LIMIT_RUNS`. */
  readonly runs?: number;
  /** This flag accepts a change of the start: a ceiling or a paired limit that the head passes does not block. The default is false. */
  readonly accept?: boolean;
  /** This number is the try of the CI run of the gate. A record of an earlier try gives the finding `earlier`. */
  readonly attempt?: number;
  /** This count is the most looks of the gate. The looks share the error budget of the paired claims. The default is 1. */
  readonly looks?: number;
  /**
   * These jobs are the jobs of each earlier look, one list for each look. The default is no list: this look is the first.
   * The paired claims read them together with the jobs of this look. The ceilings and the budgets do not, because the
   * earlier look decided them.
   */
  readonly earlier?: readonly (readonly LawJob[])[];
}

/** The ceilings of the limits are amounts, thus the instance of the gate has no resource. */
const NO_RESOURCES = { resources: {} };

/**
 * This function gives the records of one paired claim of one run. Each candidate record is the base (`a`) and the head (`b`)
 * in one round at one point. Each A/A record is the head and its A/A copy. The rounds start at `offset`, thus each run of
 * the pool has its own rounds.
 */
const pairedRecordsOf = (record: StartRecord, run: string, arm: string, measure: StartLimitMeasure, offset: number): JobRecords => {
  const candidate: PairedTime[] = [];
  const aa: PairedTime[] = [];
  const readingOf = (child: string, head: StartReading): StartReading | undefined => record.readings.find((each) => each.arm === child && each.point === head.point && each.round === head.round);
  const value = (reading: StartReading | undefined): number | undefined => {
    const found = reading?.measures[measure.reading];
    return found === null || found === undefined ? undefined : valueIn(found, measure.unit);
  };
  // A pair with a reading that has no value is not in the records. The uses of the limits give the no read of that reading.
  const pairOf = (first: StartReading, second: StartReading | undefined): PairedTime | undefined => {
    const a = value(first);
    const b = value(second);
    return second === undefined || a === undefined || b === undefined ? undefined : { case: first.point, round: offset + first.round, first: first.position < second.position ? "a" : "b", a, b };
  };
  for (const head of record.readings.filter((each) => each.arm === arm)) {
    const base = readingOf(START_BASE_ARM, head);
    const pair = base === undefined ? undefined : pairOf(base, head);
    const copy = pairOf(head, readingOf(`${arm}~aa`, head));
    if (pair !== undefined) candidate.push(pair);
    if (copy !== undefined) aa.push(copy);
  }
  return { job: run, candidate, aa };
};

/**
 * This function gives the words of an outlier: the passes of one measure that do not block. `what` names the limit, and
 * `runs` is the count of runs that blocks.
 */
const outlierWordsOf = (found: readonly StartGateUse[], runs: number, what: string): string => {
  const count = new Set(found.map((each) => each.run)).size;
  return count === 1
    ? `Only this run passes ${what}, with a use below ${START_ONE_RUN_USE}: a slow runner gives it. Thus it does not block.`
    : `Only ${count} runs pass ${what}, each with a use below ${START_ONE_RUN_USE}, and a block needs ${runs} runs. Slow runners give them. Thus they do not block.`;
};

/**
 * This function gives the words of the finding `near` for the uses of one arm at one point and measure, one use for each
 * run. The room is the distance from the median of the runs of the limits to the ceiling. The function gives no words
 * when the median of the uses holds less than `START_NEAR_ROOM` of the room, or passes the ceiling.
 * A point or a measure with no derivation gives no words.
 */
const nearOf = (limits: StartLimits, who: string, group: readonly StartGateUse[]): string | undefined => {
  const first = group[0];
  if (first === undefined) return undefined;
  const derivation = limits.points.find((each) => each.id === first.point)?.derivations[first.use.measure];
  if (derivation === undefined || derivation.values.length === 0) return undefined;
  const middle = median(derivation.values);
  const ceiling = valueIn(first.use.amount, derivation.unit);
  if (!(ceiling > middle)) return undefined;
  const value = median(group.map((each) => valueIn(each.use.value, derivation.unit)));
  const share = (value - middle) / (ceiling - middle);
  if (share < START_NEAR_ROOM || value > ceiling) return undefined;
  return (
    `The median of ${who} in ${group.length} runs is ${value} ${derivation.unit}, near the ceiling of ${first.use.measure}, ${ceiling} ${derivation.unit}. ` +
    `It uses ${share.toFixed(3)} of the room from ${middle} ${derivation.unit}, the median of the runs of the limits at ${limits.commit.slice(0, 7)}, to the ceiling. ` +
    `Thus a slow runner passes the ceiling often. When ${who} is a commit of main, derive the limits again.`
  );
};

/**
 * This function gives the verdict of a start gate. The arm of the limits has the commit `commit` in the runs: the head. The
 * arm `START_BASE_ARM` has the commit `base`. The jobs come from `readJobs`. The function ignores a job of another plan.
 *
 * - The value of an arm at a point is the value of `startValueOf`. The head has the same value as the value of the limits.
 * - A use of the head above 1 blocks the gate when the base holds that limit in each run. When the base passes it in a run,
 *   the use is a drift, and it does not block. Thus a change of main does not block the next heads.
 * - A measure blocks only when the head passes its ceilings in `START_BLOCK_RUNS` runs, or in one run with a use of
 *   `START_ONE_RUN_USE` or more. Smaller passes in fewer runs give the finding `outlier`, and they do not block.
 * - A paired claim of `START_PAIRED_LIMITS` that is `beyond` blocks the gate. A claim that cannot decide gives no read.
 * - A child that did not fit the target blocks the gate.
 * - A head that passes the budget of its point blocks the gate on any base, also in a drift and with `accept` (CAP-131).
 *   The rule of `START_BUDGET_BLOCK_RUNS` and `START_ONE_RUN_USE` applies to it.
 * - A drift tells the growth of the base since the commit of the limits.
 * - An arm whose median holds a ceiling with `START_NEAR_ROOM` of its room or more gives the finding `near`. A point and a
 *   measure with a drift give no `near`. A `near` needs the records of `runs` runs, and it does not block.
 * - With `accept`, a ceiling or a paired limit that the head passes does not block. The finding `accepted` tells it.
 * - These give no read: a record of another version of the case, a record with a problem and a point with no value.
 *   Fewer runs than `runs` in a look also give no read.
 * - A gate of more than one look has `again` when only its paired claims have no read and a look remains. The next look
 *   measures new runs. Its paired claims read the runs of all looks, each at its share of the error budget of
 *   `START_PAIRED_LEVEL`. Its ceilings and budgets read only the new runs, thus the rule of `START_BLOCK_RUNS` keeps its
 *   count of runs.
 *
 * It throws an `Error` when the case of the plan is not the case of the limits, or has no arm `START_BASE_ARM`.
 */
export const startGateOf = (limits: StartLimits, plan: Plan, jobs: readonly LawJob[], options: StartGateOptions): StartGate => {
  const need = options.runs ?? START_LIMIT_RUNS;
  if (!Number.isSafeInteger(need) || need < 1) throw new RangeError(`The count of runs is not a whole number above 0: ${need}.`);
  if (plan.id !== limits.plan) throw new Error(`The limits are the limits of the plan "${limits.plan}", not of the plan "${plan.id}".`);
  const base = startCaseOf(plan, limits.case);
  const first = base.arms[0];
  const same =
    first?.id === limits.arm &&
    first.commit === limits.commit &&
    base.seeder === limits.seeder &&
    canonicalJson(base.target) === canonicalJson(limits.target) &&
    canonicalJson(base.points.map((point) => point.id)) === canonicalJson(limits.points.map((point) => point.id));
  if (!same) throw new Error(`The case "${limits.case}" of the plan is not the case of the limits. Derive the limits again with start-limits.main.ts.`);
  const baseArm = base.arms.find((each) => each.id === START_BASE_ARM);
  if (baseArm === undefined) throw new Error(`The case "${limits.case}" has no arm "${START_BASE_ARM}". A start gate compares the head with its base in the same job.`);
  const looks = options.looks ?? 1;
  const before = options.earlier ?? [];
  if (!Number.isSafeInteger(looks) || looks < 1) throw new RangeError(`The count of looks is not a whole number above 0: ${looks}.`);
  if (before.length >= looks) throw new RangeError(`The gate has ${looks} looks, and the jobs of ${before.length} earlier looks leave no look.`);
  const baseCommit = options.base ?? baseArm.commit;
  const accept = options.accept ?? false;
  const armed = withArmCommit(withArmCommit(plan, { arm: limits.arm, commit: options.commit }), { arm: START_BASE_ARM, commit: baseCommit });
  const value = startCaseOf(armed, limits.case);
  const expected = canonicalJson(value);
  const findings: StartGateFinding[] = [];
  const uses: StartGateUse[] = [];
  const budget: StartGateUse[] = [];
  const earlierRead: { readonly run: StartLimitRun; readonly record: StartRecord }[] = [];
  const read: { readonly run: StartLimitRun; readonly record: StartRecord }[] = [];
  const add = (kind: StartGateFinding["kind"], run: string | null, point: string | null, message: string): void => void findings.push({ kind, run, point, message });
  /** This function gives the jobs of a look that measured the case, each with its record. */
  const startsOf = (look: readonly LawJob[]): { readonly run: StartLimitRun; readonly record: StartRecord }[] =>
    look.filter((each) => each.timed.plan === plan.id).flatMap((job) => (job.starts ?? []).filter((each) => each.case.id === limits.case).map((record) => ({ run: startLimitRunOf(job, record), record })));
  /** This function tells why the gate does not read a record, or undefined when it reads the record. */
  const faultOf = (run: StartLimitRun, record: StartRecord): string | undefined => {
    if ([...earlierRead, ...read].some((each) => each.run.id === run.id)) return `The run ${run.id} is in the records two times.`;
    if (canonicalJson(record.case) !== expected) {
      return `The record measures another version of the case, the arm "${limits.arm}" at another commit than ${options.commit}, or the arm "${START_BASE_ARM}" at another commit than ${baseCommit}.`;
    }
    const problems = startRecordProblems(record);
    return problems.length > 0 ? `The record has problems: ${problems.map((each) => `${each.path}: ${each.message}`).join(" ")}` : undefined;
  };
  for (const { run, record } of before.flatMap(startsOf)) {
    const fault = faultOf(run, record);
    if (fault === undefined) earlierRead.push({ run, record });
    else add("no-read", run.id, null, fault);
  }
  for (const { run, record } of startsOf(jobs)) {
    const fault = faultOf(run, record);
    if (fault !== undefined) {
      add("no-read", run.id, null, fault);
      continue;
    }
    read.push({ run, record });
    for (const failure of record.failures) {
      add("block", run.id, null, `The child of ${failure.arm} on ${failure.case}, round ${failure.round}, did not fit the target: ${failure.kind}.`);
    }
    for (const point of limits.points) {
      for (const arm of [limits.arm, START_BASE_ARM]) {
        const values: Record<string, Quantity> = {};
        const missing: string[] = [];
        for (const measure of limits.measures) {
          const found = startValueOf(record, point.id, arm, measure);
          if (found === undefined) missing.push(measure.reading);
          else values[measure.id] = quantity(found, measure.unit);
        }
        if (missing.length > 0) {
          add("no-read", run.id, point.id, `The arm ${arm} has no reading of ${missing.join(", ")}.`);
          continue;
        }
        const found = limitUses(point.limits.limits, NO_RESOURCES, values);
        if (found.tag === "err") add("no-read", run.id, point.id, `${found.error.path}: ${found.error.message}`);
        else for (const use of found.value) uses.push({ run: run.id, arm, point: point.id, use });
        const own = arm === limits.arm ? limits.budgets?.find((each) => each.points.includes(point.id)) : undefined;
        if (own === undefined) continue;
        const spent = limitUses(own.limits.limits, NO_RESOURCES, values);
        if (spent.tag === "err") add("no-read", run.id, point.id, `budget ${spent.error.path}: ${spent.error.message}`);
        else for (const use of spent.value) budget.push({ run: run.id, arm, point: point.id, use });
      }
    }
  }
  const earlier = options.attempt === undefined ? [] : read.filter(({ run }) => run.attempt !== null && run.attempt < options.attempt!).map(({ run }) => run.id);
  if (earlier.length > 0) {
    add("earlier", null, null, `The records of ${earlier.length} runs come from an earlier try than try ${options.attempt} of the gate: ${earlier.join(", ")}. A rerun of the failed jobs reads the same records. To measure again, rerun all jobs.`);
  }
  if (read.length < need) add("no-read", null, null, `The gate needs the records of ${need} or more runs, and ${read.length} runs have a record that it reads.`);
  // A ceiling that the base passes in a run cannot tell the change of the head: main moved, and the limits need a new derivation.
  const over = (arm: string): readonly StartGateUse[] => uses.filter((each) => each.arm === arm && !each.use.holds);
  const keyOf = (each: StartGateUse): string => `${each.point} ${each.use.measure}`;
  const drifts = new Map(over(START_BASE_ARM).map((each) => [keyOf(each), each]));
  for (const { run, point, use } of drifts.values()) {
    add("drift", run, point, `The base passes the ceiling of ${use.measure} too: ${use.value.value} ${use.value.unit} (use ${use.use.toFixed(3)}).${growthOf(limits, point, use)} Thus the head does not block on it. Derive the limits again at the new main.`);
  }
  const passes = over(limits.arm).filter((each) => !drifts.has(keyOf(each)));
  for (const measure of new Set(passes.map((each) => each.use.measure))) {
    const found = passes.filter((each) => each.use.measure === measure);
    const blocks = startPassesBlock(found);
    const few = outlierWordsOf(found, START_BLOCK_RUNS, `a ceiling of ${measure}`);
    for (const { run, point, use } of found) {
      const message = `${use.measure} is ${use.value.value} ${use.value.unit}, above its ceiling ${use.amount.value} ${use.amount.unit} (use ${use.use.toFixed(3)}), and the base holds it.`;
      if (blocks) add(accept ? "accepted" : "block", run, point, message);
      else add("outlier", run, point, `${message} ${few}`);
    }
  }
  // The budget is absolute: neither the base nor accept removes a pass of it (CAP-131).
  const spends = budget.filter((each) => !each.use.holds);
  for (const measure of new Set(spends.map((each) => each.use.measure))) {
    const found = spends.filter((each) => each.use.measure === measure);
    const blocks = startPassesBlock(found, START_BUDGET_BLOCK_RUNS);
    const few = outlierWordsOf(found, START_BUDGET_BLOCK_RUNS, `the budget of ${measure}`);
    for (const { run, point, use } of found) {
      const message = `${use.measure} is ${use.value.value} ${use.value.unit}, above the budget of the app, ${use.amount.value} ${use.amount.unit} (use ${use.use.toFixed(3)}).`;
      if (blocks) add("block", run, point, `${message} A budget blocks on any base and with accept. To change it, change the budgets of the limits file.`);
      else add("outlier", run, point, `${message} ${few}`);
    }
  }
  // A median near a ceiling tells that the room of the ceiling is gone, before a pass blocks (CAP-141).
  if (read.length >= need) {
    for (const arm of [limits.arm, START_BASE_ARM]) {
      const groups = new Map<string, StartGateUse[]>();
      for (const each of uses.filter((use) => use.arm === arm && !drifts.has(keyOf(use)))) groups.set(keyOf(each), [...(groups.get(keyOf(each)) ?? []), each]);
      for (const group of groups.values()) {
        const words = nearOf(limits, arm === START_BASE_ARM ? "the base" : "the head", group);
        if (words !== undefined) add("near", null, group[0]!.point, words);
      }
    }
  }
  const pairs: StartGatePair[] = [];
  // Each look spends an equal share of one error budget, thus more looks give no more false verdicts (CAP-145).
  const caseLevel = 1 - (1 - START_PAIRED_LEVEL) / looks;
  const undecided = new Set<StartGateFinding>();
  if (read.length >= need) {
    for (const [id, limit] of Object.entries(START_PAIRED_LIMITS)) {
      const measure = START_LIMIT_MEASURES.find((each) => each.id === id)!;
      const records = [...earlierRead, ...read].map(({ run, record }, place) => pairedRecordsOf(record, run.id, limits.arm, measure, place * value.rounds));
      let verdict: PooledLimitVerdict;
      try {
        verdict = pooledLimitVerdict(records, { limit, caseLevel, aaFrom: "rounds" });
      } catch (error) {
        add("no-read", null, null, `The paired claim of ${id} cannot read the records: ${errorMessage(error)}`);
        continue;
      }
      const points = verdict.pooled.cases.map((each): StartGatePairPoint => ({ point: each.case, ratio: each.ratio, bound: each.bound, outcome: each.outcome }));
      pairs.push({ measure: id, limit, outcome: verdict.outcome, reason: verdict.reason, points });
      if (verdict.outcome === "beyond") add(accept ? "accepted" : "block", null, null, `The head passes the paired limit ${limit} of ${id} against its base. ${verdict.reason}`);
      if (verdict.outcome === "cannot decide") {
        add("no-read", null, null, `The paired claim of ${id} cannot decide. ${verdict.reason}`);
        undecided.add(findings.at(-1)!);
      }
    }
  }
  const runsOf = (list: typeof read): readonly StartLimitRun[] => list.map((each) => each.run).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const outcome: StartGateOutcome = findings.some((each) => each.kind === "block") ? "block" : findings.some((each) => each.kind === "no-read") ? "no-read" : "pass";
  // New runs decide only a claim with too much noise. They do not correct a record that is absent, incorrect or of another commit.
  const again = outcome === "no-read" && before.length + 1 < looks && findings.every((each) => each.kind !== "no-read" || undecided.has(each));
  return {
    case: limits.case,
    arm: limits.arm,
    commit: options.commit,
    base: baseCommit,
    limitsCommit: limits.commit,
    outcome,
    accept,
    runs: runsOf(read),
    ...(before.length > 0 ? { earlier: runsOf(earlierRead) } : {}),
    ...(again ? { again: true as const } : {}),
    uses,
    budget,
    pairs,
    findings,
  };
};

/**
 * This function gives the words of the growth of a value since the commit of the limits. The growth is above the median
 * of the values of the runs of the limits at the point. Above `START_GROWTH_BUDGET`, the words tell that a new derivation needs
 * the yes of the app. A point or a measure with no derivation gives no words.
 */
export const growthOf = (limits: StartLimits, point: string, use: LimitUse): string => {
  const derivation = limits.points.find((each) => each.id === point)?.derivations[use.measure];
  if (derivation === undefined || derivation.values.length === 0) return "";
  const middle = median(derivation.values);
  if (!(middle > 0)) return "";
  const growth = valueIn(use.value, derivation.unit) / middle - 1;
  const words = ` That is ${(growth * 100).toFixed(1)} % above ${middle} ${derivation.unit}, the median of the ${derivation.values.length} runs of the limits at ${limits.commit.slice(0, 7)}.`;
  return growth > START_GROWTH_BUDGET ? `${words} The growth is above ${START_GROWTH_BUDGET * 100} %: a new derivation needs the yes of the app.` : words;
};

/** These words tell each outcome in the summary. */
const OUTCOME_WORDS: Readonly<Record<StartGateOutcome, string>> = {
  pass: "pass: the head holds each limit at each point, and each paired claim",
  block: "block: the head passed a limit",
  "no-read": "no read: the records cannot decide, and a no read is not a pass",
};

/** These words start the line of each kind of finding in the summary. */
const FINDING_WORDS: Readonly<Record<StartGateFinding["kind"], string>> = {
  block: "Block",
  "no-read": "No read",
  drift: "Drift",
  accepted: "Accepted",
  earlier: "Earlier try",
  outlier: "Outlier",
  near: "Near",
};

/**
 * This function gives the summary of a start gate: the outcome, the paired claims, the use of each limit and each finding.
 * The table of the uses has a line for each arm of each run at each point.
 */
export const startGateSummaryOf = (gate: StartGate): string => {
  const lines = [
    `### The start gate of ${escapeMarkdown(gate.case)}`,
    "",
    `The head ${gate.commit.slice(0, 7)} in the arm ${escapeMarkdown(gate.arm)} and its base ${gate.base.slice(0, 7)}, against the limits of ${gate.limitsCommit.slice(0, 7)}, in ${gate.runs.length} runs: ${OUTCOME_WORDS[gate.outcome]}.`,
    "",
  ];
  for (const finding of gate.findings.filter((each) => each.kind === "earlier")) lines.push(`**${FINDING_WORDS.earlier}:** ${escapeMarkdown(finding.message)}`, "");
  if (gate.earlier !== undefined) lines.push(`This look is a later look. Its paired claims also read the ${gate.earlier.length} runs of the earlier looks.`, "");
  if (gate.again) lines.push("Only the noise of the paired claims stops the decision. The next look measures new runs, and it decides the gate.", "");
  if (gate.accept) lines.push("The app accepts a change of its start in this head. Thus a limit that the head passes does not block.", "");
  if (gate.pairs.length > 0) {
    lines.push("| Measure | Point | Head / base | Bound | Limit | Outcome |", "| --- | --- | --- | --- | --- | --- |");
    for (const pair of gate.pairs) {
      for (const each of pair.points) lines.push(`| ${escapeMarkdown(pair.measure)} | ${escapeMarkdown(each.point)} | ${each.ratio.toFixed(4)} | ${each.bound.toFixed(4)} | ${pair.limit} | ${each.outcome} |`);
    }
    lines.push("");
  }
  if (gate.uses.length > 0) {
    lines.push("| Run | Arm | Point | Measure | Value | Ceiling | Use |", "| --- | --- | --- | --- | --- | --- | --- |");
    for (const { run, arm, point, use } of gate.uses) {
      lines.push(`| ${escapeMarkdown(run)} | ${escapeMarkdown(arm)} | ${escapeMarkdown(point)} | ${escapeMarkdown(use.measure)} | ${use.value.value} ${escapeMarkdown(use.value.unit)} | ${use.amount.value} ${escapeMarkdown(use.amount.unit)} | ${use.use.toFixed(3)} |`);
    }
    lines.push("");
  }
  if (gate.budget.length > 0) {
    lines.push("| Run | Point | Measure | Value | Budget | Use |", "| --- | --- | --- | --- | --- | --- |");
    for (const { run, point, use } of gate.budget) {
      lines.push(`| ${escapeMarkdown(run)} | ${escapeMarkdown(point)} | ${escapeMarkdown(use.measure)} | ${use.value.value} ${escapeMarkdown(use.value.unit)} | ${use.amount.value} ${escapeMarkdown(use.amount.unit)} | ${use.use.toFixed(3)} |`);
    }
    lines.push("");
  }
  for (const finding of gate.findings) {
    const where = [finding.run, finding.point].filter((each) => each !== null).join(" at ");
    lines.push(`- ${FINDING_WORDS[finding.kind]}${where === "" ? "" : ` (${escapeMarkdown(where)})`}: ${escapeMarkdown(finding.message)}`);
  }
  return `${lines.join("\n")}\n`;
};
