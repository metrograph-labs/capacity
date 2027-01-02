import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { LIMITS_FORMAT } from "@mark1russell7/capacity";
import { quantity } from "@mark1russell7/quantity";
import { random, type Random } from "@mark1russell7/rigor-generators";
import { median } from "@mark1russell7/rigor-statistics";
import { escapeMarkdown } from "@mark1russell7/text";
import { describe, expect, it } from "vitest";
import { armCommitOf, matrixOf, planMinutes, withArmCommit } from "./plan.ts";
import { COMMAND_TIME, START_GATE_CASE as CASE, START_GATE_PLAN as PLAN, startJobsOf, startLimitJobsOf, writeStartJobs } from "./start-fixtures.ts";
import { START_BASE_ARM, START_BLOCK_RUNS, START_BUDGET_BLOCK_RUNS, START_NEAR_ROOM, START_ONE_RUN_USE, START_PAIRED_LIMITS, startGateOf, startGateSummaryOf } from "./start-gate.ts";
import { START_LIMIT_MEASURES, startCaseOf, startLimitsOf, type StartLimits } from "./start-limits.ts";
import type { StartRecord } from "./start-measure.ts";

// The limits come from 5 jobs of the CI runs 50 and 51 at the commit of the arm of the plan. The gate reads jobs of the CI run 60, with
// the arm main at the commit HEAD and the arm base at the commit of the plan. The jobs of the run 60 have the values of the run 50, thus
// each value holds its limit. The base has the readings of main, thus the head is equal to its base.

const HEAD = "a".repeat(40);
const ARM = CASE.arms[0]!.commit;
const LIMITS = startLimitsOf(PLAN, startLimitJobsOf());
const OTHER = "b".repeat(40);
const ARMED = startCaseOf(withArmCommit(PLAN, { arm: "main", commit: HEAD }), CASE.id);
const COMMAND = fileURLToPath(new URL("./start-gate.main.ts", import.meta.url));

/** This function gives `count` jobs of the CI run 60 at the commit HEAD. The function `change` changes the record of each job. */
const headJobsOf = (count = 5, change: (record: StartRecord, job: number) => StartRecord = (record) => record, value = ARMED) =>
  startJobsOf(count, 60, (record, job) => change({ ...record, case: value }, job));

/** This function gives the record with the reading `measure` of each child of the arms `arms` at the point `point` times `factor` of the child. */
const scaled = (record: StartRecord, arms: readonly string[], point: string | null, measure: "live" | "peak", factor: (round: number, arm: string) => number): StartRecord => ({
  ...record,
  readings: record.readings.map((each) => {
    const found = each.measures[measure];
    if (!arms.includes(each.arm) || (point !== null && each.point !== point) || found === null) return each;
    return { ...each, measures: { ...each.measures, [measure]: quantity(found.value * factor(each.round, each.arm), found.unit) } };
  }),
});

/** This function gives the record with the reading `measure` at `value` at the point `point` in round 0. It changes main and its A/A copy: 2 of 6 readings. */
const withReading = (record: StartRecord, point: string, measure: "live" | "readiness", value: ReturnType<typeof quantity> | null): StartRecord => ({
  ...record,
  readings: record.readings.map((each) => (each.point === point && (each.arm === "main" || each.arm === "main~aa") && each.round === 0 ? { ...each, measures: { ...each.measures, [measure]: value } } : each)),
});

describe("the arm commit of a plan", () => {
  it("reads <arm>=<commit>, and refuses another shape", () => {
    expect(armCommitOf(`main=${HEAD}`)).toEqual({ arm: "main", commit: HEAD });
    for (const bad of ["main", `=${HEAD}`, "main=abc", `main=${"A".repeat(40)}`]) expect(() => armCommitOf(bad)).toThrow(RangeError);
  });

  it("gives the arm a new commit, keeps the seeder, and adds the tree of the commit to the time of a job", () => {
    const armed = withArmCommit(PLAN, { arm: "main", commit: HEAD });
    const value = startCaseOf(armed, CASE.id);
    expect(value.arms).toEqual([{ id: "main", commit: HEAD }, { id: START_BASE_ARM, commit: ARM }]);
    expect(value.seeder).toBe(CASE.seeder);
    expect(PLAN.cases[0]).toBe(CASE);
    expect(planMinutes(armed)).toBeGreaterThan(planMinutes(withArmCommit(PLAN, { arm: "main", commit: CASE.seeder })));
    expect(matrixOf([armed]).include.map((each) => each.minutes)).toEqual(Array.from({ length: 5 }, () => planMinutes(armed)));
    expect(withArmCommit(PLAN, { arm: "main", commit: ARM })).toEqual(PLAN);
    expect(() => withArmCommit(PLAN, { arm: "other", commit: HEAD })).toThrow('The plan "alerts-start-gate" has no start case with the arm "other".');
  });
});

