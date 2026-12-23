import { err, ok, type Result } from "@mark1russell7/optional";
import { atomAbove, divideUnits, factorOf, isCanonicalUnit, isQuantity, kindOf, type Quantity } from "@mark1russell7/quantity";
import { isHttps } from "./app-check.ts";
import { totalRate } from "./demand.ts";
import type { InstanceType } from "./instance.ts";
import type { OpenValue } from "./knee.ts";
import type { Problem } from "./law.ts";
import { SLUG, finite, repeated } from "./names.ts";
import { scaleRule, type ScaleModel, type ScaleOptions, type ScaleProblem } from "./scale.ts";
import type { Demand } from "./workload.ts";

/** This text is the format of a prices file. */
export const PRICES_FORMAT = "capacity-prices/1";

/** An instance price is the price of one instance of an instance type for a time, for example 0.09 USD/h. */
export interface InstancePrice {
  /** This id is the id of an instance type (`InstanceType.id`). */
  readonly instance: string;
  readonly price: Quantity;
}

/** A price list is the prices of instance types from one source at one date. A prices file is this record as JSON. It is input data: the package holds no price. */
export interface PriceList {
  readonly format: typeof PRICES_FORMAT;
  readonly id: string;
  readonly title: string;
  /** This link is the page that states the prices. */
  readonly source: string;
  /** This text is the day when a person or a program read the source, for example `2026-12-22`. */
  readonly date: string;
  readonly prices: readonly InstancePrice[];
}

/** A price problem tells what is not correct in a price list, and where. */
export type PriceProblem = Problem<"shape" | "format" | "id" | "source" | "date" | "amount" | "unit">;

/** A cost problem tells why a cost has no value. It is a problem of the scale rule, or of a price that is not correct or not in the list. */
export type CostProblem = ScaleProblem | Problem<"price">;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** This function tells if a text is a day of the calendar in the form `2026-12-22`. */
const isDay = (text: string): boolean => {
  const time = DAY.test(text) ? Date.parse(`${text}T00:00:00Z`) : Number.NaN;
  return finite(time) && new Date(time).toISOString().startsWith(text);
};

/** This function tells what is not correct in the price of an instance. It gives undefined for a correct price. */
const priceFault = (price: Quantity): { readonly code: "amount" | "unit"; readonly message: string } | undefined => {
  if (!isQuantity(price)) return { code: "amount", message: "The price is not a finite amount in a canonical unit." };
  if (kindOf(price.unit) !== "money-rate" || atomAbove(price.unit, "money") === undefined) {
    return { code: "unit", message: `The price is in "${price.unit}". It is money for a time, for example "USD/h".` };
  }
  return price.value >= 0 ? undefined : { code: "amount", message: `The price is ${price.value}. It is 0 or more.` };
};

/**
 * This function examines a price list and gives each problem that it finds. A list with no problem gives an empty list.
 *
 * It examines the format, the id, the title, the link of the source and the date. Each price must be money for a time, and 0 or more.
 * An instance type has one price in a list.
 */
export const checkPrices = (list: PriceList): readonly PriceProblem[] => {
  const problems: PriceProblem[] = [];
  const add = (code: PriceProblem["code"], path: string, message: string): number => problems.push({ code, path, message });
  if (list.format !== PRICES_FORMAT) add("format", "format", `The format is "${String(list.format)}", not "${PRICES_FORMAT}".`);
  if (!SLUG.test(list.id)) add("id", "id", `The id "${list.id}" is not lower-case words joined by ".", "-" or "/".`);
  if (list.title.trim() === "") add("id", "title", "The title is empty.");
  if (!isHttps(list.source)) add("source", "source", `The source "${list.source}" is not an https link.`);
  if (!isDay(list.date)) add("date", "date", `The date "${list.date}" is not a day, for example "2026-12-22".`);
  if (list.prices.length === 0) add("amount", "prices", "The list has no price.");
  for (const [index, { instance, price }] of list.prices.entries()) {
    if (!SLUG.test(instance)) add("id", `prices[${index}].instance`, `The id "${instance}" is not lower-case words joined by ".", "-" or "/".`);
    const fault = priceFault(price);
    if (fault !== undefined) add(fault.code, `prices[${index}].price`, fault.message);
  }
  const twice = repeated(list.prices.map((each) => each.instance));
  if (twice !== undefined) add("id", "prices", `The instance type "${twice}" has two prices.`);
  return problems;
};

/** These options are the options of the scale rule, and the unit of the rate that the cost counts. The default is the unit of the first class. */
export interface CostOptions extends ScaleOptions {
  readonly rate?: string;
}

