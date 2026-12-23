/**
 * The command that compares the two arms of the bench (`bench-arms.ts`). It times nothing.
 *
 * ```text
 * node src/bench-arms.main.ts <base>
 * ```
 *
 * It makes a git worktree of the commit `base` and installs it, as the bench does. Then it compares the content of that checkout
 * with the content of this checkout. It writes the outputs `equal`, `base` and `head` of the step, and a table with the two hashes.
 * An error gives `equal=false`, thus the bench starts.
 */
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkoutArm } from "@mark1russell7/rigor-bench/fresh";
import { errorMessage } from "@mark1russell7/text";
import { armContent, armsRead, armsSummary, type ArmsRead } from "./bench-arms.ts";
import { ROOT } from "./pull-plan.ts";

const compare = async (commit: string | undefined): Promise<ArmsRead> => {
  const scratch = mkdtempSync(join(tmpdir(), "bench-arms-"));
  try {
    if (commit === undefined) throw new Error("the command has no base commit");
    const base = await checkoutArm({ id: "base", commit, dir: join(scratch, "base"), command: ["node"], setup: [["pnpm", "install", "--frozen-lockfile"]], repo: ROOT });
    try {
      return armsRead(armContent(base.cwd), armContent(ROOT));
    } finally {
      await base.remove();
    }
  } catch (error) {
    return { equal: false, reason: `The compare has an error: ${errorMessage(error).split("\n")[0] ?? ""}.` };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
};

const read = await compare(process.argv[2]);
const text = armsSummary(read);
process.stdout.write(text);
const { GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary } = process.env;
if (summary) appendFileSync(summary, text);
if (output) appendFileSync(output, `equal=${String(read.equal)}\nbase=${read.base ?? ""}\nhead=${read.head ?? ""}\n`);
