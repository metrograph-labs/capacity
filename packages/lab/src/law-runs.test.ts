import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Law } from "@mark1russell7/capacity";
import { describe, expect, it } from "vitest";
import { readCompositions, readLaws } from "./jobs.ts";
import { ALERTS_COMPOSITIONS } from "./compose.ts";
import { GC_FLOOR_MEASURES } from "./floor.ts";
import { GC_FLOOR_PLAN, IDLE_PLAN, LAW_CPU, chosenWaiting, dispatchOf, floorPlansOf, waitingGroups, waitingPlans, waitingSummaryOf } from "./law-runs.ts";
import { CPU_IDS } from "./laws.ts";
import { FLOOR_PLAN, LAW_PLAN_JOBS, MAX_JOBS, planMinutes, readPlans } from "./plan.ts";
import type { PackageVersions } from "./packages.ts";
import { TOGETHER_PLAN } from "./together.ts";

const PLANS = readPlans(fileURLToPath(new URL("../plans/", import.meta.url))).plans;
const LAWS = readLaws(fileURLToPath(new URL("../../capacity/laws/", import.meta.url)));
const COMPOSITIONS = readCompositions(fileURLToPath(new URL("../../capacity/compositions/", import.meta.url)));
const planOf = (id: string) => PLANS.find((each) => each.id === id)!;

/** These programs load no package of the check, thus only the harness counts. */
const of = (): PackageVersions => ({});

/** This function gives the laws of the plan rate with a version of the harness. */
const rateLaws = (harness: string): readonly Law[] =>
  LAWS.filter((law) => law.id.startsWith(`node-http/rate/${LAW_CPU}/`)).map((law) => ({ ...law, conditions: { ...law.conditions, harness } }));

describe("waitingPlans", () => {
  it("gives a plan with no law on the CPU model, and a plan with a law of another harness", () => {
    const plans = [planOf("rate"), planOf("gc-heap"), planOf("floor")];
    const laws = rateLaws("1.0.0");
    expect(laws.length).toBeGreaterThan(0);
    // the plan floor has no law set, thus it does not wait
    expect(waitingPlans(plans, laws, { harness: "1.0.0", of })).toEqual([{ plan: "gc-heap", reason: "none", laws: 0, minutes: planMinutes(planOf("gc-heap")), floors: ["floor", "floor-gc"] }]);
    expect(waitingPlans(plans, laws, { harness: "1.0.1", of }).map((each) => [each.plan, each.reason, each.laws])).toEqual([
      ["rate", "packages", laws.length],
      ["gc-heap", "none", 0],
    ]);
    expect(waitingPlans(plans, laws, { harness: "1.0.0", of, cpu: "epyc-7763" }).map((each) => each.plan)).toEqual(["rate", "gc-heap"]);
  });

  it("gives a plan with start laws for its packages only, because a start law has no harness", () => {
    const own = LAWS.filter((law) => law.id.split("/")[1] === "alerts-start-incidents").map((law) => ({ ...law, conditions: { ...law.conditions, lag: "0.6.2" } }));
    const plans = [planOf("alerts-start-incidents")];
    expect(own.length).toBeGreaterThan(0);
    expect(waitingPlans(plans, own, { harness: "0.0.0", of: () => ({ "@mark1russell7/lag": "0.6.2" }) })).toEqual([]);
    expect(waitingPlans(plans, own, { harness: "0.0.0", of: () => ({ "@mark1russell7/lag": "0.6.3" }) }).map((each) => [each.plan, each.reason, each.laws])).toEqual([["alerts-start-incidents", "packages", own.length]]);
  });

  it("gives the plan together at the end, until the CPU model has a composition of its check", () => {
    const plans = [planOf(TOGETHER_PLAN), planOf("gc-heap")];
    const [alerts] = COMPOSITIONS;
    expect(alerts?.subject).toBe(ALERTS_COMPOSITIONS.subject);
    const waiting = waitingPlans(plans, [], { harness: "1.0.0", compositions: COMPOSITIONS });
    expect(waiting.map((each) => [each.plan, each.reason])).toEqual([["gc-heap", "none"], [TOGETHER_PLAN, "composition"]]);
    const checked = { ...alerts!, id: `node-http/${TOGETHER_PLAN}/${LAW_CPU}/cpu.request` };
    expect(waitingPlans(plans, [], { harness: "1.0.0", compositions: [checked] }).map((each) => each.plan)).toEqual(["gc-heap"]);
    // another CPU model has no check, and a caller with no compositions gets no answer on the plan
    expect(waitingPlans(plans, [], { harness: "1.0.0", cpu: "epyc-7763", compositions: [checked] }).map((each) => each.plan)).toContain(TOGETHER_PLAN);
    expect(waitingPlans(plans, [], { harness: "1.0.0" }).map((each) => each.plan)).toEqual(["gc-heap"]);
  });

  it("knows the CPU model of the laws", () => {
    expect(Object.values(CPU_IDS)).toContain(LAW_CPU);
  });
});

