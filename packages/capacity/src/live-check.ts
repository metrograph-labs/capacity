import { err, ok, type Result } from "@mark1russell7/optional";
import { convertible, isQuantity, quantity, valueIn, whyNotConvertible, type Quantity } from "@mark1russell7/quantity";
import { binomialTest, holm } from "@mark1russell7/rigor-statistics";
import { compositionValue, type Composition } from "./composition.ts";
import { shareOf } from "./demand.ts";
import type { OpenValue } from "./knee.ts";
import type { Problem } from "./law.ts";
import { limitUse, type LimitUse } from "./limit.ts";
import { countReach, scaleRule, type CountReach, type ScaleModel, type ScaleOptions, type ScaleProblem, type ScaleRule } from "./scale.ts";
import type { Range } from "./value.ts";
import type { Amounts, Demand } from "./workload.ts";

/** This level is the level of the family of tests of `liveDrift`. It is the chance of one false flag or more in one call. */
export const DRIFT_ALPHA = 0.01;

/**
 * The live state of a service in one window. The field `running` is the count of its instances. The field `values` gives the live
 * value of each measure on one instance, by the id of the measure. `liveMeasures` gives these values from the readings of an app.
 */
export interface LiveState {
  readonly running: number;
  readonly values: Amounts;
}

/** A live use is the use of one limit on one instance: from the laws, and from the live value of the measure. */
export interface LiveUse {
  readonly limit: string;
  readonly measure: string;
  /** This use reads the value of the laws at the live load. */
  readonly law: LimitUse;
  /** This use reads the live value. It is null when the live state has no value of the measure. */
  readonly live: LimitUse | null;
}

/** A measure read compares the live value of one measure with the value of its laws at the same load. */
export interface MeasureRead {
  readonly measure: string;
  /** This amount is the live value, in the unit of the composition of the measure. */
  readonly live: Quantity;
  /** This amount is the value of the laws. */
  readonly law: Quantity;
  /** This range holds the share `level` of the runs at the load, in the unit of the laws. */
  readonly run: Range;
  /** This number is the live value over the value of the laws. It is null when the laws give 0. */
  readonly ratio: number | null;
  /** This field tells on which side of the range the live value is. */
  readonly side: "inside" | "high" | "low";
  /** This flag tells that a law reads a variable outside its range at the load. Then the read tells about the end of the law, not about a drift. */
  readonly extrapolated: boolean;
}

/** A live check is the answer of the laws at the live load of a service. */
export interface LiveCheck {
  readonly level: number;
  readonly running: number;
  /** This count is the count of instances that the live load needs, with its interval. */
  readonly needed: OpenValue;
  /** This flag tells that the running count is the high end of the needed count or more. */
  readonly enough: boolean;
  readonly rule: ScaleRule;
  /**
   * This reach is the load of the next step: the highest load of the running count, as a factor of the live load. Below a factor
   * of 1, the running count does not hold the live load.
   */
  readonly next: CountReach;
  /** The uses go from the largest to the smallest. The order reads the larger of the two uses of each limit. */
  readonly uses: readonly LiveUse[];
  /** This number is 1 less the largest use. It is below 0 when a limit does not hold. */
  readonly headroom: number;
  /** The reads are in the order of the names of the live values. */
  readonly reads: readonly MeasureRead[];
  /** These measures have a live value and no composition. Thus no law reads them. */
  readonly unread: readonly string[];
  /** This flag tells that a live value is outside the range of its laws, at a load that the laws cover. */
  readonly outside: boolean;
}

const problem = (path: string, message: string): ScaleProblem => ({ code: "measure", path, message });

/** This function puts `owner` in front of the path of a problem. */
const under = (found: Problem<string>, owner: string): ScaleProblem => ({ code: found.code as ScaleProblem["code"], path: `${owner}.${found.path}`, message: found.message });

const largerUse = (use: LiveUse): number => Math.max(use.law.use, use.live?.use ?? 0);

