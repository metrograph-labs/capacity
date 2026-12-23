/**
 * The command of the runs on cloud machines (CAP-39). It starts no machine and no run.
 *
 * ```text
 * node src/cloud.main.ts budget --prices <prices file> --plans <id,id> --cap <amount> --unit <currency> [--jobs <count>]
 * node src/cloud.main.ts factors --laws <folder> --from <CPU model>
 * ```
 *
 * - `budget` gives the most cost of the runs of the plans on each machine type of a price list, against a monthly cap. A total
 *   above the cap gives the exit code 1. The prices are input data (`capacity-prices/1`).
 * - `factors` gives the factor of each CPU model against one CPU model, from the law files of a folder.
 * - The output is Markdown on the standard output. In CI, it is also in `GITHUB_STEP_SUMMARY`.
 */
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { readPrices } from "@mark1russell7/capacity/schema";
import { errorMessage } from "@mark1russell7/text";
import { CLOUD_JOBS, cloudBudget, cloudBudgetSummary, machineFactorSummary, machineFactors } from "./cloud.ts";
import { readLaws } from "./jobs.ts";
import { readPlans } from "./plan.ts";

const USAGE = [
  "node src/cloud.main.ts budget --prices <prices file> --plans <id,id> --cap <amount> --unit <currency> [--jobs <count>]",
  "node src/cloud.main.ts factors --laws <folder> --from <CPU model>",
].join("\n");

/** This function writes a text to the standard output and to `GITHUB_STEP_SUMMARY`. */
const tell = (summary: string): void => {
  process.stdout.write(summary);
  const file = process.env["GITHUB_STEP_SUMMARY"];
  if (file) appendFileSync(file, summary);
};

const main = (): void => {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: { prices: { type: "string" }, plans: { type: "string" }, cap: { type: "string" }, unit: { type: "string" }, jobs: { type: "string" }, laws: { type: "string" }, from: { type: "string" } },
  });
  const { prices, cap, unit, laws, from } = values;
  if (positionals[0] === "budget" && prices !== undefined && values.plans !== undefined && cap !== undefined && unit !== undefined) {
    const list = readPrices(JSON.parse(readFileSync(prices, "utf8")));
    if (list.tag === "err") throw new Error(`${prices}: ${list.error.map((each) => `${each.path}: ${each.message}`).join(" ")}`);
    const own = readPlans(fileURLToPath(new URL("../plans/", import.meta.url)));
    const plans = values.plans.split(",").map((id) => {
      const plan = own.plans.find((each) => each.id === id.trim());
      if (plan === undefined) throw new Error(`The lab has no plan "${id.trim()}".`);
      return plan;
    });
    const budget = cloudBudget(plans, list.value, { value: Number(cap), unit }, values.jobs === undefined ? CLOUD_JOBS : Number(values.jobs));
    tell(cloudBudgetSummary(budget));
    if (!budget.holds) process.exitCode = 1;
    return;
  }
  if (positionals[0] === "factors" && laws !== undefined && from !== undefined) {
    tell(machineFactorSummary(machineFactors(readLaws(laws), from)));
    return;
  }
  throw new Error(`The command needs its options.\n${USAGE}`);
};

try {
  main();
} catch (error: unknown) {
  process.stderr.write(`${errorMessage(error)}\n`);
  process.exitCode = 1;
}
