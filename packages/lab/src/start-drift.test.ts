import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { quantity } from "@mark1russell7/quantity";
import { describe, expect, it } from "vitest";
import {
  START_DRIFT_DAYS,
  START_GATE_RECORD_FILE,
  START_GATE_RECORD_FORMAT,
  onMain,
  readStartGateRecords,
  startDriftOf,
  startDriftSummaryOf,
  startGateRecordOf,
  startGrowthOf,
  startGrowthSummaryOf,
  startPastOf,
  withStartCommit,
  type StartGateRecord,
} from "./start-drift.ts";
import { START_BASE_ARM, START_BLOCK_RUNS, START_GROWTH_BUDGET, type StartGate, type StartGateUse } from "./start-gate.ts";
import { readStartLimits, type StartLimits } from "./start-limits.ts";

const FILE = "alerts-tail-gate.limits.json";
const limits = readStartLimits(fileURLToPath(new URL(`../../capacity/limits/${FILE}`, import.meta.url)))!;
const POINT = limits.points[0]!.id;

/** This function gives the use of one limit by one arm of one run. */
const use = (run: string, arm: string, value: number, measure = "start.live"): StartGateUse => ({
  run,
  arm,
  point: POINT,
  use: { limit: measure, measure, value: quantity(value, "B"), amount: quantity(1, "B"), use: value, holds: value <= 1 },
});

/** This function gives a gate of the limits with these uses. */
const gateOf = (uses: readonly StartGateUse[], over: Partial<StartGate> = {}): StartGate => ({
  case: limits.case,
  arm: limits.arm,
  commit: "a".repeat(40),
  base: "b".repeat(40),
  limitsCommit: limits.commit,
  outcome: "pass",
  accept: false,
  runs: [],
  uses,
  budget: [],
  pairs: [],
  findings: [],
  ...over,
});

/** This function gives the record of a pull request gate at a time, with these uses. */
const record = (at: string, uses: readonly StartGateUse[], over: Partial<StartGateRecord> = {}): StartGateRecord => ({
  ...startGateRecordOf(gateOf(uses), { limits: FILE, event: "pull_request", ref: "refs/pull/7/merge", main: "main", at, url: `https://example.test/runs/${at}` }),
  ...over,
});

/** The uses of a gate where the base passes a ceiling in 3 runs: main is past the limits. */
const past = [use("1/1/1", START_BASE_ARM, 1.01), use("1/2/1", START_BASE_ARM, 1.02), use("1/3/1", START_BASE_ARM, 1.03), use("1/1/1", limits.arm, 1.01)];
/** The uses of a gate where each arm holds each ceiling. */
const held = [use("1/1/1", START_BASE_ARM, 0.98), use("1/1/1", limits.arm, 0.99)];

describe("onMain", () => {
  it("tells a run on the default branch from a run of a pull request", () => {
    expect(onMain(record("2026-12-02T07:00:00Z", [], { event: "schedule", ref: "refs/heads/main" }))).toBe(true);
    expect(onMain(record("2026-12-02T07:00:00Z", [], { event: "workflow_dispatch", ref: "refs/heads/main" }))).toBe(true);
    expect(onMain(record("2026-12-02T07:00:00Z", []))).toBe(false);
    expect(onMain(record("2026-12-02T07:00:00Z", [], { event: "schedule", ref: "refs/heads/other" }))).toBe(false);
  });
});

