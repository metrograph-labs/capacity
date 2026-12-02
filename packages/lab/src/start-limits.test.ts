import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkLimits, LIMITS_FORMAT } from "@mark1russell7/capacity";
import { readLimits } from "@mark1russell7/capacity/schema";
import { quantity } from "@mark1russell7/quantity";
import { mean, sd, tQuantile } from "@mark1russell7/rigor-statistics";
import { describe, expect, it } from "vitest";
import { EPYC, runOf } from "./law-fixtures.ts";
import { planMinutes, readPlans } from "./plan.ts";
import { COMMAND_TIME, START_GATE_CASE as CASE, START_GATE_PLAN as PLAN, startJobsOf as jobsOf, startLimitJobsOf as limitJobsOf, startRecordOf as recordOf, writeStartJobs } from "./start-fixtures.ts";
import { START_LIMITS_FORMAT, START_LIMIT_RUNS, keepBudget, readStartLimits, startBudgetProblems, startBudgetsProblems, startLimitsOf, startLimitsSummaryOf, type StartLimits } from "./start-limits.ts";
import { startRecordProblems } from "./start-measure.ts";
import type { StartCase } from "./start.ts";

// The jobs of the tests are 5 jobs of one CI run of the plan alerts-start-gate, from `start-fixtures.ts`.

const COMMAND = fileURLToPath(new URL("./start-limits.main.ts", import.meta.url));
const ARM = CASE.arms[0]!.commit;

describe("the plan of the start gate of alerts", () => {
  it("starts the head and its base from the contract at the live log, at the knee and at the routes limit, on the 1 GB target, in 5 jobs", () => {
    expect(PLAN.jobs).toBe(5);
    expect(CASE.app).toBe("https://github.com/metrograph-labs/alerts.git");
    // The arm base has the commit of the limits. The gate gives it the base of a pull request, and the limits do not read it (CAP-105).
    expect(CASE.arms).toEqual([
      { id: "main", commit: "0be50d30a00363f803822def045fdb630c2cdcc3" },
      { id: "base", commit: "0be50d30a00363f803822def045fdb630c2cdcc3" },
    ]);
    expect(ARM).not.toBe(CASE.seeder);
    expect(CASE.points.map((each) => [each.id, each.at["log"]?.value])).toEqual([["live-1844", 197_156_864], ["knee-192", 192 * 2 ** 20], ["routes-40000", 16 * 2 ** 20]]);
    // The point routes-40000 has 1000 persons and 40 incidents: the limit of CAP-99 in the shape with the larger heap.
    expect(CASE.points[2]?.at["persons"]?.value).toBe(1000);
    expect(CASE.points[2]?.at["incidents"]?.value).toBe(40);
    expect(CASE.target.memory).toEqual({ value: 1_011_425_280, unit: "B" });
    // The time limit of a job is 219 minutes with the base. A job of two children ran in 18 to 20 minutes, thus a job of three runs in about 30.
    expect(planMinutes(PLAN)).toBeLessThanOrEqual(240);
  });
});

