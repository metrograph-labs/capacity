/**
 * The command of the gate of the laws. The job `gate` of the workflow `lab.yml` starts it after the jobs of the plans.
 *
 * ```text
 * node src/gate.main.ts --records <folder> [--records <folder>] [--laws <folder>] [--latest] [--again-out <file>] [--again <folder>]
 * ```
 *
 * - It reads each manifest `timed.json` in each folder `--records` and in its subfolders, and the records of each manifest.
 * - Each gate plan with a job in the records gets its gate (`planGate`). The laws are the law files of the folder
 *   `--laws`. The default folder is the folder `laws` of the package capacity. The idle records of the jobs give the idle
 *   bases of a law net of its idle base (`idleBasesOf`).
 * - It writes a summary into `GITHUB_STEP_SUMMARY` (`gateSummaryOf`), and a gate line with `writeGateLine` of
 *   `@mark1russell7/rigor-bench`. The gate line of a plan that must pass is an error, and of a plan that must block a warning.
 *   With `--again-out`, the gate line of a gate with no read is a warning: the second look decides.
 * - The exit code is 1 when a gate does not give the outcome that its plan expects (`expectedOf`). No job of a gate plan
 *   also gives the exit code 1, because a gate with no read is not a pass.
 * - With `--again-out`, a gate with no read and no block does not decide. The command appends the matrix `again` of
 *   `gateAgainOf` to the file, for example `GITHUB_OUTPUT`. The job `lab-again` measures it. Each other wrong outcome gives the exit code 1.
 * - With `--again`, the records of the folder are the jobs of the second look. The first look is the gate of the jobs of
 *   `--records`. The second look keeps each case that the first look decided, and tests the others with all jobs (`planGate`).
 */
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gateLine, jobModels, writeGateLine } from "@mark1russell7/rigor-bench";
import { errorMessage } from "@mark1russell7/text";
import { gateAgainOf } from "./gate-again.ts";
import { keepRecord, lawRecordCases } from "./gate-records.ts";
import { gateSummaryOf, planGate, type PlanGate } from "./gate.ts";
import { idleBasesOf } from "./idle.ts";
import { readAgainJobs, readJobs, readLaws } from "./jobs.ts";
import { readPlans } from "./plan.ts";

/** This folder holds the plan files of the lab. */
const PLANS = fileURLToPath(new URL("../plans/", import.meta.url));

/** This folder holds the law files of the package capacity. */
const LAWS = fileURLToPath(new URL("../../capacity/laws/", import.meta.url));

const USAGE = "node src/gate.main.ts --records <folder> [--records <folder>] [--laws <folder>] [--latest] [--again-out <file>] [--again <folder>]";

const main = (): void => {
  const { values } = parseArgs({ args: process.argv.slice(2), options: { records: { type: "string", multiple: true }, laws: { type: "string" }, latest: { type: "boolean" }, again: { type: "string" }, "again-out": { type: "string" } } });
  const folders = values.records;
  if (folders === undefined || folders.length === 0) throw new Error(`The command needs --records.\n${USAGE}`);
  const { plans, problems } = readPlans(PLANS);
  if (problems.length > 0) throw new Error(`The plan files have problems:\n${problems.map((each) => `  ${each.path}: ${each.message}`).join("\n")}`);
  const latest = values.latest === true;
  const jobs = folders.flatMap((folder) => readJobs(folder, { latest }));
  const again = values.again === undefined ? { jobs: [] } : readAgainJobs(values.again, { latest });
  const second = again.jobs;
  const all = [...jobs, ...second];
  const laws = readLaws(values.laws ?? LAWS);
  const summary = process.env["GITHUB_STEP_SUMMARY"];
  const write = (text: string): void => {
    process.stdout.write(text);
    if (summary) appendFileSync(summary, text);
  };
  if (again.reason !== undefined) {
    write(`${again.reason} An again job measures only on a runner of its CPU models, so a runner of another model gives no record. The gate keeps the first look.
`);
  }
  const gates = plans.filter((plan) => plan.gate !== undefined && all.some((job) => job.timed.plan === plan.id));
  if (gates.length === 0) {
    write(`No job of the ${all.length} jobs of the records is a job of a gate plan. A gate with no read is not a pass.\n`);
    process.exitCode = 1;
    return;
  }
  const results: PlanGate[] = [];
  for (const plan of gates) {
    const lawPlan = plans.find((each) => each.id === plan.gate?.laws);
    if (lawPlan === undefined) throw new Error(`The plan "${plan.id}" names the plan "${plan.gate?.laws ?? ""}" of its laws, and no plan has that id.`);
    const first = planGate(plan, lawPlan, jobs, laws, { idle: idleBasesOf(jobs).bases });
    const decided = first.gate.cases.length > 0 ? { decided: first.gate.cases } : {};
    const result = second.length === 0 ? first : planGate(plan, lawPlan, all, laws, { idle: idleBasesOf(all).bases, ...decided });
    results.push(result);
    write(gateSummaryOf(result));
    const title = `The gate of the plan ${plan.id} (it must ${result.expected})`;
    const enforced = result.expected === "pass" && !(values["again-out"] !== undefined && result.gate.outcome === "no read");
    const line = gateLine(result.gate.cases, {
      title,
      enforced,
      ...(result.gate.cases.length === 0 && result.unread.length > 0 ? { reason: result.unread[0]!.reason } : {}),
      models: jobModels(result.cpus.map((cpu) => ({ cpu }))),
    });
    writeGateLine(line, { summary: undefined });
    keepRecord({ gate: `lab-${plan.id}`, title, enforced, cases: lawRecordCases(result.gate.cases) });
    if (result.gate.outcome !== result.expected && values["again-out"] === undefined) {
      process.stderr.write(`The gate of the plan ${plan.id} gives "${result.gate.outcome}". The plan expects "${result.expected}".\n`);
      process.exitCode = 1;
    }
  }
  const againOut = values["again-out"];
  if (againOut === undefined) return;
  const { entries, problems: wrong } = gateAgainOf(results, plans, laws);
  const named = [...new Set(entries.map((each) => each.plan))].join(", ");
  if (entries.length > 0) write(`\nThe gate has no read yet, so ${entries.length} new jobs measure the plans ${named} again. The second look decides.\n`);
  for (const each of wrong) process.stderr.write(`${each}\n`);
  appendFileSync(againOut, `again=${JSON.stringify(entries)}\n`);
  if (wrong.length > 0) process.exitCode = 1;
};

try {
  main();
} catch (error: unknown) {
  process.stderr.write(`${errorMessage(error)}\n`);
  process.exitCode = 1;
}
