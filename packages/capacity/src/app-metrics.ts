import { err, ok, type Result } from "@mark1russell7/optional";
import { kindOf, quantity, valueIn, type Quantity } from "@mark1russell7/quantity";
import { timeWeightedMean } from "@mark1russell7/rigor-statistics";
import { metricsGaps } from "./app-check.ts";
import type { AppContract, AppProblem, AppSeries } from "./app.ts";
import { isUtc } from "./names.ts";
import type { Observation, ObservedClass } from "./observe.ts";
import type { Amounts, Demand } from "./workload.ts";

/** A reading is one value of one series of an app at one time. `series` is the id of the series, and `at` is a UTC time. */
export interface SeriesReading {
  readonly series: string;
  readonly at: string;
  readonly value: number;
}

/** A window of the live metrics goes from `from` to `to`, two UTC times. Its `origin` names the place of the metrics. */
export interface MetricsWindow {
  readonly origin: string;
  readonly from: string;
  readonly to: string;
}

/**
 * This function gives the increase of a counter from its values in the order of their times. A value below
 * the value before it is a new start of the process. The counter starts again at 0, thus the increase adds
 * the whole value.
 */
export const counterIncrease = (values: readonly number[]): number =>
  values.reduce((total, value, index) => {
    if (index === 0) return total;
    const before = values[index - 1] ?? 0;
    return total + (value >= before ? value - before : value);
  }, 0);

/** This function makes a problem of the readings of an app. */
const readingProblem = (path: string, message: string): AppProblem => ({ code: "series", path, message });

/** A timed value is the value of a reading, with its time in ms since the epoch. */
interface TimedValue {
  readonly time: number;
  readonly value: number;
}

/** This function gives the timed values of a series in a window, in the order of their times. The ends of the window are in the window. */
const timedIn = (series: AppSeries, { from, to }: MetricsWindow, readings: readonly SeriesReading[]): readonly TimedValue[] => {
  const start = Date.parse(from);
  const end = Date.parse(to);
  return readings
    .filter((reading) => reading.series === series.id && isUtc(reading.at) && Number.isFinite(reading.value))
    .map((reading) => ({ time: Date.parse(reading.at), value: reading.value }))
    .filter(({ time }) => time >= start && time <= end)
    .sort((a, b) => a.time - b.time);
};

/** This function gives the values of a series in a window, in the order of their times (`timedIn`). */
const valuesIn = (series: AppSeries, window: MetricsWindow, readings: readonly SeriesReading[]): readonly number[] => timedIn(series, window, readings).map(({ value }) => value);

/**
 * This function gives the mean over time of the readings of a gauge (`timeWeightedMean`). Each reading has the weight of the time
 * around it. Thus a missed reading does not move the mean of a steady level, and a burst of readings does not pull it.
 */
const gaugeMean = (read: readonly TimedValue[]): number =>
  timeWeightedMean(
    read.map(({ time }) => time),
    read.map(({ value }) => value),
  );

/** This function gives the problem of a window that does not go from a UTC time to a later UTC time, or undefined. */
const windowProblem = ({ from, to }: MetricsWindow): AppProblem | undefined =>
  isUtc(from) && isUtc(to) && Date.parse(from) < Date.parse(to) ? undefined : readingProblem("window", "The window does not go from a UTC time to a later UTC time.");

/** This function gives the problem of a counter with fewer than 2 readings in the window. */
const lonelyCounter = (series: AppSeries, count: number): AppProblem =>
  readingProblem(`readings.${series.id}`, `The counter "${series.id}" has ${count} readings in the window. Its increase needs 2 or more.`);

/** This function gives the problem of a gauge with no reading in the window. */
const silentGauge = (series: AppSeries): AppProblem => readingProblem(`readings.${series.id}`, `The gauge "${series.id}" has no reading in the window.`);

/** These options set an observation. The classes in `without` have no counter, and the caller knows that they are not part of the load. */
export interface ObservationOptions {
  readonly without?: readonly string[];
}

/**
 * This function gives the observation of an app in a window. The observation has the count of the requests of
 * each class, the mean of each request variable and each level. It reads only the readings in the window.
 *
 * - The count of a class is the increase of its counter. A class with no request in the window is not in the observation.
 * - The mean of a request variable is the increase of the counter of its total, over the count of its class.
 * - A level is the mean over time of the readings of its gauge. The weight of a reading is the time around it.
 *
 * It gives a problem for each gap of the metrics of the app (`metricsGaps`). It also gives a problem for a
 * counter with fewer than 2 readings, and for a gauge with no reading. `observedWorkload` gives the workload
 * of the observation. The observation does not read a class in `options.without`, for example a class that only the lab
 * drives. The function gives a problem for a name in `without` that is not a class of the app.
 */
