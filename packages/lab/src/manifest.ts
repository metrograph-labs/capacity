import type { Run } from "@mark1russell7/capacity";
import type { CaseRecord, Machine } from "./record.ts";
import type { StartMachine, StartRecord } from "./start-measure.ts";
import type { Verdict } from "./verdict.ts";

/** This text is the format of the manifest of a timed run. */
export const TIMED_FORMAT = "capacity-timed/1";

/** This name is the name of the file of the manifest, in the folder of the records. */
export const MANIFEST = "timed.json";

/** The files of one case of a timed run, by their names in the folder of the records. */
export interface TimedFiles {
  readonly case: string;
  /** This name is the file of the record of the case, with the format `capacity-record/1` or `capacity-start-record/1`. */
  readonly record: string;
  /** This name is the file of the raw result of the cell of the case. A later analysis can judge it again. */
  readonly result: string;
}

/**
 * The manifest of a timed run tells what one job measured. It has the plan, the CI run, the machine,
 * the file of each case and the verdict of the check. A law gets its evidence from it: `run` has the
 * form of a run of the evidence of a law.
 */
export interface Timed {
  readonly format: typeof TIMED_FORMAT;
  readonly plan: string;
  /** This run is the CI run of the job, or null outside CI. Its date is the start of the measurement. */
  readonly run: Run | null;
  /** This count is `GITHUB_RUN_ATTEMPT` of the CI run, or null outside CI. A run that starts again gets the next count. */
  readonly attempt: number | null;
  /** This machine is the machine of the first record: it names the CPU model. All cases of a plan have one runner. */
  readonly machine: Machine | StartMachine | null;
  readonly at: { readonly started: string; readonly ended: string };
  readonly files: readonly TimedFiles[];
  readonly verdict: Verdict;
}

/** A law job is one job of a timed run. It has its manifest, the records of its cases of load and the records of its start cases. */
export interface LawJob {
  readonly timed: Timed;
  readonly records: readonly CaseRecord[];
  /** These records are the records of the start cases of the job. With no value, the job has no start record. */
  readonly starts?: readonly StartRecord[];
}

/** A job record is the part of a record of a job that `jobProblem` reads: the CPU model and the id of the case. */
export interface JobRecord {
  readonly machine: { readonly cpu: string };
  readonly case: { readonly id: string };
}

/** This function gives the name of a job: the address of its CI run and its start. */
export const jobName = (timed: Timed): string => `${timed.run?.url ?? "a local run"} at ${timed.at.started}`;

/**
 * This function gives the reason that a job of a plan cannot give points, or null for a good job. A good job has a CI run, a
 * machine, a verdict with no problem and a record of a case of load. Each record has the CPU model of the machine.
 */
export const jobProblem = (plan: string, timed: Timed, records: readonly JobRecord[], kind = "a case of load"): string | null => {
  if (timed.plan !== plan) return `The job measured the plan "${timed.plan}", not the plan "${plan}".`;
  if (timed.run === null) return "The job has no CI run. The evidence of a law is a CI run.";
  if (timed.machine === null) return "The manifest of the job has no machine.";
  if (timed.verdict.problems.length > 0) return `The verdict of the job has ${timed.verdict.problems.length} problems. A law uses only a job with no problem.`;
  if (records.length === 0) return `The job has no record of ${kind}.`;
  const cpu = timed.machine.cpu;
  const other = records.find((record) => record.machine.cpu !== cpu);
  if (other !== undefined) return `The record of the case "${other.case.id}" has the CPU model "${other.machine.cpu}", not "${cpu}".`;
  return null;
};
