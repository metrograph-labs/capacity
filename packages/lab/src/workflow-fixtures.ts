// The workflows of this repository for the tests. A change of a workflow can wait as a patch in the folder notes, because
// some tokens have no access to workflow files. The tests then read the workflows with each patch applied.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT } from "./pull-plan.ts";

/** This path is the folder of the workflows from the root of a repository. */
const WORKFLOWS = join(".github", "workflows");

/** This function gives the patches that wait in the folder `notes` of a repository, in the order of their names. */
export const patchesOf = (root: string = ROOT): readonly string[] => {
  const folder = join(root, "notes");
  if (!existsSync(folder)) return [];
  const names = readdirSync(folder).filter((name) => name.endsWith(".patch"));
  return names.sort().map((name) => join(folder, name));
};

/** A folder with the workflows, and the function that removes it. */
export interface PatchedWorkflows {
  readonly folder: string;
  readonly remove: () => void;
}

/**
 * This function copies the workflows of a repository into a new folder and applies each patch there. It throws an `Error`
 * with the text of git for a patch that does not apply. Thus a change of a workflow cannot leave an old patch in the repository.
 */
export const patchedWorkflows = (root: string = ROOT, patches: readonly string[] = patchesOf(root)): PatchedWorkflows => {
  const copy = mkdtempSync(join(tmpdir(), "workflows-"));
  const remove = (): void => rmSync(copy, { recursive: true, force: true });
  mkdirSync(join(copy, WORKFLOWS), { recursive: true });
  cpSync(join(root, WORKFLOWS), join(copy, WORKFLOWS), { recursive: true });
  for (const patch of patches) {
    // The folder is not in a repository, thus git compares only the text of the files.
    const { status, stderr } = spawnSync("git", ["apply", patch], { cwd: copy, encoding: "utf8", env: { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir() } });
    if (status !== 0) {
      remove();
      throw new Error(`The patch ${patch} does not apply: ${stderr.trim()}`);
    }
  }
  return { folder: join(copy, WORKFLOWS), remove };
};