describe("startPastOf", () => {
  it(`counts the passes of the base in ${START_BLOCK_RUNS} runs, and not in fewer`, () => {
    expect(START_BLOCK_RUNS).toBe(3);
    expect(startPastOf(record("2026-12-02T07:00:00Z", past)).map((each) => each.run)).toEqual(["1/1/1", "1/2/1", "1/3/1"]);
    expect(startPastOf(record("2026-12-02T07:00:00Z", past.filter((each) => each.run !== "1/3/1")))).toEqual([]);
  });

  it("does not count one slow run of the base below the use of one run", () => {
    expect(startPastOf(record("2026-12-02T07:00:00Z", [use("1/1/1", START_BASE_ARM, 1.5)]))).toEqual([]);
    expect(startPastOf(record("2026-12-02T07:00:00Z", [use("1/1/1", START_BASE_ARM, 2.5)]))).toHaveLength(1);
  });

  it("counts the head only in a run on the default branch", () => {
    const head = [use("1/1/1", limits.arm, 1.05), use("1/2/1", limits.arm, 1.04), use("1/3/1", limits.arm, 1.03)];
    expect(startPastOf(record("2026-12-02T07:00:00Z", head))).toEqual([]);
    expect(startPastOf(record("2026-12-02T07:00:00Z", head, { event: "schedule", ref: "refs/heads/main" }))).toHaveLength(3);
  });

  it("does not join the passes of two measures", () => {
    expect(startPastOf(record("2026-12-02T07:00:00Z", [use("1/1/1", START_BASE_ARM, 1.1), use("1/2/1", START_BASE_ARM, 1.1, "start.peak")]))).toEqual([]);
  });
});

describe("startDriftOf", () => {
  const today = "2026-12-03";

  it(`derives again when main is past the limits on ${START_DRIFT_DAYS} days in a row`, () => {
    const drift = startDriftOf(limits, FILE, [record("2026-12-02T07:00:00Z", past), record("2026-12-03T07:00:00Z", past)], { today });
    expect([drift.outcome, drift.derive]).toEqual(["derive", true]);
    expect(drift.days.map((day) => [day.date, day.reads, day.past, day.drift])).toEqual([
      ["2026-12-03", 1, 1, true],
      ["2026-12-02", 1, 1, true],
    ]);
    expect(startDriftSummaryOf(drift)).toContain("derive again");
  });

  it("keeps the limits when the latest day holds them", () => {
    const drift = startDriftOf(limits, FILE, [record("2026-12-02T07:00:00Z", past), record("2026-12-03T07:00:00Z", held)], { today });
    expect([drift.outcome, drift.derive]).toEqual(["keep", false]);
    expect(drift.reason).toContain("Main holds the limits on 2026-12-03");
    expect(startDriftSummaryOf(drift)).toContain(": keep. ");
  });

  it("needs half of the records of a day", () => {
    const day = (date: string, pasts: number, helds: number): StartGateRecord[] => [
      ...Array.from({ length: pasts }, (_, index) => record(`${date}T0${index}:00:00Z`, past)),
      ...Array.from({ length: helds }, (_, index) => record(`${date}T1${index}:00:00Z`, held)),
    ];
    expect(startDriftOf(limits, FILE, [...day("2026-12-02", 2, 2), ...day("2026-12-03", 2, 2)], { today }).derive).toBe(true);
    expect(startDriftOf(limits, FILE, [...day("2026-12-02", 2, 2), ...day("2026-12-03", 1, 2)], { today }).derive).toBe(false);
  });

  it("keeps the limits for days that are not in a row", () => {
    const drift = startDriftOf(limits, FILE, [record("2026-12-01T07:00:00Z", past), record("2026-12-03T07:00:00Z", past)], { today });
    expect([drift.outcome, drift.derive]).toEqual(["keep", false]);
    expect(drift.reason).toContain("not days in a row");
  });

  // CAP-141: the gates of alerts gave no record, and the check said "keep". A no read is not a keep.
  it("gives no read, not keep, for no records, too few days and an old read", () => {
    const none = startDriftOf(limits, FILE, [], { today });
    expect([none.outcome, none.derive]).toEqual(["no-read", false]);
    expect(none.reason).toContain("on 0 days");
    expect(none.reason).toContain("No gate of the app gave a record of these limits.");
    expect(startDriftSummaryOf(none)).toContain(": no read. ");
    expect(startDriftSummaryOf(none)).not.toContain("keep");
    const one = startDriftOf(limits, FILE, [record("2026-12-03T07:00:00Z", past)], { today });
    expect([one.outcome, one.reason]).toEqual(["no-read", expect.stringContaining("on 1 days")]);
    const old = startDriftOf(limits, FILE, [record("2026-11-30T07:00:00Z", past), record("2026-12-01T07:00:00Z", past)], { today });
    expect([old.outcome, old.reason]).toEqual(["no-read", expect.stringContaining("before the day before")]);
  });

  it("reads the day before today as fresh, and skips a day with no read", () => {
    const drift = startDriftOf(limits, FILE, [record("2026-12-01T07:00:00Z", past), record("2026-12-02T07:00:00Z", past), record("2026-12-03T07:00:00Z", [])], { today });
    expect(drift.derive).toBe(true);
    expect(drift.days.map((day) => day.date)).toEqual(["2026-12-02", "2026-12-01"]);
  });

  it("ignores the records of the limits of another commit, another case and another file", () => {
    const records = [
      record("2026-12-02T07:00:00Z", past, { gate: gateOf(past, { limitsCommit: "c".repeat(40) }) }),
      record("2026-12-03T07:00:00Z", past, { gate: gateOf(past, { case: "other/main" }) }),
      record("2026-12-03T08:00:00Z", past, { limits: "other.limits.json" }),
    ];
    const drift = startDriftOf(limits, FILE, records, { today });
    expect([drift.outcome, drift.derive]).toEqual(["no-read", false]);
    expect(drift.days).toEqual([]);
    expect(drift.ignored).toBe(2);
    expect(drift.reason).toContain(`2 records are of the limits of another commit than ${limits.commit.slice(0, 7)}`);
  });
});

