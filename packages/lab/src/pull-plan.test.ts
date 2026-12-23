// The gates that a pull request needs (pull-plan.ts), and the workflow that starts them (pull-request.yml).
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseWorkflow } from "@mark1russell7/conventions";
import { describe, expect, it } from "vitest";
import { readPlans, selectPlans } from "./plan.ts";
import { LAB_TITLE } from "./bench-history.ts";
import { BENCH_TRIES } from "./bench-scale.ts";
import { DATA, KNOWN, labInputs, LAB_FILE, LAB_MANIFEST, LOCK, locks, PLAN_FILES, PROGRAMS, pullPlanOf, RIGS_FILES, ROOT, type Change, type Inputs, type LabStart } from "./pull-plan.ts";

/** The time budget of a test that starts Node, in ms. */
const COMMAND_TIME = 60_000;

const { plans } = readPlans(join(ROOT, "packages", "lab", "plans"));
const inputs = labInputs(selectPlans(plans, { event: "pull_request", ids: [] }));
const lockText = readFileSync(join(ROOT, LOCK), "utf8");
const manifestText = readFileSync(join(ROOT, LAB_MANIFEST), "utf8");

/** The text of some files at the base and at the head. */
type Texts = Readonly<Record<string, readonly [before: string, after: string]>>;

/** This function gives a change of some paths. The default is no change of the lock file and the manifest. */
const changeOf = (paths: readonly string[], texts: Texts = {}): Change => {
  const all: Texts = { [LOCK]: [lockText, lockText], [LAB_MANIFEST]: [manifestText, manifestText], ...texts };
  return { paths, before: (path) => all[path]?.[0], after: (path) => all[path]?.[1] };
};
const labOf = (paths: readonly string[], texts?: Texts): LabStart => pullPlanOf(inputs, changeOf(paths, texts)).lab;

/** This function gives the manifest of the lab with some other fields. */
const manifestWith = (change: (manifest: Record<string, Record<string, string>>) => Record<string, unknown>): string =>
  JSON.stringify(change(JSON.parse(manifestText) as Record<string, Record<string, string>>));
const withRange = (name: string): string => manifestWith((manifest) => ({ ...manifest, dependencies: { ...manifest["dependencies"], [name]: "0.0.1" } }));

/** This function gives the one loaded version of a package. */
const loadedId = (name: string): string => {
  const ids = [...inputs.gates.packages].filter((each) => each.startsWith(`${name}@`));
  expect(ids).toHaveLength(1);
  return ids[0] ?? "";
};

const workflowOf = (name: string): ReturnType<typeof parseWorkflow> => parseWorkflow(name, readFileSync(join(ROOT, ".github", "workflows", name), "utf8"));
const pull = workflowOf("pull-request.yml");
const jobOf = (id: string, workflow = pull): (typeof pull.jobs)[number] => {
  const job = workflow.jobs.find((each) => each.id === id);
  if (job === undefined) throw new Error(`The workflow ${workflow.file} has no job ${id}.`);
  return job;
};

/** This hook records each path that a program reads through node:fs, one on each line of the file READS. */
const HOOK = `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { fileURLToPath } from "node:url";
const append = fs.appendFileSync;
for (const name of ["readFileSync", "readdirSync", "createReadStream"]) {
  const real = fs[name];
  fs[name] = (path, ...rest) => {
    if (typeof path === "string" || path instanceof URL) append(process.env.READS, JSON.stringify(path instanceof URL ? fileURLToPath(path) : path) + String.fromCharCode(10));
    return real(path, ...rest);
  };
}
syncBuiltinESMExports();
`;

