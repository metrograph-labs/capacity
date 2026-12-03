import { describe, expect, it } from "vitest";
import { coverageProblem, parseRuns, runKey, runnerLoad, runStays, runsOption } from "./runner-load.ts";

const T0 = Date.parse("2026-11-25T00:00:00Z");
const at = (minutes: number): string => new Date(T0 + minutes * 60_000).toISOString();

/** One run record of the Actions API, with only the fields that the read uses. */
const run = (path: string, event: string, start: number, end: number, more: Record<string, unknown> = {}) => ({
  path: `.github/workflows/${path}`,
  event,
  created_at: at(start),
  run_started_at: at(start),
  updated_at: at(end),
  status: "completed",
  conclusion: "success",
  ...more,
});

describe("runKey", () => {
  it("gives the workflow file and the class of the event", () => {
    expect(runKey(".github/workflows/ci.yml", "pull_request")).toBe("ci.yml@pull");
    expect(runKey(".github/workflows/ci.yml", "merge_group")).toBe("ci.yml@push");
    expect(runKey(".github/workflows/lab.yml", "workflow_dispatch")).toBe("lab.yml@other");
  });

  it("gives no key to a called workflow or a dynamic workflow", () => {
    expect(runKey(".github/workflows/ci.yml", "workflow_call")).toBeUndefined();
    expect(runKey("dynamic/pages/pages-build-deployment", "dynamic")).toBeUndefined();
  });
});

describe("runStays", () => {
  const now = T0 + 100 * 60_000;

  it("reads a completed run from its start to its last change, in minutes", () => {
    const { stays, left } = runStays([run("ci.yml", "push", 0, 4)], { now });
    expect(stays).toEqual([{ key: "ci.yml@push", start: T0 / 60_000, end: T0 / 60_000 + 4 }]);
    expect(left).toBe(0);
  });

  it("censors a run in progress, and leaves out a skipped, a queued and an empty run", () => {
    const runs = [
      run("lab.yml", "pull_request", 10, 10, { status: "in_progress", conclusion: null }),
      run("lab.yml", "pull_request", 10, 12, { conclusion: "skipped" }),
      run("lab.yml", "pull_request", 10, 10, { status: "queued", conclusion: null }),
      run("lab.yml", "pull_request", 10, 10),
      "not a run",
    ];
    const { stays, left } = runStays(runs, { now });
    expect(stays).toEqual([{ key: "lab.yml@pull", start: T0 / 60_000 + 10 }]);
    expect(left).toBe(4);
  });

  it("selects the runs by their creation time", () => {
    const runs = [run("ci.yml", "push", 0, 1), run("ci.yml", "push", 50, 51), run("ci.yml", "push", 90, 91)];
    const { stays } = runStays(runs, { from: T0 + 10 * 60_000, to: T0 + 90 * 60_000, now });
    expect(stays.map((stay) => stay.start - T0 / 60_000)).toEqual([50]);
  });
});

describe("coverageProblem", () => {
  const now = T0 + 5 * 1440 * 60_000;

  it("finds records that start more than one day after from: a query cut at 1000 runs", () => {
    const late = runStays([run("ci.yml", "push", 2 * 1440, 2 * 1440 + 1)], { from: T0, now });
    expect(late.first).toBe(T0 + 2 * 1440 * 60_000);
    expect(coverageProblem(late, T0)).toContain("one query for each day");
  });

  it("accepts records that start within one day of from, and a read with no from or no runs", () => {
    const soon = runStays([run("ci.yml", "push", 1440, 1441)], { from: T0, now });
    expect(coverageProblem(soon, T0)).toBeUndefined();
    expect(coverageProblem(soon, undefined)).toBeUndefined();
    expect(coverageProblem(runStays([], { from: T0, now }), T0)).toBeUndefined();
  });
});

describe("runnerLoad", () => {
  it("gives the most runs at one time of each key, and the values of the option runs", () => {
    // Three pull requests start at one time and run 10 minutes. One push runs alone.
    const runs = [0, 0, 0].map((start) => run("lab.yml", "pull_request", start, start + 10));
    runs.push(run("ci.yml", "push", 30, 34));
    const reads = runnerLoad(runs, { now: T0 + 60 * 60_000 });
    expect(reads.map((read) => [read.key, read.peak])).toEqual([
      ["ci.yml@push", 1],
      ["lab.yml@pull", 3],
    ]);
    expect(runsOption(reads)).toEqual(["ci.yml@push=1", "lab.yml@pull=3"]);
  });
});

describe("parseRuns", () => {
  const one = run("ci.yml", "push", 0, 1);

  it("reads an array, a page of the API and one run on each line", () => {
    expect(parseRuns(JSON.stringify([one]))).toEqual([one]);
    expect(parseRuns(JSON.stringify({ total_count: 1, workflow_runs: [one] }, null, 2))).toEqual([one]);
    expect(parseRuns(`${JSON.stringify(one)}\n\n${JSON.stringify(one)}\n`)).toEqual([one, one]);
    expect(parseRuns("  ")).toEqual([]);
  });
});
