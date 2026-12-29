import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { formOf, catalogForm, retryLoad, type Law } from "@mark1russell7/capacity";
import { random } from "@mark1russell7/rigor-generators";
import { wilson } from "@mark1russell7/rigor-statistics";
import { retry } from "@mark1russell7/service";
import { describe, expect, it } from "vitest";
import { SERVICE_ROUNDS } from "./border.ts";
import { EPYC, runOf, wave } from "./law-fixtures.ts";
import { ADMITTED_PATH, COUNTED_TWICE, FALLING_COST, PARTS_FORMAT, SERVICE_UNITS, partsFilesOf, partsSumOf, partsSumSummaryOf } from "./parts-sum.ts";
import { PART_LADDERS, PART_PREDICTIONS, PART_RATE, unitsOf, type PartCost } from "./parts.ts";

/** This function gives a cost of a round of a loop with a doubt of 10 %. */
const loopCost = (cost: number, plan = "parts-loops"): PartCost => ({
  plan,
  part: "loop",
  law: `node-http-parts/${plan}/epyc-7763/cpu.request`,
  cpu: EPYC,
  cost,
  interval: { low: cost * 0.9, high: cost * 1.1 },
  unit: "{core}·us",
});

const PAIRS = "node-http-service/overhead/epyc-7763/cpu.request.overhead";

/** This function gives a law `base + scale / rate` or `base + slope · x` in core-milliseconds, with a doubt of 2 % on each constant. */
const lawWith = (id: string, form: "power" | "linear", variable: Law["variables"][number], constants: readonly number[], conditions: Law["conditions"] = {}): Law => ({
  format: "capacity-law/1",
  id,
  title: "A law of a test",
  subject: id.split("/")[0]!,
  measure: { id: id.split("/").at(-1)!, unit: "{core}·ms/{request}" },
  variables: [variable],
  conditions: { "cpu.model": EPYC, ...conditions },
  form: formOf(catalogForm(form)!, { variable: variable.id }),
  constants: constants.map((value, index) => ({ id: (form === "power" ? ["base", "scale", "exponent"] : ["base", "slope"])[index]!, value })),
  replicates: Array.from({ length: 200 }, (_, row) => constants.map((value, index) => (index === 2 ? value : value * (1 + 0.02 * wave(row, 1, 1))))),
  fit: { method: "a law of a test", residual: "relative", residuals: Array.from({ length: 40 }, (_, index) => 0.01 * wave(index, 2, 1)), losers: [] },
  evidence: { runs: [runOf(1)] },
  noise: { floor: 0.01, cpu: EPYC, runs: [runOf(1)] },
});

/** This function gives the law of the overhead: `path` microseconds for each request, and `idle` microseconds of idle work in each second. */
const overheadLaw = (path: number, idle: number, conditions: Law["conditions"] = {}): Law =>
  lawWith(PAIRS, "power", { id: "rate", unit: "{request}/s", min: 100, max: 8000, scale: "log" }, [path / 1000, idle / 1000, -1], conditions);

