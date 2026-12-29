import { formOf, catalogForm, type Law } from "@mark1russell7/capacity";
import { describe, expect, it } from "vitest";
import { BORDER_FORMAT, agreementSummaryOf, borderLawsOf, borderOf, borderPathOf, borderSummaryOf, borderWeightsOf, overheadAgreementOf, unlikeConditions, type BorderWeights, type ServiceParts } from "./border.ts";
import { CASE_LEVELS } from "./case.ts";
import { EPYC, runOf, wave } from "./law-fixtures.ts";
import { PART_LADDERS, unitsOf, type PartId } from "./parts.ts";

/** The true CPU time of one unit of each part and of a request, in core-microseconds. */
const TRUE: Readonly<Record<PartId, number>> = { loop: 12, check: 9, decision: 0.4, retry: 15 };
const REQUEST = 300;

/** This function gives a law of the CPU time of a ladder: a line of the units of its part, and a power of -1 for a period. */
const lawOf = (plan: string, cpu = EPYC, scale = 1): Law => {
  const ladder = PART_LADDERS.find((each) => each.plan === plan)!;
  const byPeriod = ladder.variable === "period";
  const [min, max] = [Math.min(...ladder.rungs), Math.max(...ladder.rungs)];
  const slope = (byPeriod ? unitsOf(ladder, min) * min : unitsOf(ladder, min) / min) * (TRUE[ladder.part] / 1000) * scale;
  const base = REQUEST / 1000;
  const row = (r: number): number[] => (byPeriod ? [base * (1 + 0.01 * wave(r, 1, 2)), slope * (1 + 0.02 * wave(r, 1, 1)), -1] : [base * (1 + 0.01 * wave(r, 1, 2)), slope * (1 + 0.02 * wave(r, 1, 1))]);
  const form = formOf(catalogForm(byPeriod ? "power" : "linear")!, { variable: ladder.variable });
  const ids = byPeriod ? ["base", "scale", "exponent"] : ["base", "slope"];
  return {
    format: "capacity-law/1",
    id: `node-http-parts/${plan}/${cpu === EPYC ? "epyc-7763" : "other"}/cpu.request`,
    title: "A law of a test",
    subject: "node-http-parts",
    measure: { id: "cpu.request", unit: "{core}·ms/{request}" },
    variables: [{ id: ladder.variable, unit: CASE_LEVELS[ladder.variable]!, min, max, scale: byPeriod ? "log" : "linear" }],
    conditions: { "cpu.model": cpu },
    form,
    constants: ids.map((id, index) => ({ id, value: byPeriod ? [base, slope, -1][index]! : [base, slope][index]! })),
    replicates: Array.from({ length: 200 }, (_, r) => row(r)),
    fit: { method: "a law of a test", residual: "relative", residuals: Array.from({ length: 40 }, (_, index) => 0.01 * wave(index, 2, 1)), losers: [] },
    evidence: { runs: [runOf(1), runOf(2)] },
    noise: { floor: 0.01, cpu, runs: [runOf(1)] },
  };
};

const ALL = PART_LADDERS.map((each) => each.plan);

describe("the weights of the stability border", () => {
  it("are the cost of a request and of each part, with an interval that holds the true cost", () => {
    const { weights, missing, problems } = borderWeightsOf(ALL.map((plan) => lawOf(plan)));
    expect([missing, problems]).toEqual([[], []]);
    expect(weights).toHaveLength(1);
    const [own] = weights as [BorderWeights];
    expect(own).toMatchObject({ format: BORDER_FORMAT, subject: "node-http-parts", cpu: EPYC, unit: "{core}·us", runs: [runOf(1), runOf(2)] });
    expect(own.request.value).toBeCloseTo(REQUEST, 6);
    for (const [part, cost] of Object.entries(TRUE) as [PartId, number][]) {
      expect(own.parts[part].value).toBeCloseTo(cost, 6);
      expect(own.parts[part].interval.low).toBeLessThan(cost);
      expect(own.parts[part].interval.high).toBeGreaterThan(cost);
    }
    // a loop and a check have two ladders, and the count comes first
    expect(own.parts.loop.laws.map((law) => law.split("/")[1])).toEqual(["parts-loops", "parts-loops-period"]);
    expect(borderPathOf(own)).toBe("node-http-parts/border/epyc-7763.border.json");
    expect(JSON.parse(JSON.stringify(own))).toEqual(own);
  });

  it("have a wide interval when the two ladders of a part do not agree", () => {
    const laws = ALL.map((plan) => lawOf(plan, EPYC, plan === "parts-loops-period" ? 2 : 1));
    const [own] = borderWeightsOf(laws).weights as [BorderWeights];
    expect(own.parts.loop.value).toBeCloseTo(TRUE.loop, 6);
    expect(own.parts.loop.interval.high).toBeGreaterThan(2 * TRUE.loop);
  });

  it("name the parts that a CPU model has no law of, and give no weights for it", () => {
    const result = borderWeightsOf([...ALL.map((plan) => lawOf(plan)), lawOf("parts-loops", "Other CPU"), lawOf("parts-decisions", "Other CPU")]);
    expect(result.weights.map((each) => each.cpu)).toEqual([EPYC]);
    expect(result.missing).toEqual([{ cpu: "Other CPU", parts: ["check", "retry"] }]);
    const text = borderSummaryOf(result);
    expect(text).toContain("| CPU | Request |");
    expect(text).toContain("missing: check, retry");
  });
});