describe("the start gate", () => {
  it("passes when each run holds each limit at each point and the head holds each paired claim, with the use of each limit by each arm", () => {
    const gate = startGateOf(LIMITS, PLAN, headJobsOf(), { commit: HEAD });
    expect(gate).toMatchObject({ case: CASE.id, arm: "main", commit: HEAD, base: ARM, limitsCommit: ARM, outcome: "pass", accept: false, findings: [] });
    expect(gate.runs.map((each) => each.id)).toEqual(["60/1/1", "60/2/1", "60/3/1", "60/4/1", "60/5/1"]);
    expect(gate.uses).toHaveLength(5 * CASE.points.length * 2 * START_LIMIT_MEASURES.length);
    expect(gate.uses.every((each) => each.use.holds)).toBe(true);
    const worst = gate.uses.find((each) => each.run === "60/5/1" && each.arm === "main" && each.point === "live-1844" && each.use.measure === "start.live");
    expect(worst?.use).toMatchObject({ value: quantity(104_002_000, "B"), amount: quantity(108_002_000, "B") });
    expect(START_PAIRED_LIMITS).toEqual({ "start.live": 1.02 });
    expect(gate.pairs).toHaveLength(1);
    expect(gate.pairs[0]).toMatchObject({ measure: "start.live", limit: 1.02, outcome: "within" });
    expect(gate.pairs[0]?.points.map((each) => [each.point, each.outcome])).toEqual(CASE.points.map((point) => [point.id, "within"]));
    for (const each of gate.pairs[0]?.points ?? []) expect(each.ratio).toBeCloseTo(1, 9);
    const summary = startGateSummaryOf(gate);
    expect(summary).toContain("The head aaaaaaa in the arm main and its base 2caa281, against the limits of 2caa281, in 5 runs: pass: the head holds each limit at each point, and each paired claim.");
    expect(summary).toContain(`| ${escapeMarkdown("start.live")} | ${escapeMarkdown("live-1844")} | 1.0000 | 1.0000 | 1.02 | within |`);
    expect(summary).toContain(`| ${escapeMarkdown("60/5/1")} | main | ${escapeMarkdown("live-1844")} | ${escapeMarkdown("start.live")} | 104002000 B | 108002000 B | 0.963 |`);
    expect(summary).toContain(`| ${escapeMarkdown("60/5/1")} | base | ${escapeMarkdown("live-1844")} | ${escapeMarkdown("start.live")} | 104002000 B | 108002000 B | 0.963 |`);
  });

  it("gives a drift and no block for a ceiling that the base passes too, and blocks when the base holds it", () => {
    const drift = startGateOf(LIMITS, PLAN, headJobsOf(5, (record) => scaled(record, ["main", "main~aa", START_BASE_ARM], "knee-192", "peak", () => 1.05)), { commit: HEAD });
    expect(drift.outcome).toBe("pass");
    expect(drift.findings).toEqual([
      {
        kind: "drift",
        run: "60/5/1",
        point: "knee-192",
        message: "The base passes the ceiling of start.peak too: 323400002.1 B (use 1.023). That is 6.4 % above 304000002 B, the median of the 5 runs of the limits at 2caa281. The growth is above 5 %: a new derivation needs the yes of the app. Thus the head does not block on it. Derive the limits again at the new main.",
      },
    ]);
    expect(startGateSummaryOf(drift)).toContain(`- Drift (${escapeMarkdown("60/5/1 at knee-192")}): `);
    const block = startGateOf(LIMITS, PLAN, headJobsOf(5, (record) => scaled(record, ["main", "main~aa"], "knee-192", "peak", () => 1.05)), { commit: HEAD });
    expect(block.outcome).toBe("block");
    expect(block.findings.map((each) => `${each.kind} ${each.run}`)).toEqual(["block 60/2/1", "block 60/3/1", "block 60/4/1", "block 60/5/1"]);
    expect(block.findings[3]?.message).toBe("start.peak is 323400002.1 B, above its ceiling 316000002 B (use 1.023), and the base holds it.");
  });

  // The budget of alerts is absolute: a drift of main must not let the start grow past it (CAP-131).
  it("blocks on a head above the budget on any base, also in a drift and with accept, and gives an outlier for one small pass", () => {
    const budgetOf = (amount: number, points = CASE.points.map((each) => each.id)): StartLimits => ({
      ...LIMITS,
      budgets: [
        {
          points,
          limits: { format: LIMITS_FORMAT, id: "budget", title: "The budget of the app", limits: [{ id: "start.peak", measure: "start.peak", ceiling: { kind: "amount", amount: quantity(amount, "B") }, headroom: 0 }] },
        },
      ],
    });
    const grown = headJobsOf(5, (record) => scaled(record, ["main", "main~aa", START_BASE_ARM], "knee-192", "peak", () => 1.05));
    const within = startGateOf(budgetOf(400_000_000), PLAN, grown, { commit: HEAD });
    expect(within.outcome).toBe("pass");
    expect(within.budget).toHaveLength(5 * CASE.points.length);
    expect(within.budget.every((each) => each.arm === "main" && each.use.holds)).toBe(true);
    expect(startGateSummaryOf(within)).toContain("| Run | Point | Measure | Value | Budget | Use |");
    for (const accept of [false, true]) {
      const spent = startGateOf(budgetOf(300_000_000), PLAN, grown, { commit: HEAD, accept });
      expect(spent.outcome).toBe("block");
      const blocks = spent.findings.filter((each) => each.kind === "block");
      expect([...new Set(blocks.map((each) => each.run))]).toEqual(["60/1/1", "60/2/1", "60/3/1", "60/4/1", "60/5/1"]);
      expect(blocks.every((each) => each.message.includes("above the budget of the app, 300000000 B") && each.message.endsWith("A budget blocks on any base and with accept. To change it, change the budgets of the limits file."))).toBe(true);
      expect(spent.findings.some((each) => each.kind === "drift")).toBe(true);
    }
    const one = startGateOf(budgetOf(323_000_000), PLAN, grown, { commit: HEAD });
    expect(one.outcome).toBe("pass");
    expect(one.findings.find((each) => each.kind === "outlier")?.message).toBe(
      "start.peak is 323400002.1 B, above the budget of the app, 323000000 B (use 1.001). Only this run passes the budget of start.peak, with a use below 2: a slow runner gives it. Thus it does not block.",
    );
    // A budget holds only its points: a stress point can be above the budget of the real host.
    const elsewhere = startGateOf(budgetOf(300_000_000, ["live-1844"]), PLAN, grown, { commit: HEAD });
    expect(new Set(elsewhere.budget.map((each) => each.point))).toEqual(new Set(["live-1844"]));
    expect(elsewhere.findings.filter((each) => each.kind === "block").every((each) => each.point === "live-1844")).toBe(true);
    expect(startGateOf(LIMITS, PLAN, grown, { commit: HEAD }).budget).toEqual([]);
  });

  it("blocks on a head beyond the paired limit against its base, and gives no read for a paired claim that cannot decide", () => {
    // The head is 3 % above its base at routes-40000, and it still holds the ceiling there: only the paired claim sees the change.
    const beyond = startGateOf(LIMITS, PLAN, headJobsOf(5, (record) => scaled(record, ["main", "main~aa"], "routes-40000", "live", () => 1.03)), { commit: HEAD });
    expect(beyond.outcome).toBe("block");
    expect(beyond.uses.every((each) => each.use.holds)).toBe(true);
    expect(beyond.pairs[0]?.outcome).toBe("beyond");
    expect(beyond.pairs[0]?.points.map((each) => each.outcome)).toEqual(["within", "within", "beyond"]);
    expect(beyond.findings).toEqual([
      { kind: "block", run: null, point: null, message: 'The head passes the paired limit 1.02 of start.live against its base. 1 of 3 cases are above the limit 1.02. The first is "routes-40000".' },
    ]);
    // The A/A copy is 3 % above or below the head in turn. Thus the noise band is too wide to decide a ratio of 1.02.
    const noisy = startGateOf(LIMITS, PLAN, headJobsOf(5, (record) => scaled(record, ["main~aa"], null, "live", (round) => (round % 2 === 0 ? 1.03 : 0.97))), { commit: HEAD });
    expect(noisy.outcome).toBe("no-read");
    expect(noisy.pairs[0]?.outcome).toBe("cannot decide");
    expect(noisy.findings.map((each) => each.message)).toEqual([`The paired claim of start.live cannot decide. ${noisy.pairs[0]?.reason}`]);
    expect(startGateOf(LIMITS, PLAN, headJobsOf(3), { commit: HEAD }).pairs).toEqual([]);
  });

  it("accepts a change of the start with the option accept, and keeps each other finding", () => {
    const peak = startGateOf(LIMITS, PLAN, headJobsOf(5, (record) => scaled(record, ["main", "main~aa"], "knee-192", "peak", () => 1.05)), { commit: HEAD, accept: true });
    expect(peak).toMatchObject({ outcome: "pass", accept: true });
    expect(peak.findings.map((each) => each.kind)).toEqual(["accepted", "accepted", "accepted", "accepted"]);
    const summary = startGateSummaryOf(peak);
    expect(summary).toContain("The app accepts a change of its start in this head. Thus a limit that the head passes does not block.");
    expect(summary).toContain(`- Accepted (${escapeMarkdown("60/5/1 at knee-192")}): `);
    const live = startGateOf(LIMITS, PLAN, headJobsOf(5, (record) => scaled(record, ["main", "main~aa"], "routes-40000", "live", () => 1.03)), { commit: HEAD, accept: true });
    expect(live.outcome).toBe("pass");
    expect(live.findings.map((each) => each.kind)).toEqual(["accepted"]);
    const failed = startGateOf(
      LIMITS,
      PLAN,
      headJobsOf(5, (record, job) => (job === 0 ? { ...record, failures: [{ arm: "base", case: "knee-192", round: 1, reason: "passed the memory limit of its container", kind: "memory" }] } : record)),
      { commit: HEAD, accept: true },
    );
    expect(failed.outcome).toBe("block");
  });

  it("reads the base at the commit of the option base, and gives no read for a base at another commit", () => {
    const both = startCaseOf(withArmCommit(withArmCommit(PLAN, { arm: "main", commit: HEAD }), { arm: START_BASE_ARM, commit: OTHER }), CASE.id);
    const gate = startGateOf(LIMITS, PLAN, headJobsOf(5, (record) => record, both), { commit: HEAD, base: OTHER });
    expect(gate).toMatchObject({ base: OTHER, outcome: "pass" });
    expect(startGateSummaryOf(gate)).toContain("The head aaaaaaa in the arm main and its base bbbbbbb,");
    const wrong = startGateOf(LIMITS, PLAN, headJobsOf(), { commit: HEAD, base: OTHER });
    expect(wrong.outcome).toBe("no-read");
    expect(wrong.findings[0]?.message).toBe(`The record measures another version of the case, the arm "main" at another commit than ${HEAD}, or the arm "base" at another commit than ${OTHER}.`);
  });

  // One slow runner of 5 passes a ceiling of the worst of 10 runs plus the spread often. It blocked alerts PR 769 two times (CAP-119).
  // Two slow runners of 5 blocked 10 pull requests of alerts from 11-29 to 12-03. Thus a ceiling blocks on 3 runs (CAP-141).
  it("gives an outlier for 1 or 2 runs above a ceiling, and blocks on 3 runs, on one run far above it and on a child that did not fit the target", () => {
    expect({ START_BLOCK_RUNS, START_BUDGET_BLOCK_RUNS, START_ONE_RUN_USE }).toEqual({ START_BLOCK_RUNS: 3, START_BUDGET_BLOCK_RUNS: 2, START_ONE_RUN_USE: 2 });
    const live = (value: number, jobs: readonly number[]) => startGateOf(LIMITS, PLAN, headJobsOf(5, (record, job) => (jobs.includes(job) ? withReading(record, "live-1844", "live", quantity(value, "B")) : record)), { commit: HEAD });
    const one = live(200_000_000, [2]);
    expect(one.outcome).toBe("pass");
    expect(one.findings).toEqual([
      {
        kind: "outlier",
        run: "60/3/1",
        point: "live-1844",
        message: "start.live is 200000000 B, above its ceiling 108002000 B (use 1.852), and the base holds it. Only this run passes a ceiling of start.live, with a use below 2: a slow runner gives it. Thus it does not block.",
      },
    ]);
    expect(startGateSummaryOf(one)).toContain(`- Outlier (${escapeMarkdown("60/3/1 at live-1844")}): `);
    // The jobs 3 and 4 keep the paired claim within: a head 2 times its base in the jobs 1 and 2 gives "cannot decide".
    const two = live(200_000_000, [3, 4]);
    expect(two.outcome).toBe("pass");
    const twoWords =
      "start.live is 200000000 B, above its ceiling 108002000 B (use 1.852), and the base holds it. Only 2 runs pass a ceiling of start.live, each with a use below 2, and a block needs 3 runs. Slow runners give them. Thus they do not block.";
    expect(two.findings).toEqual([
      { kind: "outlier", run: "60/4/1", point: "live-1844", message: twoWords },
      { kind: "outlier", run: "60/5/1", point: "live-1844", message: twoWords },
    ]);
    const three = live(200_000_000, [2, 3, 4]);
    expect(three.outcome).toBe("block");
    expect(three.findings.filter((each) => each.kind === "block").map((each) => each.run)).toEqual(["60/3/1", "60/4/1", "60/5/1"]);
    expect(three.findings.every((each) => each.kind === "block" && each.message === "start.live is 200000000 B, above its ceiling 108002000 B (use 1.852), and the base holds it.")).toBe(true);
    expect(startGateSummaryOf(three)).toContain(`- Block (${escapeMarkdown("60/3/1 at live-1844")}): ${escapeMarkdown("start.live is 200000000 B, above its ceiling 108002000 B (use 1.852), and the base holds it.")}`);
    const far = live(216_004_000, [2]);
    expect(far.outcome).toBe("block");
    expect(far.findings).toEqual([{ kind: "block", run: "60/3/1", point: "live-1844", message: "start.live is 216004000 B, above its ceiling 108002000 B (use 2.000), and the base holds it." }]);
    const failed = startGateOf(
      LIMITS,
      PLAN,
      headJobsOf(5, (record, job) => (job === 0 ? { ...record, failures: [{ arm: "main~aa", case: "knee-192", round: 1, reason: "passed the memory limit of its container", kind: "memory" }] } : record)),
      { commit: HEAD },
    );
    expect(failed.outcome).toBe("block");
    expect(failed.findings.map((each) => each.message)).toContain("The child of main~aa on knee-192, round 1, did not fit the target: memory.");
  });

  // A share of the ceiling cannot tell a ceiling with no room: the median of start.live at alerts uses 0.990 of its ceiling at the derivation.
  it(`gives the finding near when the median of an arm uses ${START_NEAR_ROOM} of the room of a ceiling, and does not block`, () => {
    const derivation = LIMITS.points.find((each) => each.id === "live-1844")!.derivations["start.live"]!;
    const middle = median(derivation.values);
    const ceiling = 108_002_000;
    const at = (share: number) => Math.round(middle + share * (ceiling - middle));
    /** Each reading of start.live at live-1844 of the arms `arms` has the value `value`. */
    const fixed = (arms: readonly string[], value: number) =>
      startGateOf(LIMITS, PLAN, headJobsOf(5, (record) => ({ ...record, readings: record.readings.map((each) => (each.point === "live-1844" && arms.includes(each.arm) ? { ...each, measures: { ...each.measures, live: quantity(value, "B") } } : each)) })), { commit: HEAD });
    const both = fixed(["main", "main~aa", START_BASE_ARM], at(0.95));
    expect(both.outcome).toBe("pass");
    expect(both.findings.map((each) => [each.kind, each.run, each.point])).toEqual([
      ["near", null, "live-1844"],
      ["near", null, "live-1844"],
    ]);
    expect(both.findings[0]?.message).toBe(
      `The median of the head in 5 runs is ${at(0.95)} B, near the ceiling of start.live, ${ceiling} B. It uses 0.950 of the room from ${middle} B, the median of the runs of the limits at 2caa281, to the ceiling. Thus a slow runner passes the ceiling often. When the head is a commit of main, derive the limits again.`,
    );
    expect(both.findings[1]?.message).toContain("The median of the base in 5 runs is ");
    expect(startGateSummaryOf(both)).toContain(`- Near (${escapeMarkdown("live-1844")}): `);
    // Below the share, there is no finding. Above the ceiling, the passes tell it: a block of the head, or a drift of the base.
    expect(fixed(["main", "main~aa", START_BASE_ARM], at(0.85)).findings).toEqual([]);
    const over = fixed(["main", "main~aa", START_BASE_ARM], ceiling + 1000);
    expect(over.findings.some((each) => each.kind === "drift")).toBe(true);
    expect(over.findings.some((each) => each.kind === "near")).toBe(false);
    // A gate with too few runs gives no near.
    expect(startGateOf(LIMITS, PLAN, headJobsOf(4), { commit: HEAD }).findings.some((each) => each.kind === "near")).toBe(false);
  });

  it("gives no read for a run of another commit, for a run two times, and for fewer runs than the count", () => {
    const other = startGateOf(LIMITS, PLAN, [...headJobsOf(4), ...startJobsOf(1, 61)], { commit: HEAD });
    expect(other.outcome).toBe("no-read");
    expect(other.findings).toEqual([
      { kind: "no-read", run: "61/1/1", point: null, message: `The record measures another version of the case, the arm "main" at another commit than ${HEAD}, or the arm "base" at another commit than ${ARM}.` },
      { kind: "no-read", run: null, point: null, message: "The gate needs the records of 5 or more runs, and 4 runs have a record that it reads." },
    ]);
    const twice = startGateOf(LIMITS, PLAN, [...headJobsOf(), ...headJobsOf(1)], { commit: HEAD });
    expect(twice.findings).toEqual([{ kind: "no-read", run: "60/1/1", point: null, message: "The run 60/1/1 is in the records two times." }]);
    expect(startGateOf(LIMITS, PLAN, headJobsOf(3), { commit: HEAD, runs: 3 }).outcome).toBe("pass");
    expect(startGateOf(LIMITS, PLAN, [], { commit: HEAD }).outcome).toBe("no-read");
    expect(() => startGateOf(LIMITS, PLAN, [], { commit: HEAD, runs: 0 })).toThrow(RangeError);
  });

  it("gives no read for a point with no value, and a block wins over a no read", () => {
    const lost = startGateOf(LIMITS, PLAN, headJobsOf(5, (record, job) => (job === 1 ? withReading(record, "knee-192", "readiness", null) : record)), { commit: HEAD });
    expect(lost.outcome).toBe("no-read");
    expect(lost.findings.filter((each) => each.run === "60/2/1")).toEqual([{ kind: "no-read", run: "60/2/1", point: null, message: "The record has problems: alerts-start-gate/main: main on knee-192: The reading has no readiness. alerts-start-gate/main: main~aa on knee-192: The reading has no readiness." }]);
    const both = startGateOf(
      LIMITS,
      PLAN,
      headJobsOf(5, (record, job) => (job === 1 ? withReading(record, "knee-192", "readiness", null) : job === 3 ? withReading(record, "knee-192", "readiness", quantity(60_000, "ms")) : record)),
      { commit: HEAD },
    );
    expect(both.outcome).toBe("block");
  });

  // The runs of a branch with an old pin of capacity have no watch block. The gate threw on them (CAP-112).
  it("gives no read for a record from before a measure, and does not throw", () => {
    const old = headJobsOf(5, (record) => ({ ...record, readings: record.readings.map(({ measures: { watchLongest: _, ...rest }, ...each }) => ({ ...each, measures: rest as typeof record.readings[number]["measures"] })) }));
    const gate = startGateOf(LIMITS, PLAN, old, { commit: HEAD });
    expect(gate.outcome).toBe("no-read");
    expect(gate.findings.some((each) => each.kind === "no-read" && each.message === "The arm main has no reading of watchLongest.")).toBe(true);
  });

  it("refuses limits of another plan or of another version of the case", () => {
    expect(() => startGateOf({ ...LIMITS, plan: "other" }, PLAN, [], { commit: HEAD })).toThrow('The limits are the limits of the plan "other", not of the plan "alerts-start-gate".');
    expect(() => startGateOf({ ...LIMITS, seeder: HEAD }, PLAN, [], { commit: HEAD })).toThrow('The case "alerts-start-gate/main" of the plan is not the case of the limits.');
    expect(() => startGateOf({ ...LIMITS, points: LIMITS.points.slice(1) }, PLAN, [], { commit: HEAD })).toThrow("Derive the limits again with start-limits.main.ts.");
    const alone = { ...PLAN, cases: [{ ...CASE, arms: CASE.arms.slice(0, 1) }] };
    expect(() => startGateOf(LIMITS, alone, [], { commit: HEAD })).toThrow('The case "alerts-start-gate/main" has no arm "base". A start gate compares the head with its base in the same job.');
  });
});

