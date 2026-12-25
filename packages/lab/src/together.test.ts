import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { catalogForm, checkComposition, checkLaw, formOf, type Law } from "@mark1russell7/capacity";
import { describe, expect, it } from "vitest";
import type { Case } from "./case.ts";
import { LOAD_UNITS, designCases, designProblems, gridProblems, loadOfCase } from "./grid.ts";
import { readCompositions, readLawFile } from "./jobs.ts";
import { BASE, EPYC, OPTIONS, OTHER, runOf, timedOf, wave } from "./law-fixtures.ts";
import type { LawJob } from "./manifest.ts";
import { MAX_JOB_MINUTES, planMinutes, readPlans } from "./plan.ts";
import { RUN_MEASURES, type CaseRecord } from "./record.ts";
import { LADDERS, RATE_LADDER, TOGETHER_BASE, TOGETHER_DESIGN, TOGETHER_GRID, TOGETHER_MEASURES, togetherComposition, togetherOf, togetherSummaryOf, type TogetherMeasure } from "./together.ts";

const { plans, problems: planFaults } = readPlans(fileURLToPath(new URL("../plans/", import.meta.url)));
const planOf = (id: string) => plans.find((each) => each.id === id)!;
const ALL = [RATE_LADDER, ...LADDERS];
const MODEL = "epyc-7763";
const MEASURE_UNITS: Readonly<Record<TogetherMeasure, string>> = { "cpu.request": RUN_MEASURES["cpu.request"], "memory.high": RUN_MEASURES["memory.high"], "latency.p50": "ms" };

/** The true level of each measure at the base point, and the true change for one unit of each variable. */
const LEVEL: Readonly<Record<TogetherMeasure, number>> = { "cpu.request": 0.4, "memory.high": 60_000_000, "latency.p50": 2 };
const SLOPES: Readonly<Record<TogetherMeasure, Readonly<Record<string, number>>>> = {
  "cpu.request": { rate: 0.0001, work: 0.001, body: 0.000_000_5 },
  "memory.high": { heap: 1, concurrency: 20_000 },
  "latency.p50": { wait: 1, work: 0.001 },
};
const at = (measure: TogetherMeasure, load: Readonly<Record<string, number>>, product: number): number =>
  ALL.reduce((sum, { variable, base }) => sum + (SLOPES[measure][variable] ?? 0) * (load[variable]! - base), LEVEL[measure]) + (measure === "cpu.request" ? product * (load["body"]! - 16) * (load["work"]! - 100) : 0);

/** This function gives the law of one ladder: `base + slope · x`, with the true constants. */
const ladderLaw = (measure: TogetherMeasure, { plan, variable, base }: (typeof ALL)[number]): Law => {
  const range = TOGETHER_GRID.find((each) => each.id === variable)!;
  const slope = SLOPES[measure][variable] ?? 0;
  const constants = slope === 0 ? [LEVEL[measure]] : [LEVEL[measure] - slope * base, slope];
  return {
    format: "capacity-law/1",
    id: `node-http/${plan}/${MODEL}/${measure}`,
    title: `The law of ${measure} over ${variable}`,
    subject: "node-http",
    measure: { id: measure, unit: MEASURE_UNITS[measure] },
    variables: [{ id: variable, unit: LOAD_UNITS[variable], min: Math.min(base, range.min), max: range.max, scale: range.scale }],
    conditions: { "cpu.model": EPYC },
    form: formOf(catalogForm(slope === 0 ? "constant" : "linear")!, { variable }),
    constants: constants.map((value, index) => ({ id: ["base", "slope"][index]!, value })),
    replicates: Array.from({ length: 200 }, (_, row) => constants.map((value, column) => value * (1 + 0.001 * wave(row, column, 1)))),
    fit: { method: "a law of a test", residual: "relative", residuals: Array.from({ length: 60 }, (_, row) => 0.02 * wave(row, 5, 2)), losers: [] },
    evidence: { runs: [runOf(1)] },
    noise: { floor: 0.01, cpu: EPYC, runs: [runOf(10)] },
  };
};
const LAWS = TOGETHER_MEASURES.flatMap((measure) => ALL.filter((each) => each.measures?.includes(measure) ?? true).map((each) => ladderLaw(measure, each)));

