import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Law } from "@mark1russell7/capacity";
import { describe, expect, it } from "vitest";
import { readLaws } from "./jobs.ts";
import { LAW_CPU, dispatchOf, runGroups, waitingPlans, waitingSummaryOf } from "./law-runs.ts";
import { CPU_IDS } from "./laws.ts";
import { LAW_PLAN_JOBS, MAX_JOBS, planMinutes, readPlans } from "./plan.ts";

const PLANS = readPlans(fileURLToPath(new URL("../plans/", import.meta.url))).plans;
const LAWS = readLaws(fileURLToPath(new URL("../../capacity/laws/", import.meta.url)));
const planOf = (id: string) => PLANS.find((each) => each.id === id)!;

/** This function gives the laws of the plan rate with a version of the harness. */
const rateLaws = (harness: string): readonly Law[] =>
  LAWS.filter((law) => law.id.startsWith(`node-http/rate/${LAW_CPU}/`)).map((law) => ({ ...law, conditions: { ...law.conditions, harness } }));

describe("waitingPlans", () => {
  it("gives a plan with no law on the CPU model, and a plan with a law of another harness", () => {
    const plans = [planOf("rate"), planOf("gc-heap"), planOf("floor")];
    const laws = rateLaws("1.0.0");
    expect(laws.length).toBeGreaterThan(0);
    // the plan floor has no law set, thus it does not wait
    expect(waitingPlans(plans, laws, { harness: "1.0.0" })).toEqual([{ plan: "gc-heap", reason: "none", laws: 0, minutes: planMinutes(planOf("gc-heap")) }]);
    expect(waitingPlans(plans, laws, { harness: "1.0.1" }).map((each) => [each.plan, each.reason, each.laws])).toEqual([
      ["rate", "harness", laws.length],
      ["gc-heap", "none", 0],
    ]);
    expect(waitingPlans(plans, laws, { harness: "1.0.0", cpu: "epyc-7763" }).map((each) => each.plan)).toEqual(["rate", "gc-heap"]);
  });

  it("does not give a plan with start laws, because a start law has no harness", () => {
    const own = LAWS.filter((law) => law.id.split("/")[1] === "alerts-start-incidents");
    expect(own.length).toBeGreaterThan(0);
    expect(waitingPlans([planOf("alerts-start-incidents")], own, { harness: "0.0.0" })).toEqual([]);
  });

  it("knows the CPU model of the laws", () => {
    expect(Object.values(CPU_IDS)).toContain(LAW_CPU);
  });
});

describe("the dispatches", () => {
  it("keep each matrix at 256 jobs or fewer, and hold each plan one time", () => {
    const ids = PLANS.map((each) => each.id);
    const groups = runGroups(ids);
    expect(groups.flat()).toEqual(ids);
    for (const group of groups) expect(group.length * LAW_PLAN_JOBS).toBeLessThanOrEqual(MAX_JOBS);
    expect(runGroups([])).toEqual([]);
    for (const jobs of [0, 1.5, MAX_JOBS + 1]) expect(() => runGroups(ids, jobs)).toThrow(RangeError);
  });

  it("name only inputs that the workflow of the lab has", () => {
    const text = readFileSync(new URL("../../../.github/workflows/lab.yml", import.meta.url), "utf8");
    const dispatch = text.slice(text.indexOf("  workflow_dispatch:"), text.indexOf("\n  schedule:"));
    const inputs = [...dispatch.matchAll(/^ {6}([a-z]+):$/gm)].map((each) => each[1]);
    const given = [...dispatchOf(["rate"]).matchAll(/-f ([a-z]+)=/g)].map((each) => each[1]);
    expect(given).toEqual(["plans", "runs", "models", "bench"]);
    expect(inputs).toEqual(expect.arrayContaining(given));
    // the input models must reach the command, else each CPU model measures
    expect(text).toContain("MODELS: ${{ inputs.models }}");
    expect(text).toMatch(/timed\.main\.ts measure .*--models "\$MODELS"/);
  });

  it("are in the summary with each plan", () => {
    const waiting = waitingPlans([planOf("gc-heap"), planOf("rate")], [], { harness: "1.0.0" });
    const text = waitingSummaryOf(waiting);
    expect(text).toContain("| `gc-heap` | No law | 0 |");
    expect(text).toContain(dispatchOf(["gc-heap", "rate"]));
    expect(waitingSummaryOf([])).toBe(`Each plan with laws has its laws on ${LAW_CPU}.\n`);
  });

  it("come from the command waiting", () => {
    const command = fileURLToPath(new URL("./laws.main.ts", import.meta.url));
    const result = spawnSync(process.execPath, [command, "waiting", "--cpu", "epyc-7763"], { encoding: "utf8" });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("-f models=epyc-7763");
    const unknown = spawnSync(process.execPath, [command, "waiting", "--cpu", "none"], { encoding: "utf8" });
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toContain("The CPU id none is not one of");
  }, 60_000);
});
