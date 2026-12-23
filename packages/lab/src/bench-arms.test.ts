// The content of the two arms of the bench (bench-arms.ts), and the step of lab.yml that starts no bench for two equal arms.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseWorkflow } from "@mark1russell7/conventions";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { armContent, armsRead, armsSummary, BENCH_PACKAGE } from "./bench-arms.ts";
import { BENCH_PROGRAMS, LAB_FILE, ROOT } from "./pull-plan.ts";

/** The time budget of a test that starts a process, in ms. */
const COMMAND_TIME = 60_000;

/** The files of a small checkout with the shape of this repository: the programs, the package capacity, one npm package and the data. */
const FILES: Readonly<Record<string, string>> = {
  "packages/lab/src/bench-scale.main.ts": `import { cases } from "./cases.ts";\nconsole.log(cases);\n`,
  "packages/lab/src/bench-scale.child.ts": `import type { Other } from "./types.ts";\nimport { cases } from "./cases.ts";\nexport const child: Other = cases;\n`,
  "packages/lab/src/cases.ts": `export const cases = ["fit"];\n`,
  "packages/lab/src/types.ts": `export type Other = readonly string[];\n`,
  "packages/lab/src/cell.ts": `export const cell = 1;\n`,
  "packages/lab/README.md": `The lab.\n`,
  "packages/lab/bench-changes.json": `{}\n`,
  "packages/lab/bench-limits.json": `{}\n`,
  "packages/capacity/src/index.ts": `export { fit } from "./fit.ts";\n`,
  "packages/capacity/src/fit.ts": `import { sum } from "numbers";\nexport const fit = sum;\n`,
  "packages/capacity/laws/a.json": `{ "id": "a" }\n`,
  "packages/capacity/compositions/one/b.json": `{ "id": "b" }\n`,
  "node_modules/numbers/package.json": `{ "name": "numbers", "version": "1.0.0", "type": "module", "main": "index.js" }\n`,
  "node_modules/numbers/index.js": `export const sum = (a, b) => a + b;\n`,
};

let scratch = "";
beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), "bench-arms-test-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** This function writes a checkout with some other files, and gives the content of its arm. */
const contentWith = (other: Readonly<Record<string, string>> = {}): ReturnType<typeof armContent> => {
  const root = mkdtempSync(join(scratch, "checkout-"));
  for (const [path, text] of Object.entries({ ...FILES, ...other })) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return armContent(root);
};