/** This function gives five jobs of the plan with the true value of each measure and a small noise. */
const jobsOf = (product: number, cpu = EPYC): readonly LawJob[] =>
  Array.from({ length: 5 }, (_, job) => ({
    timed: timedOf("together", runOf(60), cpu, `2026-12-22T06:0${job}:00Z`),
    records: (planOf("together").cases as readonly Case[]).map((value, index): CaseRecord => {
      const load = loadOfCase(value, TOGETHER_DESIGN.variables);
      const measures = Object.fromEntries(TOGETHER_MEASURES.map((measure, k) => [measure, { value: at(measure, load, product) * (1 + 0.01 * wave(index, job, k)), unit: MEASURE_UNITS[measure] }]));
      return { ...BASE, case: value, machine: { ...BASE.machine, cpu }, runs: BASE.runs.map((run) => ({ ...run, measures: { ...run.measures, ...measures } })) };
    }),
  }));

describe("the plan of the variables together", () => {
  it("has the cases of the design, and each case has no problem", () => {
    expect(planFaults).toEqual([]);
    expect(gridProblems(TOGETHER_GRID)).toEqual([]);
    expect(designProblems(TOGETHER_BASE, TOGETHER_DESIGN, TOGETHER_GRID)).toEqual([]);
    expect(planOf("together").cases).toEqual(designCases(TOGETHER_BASE, TOGETHER_DESIGN, TOGETHER_GRID));
    expect(planOf("together").laws).toBeUndefined();
    for (const id of ["together", "base-rate", "heap", "alloc"]) expect(planMinutes(planOf(id))).toBeLessThan(MAX_JOB_MINUTES);
  });

  it("stays in the range of each ladder, and each ladder has its base as a rung and a law of each measure", () => {
    for (const { plan, variable, base, measures } of ALL) {
      const own = planOf(plan);
      const rungs = (own.cases as readonly Case[]).map((each) => loadOfCase(each, [variable])[variable]!);
      const range = TOGETHER_GRID.find((each) => each.id === variable)!;
      expect(rungs, plan).toContain(base);
      expect(range.min, plan).toBeGreaterThanOrEqual(base);
      expect(range.max, plan).toBeLessThanOrEqual(Math.max(...rungs));
      expect(own.laws?.variable.id, plan).toBe(variable);
      expect(own.laws?.measures.map((each) => each.id), plan).toEqual(expect.arrayContaining([...(measures ?? TOGETHER_MEASURES)]));
      expect(new Set((own.cases as readonly Case[]).map((each) => each.subject))).toEqual(new Set(["node-http"]));
    }
  });

  it("has the base amount of each other ladder in each case of the ladder of the rate", () => {
    const other = Object.fromEntries(LADDERS.map(({ variable, base }) => [variable, base]));
    for (const each of planOf(RATE_LADDER.plan).cases as readonly Case[]) expect(loadOfCase(each, LADDERS.map(({ variable }) => variable))).toEqual(other);
  });

  it("keeps the queue of each case stable: no case needs more than 0.65 cores for its work", () => {
    for (const each of planOf("together").cases as readonly Case[]) {
      const { rate, work, wait, concurrency } = loadOfCase(each, ["rate", "work", "wait", "concurrency"]) as Record<string, number>;
      expect((rate! * work!) / 1_000_000).toBeLessThan(0.65);
      expect((rate! * wait!) / 1000).toBeLessThan(concurrency!);
    }
  });
});

