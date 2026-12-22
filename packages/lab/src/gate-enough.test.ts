import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { GATE_JOBS, gateReadsFor, type Law } from "@mark1russell7/capacity";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { enoughBefore, gateEnoughOf } from "./gate-enough.ts";
import { planGate } from "./gate.ts";
import { CASES, EPYC, FAST_PLAN, FLOORS, OPTIONS, OTHER, jobsOf, recordOf, runOf, timedOf } from "./law-fixtures.ts";
import { lawsOf } from "./laws.ts";
import type { LawJob } from "./manifest.ts";
import type { Plan } from "./plan.ts";

const LAWS: readonly Law[] = lawsOf(FAST_PLAN, jobsOf(runOf(1), EPYC, 1), FLOORS, OPTIONS).laws.map((each) => each.law);
const LAW_PLAN = FAST_PLAN as unknown as Plan;
const PLAN = { id: "gate", cases: CASES } as unknown as Plan;
const QUIET = { "cpu.request.floor": 0.02, "memory.floor": 1_200_000 };

/** This function gives a finished job of the gate plan. With `slower`, each request takes that much more CPU time. */
const jobAt = (job: number, cpu = EPYC, values: Readonly<Record<string, number>> = QUIET, slower = 0): LawJob => ({
  timed: timedOf(PLAN.id, runOf(100), cpu, `2026-11-21T06:${String(job).padStart(2, "0")}:00Z`, { values: { ...values } }),
  records: CASES.map((_, index) => {
    const record = recordOf(index, job, cpu);
    return {
      ...record,
      runs: record.runs.map((run) => ({ ...run, measures: { ...run.measures, "cpu.request": { ...run.measures["cpu.request"]!, value: run.measures["cpu.request"]!.value + slower } } })),
    };
  }),
});

describe("the end of a gate plan with enough jobs", () => {
  it("measures with no job, with one job, and with jobs on CPU models with no law only", () => {
    expect(gateEnoughOf(PLAN, LAW_PLAN, [], LAWS)).toBeUndefined();
    expect(gateEnoughOf(PLAN, LAW_PLAN, [jobAt(1)], LAWS)).toBeUndefined();
    expect(gateEnoughOf(PLAN, LAW_PLAN, [jobAt(1, OTHER), jobAt(2, OTHER), jobAt(3, OTHER), jobAt(4)], LAWS)).toBeUndefined();
  });

  it("measures nothing after two jobs on the CPU model of the laws, and tells the counts", () => {
    const text = gateEnoughOf(PLAN, LAW_PLAN, [jobAt(1), jobAt(2, OTHER), jobAt(3)], LAWS);
    expect(text).toContain("The run has 3 finished jobs of the plan gate, and each of its 2 laws has 2 jobs or more with reads.");
  });

  it("does not count a job with a noise floor over its limit", () => {
    const noisy = jobAt(2, EPYC, { ...QUIET, "cpu.request.floor": 0.5 });
    expect(gateEnoughOf(PLAN, LAW_PLAN, [jobAt(1), noisy], LAWS)).toBeUndefined();
    expect(gateEnoughOf(PLAN, LAW_PLAN, [jobAt(1), noisy, jobAt(3)], LAWS)).toBeDefined();
  });

  it("stops by the count of jobs only: a slower subject gives the same answer, thus the level of the gate stays", () => {
    // each sequence of 0 to 3 jobs, where each job has a CPU model with laws or not, and a slower subject or not
    const kinds = [EPYC, OTHER].flatMap((cpu) => [0, 5].map((slower) => ({ cpu, slower })));
    type Kinds = readonly (typeof kinds)[number][];
    const next = (found: readonly Kinds[]): readonly Kinds[] => found.flatMap((each) => kinds.map((kind) => [...each, kind]));
    const one = next([[]]);
    const two = next(one);
    for (const picks of [[], ...one, ...two, ...next(two)] as readonly Kinds[]) {
      const jobs = picks.map(({ cpu, slower }, index) => jobAt(index + 1, cpu, QUIET, slower));
      const enough = picks.filter(({ cpu }) => cpu === EPYC).length >= GATE_JOBS;
      expect(gateEnoughOf(PLAN, LAW_PLAN, jobs, LAWS) !== undefined).toBe(enough);
    }
  });

  it("blocks a slower subject also with the two jobs of an early end", () => {
    const jobs = [jobAt(1, EPYC, QUIET, 5), jobAt(2, EPYC, QUIET, 5)];
    expect(gateEnoughOf(PLAN, LAW_PLAN, jobs, LAWS)).toBeDefined();
    expect(planGate(PLAN, LAW_PLAN, jobs, LAWS).gate.outcome).toBe("block");
  });

  it("needs the same count of points in each job with 2 jobs as with 13, at the 9 laws of the plan rate", () => {
    expect([GATE_JOBS, 13].map((jobs) => gateReadsFor(jobs, 9))).toEqual([3, 3]);
  });
});

describe("the earlier jobs in a folder", () => {
  const GATE_PLAN = { ...PLAN, gate: { laws: LAW_PLAN.id } } as unknown as Plan;
  const PLANS = [GATE_PLAN, LAW_PLAN];
  let folder: string;
  let laws: string;
  let before: string;
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "gate-enough-"));
    laws = join(folder, "laws");
    before = join(folder, "before");
    mkdirSync(laws);
    LAWS.forEach((law, index) => writeFileSync(join(laws, `${index}.law.json`), JSON.stringify(law)));
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  /** This function writes a job as the artifact of the workflow: a folder with a manifest and its records. */
  const write = (name: string, job: LawJob): void => {
    const at = join(before, name);
    mkdirSync(at, { recursive: true });
    const files = job.records.map((record, index) => ({ case: record.case.id, record: `${index}.record.json`, result: `${index}.result.json` }));
    job.records.forEach((record, index) => writeFileSync(join(at, files[index]!.record), JSON.stringify(record)));
    writeFileSync(join(at, "timed.json"), JSON.stringify({ ...job.timed, files }));
  };

  it("measures when the folder does not exist, and when the plan is not a gate plan", () => {
    expect(enoughBefore(GATE_PLAN, PLANS, before, laws)).toBeUndefined();
    write("lab-gate-1-1", jobAt(1));
    write("lab-gate-2-1", jobAt(2));
    expect(enoughBefore(PLAN, PLANS, before, laws)).toBeUndefined();
    expect(enoughBefore(GATE_PLAN, PLANS, before, laws)).toContain("this job measures nothing");
  });

  it("counts two tries of one job as one job", () => {
    write("lab-gate-1-1", jobAt(1));
    write("lab-gate-1-2", jobAt(2));
    expect(enoughBefore(GATE_PLAN, PLANS, before, laws)).toBeUndefined();
  });

  it("the command measure reads the folder before it measures: it refuses a manifest of another format", () => {
    const at = join(before, "lab-gate-rate-1-1");
    mkdirSync(at, { recursive: true });
    writeFileSync(join(at, "timed.json"), JSON.stringify({ format: "other/1" }));
    const command = fileURLToPath(new URL("timed.main.ts", import.meta.url));
    const result = spawnSync(process.execPath, [command, "measure", "--plan", "gate-rate", "--out", join(folder, "out"), "--before", before], { encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: "" } });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("is not a manifest of the format");
  }, 60_000);
});