describe("the limits of a start gate", () => {
  it("refuses a case with a profile, because the profiler slows each start (CAP-115)", () => {
    const profiled = { ...PLAN, cases: [{ ...CASE, profile: true as const }] };
    expect(() => startLimitsOf(profiled, limitJobsOf())).toThrow(/keeps a CPU profile of each start/);
  });

  it("gives the worst value of the runs plus their spread for each measure at each point, as a limit set of each point", () => {
    expect(startRecordProblems(recordOf(0))).toEqual([]);
    const limits = startLimitsOf(PLAN, limitJobsOf());
    expect(limits).toMatchObject({ format: START_LIMITS_FORMAT, plan: PLAN.id, case: CASE.id, subject: "alerts-runtime", app: CASE.app, arm: "main", commit: ARM });
    expect(limits.runs.map((each) => each.id)).toEqual(["50/1/1", "50/2/1", "50/3/1", "51/4/1", "51/5/1"]);
    expect(limits.runs[0]).toEqual({ id: "50/1/1", url: runOf(50).url, job: "1", attempt: 1, cpu: EPYC });
    const [live, knee] = limits.points;
    expect(live?.derivations["start.live"]).toEqual({ limit: 108_002_000, worst: 104_002_000, spread: 4_000_000, values: [100_002_000, 101_002_000, 102_002_000, 103_002_000, 104_002_000], unit: "B" });
    expect(knee?.derivations["start.live"]?.limit).toBe(118_002_000);
    expect(live?.derivations["start.peak"]).toMatchObject({ limit: 316_000_002, worst: 308_000_002, spread: 8_000_000 });
    // The time rounds up to a whole ms: 20420.4 + 400 is 20820.4, and the limit is 20821.
    expect(live?.derivations["start.readiness"]).toMatchObject({ limit: 20_821, worst: 20_420.4, unit: "ms" });
    expect(live?.derivations["start.readiness"]?.spread).toBeCloseTo(400, 6);
    for (const point of limits.points) {
      expect(readLimits(point.limits).tag).toBe("ok");
      expect(checkLimits(point.limits)).toEqual([]);
      expect(point.limits).toMatchObject({ format: LIMITS_FORMAT, id: `${CASE.id}/${point.id}` });
      expect(point.limits.limits.map((each) => [each.id, each.ceiling, each.headroom])).toEqual(
        limits.measures.map((measure) => [measure.id, { kind: "amount", amount: quantity(point.derivations[measure.id]!.limit, measure.unit) }, 0]),
      );
    }
    expect(startLimitsSummaryOf(limits)).toContain("- live-1844 start.live: 108002000 B, the worst value 104002000 plus the spread 4000000.");
  });

  it("reads only the jobs of the plan, and refuses fewer than 5 runs, jobs of one CI run, or one run two times", () => {
    const other = { ...jobsOf(1)[0]!, timed: { ...jobsOf(1)[0]!.timed, plan: "alerts-start-log" } };
    expect(() => startLimitsOf(PLAN, [...jobsOf(4), other])).toThrow('The limits need the records of 5 or more CI runs, and 4 runs have a record of "alerts-start-gate/main".');
    expect(startLimitsOf(PLAN, [...jobsOf(4), ...jobsOf(2, 51)]).runs.map((each) => each.id)).toEqual(["50/1/1", "50/2/1", "50/3/1", "50/4/1", "51/1/1", "51/2/1"]);
    expect(() => startLimitsOf(PLAN, [...jobsOf(), ...jobsOf(1)])).toThrow("The run 50/1/1 is in the records two times.");
    expect(() => startLimitsOf(PLAN, jobsOf())).toThrow("The limits need jobs of 2 or more CI runs, and the 5 jobs come from 1. The runners of one CI run can be quieter than usual.");
  });

  it("refuses a child that did not fit the target, a record of another case and a record with a problem", () => {
    const failed = jobsOf(5, 50, (record, job) =>
      job === 2 ? { ...record, readings: record.readings.filter((each) => each.point !== "knee-192" || each.arm !== "main~aa" || each.round !== 1), failures: [{ arm: "main~aa", case: "knee-192", round: 1, reason: "passed the memory limit of its container", kind: "memory" }] } : record,
    );
    expect(() => startLimitsOf(PLAN, failed)).toThrow("In the run 50/3/1, these children did not fit the target: main~aa on knee-192, round 1: memory. A gate holds a start that fits.");
    const moved = jobsOf(5, 50, (record) => ({ ...record, case: { ...record.case, rounds: 1 } }));
    expect(() => startLimitsOf(PLAN, moved)).toThrow('The record of the run 50/1/1 measures another version of the case "alerts-start-gate/main".');
    const lost = jobsOf(5, 50, (record, job) => (job === 4 ? { ...record, readings: record.readings.slice(1) } : record));
    expect(() => startLimitsOf(PLAN, lost)).toThrow("The record of the run 50/5/1 has problems: alerts-start-gate/main: live-1844, round 0: The point has no child of main.");
    expect(() => startLimitsOf(PLAN, jobsOf(), { case: "other" })).toThrow('The plan "alerts-start-gate" has no start case "other".');
  });
});

