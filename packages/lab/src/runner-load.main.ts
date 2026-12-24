/**
 * The command of the runner load of a repository (CAP-125).
 *
 * ```text
 * gh api --paginate "repos/<owner>/<repo>/actions/runs?created=<date>" --jq '.workflow_runs[]' >> runs.jsonl
 * node src/runner-load.main.ts <runs file> [--from <time>] [--to <time>] [--now <time>] [--last <count>]
 * node src/runner-load.main.ts <runs file> --refresh <package.json> [--now <time>]
 * ```
 *
 * - The command reads the run records with `parseRuns`, and it writes the most runs at one time of each workflow and class.
 * - The last line is the JSON list of the option `runner-peak.runs` of conventions.
 * - The Actions API gives at most 1000 runs for each query with a filter. Thus fetch one query for each day.
 * - `--from` and `--to` select the runs by their creation time. Leave out a day when the pool of runners was full.
 * - The command fails when the records start more than one day after `--from` (`coverageProblem`).
 * - `--now` is the time of the read. The default is the time of the command.
 * - `--refresh` reads the `REFRESH_DAYS` days before `--now` (`refreshWindow`). It writes the option `runs` into the root
 *   `package.json` (`withRunsOption`), and `refresh=done` into `GITHUB_OUTPUT` (CAP-129).
 * - The refresh waits when its window starts before the current workflows (`ONE_PULL_SINCE`). Then it writes `refresh=wait`.
 * - After the write, it tells the peak of the rule with the new values, its parts and the share of the repository
 *   (`sharePeak`). It writes `fits=true` or `fits=false` into `GITHUB_OUTPUT`. A peak above the share is not a problem of the command.
 * - A problem gives the exit code 1.
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { parseWorkflow } from "@mark1russell7/conventions";
import { errorMessage } from "@mark1russell7/text";
import { coverageProblem, parseRuns, refreshWindow, runnerLoad, runStays, runsOption, sharePeak, withRunsOption } from "./runner-load.ts";

const USAGE = [
  "node src/runner-load.main.ts <runs file> [--from <time>] [--to <time>] [--now <time>] [--last <count>]",
  "node src/runner-load.main.ts <runs file> --refresh <package.json> [--now <time>]",
].join("\n");

const timeOf = (name: string, value: string | undefined): number | undefined => {
  if (value === undefined) return undefined;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) throw new Error(`The option --${name} "${value}" is not a time.`);
  return parsed;
};

/** This function writes a text to the standard output and to `GITHUB_STEP_SUMMARY`. */
const tell = (summary: string): void => {
  process.stdout.write(summary);
  const file = process.env["GITHUB_STEP_SUMMARY"];
  if (file) appendFileSync(file, summary);
};

/** This function writes one output of the step into `GITHUB_OUTPUT`. */
const output = (name: string, value: string): void => {
  const file = process.env["GITHUB_OUTPUT"];
  if (file) appendFileSync(file, `${name}=${value}\n`);
};

/** This function tells the peak of the rule with the new values, when the folder of the manifest has workflows. */
const tellShare = (manifest: string, next: Record<string, unknown>): void => {
  const folder = join(dirname(manifest), ".github/workflows");
  if (!existsSync(folder)) return;
  const files = readdirSync(folder).filter((name) => name.endsWith(".yml"));
  const { peak, parts, share, fits } = sharePeak(files.map((name) => parseWorkflow(name, readFileSync(join(folder, name), "utf8"))), next);
  const verdict = fits ? "The check of the conventions passes." : "The check of the conventions fails, so a pull request with these values does not merge.";
  tell(`With these values, the rule counts ${String(peak)} jobs at one time, and the share is ${String(share)}. ${verdict}\n`);
  for (const { key, jobs, runs } of parts) tell(`- ${key}: jobs ${String(jobs)}${runs === undefined ? "" : `, measured runs ${String(runs)}`}\n`);
  output("fits", String(fits));
};

const main = (): void => {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: { from: { type: "string" }, to: { type: "string" }, now: { type: "string" }, last: { type: "string" }, refresh: { type: "string" } },
  });
  const [file] = positionals;
  if (file === undefined || positionals.length > 1) throw new Error(`The command needs one runs file.\n${USAGE}`);
  const manifest = values.refresh;
  if (manifest !== undefined && (values.from !== undefined || values.to !== undefined || values.last !== undefined)) {
    throw new Error(`The option --refresh takes no --from, --to or --last.\n${USAGE}`);
  }
  const last = values.last === undefined ? undefined : Number(values.last);
  const now = timeOf("now", values.now) ?? Date.now();
  const span = manifest === undefined ? { from: timeOf("from", values.from), to: timeOf("to", values.to) } : refreshWindow(now);
  if ("problem" in span) {
    tell(`${span.problem}\n`);
    output("refresh", "wait");
    return;
  }
  const window = { ...span, now };
  const runs = parseRuns(readFileSync(file, "utf8"));
  const read = runStays(runs, window);
  const problem = coverageProblem(read, window.from);
  if (problem !== undefined) throw new Error(problem);
  const { stays, left } = read;
  const reads = runnerLoad(runs, window, { last });
  process.stdout.write(`${runs.length} runs: ${stays.length} stays, ${left} left out.\n`);
  for (const read of reads) process.stdout.write(`${read.key}: ${read.peak} at one time (${read.expected.toFixed(2)}), ${read.stays} runs\n`);
  const option = runsOption(reads);
  if (manifest !== undefined) {
    const next = withRunsOption(JSON.parse(readFileSync(manifest, "utf8")), option);
    writeFileSync(manifest, `${JSON.stringify(next, null, 2)}\n`);
    const from = window.from === undefined ? "the first run" : new Date(window.from).toISOString();
    tell(`The option runs of the rule runner-peak, from the runs of ${from} to ${new Date(now).toISOString()}: ${option.join(", ")}\n`);
    output("refresh", "done");
    tellShare(manifest, next);
  }
  process.stdout.write(`${JSON.stringify(option)}\n`);
};

try {
  main();
} catch (error: unknown) {
  process.stderr.write(`${errorMessage(error)}\n`);
  process.exitCode = 1;
}
