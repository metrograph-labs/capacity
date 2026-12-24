import { readdirSync, readFileSync } from "node:fs";
import { parseWorkflow } from "@mark1russell7/conventions";
import { describe, expect, it } from "vitest";
import {
  coverageProblem,
  ONE_PULL_SINCE,
  parseRuns,
  REFRESH_DAYS,
  refreshWindow,
  runKey,
  runnerLoad,
  runStays,
  runsOption,
  sharePeak,
  withRunsOption,
} from "./runner-load.ts";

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

describe("refreshWindow", () => {
  const DAY = 86_400_000;

  it(`reads the ${String(REFRESH_DAYS)} days before the read`, () => {
    const now = ONE_PULL_SINCE + 10 * DAY;
    expect(refreshWindow(now)).toEqual({ from: now - REFRESH_DAYS * DAY, to: now });
    expect(refreshWindow(ONE_PULL_SINCE + REFRESH_DAYS * DAY)).toEqual({ from: ONE_PULL_SINCE, to: ONE_PULL_SINCE + REFRESH_DAYS * DAY });
  });

  it("waits while the window starts before the current workflows", () => {
    const window = refreshWindow(ONE_PULL_SINCE + 2.5 * DAY);
    expect(window).toEqual({ problem: expect.stringContaining("cover 2.5 days of 7") });
    expect("problem" in window && window.problem).toContain("waits until 2026-12-09T09:53:49.000Z");
    expect(refreshWindow(ONE_PULL_SINCE - DAY)).toEqual({ problem: expect.stringContaining("cover 0.0 days") });
  });
});

describe("sharePeak", () => {
  /** A workflow that a person starts, with one group for each run and a matrix of `jobs` jobs. */
  const manual = (file: string, jobs: number) =>
    parseWorkflow(
      file,
      `on:\n  workflow_dispatch:\nconcurrency:\n  group: x-\${{ github.run_id }}\njobs:\n  a:\n    runs-on: ubuntu-latest\n    strategy:\n      matrix:\n        n: [${Array.from({ length: jobs }, (_, index) => index).join(", ")}]\n    steps:\n      - run: "true"\n`,
    );
  const workflows = [manual("a.yml", 3), manual("b.yml", 2)];
  const manifest = (share: number, runs?: readonly string[]) => ({ conventions: { rules: { "runner-peak": { share, burst: 5, ...(runs ? { runs } : {}) } } } });

  it("counts the largest class other one time with no measured runs", () => {
    expect(sharePeak(workflows, manifest(4))).toEqual({ peak: 3, parts: [{ key: "a.yml@other", jobs: 3 }], share: 4, fits: true });
  });

  it("adds up the measured classes other, so the same workflows can pass the share", () => {
    expect(sharePeak(workflows, manifest(4, ["a.yml@other=1", "b.yml@other=1"]))).toEqual({
      peak: 5,
      parts: [
        { key: "a.yml@other", jobs: 3, runs: 1 },
        { key: "b.yml@other", jobs: 2, runs: 1 },
      ],
      share: 4,
      fits: false,
    });
    expect(sharePeak(workflows, manifest(5, ["a.yml@other=1", "b.yml@other=1"])).fits).toBe(true);
  });

  it("gives parts whose sum is the peak, for the workflows of this repository", () => {
    const folder = new URL("../../../.github/workflows/", import.meta.url);
    const files = readdirSync(folder).filter((name) => name.endsWith(".yml"));
    const own = files.map((name) => parseWorkflow(name, readFileSync(new URL(name, folder), "utf8")));
    const option = ["lab.yml@other=2", "pages.yml@push=1", "pull-request.yml@pull=9", "start-limits.yml@other=2"];
    for (const runs of [[], option]) {
      const { peak, parts } = sharePeak(own, manifest(36, runs));
      expect(parts.reduce((sum, part) => sum + part.jobs, 0)).toBe(peak);
      expect(parts.map((part) => part.jobs)).toEqual(parts.map((part) => part.jobs).sort((a, b) => b - a));
    }
  });

  it("throws for a rule with no share", () => {
    expect(() => sharePeak(workflows, { conventions: { rules: { "runner-peak": { burst: 5 } } } })).toThrow("no share or no burst");
  });
});

describe("withRunsOption", () => {
  const manifest = { name: "root", conventions: { rules: { "runner-peak": { share: 36, burst: 9 }, other: { a: 1 } } } };

  it("writes the sorted runs into the options of the rule and keeps each other field", () => {
    expect(withRunsOption(manifest, ["pull-request.yml@pull=3", "lab.yml@other=2"])).toEqual({
      name: "root",
      conventions: { rules: { "runner-peak": { share: 36, burst: 9, runs: ["lab.yml@other=2", "pull-request.yml@pull=3"] }, other: { a: 1 } } },
    });
    expect(manifest.conventions.rules["runner-peak"]).toEqual({ share: 36, burst: 9 });
  });

  it("replaces the earlier runs", () => {
    const earlier = withRunsOption(manifest, ["lab.yml@pull=9"]);
    expect(withRunsOption(earlier, ["lab.yml@pull=4"])).toEqual(withRunsOption(manifest, ["lab.yml@pull=4"]));
  });

  it("throws for a file with no options of the rule", () => {
    expect(() => withRunsOption({ name: "root" }, [])).toThrow("no options of the rule runner-peak");
    expect(() => withRunsOption(null, [])).toThrow("no options of the rule runner-peak");
  });

  it("reads the root package.json of this repository", () => {
    const root: unknown = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8"));
    const next = withRunsOption(root, ["ci.yml@pull=1"]);
    expect(next["conventions"]).toMatchObject({ rules: { "runner-peak": { share: 36, runs: ["ci.yml@pull=1"] } } });
  });
});
