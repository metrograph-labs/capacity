/**
 * The runner load of the workflows of a repository, from its Actions run records (CAP-125). The model `inService` of
 * capacity gives the most runs at one time of each workflow and class. The rule `runner-peak` of conventions takes them
 * as its option `runs`.
 */
import { type InService, type InServiceOptions, inService, type Stay } from "@mark1russell7/capacity";
import { calledJobs, eventClass, type ParsedWorkflow, repositoryPeak, TEMPLATE_CALLED, type WorkflowPeak, workflowPeaks } from "@mark1russell7/conventions";
import { arrayOf, isRecord, numberOf, readText, recordOf } from "@mark1russell7/optional/read";

/** The folder of the workflow files of a repository. A run of another path (a dynamic workflow) has no workflow file. */
const WORKFLOWS = ".github/workflows/";

/** This text gives the key of a run: its workflow file and the class of its event, as `<file>@<class>`. */
export function runKey(path: string, event: string): string | undefined {
  const kind = eventClass(event);
  if (kind === undefined || !path.startsWith(WORKFLOWS)) return undefined;
  return `${path.slice(WORKFLOWS.length)}@${kind}`;
}

/** These options select the runs. The times are milliseconds since the epoch. */
export interface RunWindow {
  /** The earliest creation time of a run. The default is no limit. */
  readonly from?: number | undefined;
  /** The creation time after the latest run. The default is no limit. */
  readonly to?: number | undefined;
  /** The time of the read. A run in progress is a stay that is censored at this time. */
  readonly now: number;
}

/** The stays of the runs, in minutes since the epoch, the count of the runs that the read left out, and the first creation time. */
export interface RunStays {
  readonly stays: readonly Stay[];
  readonly left: number;
  /** The earliest creation time of a selected run, in milliseconds since the epoch. It is undefined when no run is selected. */
  readonly first: number | undefined;
}

const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const time = (value: unknown): number | undefined => {
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
};

/**
 * This function reads the run records of the Actions API (`gh api --paginate repos/<repo>/actions/runs`) into stays.
 *
 * - A completed run holds a runner from its start (`run_started_at`) to its last change (`updated_at`).
 * - A run in progress holds a runner from its start to the time of the read: its stay is censored.
 * - The read leaves out a run with no workflow file, a skipped run, a queued run and a run with no time.
 * - The read also leaves out a completed run with no time in service: it held no runner.
 */
export function runStays(runs: readonly unknown[], window: RunWindow): RunStays {
  const stays: Stay[] = [];
  let first: number | undefined;
  for (const run of runs) {
    if (!isRecord(run)) continue;
    const key = runKey(text(run["path"]) ?? "", text(run["event"]) ?? "");
    const created = time(run["created_at"]);
    const start = time(run["run_started_at"]) ?? created;
    if (key === undefined || created === undefined || start === undefined) continue;
    if ((window.from !== undefined && created < window.from) || (window.to !== undefined && created >= window.to)) continue;
    first = Math.min(first ?? created, created);
    if (run["status"] === "in_progress" && start <= window.now) stays.push({ key, start: start / 60_000 });
    if (run["status"] !== "completed" || run["conclusion"] === "skipped") continue;
    const end = time(run["updated_at"]);
    if (end !== undefined && end > start) stays.push({ key, start: start / 60_000, end: end / 60_000 });
  }
  return { stays, left: runs.length - stays.length, first };
}

/** This number is the largest gap between `from` and the first run, in milliseconds: one day. */
export const FIRST_RUN_GAP = 86_400_000;

/**
 * This function gives a problem when the records start more than one day after `from`. The Actions API gives at most 1000
 * runs for each query with a filter, and the newest runs first. Thus a query that has more runs drops the oldest days.
 */
export function coverageProblem(read: RunStays, from: number | undefined): string | undefined {
  if (from === undefined || read.first === undefined || read.first - from <= FIRST_RUN_GAP) return undefined;
  return `The records start at ${new Date(read.first).toISOString()}, more than one day after --from. The Actions API gives at most 1000 runs for each query: fetch one query for each day.`;
}

/** This function gives the most runs at one time of each workflow and class, from the run records. */
export function runnerLoad(runs: readonly unknown[], window: RunWindow, options: Pick<InServiceOptions, "last"> = {}): InService[] {
  return inService(runStays(runs, window).stays, { ...options, now: window.now / 60_000 });
}

/** This function gives the values of the option `runs` of the rule `runner-peak`: `<file>@<class>=<runs>` for each key. */
export function runsOption(reads: readonly InService[]): string[] {
  return reads.map((read) => `${read.key}=${String(read.peak)}`);
}

/** This time is the merge of the one workflow of pull requests (PR 199, CAP-126). The runs before it are of the earlier workflows. */
export const ONE_PULL_SINCE: number = Date.parse("2026-12-02T09:53:49Z");

/** This number is one day, in milliseconds. */
const DAY = 86_400_000;

/** This number is the days of runs that each refresh of the option `runs` reads (CAP-129). */
export const REFRESH_DAYS = 7;

/** The window of a refresh, or the reason that the refresh waits. */
export type RefreshWindow = { readonly from: number; readonly to: number } | { readonly problem: string };

/**
 * This function gives the window of a refresh: the `days` days before `now`. The window must start at `since` or later,
 * because the runs before `since` are of other workflows. Else the function gives the reason that the refresh waits.
 */