describe("the check of the composed laws", () => {
  it("holds for each measure when no two variables have a cost together", () => {
    const together = togetherOf(jobsOf(0), LAWS, OPTIONS);
    expect(together.problems).toEqual([]);
    expect(together.results.map((each) => [each.measure, each.check.holds, each.law])).toEqual(TOGETHER_MEASURES.map((measure) => [measure, true, undefined]));
    expect(together.results.flatMap((each) => checkComposition(each.composition))).toEqual([]);
    const [cpu, memory, latency] = together.results.map((each) => each.ranking.ranks[0]?.id);
    expect([cpu, memory, latency]).toEqual(["work", "heap", "wait"]);
    expect(togetherSummaryOf(together)).toContain("not necessary");
  });

  it("fails for the CPU time when two variables have a cost together, and gives a correct law of that pair", () => {
    const together = togetherOf(jobsOf(0.000_000_01), LAWS, OPTIONS);
    expect(together.problems).toEqual([]);
    const [cpu, ...others] = together.results;
    expect(others.every((each) => each.check.holds)).toBe(true);
    expect(cpu!.check.holds).toBe(false);
    expect(cpu!.pairs?.ranks[0]?.pair).toEqual(["body", "work"]);
    expect(checkLaw(cpu!.law!)).toEqual([]);
    expect(cpu!.law).toMatchObject({ id: `node-http/together/${MODEL}/cpu.request`, evidence: { runs: [runOf(60)] }, conditions: { "cpu.model": EPYC } });
    expect(cpu!.law!.constants[0]!.value).toBeCloseTo(0.000_000_01, 9);
    expect(togetherSummaryOf(together)).toContain("body × work");
  });

  it("names each missing law, a job that it did not use, and a CPU model with no id", () => {
    const missing = togetherOf(jobsOf(0), LAWS.filter((law) => !law.id.includes("/heap/")), OPTIONS);
    expect(missing.results).toEqual([]);
    expect(missing.problems.map((each) => each.message)).toEqual(TOGETHER_MEASURES.map((measure) => expect.stringContaining(`node-http/heap/${MODEL}/${measure}.`)));
    const local = jobsOf(0).map((job) => ({ ...job, timed: { ...job.timed, run: null } }));
    const none = togetherOf(local, LAWS, OPTIONS);
    expect(none.skipped).toHaveLength(5);
    expect(none.problems.map((each) => each.code)).toEqual(["job"]);
    expect(togetherSummaryOf(none)).toContain("The jobs with no points");
    expect(togetherOf(jobsOf(0, OTHER), LAWS, OPTIONS).problems.map((each) => each.code)).toEqual(["cpu"]);
  });

  it("compares the points on another Node only with the laws on that Node", () => {
    const jobs = jobsOf(0).map((job) => ({ ...job, records: job.records.map((record) => ({ ...record, case: { ...record.case, subject: "node-http-node26", node: `node:26.3.0-alpine@sha256:${"a".repeat(64)}` } })) }));
    const together = togetherOf([...jobsOf(0), ...jobs], LAWS, OPTIONS);
    // the points of the lab have their results, and the other points name the laws that are not there
    expect(together.results.map((each) => each.composition.subject)).toEqual(TOGETHER_MEASURES.map(() => "node-http"));
    expect(together.problems).toHaveLength(TOGETHER_MEASURES.length);
    for (const each of together.problems) expect(each.message).toContain(`node-http-node26/base-rate/${MODEL}/`);
  });

  it("leaves the work out of the composition of the memory, because its ladder has no law of the memory", () => {
    expect(togetherComposition("node-http", MODEL, "memory.high").terms).toHaveLength(LADDERS.length);
    expect(togetherComposition("node-http", MODEL, "cpu.request").terms).toHaveLength(LADDERS.length + 1);
  });
});

describe("the command fit with the jobs of the plan together", () => {
  it("writes the composition of each measure and the law of the pair, and reads the laws of the ladders from --before", () => {
    const root = mkdtempSync(join(tmpdir(), "capacity-together-"));
    try {
      const [records, before, out] = ["records", "before", "out"].map((name) => join(root, name)) as [string, string, string];
      for (const law of LAWS) {
        const file = join(before, `${law.id}.law.json`);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, JSON.stringify(law));
      }
      jobsOf(0.000_000_01).forEach(({ timed, records: all }, job) => {
        const folder = join(records, `job-${job}`);
        mkdirSync(folder, { recursive: true });
        all.forEach((record, index) => writeFileSync(join(folder, `${index}.json`), JSON.stringify(record)));
        writeFileSync(join(folder, "timed.json"), JSON.stringify({ ...timed, files: all.map((record, index) => ({ case: record.case.id, record: `${index}.json`, result: "" })) }));
      });
      const command = fileURLToPath(new URL("./laws.main.ts", import.meta.url));
      const run = spawnSync(process.execPath, [command, "fit", "--records", records, "--out", out, "--before", before, "--runs", "40"], { encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: "" } });
      expect(run.stderr).toBe("");
      expect(run.status).toBe(0);
      expect(run.stdout).toContain("### The variables together");
      expect(readCompositions(out).map((each) => each.measure.id).sort()).toEqual([...TOGETHER_MEASURES].sort());
      expect(readLawFile(join(out, `node-http/together/${MODEL}/cpu.request.law.json`)).form.id).toBe("product");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
