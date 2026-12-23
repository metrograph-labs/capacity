/**
 * The command of the bench over the heads of a pull request (`bench-history.ts`). The job `Lab OK` starts it.
 *
 * ```text
 * node src/bench-history.main.ts
 * ```
 *
 * - `NEEDS` is the context `needs` of the job as JSON, and `START` is the input `start` of the workflow.
 * - The other facts come from the variables of GitHub Actions and from the file of the event (`GITHUB_EVENT_PATH`).
 * - The program `gh` reads the API with the token `GH_TOKEN`. The token needs `actions: read`.
 * - The command writes its text to the standard output and to `GITHUB_STEP_SUMMARY`.
 * - The exit code is 1 for a red bench of an earlier head with no green bench after it, and for each error.
 */
import { execFile } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { promisify } from "node:util";
import { recordOf, textOf, timeOf } from "@mark1russell7/optional/read";
import { errorMessage } from "@mark1russell7/text";
import { benchHistory, type ApiPages, type PullFacts } from "./bench-history.ts";

const { env } = process;

const variable = (name: string): string => {
  const value = env[name];
  if (value === undefined || value === "") throw new Error(`The command needs the variable ${name}.`);
  return value;
};

/** This function reads each page of a path of the GitHub API with `gh`. */
const api: ApiPages = async (path) => {
  const { stdout } = await promisify(execFile)("gh", ["api", "--paginate", "--slurp", path], { maxBuffer: 2 ** 28 });
  const pages: unknown = JSON.parse(stdout);
  if (!Array.isArray(pages)) throw new Error(`The answer of the GitHub API for ${path} is not a list of pages.`);
  return pages;
};

/** This function gives the facts of the pull request from the file of the event. */
const pullFacts = (): PullFacts => {
  const event: unknown = JSON.parse(readFileSync(variable("GITHUB_EVENT_PATH"), "utf8"));
  const pull = recordOf(event, "pull_request");
  const head = recordOf(pull, "head");
  const [branch, headRepo, created] = [textOf(head, "ref"), textOf(recordOf(head, "repo"), "full_name"), timeOf(pull, "created_at")];
  if (branch === undefined || headRepo === undefined || created === undefined) throw new Error("The event has no pull request with a head and a time.");
  return { repo: variable("GITHUB_REPOSITORY"), branch, headRepo, created, run: Number(variable("GITHUB_RUN_ID")) };
};

try {
  const event = variable("GITHUB_EVENT_NAME");
  const needs: unknown = JSON.parse(variable("NEEDS"));
  const { ok, text } = await benchHistory({ event, start: env["START"], needs }, event === "pull_request" ? pullFacts() : undefined, api);
  process.stdout.write(`::${ok ? "notice" : "error"} title=The bench::${text}\n`);
  const summary = env["GITHUB_STEP_SUMMARY"];
  if (summary) appendFileSync(summary, `### The bench\n\n${text}\n`);
  if (!ok) process.exitCode = 1;
} catch (error: unknown) {
  process.stderr.write(`${errorMessage(error)}\n`);
  process.exitCode = 1;
}
