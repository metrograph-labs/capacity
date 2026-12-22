import { fileURLToPath } from "node:url";
import { catalogForm, checkLaw, formOf, type Law } from "@mark1russell7/capacity";
import { escapeMarkdown } from "@mark1russell7/text";
import { describe, expect, it } from "vitest";
import { CASE_LEVELS, caseLevel, caseProblems, type Case } from "./case.ts";
import { EPYC, FAST_FORMS, FLOORS, OPTIONS, OTHER, recordFor, runOf, timedOf, wave } from "./law-fixtures.ts";
import { lawsOf } from "./laws.ts";
import type { LawJob } from "./manifest.ts";
import { PART_LADDERS, PART_RATE, caseUnits, partCostsOf, partSummaryOf, unitsOf, type PartId } from "./parts.ts";
import { MAX_JOB_MINUTES, planMinutes, readPlans } from "./plan.ts";

const { plans, problems } = readPlans(fileURLToPath(new URL("../plans/", import.meta.url)));
const planOf = (id: string) => plans.find((each) => each.id === id)!;

/** The true CPU time of one unit of each part, in core-microseconds, and the true CPU time of a request with no part, in core-milliseconds. */
const TRUE: Readonly<Record<PartId, number>> = { loop: 12, check: 9, decision: 0.4, retry: 15 };
const REQUEST = 0.3;

/** This function gives five jobs of a ladder with the true cost of its part and a small noise. */
const jobsOf = (plan: string, cpu = EPYC): readonly LawJob[] => {
  const ladder = PART_LADDERS.find((each) => each.plan === plan)!;
  return Array.from({ length: 5 }, (_, job) => ({
    timed: timedOf(plan, runOf(70), cpu, `2026-12-22T07:0${job}:00Z`),
    records: (planOf(plan).cases as readonly Case[]).map((value, index) => {
      const record = recordFor(value, index, job, cpu);
      const cost = REQUEST + (caseUnits(ladder, value) * TRUE[ladder.part]) / 1000;
      return { ...record, runs: record.runs.map((run, r) => ({ ...run, measures: { ...run.measures, "cpu.request": { value: cost * (1 + 0.01 * wave(index, job, r)), unit: "{core}·ms/{request}" } } })) };
    }),
  }));
};

/** This function gives the laws of the CPU time of a ladder from its five jobs. */
const lawsFrom = (plan: string): readonly Law[] => {
  const own = planOf(plan);
  const period = own.laws!.variable.id === "period";
  const set = { ...own.laws!, measures: own.laws!.measures.filter((each) => each.id === "cpu.request").map((each) => ({ ...each, ...(period ? {} : { forms: FAST_FORMS }) })) };
  const { laws, problems: faults } = lawsOf({ id: plan, laws: set }, jobsOf(plan), FLOORS, OPTIONS);
  expect(faults).toEqual([]);
  return laws.map(({ law }) => law);
};

describe("the ladders of the parts of the runner", () => {
  it("are the plan files: each case holds the levels of its ladder, and each plan starts by hand only", () => {
    expect(problems).toEqual([]);
    for (const ladder of PART_LADDERS) {
      const plan = planOf(ladder.plan);
      const cases = plan.cases as readonly Case[];
      expect(plan.triggers).toEqual([]);
      expect(planMinutes(plan)).toBeLessThan(MAX_JOB_MINUTES);
      expect(plan.laws?.variable).toMatchObject({ id: ladder.variable, unit: CASE_LEVELS[ladder.variable] });
      expect(cases.map((each) => caseLevel(each, ladder.variable))).toEqual(ladder.rungs);
      expect(5 * cases.length).toBeGreaterThanOrEqual(40);
      for (const each of cases) {
        expect(caseProblems(each)).toEqual([]);
        expect(each.subject).toBe("node-http-parts");
        expect(each.demand.classes[0]!.rate.value).toBe(PART_RATE);
        expect(Object.fromEntries(Object.keys(each.demand.levels).filter((name) => name !== ladder.variable).map((name) => [name, caseLevel(each, name)]))).toEqual(ladder.held);
      }
    }
  });

  it("count the units of a part for each request: the rounds of a loop follow its count and its period", () => {
    const of = (plan: string) => PART_LADDERS.find((each) => each.plan === plan)!;
    // 200 loops with a period of 100 ms start 2000 rounds each second, thus 20 rounds for each of 100 requests
    expect(unitsOf(of("parts-loops"), 200)).toBe(20);
    expect(unitsOf(of("parts-loops-period"), 20)).toBe(50);
    expect(unitsOf(of("parts-checks-period"), 1000)).toBe(1);
    expect(unitsOf(of("parts-decisions"), 300)).toBe(300);
    expect(unitsOf(of("parts-retries"), 4)).toBe(4);
  });
});

describe("the cost of a part", () => {
  it.each(PART_LADDERS.map((each) => [each.plan, each.part] as const))("comes from the laws of the plan %s, with an interval that is near the true cost", (plan, part) => {
    const laws = lawsFrom(plan);
    expect(laws.flatMap(checkLaw)).toEqual([]);
    const found = partCostsOf(laws);
    expect(found.problems).toEqual([]);
    expect(found.costs).toHaveLength(1);
    const [cost] = found.costs;
    expect(cost).toMatchObject({ plan, part, cpu: EPYC, unit: "{core}·us" });
    expect(Math.abs(cost!.cost / TRUE[part] - 1)).toBeLessThan(0.05);
    expect(cost!.interval.low).toBeLessThanOrEqual(cost!.cost);
    expect(cost!.interval.high).toBeGreaterThanOrEqual(cost!.cost);
    expect(partSummaryOf(found)).toContain(escapeMarkdown(plan));
  }, 30_000);

  it("reads only the laws of the CPU time of the parts, and gives a problem for a law with too few replicates", () => {
    const law: Law = {
      format: "capacity-law/1",
      id: "node-http-parts/parts-retries/epyc-7763/cpu.request",
      title: "A law of a test",
      subject: "node-http-parts",
      measure: { id: "cpu.request", unit: "{core}·ms/{request}" },
      variables: [{ id: "retries", unit: "{retry}/{request}", min: 1, max: 10, scale: "linear" }],
      conditions: { "cpu.model": OTHER },
      form: formOf(catalogForm("linear")!, { variable: "retries" }),
      constants: [{ id: "base", value: 0.3 }, { id: "slope", value: 0.02 }],
      replicates: Array.from({ length: 200 }, (_, row) => [0.3, 0.02 * (1 + 0.1 * wave(row, 1, 1))]),
      fit: { method: "a law of a test", residual: "relative", residuals: [], losers: [] },
      evidence: { runs: [runOf(1)] },
      noise: { floor: 0.01, cpu: OTHER, runs: [runOf(1)] },
    };
    expect(partCostsOf([law]).costs[0]).toMatchObject({ part: "retry", cpu: OTHER, cost: expect.closeTo(20, 9) });
    const others = [{ ...law, subject: "node-http" }, { ...law, measure: { id: "memory.high", unit: "B" } }, { ...law, id: "node-http-parts/rate/epyc-7763/cpu.request" }];
    expect(partCostsOf(others)).toEqual({ costs: [], problems: [] });
    const few = partCostsOf([{ ...law, replicates: law.replicates.slice(0, 3) }]);
    expect(few.costs).toEqual([]);
    expect(few.problems).toMatchObject([{ code: "law", path: law.id }]);
    expect(partSummaryOf(few)).toContain("The problems:");
  });
});
