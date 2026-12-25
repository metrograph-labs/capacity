/**
 * The command of the start brackets and the line files (CAP-114).
 *
 * ```text
 * node src/start-line.main.ts bracket --runs <folder> [--runs <folder>] --plan <id> --variable <id> --unit <unit> --measure <name> --out <file> [--case <id>]
 * node src/start-line.main.ts line <file> [<file>]
 * node src/start-line.main.ts policy <file> [<file>]
 * node src/start-line.main.ts reach <file> [<file>]
 * ```
 *
 * - `bracket` reads the jobs of each folder `--runs` with `readJobs`, as `gh run download <run>` writes them. It writes the
 *   start bracket of the plan (`startBracketOf`) into the file `--out`. The variable is a run variable of the app, and the
 *   measure is a measure of a start record, for example `heapPeak`.
 * - `line` reads the spec of each line file, and it writes the file again with the line of its brackets (`expectedStartLine`).
 *   A scale line gets the line of its laws (`expectedScaleLine`).
 * - `policy` reads the inputs of each scale policy file, and it writes the file again with the policy of the laws (`expectedScalePolicy`).
 * - `reach` reads the questions of each reach file, and it writes the file again with the answers of the laws (`expectedReachFile`).
 * - A problem gives the exit code 1 and writes no file.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { errorMessage } from "@mark1russell7/text";
import { readJobs } from "./jobs.ts";
import { readPlans } from "./plan.ts";
import { expectedScalePolicy } from "./policy-file.ts";
import { expectedReachFile } from "./reach-file.ts";
import { expectedScaleLine, isScaleLine } from "./scale-line.ts";
import { START_MEASURES, type StartMeasure } from "./start-measure.ts";
import { expectedStartLine, readStartBracket, startBracketOf } from "./start-line.ts";

/** This folder holds the plan files of the lab. */
const PLANS = fileURLToPath(new URL("../plans/", import.meta.url));

const USAGE = [
  "node src/start-line.main.ts bracket --runs <folder> [--runs <folder>] --plan <id> --variable <id> --unit <unit> --measure <name> --out <file> [--case <id>]",
  "node src/start-line.main.ts line <file> [<file>]",
  "node src/start-line.main.ts policy <file> [<file>]",
  "node src/start-line.main.ts reach <file> [<file>]",
].join("\n");

const isMeasure = (name: string): name is StartMeasure => Object.hasOwn(START_MEASURES, name);

const bracket = (args: readonly string[]): void => {
  const { values } = parseArgs({
    args: [...args],
    options: {
      runs: { type: "string", multiple: true },
      plan: { type: "string" },
      case: { type: "string" },
      variable: { type: "string" },
      unit: { type: "string" },
      measure: { type: "string" },
      out: { type: "string" },
    },
  });
  const { runs: folders, plan: id, variable, unit, measure, out } = values;
  if (folders === undefined || folders.length === 0 || id === undefined || variable === undefined || unit === undefined || measure === undefined || out === undefined) {
    throw new Error(`The command needs --runs, --plan, --variable, --unit, --measure and --out.\n${USAGE}`);
  }
  if (!isMeasure(measure)) throw new Error(`The measure "${measure}" is not a measure of a start record.`);
  const { plans, problems } = readPlans(PLANS);
  if (problems.length > 0) throw new Error(`The plan files have problems:\n${problems.map((each) => `  ${each.path}: ${each.message}`).join("\n")}`);
  const plan = plans.find((each) => each.id === id);
  if (plan === undefined) throw new Error(`The plan "${id}" has no plan file.`);
  const jobs = folders.flatMap((folder) => readJobs(folder));
  const result = startBracketOf(plan, jobs, { ...(values.case === undefined ? {} : { case: values.case }), variable: { id: variable, unit }, measure });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
  readStartBracket(out);
  for (const point of result.points) {
    process.stdout.write(`${point.id}: ${point.starts} starts, ${point.failures} failures, worst ${point.worst ?? "none"} ${result.measure.unit}, ${variable} ${point.amount ?? "none"}\n`);
  }
};

const line = (files: readonly string[]): void => {
  if (files.length === 0) throw new Error(`The command line needs one file or more.\n${USAGE}`);
  const scales = files.filter(isScaleLine).map((file) => ({ file, line: expectedScaleLine(file).expected }));
  const lines = files.filter((file) => !isScaleLine(file)).map((file) => ({ file, line: expectedStartLine(file).expected }));
  for (const { file, line: value } of scales) {
    writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
    for (const point of value.points) {
      for (const [id, hold] of Object.entries(point.holds)) process.stdout.write(`${file}: ${point.instance} holds ${hold.hold} ${id}, and ${hold.binding ?? "no limit"} binds first\n`);
    }
  }
  for (const { file, line: value } of lines) {
    writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
    for (const point of value.points) process.stdout.write(`${file}: ${point.ceiling} ${value.unit} holds ${point.hold} (${point.held}), fails at ${point.fail ?? "none"}\n`);
  }
};

const policy = (files: readonly string[]): void => {
  if (files.length === 0) throw new Error(`The command policy needs one file or more.\n${USAGE}`);
  const policies = files.map((file) => ({ file, policy: expectedScalePolicy(file).expected }));
  for (const { file, policy: value } of policies) {
    writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
    const steps = value.steps.map((step) => `${step.metric} above ${step.threshold.value} ${step.threshold.unit}`).join(", ");
    process.stdout.write(`${file}: ${value.count.low} to ${value.count.high} of ${value.instance.id}, steps: ${steps === "" ? "none" : steps}\n`);
  }
};

const reach = (files: readonly string[]): void => {
  if (files.length === 0) throw new Error(`The command reach needs one file or more.\n${USAGE}`);
  const reaches = files.map((file) => ({ file, value: expectedReachFile(file).expected }));
  for (const { file, value } of reaches) {
    writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
    if (value.answers.length === 0) process.stdout.write(`${file}: no law of the plan ${value.plan}, thus no answer\n`);
    for (const each of value.answers) {
      const past = each.extrapolated ? `, past the end of the law at ${each.end}` : "";
      process.stdout.write(`${file}: ${each.question} at ${each.reach ?? "none"} ${value.variable.unit} (${each.low ?? "none"} to ${each.high ?? "none"}) on ${each.cpu}${past}\n`);
    }
    for (const each of value.amounts ?? []) {
      const past = each.extrapolated ? ", out of the range of the law" : "";
      process.stdout.write(`${file}: ${each.need} is ${each.value} ${each.unit} (${each.low} to ${each.high}) on ${each.cpu}${past}\n`);
    }
  }
};

const main = (): void => {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "bracket") return bracket(rest);
  if (command === "line") return line(rest);
  if (command === "policy") return policy(rest);
  if (command === "reach") return reach(rest);
  throw new Error(`The command "${command ?? ""}" is not bracket, line, policy or reach.\n${USAGE}`);
};

try {
  main();
} catch (error: unknown) {
  process.stderr.write(`${errorMessage(error)}\n`);
  process.exitCode = 1;
}
