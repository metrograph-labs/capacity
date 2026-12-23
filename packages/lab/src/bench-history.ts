/**
 * The bench of a pull request over its heads. The job `Lab OK` reads one Lab run, and a run can skip its bench. Then a red
 * bench of an earlier head has no effect on the check. This module gives the reason of the skip, and the last verdict of the
 * bench in the earlier runs of the same pull request.
 *
 * The module has no I/O: the reader of the GitHub API is a parameter.
 */
import { arrayOf, numberOf, recordOf, textOf, timeOf } from "@mark1russell7/optional/read";

/** The verdict of the bench of one run. A run that did not decide has no verdict. */
export type BenchVerdict = "green" | "red";

/** The name and the end of one job of a run. A job that did not end has no `conclusion`. */
export interface JobEnd {
  readonly name: string;
  readonly conclusion?: string | undefined;
}

/**
 * The name that `run-name` of `lab.yml` gives to a dispatch with no named base. A dispatch with a named base can compare the
 * head with itself, so its green bench is not a verdict on the change.
 */
export const LAB_TITLE = "Lab";

/** The jobs of `lab.yml` that read the records of the bench, in the order of the tries. */
const GATES: readonly string[] = ["bench-gate", "bench-again-gate", "bench-final"];

/**
 * This function gives the verdict of the bench from the jobs of one run. The job `bench-final` decides when it started. If it did
 * not start, `bench-again-gate` decides, the gate of the second try. If that one did not start, `bench-gate` decides. A run
 * can have no job `bench-again-gate`, and then its second try is its last try. A cancelled job decides nothing. A called workflow writes the name of its caller before
 * the name of the job, thus the function reads the last part of the name.
 */
export const benchVerdictOf = (jobs: readonly JobEnd[]): BenchVerdict | undefined => {
  const endOf = (id: string): string | undefined => jobs.find((job) => job.name.split(" / ").at(-1) === id)?.conclusion;
  const isRed = (end: string | undefined): boolean => end === "failure" || end === "timed_out";
  const [gate, again, final] = GATES.map(endOf);
  if ([gate, again, final].some(isRed)) return "red";
  if (gate !== "success" || again === "cancelled") return undefined;
  return final === "success" || final === "skipped" ? "green" : undefined;
};

/** The facts of the current Lab run. */
export interface LabRun {
  /** The name of the event: `pull_request`, `schedule` or `workflow_dispatch`. */
  readonly event: string;
  /** The input `start` of the call: none, smoke, plans or gates. */
  readonly start?: string | undefined;
  /** The context `needs` of the job: the result and the outputs of each job. */
  readonly needs: unknown;
}

/** This function gives the jobs of the context `needs` as the jobs of a run. */
export const jobsOfNeeds = (needs: unknown): readonly JobEnd[] =>
  GATES.map((name) => ({ name, conclusion: textOf(recordOf(needs, name), "result") }));

/** This function tells why the bench jobs of the current run were skipped. It gives undefined when the bench started. */
export const benchSkipReason = ({ event, start, needs }: LabRun): string | undefined => {
  if (textOf(recordOf(needs, "bench"), "result") !== "skipped") return undefined;
  const outputs = (job: string): unknown => recordOf(recordOf(needs, job), "outputs");
  const text = (reason: string): string => `The bench jobs were skipped: ${reason}`;
  if (event === "schedule") return text("the night starts no bench.");
  if (event === "pull_request" && (start === "none" || start === "smoke")) return text("the push did not touch their paths.");
  const pass = textOf(outputs("changes"), "pass");
  if (pass !== undefined && pass !== "") return text(`the same inputs passed in an earlier run, ${pass}.`);
  const plan = textOf(recordOf(needs, "plan"), "result");
  if (plan !== "success") return text(`the job plan has the result "${plan ?? "none"}".`);
  if (event === "workflow_dispatch") return text("the dispatch asked for no bench.");
  if (textOf(outputs("plan"), "equal") === "true") return text("the push did not touch their paths. The base and the head load the same bytes.");
  return text("the plan of the run has no bench.");
};

/** One earlier run with a possible verdict. */
export interface EarlierRun {
  readonly id: number;
  readonly sha: string;
  readonly url: string;
}

/** The pull request of the current run. */
export interface PullFacts {
  /** The repository of the workflows, as `owner/name`. */
  readonly repo: string;
  readonly branch: string;
  /** The repository of the head. It is different in a pull request of a fork. */
  readonly headRepo: string;
  /** The time when the pull request opened, in ms. */
  readonly created: number;
  /** The id of the current run. */
  readonly run: number;
}