describe("the cost of the runner from its parts and from its pairs", () => {
  /** This function gives a law of the CPU time over the rate, in core-milliseconds: `at` microseconds at 100 requests each second, with a doubt of 2 %. */
  const rateLaw = (id: string, at: number, min = 100): Law => ({
    ...lawOf("parts-decisions"),
    id,
    subject: id.split("/")[0]!,
    variables: [{ id: "rate", unit: "{request}/s", min, max: 8000, scale: "log" }],
    form: formOf(catalogForm("linear")!, { variable: "rate" }),
    constants: [{ id: "base", value: at / 1000 }, { id: "slope", value: 0 }],
    replicates: Array.from({ length: 200 }, (_, r) => [(at / 1000) * (1 + 0.02 * wave(r, 1, 1)), 0]),
  });
  const BARE = "node-http/rate/epyc-7763/cpu.request";
  const PAIRS = "node-http-service/overhead/epyc-7763/cpu.request.overhead";
  const ladders = ALL.map((plan) => lawOf(plan));
  const { weights } = borderWeightsOf(ladders);

  it("agrees when the pairs give the cost of the request less the bare request, and it does not agree for a part that is counted two times", () => {
    // the request with no part is 300 us, thus a bare request of 220 us leaves 80 us
    const { agreements, unlike, missing, problems } = overheadAgreementOf(weights, [...ladders, rateLaw(BARE, 220), rateLaw(PAIRS, 80)]);
    expect([unlike, missing, problems]).toEqual([[], [], []]);
    expect(agreements).toMatchObject([{ cpu: EPYC, agrees: true, laws: [BARE, PAIRS] }]);
    const [own] = agreements;
    expect(own!.parts.value).toBeCloseTo(80, 6);
    expect(own!.overhead.value).toBeCloseTo(80, 6);
    // one round each second is a hundredth of a round for each of 100 requests
    expect(own!.loops.value).toBeCloseTo(TRUE.loop / 100, 6);
    expect(agreementSummaryOf({ agreements, unlike, missing, problems })).toContain("| agrees |");
    const twice = overheadAgreementOf(weights, [...ladders, rateLaw(BARE, 220), rateLaw(PAIRS, 160)]);
    expect(twice.agreements).toMatchObject([{ agrees: false }]);
    expect(agreementSummaryOf(twice)).toContain("| does not agree |");
  });

  it("names the laws that a CPU model does not have, and gives a problem for a law that has no value at the rate of the parts", () => {
    expect(overheadAgreementOf(weights, [...ladders, rateLaw(BARE, 220)])).toEqual({ agreements: [], unlike: [], missing: [{ cpu: EPYC, laws: [PAIRS] }], problems: [] });
    expect(agreementSummaryOf(overheadAgreementOf(weights, []))).toContain("These laws are missing");
    const few = { ...rateLaw(PAIRS, 80), replicates: [] };
    expect(overheadAgreementOf(weights, [...ladders, rateLaw(BARE, 220), few])).toMatchObject({ agreements: [], problems: [{ code: "law", path: PAIRS }] });
  });

  it("gives no agreement for a law with another duration, and names that condition", () => {
    // a run of 1 s divides its fixed CPU time by 100 requests, and a run of 4 s divides it by 400
    const timed = (law: Law, seconds: number, idle?: "net"): Law => ({ ...law, conditions: { ...law.conditions, duration: { value: seconds, unit: "s" }, ...(idle === undefined ? {} : { idle }) } });
    const long = ladders.map((law) => timed(law, 4));
    const result = overheadAgreementOf(weights, [...long, timed(rateLaw(BARE, 220), 4), timed(rateLaw(PAIRS, 80), 1)]);
    expect(result).toEqual({ agreements: [], unlike: [{ cpu: EPYC, law: PAIRS, conditions: ["duration"] }], missing: [], problems: [] });
    expect(agreementSummaryOf(result)).toContain("These conditions are not the same: duration.");
    // a net value holds no fixed CPU time, thus the duration is free when the two laws are net
    const [ladder] = ladders as [Law];
    expect(unlikeConditions(timed(ladder, 4, "net"), timed(rateLaw(PAIRS, 80), 1, "net"))).toEqual([]);
    expect(unlikeConditions(timed(ladder, 4), timed(rateLaw(PAIRS, 80), 1, "net"))).toEqual(["duration", "idle"]);
    expect(unlikeConditions(ladder, { ...ladder, conditions: { ...ladder.conditions, class: "rate", base: "node-http", "base.files": "a digest", "subject.files": "other" } })).toEqual([]);
  });

  it("reads the ladders of two fits with one harness, and no law of another harness", () => {
    const of = (laws: readonly Law[], harness: string): readonly Law[] => laws.map((law) => ({ ...law, conditions: { ...law.conditions, harness } }));
    const [first, second] = [of(ladders.slice(0, 3), "1.0.0"), of(ladders.slice(3), "1.0.0")];
    expect(borderWeightsOf(second).weights).toEqual([]);
    expect(borderWeightsOf(borderLawsOf(second, first)).weights).toHaveLength(1);
    expect(borderLawsOf(second, of(first, "0.9.0"))).toEqual(second);
    // a new law replaces the law of the catalog with its id
    expect(borderLawsOf(first, of(ladders, "1.0.0")).map((law) => law.id).sort()).toEqual(ladders.map((law) => law.id).sort());
  });
});