// This law of the longest block of a watch comes from the 270 readings of each light point of the fit at aabc434 (CAP-106).
// The median is 100 ms. Each runner has its own factor. A spike of 4 to 9 times comes in 2 of approximately 250 readings.
const BLOCKS = { median: 100, sd: 0.3, runner: 0.15, spike: 0.008, low: 4, high: 9 };

/** This function gives a change of a record: each reading of the watch block from the law. The arms `faulty` get 10 times the block with the chance `fault`. */
const blocksOf =
  (r: Random, faulty: readonly string[], fault: number) =>
  (record: StartRecord): StartRecord => {
    const runner = Math.exp(r.normal(0, BLOCKS.runner));
    return {
      ...record,
      readings: record.readings.map((each) => {
        let ms = BLOCKS.median * runner * Math.exp(r.normal(0, BLOCKS.sd));
        if (r.chance(BLOCKS.spike)) ms *= r.range(BLOCKS.low, BLOCKS.high);
        if (faulty.includes(each.arm) && r.chance(fault)) ms *= 10;
        return { ...each, measures: { ...each.measures, watchLongest: quantity(ms, "ms") } };
      }),
    };
  };

/**
 * This function gives the count of gates that block on `watch.longest` in `draws` draws. Each draw derives its limits from
 * 10 jobs of 2 CI runs: the fewest runs of the limits of the plans at 0be50d3 (CAP-119). The draws at 30 jobs block less.
 */