// Each start limits file of the capacity package: the start gate of alerts (alerts-start-gate) and its tail gate (alerts-tail-gate, CAP-111).
const LIMITS_FOLDER = fileURLToPath(new URL("../../capacity/limits/", import.meta.url));
const LIMIT_FILES = readdirSync(LIMITS_FOLDER).filter((name) => name.endsWith(".limits.json") && name !== "alerts-scale.limits.json");
const PLANS = readPlans(fileURLToPath(new URL("../plans/", import.meta.url))).plans;

describe("the start limits files", () => {
  it("are the files of the start gate and of the tail gate of alerts", () => {
    expect(LIMIT_FILES).toContain("alerts-start-gate.limits.json");
  });

  // The start gate workflow downloads the records of its plan with the pattern lab-<plan>-*. Thus the id of a gate plan
  // is not the start of the id of another plan and a dash: else the gate also downloads the records of that plan.
  it("name gate plans whose id is not the start of the id of another plan", () => {
    for (const name of LIMIT_FILES) {
      const limits = readStartLimits(join(LIMITS_FOLDER, name))!;
      expect(PLANS.filter((each) => each.id.startsWith(`${limits.plan}-`)).map((each) => each.id), name).toEqual([]);
    }
  });
});

describe.each(LIMIT_FILES)("the limits file %s", (name) => {
  const LIMITS = join(LIMITS_FOLDER, name);

  it("reads, comes from 5 runs of the plan at the commit of its arm, and has a limit for each measure at each point", () => {
    const limits = readStartLimits(LIMITS);
    expect(limits).toBeDefined();
    if (limits === undefined) return;
    const plan = PLANS.find((each) => each.id === limits.plan);
    const start = plan?.cases.find((each) => each.id === limits.case) as StartCase | undefined;
    expect(start, `the case ${limits.case} of the plan ${limits.plan}`).toBeDefined();
    if (start === undefined) return;
    expect([limits.arm, limits.commit, limits.seeder]).toEqual(["main", start.arms.find((each) => each.id === "main")?.commit, start.seeder]);
    expect(new Set(limits.runs.map((each) => each.id)).size).toBeGreaterThanOrEqual(START_LIMIT_RUNS);
    expect(limits.points.map((each) => each.id)).toEqual(start.points.map((each) => each.id));
    for (const point of limits.points) {
      expect(point.limits.limits.map((each) => each.measure).sort()).toEqual(limits.measures.map((each) => each.id).sort());
      for (const [measure, derivation] of Object.entries(point.derivations)) {
        expect(derivation.values, `${point.id} ${measure}`).toHaveLength(limits.runs.length);
        expect(derivation.limit, `${point.id} ${measure}`).toBeGreaterThanOrEqual(derivation.worst);
      }
    }
  });

  // The share of the runs with no change of the app that one measure blocks (CAP-100). A gate of 5 runs reads 6 measures.
  const FALSE_FAIL_TAIL = 0.005;

  it(`puts each limit above the next run of its measure at the tail ${FALSE_FAIL_TAIL}, from the t law of the runs`, () => {
    const limits = readStartLimits(LIMITS);
    if (limits === undefined) throw new Error("The limits file is missing.");
    for (const point of limits.points) {
      for (const [measure, { values, limit }] of Object.entries(point.derivations)) {
        // The prediction bound of one more run: the mean plus the t quantile times the spread of a new value.
        const n = values.length;
        const bound = mean(values) + tQuantile(1 - FALSE_FAIL_TAIL, n - 1) * sd(values) * Math.sqrt(1 + 1 / n);
        expect(limit, `${point.id} ${measure}`).toBeGreaterThanOrEqual(bound);
      }
    }
  });
});

