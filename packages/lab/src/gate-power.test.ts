import { fileURLToPath } from "node:url";
import { gateReadsFor } from "@mark1russell7/capacity";
import { describe, expect, it } from "vitest";
import type { Case } from "./case.ts";
import { FLOOR_IDS } from "./floor.ts";
import { gatePowerProblems, lawPointsOf, TAIL_MARGIN } from "./gate.ts";
import { readLaws } from "./jobs.ts";
import { readPlans, type Plan } from "./plan.ts";

const PLANS = fileURLToPath(new URL("../plans/", import.meta.url));
const LAWS = readLaws(fileURLToPath(new URL("../../capacity/laws/", import.meta.url)));
const { plans } = readPlans(PLANS);
const planOf = (id: string): Plan => plans.find((each) => each.id === id)!;
const P99 = "node-http-service/overhead/xeon-6975p-c/latency.p99.overhead";

/** This function gives a gate plan with the cases of its plan of the laws at some rates in place of its load cases. */
const atRates = (gate: Plan, rates: readonly number[]): Plan => {
  const laws = planOf(gate.gate!.laws);
  const loads = laws.cases.filter((value) => rates.includes((value as Case).demand.classes[0]!.rate.value));
  return { ...gate, cases: [...gate.cases.filter((value) => FLOOR_IDS.includes(value.id)), ...loads] };
};

/** This function gives the cases with runs of 1 s, the run length of the overhead pairs before the plan `rate` got runs of 4 s. */
const inOneSecond = <Each extends Plan["cases"][number]>(cases: readonly Each[]): readonly Each[] =>
  cases.map((value) => ({ ...value, duration: { value: 1, unit: "s" } }));

describe("the power of a gate plan", () => {
  it("gives each law of each gate plan enough points in each job to decide it", () => {
    const gates = plans.filter((each) => each.gate !== undefined);
    expect(gates.map((each) => each.id).sort()).toEqual(["gate-overhead", "gate-overhead-cost", "gate-rate", "gate-rate-cost"]);
    for (const gate of gates) expect(gatePowerProblems(gate, plans, LAWS)).toEqual([]);
  });

  it("refuses the old points of the overhead gate: the law of p99 reads 2 of them, and a job needs 3 (CAP-121)", () => {
    const wide = atRates(planOf("gate-overhead"), [500, 1000, 2000, 4000]);
    const old = { ...wide, cases: inOneSecond(wide.cases) };
    const problems = gatePowerProblems(old, plans, LAWS);
    expect(problems.map((each) => each.message.split(" ")[2])).toEqual([P99]);
    expect(problems[0]!.message).toContain("reads 2 points");
    expect(problems[0]!.message).toContain("overhead/500/service: the rate 500 is outside the range of the law");
    expect(problems[0]!.message).toContain("overhead/1000/service: a run plans 1000 arrivals. The tail of the law needs 1000");
    expect(gateReadsFor(13, 9)).toBe(3);
  });

  it("keeps a point whose planned arrivals less the margin reach the tail need, and cuts a point at the need", () => {
    const set = planOf("overhead").laws!;
    const law = LAWS.find((each) => each.id === P99)!;
    const sides = inOneSecond(planOf("overhead").cases.filter((value): value is Case => value.id.endsWith("/service")));
    const { read, cut } = lawPointsOf(set, law, sides);
    expect(read).toEqual(expect.arrayContaining(["overhead/1500/service", "overhead/2000/service"]));
    expect(read).not.toContain("overhead/1000/service");
    expect(cut.some((text) => text.startsWith("overhead/100/service: the rate 100 is outside"))).toBe(true);
    expect(1500 - TAIL_MARGIN * Math.sqrt(1500)).toBeGreaterThan(1000);
  });

  it("reads no point of a law of another subject", () => {
    const set = planOf("overhead").laws!;
    const law = LAWS.find((each) => each.id === P99)!;
    const bare = planOf("overhead").cases.filter((value): value is Case => value.id.endsWith("/bare"));
    expect(lawPointsOf(set, law, bare)).toEqual({ read: [], cut: [] });
  });
});
