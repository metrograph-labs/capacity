/**
 * The command of the gate of the start laws. It tells if the laws of a start ladder hold at a new commit of the app.
 *
 * ```text
 * node src/start-law-gate.main.ts --plan <plan> [--plan <plan>] --runs <folder> [--runs <folder>] --commit <commit> [--laws <folder>]
 * ```
 *
 * - Each `--plan` is a plan with start laws, for example `alerts-start-persons`. Its jobs measured the plan with the arm at `--commit`.
 * - Each folder `--runs` holds the artifacts of the jobs, as `gh run download <run>` writes them. The command reads the latest try of each job.
 * - `--laws` is the folder of the law files. The default is the folder `laws` of the package `capacity`.
 * - The command writes the summary into `GITHUB_STEP_SUMMARY` and a gate line for each plan.
 *   It writes a gate record for each plan (`keepRecord`). A block or a no read gives the exit code 1.
 */
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gateLine, jobModels, writeGateLine } from "@mark1russell7/rigor-bench";
import { errorMessage } from "@mark1russell7/text";
import { keepRecord, lawRecordCases } from "./gate-records.ts";
import { gateSummaryOf } from "./gate.ts";
import { readJobs, readLaws } from "./jobs.ts";
import { readPlans } from "./plan.ts";
import { startLawGateOf } from "./start-law-gate.ts";

/** This folder holds the plan files of the lab. */
const PLANS = fileURLToPath(new URL("../plans/", import.meta.url));

/** This folder holds the law files of the package capacity. */
const LAWS = fileURLToPath(new URL("../../capacity/laws/", import.meta.url));

const USAGE = "node src/start-law-gate.main.ts --plan <plan> [--plan <plan>] --runs <folder> [--runs <folder>] --commit <commit> [--laws <folder>]";

const main = (): void => {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: { plan: { type: "string", multiple: true }, runs: { type: "string", multiple: true }, commit: { type: "string" }, laws: { type: "string" } },
  });
  const { plan: ids = [], runs: folders = [], commit } = values;
  if (ids.length === 0 || folders.length === 0 || commit === undefined) throw new Error(`The command needs --plan, --runs and --commit.\n${USAGE}`);
  const { plans, problems } = readPlans(PLANS);
  if (problems.length > 0) throw new Error(`The plan files have problems:\n${problems.map((each) => `  ${each.path}: ${each.message}`).join("\n")}`);
  const jobs = folders.flatMap((folder) => readJobs(folder, { latest: true }));
  const laws = readLaws(values.laws ?? LAWS);
  const out = process.env["GITHUB_STEP_SUMMARY"];
  for (const id of ids) {
    const plan = plans.find((each) => each.id === id);
    if (plan === undefined) throw new Error(`No plan file has the id "${id}".`);
    const result = startLawGateOf(plan, jobs, laws, { commit });
    const summary = gateSummaryOf(result);
    process.stdout.write(summary);
    if (out) appendFileSync(out, summary);
    const reason = result.unread[0]?.reason ?? `No job of the records measured the plan "${id}".`;
    const title = `The gate of the start laws of the plan ${id} at ${commit.slice(0, 7)}`;
    const line = gateLine(result.gate.cases, {
      title,
      enforced: true,
      ...(result.gate.cases.length === 0 ? { reason } : {}),
      models: jobModels(result.cpus.map((cpu) => ({ cpu }))),
    });
    writeGateLine(line, { summary: undefined });
    keepRecord({ gate: `start-law-${id}`, title, enforced: true, cases: lawRecordCases(result.gate.cases) });
    if (result.gate.outcome !== "pass") process.exitCode = 1;
  }
};

try {
  main();
} catch (error: unknown) {
  process.stderr.write(`${errorMessage(error)}\n`);
  process.exitCode = 1;
}
