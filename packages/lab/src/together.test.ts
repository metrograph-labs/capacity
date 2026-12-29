import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { catalogForm, checkComposition, checkLaw, formOf, type Law } from "@mark1russell7/capacity";
import { describe, expect, it } from "vitest";
import type { Case } from "./case.ts";
import { LOAD_UNITS, designCases, designProblems, gridProblems, loadOfCase } from "./grid.ts";
import { readCompositions, readLawFile, readLaws } from "./jobs.ts";
import { LAW_CPU } from "./law-runs.ts";
import { BASE, EPYC, OPTIONS, OTHER, runOf, timedOf, wave } from "./law-fixtures.ts";
import type { LawJob } from "./manifest.ts";
import { MAX_JOB_MINUTES, planMinutes, readPlans } from "./plan.ts";
import { RUN_MEASURES, type CaseRecord } from "./record.ts";
import {
  DESIGN_CONDITION,
  LADDERS,
  RATE_LADDER,
  TOGETHER_BASE,
  TOGETHER_DESIGN,
  TOGETHER_GRID,
  TOGETHER_MEASURES,
  TOGETHER_PLAN,
  TOGETHER_PREDICTIONS,
  ladderLawsOf,
  ladderLawsSummaryOf,
  togetherComposition,
  togetherOf,
  togetherSharesOf,
  togetherSummaryOf,
  type TogetherMeasure,
} from "./together.ts";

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

const PLAN_CASES = planOf("together").cases as readonly Case[];

/** This function gives the cases of a design with the seed `seed`. */
const casesOf = (seed: string): readonly Case[] => designCases({ ...TOGETHER_BASE, arrivals: { arrivals: "poisson", seed } }, { ...TOGETHER_DESIGN, seed }, TOGETHER_GRID);