/** This function reads one path of the GitHub API, and gives each page of the answer. */
export type ApiPages = (path: string) => Promise<readonly unknown[]>;

/** This function gives the elements of a list in each page. A page with no list or a bad element throws an `Error`: no read is not a pass. */
const listOf = <T>(pages: readonly unknown[], key: string, read: (value: unknown) => T | undefined): readonly T[] =>
  pages.flatMap((page) => {
    const found = arrayOf(page, key, read);
    if (found === undefined) throw new Error(`An answer of the GitHub API has no correct list "${key}".`);
    return found;
  });

/**
 * This function gives the earlier runs of the pull request, the newest first. They are the runs of `pull-request.yml` before the
 * current one, and the dispatches of `lab.yml` on the branch with no named base. A dispatch after the current run
 * counts too: a person starts it to answer a red bench, and then starts this job again.
 */
export const earlierRuns = async (pull: PullFacts, api: ApiPages): Promise<readonly EarlierRun[]> => {
  const query = (file: string, event: string): string => `repos/${pull.repo}/actions/workflows/${file}/runs?event=${event}&branch=${encodeURIComponent(pull.branch)}&per_page=100`;
  const read = async (file: string, event: string, keep: (run: EarlierRun, title: string | undefined) => boolean): Promise<readonly EarlierRun[]> => {
    const runs = listOf(await api(query(file, event)), "workflow_runs", (value) => {
      const [id, sha, url, created] = [numberOf(value, "id"), textOf(value, "head_sha"), textOf(value, "html_url"), timeOf(value, "created_at")];
      if (id === undefined || sha === undefined || url === undefined || created === undefined) return undefined;
      return { id, sha, url, created, repo: textOf(recordOf(value, "head_repository"), "full_name"), title: textOf(value, "display_title") };
    });
    return runs
      .filter((run) => run.id !== pull.run && run.created >= pull.created && run.repo === pull.headRepo && keep(run, run.title))
      .map(({ id, sha, url }) => ({ id, sha, url }));
  };
  const pulls = await read("pull-request.yml", "pull_request", (run) => run.id < pull.run);
  const dispatches = await read("lab.yml", "workflow_dispatch", (_, title) => title === LAB_TITLE);
  return [...pulls, ...dispatches].sort((one, other) => other.id - one.id);
};

/** The last verdict of the bench, with its run. */
export interface LastVerdict {
  readonly verdict: BenchVerdict;
  readonly run: EarlierRun;
}

/** This function gives the newest verdict of the bench in the earlier runs. It reads the jobs of a run only until a run decides. */
export const lastVerdict = async (pull: PullFacts, api: ApiPages): Promise<LastVerdict | undefined> => {
  for (const run of await earlierRuns(pull, api)) {
    const jobs = listOf(await api(`repos/${pull.repo}/actions/runs/${run.id}/jobs?per_page=100`), "jobs", (value): JobEnd | undefined => {
      const name = textOf(value, "name");
      return name === undefined ? undefined : { name, conclusion: textOf(value, "conclusion") };
    });
    const verdict = benchVerdictOf(jobs);
    if (verdict !== undefined) return { verdict, run };
  }
  return undefined;
};

/** The text of the bench for the summary of `Lab OK`, and the outcome. */
export interface BenchHistory {
  readonly ok: boolean;
  readonly text: string;
}

/**
 * This function gives the text and the outcome of the bench of a run. A run whose own bench decided needs no earlier run: the
 * jobs of that bench give the outcome. Any other run of a pull request takes the newest verdict of its earlier runs, and
 * a red one gives `ok` false. A run with no pull request has no earlier heads.
 */
export const benchHistory = async (run: LabRun, pull: PullFacts | undefined, api: ApiPages): Promise<BenchHistory> => {
  const own = benchVerdictOf(jobsOfNeeds(run.needs));
  if (own !== undefined) return { ok: own === "green", text: `The bench of this run is ${own}.` };
  const now = benchSkipReason(run) ?? "The bench of this run gave no verdict.";
  if (pull === undefined) return { ok: true, text: now };
  const last = await lastVerdict(pull, api);
  if (last === undefined) return { ok: true, text: `${now} No earlier head of this pull request has a verdict of the bench.` };
  const where = `the head ${last.run.sha.slice(0, 7)}, ${last.run.url}`;
  if (last.verdict === "green") return { ok: true, text: `${now} The last bench of this pull request is green: ${where}.` };
  return {
    ok: false,
    text: `${now} The last bench of this pull request is red, and no green bench came after it: ${where}. Correct the cause, or start a dispatch of lab.yml on the branch with bench "only" and no base. After a green bench, start this job again.`,
  };
};
