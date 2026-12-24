// The check of a law against a job that its fit did not use (held-out.ts).
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { Law } from "@mark1russell7/capacity";
import { describe, expect, it } from "vitest";
import { heldOutJobs, heldOutSummaryOf } from "./held-out.ts";
import { readLawFile } from "./jobs.ts";

const lawOf = (id: string): Law => readLawFile(fileURLToPath(new URL(`../../capacity/laws/${id}.law.json`, import.meta.url)));
const FEEDS = "alerts-runtime/alerts-start-feeds/xeon-6975p-c/main/first/heap";
const PERSONS = "alerts-runtime/alerts-start-persons/xeon-6975p-c/main/first/heap";
const law = lawOf(FEEDS);
const points = law.points ?? [];
const jobOf = (point: { readonly run: number; readonly job: string }): string => `${point.run}/${point.job}`;

describe("a law against a job that its fit did not use", () => {
  it("holds for a recorded law, and reads each point of each job one time", () => {
    const check = heldOutJobs(law);
    if (check.tag === "err") throw new Error(check.error);
    expect(check.value).toMatchObject({ law: FEEDS, level: 0.95, holds: true, points: points.length });
    expect(check.value.jobs.map((each) => each.job)).toEqual([...new Set(points.map(jobOf))]);
    expect(check.value.jobs.reduce((sum, each) => sum + each.points, 0)).toBe(points.length);
    expect(check.value.inside / check.value.points).toBeGreaterThan(0.9);
  });

  it("does not hold when one job has another cost, and the points of that job are out of the range", () => {
    const moved = jobOf(points[0] as (typeof points)[number]);
    const check = heldOutJobs({ ...law, points: points.map((point) => (jobOf(point) === moved ? { ...point, value: point.value * 1.5 } : point)) });
    if (check.tag === "err") throw new Error(check.error);
    expect(check.value.holds).toBe(false);
    expect(check.value.jobs.find((each) => each.job === moved)?.inside).toBe(0);
  });

  it("gives an error for a law with no points and for a law of 5 jobs, because each fit needs 5 jobs", () => {
    const { points: _, ...bare } = law;
    expect(heldOutJobs(bare)).toEqual({ tag: "err", error: `The law ${FEEDS} has no points. Only a Lab run gives them.` });
    expect(heldOutJobs(lawOf(PERSONS))).toMatchObject({ tag: "err", error: expect.stringContaining("thus 5 groups or more") });
  });

  it("tells the verdict of each law in the summary, or the cause of no read", () => {
    const rows = heldOutSummaryOf([law, lawOf(PERSONS)]).split("\n").filter((line) => line.startsWith("| alerts"));
    expect(rows[0]).toMatch(/\| 7 \| \d+ of 63 \| holds \|$/);
    expect(rows[1]).toMatch(/\| {2}\| {2}\| no read\\: Without the job /);
  });
});

describe("the command held-out", () => {
  const run = (...args: readonly string[]) => spawnSync(process.execPath, [fileURLToPath(new URL("./laws.main.ts", import.meta.url)), "held-out", ...args], { encoding: "utf8" });

  it("gives the verdict of the named laws, and an error for no law and for a law that the folder does not have", { timeout: 60_000 }, () => {
    const ran = run("--law", FEEDS);
    expect([ran.status, ran.stderr]).toEqual([0, ""]);
    expect(ran.stdout).toContain("holds |");
    expect(run()).toMatchObject({ status: 1, stderr: expect.stringContaining("The command needs --law.") });
    expect(run("--law", "a/b/c/d")).toMatchObject({ status: 1, stderr: "The folder has no law a/b/c/d.\n" });
  });
});
