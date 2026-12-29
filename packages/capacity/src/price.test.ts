import type { Result } from "@mark1russell7/optional";
import { uniformDouble } from "@mark1russell7/rigor-testkit/arbitrary";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { costLaw, cpuComposition } from "./composition.fixture.ts";
import { sampleInstance } from "./instance.fixture.ts";
import type { Problem } from "./law.ts";
import { checkPrices, instanceCosts, requestCost, type InstanceModel, type PriceList } from "./price.ts";
import { readPrices } from "./schema.ts";
import type { Demand } from "./workload.ts";

// One request costs 0.5 core·ms, and the CPU limit keeps half of the cores. Thus an instance with 2 cores holds 2000 requests each second.
const cost = costLaw("web/reply/cpu", 0.5, "{core}·ms/{request}", 40);
const modelOf = (id: string, cores: number): InstanceModel => ({
  instance: { ...sampleInstance(), id, resources: { cpu: { value: cores, unit: "{core}" } } },
  limits: [{ id: "cpu", measure: "cpu", ceiling: { kind: "resource", resource: "cpu" }, headroom: 0.5 }],
  compositions: [cpuComposition("web/cpu", [{ law: cost.id, over: "each" }])],
  catalog: { laws: [cost] },
});
const MODEL = modelOf("container/small", 2);
const demandOf = (rate: number, unit = "{request}/s"): Demand => ({ classes: [{ id: "read", rate: { value: rate, unit }, request: {} }], levels: {} });
const HOUR = { value: 0.09, unit: "USD/h" };
const PRICES: PriceList = {
  format: "capacity-prices/1",
  id: "cloud/sample",
  title: "Prices of a test",
  source: "https://example.com/prices",
  date: "2026-12-22",
  prices: [
    { instance: "container/small", price: HOUR },
    { instance: "container/large", price: { value: 0.15, unit: "USD/h" } },
    { instance: "container/tiny", price: { value: 0.06, unit: "USD/h" } },
  ],
};

const must = <T>(result: Result<T, Problem<string>>): T => {
  if (result.tag === "err") throw new Error(`${result.error.code} at ${result.error.path}: ${result.error.message}`);
  return result.value;
};

describe("requestCost", () => {
  it("is the price of the instances of the scale rule, divided by the rate", () => {
    // 5000 requests each second need 3 instances: 0.27 USD in an hour of 18 million requests
    const found = must(requestCost(MODEL, demandOf(5000), HOUR));
    expect(found).toMatchObject({ unit: "USD/{request}", count: { value: 3 }, binding: "cpu", extrapolated: false });
    expect(found.cost.value).toBeCloseTo(0.27 / 18_000_000, 15);
    // three full instances hold 6000 requests each second
    expect(found.full.value).toBeCloseTo(0.27 / 21_600_000, 15);
    expect(found.full.interval.low).toBeLessThan(found.full.value as number);
    expect(found.full.interval.high).toBeGreaterThan(found.full.value as number);
  });

  it("does not change with the unit of the price or of the rate", () => {
    const base = must(requestCost(MODEL, demandOf(5000), HOUR)).cost.value as number;
    const others = [requestCost(MODEL, demandOf(5000), { value: 0.09 * 24, unit: "USD/d" }), requestCost(MODEL, demandOf(300_000, "{request}/min"), HOUR), requestCost(MODEL, demandOf(5000), HOUR, { rate: "{request}/h" })].map(must);
    for (const other of others) {
      expect(other.unit).toBe("USD/{request}");
      expect((other.cost.value as number) / base).toBeCloseTo(1, 9);
    }
  });

  it("holds its laws at each load and price: the full cost is the lowest, and the cost follows the price", async () => {
    await fc.assert(
      fc.property(uniformDouble({ min: 1, max: 50_000 }), uniformDouble({ min: 0.001, max: 10 }), uniformDouble({ min: 0.1, max: 10 }), (rate, price, by) => {
        const one = must(requestCost(MODEL, demandOf(rate), { value: price, unit: "EUR/h" }));
        const more = must(requestCost(MODEL, demandOf(rate), { value: price * by, unit: "EUR/h" }));
        expect(one.unit).toBe("EUR/{request}");
        expect(one.full.value as number).toBeLessThanOrEqual((one.cost.value as number) * (1 + 1e-9));
        expect((more.cost.value as number) / (one.cost.value as number)).toBeCloseTo(by, 6);
        // the cost of one request times the rate is the price of the instances
        expect(((one.cost.value as number) * rate * 3600) / ((one.count.value as number) * price)).toBeCloseTo(1, 9);
      }),
      { numRuns: 30 },
    );
  });

  it("has no cost for a load that no count holds, and a problem for a wrong price or a rate of 0", () => {
    const none = must(requestCost(MODEL, demandOf(5000), HOUR, { most: 2 }));
    expect([none.cost.value, none.full.value]).toEqual([null, null]);
    expect(requestCost(MODEL, demandOf(0), HOUR)).toMatchObject({ tag: "err", error: { code: "amount" } });
    for (const price of [{ value: 5, unit: "USD" }, { value: 5, unit: "h" }, { value: -1, unit: "USD/h" }, { value: Number.NaN, unit: "USD/h" }]) {
      expect(requestCost(MODEL, demandOf(5000), price)).toMatchObject({ tag: "err", error: { code: "price", path: "price" } });
    }
  });
});