/**
 * This function gives the live check of a service: the laws read the live load, and the live values of its measures. The demand
 * is the load of the whole service, for example from `observedWorkload`. The live values are the values of one instance.
 *
 * - `needed` and `rule` give the count of instances that the live load needs.
 * - `next` gives the load of the next step: the factor of the live load where the running count breaks its first limit.
 * - `uses` and `headroom` give the use of each limit on one instance. The largest use of the laws and of the live values sets the headroom.
 * - `reads` compares each live value with the range of the laws for one run at the load of one instance.
 *
 * A correct law has the share `1 - level` of its windows outside the range. Thus one window outside is not yet a drift, and
 * `liveDrift` raises the flag from many windows.
 *
 * The function gives each problem of `scaleRule` and `countReach`. It refuses a live value that is not a
 * finite amount. It also refuses one in a unit that does not convert to the unit of the laws.
 */
export const liveCheck = (model: ScaleModel, demand: Demand, state: LiveState, options: ScaleOptions = {}): Result<LiveCheck, ScaleProblem> => {
  const { running, values } = state;
  const rule = scaleRule(model, demand, options);
  if (rule.tag === "err") return rule;
  // The rule has the reach of the count that it needs. Thus the usual state, a running count equal to it, has no second search.
  const next: Result<CountReach, ScaleProblem> = rule.value.next?.count === running ? ok(rule.value.next) : countReach(model, running, demand, options);
  if (next.tag === "err") return next.error.path === "count" ? err({ ...next.error, path: "running" }) : next;
  const share = shareOf(demand, running, { whole: options.whole ?? [] });
  if (share.tag === "err") return err(under(share.error, "demand"));

  const byMeasure = new Map(model.compositions.map((each, index): [string, { readonly composition: Composition; readonly index: number }] => [each.measure.id, { composition: each, index }]));
  const { level } = rule.value;
  const valueOf = (measure: string): ReturnType<typeof compositionValue> | undefined => {
    const found = byMeasure.get(measure);
    return found === undefined ? undefined : compositionValue(found.composition, model.catalog, share.value, { level, given: options.given ?? {} });
  };

  const reads: MeasureRead[] = [];
  const unread: string[] = [];
  for (const measure of Object.keys(values).sort()) {
    const amount = values[measure] as Quantity;
    const path = `values.${measure}`;
    if (!isQuantity(amount)) return err({ code: "amount", path, message: `The live value of the measure "${measure}" is not a finite amount.` });
    const found = valueOf(measure);
    if (found === undefined) {
      unread.push(measure);
      continue;
    }
    if (found.tag === "err") return err(under(found.error, `compositions[${byMeasure.get(measure)?.index}]`));
    const { value, unit, run, extrapolated } = found.value;
    if (!convertible(amount.unit, unit)) {
      const why = whyNotConvertible(amount.unit, unit) ?? "the units are different";
      return err({ code: "unit", path, message: `The live value of the measure "${measure}" is in "${amount.unit}", and its laws give "${unit}": ${why}.` });
    }
    const live = valueIn(amount, unit);
    const side = live > run.high ? "high" : live < run.low ? "low" : "inside";
    reads.push({ measure, live: quantity(live, unit), law: quantity(value, unit), run, ratio: value === 0 ? null : live / value, side, extrapolated });
  }

  const uses: LiveUse[] = [];
  for (const [index, limit] of model.limits.entries()) {
    const found = valueOf(limit.measure);
    // The rule examined that each limit has a composition.
    if (found === undefined) return err(problem(`limits[${index}].measure`, `The model has no composition of the measure "${limit.measure}".`));
    if (found.tag === "err") return err(under(found.error, `compositions[${byMeasure.get(limit.measure)?.index}]`));
    // A sum of laws can go a little below 0 at a small load, and a use starts at 0.
    const law = limitUse(limit, model.instance, quantity(Math.max(0, found.value.value), found.value.unit));
    if (law.tag === "err") return err(under(law.error, `limits[${index}]`));
    const amount = Object.hasOwn(values, limit.measure) ? values[limit.measure] : undefined;
    const live = amount === undefined ? undefined : limitUse(limit, model.instance, amount);
    if (live?.tag === "err") return err({ ...live.error, path: `values.${limit.measure}` });
    uses.push({ limit: limit.id, measure: limit.measure, law: law.value, live: live?.value ?? null });
  }
  uses.sort((a, b) => largerUse(b) - largerUse(a));

  const high = rule.value.count.interval.high;
  return ok({
    level,
    running,
    needed: rule.value.count,
    enough: high !== null && running >= high,
    rule: rule.value,
    next: next.value,
    uses,
    headroom: 1 - Math.max(...uses.map(largerUse)),
    reads,
    unread,
    outside: reads.some((read) => read.side !== "inside" && !read.extrapolated),
  });
};