/** The cost of one request in money, on one instance type at one load. */
export interface RequestCost {
  /** This text is the unit of the two costs, for example `USD/{request}`. */
  readonly unit: string;
  /** This value is the count of instances of the scale rule at the load, with its interval. */
  readonly count: OpenValue;
  /** This id is the limit that sets the count (`ScaleRule.binding`). */
  readonly binding: string | null;
  readonly extrapolated: boolean;
  /** This value is the price of all instances, divided by the rate. It holds the part of each instance that does no work. A null has no end. */
  readonly cost: OpenValue;
  /**
   * This value is the cost at the highest load of that count of instances. No larger load on that count holds the limits. Thus it is the
   * lowest cost of the count. It is null when the count is null, or when no limit breaks in the search.
   */
  readonly full: OpenValue;
}

/** This function divides an amount by an open value, and changes the ends of the interval. A null divisor has no end, thus it gives null. */
const over = (amount: number, by: OpenValue): OpenValue => {
  const part = (value: number | null): number | null => (value === null || value === 0 ? null : amount / value);
  return { value: part(by.value), interval: { low: part(by.interval.high), high: part(by.interval.low) } };
};

const NONE: OpenValue = { value: null, interval: { low: null, high: null } };

/**
 * This function gives the cost of one request in money. The cost is the price of an instance times the count of instances of `scaleRule`,
 * divided by the rate of the demand. The interval comes from the interval of the count and of the reach, thus from the doubt of the laws.
 *
 * It gives each problem of `scaleRule` and of `totalRate`. A price that is not money for a time gives a problem, and a rate of 0 too.
 */
export const requestCost = (model: ScaleModel, demand: Demand, price: Quantity, options: CostOptions = {}): Result<RequestCost, CostProblem> => {
  const fault = priceFault(price);
  if (fault !== undefined) return err({ code: "price", path: "price", message: fault.message });
  const { rate: given, ...rest } = options;
  const unit = given ?? demand.classes[0]?.rate.unit ?? "{request}/s";
  const rate = totalRate(demand, unit);
  if (rate.tag === "err") return rate;
  if (!(rate.value.value > 0)) return err({ code: "amount", path: "classes", message: "The rate of the demand is 0. A cost of one request needs a rate above 0." });
  const rule = scaleRule(model, demand, rest);
  if (rule.tag === "err") return rule;
  const { count, binding, extrapolated, next } = rule.value;
  // the price in money for each second and the rate in requests for each second: their quotient is money for each request
  const second = `${atomAbove(price.unit, "money") as string}/s`;
  const perSecond = unit.endsWith("/s") ? unit : `${unit.slice(0, unit.lastIndexOf("/"))}/s`;
  if (!isCanonicalUnit(perSecond)) return err({ code: "unit", path: "rate", message: `"${unit}" is not a unit of a rate, for example "{request}/s".` });
  const each = (price.value * factorOf(price.unit, second)) / (rate.value.value * factorOf(unit, perSecond));
  const times = (value: number | null): number | null => (value === null ? null : value * each);
  return ok({
    unit: divideUnits(second, perSecond),
    count,
    binding,
    extrapolated,
    cost: { value: times(count.value), interval: { low: times(count.interval.low), high: times(count.interval.high) } },
    full: count.value === null || next === null ? NONE : over(count.value * each, next.factor),
  });
};

/** An instance model is a scale model on an instance type. The id of the type finds its price. */
export interface InstanceModel extends ScaleModel {
  readonly instance: InstanceType;
}

/** The cost of one request on one instance type, with the price that gave it. */
export interface InstanceCost extends RequestCost {
  readonly instance: string;
  readonly price: Quantity;
}

/**
 * This function gives the cost of one request on each instance type, from the lowest cost to the highest. A type that cannot hold the load
 * is last. Each model holds the laws of its CPU model: a law from a different CPU model goes through `moveLaw` first.
 *
 * It gives a problem for a list that is not correct, for a model with no price, and for prices in two currencies.
 */
export const instanceCosts = (models: readonly InstanceModel[], list: PriceList, demand: Demand, options: CostOptions = {}): Result<readonly InstanceCost[], CostProblem> => {
  const [bad] = checkPrices(list);
  if (bad !== undefined) return err({ code: "price", path: bad.path, message: bad.message });
  const costs: InstanceCost[] = [];
  for (const [index, model] of models.entries()) {
    const found = list.prices.find((each) => each.instance === model.instance.id);
    if (found === undefined) return err({ code: "price", path: `models[${index}].instance`, message: `The list "${list.id}" has no price of "${model.instance.id}".` });
    const cost = requestCost(model, demand, found.price, options);
    if (cost.tag === "err") return cost;
    costs.push({ instance: model.instance.id, price: found.price, ...cost.value });
  }
  const other = costs.find((each) => each.unit !== costs[0]?.unit);
  if (other !== undefined) return err({ code: "price", path: "prices", message: `The costs are in "${costs[0]?.unit}" and "${other.unit}". Two currencies have no fixed rate.` });
  return ok(costs.sort((a, b) => (a.cost.value ?? Number.POSITIVE_INFINITY) - (b.cost.value ?? Number.POSITIVE_INFINITY)));
};