export const observationOf = (
  app: AppContract,
  window: MetricsWindow,
  readings: readonly SeriesReading[],
  options: ObservationOptions = {},
): Result<Observation, readonly AppProblem[]> => {
  const { origin, from, to } = window;
  const badWindow = windowProblem(window);
  if (badWindow !== undefined) return err([badWindow]);
  const without = options.without ?? [];
  const problems: AppProblem[] = without
    .filter((name) => !app.classes.some((entry) => entry.id === name))
    .map((name) => readingProblem("without", `The app has no class "${name}".`));
  problems.push(...metricsGaps(app).filter((gap) => gap.class === undefined || !without.includes(gap.class)).map((gap) => readingProblem("metrics", gap.message)));

  /** This function gives the values of a series in the window, in the order of their times. */
  const valuesOf = (series: AppSeries): readonly number[] => valuesIn(series, window, readings);

  /** This function gives the increase of a counter in the window, in the unit of the series, or a problem. */
  const increaseOf = (series: AppSeries): number | undefined => {
    const values = valuesOf(series);
    if (values.length >= 2) return counterIncrease(values);
    problems.push(lonelyCounter(series, values.length));
    return undefined;
  };

  const classes: ObservedClass[] = [];
  for (const entry of app.classes) {
    if (without.includes(entry.id)) continue;
    const counter = app.metrics.find((series) => "rate" in series.of && series.of.rate === entry.id);
    if (counter === undefined) continue;
    const count = increaseOf(counter);
    if (count === undefined || count === 0) continue;
    const request: Record<string, Quantity> = {};
    for (const name of entry.request) {
      const total = app.metrics.find((series) => "total" in series.of && series.of.total === name && series.of.class === entry.id);
      const variable = app.variables.find((each) => each.id === name);
      if (total === undefined || variable === undefined) continue;
      const sum = increaseOf(total);
      if (sum !== undefined) request[name] = quantity(valueIn(quantity(sum, total.unit), variable.unit) / count, variable.unit);
    }
    classes.push({ id: entry.id, count: quantity(count, counter.unit), request });
  }

  const levels: Record<string, Quantity> = {};
  for (const variable of app.variables) {
    if (variable.kind !== "level") continue;
    const gauge = app.metrics.find((series) => "level" in series.of && series.of.level === variable.id);
    if (gauge === undefined) continue;
    const read = timedIn(gauge, window, readings);
    if (read.length === 0) {
      problems.push(silentGauge(gauge));
      continue;
    }
    levels[variable.id] = quantity(valueIn(quantity(gaugeMean(read), gauge.unit), variable.unit), variable.unit);
  }
  return problems.length > 0 ? err(problems) : ok({ origin, from, to, classes, levels });
};

/** These options set the live measures. A measure in `peak` is the largest reading of its gauge, for a law of a peak. The others are the mean. */
export interface LiveMeasureOptions {
  readonly peak?: readonly string[];
}

/**
 * This function gives the live value of each measure of an app in a window, by the id of the measure. It reads the series of the contract
 * with the target `{ measure }`. The readings are the readings of one instance.
 *
 * - A gauge gives the mean over time of its readings, or the largest reading for a measure in `options.peak`.
 * - A counter gives its increase over the seconds of the window. A counter of seconds of a processor gives busy cores: 30 s in one minute is `0.5 {core}`.
 *
 * It gives a problem for a counter with fewer than 2 readings and for a gauge with no reading. It gives a problem for a name in `peak` that is not the measure of a gauge.
 */
export const liveMeasures = (
  app: AppContract,
  window: MetricsWindow,
  readings: readonly SeriesReading[],
  options: LiveMeasureOptions = {},
): Result<Amounts, readonly AppProblem[]> => {
  const badWindow = windowProblem(window);
  if (badWindow !== undefined) return err([badWindow]);
  const seconds = (Date.parse(window.to) - Date.parse(window.from)) / 1000;
  const peak = options.peak ?? [];
  const problems: AppProblem[] = peak
    .filter((name) => !app.metrics.some((series) => series.kind === "gauge" && "measure" in series.of && series.of.measure === name))
    .map((name) => readingProblem("peak", `The app has no gauge of the measure "${name}".`));
  const found: Record<string, Quantity> = {};
  for (const series of app.metrics) {
    if (!("measure" in series.of)) continue;
    const { measure } = series.of;
    const read = timedIn(series, window, readings);
    const values = read.map(({ value }) => value);
    if (series.kind === "gauge") {
      if (values.length === 0) problems.push(silentGauge(series));
      else found[measure] = quantity(peak.includes(measure) ? values.reduce((most, value) => Math.max(most, value)) : gaugeMean(read), series.unit);
      continue;
    }
    if (values.length < 2) {
      problems.push(lonelyCounter(series, values.length));
      continue;
    }
    const rate = counterIncrease(values) / seconds;
    found[measure] = kindOf(series.unit) === "time" ? quantity(valueIn(quantity(rate, series.unit), "s"), "{core}") : quantity(rate, `${series.unit}/s`);
  }
  return problems.length > 0 ? err(problems) : ok(found);
};

/**
 * This function adds the rate of each class to the levels of a demand, under the id of the class. A law of an app can read the rate of a
 * class as a level, for example `event` in `{event}/s`. The classes leave the demand, because a name cannot be a class and a level.
 */
export const ratesAsLevels = (demand: Demand): Demand => ({
  classes: [],
  levels: { ...demand.levels, ...Object.fromEntries(demand.classes.map((entry) => [entry.id, entry.rate])) },
});
