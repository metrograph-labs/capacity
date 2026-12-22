/**
 * The command of the timed runs. The workflow `lab.yml` starts it. Only CI starts `measure`, because
 * it needs Docker and a quiet machine.
 *
 * ```text
 * node src/timed.main.ts plan --event <event> [--plans <id,id>] [--runs <JSON list>] [--gates true|false] [--arm <arm>=<commit>]...
 * node src/timed.main.ts gates --event <event> [--plans <id,id>] [--gates true|false]
 * node src/timed.main.ts measure --plan <id> --out <folder> [--run <number>] [--arm <arm>=<commit>]... [--models <id,id>] [--before <folder>]
 * ```
 *
 * - `plan` reads each plan file of `plans` and examines it. It writes the matrix of the workflow as
 *   JSON on its standard output: one entry for each run of each plan of the selection. With no `--runs`, each plan has
 *   its count of jobs (`Plan.jobs`).
 * - `gates` writes the ids of the gate plans of the same selection as a JSON list. The job `gate` of the workflow starts
 *   only for a list that is not empty.
 * - `--gates false` leaves the gate plans out of a selection by the event. The workflow gives it for a pull request that
 *   changes no file of the gate. The default is true.
 * - `measure` measures each case of one plan (`timePlan`) in the run `--run` of the matrix. The default
 *   run is 1. It writes the records, the raw results and the manifest into the folder. It writes a
 *   summary into `GITHUB_STEP_SUMMARY`, with a table for each start record. A verdict with a problem
 *   gives the exit code 1.
 * - `--arm` gives a new commit to one arm of each start case of the plans (`withArmCommit`). Give it one time for each arm.
 *   The workflow `start-gate.yml` measures the head of a pull request of an app and its base in this way (CAP-105).
 *   Give the same options `--arm` to `plan` and to `measure`.
 *   The commit changes the count of trees, and thus the time limit of a job.
 * - `--models` gives the CPU ids (`CPU_IDS`) of the runners that the job measures on. On a runner of another CPU model, the
 *   job measures nothing, writes no record and ends with the exit code 0. The job `lab-again` of the gate gives it (CAP-122).
 * - `--before` gives the folder of the records of the earlier jobs of the same run. When they are enough for the gate of the
 *   plan (`enoughBefore`), the job measures nothing and ends with the exit code 0. A plan that is not a gate plan and a
 *   missing folder have no effect.
 */
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { cpuEntry } from "@mark1russell7/rigor-bench";
import { benchEnv } from "@mark1russell7/rigor-bench/fresh";
import { errorMessage } from "@mark1russell7/text";
import { enoughBefore } from "./gate-enough.ts";
import { CPU_IDS } from "./laws.ts";
import { armCommitOf, matrixOf, readPlans, selectPlans, withArmCommit, type Plan } from "./plan.ts";
import type { StartRecord } from "./start-measure.ts";
import { START_RECORD_FORMAT } from "./start-record.ts";
import { summaryOf, timePlan } from "./timed.ts";

/** This folder holds the plan files of the lab. */
const PLANS = fileURLToPath(new URL("../plans/", import.meta.url));

/** This folder holds the law files of the package capacity. */
const LAWS = fileURLToPath(new URL("../../capacity/laws/", import.meta.url));

const USAGE = `node src/timed.main.ts plan --event <event> [--plans <id,id>] [--runs <JSON list>] [--gates true|false] [--arm <arm>=<commit>]...
node src/timed.main.ts gates --event <event> [--plans <id,id>] [--gates true|false]
node src/timed.main.ts measure --plan <id> --out <folder> [--run <number>] [--arm <arm>=<commit>]... [--models <id,id>] [--before <folder>]`;

/** This function gives the plan with the commit of each option `--arm`, or the plan itself with no option. */
const armed = (plan: Plan, arms: readonly string[] | undefined): Plan => (arms ?? []).reduce((each, arm) => withArmCommit(each, armCommitOf(arm)), plan);

/** This function gives the plans of the folder, or it throws with each problem of a plan file. */
const plans = () => {
  const { plans: found, problems } = readPlans(PLANS);
  if (problems.length > 0) throw new Error(`The plan files have problems:\n${problems.map((each) => `  ${each.path}: ${each.message}`).join("\n")}`);
  return found;
};

/** This function gives the ids of the option `--plans`: the ids separated by commas, with no empty id. */
const idsOf = (text: string): readonly string[] =>
  text
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id !== "");