describe("the dispatches", () => {
  it("have the floor plans of the laws in each group, with 256 jobs or fewer and each plan one time", () => {
    const waiting = waitingPlans(PLANS, [], { harness: "1.0.0", compositions: [] });
    const groups = waitingGroups(waiting);
    const isFloor = (id: string): boolean => id === FLOOR_PLAN || id === GC_FLOOR_PLAN || id === IDLE_PLAN;
    expect(groups.flat().filter((id) => !isFloor(id))).toEqual(waiting.map((each) => each.plan));
    for (const group of groups) {
      expect(group.length * LAW_PLAN_JOBS).toBeLessThanOrEqual(MAX_JOBS);
      expect(new Set(group).size).toBe(group.length);
      // a fit reads the floors of its own runs only: with no floor job, `lawsOf` gives a problem and no law
      const needed = new Set(group.flatMap((id) => floorPlansOf(planOf(id))));
      expect(new Set(group.filter(isFloor))).toEqual(needed);
    }
    expect(waitingGroups([])).toEqual([]);
    for (const jobs of [0, 1.5, MAX_JOBS + 1]) expect(() => waitingGroups(waiting, jobs)).toThrow(RangeError);
    // 100 jobs for each plan leave two places, and gc-heap needs three
    expect(() => waitingGroups(waitingPlans([planOf("gc-heap")], [], { harness: "1.0.0" }), 100)).toThrow("the plan gc-heap and its floor plans");
  });

  it("read the floor of each measure from the plan whose check gives it", () => {
    for (const plan of PLANS) for (const id of floorPlansOf(plan)) expect(planOf(id).check).toBe(id);
    // a net measure also needs the idle base of its process
    for (const id of ["rate", "overhead"]) expect(floorPlansOf(planOf(id)), id).toEqual([FLOOR_PLAN, IDLE_PLAN]);
    expect(floorPlansOf(planOf("size-body"))).toEqual([FLOOR_PLAN]);
    expect(floorPlansOf(planOf("alerts-start-event"))).toEqual([]);
    const gc = planOf("gc-heap").laws!;
    expect(floorPlansOf({ laws: { ...gc, measures: gc.measures.filter((each) => (GC_FLOOR_MEASURES as readonly string[]).includes(each.id)) } })).toEqual([GC_FLOOR_PLAN]);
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
    expect(text).toContain(dispatchOf(["gc-heap", "rate", "floor", "floor-gc", "idle"]));
    expect(waitingSummaryOf(waiting, LAW_CPU, ["gc.share"])).toContain("The noise floor of `gc.share` has no limit.");
    // the limits of the collector hold on the CPU model of the laws only
    expect(waitingSummaryOf(waiting)).not.toContain("has no limit");
    expect(waitingSummaryOf(waiting, "epyc-7763")).toContain("The noise floor of `gc.share` and `gc.pause.max` has no limit.");
    expect(waitingSummaryOf(waiting, LAW_CPU, [])).not.toContain("has no limit");
    // the runs of a new harness come from the branch that pins it
    expect(waitingSummaryOf(waiting, LAW_CPU, [], "feat/pin")).toContain("--ref feat/pin -f plans=gc-heap,rate,floor,floor-gc,idle -f runs=48");
    expect(waitingSummaryOf(waiting)).toContain("With 48 jobs, a plan gets the jobs of a law 99 times in 100");
    const fewer = waitingSummaryOf(waiting, LAW_CPU, [], "main", 24);
    expect(fewer).toContain("With 24 jobs, a plan gets the jobs of a law 65 times in 100");
    expect(fewer).toContain("-f runs=24");
    expect(() => waitingSummaryOf(waiting, LAW_CPU, [], "main", Number("x"))).toThrow(RangeError);
    expect(dispatchOf(["rate"])).toContain("--ref main ");
    expect(waitingSummaryOf([])).toBe(`Each plan with laws has its laws on ${LAW_CPU}.\n`);
  });

  it("name each plan of the collector and of the parts of the runner until its law is on main", () => {
    const names = ["gc-alloc", "gc-heap", "parts-decisions", "parts-loops", "parts-loops-period"];
    const measured = new Set(LAWS.filter((law) => law.id.split("/")[2] === LAW_CPU).map((law) => law.id.split("/")[1]));
    const waiting = waitingPlans(PLANS, LAWS, { harness: "1.0.0" });
    for (const id of names) expect(waiting.some((each) => each.plan === id && each.reason === "none"), id).toBe(!measured.has(id));
  });

  it("are for the chosen plans only, and refuse a plan that does not wait", () => {
    const waiting = waitingPlans([planOf("gc-heap"), planOf("rate"), planOf("parts-loops")], [], { harness: "1.0.0" });
    expect(chosenWaiting(waiting, [])).toEqual(waiting);
    expect(chosenWaiting(waiting, ["parts-loops", "gc-heap"]).map((each) => each.plan)).toEqual(["gc-heap", "parts-loops"]);
    expect(() => chosenWaiting(waiting, ["floor"])).toThrow("These plans do not wait for runs: floor.");
  });

  it("come from the command waiting", () => {
    const command = fileURLToPath(new URL("./laws.main.ts", import.meta.url));
    const result = spawnSync(process.execPath, [command, "waiting", "--cpu", "epyc-7763"], { encoding: "utf8" });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("-f models=epyc-7763");
    // the share comes from the jobs on the CPU model of the laws, thus another CPU model gets no chance
    expect(result.stdout).toContain("The share of the jobs on epyc-7763 is not known");
    expect(result.stdout).not.toContain("times in 100");
    expect(result.stdout).toContain("| `together` | No composition | 0 |");
    // the option --plan reaches the command: no other plan is in the table
    const one = spawnSync(process.execPath, [command, "waiting", "--cpu", "epyc-7763", "--plan", "together"], { encoding: "utf8" });
    expect(one.stdout.match(/^\| `[^`]+` \|/gm)).toEqual(["| `together` |"]);
    expect(one.stdout).toContain("The check needs 23 laws on epyc-7763. 0 of them are ready.");
    expect(result.stdout).toContain("### The laws of the ladders");
    // the option --jobs reaches the commands, and a text that is no count stops the command
    const few = spawnSync(process.execPath, [command, "waiting", "--cpu", "epyc-7763", "--jobs", "24"], { encoding: "utf8" });
    expect(new Set(few.stdout.match(/-f runs=\d+/g))).toEqual(new Set(["-f runs=24"]));
    const wrong = spawnSync(process.execPath, [command, "waiting", "--jobs", "many"], { encoding: "utf8" });
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toContain("is not a whole number from 1 to 256");
    const refused = spawnSync(process.execPath, [command, "waiting", "--plan", "no-plan"], { encoding: "utf8" });
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("These plans do not wait for runs: no-plan.");
    const unknown = spawnSync(process.execPath, [command, "waiting", "--cpu", "none"], { encoding: "utf8" });
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toContain("The CPU id none is not one of");
  }, 60_000);
});