const watchBlocksOf = (seed: string, draws: number, fault: number): number => {
  let blocks = 0;
  for (let draw = 0; draw < draws; draw += 1) {
    const r = random(`${seed}/${draw}`);
    const limits = startLimitsOf(PLAN, startJobsOf(10, 50, blocksOf(r.fork("limits"), [], 0), 5));
    const gate = startGateOf(limits, PLAN, headJobsOf(5, blocksOf(r.fork("head"), ["main", "main~aa"], fault)), { commit: HEAD });
    if (gate.findings.some((each) => each.kind === "block" && each.message.startsWith("watch.longest"))) blocks += 1;
  }
  return blocks;
};

describe("the value of a cell under a law of the watch block with spikes (CAP-112)", () => {
  // The value was the largest of 6 readings. One spike of a runner then blocked a head with no change, as on alerts PR 684.
  // In 400 draws of this law, the largest reading gave 62 blocks, and the upper third gave 5. The median gave 0.
  // With the rule of 3 runs of CAP-141, the upper third gives 3 blocks.
  it("blocks a head that is equal to its base in 2% of draws or fewer", { timeout: 60_000 }, () => {
    expect(watchBlocksOf("cap112-equal", 400, 0)).toBeLessThanOrEqual(8);
  });

  // The fault of AL-222 comes in some starts, not in all. A long block in 2 or more of 6 readings moves the value.
  // The median of the readings blocked only 127 of 200 heads with the fault in a sixth of their readings.
  // With the rule of 3 runs of CAP-141, the upper third blocks 98 of 100 with the fault in a third, and 97 in a sixth.
  it("blocks a head with 10 times the block in a third or a sixth of its readings in 90% of draws or more", { timeout: 60_000 }, () => {
    expect(watchBlocksOf("cap112-third", 100, 1 / 3)).toBeGreaterThanOrEqual(95);
    expect(watchBlocksOf("cap112-sixth", 100, 1 / 6)).toBeGreaterThanOrEqual(90);
  });
});