describe("the sum of the parts of the runner", () => {
  it("agrees at each rate when the loop of the service is the whole cost of the runner", () => {
    const { sums, missing, problems } = partsSumOf([loopCost(12)], [overheadLaw(0, 12 * SERVICE_ROUNDS)]);
    expect([missing, problems]).toEqual([[], []]);
    expect(sums).toMatchObject([{ cpu: EPYC, agrees: true, rest: [] }]);
    const [own] = sums;
    expect(own!.points.map((each) => each.rate)).toEqual([100, 200, 500, 1000, 2000, 4000, 8000]);
    // one round in each second is a hundredth of a round for each of 100 requests
    expect(own!.points[0]!.sum.value).toBeCloseTo(0.12, 9);
    expect(own!.points[3]!.sum.value).toBeCloseTo(0.012, 9);
    expect(partsSumSummaryOf({ sums, missing, problems })).not.toContain("does not agree");
  });

  it("does not agree when the runner has a cost that no law of a part holds, and it names that cost with its interval", () => {
    const result = partsSumOf([loopCost(12)], [overheadLaw(80, 12)]);
    expect(result.sums).toMatchObject([{ agrees: false, rest: [ADMITTED_PATH], laws: ["node-http-parts/parts-loops/epyc-7763/cpu.request", PAIRS] }]);
    for (const { rest, overhead, sum, agrees } of result.sums[0]!.points) {
      expect(agrees).toBe(false);
      expect(rest.value).toBeCloseTo(80, 6);
      expect(rest.interval.low).toBeCloseTo(overhead.interval.low - sum.interval.high, 9);
      expect(rest.interval.low).toBeLessThan(80);
      expect(rest.interval.high).toBeGreaterThan(80);
    }
    expect(partsSumSummaryOf(result)).toContain(`It leaves this cost: ${ADMITTED_PATH}.`);
  });

  it("names a cost that falls with the rate, and it does not put that cost on the path of a request", () => {
    // 20000 microseconds in each second are 200 for each of 100 requests, and 2.5 for each of 8000
    const idle = partsSumOf([loopCost(12)], [overheadLaw(0, 20_000)]);
    expect(idle.sums).toMatchObject([{ agrees: false, rest: [FALLING_COST, ADMITTED_PATH] }]);
    const both = partsSumOf([loopCost(12)], [overheadLaw(80, 20_000)]);
    expect(both.sums).toMatchObject([{ agrees: false, rest: [FALLING_COST, ADMITTED_PATH] }]);
    // here the runner costs 0.0015 at the highest rate, as one round of the loop for 8000 requests. Thus only the cost that falls is left
    expect(partsSumOf([loopCost(12)], [overheadLaw(-2.4985, 20_000)]).sums).toMatchObject([{ agrees: false, rest: [FALLING_COST] }]);
    expect(partsSumSummaryOf(both)).toContain(`It leaves this cost: ${FALLING_COST}.`);
  });

  it("names a cost that the parts have and the runner does not have", () => {
    // at a high rate the loop of 1200 is small, thus the 0.5 of each request is a rest too
    expect(partsSumOf([loopCost(1200)], [overheadLaw(0.5, 0)]).sums).toMatchObject([{ agrees: false, rest: [ADMITTED_PATH, COUNTED_TWICE] }]);
  });

  it("takes the interval of the two ladders of a loop, and adds no loop to an overhead that is net of its idle base", () => {
    const costs = [loopCost(40, "parts-loops-period"), loopCost(12)];
    const [own] = partsSumOf(costs, [overheadLaw(80, 0)]).sums;
    expect(own!.points[0]!.sum.value).toBeCloseTo(0.12, 9);
    expect(own!.points[0]!.sum.interval.low).toBeCloseTo(0.108, 9);
    expect(own!.points[0]!.sum.interval.high).toBeCloseTo(0.44, 9);
    const [net] = partsSumOf(costs, [overheadLaw(80, 0, { idle: "net" })]).sums;
    expect(net!.points[0]!.sum).toEqual({ value: 0, interval: { low: 0, high: 0 } });
    expect(net!.laws).toEqual([PAIRS]);
  });

  it("has a prediction from before the runs: the loop of the service is less than 1 % of the measured cost of the runner, and most of the rest falls with the rate", () => {
    const measured = JSON.parse(readFileSync(new URL("../../capacity/laws/node-http-service/overhead/xeon-6975p-c/cpu.request.overhead.law.json", import.meta.url), "utf8")) as Law;
    const { low, high } = PART_PREDICTIONS.loop;
    const cost: PartCost = { ...loopCost(high), law: "node-http-parts/parts-loops/xeon-6975p-c/cpu.request", interval: { low, high } };
    const { sums, problems } = partsSumOf([cost], [measured]);
    expect(problems).toEqual([]);
    expect(sums).toMatchObject([{ agrees: false, rest: [FALLING_COST, ADMITTED_PATH] }]);
    const { points } = sums[0]!;
    for (const { sum, overhead } of points) expect(sum.interval.high / overhead.interval.low).toBeLessThan(0.01);
    // the path of a request costs the rest at the highest rate or less, and that is less than a third of the rest at the lowest rate
    expect(points.at(-1)!.rest.interval.high / points[0]!.rest.interval.low).toBeLessThan(1 / 3);
  });

  it("names each law that is missing, and gives a problem for a law with too few replicates or with no rate of the sum", () => {
    const decision: PartCost = { ...loopCost(0.4, "parts-decisions"), part: "decision" };
    expect(partsSumOf([decision], [])).toEqual({ sums: [], missing: [{ cpu: EPYC, laws: ["node-http-parts/parts-loops/epyc-7763/cpu.request", PAIRS] }], problems: [] });
    expect(partsSumSummaryOf(partsSumOf([decision], []))).toContain("has no sum. These laws are missing or have another harness");
    expect(partsSumOf([loopCost(12)], [{ ...overheadLaw(80, 0), replicates: [] }])).toMatchObject({ sums: [], problems: [{ code: "law", path: PAIRS }] });
    const narrow = { ...overheadLaw(80, 0), variables: [{ id: "rate", unit: "{request}/s", min: 110, max: 190, scale: "log" as const }] };
    expect(partsSumOf([loopCost(12)], [narrow])).toMatchObject({ sums: [], problems: [{ code: "law", path: PAIRS }] });
  });

  it("knows each part of the runner, and the service has the units that its source has", () => {
    expect(Object.keys(SERVICE_UNITS).sort()).toEqual([...new Set(PART_LADDERS.map((each) => each.part))].sort());
    const source = readFileSync(fileURLToPath(new URL("./subject/node-http-service.ts", import.meta.url)), "utf8");
    // a loop, a check, a limiter or a retry in the service subject gives it units that the sum does not count
    for (const word of ["loop(", "keyedLimiter(", "retry(", "checks:"]) expect(source, word).not.toContain(word);
  });
});

