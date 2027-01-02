import { fileURLToPath } from "node:url";
import { moveLaw, type Law, type PriceList } from "@mark1russell7/capacity";
import { describe, expect, it } from "vitest";
import { CLOUD_JOBS, cloudBudget, cloudBudgetSummary, machineFactorSummary, machineFactors } from "./cloud.ts";
import { readLaws } from "./jobs.ts";
import { planMinutes, readPlans } from "./plan.ts";

const { plans } = readPlans(fileURLToPath(new URL("../plans/", import.meta.url)));
const planOf = (id: string) => plans.find((each) => each.id === id)!;
const PLANS = [planOf("rate"), planOf("floor")];
const LIST: PriceList = {
  format: "capacity-prices/1",
  id: "cloud/sample",
  title: "Prices of a test",
  source: "https://example.com/prices",
  date: "2026-12-22",
  prices: [
    { instance: "cloud/x64", price: { value: 0.18, unit: "USD/h" } },
    { instance: "cloud/arm64", price: { value: 2.4, unit: "USD/d" } },
  ],
};
const usd = (value: number) => ({ value, unit: "USD" });

describe("cloudBudget", () => {
  const hours = (CLOUD_JOBS * (planMinutes(PLANS[0]!) + planMinutes(PLANS[1]!))) / 60;

  it("counts the time limit of each job on each machine type, in one unit of time", () => {
    const budget = cloudBudget(PLANS, LIST, usd(10));
    expect(budget).toMatchObject({ plans: ["rate", "floor"], jobs: 5, holds: true });
    expect(budget.time.value / 60).toBeCloseTo(hours, 9);
    expect(budget.machines.map((each) => each.instance)).toEqual(["cloud/x64", "cloud/arm64"]);
    expect(budget.machines[0]!.cost.value).toBeCloseTo(0.18 * hours, 9);
    expect(budget.machines[1]!.cost.value).toBeCloseTo(0.1 * hours, 9);
    expect(budget.total.value).toBeCloseTo(0.28 * hours, 9);
    expect(cloudBudgetSummary(budget)).toContain("The runs are in the cap.");
  });

  it("holds at the cap, and does not hold above it", () => {
    const { total } = cloudBudget(PLANS, LIST, usd(10));
    expect(cloudBudget(PLANS, LIST, total).holds).toBe(true);
    const above = cloudBudget(PLANS, LIST, usd(total.value * 0.99));
    expect(above.holds).toBe(false);
    expect(cloudBudgetSummary(above)).toContain("do not start them");
  });

  it("refuses a wrong list, no plan, a wrong count of jobs and a cap in a different currency", () => {
    expect(() => cloudBudget(PLANS, { ...LIST, prices: [] }, usd(1))).toThrow(RangeError);
    expect(() => cloudBudget([], LIST, usd(1))).toThrow(RangeError);
    for (const jobs of [0, 1.5, Number.NaN]) expect(() => cloudBudget(PLANS, LIST, usd(1), jobs)).toThrow(RangeError);
    for (const cap of [{ value: 1, unit: "EUR" }, { value: 1, unit: "USD/h" }, usd(-1), usd(Number.NaN)]) expect(() => cloudBudget(PLANS, LIST, cap)).toThrow(RangeError);
  });
});

describe("machineFactors", () => {
  const all = readLaws(fileURLToPath(new URL("../../capacity/laws/node-http/", import.meta.url)));
  const cpu = all[0]!.conditions["cpu.model"] as string;
  /**
   * This function gives the laws of a machine that is `by` times slower: each constant that is not a load is times the factor.
   * A factor does not move the idle base of a machine. Thus the other machine gets an equal idle base, as its own runs give one.
   */
  const slower = (law: Law, by: number): Law => {
    const { idle, ...bare } = law;
    const factor = { from: cpu, to: "Cloud CPU", factor: by, interval: { low: by, high: by }, level: 0.95, replicates: [by], shape: { low: 1, high: 1 } };
    const moved = moveLaw(bare, factor, law.id.replace(/[^/]+(?=\/[^/]+$)/, "cloud"));
    if (moved.tag === "err") throw new Error(moved.error.message);
    // a measured law has no condition of a move
    const { "cpu.measured": _measured, ...conditions } = moved.value.conditions;
    return { ...moved.value, conditions, ...(idle === undefined ? {} : { idle }) };
  };
  const measured = all.filter((law) => law.measure.id === "cpu.request");

  it("finds the true factor of a machine from the real laws, with its interval", () => {
    expect(measured.length).toBeGreaterThan(0);
    const { factors, problems } = machineFactors([...all, ...measured.map((law) => slower(law, 1.6))], cpu);
    expect(problems).toEqual([]);
    expect(factors).toHaveLength(measured.length);
    for (const each of factors) {
      expect(each).toMatchObject({ measure: "cpu.request", variable: "rate", from: cpu, to: "Cloud CPU" });
      expect(each.factor).toBeCloseTo(1.6, 6);
      expect(each.interval.low).toBeLessThanOrEqual(1.6 + 1e-9);
      expect(each.interval.high).toBeGreaterThanOrEqual(1.6 - 1e-9);
    }
    expect(machineFactorSummary({ factors, problems })).toContain("Cloud CPU");
  });

  it("names a pair of laws that gives no factor, and tells when no measure has two CPU models", () => {
    const other = slower(measured[0]!, 1.6);
    const { factors, problems } = machineFactors([...all, { ...other, conditions: { ...other.conditions, "node.version": "0.0.0" } }], cpu);
    expect(factors).toEqual([]);
    expect(problems.map((each) => each.path)).toEqual([other.id]);
    expect(machineFactorSummary(machineFactors(all, cpu))).toContain("No measure has a law on two CPU models.");
  });
});