describe("readStartGateRecords", () => {
  it("reads each record file of a folder and tells each bad file", () => {
    const folder = mkdtempSync(join(tmpdir(), "start-drift-"));
    try {
      mkdirSync(join(folder, "a"));
      mkdirSync(join(folder, "b"));
      writeFileSync(join(folder, "a", START_GATE_RECORD_FILE), JSON.stringify(record("2026-12-02T07:00:00Z", past)));
      writeFileSync(join(folder, "b", START_GATE_RECORD_FILE), JSON.stringify({ format: "other" }));
      writeFileSync(join(folder, "b", "timed.json"), "{}");
      const { records, problems } = readStartGateRecords(folder);
      expect(records.map((each) => each.format)).toEqual([START_GATE_RECORD_FORMAT]);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain("is not a record");
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe("startGrowthOf", () => {
  /** This function gives the limits with each value of each derivation times a factor. */
  const scaled = (factor: number): StartLimits => ({
    ...limits,
    points: limits.points.map((point) => ({
      ...point,
      derivations: Object.fromEntries(Object.entries(point.derivations).map(([id, each]) => [id, { ...each, values: each.values.map((value) => value * factor) }])),
    })),
  });

  it(`flags a median that grew by more than ${START_GROWTH_BUDGET * 100} %`, () => {
    const growths = startGrowthOf(scaled(0.9), limits);
    expect(growths.length).toBe(limits.points.length * Object.keys(limits.points[0]!.derivations).length);
    expect(growths.every((each) => each.over && Math.abs(each.growth - 1 / 0.9 + 1) < 1e-9)).toBe(true);
    expect(startGrowthSummaryOf(growths)).toContain("need the yes of the app");
  });

  it("does not flag a small growth", () => {
    const growths = startGrowthOf(scaled(0.99), limits);
    expect(growths.some((each) => each.over)).toBe(false);
    expect(startGrowthSummaryOf(growths)).toContain("or less");
  });

  it("skips a point that the earlier limits do not have", () => {
    expect(startGrowthOf({ ...limits, points: [] }, limits)).toEqual([]);
  });
});

describe("withStartCommit", () => {
  const plan = { format: "capacity-plan/1", id: "p", cases: [{ id: "p/main", arms: [{ id: "main", commit: "old" }, { id: "base", commit: "old" }] }, { id: "p/other", arms: [{ id: "main", commit: "old" }] }] };

  it("moves each arm of the case to the commit, and no arm of another case", () => {
    expect(withStartCommit(plan, "p/main", "new")).toEqual({
      ...plan,
      cases: [{ id: "p/main", arms: [{ id: "main", commit: "new" }, { id: "base", commit: "new" }] }, plan.cases[1]],
    });
  });

  it("throws for a plan with no such case", () => {
    expect(() => withStartCommit(plan, "p/none", "new")).toThrow('The plan has no case "p/none".');
    expect(() => withStartCommit({}, "p/main", "new")).toThrow("The plan has no list of cases.");
  });
});