describe("instanceCosts", () => {
  it("ranks the instance types from the lowest cost, and puts a type that cannot hold the load last", () => {
    // at 5000 requests each second: 3 small, 2 large (4 cores) and 10 tiny (half a core) instances
    const models = [modelOf("container/tiny", 0.5), MODEL, modelOf("container/large", 4)];
    const costs = must(instanceCosts(models, PRICES, demandOf(4900), { most: 4 }));
    expect(costs.map((each) => [each.instance, each.count.value])).toEqual([["container/small", 3], ["container/large", 2], ["container/tiny", null]]);
    expect(costs[0]?.price).toEqual(HOUR);
  });

  it("gives a problem for a type with no price, two currencies and a wrong list", () => {
    expect(instanceCosts([modelOf("container/other", 2)], PRICES, demandOf(10))).toMatchObject({ tag: "err", error: { code: "price", path: "models[0].instance" } });
    const mixed: PriceList = { ...PRICES, prices: [PRICES.prices[0]!, { instance: "container/large", price: { value: 0.1, unit: "EUR/h" } }] };
    expect(instanceCosts([MODEL, modelOf("container/large", 4)], mixed, demandOf(10))).toMatchObject({ tag: "err", error: { code: "price", path: "prices" } });
    expect(instanceCosts([MODEL], { ...PRICES, date: "" }, demandOf(10))).toMatchObject({ tag: "err", error: { path: "date" } });
  });
});

describe("a price list", () => {
  it("reads from the data of a file", () => {
    expect(readPrices(JSON.parse(JSON.stringify(PRICES)))).toEqual({ tag: "ok", value: PRICES });
    expect(readPrices({ ...PRICES, more: 1 })).toMatchObject({ tag: "err", error: [{ code: "shape" }] });
    expect(readPrices({ ...PRICES, id: "Not An Id" })).toMatchObject({ tag: "err", error: [{ code: "id", path: "id" }] });
  });

  it.each<[Partial<PriceList>, string]>([
    [{ format: "capacity-prices/2" as PriceList["format"] }, "format"],
    [{ title: " " }, "title"],
    [{ source: "http://example.com" }, "source"],
    [{ source: "a page" }, "source"],
    [{ date: "2026-02-30" }, "date"],
    [{ prices: [] }, "prices"],
    [{ prices: [PRICES.prices[0]!, PRICES.prices[0]!] }, "prices"],
    [{ prices: [{ instance: "A B", price: HOUR }] }, "prices[0].instance"],
    [{ prices: [{ instance: "a", price: { value: 1, unit: "USD" } }] }, "prices[0].price"],
  ])("has one problem for %j", (change, path) => {
    expect(checkPrices({ ...PRICES, ...change }).map((each) => each.path)).toEqual([path]);
  });
});
