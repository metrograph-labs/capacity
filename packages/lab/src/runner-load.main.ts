/**
 * The command of the runner load of a repository (CAP-125).
 *
 * ```text
 * gh api --paginate "repos/<owner>/<repo>/actions/runs?created=<date>" --jq '.workflow_runs[]' >> runs.jsonl
 * node src/runner-load.main.ts <runs file> [--from <time>] [--to <time>] [--now <time>] [--last <count>]
 * ```
 *
 * - The command reads the run records with `parseRuns`, and it writes the most runs at one time of each workflow and class.
 * - The last line is the JSON list of the option `runner-peak.runs` of conventions.
 * - The Actions API gives at most 1000 runs for each query with a filter. Thus fetch one query for each day.
 * - `--from` and `--to` select the runs by their creation time. Leave out a day when the pool of runners was full.
 * - The command fails when the records start more than one day after `--from` (`coverageProblem`).
 * - `--now` is the time of the read. The default is the time of the command.
 * - A problem gives the exit code 1.
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { errorMessage } from "@mark1russell7/text";
import { coverageProblem, parseRuns, runnerLoad, runStays, runsOption } from "./runner-load.ts";

const USAGE = "node src/runner-load.main.ts <runs file> [--from <time>] [--to <time>] [--now <time>] [--last <count>]";

const timeOf = (name: string, value: string | undefined): number | undefined => {
  if (value === undefined) return undefined;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) throw new Error(`The option --${name} "${value}" is not a time.`);
  return parsed;
};

const main = (): void => {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: { from: { type: "string" }, to: { type: "string" }, now: { type: "string" }, last: { type: "string" } },
  });
  const [file] = positionals;
  if (file === undefined || positionals.length > 1) throw new Error(`The command needs one runs file.\n${USAGE}`);
  const last = values.last === undefined ? undefined : Number(values.last);
  const window = { from: timeOf("from", values.from), to: timeOf("to", values.to), now: timeOf("now", values.now) ?? Date.now() };
  const runs = parseRuns(readFileSync(file, "utf8"));
  const read = runStays(runs, window);
  const problem = coverageProblem(read, window.from);
  if (problem !== undefined) throw new Error(problem);
  const { stays, left } = read;
  const reads = runnerLoad(runs, window, { last });
  process.stdout.write(`${runs.length} runs: ${stays.length} stays, ${left} left out.\n`);
  for (const read of reads) process.stdout.write(`${read.key}: ${read.peak} at one time (${read.expected.toFixed(2)}), ${read.stays} runs\n`);
  process.stdout.write(`${JSON.stringify(runsOption(reads))}\n`);
};

try {
  main();
} catch (error: unknown) {
  process.stderr.write(`${errorMessage(error)}\n`);
  process.exitCode = 1;
}