describe("the limits file of the start gate of alerts", () => {
  it("is the limits of the plan alerts-start-gate at the commit of its arm", () => {
    const limits = readStartLimits(join(LIMITS_FOLDER, "alerts-start-gate.limits.json"))!;
    expect([limits.plan, limits.case, limits.arm, limits.commit]).toEqual([PLAN.id, CASE.id, "main", ARM]);
  });

  // Alerts set its budget on 2026-12-02: the peak at most 600 MB, and the live heap at most a quarter of the heap of its
  // cloud copy, 448 MiB (CAP-131). The gate measures on the plan target, a proxy of the cloud copy. The stress point
  // routes-40000 has a live heap of 140 MB with no change of the app, thus it has a looser budget: 168,000,000 B of live
  // heap and 680,000,000 B of peak, from alerts on the same day.
  const REAL = { "start.peak": quantity(600_000_000, "B"), "start.live": quantity((448 * 2 ** 20) / 4, "B") };
  const STRESS = { "start.peak": quantity(680_000_000, "B"), "start.live": quantity(168_000_000, "B") };
  it.each([
    ["alerts-start-gate.limits.json", [{ points: ["live-1844", "knee-192"], ceilings: REAL }, { points: ["routes-40000"], ceilings: STRESS }]],
    ["alerts-tail-gate.limits.json", [{ points: ["tail-53790", "tail-53790-again"], ceilings: REAL }]],
  ])("%s has the budgets of alerts, and each limit of a budget point is below its budget", (name, expected) => {
    const limits = readStartLimits(join(LIMITS_FOLDER, name))!;
    const budgets = (limits.budgets ?? []).map((budget) => ({
      points: budget.points,
      ceilings: Object.fromEntries(budget.limits.limits.map((each) => [each.measure, each.ceiling.kind === "amount" ? each.ceiling.amount : null])),
    }));
    expect(budgets).toEqual(expected);
    expect(budgets.flatMap((each) => each.points).sort()).toEqual(limits.points.map((each) => each.id).sort());
    // A ceiling above the budget lets a head pass the budget with no block of its ceiling: the budget is then too tight.
    for (const { points, ceilings } of budgets) {
      for (const point of limits.points.filter((each) => points.includes(each.id))) {
        for (const [measure, ceiling] of Object.entries(ceilings)) expect(point.derivations[measure]!.limit, `${point.id} ${measure}`).toBeLessThan(ceiling!.value);
      }
    }
  });
});

describe("the budget of a start limits file", () => {
  const LIMITS = startLimitsOf(PLAN, limitJobsOf());
  const POINTS = LIMITS.points.map((each) => each.id);
  const budget = (limits: readonly unknown[], points: readonly unknown[] = ["knee-192"]) => ({ points, limits: { format: LIMITS_FORMAT, id: "budget", title: "The budget of the app", limits } });
  const peak = { id: "start.peak", measure: "start.peak", ceiling: { kind: "amount", amount: quantity(600, "MB") }, headroom: 0 };

  it("names points of the file, and has a limit set of the measures of a start gate, one limit for each, in a unit of the measure", () => {
    expect(startBudgetProblems(budget([peak]), POINTS)).toEqual([]);
    expect(startBudgetProblems(budget([{ ...peak, measure: "cpu" }]), POINTS)).toEqual(['limits.limits[0]: The measure "cpu" is not a measure of a start gate.']);
    expect(startBudgetProblems(budget([{ ...peak, ceiling: { kind: "amount", amount: quantity(1, "s") } }]), POINTS)).toEqual(["limits.limits[0]: The ceiling of start.peak is not an amount in a unit of B."]);
    expect(startBudgetProblems(budget([peak, { ...peak, id: "again" }]), POINTS)).toEqual(["limits.limits[1]: The budget has two limits of start.peak."]);
    expect(startBudgetProblems(budget([peak], ["other", "knee-192", "knee-192"]), POINTS)).toEqual(['points[0]: "other" is not a point of the file.', 'points[2]: The budget names "knee-192" two times.']);
    expect(startBudgetProblems(budget([peak], []), POINTS)).toEqual(["points: The budget names no points."]);
    expect(startBudgetProblems({ points: ["knee-192"], limits: { format: "other" } }, POINTS).length).toBeGreaterThan(0);
  });

  it("is a list, and a point is in one budget at most", () => {
    expect(startBudgetsProblems([budget([peak]), budget([peak], ["live-1844"])], POINTS)).toEqual([]);
    expect(startBudgetsProblems([budget([peak]), budget([peak], ["knee-192", "live-1844"])], POINTS)).toEqual(['budgets[1]: The point "knee-192" is in an earlier budget too.']);
    expect(startBudgetsProblems([budget([peak], [])], POINTS)).toEqual(["budgets[0].points: The budget names no points."]);
    expect(startBudgetsProblems(budget([peak]), POINTS)).toEqual(["budgets: The budgets are not a list."]);
  });

  it("stays on a derivation of the same plan and case, and not of another case", () => {
    const earlier: StartLimits = { ...LIMITS, budgets: [budget([peak]) as NonNullable<StartLimits["budgets"]>[number]] };
    expect(keepBudget(LIMITS, earlier).budgets).toEqual(earlier.budgets);
    expect(keepBudget(LIMITS, { ...earlier, case: "other" }).budgets).toBeUndefined();
    expect(keepBudget(LIMITS, undefined)).toBe(LIMITS);
    expect(startLimitsSummaryOf(keepBudget(LIMITS, earlier))).toContain("- The budget of start.peak at knee-192: 600 MB.");
  });
});

