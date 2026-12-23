import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { planInputs, planRules } from "./plan-inputs.ts";
import { readPlans, type Plan } from "./plan.ts";
import { isStartCase } from "./start.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const { plans } = readPlans(fileURLToPath(new URL("../plans/", import.meta.url)));
const planOf = (id: string): Plan => plans.find((each) => each.id === id)!;

/** One plan bundles its subject and the program. The first plan needs approximately 1 s. */
const TIME = 60_000;

/** This function gives the files of the repository that a child process loads and reads while it evaluates a module text. */
const traceOf = (script: string): readonly string[] => {
  const folder = mkdtempSync(join(tmpdir(), "capacity-trace-"));
  try {
    const out = join(folder, "trace.json");
    execFileSync(process.execPath, ["--import", pathToFileURL(join(ROOT, "packages/lab/src/trace-reads.fixture.ts")).href, "--input-type=module", "-e", script], {
      cwd: join(ROOT, "packages/lab/src"),
      env: { ...process.env, TRACE_OUT: out },
      stdio: ["ignore", "ignore", "inherit"],
    });
    return (JSON.parse(readFileSync(out, "utf8")) as readonly string[])
      .map((path) => relative(ROOT, path).split(sep).join("/"))
      .filter((path) => !path.startsWith("..") && !path.split("/").includes("node_modules") && path.includes("/") && !path.includes("[eval"));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
};

/** This function gives the files that no path of the rule covers. */
const missing = (files: readonly string[], paths: readonly string[]): readonly string[] =>
  files.filter((file) => !paths.some((path) => posix.matchesGlob(file, path)));

describe("planInputs", () => {
  it("gives a rule for each plan file, and each path is there", () => {
    const rules = planRules(plans);
    expect(rules.map((each) => each.job)).toEqual(plans.map((each) => `lab/${each.id}`));
    for (const rule of rules) {
      expect(rule.paths.filter((path) => !existsSync(join(ROOT, path.replace(/\/\*\*$/, ""))))).toEqual([]);
      expect(rule.paths.filter((path) => path.endsWith(".test.ts") || path.endsWith(".md"))).toEqual([]);
    }
  }, TIME);

  it("leaves the code of a start out of each plan of load, and the subject of the load out of each plan of a start", () => {
    for (const plan of plans) {
      const paths = planInputs(plan);
      const starts = plan.cases.some(isStartCase);
      for (const path of ["packages/lab/src/start-measure.ts", "packages/lab/src/start-app.ts", "packages/lab/src/subject/app-start.main.ts", "packages/lab/src/swap.main.ts"]) expect([plan.id, path, paths.includes(path)]).toEqual([plan.id, path, starts]);
      if (starts && plan.cases.every(isStartCase)) expect(paths).not.toContain("packages/lab/src/subject/node-http.ts");
    }
  }, TIME);

  it("gives a gate plan the plan of its laws, the plan of the noise floor and the law files", () => {
    const gate = plans.find((each) => each.gate !== undefined)!;
    expect(planInputs(gate)).toEqual(expect.arrayContaining([`packages/lab/plans/${gate.gate!.laws}.json`, "packages/lab/plans/floor.json", "packages/capacity/laws/**"]));
    expect(planInputs(planOf("rate"))).not.toContain("packages/capacity/laws/**");
  }, TIME);

  it("throws for a lazy import that no plan declares", () => {
    expect(() => planInputs(planOf("rate"), {})).toThrow(/start-measure\.ts/);
  }, TIME);

  it.each(["rate", "overhead", "parts-loops", "runs-open"])("covers each file that the program and the cells of the plan %s read", (id) => {
    // The child loads the program with no plan command, and it makes the cell of each case. A cell reads the files of its subject.
    const files = traceOf(`
      process.argv.splice(1, 9, "timed.main.ts", "plan", "--event", "workflow_dispatch", "--plans", "${id}");
      await import("./timed.main.ts");
      const { cellOf } = await import("./cell.ts");
      const { readFileSync } = await import("node:fs");
      for (const value of JSON.parse(readFileSync("../plans/${id}.json", "utf8")).cases) cellOf(value, { cpus: 4 });
    `);
    expect(files).toContain("packages/lab/src/timed.ts");
    // The program reads each plan file to find a problem. Only the file of the plan can change its records.
    const others = plans.filter((each) => each.id !== id).map((each) => `packages/lab/plans/${each.id}.json`);
    expect(missing(files.filter((file) => !others.includes(file)), planInputs(planOf(id)))).toEqual([]);
    // The check finds a gap: with no subject files in the rule, the trace has them.
    expect(missing(files, planInputs(planOf(id)).filter((path) => !path.includes("/subject/"))).length).toBeGreaterThan(0);
  }, TIME);

  it("covers each file that the code of a start loads", () => {
    const files = traceOf('await import("./timed.ts"); await import("./start-measure.ts"); await import("./swap.ts");');
    expect(files).toContain("packages/lab/src/start-app.ts");
    expect(missing(files, planInputs(planOf("alerts-start-app")))).toEqual([]);
  }, TIME);
});
