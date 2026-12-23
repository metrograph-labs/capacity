/**
 * The command of the job rules of the plans (`planRules`). It needs no Docker, and it starts no plan.
 *
 * ```text
 * node src/plan-inputs.main.ts [--plans <id,id>]
 * ```
 *
 * It writes the job rule of each plan as a JSON list on its standard output. A rule has the files that can change the records
 * of the plan. With no `--plans`, it gives each plan of the trigger `pull_request`. The selector of precise CI reads this format.
 */
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { errorMessage } from "@mark1russell7/text";
import { planRules } from "./plan-inputs.ts";
import { readPlans, selectPlans } from "./plan.ts";

try {
  const { values } = parseArgs({ options: { plans: { type: "string", default: "" } } });
  const { plans, problems } = readPlans(fileURLToPath(new URL("../plans/", import.meta.url)));
  if (problems.length > 0) throw new Error(`The plan files have problems:\n${problems.map((each) => `  ${each.path}: ${each.message}`).join("\n")}`);
  const ids = values.plans.split(",").map((id) => id.trim()).filter((id) => id !== "");
  const chosen = selectPlans(plans, { event: ids.length === 0 ? "pull_request" : "workflow_dispatch", ids });
  process.stdout.write(`${JSON.stringify(planRules(chosen), null, 2)}\n`);
} catch (error) {
  process.stderr.write(`${errorMessage(error)}\n`);
  process.exitCode = 1;
}