describe("borderOf", () => {
  const weight = (value: number, doubt = 0.1): BorderWeights["request"] => ({ value, interval: { low: value * (1 - doubt), high: value * (1 + doubt) }, laws: [] });
  const weights: BorderWeights = { format: BORDER_FORMAT, subject: "s", cpu: EPYC, unit: "{core}·us", request: weight(REQUEST), parts: { loop: weight(TRUE.loop), check: weight(TRUE.check), decision: weight(TRUE.decision), retry: weight(TRUE.retry) }, runs: [] };

  it("gives the capacity for a service with no part, with both weights at 1", () => {
    const { capacity, wL, wC, border } = borderOf(weights, { cores: 2 });
    expect(capacity.value).toBeCloseTo(2_000_000 / REQUEST, 9);
    expect([wL, wC]).toEqual([{ value: 1, interval: { low: 1, high: 1 } }, { value: 1, interval: { low: 1, high: 1 } }]);
    expect(border).toEqual(capacity);
  });

  it.each<ServiceParts>([{ loops: 40, checks: 25, period: 50 }, { decisions: 100, retries: 2 }, { failure: 0.5, tries: 3 }, { loops: 300, checks: 10, period: 20, decisions: 7, retries: 1, failure: 0.2, tries: 4, cores: 0.5 }])(
    "is C / (wL · wC), and at that load the whole CPU is in use: %j",
    (service) => {
      const { capacity, wL, wC, border } = borderOf(weights, service);
      expect(border.value / (capacity.value / (wL.value * wC.value))).toBeCloseTo(1, 9);
      const { loops = 0, checks = 0, period = 1, decisions = 0, retries = 0, failure = 0, tries = 1, cores = 1 } = service;
      const sent = Array.from({ length: tries }, (_, k) => failure ** k).reduce((a, b) => a + b, 0);
      const perRequest = REQUEST + decisions * TRUE.decision + retries * TRUE.retry;
      const used = border.value * sent * perRequest + ((loops * TRUE.loop + checks * TRUE.check) * 1000) / period;
      expect(used / (cores * 1_000_000)).toBeCloseTo(1, 9);
      for (const term of [capacity, wL, wC, border]) {
        expect(term.interval.low).toBeLessThanOrEqual(term.value);
        expect(term.interval.high).toBeGreaterThanOrEqual(term.value);
      }
    },
  );

  it("reads no law of a workflow runner: such a law adds no weight, no missing CPU model and no problem", () => {
    const laws = ALL.map((plan) => lawOf(plan));
    const run: Law = { ...lawOf("parts-loops", "Other CPU"), id: "node-http-runs/runs-starts/other-cpu/cpu.request", subject: "node-http-runs", replicates: [] };
    expect(borderWeightsOf([...laws, run])).toEqual(borderWeightsOf(laws));
  });

  it("gives the border 0 when the loops use the whole CPU, and refuses a service that is not correct", () => {
    const { wC, border } = borderOf(weights, { loops: 1000, period: 1 });
    expect([wC.value, border.value]).toEqual([Number.POSITIVE_INFINITY, 0]);
    for (const bad of [{ loops: -1, period: 1 }, { loops: 1 }, { cores: 0 }, { decisions: Number.NaN }, { failure: 2 }, { tries: 0 }]) expect(() => borderOf(weights, bad)).toThrow(RangeError);
  });
});