/** These jobs are the jobs of the second look: the runs of the CI run 61, with the head at the commit HEAD. */
const secondJobsOf = (count = 5, change: (record: StartRecord, job: number) => StartRecord = (record) => record) => startJobsOf(count, 61, (record, job) => change({ ...record, case: ARMED }, job));

/** This function gives the record with an A/A copy `part` above or below the head in turn: the noise band of its paired claim is then too wide for a decision. */
const noisy = (record: StartRecord, part = 0.03): StartRecord => scaled(record, ["main~aa"], null, "live", (round) => (round % 2 === 0 ? 1 + part : 1 - part));

/** This function gives the record with each live heap changed by a seeded part, at most `part` up or down: the noise of a runner. */
const shaken = (record: StartRecord, seed: string, part: number): StartRecord => {
  const r = random(seed);
  const arms = [...new Set(record.readings.map((each) => each.arm))];
  return scaled(record, arms, null, "live", () => 1 + part * (2 * r.next() - 1));
};

/** These jobs are the first look of a head equal to its base, with one noisy runner: the job 1. */
const oneNoisyJob = () => headJobsOf(5, (record, job) => (job === 1 ? shaken(record, "the noisy runner", 0.06) : record));

describe("the second look of the start gate (CAP-145)", () => {
  const FIRST = { commit: HEAD, looks: 2 };
  const EARLIER_LINE = "This look is a later look. Its paired claims also read the 5 runs of the earlier looks.";
  const AGAIN_LINE = "Only the noise of the paired claims stops the decision. The next look measures new runs, and it decides the gate.";

  it("starts only when the noise of the paired claims alone stops the first look", () => {
    const first = startGateOf(LIMITS, PLAN, headJobsOf(5, (record) => noisy(record)), FIRST);
    expect([first.outcome, first.again]).toEqual(["no-read", true]);
    expect(startGateSummaryOf(first)).toContain(AGAIN_LINE);
    // A gate of one look has no next look.
    const only = startGateOf(LIMITS, PLAN, headJobsOf(5, (record) => noisy(record)), { commit: HEAD });
    expect([only.outcome, only.again]).toEqual(["no-read", undefined]);
    expect(startGateSummaryOf(only)).not.toContain(AGAIN_LINE);
    // A pass, a block, a lost run and a record of another commit need no new runs.
    const pass = startGateOf(LIMITS, PLAN, headJobsOf(), FIRST);
    expect([pass.outcome, pass.again, pass.earlier]).toEqual(["pass", undefined, undefined]);
    const block = startGateOf(LIMITS, PLAN, headJobsOf(5, (record, job) => (job >= 2 ? withReading(noisy(record), "live-1844", "live", quantity(200_000_000, "B")) : noisy(record))), FIRST);
    expect([block.outcome, block.again]).toEqual(["block", undefined]);
    const lost = startGateOf(LIMITS, PLAN, headJobsOf(3), FIRST);
    expect([lost.outcome, lost.again]).toEqual(["no-read", undefined]);
    const other = startGateOf(LIMITS, PLAN, [...headJobsOf(5, (record) => noisy(record)), ...startJobsOf(1, 62)], FIRST);
    expect(other.findings.map((each) => each.run)).toEqual(["62/1/1", null]);
    expect([other.outcome, other.again]).toEqual(["no-read", undefined]);
  });

  it("decides the paired claims with the runs of both looks, and reads the ceilings in the new runs only", () => {
    const earlier = oneNoisyJob();
    const first = startGateOf(LIMITS, PLAN, earlier, FIRST);
    expect([first.outcome, first.again]).toEqual(["no-read", true]);
    const second = startGateOf(LIMITS, PLAN, secondJobsOf(), { ...FIRST, earlier: [earlier] });
    expect([second.outcome, second.again]).toEqual(["pass", undefined]);
    expect(second.runs.map((each) => each.id)).toEqual([1, 2, 3, 4, 5].map((job) => `61/${job}/1`));
    expect(second.earlier?.map((each) => each.id)).toEqual([1, 2, 3, 4, 5].map((job) => `60/${job}/1`));
    expect(new Set(second.uses.map((each) => each.run.slice(0, 3)))).toEqual(new Set(["61/"]));
    expect(startGateSummaryOf(second)).toContain(EARLIER_LINE);
    // A head 3 % above its base in both looks is beyond the limit, also with noise in the first look.
    const grown = (record: StartRecord): StartRecord => scaled(record, ["main", "main~aa"], "routes-40000", "live", () => 1.03);
    const beyond = startGateOf(LIMITS, PLAN, secondJobsOf(5, grown), { ...FIRST, earlier: [headJobsOf(5, grown)] });
    expect([beyond.outcome, beyond.pairs[0]?.outcome, beyond.again]).toEqual(["block", "beyond", undefined]);
  });

  it("gives no read and no third look when the noise stops both looks", () => {
    const second = startGateOf(LIMITS, PLAN, secondJobsOf(5, (record) => noisy(record)), { ...FIRST, earlier: [headJobsOf(5, (record) => noisy(record))] });
    expect([second.outcome, second.again]).toEqual(["no-read", undefined]);
    expect(second.findings.map((each) => each.message)).toEqual([`The paired claim of start.live cannot decide. ${second.pairs[0]?.reason}`]);
  });

  it("shares one error budget between the looks: a look of two has a wider band than the one look of a gate", () => {
    const jobs = headJobsOf(10, (record, job) => shaken(record, `job ${job}`, 0.008));
    const bounds = (looks: number): readonly number[] => startGateOf(LIMITS, PLAN, jobs, { commit: HEAD, looks }).pairs[0]!.points.map((each) => each.bound!);
    const one = bounds(1);
    const two = bounds(2);
    expect(one.length).toBeGreaterThan(0);
    for (const [place, bound] of two.entries()) expect(bound).toBeGreaterThan(one[place]!);
  });

  it("gives no read for a run that is in both looks, and refuses a count of looks that leaves no look", () => {
    const twice = startGateOf(LIMITS, PLAN, headJobsOf(), { ...FIRST, earlier: [headJobsOf(1)] });
    expect(twice.outcome).toBe("no-read");
    expect(twice.findings[0]).toEqual({ kind: "no-read", run: "60/1/1", point: null, message: "The run 60/1/1 is in the records two times." });
    expect(twice.again).toBeUndefined();
    for (const looks of [0, 1.5, Number.NaN]) expect(() => startGateOf(LIMITS, PLAN, headJobsOf(), { commit: HEAD, looks })).toThrow(RangeError);
    expect(() => startGateOf(LIMITS, PLAN, secondJobsOf(), { commit: HEAD, earlier: [headJobsOf()] })).toThrow("The gate has 1 looks, and the jobs of 1 earlier looks leave no look.");
  });
});

