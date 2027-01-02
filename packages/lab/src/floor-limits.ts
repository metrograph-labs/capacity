/**
 * The limits of the noise floors that have none. A check of a noise floor refuses a floor above its limit (`FLOOR_LIMITS`). The limit
 * comes from runs in CI. The summary of a fit gives the limits from its floor jobs, and a person writes them into `FLOOR_LIMITS`.
 */
import { escapeMarkdown } from "@mark1russell7/text";
import { GC_FLOOR_MEASURES, LAW_MEASURES, floorLimit, type FloorMeasure } from "./floor.ts";
import { floorJobs, type LawsProblem } from "./laws.ts";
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
export const measuresWithNoLimit = (limit: (measure: FloorMeasure) => number | undefined): readonly FloorMeasure[] =>
  LAW_MEASURES.filter((measure) => limit(measure) === undefined);

/**
 * This function gives the limit of each measure with no limit from the floor jobs. The limit is the worst floor plus the spread of the
 * floors (the highest less the lowest), rounded outward: the rule of `FLOOR_LIMITS`. A job with a problem gives no floor, and it goes
 * into `skipped`. The function reads only the jobs of the checks that give these measures.
 *
 * With no `measures`, the function reads only the jobs on a CPU model that has no limit of a measure.
 */
export const floorLimitsOf = (all: readonly Timed[], own?: readonly FloorMeasure[], skipped: LawsProblem[] = []): readonly FloorLimitRead[] => {
  const missing = (timed: Timed): readonly FloorMeasure[] => measuresWithNoLimit((measure) => floorLimit(measure, timed.machine?.cpu ?? ""));
  const floors = own === undefined ? all.filter((timed) => missing(timed).length > 0) : all;
  const measures = own ?? LAW_MEASURES.filter((measure) => floors.some((timed) => missing(timed).includes(measure)));
  const checks = new Set<string>(measures.map((measure) => ((GC_FLOOR_MEASURES as readonly string[]).includes(measure) ? "floor-gc" : "floor")));
  const jobs = floorJobs(floors.filter(({ verdict }) => verdict.check !== null && checks.has(verdict.check)), skipped);
  return measures.flatMap((measure): FloorLimitRead[] => {
    const own = jobs.filter((job) => Number.isFinite(job.values[`${measure}.floor`]));
    if (own.length === 0) return [];
    const values = own.map((job) => job.values[`${measure}.floor`]!);
    const [least, most] = [Math.min(...values), Math.max(...values)];
    const limit = own.length < FLOOR_LIMIT_JOBS ? undefined : Math.ceil((2 * most - least) * 1000 - 1e-6) / 1000;
    return [{ measure, jobs: own.length, cpus: [...new Set(own.map((job) => job.cpu))].sort(), least, most, limit }];
  });
};

/** This function gives the limits as Markdown, with each job that gave no floor. No read and no such job give an empty text. */
export const floorLimitsSummaryOf = (reads: readonly FloorLimitRead[], skipped: readonly LawsProblem[] = []): string => {
  if (reads.length === 0 && skipped.length === 0) return "";
  const rows = reads.map((each) => `| \`${each.measure}\` | ${each.jobs} | ${each.cpus.join(", ")} | ${each.least} to ${each.most} | ${each.limit ?? `none: ${FLOOR_LIMIT_JOBS} jobs or more give it`} |`);
  return [
    "### The noise floors with no limit",
    "",
    "Write each limit into `FLOOR_LIMITS` of `floor.ts`. A limit holds only for the CPU models of its jobs (`FLOOR_LIMIT_CPUS`). A measure that the type of the constant does not have needs its name there too.",
    "",
    ...(rows.length === 0 ? ["No floor job gave a floor.", ""] : ["| Measure | Jobs | CPU models | The floors | The limit |", "| --- | --- | --- | --- | --- |", ...rows, ""]),
    ...(skipped.length === 0 ? [] : ["These floor jobs gave no floor:", "", ...skipped.map((each) => `- ${escapeMarkdown(each.path)}: ${escapeMarkdown(each.message)}`), ""]),
  ].join("\n");
};
