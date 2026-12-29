import { describe, expect, it } from "vitest";
import { floorLimitsOf, floorLimitsSummaryOf, measuresWithNoLimit } from "./floor-limits.ts";
import { FLOOR_LIMITS, GC_FLOOR_MEASURES } from "./floor.ts";
import { runOf, timedOf } from "./law-fixtures.ts";
import type { LawsProblem } from "./laws.ts";
import type { Timed } from "./manifest.ts";

/** This function gives one floor job of the plan floor-gc with a floor of the share. */
const gcJob = (floor: number, id: number, problems: Timed["verdict"]["problems"] = []): Timed =>
  timedOf("floor-gc", runOf(id), "CPU A", `2026-12-28T0${id}:00:00Z`, { check: "floor-gc", values: { "gc.share.floor": floor }, problems });

describe("floorLimitsOf", () => {
  it("gives the worst floor plus the spread, rounded up, from 5 jobs", () => {
    const jobs = [0.1, 0.12, 0.2, 0.15, 0.1111].map((floor, index) => gcJob(floor, index + 1));
    // the worst 0.2, and the spread 0.1
    expect(floorLimitsOf(jobs, ["gc.share"])).toEqual([{ measure: "gc.share", jobs: 5, cpus: ["CPU A"], least: 0.1, most: 0.2, limit: 0.3 }]);
    expect(floorLimitsSummaryOf(floorLimitsOf(jobs, ["gc.share"]))).toContain("| `gc.share` | 5 | CPU A | 0.1 to 0.2 | 0.3 |");
    expect(floorLimitsOf(jobs, ["gc.pause.max"])).toEqual([]);
  });

  it("gives no limit from 4 jobs, and reads no job with a problem", () => {
    const jobs = [0.1, 0.12, 0.2, 0.15].map((floor, index) => gcJob(floor, index + 1));
    const bad = gcJob(9, 5, [{ code: "limit", path: "x", message: "a problem" }]);
    const reads = floorLimitsOf([...jobs, bad], ["gc.share"]);
    expect(reads[0]).toMatchObject({ jobs: 4, most: 0.2, limit: undefined });
    expect(floorLimitsSummaryOf(reads)).toContain("none: 5 jobs or more give it");
    expect(floorLimitsSummaryOf([])).toBe("");
  });

  it("names each job that gave no floor, and no job of another check", () => {
    const bad = gcJob(9, 1, [{ code: "limit", path: "x", message: "a problem" }]);
    const other = { ...bad, verdict: { ...bad.verdict, check: "floor" } };
    const skipped: LawsProblem[] = [];
    expect(floorLimitsOf([bad, other], ["gc.share"], skipped)).toEqual([]);
    expect(skipped).toHaveLength(1);
    const text = floorLimitsSummaryOf([], skipped).replaceAll("\\", "");
    expect(text).toContain("No floor job gave a floor.");
    expect(text).toContain("The verdict of the floor job has 1 problems.");
  });

  it("gives the limits of the plan floor again from the least and the most of its first runs", () => {
    const jobs = [0.011546, 0.07939, 0.05, 0.05, 0.05].map((floor, index) => timedOf("floor", runOf(index + 1), "CPU A", `2026-12-28T0${index}:00:00Z`, { check: "floor", values: { "cpu.request.floor": floor }, problems: [] }));
    expect(floorLimitsOf(jobs, ["cpu.request"])[0]?.limit).toBe(FLOOR_LIMITS["cpu.request"]);
  });

  it("gives the limits of the collector again from the 7 jobs of the Lab run 52347290868, and asks for no limit on their CPU model", () => {
    const share = [1.380935, 0.549907, 1.907469, 0.38318, 0.263059, 1.543214, 1.890922];
    const pause = [10.439096, 2.522273, 12.979527, 3.815399, 4.309659, 9.448874, 12.120254];
    const jobsOn = (cpu: string): readonly Timed[] => share.map((floor, index) => timedOf("floor-gc", runOf(index + 1), cpu, `2026-12-28T0${index}:00:00Z`, { check: "floor-gc", values: { "gc.share.floor": floor, "gc.pause.max.floor": pause[index]! }, problems: [] }));
    const jobs = jobsOn("Intel(R) Xeon(R) 6975P-C");
    expect(floorLimitsOf(jobs, GC_FLOOR_MEASURES).map((each) => [each.measure, each.jobs, each.limit])).toEqual(GC_FLOOR_MEASURES.map((measure) => [measure, 7, FLOOR_LIMITS[measure]]));
    // the limits hold on the CPU model of the run, and each other model needs its own
    expect(floorLimitsOf(jobs)).toEqual([]);
    expect(floorLimitsOf([...jobs, ...jobsOn("CPU A")]).map((each) => [each.measure, each.jobs, each.cpus])).toEqual(GC_FLOOR_MEASURES.map((measure) => [measure, 7, ["CPU A"]]));
  });

  it("asks for a limit of each measure that has none", () => {
    expect(measuresWithNoLimit(() => 1)).toEqual([]);
    expect(measuresWithNoLimit((measure) => (measure === "memory" ? undefined : 1))).toEqual(["memory"]);
  });
});
