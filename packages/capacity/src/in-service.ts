/**
 * The jobs in service at one time. A job arrives at its start and leaves at its end, as a run of a workflow holds a runner.
 * This module gives the most jobs in service at one time of each key, from the records of the jobs.
 *
 * The model is Little's law `L = λ·W` in its general form, with the law of the stay times in place of one `W`. The
 * bound is `L = ⌈Σⱼ S(N⁻¹(j))⌉`:
 *
 * - `N⁻¹(j)` is the shortest window that holds `j` starts of the key: the envelope of the arrivals.
 * - `S(t)` is the chance that a stay is longer than `t`: the Kaplan-Meier curve of the latest stays of the key.
 *
 * One quantile of the stay times does not work when the law of the stay times has two peaks. The model needs no
 * law of a family: the curve and the envelope come from the records. A job with no end is a censored stay.
 */

import { kaplanMeier, type SurvivalCurve, survivalAt, type TimeToEvent } from "@mark1russell7/rigor-statistics";

/** This number is the count of the latest stays of a key that give the curve of its stay times, when the options give none. */
export const IN_SERVICE_LAST = 30;

/** One job: its key, its start and its end, in one unit of time. A job with no end is in service at the time of the read. */
export interface Stay {
  readonly key: string;
  readonly start: number;
  readonly end?: number | undefined;
}

/** These options set a read of the jobs in service. */
export interface InServiceOptions {
  /** The count of the latest stays of a key, by start, that give the curve of its stay times. The default is 30. */
  readonly last?: number | undefined;
  /** The time of the read. A job with no end is a stay censored at this time. The default is the latest start or end. */
  readonly now?: number | undefined;
}

/** The most jobs in service at one time of one key. */
export interface InService {
  readonly key: string;
  /** The count of the stays of the key. */
  readonly stays: number;
  /** The sum `Σⱼ S(N⁻¹(j))`: the expected jobs in service in the busiest windows of the arrivals. */
  readonly expected: number;
  /** The most jobs in service at one time: `expected`, up to the next whole number. */
  readonly peak: number;
}

/**
 * This function gives the envelope of the arrivals. Item `j - 1` is the shortest window that holds `j` starts, so item 0 is 0.
 * The windows do not go down. The function stops after the first window that is more than `limit`.
 *
 * @param starts - The start times. The order is free
 * @param limit - The largest window of interest. The default is no limit
 */
export function arrivalWindows(starts: readonly number[], limit: number = Number.POSITIVE_INFINITY): number[] {
  for (const start of starts) if (!Number.isFinite(start)) throw new RangeError("arrivalWindows: a start is not a finite number.");
  const times = [...starts].sort((a, b) => a - b);
  const windows: number[] = times.length === 0 ? [] : [0];
  for (let count = 2; count <= times.length && (windows[windows.length - 1] ?? 0) <= limit; count++) {
    let shortest = Number.POSITIVE_INFINITY;
    for (let first = 0; first + count - 1 < times.length; first++) {
      shortest = Math.min(shortest, (times[first + count - 1] ?? 0) - (times[first] ?? 0));
    }
    windows.push(shortest);
  }
  return windows;
}

/**
 * This function gives the chance that a stay is longer than `time`. After the last observed time of a curve that does not
 * get to 0, the chance has no read. Then the function gives the chance of the last step, an upper bound.
 */
function longerThan(curve: SurvivalCurve, time: number): number {
  return survivalAt(curve, time) ?? curve.steps[curve.steps.length - 1]?.chance ?? 1;
}

/**
 * This function gives the expected jobs in service in the busiest windows of the arrivals: `Σⱼ S(windows[j - 1])`.
 * A term after the curve gets to 0 is 0.
 */
export function inServiceExpected(windows: readonly number[], curve: SurvivalCurve): number {
  let sum = 0;
  for (const window of windows) {
    const chance = longerThan(curve, window);
    if (chance === 0) break;
    sum += chance;
  }
  return sum;
}

function checkedStay(stay: Stay, now: number): TimeToEvent {
  if (!Number.isFinite(stay.start)) throw new RangeError(`inService: a start of ${stay.key} is not a finite number.`);
  if (stay.end === undefined) {
    if (now < stay.start) throw new RangeError(`inService: a job of ${stay.key} with no end starts after the time of the read.`);
    return { time: now - stay.start, censored: true };
  }
  if (!(Number.isFinite(stay.end) && stay.end >= stay.start)) throw new RangeError(`inService: an end of ${stay.key} is before its start.`);
  return { time: stay.end - stay.start };
}

/**
 * This function gives the most jobs in service at one time of each key, from the records of the jobs. The list is in
 * the order of the keys. The bound holds each key between its true peak and two times it on the records of a CI
 * repository (the gate test of this module).
 *
 * @param stays - The jobs. The order is free
 * @param options - The count of the latest stays of each curve, and the time of the read
 */
export function inService(stays: readonly Stay[], options: InServiceOptions = {}): InService[] {
  const last = options.last ?? IN_SERVICE_LAST;
  if (!(Number.isInteger(last) && last >= 1)) throw new RangeError("inService: last is not a whole number of 1 or more.");
  const now = options.now ?? Math.max(...stays.map((stay) => Math.max(stay.start, stay.end ?? stay.start)));
  const byKey = new Map<string, Stay[]>();
  for (const stay of stays) {
    const list = byKey.get(stay.key);
    if (list === undefined) byKey.set(stay.key, [stay]);
    else list.push(stay);
  }
  return [...byKey.keys()].sort().map((key) => {
    const mine = [...(byKey.get(key) ?? [])].sort((a, b) => a.start - b.start);
    const curve = kaplanMeier(mine.slice(-last).map((stay) => checkedStay(stay, now)));
    for (const stay of mine) checkedStay(stay, now);
    const limit = curve.censored === 0 ? curve.last : Number.POSITIVE_INFINITY;
    const expected = inServiceExpected(arrivalWindows(mine.map((stay) => stay.start), limit), curve);
    return { key, stays: mine.length, expected, peak: Math.ceil(expected - 1e-9) };
  });
}