export function refreshWindow(now: number, since: number = ONE_PULL_SINCE, days: number = REFRESH_DAYS): RefreshWindow {
  const from = now - days * DAY;
  if (from >= since) return { from, to: now };
  const have = Math.max(0, (now - since) / DAY);
  return {
    problem: `The runs of the current workflows cover ${have.toFixed(1)} days of ${String(days)}. They start at ${new Date(since).toISOString()}, so the refresh waits until ${new Date(since + days * DAY).toISOString()}.`,
  };
}

/** The rule of conventions that takes the option `runs`. */
const RULE = "runner-peak";

/**
 * This function gives a copy of a root `package.json` with the option `runs` of the rule `runner-peak`, sorted by key.
 * It throws an `Error` when the file has no options of the rule: then the rule is off, and a refresh has no use.
 */
export function withRunsOption(manifest: unknown, runs: readonly string[]): Record<string, unknown> {
  const conventions = isRecord(manifest) ? manifest["conventions"] : undefined;
  const rules = isRecord(conventions) ? conventions["rules"] : undefined;
  const rule = isRecord(rules) ? rules[RULE] : undefined;
  if (!isRecord(manifest) || !isRecord(conventions) || !isRecord(rules) || !isRecord(rule)) throw new Error(`The file has no options of the rule ${RULE} in conventions.rules.`);
  const sorted = [...runs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return { ...manifest, conventions: { ...conventions, rules: { ...rules, [RULE]: { ...rule, runs: sorted } } } };
}

/** One part of the peak of the rule: a workflow and a class of its events, as `<file>@<class>`, and the jobs that it adds. */
export interface PeakPart {
  readonly key: string;
  readonly jobs: number;
  /** The measured runs at one time that gave the jobs. It is undefined when the rule took its burst or one run. */
  readonly runs?: number;
}

/**
 * This function gives the parts of the peak of a repository, the largest part first. Their sum is `repositoryPeak` of
 * conventions: each class `push` and `pull`, each measured class `other`, and the largest class `other` with no measured runs.
 */
export function peakParts(peaks: readonly WorkflowPeak[]): PeakPart[] {
  const all = peaks.flatMap((workflow) =>
    Object.entries(workflow.classes).map(([kind, value]) => ({
      kind,
      part: { key: `${workflow.file}@${kind}`, jobs: value.peak, ...(value.measured === undefined ? {} : { runs: value.measured }) } satisfies PeakPart,
    })),
  );
  const order = (a: PeakPart, b: PeakPart): number => b.jobs - a.jobs || (a.key < b.key ? -1 : 1);
  const single = ({ kind, part }: (typeof all)[number]): boolean => kind === "other" && part.runs === undefined;
  const largest = all.filter(single).map(({ part }) => part).sort(order).slice(0, 1);
  return [...all.filter((item) => !single(item)).map(({ part }) => part), ...largest].filter((part) => part.jobs > 0).sort(order);
}

/** The jobs that the rule counts at one time with the values of a manifest, and the share that it lets the repository take. */
export interface SharePeak {
  readonly peak: number;
  /** The parts of the peak, the largest first. A person reads here which class passes the share. */
  readonly parts: readonly PeakPart[];
  readonly share: number;
  /** The value is true when the peak is not above the share. Then the check of the conventions passes. */
  readonly fits: boolean;
}

/**
 * This function gives the peak of the rule `runner-peak` with the options of a root `package.json`, before the check of the
 * conventions reads them. Thus a refresh tells at once that its pull request cannot merge. A measured class `other` adds up
 * in the rule, and a class with no measured runs counts one time. Thus measured runs can also raise the peak.
 */
export function sharePeak(workflows: readonly ParsedWorkflow[], manifest: Record<string, unknown>): SharePeak {
  const rule = recordOf(recordOf(recordOf(manifest, "conventions"), "rules"), RULE);
  const share = numberOf(rule, "share");
  const burst = numberOf(rule, "burst");
  if (share === undefined || burst === undefined) throw new Error(`The rule ${RULE} has no share or no burst.`);
  const runs = arrayOf(rule, "runs", readText) ?? [];
  const pushBurst = numberOf(rule, "pushBurst");
  const peaks = workflowPeaks(workflows, { burst, ...(pushBurst === undefined ? {} : { pushBurst }), called: calledJobs(TEMPLATE_CALLED), runs: calledJobs(runs) });
  const peak = repositoryPeak(peaks);
  return { peak, parts: peakParts(peaks), share, fits: peak <= share };
}

/**
 * This function reads the text of run records. The text is a JSON array of runs or a JSON object with the array
 * `workflow_runs`. It can also be one JSON value on each line (`gh api --paginate --jq '.workflow_runs[]'`).
 */
export function parseRuns(source: string): unknown[] {
  const runsOf = (value: unknown): unknown[] =>
    Array.isArray(value) ? value : isRecord(value) && Array.isArray(value["workflow_runs"]) ? (value["workflow_runs"] as unknown[]) : [value];
  const trimmed = source.trim();
  if (trimmed === "") return [];
  try {
    return runsOf(JSON.parse(trimmed));
  } catch {
    return trimmed.split(/\r?\n/).flatMap((line): unknown[] => (line.trim() === "" ? [] : runsOf(JSON.parse(line))));
  }
}
