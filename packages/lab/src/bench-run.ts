/**
 * The run of one case of the bench of the scale query: the checkouts of its arms, their children and the record.
 *
 * Each arm has a checkout of its own, and `checkoutArm` of `@mark1russell7/rigor-bench` makes the two in the same way. No arm
 * is the work tree. The child of the bench is a file of the work tree, and it loads modules of the package capacity there.
 * An arm in the work tree shares those modules with the child, and the other arm loads a second copy. Then the
 * two arms have different times for the same code: 10 to 14 % in the case `reach` of alerts.
 */
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { checkoutArm, freshArms, type ArmProcess, type CaseArm, type CheckoutArm } from "@mark1russell7/rigor-bench/fresh";
import { AA_ARM, BASE_ARM, BENCH_FORMAT, HEAD_ARM, resultHash, type BenchApi, type BenchCase, type BenchRecord } from "./bench-scale.ts";

/** The checkouts of the two arms, and the function that removes them. */
export interface BenchCheckouts {
  readonly base: CheckoutArm;
  readonly head: CheckoutArm;
  readonly remove: () => Promise<void>;
}

/** The options of the checkouts of the arms. */
export interface BenchCheckoutOptions {
  /** The folder of the repository. */
  readonly repo: string;
  /** The commit of the base arm. */
  readonly base: string;
  /** The commit of the head arm. The default is `HEAD`. */
  readonly head?: string;
  /** This folder gets the folders `base` and `head`. */
  readonly scratch: string;
  /** The command of each child. The two arms start the same command. */
  readonly command: readonly string[];
  /** The commands that install a checkout. */
  readonly setup: readonly (readonly string[])[];
}

/** This function makes the checkouts of the two arms with the same steps. When the second one fails, it removes the first one. */
export const benchCheckouts = async ({ repo, base, head = "HEAD", scratch, command, setup }: BenchCheckoutOptions): Promise<BenchCheckouts> => {
  const armOf = (id: string, commit: string, folder: string): Promise<CheckoutArm> => checkoutArm({ id, commit, dir: join(scratch, folder), command, setup, repo });
  const first = await armOf(BASE_ARM, base, "base");
  try {
    const second = await armOf(HEAD_ARM, head, "head");
    return {
      base: first,
      head: second,
      remove: async () => {
        await second.remove();
        await first.remove();
      },
    };
  } catch (error) {
    await first.remove();
    throw error;
  }
};

/** This function gives the three arms of a case: the base, the second base arm of the A/A pair, and the head. */
export const benchArms = ({ base, head }: Pick<BenchCheckouts, "base" | "head">, id: string): readonly CaseArm[] => [
  { id: BASE_ARM, case: id, command: base.command, cwd: base.cwd },
  { id: AA_ARM, case: id, command: base.command, cwd: base.cwd },
  { id: HEAD_ARM, case: id, command: head.command, cwd: head.cwd },
];

/** This function imports the package capacity of the checkout at `root`. */
const apiAt = async (root: string): Promise<BenchApi> => (await import(pathToFileURL(join(root, "packages", "capacity", "src", "index.ts")).href)) as BenchApi;

/** The options of the run of one case. */
export interface BenchRunOptions extends BenchCheckoutOptions {
  readonly case: BenchCase;
  readonly rounds: number;
  /** The slot and the try of the job. */
  readonly slot: number;
  readonly try: number;
  /** This function gets each child when it ends. */
  readonly onProcess?: (each: ArmProcess) => void;
  /** This function gets each warning of the run. */
  readonly onWarning?: (warning: string) => void;
}

/**
 * This function measures one case, and gives its record. Each round starts one fresh child for the base, the head and the
 * second base arm. The function also operates the case one time in this process on each checkout, and compares the two values.
 */
export const measureBench = async (options: BenchRunOptions): Promise<BenchRecord> => {
  const { case: found, rounds, slot, onProcess, onWarning } = options;
  const checkouts = await benchCheckouts(options);
  try {
    const { base, head } = checkouts;
    const hashes = { base: resultHash(found.run(await apiAt(base.cwd))), head: resultHash(found.run(await apiAt(head.cwd))) };
    const run = await freshArms({
      arms: benchArms(checkouts, found.id),
      aa: [BASE_ARM, AA_ARM],
      rounds,
      warmUp: 1,
      job: found.id,
      ...(onProcess === undefined ? {} : { onProcess }),
    });
    for (const warning of run.warnings) onWarning?.(warning);
    return {
      format: BENCH_FORMAT,
      case: found.id,
      commits: { base: base.commit, head: head.commit },
      env: run.env,
      rounds: run.rounds,
      processes: run.processes,
      aa: run.aa,
      same: hashes.base === hashes.head,
      hashes,
      slot,
      try: options.try,
    };
  } finally {
    await checkouts.remove();
  }
};
