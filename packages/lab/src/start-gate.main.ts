/**
 * The command of the start gate. It compares the records of the runs of a start case with the limits of the case.
 * It also compares the head with its base in the same runs (CAP-105).
 *
 * ```text
 * node src/start-gate.main.ts gate --limits <file> --runs <folder> [--runs <folder>] --commit <commit> [--base <commit>] [--count <number>] [--accept true|false] [--looks <number>] [--earlier <folder>] [--again-out <file>] [--record <file>]
 * ```
 *
 * - `--limits` is a start limits file of the package `capacity`, for example `limits/alerts-start-gate.limits.json`.
 * - Each folder `--runs` holds the artifacts of the jobs, as `gh run download <run>` writes them. The command reads them with `readJobs`.
 *   It reads the latest try of each job, as the gate of the laws does. Thus a rerun of a lost runner gives a read.
 * - `--commit` is the commit of the arm of the limits that the runs measured: the head. `--count` is the fewest runs. The default is 5.
 * - `--base` is the commit of the arm `base` that the runs measured. The default is the commit of the arm in the plan.
 * - `--accept true` accepts a change of the start: a limit that the head passes does not block. The default is false.
 * - `--looks` is the most looks of the gate. The default is 1. Each folder `--earlier` holds the artifacts of one earlier look (CAP-145).
 * - `--again-out` is a file of step outputs, for example `GITHUB_OUTPUT`. The command appends `again=true` when new runs can decide
 *   the gate, and `again=false` for each other verdict. With `again=true` the exit code is 0, because the next look decides.
 * - In CI, the try of the gate is `GITHUB_RUN_ATTEMPT`. The summary tells each record of an earlier try.
 * - The command writes the summary into `GITHUB_STEP_SUMMARY`. A block, a no read or a problem gives the exit code 1.
 * - `--record` is the file of the start gate record (`startGateRecordOf`): the verdict with the facts of the CI run. The
 *   drift check reads these records (CAP-132). The facts come from `GITHUB_EVENT_NAME`, `GITHUB_REF`, `START_MAIN` (the
 *   default branch of the app) and the URL of the run.
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { errorMessage } from "@mark1russell7/text";
import { readJobs } from "./jobs.ts";
import { readPlans } from "./plan.ts";
import { startGateRecordOf } from "./start-drift.ts";
import { startGateOf, startGateSummaryOf } from "./start-gate.ts";
import { readStartLimits } from "./start-limits.ts";

/** This folder holds the plan files of the lab. */
const PLANS = fileURLToPath(new URL("../plans/", import.meta.url));

const USAGE = "node src/start-gate.main.ts gate --limits <file> --runs <folder> [--runs <folder>] --commit <commit> [--base <commit>] [--count <number>] [--accept true|false] [--looks <number>] [--earlier <folder>] [--again-out <file>] [--record <file>]";

const gate = (args: readonly string[]): void => {
  const { values } = parseArgs({
    args: [...args],
    options: { limits: { type: "string" }, runs: { type: "string", multiple: true }, commit: { type: "string" }, base: { type: "string" }, count: { type: "string" }, accept: { type: "string", default: "false" }, looks: { type: "string", default: "1" }, earlier: { type: "string", multiple: true, default: [] }, "again-out": { type: "string" }, record: { type: "string" } },
  });
  const { limits: file, runs: folders, commit } = values;
  if (file === undefined || folders === undefined || folders.length === 0 || commit === undefined) {
    throw new Error(`The command needs --limits, --runs and --commit.\n${USAGE}`);
  }
  const limits = readStartLimits(file);
  if (limits === undefined) throw new Error(`The limits file ${file} does not exist.`);
  const { plans, problems } = readPlans(PLANS);
  if (problems.length > 0) throw new Error(`The plan files have problems:\n${problems.map((each) => `  ${each.path}: ${each.message}`).join("\n")}`);
  const plan = plans.find((each) => each.id === limits.plan);
  if (plan === undefined) throw new Error(`The plan "${limits.plan}" of the limits has no plan file.`);
  if (values.accept !== "true" && values.accept !== "false") throw new Error(`--accept is not true or false: ${values.accept}\n${USAGE}`);
  const found = Number(process.env["GITHUB_RUN_ATTEMPT"]);
  const attempt = Number.isSafeInteger(found) && found > 0 ? found : undefined;
  const options = {
    commit,
    accept: values.accept === "true",
    ...(values.base === undefined || values.base === "" ? {} : { base: values.base }),
    ...(values.count === undefined ? {} : { runs: Number(values.count) }),
    ...(attempt === undefined ? {} : { attempt }),
    looks: Number(values.looks),
    earlier: values.earlier.map((folder) => readJobs(folder, { latest: true })),
  };
  const result = startGateOf(limits, plan, folders.flatMap((folder) => readJobs(folder, { latest: true })), options);
  if (values.record !== undefined) {
    const env = process.env;
    const server = env["GITHUB_SERVER_URL"];
    const url = server && env["GITHUB_REPOSITORY"] && env["GITHUB_RUN_ID"] ? `${server}/${env["GITHUB_REPOSITORY"]}/actions/runs/${env["GITHUB_RUN_ID"]}` : null;
    const run = { limits: basename(file), event: env["GITHUB_EVENT_NAME"] ?? "", ref: env["GITHUB_REF"] ?? "", main: env["START_MAIN"] ?? "main", at: new Date().toISOString(), url };
    mkdirSync(dirname(values.record), { recursive: true });
    writeFileSync(values.record, `${JSON.stringify(startGateRecordOf(result, run), null, 2)}
`);
  }
  const summary = startGateSummaryOf(result);
  process.stdout.write(summary);
  const out = process.env["GITHUB_STEP_SUMMARY"];
  if (out) appendFileSync(out, summary);
  const againOut = values["again-out"];
  if (againOut !== undefined) appendFileSync(againOut, `again=${result.again === true}\n`);
  // Without the file, no job reads that a look remains. Thus only the exit code can tell that the gate has no pass.
  if (result.outcome !== "pass" && !(againOut !== undefined && result.again)) process.exitCode = 1;
};

const main = (): void => {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "gate") return gate(rest);
  throw new Error(`The command "${command ?? ""}" is not gate.\n${USAGE}`);
};

try {
  main();
} catch (error: unknown) {
  process.stderr.write(`${errorMessage(error)}\n`);
  process.exitCode = 1;
}