/** This function gives the flag of the option `--gates`: true or false, with true as the default. */
const gatesOf = (text: string): boolean => {
  if (text !== "true" && text !== "false") throw new Error(`--gates is not true or false: ${text}
${USAGE}`);
  return text === "true";
};

const plan = (args: readonly string[]): void => {
  const { values } = parseArgs({ args: [...args], options: { event: { type: "string" }, plans: { type: "string", default: "" }, runs: { type: "string", default: "" }, gates: { type: "string", default: "true" }, arm: { type: "string", multiple: true } } });
  if (values.event === undefined) throw new Error(`The command needs --event.\n${USAGE}`);
  const parsed: unknown = values.runs.trim() === "" ? undefined : JSON.parse(values.runs);
  if (parsed !== undefined && !Array.isArray(parsed)) throw new Error(`--runs is not a JSON list: ${values.runs}`);
  const runs = Array.isArray(parsed) ? parsed.map(Number) : undefined;
  const chosen = selectPlans(plans(), { event: values.event, ids: idsOf(values.plans), gates: gatesOf(values.gates) }).map((each) => armed(each, values.arm));
  process.stdout.write(`${JSON.stringify(matrixOf(chosen, runs))}\n`);
};

const gates = (args: readonly string[]): void => {
  const { values } = parseArgs({ args: [...args], options: { event: { type: "string" }, plans: { type: "string", default: "" }, gates: { type: "string", default: "true" } } });
  if (values.event === undefined) throw new Error(`The command needs --event.\n${USAGE}`);
  const chosen = selectPlans(plans(), { event: values.event, ids: idsOf(values.plans), gates: gatesOf(values.gates) });
  process.stdout.write(`${JSON.stringify(chosen.filter((each) => each.gate !== undefined).map((each) => each.id))}\n`);
};

/** This function writes the reason that a job measures nothing on the output and into the summary of the job. */
const measureNothing = (text: string): void => {
  process.stdout.write(`${text}\n`);
  const file = process.env["GITHUB_STEP_SUMMARY"];
  if (file) appendFileSync(file, `${text}\n`);
};

const measure = async (args: readonly string[]): Promise<void> => {
  const { values } = parseArgs({ args: [...args], options: { plan: { type: "string" }, out: { type: "string" }, run: { type: "string", default: "1" }, arm: { type: "string", multiple: true }, models: { type: "string" }, before: { type: "string" } } });
  const { out } = values;
  if (values.plan === undefined || out === undefined) throw new Error(`The command needs --plan and --out.\n${USAGE}`);
  const run = Number(values.run);
  if (!Number.isSafeInteger(run) || run < 1) throw new Error(`--run is not a whole number of 1 or more: ${values.run}`);
  const all = plans();
  const [chosen] = selectPlans(all, { event: "workflow_dispatch", ids: [values.plan] });
  if (chosen === undefined) throw new Error(`No plan has the id "${values.plan}".`);
  const models = values.models === undefined ? undefined : idsOf(values.models);
  const cpu = benchEnv().cpu;
  const model = cpuEntry(CPU_IDS, cpu).value;
  if (models !== undefined && (model === null || !models.includes(model))) {
    measureNothing(`The runner has the CPU model ${cpu}. The job measures only on ${models.join(", ")}, thus it measures nothing.`);
    return;
  }
  const enough = values.before === undefined ? undefined : enoughBefore(chosen, all, values.before, LAWS);
  if (enough !== undefined) {
    measureNothing(enough);
    return;
  }
  const timed = await timePlan(armed(chosen, values.arm), { out, run });
  const starts = timed.files
    .map((each) => JSON.parse(readFileSync(join(out, each.record), "utf8")) as { readonly format?: unknown })
    .filter((record): record is StartRecord => record.format === START_RECORD_FORMAT);
  const startSummaries = starts.length === 0 ? [] : starts.map((await import("./start-measure.ts")).startSummaryOf);
  const summary = [summaryOf(timed), ...startSummaries].join("\n");
  process.stdout.write(summary);
  const file = process.env["GITHUB_STEP_SUMMARY"];
  if (file) appendFileSync(file, summary);
  if (timed.verdict.problems.length > 0) process.exitCode = 1;
};

const main = async (): Promise<void> => {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "plan") return plan(rest);
  if (command === "gates") return gates(rest);
  if (command === "measure") return measure(rest);
  throw new Error(`The command "${command ?? ""}" is not plan, gates or measure.\n${USAGE}`);
};

main().catch((error: unknown) => {
  process.stderr.write(`${errorMessage(error)}\n`);
  process.exitCode = 1;
});