describe("the parts file", () => {
  const ladderLaw = (plan: string, cost: number): Law => {
    const ladder = PART_LADDERS.find((each) => each.plan === plan)!;
    const [min, max] = [Math.min(...ladder.rungs), Math.max(...ladder.rungs)];
    const slope = ((unitsOf(ladder, max) - unitsOf(ladder, min)) / (max - min)) * (cost / 1000);
    return lawWith(`node-http-parts/${plan}/epyc-7763/cpu.request`, "linear", { id: ladder.variable, unit: "1", min, max, scale: "linear" }, [0.3, slope]);
  };

  it("holds each cost with its interval, its prediction and the verdict, and the sum", () => {
    const laws = [ladderLaw("parts-decisions", 9), ladderLaw("parts-loops", 12), ladderLaw("parts-checks", 9), ladderLaw("parts-retries", 15), overheadLaw(80, 0)];
    const { files } = partsFilesOf(laws);
    expect([...files.keys()]).toEqual(["node-http-parts/parts/epyc-7763.parts.json"]);
    const [file] = [...files.values()];
    expect(file).toMatchObject({ format: PARTS_FORMAT, subject: "node-http-parts", cpu: EPYC, unit: "{core}·us", rate: PART_RATE, sum: { agrees: false, rest: [ADMITTED_PATH] } });
    expect(file!.parts.map(({ part, holds }) => [part, holds])).toEqual([["loop", true], ["check", true], ["decision", false], ["retry", true]]);
    expect(file!.parts[0]!.cost.value).toBeCloseTo(12, 6);
    expect(file!.parts[0]!.prediction).toEqual(PART_PREDICTIONS.loop);
    expect(JSON.parse(JSON.stringify(file))).toEqual(file);
  });

  it("gets a new sum with a new law of the overhead, and no sum when the ladders have another harness", () => {
    const of = (law: Law, harness: string): Law => ({ ...law, conditions: { ...law.conditions, harness } });
    const ladders = [of(ladderLaw("parts-loops", 12), "1.0.0")];
    const catalog = [...ladders, of(overheadLaw(80, 0), "1.0.0")];
    const sumOf = (fresh: readonly Law[]) => [...partsFilesOf(fresh, catalog).files.values()].map((each) => each.sum?.points[0]!.overhead.value ?? null);
    const [next] = sumOf([of(overheadLaw(40, 0), "1.0.0")]);
    expect(next).toBeCloseTo(40, 6);
    const { files, sums } = partsFilesOf([of(overheadLaw(40, 0), "1.0.1")], catalog);
    // the file keeps the cost of the loop, and the older sum goes
    expect([...files.values()]).toMatchObject([{ parts: [{ part: "loop" }], sum: null }]);
    expect(sums.missing).toEqual([{ cpu: EPYC, laws: ["node-http-parts/parts-loops/epyc-7763/cpu.request"] }]);
    // a fit of other laws writes no file
    expect(sumOf([{ ...overheadLaw(80, 0), id: "node-http/rate/epyc-7763/cpu.request", subject: "node-http" }])).toEqual([]);
  });

  it("holds the parts that have a law, with no sum when the loop has none, and there is no file with no law of a part", () => {
    const { files, sums } = partsFilesOf([ladderLaw("parts-retries", 15), overheadLaw(80, 0)]);
    expect([...files.values()]).toMatchObject([{ parts: [{ part: "retry" }], sum: null }]);
    expect(sums.missing).toHaveLength(1);
    expect(partsFilesOf([overheadLaw(80, 0)])).toEqual({ files: new Map(), sums: { sums: [], missing: [], problems: [] } });
  });
});

describe("the load of the retries of the runner", () => {
  it.each([0.1, 0.5, 0.9])("agrees with the closed form when a share of %s of the tries fails", async (failure) => {
    const source = random(`the retries at ${failure}`);
    const failed = new Error("The try fails.");
    let arrivals = 0;
    let good = 0;
    const requests = 400;
    for (let request = 0; request < requests; request += 1) {
      await retry(
        () => {
          arrivals += 1;
          return source.next() < failure ? Promise.reject(failed) : Promise.resolve();
        },
        { tries: 3, base: 1, factor: 1, cap: 1, delayOf: () => 0 },
      ).then(
        () => {
          good += 1;
        },
        () => {},
      );
    }
    const load = retryLoad(failure, 3);
    // the good answers are a share of the tries and of the requests, thus each one has its Wilson interval at 99.9 %
    const ofTries = wilson(good, arrivals, 3.29);
    expect(load.arrivals).toBeGreaterThanOrEqual(1 / ofTries.high);
    expect(load.arrivals).toBeLessThanOrEqual(1 / ofTries.low);
    const ofRequests = wilson(good, requests, 3.29);
    expect(load.answered).toBeGreaterThanOrEqual(ofRequests.low);
    expect(load.answered).toBeLessThanOrEqual(ofRequests.high);
  });

  it("is the ladder of the retries: a good answer after r retries has the share r / (r + 1) of its tries that fail", () => {
    const ladder = PART_LADDERS.find((each) => each.plan === "parts-retries")!;
    for (const retries of ladder.rungs) expect(retryLoad(retries / (retries + 1), 1).arrivals).toBeCloseTo(retries + 1, 9);
  });
});