describe("the records of an earlier attempt", () => {
  it("give the finding earlier and the same outcome, and the summary tells it first", () => {
    const fresh = startGateOf(LIMITS, PLAN, headJobsOf(), { commit: HEAD, attempt: 1 });
    expect(fresh.findings.filter((each) => each.kind === "earlier")).toEqual([]);
    const again = startGateOf(LIMITS, PLAN, headJobsOf(), { commit: HEAD, attempt: 2 });
    expect(again.outcome).toBe(fresh.outcome);
    const [earlier] = again.findings.filter((each) => each.kind === "earlier");
    expect(earlier?.message).toContain("The records of 5 runs come from an earlier try than try 2 of the gate");
    expect(earlier?.message).toContain("To measure again, rerun all jobs.");
    const summary = startGateSummaryOf(again);
    expect(summary.indexOf("**Earlier try:**")).toBeGreaterThan(0);
    expect(summary.indexOf("**Earlier try:**")).toBeLessThan(summary.indexOf("| Measure |"));
  });
});

describe("the command of the start gate", () => {
  it("passes on the runs of a folder that hold the limits, and fails on a block and on a missing argument", () => {
    const folder = mkdtempSync(join(tmpdir(), "capacity-start-gate-"));
    try {
      const limits = join(folder, "limits.json");
      writeFileSync(limits, JSON.stringify(LIMITS));
      writeStartJobs(join(folder, "pass"), headJobsOf());
      const run = (runs: string, ...more: string[]) =>
        spawnSync(process.execPath, [COMMAND, "gate", "--limits", limits, "--runs", join(folder, runs), "--commit", HEAD, ...more], { encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: "" } });
      const pass = run("pass");
      expect(pass.stderr).toBe("");
      expect(pass.status).toBe(0);
      expect(pass.stdout).toContain("in 5 runs: pass");
      writeStartJobs(join(folder, "block"), headJobsOf(5, (record, job) => (job >= 2 ? withReading(record, "live-1844", "live", quantity(200_000_000, "B")) : record)));
      const block = run("block");
      expect(block.status).toBe(1);
      expect(block.stdout).toContain("in 5 runs: block");
      const accepted = run("block", "--accept", "true");
      expect(accepted.status).toBe(0);
      expect(accepted.stdout).toContain("The app accepts a change of its start in this head.");
      expect(run("pass", "--base", OTHER).status).toBe(1);
      expect(run("pass", "--base", "", "--accept", "false").status).toBe(0);
      const bad = run("pass", "--accept", "yes");
      expect(bad.status).toBe(1);
      expect(bad.stderr).toContain("--accept is not true or false: yes");
      const usage = spawnSync(process.execPath, [COMMAND, "gate", "--limits", limits], { encoding: "utf8" });
      expect(usage.status).toBe(1);
      expect(usage.stderr).toContain("The command needs --limits, --runs and --commit.");
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }, COMMAND_TIME);

  it("writes again=true for a second look and passes, and the second look decides with the runs of both", () => {
    const folder = mkdtempSync(join(tmpdir(), "capacity-start-looks-"));
    try {
      const limits = join(folder, "limits.json");
      writeFileSync(limits, JSON.stringify(LIMITS));
      const out = join(folder, "output");
      const run = (runs: string, ...more: string[]) => {
        writeFileSync(out, "");
        const args = [COMMAND, "gate", "--limits", limits, "--runs", join(folder, runs), "--commit", HEAD, "--looks", "2", ...more];
        const { status, stdout, stderr } = spawnSync(process.execPath, args, { encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: "" } });
        return { status, stdout, stderr, output: readFileSync(out, "utf8") };
      };
      writeStartJobs(join(folder, "noisy"), oneNoisyJob());
      writeStartJobs(join(folder, "pass"), headJobsOf());
      writeStartJobs(join(folder, "block"), headJobsOf(5, (record) => scaled(record, ["main", "main~aa"], "routes-40000", "live", () => 1.03)));
      writeStartJobs(join(folder, "second"), secondJobsOf());
      writeStartJobs(join(folder, "second-noisy"), secondJobsOf(5, (record) => noisy(record)));
      expect(run("noisy", "--again-out", out)).toMatchObject({ status: 0, stderr: "", output: "again=true\n" });
      expect(run("pass", "--again-out", out)).toMatchObject({ status: 0, output: "again=false\n" });
      expect(run("block", "--again-out", out)).toMatchObject({ status: 1, output: "again=false\n" });
      // With no output, no job can start the second look. Then a no read fails the command.
      expect(run("noisy")).toMatchObject({ status: 1, output: "" });
      const second = run("second", "--earlier", join(folder, "noisy"));
      expect([second.status, second.stderr]).toEqual([0, ""]);
      expect(second.stdout).toContain("in 5 runs: pass");
      expect(run("second-noisy", "--earlier", join(folder, "noisy")).status).toBe(1);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }, 2 * COMMAND_TIME);
});