/** This function gives five jobs of the plan with the true value of each measure and a small noise. */
const jobsOf = (product: number, cpu = EPYC, cases = PLAN_CASES, run = 60): readonly LawJob[] =>
  Array.from({ length: 5 }, (_, job) => ({
    timed: timedOf("together", runOf(run), cpu, `2026-12-22T06:0${job}:00Z`),
    records: cases.map((value, index): CaseRecord => {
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

  it("passes on a design with a new seed when the law of the pair is a term, and fails there with no such term", () => {
    const product = 0.000_000_01;
    const pair = togetherOf(jobsOf(product), LAWS, OPTIONS).results[0]!.law!;
    expect(pair.conditions[DESIGN_CONDITION]).toBe(TOGETHER_DESIGN.seed);
    const next = jobsOf(product, EPYC, casesOf("together-2"), 61);
    const cpuOf = (laws: readonly Law[]) => togetherOf(next, laws, OPTIONS).results.find((each) => each.measure === "cpu.request")!;
    expect(cpuOf(LAWS).check.holds).toBe(false);
    const passed = cpuOf([...LAWS, pair]);
    expect(passed.check.holds).toBe(true);
    expect(passed.law).toBeUndefined();
    expect(passed.composition.terms.at(-1)).toEqual({ law: pair.id, over: "each" });
    expect(checkComposition(passed.composition)).toEqual([]);
    expect(togetherSummaryOf({ results: [passed], skipped: [], problems: [] })).toContain("hold, with the term body × work".replaceAll(",", "\\,"));
  });

  it("gives a second law its own id when the term of the first pair is not sufficient", () => {
    const pair = togetherOf(jobsOf(0.000_000_01), LAWS, OPTIONS).results[0]!.law!;
    // the cost of the pair is three times the cost of the first law
    const [cpu] = togetherOf(jobsOf(0.000_000_03, EPYC, casesOf("together-2"), 61), [...LAWS, pair], OPTIONS).results;
    expect(cpu!.check.holds).toBe(false);
    expect(cpu!.law!.id).toBe(`${pair.id}.2`);
    expect(checkLaw(cpu!.law!)).toEqual([]);
    const third = togetherOf(jobsOf(0.000_000_03, EPYC, casesOf("together-3"), 62), [...LAWS, pair, cpu!.law!], OPTIONS).results[0]!;
    expect(third.terms.map((law) => law.id)).toEqual([pair.id, `${pair.id}.2`]);
    expect(third.check.holds).toBe(true);
  });

  it("gives no verdict of the points that gave the law of the pair, and none of the jobs of two designs", () => {
    const pair = togetherOf(jobsOf(0.000_000_01), LAWS, OPTIONS).results[0]!.law!;
    // a second run of the same design is also not held out
    const again = togetherOf(jobsOf(0.000_000_01, EPYC, PLAN_CASES, 61), [...LAWS, pair], OPTIONS);
    expect(again.results.map((each) => each.measure)).toEqual(["memory.high", "latency.p50"]);
    expect(again.problems.map((each) => each.message)).toEqual([expect.stringContaining(`The points of the design "together" are not held out: the law ${pair.id}`)]);
    const mixed = togetherOf([...jobsOf(0), ...jobsOf(0, EPYC, casesOf("together-2"), 61)], LAWS, OPTIONS);
    expect(mixed.results).toEqual([]);
    expect(mixed.problems.map((each) => each.message)).toEqual(TOGETHER_MEASURES.map(() => "The jobs are from 2 designs: together, together-2. Give the runs of one design to the fit."));
  });

  it("gives no verdict from a law of another harness, and names that law", () => {
    const harness = BASE.machine.harness!;
    const with_ = (version: string): readonly Law[] => LAWS.map((law) => (law.id.includes("/alloc/") ? { ...law, conditions: { ...law.conditions, harness: version } } : law));
    expect(togetherOf(jobsOf(0), with_(harness), OPTIONS).results).toHaveLength(TOGETHER_MEASURES.length);
    const old = togetherOf(jobsOf(0), with_("0.0.1"), OPTIONS);
    expect(old.results).toEqual([]);
    expect(old.problems.map((each) => each.message)).toEqual(TOGETHER_MEASURES.map((measure) => `The composition needs the laws of the ladders. These laws are not from the harness ${harness} of the points: node-http/alloc/${MODEL}/${measure}.`));
  });

  it("gives no verdict of the jobs of two harness versions, and none with the law of a pair of another version", () => {
    const at = (version: string, job: LawJob): LawJob => ({ ...job, records: job.records.map((record) => ({ ...record, machine: { ...record.machine, harness: version } })) });
    const mixed = togetherOf(jobsOf(0).map((job, index) => (index === 4 ? at("0.0.1", job) : job)), LAWS, OPTIONS);
    expect(mixed.results).toEqual([]);
    expect(mixed.problems.map((each) => each.message)).toEqual(TOGETHER_MEASURES.map(() => `The jobs are from 2 versions of the harness: ${BASE.machine.harness}, 0.0.1. Give the runs of one version to the fit.`));
    const pair = togetherOf(jobsOf(0.000_000_01), LAWS, OPTIONS).results[0]!.law!;
    const next = jobsOf(0.000_000_01, EPYC, casesOf("together-2"), 61);
    const old = togetherOf(next, [...LAWS, { ...pair, conditions: { ...pair.conditions, harness: "0.0.1" } }], OPTIONS);
    expect(old.results.map((each) => each.measure)).toEqual(["memory.high", "latency.p50"]);
    expect(old.problems.map((each) => each.message)).toEqual([`These laws of two variables are not from the harness ${BASE.machine.harness} of the points: ${pair.id}.`]);
  });

  it("compares each result with its prediction", () => {
    // no pair in the memory: the prediction of a pair is wrong, and the other two are correct
    const lines = togetherSummaryOf(togetherOf(jobsOf(0), LAWS, OPTIONS)).split("\n");
    const row = (measure: TogetherMeasure): string => lines.find((line) => line.startsWith(`| ${measure.replace(".", "\\.")} |`))!;
    expect(row("cpu.request")).toMatch(/\| correct \|$/);
    expect(row("memory.high")).toMatch(/\| the laws hold \|$/);
    expect(row("latency.p50")).toMatch(/\| correct \|$/);
    for (const measure of TOGETHER_MEASURES) {
      const { holds, pair, first } = TOGETHER_PREDICTIONS[measure];
      expect(pair === undefined, measure).toBe(holds);
      expect(TOGETHER_DESIGN.variables).toEqual(expect.arrayContaining([first, ...(pair ?? [])]));
    }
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

describe("the README of the lab on the plan together", () => {
  const README = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const HARNESS = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { readonly dependencies: Readonly<Record<string, string>> }).dependencies["@mark1russell7/harness"]!;
  const packageFolder = (name: string): string => fileURLToPath(new URL(`../../capacity/${name}/`, import.meta.url));

  it("tells which laws of the ladders are ready: it changes in the pull request of a new law", () => {
    const states = ladderLawsOf(readLaws(packageFolder("laws")), { model: LAW_CPU, harness: HARNESS });
    expect(states).toHaveLength(23);
    expect(README).toContain(ladderLawsSummaryOf(states, LAW_CPU));
    // a new law and a law of another harness change the text
    const law = (measure: TogetherMeasure, harness: string): Law => ({ ...ladderLaw(measure, RATE_LADDER), id: `node-http/base-rate/${LAW_CPU}/${measure}`, conditions: { harness } });
    const text = ladderLawsSummaryOf(ladderLawsOf([law("cpu.request", HARNESS), law("memory.high", "0.0.1")], { model: LAW_CPU, harness: HARNESS }), LAW_CPU);
    expect(text).toContain("1 of them are ready.");
    expect(text).toContain("| rate | `base-rate` | ready | another harness | missing |");
  });

  it("tells that no run exists until a composition of the plan is on main, and then it has the shares with the id of the run", () => {
    const none = togetherSharesOf([]);
    // the line of the run and one row of shares for each variable, in the form of `togetherSharesOf`
    const missing = (text: string): readonly string[] => [
      ...(/^The Lab runs? \d+(, \d+)*, on the CPU/m.test(text) ? [] : ["the run"]),
      ...TOGETHER_GRID.map((each) => each.id).filter((id) => !new RegExp(`^\\| ${id} \\|( -?\\d+\\.\\d % / -?\\d+\\.\\d % \\|){3}$`, "m").test(text)),
    ];
    // the text of the first run of the collector is not the text of the shares
    expect(missing(README.replaceAll(/^The Lab run .*$/gm, "The Lab run 1 is the first run."))).toContain("the run");
    const shares = togetherSharesOf(togetherOf(jobsOf(0), LAWS, OPTIONS).results);
    expect(missing(shares)).toEqual([]);
    const checked = readCompositions(packageFolder("compositions")).some((each) => each.id.split("/")[1] === TOGETHER_PLAN);
    if (checked) {
      expect(README).not.toContain(none);
      expect(missing(README)).toEqual([]);
    } else expect(README).toContain(none);
    expect(shares).toContain(`The Lab runs ${runOf(60).url.split("/").at(-1)}, on the CPU`);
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