describe("the command of the start limits", () => {
  it("writes the limits file of the runs of a folder and reads it again", () => {
    const folder = mkdtempSync(join(tmpdir(), "capacity-start-limits-"));
    try {
      writeStartJobs(join(folder, "runs"), limitJobsOf());
      const out = join(folder, "out", "alerts-start-gate.limits.json");
      const result = spawnSync(process.execPath, [COMMAND, "limits", "--runs", join(folder, "runs"), "--out", out], { encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: "" } });
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("The limits of alerts-start-gate/main on 0be50d3 come from 5 runs.");
      const written = readStartLimits(out);
      expect(written).toEqual(JSON.parse(JSON.stringify(startLimitsOf(PLAN, limitJobsOf()))));
      // A derivation into a file with a budget keeps the budget (CAP-131).
      const set = { format: LIMITS_FORMAT, id: "budget", title: "The budget of the app", limits: [{ id: "start.peak", measure: "start.peak", ceiling: { kind: "amount", amount: quantity(600_000_000, "B") }, headroom: 0 }] };
      const budgets = [{ points: ["knee-192"], limits: set }];
      writeFileSync(out, JSON.stringify({ ...written, budgets }));
      const again = spawnSync(process.execPath, [COMMAND, "limits", "--runs", join(folder, "runs"), "--out", out], { encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: "" } });
      expect(again.status).toBe(0);
      expect(again.stdout).toContain("- The budget of start.peak at knee-192: 600000000 B.");
      expect(readStartLimits(out)?.budgets).toEqual(budgets);
      writeFileSync(join(folder, "spent.json"), JSON.stringify({ ...written, budgets: [{ ...budgets[0], points: ["other"] }] }));
      expect(() => readStartLimits(join(folder, "spent.json"))).toThrow("has budgets with problems");
      expect(readStartLimits(join(folder, "none.json"))).toBeUndefined();
      writeFileSync(join(folder, "bad.json"), JSON.stringify({ ...written, points: [{ ...written!.points[0], limits: { ...written!.points[0]!.limits, format: "other" } }] }));
      expect(() => readStartLimits(join(folder, "bad.json"))).toThrow("has a limit set with problems");
      writeFileSync(join(folder, "other.json"), JSON.stringify({ format: "other" }));
      expect(() => readStartLimits(join(folder, "other.json"))).toThrow(`is not a file of start limits of the format "${START_LIMITS_FORMAT}"`);
      const few = spawnSync(process.execPath, [COMMAND, "limits", "--runs", join(folder, "out"), "--out", join(folder, "few.json")], { encoding: "utf8" });
      expect(few.status).toBe(1);
      expect(few.stderr).toContain("Give one with --plan.");
      const usage = spawnSync(process.execPath, [COMMAND, "limits", "--out", out], { encoding: "utf8" });
      expect(usage.status).toBe(1);
      expect(usage.stderr).toContain("The command needs --runs and --out.");
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }, COMMAND_TIME);
});
