/**
 * The A/A proof of the bench (bench-run.ts): with one commit in the two arms, the gate finds no difference. No test here
 * reads a clock. The child of a small repository gives a time from a fact: did the child already use the modules of its arm?
 * This fact is the cause of the offset of the bench, and it does not change with the load of the machine.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { freshArms } from "@mark1russell7/rigor-bench/fresh";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { benchArms, benchCheckouts, measureBench, type BenchRunOptions } from "./bench-run.ts";
import { AA_ARM, BASE_ARM, BENCH_ROUNDS, BENCH_SLOTS, benchGate, benchSummaryOf, HEAD_ARM, type BenchCase, type BenchRecord } from "./bench-scale.ts";
import { modulesOf, ROOT } from "./pull-plan.ts";

/** The time budget of a test that starts the children of two jobs, in ms. */
const RUN_TIME = 120_000;

/** The time of a case with modules that the child did not use, and with modules that it used, in ms. The second is 12 % less. */
const COLD = 100;
const WARM = 88;

/** The files of a small repository. As the child of the bench does, its child uses the package of the work tree before it times its arm. */
const FILES: Readonly<Record<string, string>> = {
  "packages/capacity/src/index.ts": `let calls = 0;\nexport const work = (): number => 7;\nexport const use = (): number => (calls += 1);\n`,
  "packages/lab/src/child.ts": `import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { use } from "../../capacity/src/index.ts";
use();
const api = (await import(pathToFileURL(join(process.cwd(), "packages", "capacity", "src", "index.ts")).href)) as { use: () => number; work: () => number };
process.stdout.write(JSON.stringify({ ms: api.use() === 1 ? ${COLD} : ${WARM}, hash: String(api.work()) }) + "\\n");
`,
};

let scratch = "";
let repo = "";
const git = (...args: readonly string[]): string => execFileSync("git", ["-C", repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { encoding: "utf8" });

beforeAll(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "bench-run-test-")));
  repo = join(scratch, "repo");
  for (const [path, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  git("init", "--quiet");
  git("add", ".");
  git("commit", "--quiet", "--no-gpg-sign", "-m", "one");
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const CASE: BenchCase = { id: "x", run: (api) => (api as unknown as { work: () => number }).work() };

/** This function gives the options of a run of the small repository with one commit in the two arms. */
const optionsOf = (slot: number): BenchRunOptions => ({
  repo,
  base: "HEAD",
  scratch: mkdtempSync(join(scratch, "arms-")),
  command: [process.execPath, join(repo, "packages", "lab", "src", "child.ts")],
  setup: [],
  case: CASE,
  rounds: BENCH_ROUNDS,
  slot,
  try: 1,
});

describe("the A/A proof of the bench", () => {
  it("finds no difference for one commit in the two arms", { timeout: RUN_TIME }, async () => {
    const records: BenchRecord[] = [];
    for (let slot = 1; slot <= BENCH_SLOTS; slot += 1) records.push(await measureBench(optionsOf(slot)));
    for (const record of records) {
      expect(record.commits.head).toBe(record.commits.base);
      expect(record.processes).toHaveLength(3 * BENCH_ROUNDS);
      expect(record.processes.filter((each) => each.ms !== COLD)).toEqual([]);
    }
    const { read, commits, missing } = benchGate(records, ["x"]);
    expect(read.cases[0]).toMatchObject({ baseMs: COLD, headMs: COLD, ratio: 1, outcome: "within", same: true });
    expect([read.gate.outcome, read.bothWays, missing]).toEqual(["pass", true, []]);
    expect(benchSummaryOf(read, commits)).toContain("this run is an A/A proof");
  });

  it("finds the difference of a head arm in the work tree, the old form", { timeout: RUN_TIME }, async () => {
    const records: BenchRecord[] = [];
    for (let slot = 1; slot <= BENCH_SLOTS; slot += 1) {
      const options = optionsOf(slot);
      const checkouts = await benchCheckouts(options);
      const arms = benchArms({ base: checkouts.base, head: { ...checkouts.head, cwd: repo } }, "x");
      const run = await freshArms({ arms, aa: [BASE_ARM, AA_ARM], rounds: BENCH_ROUNDS });
      await checkouts.remove();
      const commits = { base: checkouts.base.commit, head: checkouts.head.commit };
      records.push({ format: "capacity-bench-scale/1", case: "x", commits, env: run.env, rounds: run.rounds, processes: run.processes, aa: run.aa, same: true, hashes: { base: "7", head: "7" }, slot, try: 1 });
    }
    const { read } = benchGate(records, ["x"]);
    expect(read.cases[0]).toMatchObject({ baseMs: COLD, headMs: WARM, outcome: "beyond" });
    expect(read.gate.outcome).toBe("block");
    // The gate of two different commits has one direction, thus it does not find a head that is too fast.
    const oneWay = records.map((each) => ({ ...each, commits: { ...each.commits, base: "a".repeat(40) } }));
    expect(benchGate(oneWay, ["x"]).read.gate.outcome).toBe("pass");
  });
});

describe("the checkouts of the arms", () => {
  it("are two folders with the same steps, and no arm is the work tree", { timeout: RUN_TIME }, async () => {
    const options = { ...optionsOf(1), setup: [["git", "status", "--short"]] };
    const checkouts = await benchCheckouts(options);
    const arms = benchArms(checkouts, "x");
    expect(arms.map((each) => [each.id, each.cwd])).toEqual([
      [BASE_ARM, join(options.scratch, "base")],
      [AA_ARM, join(options.scratch, "base")],
      [HEAD_ARM, join(options.scratch, "head")],
    ]);
    expect(new Set(arms.map((each) => JSON.stringify(each.command))).size).toBe(1);
    await checkouts.remove();
    expect(readdirSync(options.scratch)).toEqual([]);
  });

  it("go away when the head has a problem", { timeout: RUN_TIME }, async () => {
    const options = optionsOf(1);
    await expect(benchCheckouts({ ...options, head: "no-such-commit" })).rejects.toThrow("no-such-commit");
    expect(existsSync(join(options.scratch, "base"))).toBe(false);
    expect(git("worktree", "list").trim().split("\n")).toHaveLength(1);
  });

  it("are necessary: the real child loads modules of the package capacity of the work tree", () => {
    const own = modulesOf(["./bench-scale.child.ts"]).filter((path) => path.startsWith(join(ROOT, "packages", "capacity", "src")));
    expect(own.length).toBeGreaterThan(0);
  });
});
