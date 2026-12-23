/**
 * The command of the gates that a pull request needs (`pull-plan.ts`). It needs no Docker, and it starts no gate.
 *
 * ```text
 * node src/pull-plan.main.ts <base>
 * node src/pull-plan.main.ts --list
 * ```
 *
 * It compares the commit `base` with `HEAD`. It writes the outputs `lab`, `rigs` and `every` of the step, and a table with the
 * reason of each. An error starts each gate. `--list` writes the inputs of each part of the Lab.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { errorMessage } from "@mark1russell7/text";
import { readPlans, selectPlans } from "./plan.ts";
import { everyGate, labInputs, pullPlanOf, ROOT, type Change, type PullPlan } from "./pull-plan.ts";

const git = (...args: readonly string[]): string => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 2 ** 28, stdio: ["ignore", "pipe", "pipe"] });

/** This function gives the change between two commits. A renamed file is the old path and the new path. */
function changeBetween(base: string, head: string): Change {
  const paths = git("diff", "--name-only", "--no-renames", base, head).split("\n").filter((path) => path !== "");
  const at = (commit: string) => (path: string): string | undefined => {
    try {
      return git("show", `${commit}:${path}`);
    } catch {
      return undefined;
    }
  };
  return { paths, before: at(base), after: at(head) };
}

const inputs = (): ReturnType<typeof labInputs> => labInputs(selectPlans(readPlans(join(ROOT, "packages", "lab", "plans")).plans, { event: "pull_request", ids: [] }));

function planOf(base: string | undefined): PullPlan {
  try {
    if (base === undefined) throw new Error("the command has no base commit");
    return pullPlanOf(inputs(), changeBetween(base, "HEAD"));
  } catch (error) {
    return everyGate(`The plan has an error: ${errorMessage(error).split("\n")[0] ?? ""}`);
  }
}

const { values, positionals } = parseArgs({ allowPositionals: true, options: { list: { type: "boolean", default: false } } });
if (values.list) {
  for (const [id, { files, packages }] of Object.entries(inputs())) process.stdout.write(`${[id, ...[...files, ...packages].sort().map((each) => `  ${each}`)].join("\n")}\n`);
} else {
  const { lab, rigs, every, reasons } = planOf(positionals[0]);
  const table = ["| Gate | Start | Reason |", "| --- | --- | --- |", `| Lab | ${lab} | ${reasons.lab} |`, `| Rigs | ${String(rigs)} | ${reasons.rigs} |`, ""].join("\n");
  process.stdout.write(table);
  const { GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary } = process.env;
  if (summary) appendFileSync(summary, table);
  if (output) appendFileSync(output, `lab=${lab}\nrigs=${String(rigs)}\nevery=${String(every)}\n`);
}