describe("the content of the two arms", () => {
  it("is equal for the same bytes in two folders", () => {
    const [base, head] = [contentWith(), contentWith()];
    expect(armsRead(base, head)).toEqual({ equal: true, reason: "The two arms load the same 10 files.", base: base.hash, head: head.hash });
    expect(base.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each([
    "packages/lab/src/bench-scale.main.ts",
    "packages/lab/src/bench-scale.child.ts",
    "packages/lab/src/cases.ts",
    "packages/lab/bench-changes.json",
    "packages/lab/bench-limits.json",
    "packages/capacity/src/index.ts",
    "packages/capacity/src/fit.ts",
    "packages/capacity/laws/a.json",
    "packages/capacity/compositions/one/b.json",
    "node_modules/numbers/index.js",
  ])("is different for one more byte in %s", (path) => {
    const read = armsRead(contentWith(), contentWith({ [path]: `${FILES[path] ?? ""}\n` }));
    expect(read).toMatchObject({ equal: false, reason: `1 files are different. The first is ${path}.` });
    expect(read.base).not.toBe(read.head);
  });

  it("is different for a new law, and for a law that only the base has", () => {
    const more = { "packages/capacity/laws/new.json": "{}\n" };
    expect(armsRead(contentWith(), contentWith(more)).equal).toBe(false);
    expect(armsRead(contentWith(more), contentWith()).equal).toBe(false);
  });

  it.each(["packages/lab/README.md", "packages/lab/src/cell.ts", "packages/lab/src/types.ts"])("is equal for a change of %s, because the bench does not load it", (path) => {
    expect(armsRead(contentWith(), contentWith({ [path]: `${FILES[path] ?? ""}\n` })).equal).toBe(true);
  });

  it("has an error for a checkout with no package capacity", () => {
    expect(() => contentWith({ "packages/capacity/src/index.ts": `export * from "./gone.ts";\n` })).toThrow("gone.ts");
  });

  it("holds the programs, the package and the data of this repository", () => {
    const paths = Object.keys(armContent(ROOT).files);
    expect(paths).toEqual(expect.arrayContaining([...BENCH_PROGRAMS.map((name) => `packages/lab/src/${name}`), BENCH_PACKAGE, "packages/capacity/src/fit.ts", "packages/capacity/src/scale.ts"]));
    for (const folder of ["packages/capacity/laws/", "packages/capacity/compositions/", "node_modules/.pnpm/"]) expect(paths.some((path) => path.startsWith(folder))).toBe(true);
    // The rule itself is not a part of an arm: the bench does not load it.
    expect(paths.filter((path) => /bench-arms|pull-plan/.test(path))).toEqual([]);
  });

  it("gives the two hashes in the summary", () => {
    const text = armsSummary({ equal: true, reason: "The two arms load the same 10 files.", base: "aa", head: "bb" });
    expect(text).toContain("| Base | `aa` |\n| Head | `bb` |");
    expect(text).toContain("the bench does not start");
  });
});

describe("the command", () => {
  it("starts the bench when it cannot compare the arms", { timeout: COMMAND_TIME }, () => {
    const output = join(scratch, "output");
    const run = spawnSync(process.execPath, [join(ROOT, "packages", "lab", "src", "bench-arms.main.ts"), "no-such-commit"], { encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: join(scratch, "summary") } });
    expect(run.status, run.stderr).toBe(0);
    expect(readFileSync(output, "utf8")).toBe("equal=false\nbase=\nhead=\n");
    expect(run.stdout).toContain("The compare has an error");
  });
});

describe("the job plan of lab.yml", () => {
  const plan = parseWorkflow("lab.yml", readFileSync(join(ROOT, LAB_FILE), "utf8")).jobs.find((job) => job.id === "plan");
  const script = plan?.steps.map((step) => step.run ?? "").find((run) => run.includes("bench-scale.main.ts cases")) ?? "exit 9";

  /** This function starts the step with a program `node` that gives a matrix of one job, and gives the status and the output `bench`. */
  const benchOf = (env: Readonly<Record<string, string>>, cases = '[{"case":"fit"}]'): { readonly status: number | null; readonly bench: string | undefined } => {
    const folder = mkdtempSync(join(scratch, "step-"));
    const output = join(folder, "output");
    writeFileSync(output, "");
    writeFileSync(join(folder, "node"), `#!/bin/bash\ncase "$*" in *"bench-scale.main.ts cases"*) echo '${cases}' ;; *) echo '[{"plan":"control"}]' ;; esac\n`);
    chmodSync(join(folder, "node"), 0o755);
    const run = spawnSync("bash", ["-e", "-c", script], { encoding: "utf8", env: { PATH: `${folder}:${process.env["PATH"] ?? ""}`, GITHUB_OUTPUT: output, EVENT: "pull_request", PLANS: "", RUNS: "", BENCH: "", GATES: "true", SMOKE: "false", EQUAL: "", ...env } });
    return { status: run.status, bench: /^bench=(.*)$/m.exec(readFileSync(output, "utf8"))?.[1] };
  };

  it("compares the arms of a pull request with the base of its merge commit", () => {
    expect(plan?.steps.map((step) => step.run)).toContain('node packages/lab/src/bench-arms.main.ts "$BASE"');
    expect(readFileSync(join(ROOT, LAB_FILE), "utf8")).toContain("EQUAL: ${{ steps.arms.outputs.equal }}");
  });

  it.each([
    ["starts no bench for two equal arms", { EQUAL: "true" }, "[]"],
    ["starts the bench for two different arms", { EQUAL: "false" }, '[{"case":"fit"}]'],
    ["starts the bench when the compare has no output", { EQUAL: "" }, '[{"case":"fit"}]'],
    ["starts the bench of a dispatch", { EVENT: "workflow_dispatch", BENCH: "only" }, '[{"case":"fit"}]'],
  ])("%s", { timeout: COMMAND_TIME }, (_name, env, bench) => {
    expect(benchOf(env)).toEqual({ status: 0, bench });
  });

  it("stops for an empty bench of two different arms", { timeout: COMMAND_TIME }, () => {
    expect(benchOf({ EQUAL: "false" }, "[]")).toEqual({ status: 1, bench: undefined });
  });
});
