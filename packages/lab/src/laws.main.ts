/**
 * The command of the laws. The workflow `laws.yml` starts it in CI, because the fit of the laws of a
 * plan takes minutes.
 *
 * ```text
 * node src/laws.main.ts fit --records <folder> [--records <folder>] --out <folder> [--runs <count>] [--seed <number>]
 * ```
 *
 * - `fit` reads each manifest `timed.json` in each folder `--records` and in its subfolders, and the
 *   records of each manifest. The jobs of each plan with a law set give the laws of the plan
 *   (`lawsOf`). The jobs of the check `floor` give the noise of each law. The jobs of each plan with
 *   a start law set give its start laws (`startLawsOf`). The A/A pairs of the base give their noise.
 * - The idle records of each job give the idle bases (`idleBasesOf`). A measure with the net mark fits each point net of its base.
 *   The summary tells each bad idle record. A point with no idle base is a problem of its law.
 * - It writes each law into `<out>/<id>.law.json`, then it reads each file again with `readLaw`.
 * - It writes a summary into `GITHUB_STEP_SUMMARY`. A problem, or no law, gives the exit code 1. A known
 *   problem (the field `known` of a measure) does not.
 * - `--runs` is the count of the bootstrap runs of each fit, and `--seed` is the seed of each fit.
 *   The defaults are the defaults of `fitLaw`.
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { errorMessage, escapeMarkdown } from "@mark1russell7/text";
import { idleBasesOf } from "./idle.ts";
import { LAW_SUFFIX, readJobs, readLawFile } from "./jobs.ts";
import { lawsOf, lawsSummaryOf, type LawsOptions } from "./laws.ts";
import { readPlans } from "./plan.ts";
import { startLawsOf } from "./start-laws.ts";

/** This folder holds the plan files of the lab. */
const PLANS = fileURLToPath(new URL("../plans/", import.meta.url));

const USAGE = "node src/laws.main.ts fit --records <folder> [--records <folder>] --out <folder> [--runs <count>] [--seed <number>]";

/** This function gives a whole number from an option, or it throws. */
const wholeOf = (name: string, text: string | undefined): number | undefined => {
  if (text === undefined) return undefined;
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`--${name} is not a whole number of 1 or more: ${text}`);
  return value;
};

const fit = (args: readonly string[]): void => {
  const { values } = parseArgs({
    args: [...args],
    options: { records: { type: "string", multiple: true }, out: { type: "string" }, runs: { type: "string" }, seed: { type: "string" } },
  });
  const { records: folders, out } = values;
  if (folders === undefined || folders.length === 0 || out === undefined) throw new Error(`The command needs --records and --out.\n${USAGE}`);
  const runs = wholeOf("runs", values.runs);
  const seed = wholeOf("seed", values.seed);
  const { plans, problems } = readPlans(PLANS);
  if (problems.length > 0) throw new Error(`The plan files have problems:\n${problems.map((each) => `  ${each.path}: ${each.message}`).join("\n")}`);
  const jobs = folders.flatMap((folder) => readJobs(folder));
  const idle = idleBasesOf(jobs);
  const options: LawsOptions = { ...(runs === undefined ? {} : { runs }), ...(seed === undefined ? {} : { seed }), idle: idle.bases };
  const floors = jobs.map((job) => job.timed);
  const summaries: string[] = [];
  let count = 0;
  let failed = false;
  for (const plan of plans) {
    const own = jobs.filter((job) => job.timed.plan === plan.id);
    if ((plan.laws === undefined && plan.startLaws === undefined) || own.length === 0) continue;
    const result = plan.startLaws === undefined ? lawsOf(plan, own, floors, options) : startLawsOf(plan, own, options);
    for (const { law } of result.laws) {
      const file = join(out, `${law.id}${LAW_SUFFIX}`);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify(law, null, 2)}\n`);
      readLawFile(file);
    }
    count += result.laws.length;
    failed ||= result.problems.length > 0;
    summaries.push(lawsSummaryOf(plan.id, result));
  }
  if (summaries.length === 0) summaries.push(`No job of the ${jobs.length} jobs of the records is a job of a plan with a law set or a start law set.\n`);
  if (idle.problems.length > 0) summaries.push(`### The idle records with no idle base\n\n${idle.problems.map((each) => `- ${escapeMarkdown(each.path)}: ${escapeMarkdown(each.message)}`).join("\n")}\n`);
  const summary = summaries.join("\n");
  process.stdout.write(summary);
  const file = process.env["GITHUB_STEP_SUMMARY"];
  if (file) appendFileSync(file, summary);
  if (failed || count === 0) process.exitCode = 1;
};

const main = (): void => {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "fit") return fit(rest);
  throw new Error(`The command "${command ?? ""}" is not fit.\n${USAGE}`);
};

try {
  main();
} catch (error: unknown) {
  process.stderr.write(`${errorMessage(error)}\n`);
  process.exitCode = 1;
}
