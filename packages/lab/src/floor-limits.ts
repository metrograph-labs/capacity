/**
 * The limits of the noise floors that have none. A check of a noise floor refuses a floor above its limit (`FLOOR_LIMITS`). The limit
 * comes from runs in CI. The summary of a fit gives the limits from its floor jobs, and a person writes them into `FLOOR_LIMITS`.
 */
import { LAW_MEASURES, floorLimit, type FloorMeasure } from "./floor.ts";
import { floorJobs } from "./laws.ts";
import type { Timed } from "./manifest.ts";

/** This number is the fewest floor jobs that give a limit. The first limits of the plan `floor` come from 5 runs also. */
export const FLOOR_LIMIT_JOBS = 5;

/** The floors of one measure in the floor jobs, and the limit that they give. */
export interface FloorLimitRead {
  readonly measure: FloorMeasure;
  readonly jobs: number;
  readonly cpus: readonly string[];
  readonly least: number;
  readonly most: number;
  /** This number is the worst floor plus the spread of the floors, rounded up at 3 decimals. Fewer than `FLOOR_LIMIT_JOBS` jobs give undefined. */
  readonly limit: number | undefined;
}

/** These measures have a noise floor and no limit of it. */
export const measuresWithNoLimit = (limit: (measure: FloorMeasure) => number | undefined = floorLimit): readonly FloorMeasure[] =>
  LAW_MEASURES.filter((measure) => limit(measure) === undefined);

/**
 * This function gives the limit of each measure with no limit from the floor jobs. The limit is the worst floor plus the spread of the
 * floors (the highest less the lowest), rounded outward: the rule of `FLOOR_LIMITS`. A job with a problem gives no floor.
 */
export const floorLimitsOf = (floors: readonly Timed[], measures: readonly FloorMeasure[] = measuresWithNoLimit()): readonly FloorLimitRead[] => {
  const jobs = floorJobs(floors, []);
  return measures.flatMap((measure): FloorLimitRead[] => {
    const own = jobs.filter((job) => Number.isFinite(job.values[`${measure}.floor`]));
    if (own.length === 0) return [];
    const values = own.map((job) => job.values[`${measure}.floor`]!);
    const [least, most] = [Math.min(...values), Math.max(...values)];
    const limit = own.length < FLOOR_LIMIT_JOBS ? undefined : Math.ceil((2 * most - least) * 1000 - 1e-6) / 1000;
    return [{ measure, jobs: own.length, cpus: [...new Set(own.map((job) => job.cpu))].sort(), least, most, limit }];
  });
};

/** This function gives the limits as Markdown, or an empty text for no read. */
export const floorLimitsSummaryOf = (reads: readonly FloorLimitRead[]): string => {
  if (reads.length === 0) return "";
  const rows = reads.map((each) => `| \`${each.measure}\` | ${each.jobs} | ${each.cpus.join(", ")} | ${each.least} to ${each.most} | ${each.limit ?? `none: ${FLOOR_LIMIT_JOBS} jobs or more give it`} |`);
  return [
    "### The noise floors with no limit",
    "",
    "Write each limit into `FLOOR_LIMITS` of `floor.ts`. A limit holds only for the CPU models of its jobs.",
    "",
    "| Measure | Jobs | CPU models | The floors | The limit |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
};