describe("the inputs of the Lab", () => {
  it("have each program that lab.yml starts", () => {
    const code = readFileSync(join(ROOT, LAB_FILE), "utf8").replaceAll(/^\s*#.*$/gm, "");
    const named = [...new Set([...code.matchAll(/packages\/lab\/src\/([\w.-]+\.main\.ts)/g)].map((match) => match[1]))];
    // The command of the job rules decides the plan, and the command of the bench history reads the earlier runs. They make no record of a part.
    const programs = [...PROGRAMS.gates, ...PROGRAMS.plans, "plan-inputs.main.ts", "bench-history.main.ts"].filter((name) => name.endsWith(".main.ts"));
    expect(programs.sort()).toEqual(named.sort());
    expect(PLAN_FILES).toContain("packages/lab/src/plan-inputs.main.ts");
  });

  it("have each file of the repository that the programs read", { timeout: COMMAND_TIME }, () => {
    const out = mkdtempSync(join(tmpdir(), "pull-plan-"));
    const root = ROOT.replaceAll("\\", "/");
    const readsOf = (program: string, ...args: readonly string[]): readonly string[] => {
      const reads = join(out, "reads");
      writeFileSync(reads, "");
      const run = spawnSync(process.execPath, ["--import", join(out, "hook.mjs"), join(ROOT, "packages", "lab", "src", program), ...args], { cwd: ROOT, encoding: "utf8", env: { ...process.env, READS: reads } });
      expect(run.status, run.stderr).toBe(0);
      const paths = readFileSync(reads, "utf8").trim().split("\n").map((line) => (JSON.parse(line) as string).replaceAll("\\", "/"));
      return [...new Set(paths)].filter((path) => path.startsWith(root) && !path.includes("/node_modules/")).map((path) => path.slice(root.length));
    };
    const missing = (part: Inputs, paths: readonly string[]): readonly string[] =>
      // The commands read each plan file, and a pull request starts only some of the plans.
      paths.filter((path) => !/^packages\/lab\/plans(?:\/|$)/.test(path) && ![...part.files].some((each) => (each.endsWith("/") ? `${path}/`.startsWith(each) : each === path)));
    try {
      writeFileSync(join(out, "hook.mjs"), HOOK);
      const gates = [...readsOf("timed.main.ts", "plan", "--event", "pull_request"), ...readsOf("timed.main.ts", "gates", "--event", "pull_request")];
      const bench = readsOf("bench-scale.main.ts", "cases");
      expect(gates).toContain("packages/lab/plans/gate-rate.json");
      expect(missing(inputs.gates, gates)).toEqual([]);
      expect(missing(inputs.plans, bench)).toEqual([]);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  it("name only files and folders that are in the repository", () => {
    const names = [...DATA.gates, ...DATA.plans, ...PLAN_FILES, ...RIGS_FILES, LAB_FILE, LAB_MANIFEST, LOCK, ...inputs.gates.files, ...inputs.plans.files];
    expect(names.filter((path) => !existsSync(join(ROOT, path)))).toEqual([]);
  });

  it("have the subjects of the plans of a pull request, and not the subjects of the other plans", () => {
    expect(inputs.gates.files).toContain("packages/lab/src/subject/node-http-service.ts");
    // Only the entry of the subject loads the service runner.
    expect([...inputs.gates.packages].filter((id) => id.startsWith("@mark1russell7/service@"))).toHaveLength(1);
    expect(inputs.gates.files).toContain("packages/capacity/src/gate.ts");
    expect([...inputs.gates.files].filter((path) => path.includes("alerts"))).toEqual([]);
  });

  it("refuse a plan with a start case, because the module does not know its files", () => {
    const start = plans.filter((plan) => plan.id === "alerts-start-gate");
    expect(start).toHaveLength(1);
    expect(() => labInputs(start)).toThrow("has a start case");
  });
});

describe("the plan of a change", () => {
  it.each([
    ["the subject", "packages/lab/src/subject/node-http.ts"],
    ["the cell", "packages/lab/src/cell.ts"],
    ["the gate of the model", "packages/capacity/src/gate.ts"],
    ["the document service", "packages/documents/src/calls.ts"],
    ["a plan of a gate", "packages/lab/plans/gate-rate.json"],
    ["the plan of the laws of a gate", "packages/lab/plans/rate.json"],
    ["the plan of the noise floor", "packages/lab/plans/floor.json"],
    ["a law", "packages/capacity/laws/new-law.json"],
    ["the plan itself", "packages/lab/src/pull-plan.ts"],
    ["the job rules of the plans", "packages/lab/src/plan-inputs.ts"],
  ])("starts each gate for a change of %s", (_part, path) => {
    expect(labOf(["docs/ROADMAP.md", path])).toBe("gates");
  });

  it.each(["packages/lab/src/bench-scale.ts", "packages/capacity/compositions/new.json", "packages/lab/bench-changes.json", "packages/lab/plans/control.json"])("starts the plans with no gate for a change of %s", (path) => {
    expect(labOf([path])).toBe("plans");
  });

  it.each([
    "README.md",
    "packages/lab/README.md",
    "packages/lab/src/cell.test.ts",
    "packages/lab/src/start-gate.ts",
    "packages/lab/src/runner-load.main.ts",
    "packages/lab/plans/age.json",
    "packages/lab/plans/alerts-start-gate.json",
    "packages/capacity/limits/new.json",
    "packages/site/src/new.ts",
    ".changeset/new-fox.md",
    ".github/workflows/security.yml",
  ])("starts nothing for a change of only %s", (path) => {
    expect(pullPlanOf(inputs, changeOf([path]))).toMatchObject({ lab: "none", rigs: false });
  });

  it.each(["packages/new/src/index.ts", "packages/lab/tsconfig.json", "new.config.js", "packages/lab/new.json", "scripts/new.ts"])("starts each gate for the unknown path %s", (path) => {
    expect(pullPlanOf(inputs, changeOf(["README.md", path]))).toEqual({ lab: "gates", rigs: true, every: true, reasons: { lab: path, rigs: path } });
  });

  it("leaves out no plan for a change of a file that decides the plan, and lets the choice of the plans read any other change", () => {
    for (const path of PLAN_FILES) expect(pullPlanOf(inputs, changeOf([path]))).toMatchObject({ lab: "gates", every: true });
    for (const path of ["packages/lab/src/cell.ts", "packages/lab/plans/gate-rate.json", LAB_FILE, "README.md"]) expect(pullPlanOf(inputs, changeOf([path])).every).toBe(false);
  });

  it("starts the smoke run for a change of lab.yml", () => {
    expect(labOf([LAB_FILE])).toBe("smoke");
  });

  it("starts the smoke run for a new version of a package that the programs load", () => {
    const id = loadedId("@mark1russell7/harness");
    expect(locks(lockText, id)).toBe(true);
    const base = lockText.replaceAll(id, "@mark1russell7/harness@0.0.1");
    expect(labOf([LOCK], { [LOCK]: [base, lockText] })).toBe("smoke");
  });

  it("starts nothing for a new version of a package that no program loads", () => {
    const id = /\n {2}'?(vitest@[\d.]+)/.exec(lockText)?.[1] ?? "";
    expect(inputs.gates.packages.has(id) || inputs.plans.packages.has(id)).toBe(false);
    expect(id).not.toBe("");
    expect(labOf([LOCK], { [LOCK]: [lockText.replaceAll(id, "vitest@0.0.1"), lockText] })).toBe("none");
  });

  it("finds each loaded package in the lock file of the head", () => {
    // A package of the workspace is not in the lock file, and its files are in the inputs.
    for (const part of [inputs.gates, inputs.plans]) expect([...part.packages].filter((id) => !locks(lockText, id))).toEqual([]);
  });

  it("starts each gate for a new range of a package that the gates load, and nothing for another range", () => {
    const now = (text: string): Texts => ({ [LAB_MANIFEST]: [manifestText, text] });
    expect(labOf([LAB_MANIFEST, LOCK], now(withRange("@mark1russell7/harness")))).toBe("gates");
    expect(labOf([LAB_MANIFEST, LOCK], now(withRange("ws")))).toBe("none");
    expect(labOf([LAB_MANIFEST], now(manifestWith((manifest) => ({ ...manifest, version: "0.2.0" }))))).toBe("none");
  });

  it("starts each gate for a manifest that gives another file to an import", () => {
    const now = manifestWith((manifest) => ({ ...manifest, main: "./src/other.ts" }));
    expect(labOf([LAB_MANIFEST], { [LAB_MANIFEST]: [manifestText, now] })).toBe("gates");
  });

  it("starts the check of the rig records only for their files", () => {
    for (const path of RIGS_FILES) expect(pullPlanOf(inputs, changeOf([path]))).toMatchObject({ lab: "none", rigs: true });
  });

  it("knows the files of the inputs by a class or as an input", () => {
    // A path outside the classes starts each gate. Such a file in the inputs is safe, but it hides the part that reads it.
    const files = [...inputs.gates.files, ...inputs.plans.files].filter((path) => !path.endsWith("/"));
    expect(files.filter((path) => !KNOWN.some((known) => known.test(path)))).toEqual([]);
  });

  it("starts each gate when the command has an error", { timeout: COMMAND_TIME }, () => {
    const out = mkdtempSync(join(tmpdir(), "pull-plan-"));
    try {
      const output = join(out, "output");
      const run = spawnSync(process.execPath, [join(ROOT, "packages", "lab", "src", "pull-plan.main.ts"), "no-such-commit"], { encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: join(out, "summary") } });
      expect(run.status, run.stderr).toBe(0);
      expect(readFileSync(output, "utf8")).toBe("lab=gates\nrigs=true\nevery=true\n");
      expect(run.stdout).toContain("The plan has an error");
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});

describe("the workflow of pull requests", () => {
  const text = readFileSync(join(ROOT, ".github", "workflows", "pull-request.yml"), "utf8");

  it("starts when a draft becomes ready, and a newer push cancels the run", () => {
    expect(text).toContain("types: [opened, synchronize, reopened, ready_for_review]");
    expect(pull.concurrency).toMatchObject({ cancelInProgress: true });
  });

  it("starts only the job ci on a draft, with the input draft", () => {
    for (const id of ["give-way", "security", "lab", "rigs", "ci-ok"]) expect({ id, if: jobOf(id).if }).toEqual({ id, if: expect.stringContaining("!github.event.pull_request.draft") as string });
    expect(jobOf("ci").if).toBe("${{ !cancelled() && (github.event.pull_request.draft || needs.give-way.result == 'success') }}");
    expect(jobOf("ci").with).toEqual({ draft: "${{ github.event.pull_request.draft }}" });
  });

  it("gives a draft only the job checks of ci.yml, and a release each job", () => {
    const ci = workflowOf("ci.yml");
    expect(jobOf("ci", ci).with).toEqual({ changesets: "${{ !inputs.draft }}", "release-check": "${{ !inputs.draft }}", "release-window": "${{ !inputs.draft }}" });
    expect(jobOf("site", ci).if).toBe("${{ !inputs.draft }}");
    expect(readFileSync(join(ROOT, ".github", "workflows", "ci.yml"), "utf8")).toMatch(/ draft:\n(?: {8}.*\n)*? {8}default: false\n/);
  });

  it("starts lab and rigs from the plan, and the plan reads the change of the merge", () => {
    // The job lab starts for each ready change. With the start "none", only its job Lab OK reads the bench of the earlier heads.
    expect(jobOf("lab").if).toBe("${{ !github.event.pull_request.draft }}");
    expect(jobOf("lab").with).toEqual({ start: "${{ needs.give-way.outputs.lab }}", every: "${{ needs.give-way.outputs.every }}" });
    expect(jobOf("rigs").if).toContain("needs.give-way.outputs.rigs != 'false'");
    expect(jobOf("give-way").steps.map((step) => step.run)).toContain("node packages/lab/src/pull-plan.main.ts HEAD^1");
  });

  it("gives a draft no check with the name of the check of the ruleset", () => {
    // GitHub does not compute the name of a skipped job. A plain name "CI OK" is then a pass on a draft.
    expect(jobOf("ci-ok").name).toBe("${{ github.event.pull_request.draft && 'The gates wait for ready' || 'CI OK' }}");
    expect([...jobOf("ci-ok").needs].sort()).toEqual(pull.jobs.map((job) => job.id).filter((id) => id !== "ci-ok").sort());
  });

  const pass = { "give-way": "success", ci: "success", security: "success", lab: "success", rigs: "success" };
  const skips = { ...pass, lab: "skipped", rigs: "skipped" };
  it.each<readonly [name: string, results: Readonly<Record<string, string>>, lab: string, rigs: string, status: number]>([
    ["each job passed", pass, "gates", "true", 0],
    ["the plan skips lab and rigs", skips, "none", "false", 0],
    ["lab skipped, and the plan needs it", skips, "gates", "false", 1],
    ["lab skipped, and the plan has no output", skips, "", "false", 1],
    ["rigs skipped, and the plan needs it", skips, "none", "true", 1],
    ["ci skipped", { ...pass, ci: "skipped" }, "none", "false", 1],
    ["security failed", { ...skips, security: "failure" }, "none", "false", 1],
    ["lab failed", { ...pass, lab: "failure" }, "smoke", "true", 1],
    ["lab failed, and the plan does not need it", { ...skips, lab: "failure" }, "none", "false", 1],
    ["ci stopped", { ...pass, ci: "cancelled" }, "gates", "true", 1],
  ])("CI OK: %s", { timeout: COMMAND_TIME }, (_name, results, lab, rigs, status) => {
    const out = mkdtempSync(join(tmpdir(), "ci-ok-"));
    try {
      const needs = JSON.stringify(Object.fromEntries(Object.entries(results).map(([id, result]) => [id, { result, outputs: {} }])));
      const run = spawnSync("bash", ["-eo", "pipefail", "-c", jobOf("ci-ok").steps[0]?.run ?? "exit 9"], { cwd: out, encoding: "utf8", env: { ...process.env, NEEDS: needs, LAB: lab, RIGS: rigs } });
      expect(run.status, run.stdout + run.stderr).toBe(status);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  it("lab.yml starts its parts from the input start", () => {
    const lab = readFileSync(join(ROOT, LAB_FILE), "utf8");
    expect(lab).toMatch(/\n {6}match: .*inputs\.start == 'gates' \|\| inputs\.start == 'plans'/);
    expect(lab).toMatch(/\n {6}gate: .*github\.event_name != 'pull_request' \|\| inputs\.start == 'gates'\)/);
    expect(lab).toMatch(/\n {6}smoke: .*inputs\.start == 'smoke'/);
  });

  it("lab.yml leaves out a plan only for a change with the input every = false", () => {
    // The step plan gets no record when the step selection does not start. Then each plan starts (choosePlansFrom).
    const steps = jobOf("plan", workflowOf("lab.yml")).steps.filter((step) => step.uses.endsWith("/select") || step.run.includes("plan-inputs.main.ts"));
    expect(steps).toHaveLength(2);
    for (const step of steps) expect(step.if).toBe("${{ github.event_name == 'pull_request' && needs.changes.outputs.match == 'true' && inputs.every == 'false' }}");
    expect(readFileSync(join(ROOT, LAB_FILE), "utf8")).toMatch(/\n {10}SELECTION: \$\{\{ steps\.selection\.outputs\.file \}\}\n/);
  });

  it("lab.yml starts no part for inputs that passed before, and keeps the stamp only after a pass of the plans", () => {
    const lab = readFileSync(join(ROOT, LAB_FILE), "utf8");
    // Each part: without this condition, a schedule or a rebase with the same inputs starts the timed runs again.
    for (const part of ["match", "gate", "smoke"]) expect(lab).toMatch(new RegExp(`\\n {6}${part}: .* && steps\\.pass\\.outputs\\.hit != 'true' && 'true' \\|\\| 'false' \\}\\}\\n`));
    const ok = lab.slice(lab.indexOf("\n  lab-ok:\n"));
    const save = ok.indexOf("mode: save");
    expect(ok.indexOf("/.github/actions/gate-summary@")).toBeGreaterThan(0);
    expect(save).toBeGreaterThan(ok.indexOf("/.github/actions/gate-summary@"));
    // A smoke run starts one job of one plan, so it is not a pass of the plans.
    expect(ok).toContain("- if: needs.changes.outputs.match == 'true' && needs.changes.outputs.stamp != ''\n");
  });

  it("lab.yml has a try of the bench for each look of the gate, so a case with no read at 24 rounds gets the look of 48", () => {
    const lab = workflowOf("lab.yml");
    const jobsWith = (command: string): readonly (readonly [string, string])[] =>
      lab.jobs.flatMap((job) => job.steps.filter((step) => step.run.includes(`bench-scale.main.ts ${command} `)).map((step) => [job.id, step.run] as const));
    const [tries, gates] = [jobsWith("measure"), jobsWith("gate")];
    expect([tries.length, gates.length]).toEqual([BENCH_TRIES, BENCH_TRIES]);
    for (const [index, [gate, run]] of gates.entries()) {
      expect(jobOf(gate, lab).needs).toContain(tries[index]?.[0]);
      // Each gate before the last one hands its cases with no read to the next try. The last gate decides.
      expect([gate, run.includes("--again-out")]).toEqual([gate, index < BENCH_TRIES - 1]);
      const next = tries[index + 1];
      if (next === undefined) continue;
      const job = jobOf(next[0], lab);
      expect(job.needs).toContain(gate);
      expect(job.if).toContain(`needs.${gate}.outputs.again != '[]'`);
      expect(next[1]).toContain(`--try ${index === 0 ? "2" : '"$TRY"'} `);
      expect(next[1]).toContain('--rounds "$ROUNDS"');
    }
    expect(jobOf("lab-ok", lab).needs).toEqual(expect.arrayContaining([...tries, ...gates].map(([id]) => id)));
  });

  it("lab.yml reads the bench of the earlier heads in each run, before it keeps the stamp", () => {
    const lab = readFileSync(join(ROOT, LAB_FILE), "utf8");
    const { steps } = jobOf("lab-ok", workflowOf("lab.yml"));
    const at = steps.findIndex((step) => step.run === "node packages/lab/src/bench-history.main.ts");
    expect(steps[at]?.if).toBe("${{ !cancelled() }}");
    const actionAt = (name: string): number => steps.findIndex((step) => step.uses.endsWith(`/${name}`));
    expect(actionAt("gate-summary")).toBeGreaterThan(actionAt("pnpm-install"));
    expect(at).toBeGreaterThan(actionAt("gate-summary"));
    expect(actionAt("pass-stamp")).toBeGreaterThan(at);
    const ok = lab.slice(lab.indexOf("\n  lab-ok:\n"));
    for (const line of ["      actions: read", "          GH_TOKEN: ${{ github.token }}", "          NEEDS: ${{ toJSON(needs) }}", "          START: ${{ inputs.start }}"]) expect(ok).toContain(`\n${line}\n`);
    // The reason of a skip for two equal arms, and the title of a dispatch with a named base.
    expect(lab).toContain("\n      equal: ${{ steps.arms.outputs.equal }}\n");
    expect(lab).toContain(`format('${LAB_TITLE}, the bench against {0}', inputs.base) || '${LAB_TITLE}' }}`);
  });
});