/** A measure drift is the test of one measure over many windows. */
export interface MeasureDrift {
  readonly measure: string;
  /** This count is the count of the windows with a read at a load that the laws cover. */
  readonly windows: number;
  readonly high: number;
  readonly low: number;
  /** This number is the p of the claim "the law is correct", after the correction for all the tests of the call. */
  readonly p: number;
  /** This field is the side of the drift, or null when the law holds. */
  readonly drifts: "high" | "low" | null;
}

/** A live drift is the test of the laws over many windows. The flag `drifts` tells that a law does not agree with the live values. */
export interface LiveDrift {
  readonly measures: readonly MeasureDrift[];
  readonly drifts: boolean;
}

/** The counts of one measure over the windows. */
interface Counts {
  windows: number;
  high: number;
  low: number;
}

/**
 * This function tells if a law drifts from the live values, from the checks of many windows. A correct law has the share
 * `(1 - level) / 2` of its windows above its range, and the same share below. The function gives the exact binomial test of each side.
 * The Holm correction keeps the chance of one false flag at `alpha` for all the measures together.
 *
 * The windows count as independent. Thus use windows that do not overlap, and not two windows of the same peak. A window where a law
 * reads a variable outside its range does not count. At a level of 0.95 and one measure, 2 windows on one side raise the flag.
 *
 * It throws a `RangeError` for checks with different levels, and for an `alpha` that is not between 0 and 1.
 */
export const liveDrift = (checks: readonly LiveCheck[], alpha: number = DRIFT_ALPHA): LiveDrift => {
  if (!(alpha > 0 && alpha < 1)) throw new RangeError(`The level ${alpha} of the flag is not between 0 and 1.`);
  const [first] = checks;
  if (first === undefined) return { measures: [], drifts: false };
  const { level } = first;
  if (checks.some((check) => check.level !== level)) throw new RangeError("The checks have different levels.");
  const counts = new Map<string, Counts>();
  for (const read of checks.flatMap((check) => check.reads)) {
    const count = counts.get(read.measure) ?? { windows: 0, high: 0, low: 0 };
    counts.set(read.measure, count);
    if (read.extrapolated) continue;
    count.windows += 1;
    if (read.side !== "inside") count[read.side] += 1;
  }
  const rows = [...counts].sort(([a], [b]) => (a < b ? -1 : 1));
  const tail = (1 - level) / 2;
  const tested = holm(
    rows.flatMap(([, count]) => [binomialTest(count.high, count.windows, tail, "greater"), binomialTest(count.low, count.windows, tail, "greater")]),
    alpha,
  );
  const measures = rows.map(([measure, count], index): MeasureDrift => {
    const high = tested[2 * index];
    const low = tested[2 * index + 1];
    const highest = high?.adjusted ?? 1;
    const lowest = low?.adjusted ?? 1;
    const drifts = high?.reject === true && highest <= lowest ? "high" : low?.reject === true ? "low" : null;
    return { measure, ...count, p: Math.min(highest, lowest), drifts };
  });
  return { measures, drifts: measures.some((each) => each.drifts !== null) };
};
