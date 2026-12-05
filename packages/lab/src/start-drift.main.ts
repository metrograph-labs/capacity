/**
 * The command of the drift check of the start limits (CAP-132). It tells when the limits of a start gate derive again.
 *
 * ```text
 * node src/start-drift.main.ts check --limits <file> [--limits <file>] --records <folder> [--today <YYYY-MM-DD>]
 * node src/start-drift.main.ts plan --limits <file> --commit <commit>
 * node src/start-drift.main.ts growth --earlier <file> --limits <file>
 * ```
 *
 * - `check` reads the start gate records of the app in the folder `--records` (`readStartGateRecords`) and gives the decision
 *   of each limits file (`startDriftOf`). It writes `derive=<JSON list of the file names to derive>` into `GITHUB_OUTPUT`.
 *   It also writes `noread=<JSON list>`: the files whose records cannot decide. Each such file gives a warning.
 *   The default of `--today` is the UTC date of the run.
 * - `plan` writes the commit `--commit` into each arm of the case of the limits, in the plan file of the lab (`withStartCommit`).
 * - `growth` compares the medians of new limits with the earlier limits (`startGrowthOf`). It writes `over=true` into
 *   `GITHUB_OUTPUT` when a median grew by more than `START_GROWTH_BUDGET`. Then the new limits need the yes of the app.
 * - Each command writes its summary into `GITHUB_STEP_SUMMARY`. A problem gives the exit code 1.
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { errorMessage } from "@mark1russell7/text";
import { readStartGateRecords, startDriftOf, startDriftSummaryOf, startGrowthOf, startGrowthSummaryOf, withStartCommit } from "./start-drift.ts";
import { readStartLimits, type StartLimits } from "./start-limits.ts";

/** This folder holds the plan files of the lab. */
const PLANS = fileURLToPath(new URL("../plans/", import.meta.url));

const USAGE = [
  "node src/start-drift.main.ts check --limits <file> [--limits <file>] --records <folder> [--today <YYYY-MM-DD>]",
  "node src/start-drift.main.ts plan --limits <file> --commit <commit>",
  "node src/start-drift.main.ts growth --earlier <file> --limits <file>",
].join("\n");

/** This function writes the summary to the standard output and to `GITHUB_STEP_SUMMARY`. */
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

/** This function reads a limits file, and throws an `Error` when it does not exist. */
const limitsAt = (file: string): StartLimits => {
  const found = readStartLimits(file);
  if (found === undefined) throw new Error(`The limits file ${file} does not exist.`);
  return found;
};

const check = (args: readonly string[]): void => {
  const { values } = parseArgs({ args: [...args], options: { limits: { type: "string", multiple: true }, records: { type: "string" }, today: { type: "string" } } });
  if (values.limits === undefined || values.limits.length === 0 || values.records === undefined) throw new Error(`The command check needs --limits and --records.\n${USAGE}`);
  const today = values.today ?? new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error(`--today is not a date of the form YYYY-MM-DD: ${today}`);
  const { records, problems } = readStartGateRecords(values.records);
  const derive: string[] = [];
  const noRead: string[] = [];
  for (const file of values.limits) {
    const drift = startDriftOf(limitsAt(file), basename(file), records, { today });
    tell(startDriftSummaryOf(drift));
    if (drift.outcome === "derive") derive.push(basename(file));
    if (drift.outcome === "no-read") noRead.push(basename(file));
  }
  if (problems.length > 0) tell(`The check ignored ${problems.length} files:\n\n${problems.map((each) => `- ${each}`).join("\n")}\n\n`);
  // A no read does not stop the check of the other files. The warning shows it on the page of the run (CAP-141).
  for (const file of noRead) process.stdout.write(`::warning title=No read of the drift check::The records cannot decide the limits ${file}. See the summary of the run.\n`);
  output("derive", JSON.stringify(derive));
  output("noread", JSON.stringify(noRead));
};

const plan = (args: readonly string[]): void => {
  const { values } = parseArgs({ args: [...args], options: { limits: { type: "string" }, commit: { type: "string" } } });
  if (values.limits === undefined || values.commit === undefined) throw new Error(`The command plan needs --limits and --commit.\n${USAGE}`);
  if (!/^[0-9a-f]{40}$/.test(values.commit)) throw new Error(`--commit is not 40 hexadecimal digits: ${values.commit}`);
  const limits = limitsAt(values.limits);
  const path = `${PLANS}${limits.plan}.json`;
  const next = withStartCommit(JSON.parse(readFileSync(path, "utf8")), limits.case, values.commit);
  writeFileSync(path, `${JSON.stringify(next, null, 2)}\n`);
  tell(`The arms of ${limits.case} in the plan ${limits.plan} start at ${values.commit}.\n`);
};

const growth = (args: readonly string[]): void => {
  const { values } = parseArgs({ args: [...args], options: { earlier: { type: "string" }, limits: { type: "string" } } });
  if (values.earlier === undefined || values.limits === undefined) throw new Error(`The command growth needs --earlier and --limits.\n${USAGE}`);
  const growths = startGrowthOf(limitsAt(values.earlier), limitsAt(values.limits));
  tell(startGrowthSummaryOf(growths));
  output("over", String(growths.some((each) => each.over)));
};

const main = (): void => {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "check") return check(rest);
  if (command === "plan") return plan(rest);
  if (command === "growth") return growth(rest);
  throw new Error(`The command "${command ?? ""}" is not check, plan or growth.\n${USAGE}`);
};

try {
  main();
} catch (error: unknown) {
  process.stderr.write(`${errorMessage(error)}\n`);
  process.exitCode = 1;
}
