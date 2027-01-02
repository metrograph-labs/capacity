import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkLaw, type Law } from "@mark1russell7/capacity";
import { readLaw } from "@mark1russell7/capacity/schema";
import { cpuEntry } from "@mark1russell7/rigor-bench";
import { escapeMarkdown } from "@mark1russell7/text";
import { describe, expect, it } from "vitest";
import { caseLevel, type Case } from "./case.ts";
import { loadOf, type JobIdleBase } from "./idle.ts";
import { HELD_OUT_LIMIT, heldOutError, AGE_VARIABLE, CPU_IDS, NET_MEASURES, OVERHEAD_SUFFIX, POOL_VARIABLE, ageOf, conditionsOf, lawDifferences, lawIdleOf, lawPointOf, lawSetProblems, lawsOf, lawsSummaryOf, loadConditionsOf, netValueOf, runPointsOf, servedShare, tailNeed, type KnownMark, type Laws, type LawSet } from "./laws.ts";
import { readPlans } from "./plan.ts";
import type { CaseRecord, RunRecord } from "./record.ts";
import { readPrediction } from "./prediction.ts";
import { isStartCase } from "./start.ts";
import { BASE, RATE, CASES, EPYC, XEON, OTHER, KNEE, SET, PLAN, FAST, FAST_PLAN, SERVED, recordOf, runOf, timedOf, jobOf, jobsOf, TAIL, tailJobs, floorOf, FLOORS, OPTIONS, OVERHEAD, OVERHEAD_SET, overheadJobsOf, recordFor, NET_PLAN, PAGE_CACHE, idleBaseAt, idleJobAt, wave, FAST_FORMS } from "./law-fixtures.ts";
import type { LawJob, Timed } from "./manifest.ts";

describe("the laws of a plan", () => {
  it("gives a law of each measure on each CPU model, with its evidence, its noise and the forms that lost", () => {
    const jobs = [...jobsOf(runOf(1), EPYC, 1), ...jobsOf(runOf(2), XEON, 6)];
    const { laws, skipped, problems } = lawsOf(FAST_PLAN, jobs, FLOORS, OPTIONS);
    expect(problems).toEqual([]);
    expect(skipped).toEqual([]);
    expect(laws.map(({ law }) => law.id)).toEqual([
      "node-http/rate/epyc-7763/cpu.request",
      "node-http/rate/epyc-7763/memory",
      "node-http/rate/xeon-6975p-c/cpu.request",
      "node-http/rate/xeon-6975p-c/memory",
    ]);
    for (const { law, ranks } of laws) {
      expect(checkLaw(law)).toEqual([]);
      expect(ranks[0]?.form).toBe(law.form.id);
      expect(law.variables).toEqual([{ id: "rate", unit: "{request}/s", min: 100, max: 36000, scale: "log" }]);
      expect(law.fit.losers).toHaveLength(1);
      expect(law.replicates).toHaveLength(40);
      // the bootstrap draws whole jobs, and the held-out fit holds out whole rates
      expect(law.fit.method).toContain(`of ${CASES.length} groups`);
      expect(law.fit.method).toContain("of 5 whole groups");
    }
    const [epyc, , xeon] = laws.map(({ law }) => law);
    // five jobs of one CI run give one run of the evidence, and five times the points
    expect(epyc!.evidence.runs).toEqual([runOf(1)]);
    expect(epyc!.fit.residuals).toHaveLength(5 * CASES.length);
    expect(xeon!.evidence.runs).toEqual([runOf(2)]);
    expect(xeon!.fit.residuals).toHaveLength(5 * CASES.length);
    // each point of the fit, in the order of the residuals: its load, its value, the run of the evidence and the start of its job
    for (const law of [epyc!, xeon!]) {
      expect(law.points).toHaveLength(law.fit.residuals.length);
      expect(new Set(law.points?.map((point) => point.run))).toEqual(new Set([0]));
      expect(new Set(law.points?.map((point) => point.job)).size).toBe(5);
      expect(new Set(law.points?.map((point) => point.load["rate"]))).toEqual(new Set(CASES.map((each) => each.demand.classes[0]!.rate.value)));
    }
    // the floor of the same CPU model, and else the model with the largest floor
    expect(epyc!.noise).toEqual({ floor: 0.01, cpu: EPYC, runs: [runOf(10)] });
    expect(xeon!.noise).toEqual({ floor: 0.03, cpu: "AMD EPYC 9V45 96-Core Processor", runs: [runOf(11)] });
    expect(laws[1]!.law.measure).toEqual({ id: "memory", unit: "B" });
    expect(epyc!.title).toBe(`The CPU time of one request, on the CPU ${EPYC}`);
  });

  it("gives each point the index of its run in the runs, or -1 for a job with no run there", () => {
    const variable = { id: "rate", unit: "{request}/s", scale: "log" } as const;
    const jobs = [timedOf("rate", runOf(2), EPYC, "2026-11-20T06:00:00.000Z"), timedOf("rate", runOf(3), EPYC, "2026-11-20T07:00:00.000Z"), timedOf("rate", null, EPYC, "2026-11-20T08:00:00.000Z")];
    const points = runPointsOf({ variable, x: [100, 200, 300], y: [1, 2, 3], jobs, runs: [runOf(1), runOf(2), runOf(3)] });
    expect(points).toEqual([
      { load: { rate: 100 }, value: 1, run: 1, job: "2026-11-20T06:00:00.000Z" },
      { load: { rate: 200 }, value: 2, run: 2, job: "2026-11-20T07:00:00.000Z" },
      { load: { rate: 300 }, value: 3, run: -1, job: "2026-11-20T08:00:00.000Z" },
    ]);
  });

  it("fits the hinge of the CPU time, with its knee near the true knee", () => {
    // The 8 lowest rates of 5 jobs give 40 points, the least count of a law. The rates go from 100 to 7000.
    const jobs = jobsOf(runOf(1), EPYC, 1).map((job) => ({ ...job, records: job.records.slice(0, 8) }));
    const { laws, problems } = lawsOf(PLAN, jobs, FLOORS, OPTIONS);
    expect(problems).toEqual([]);
    const { law, ranks } = laws[0]!;
    expect(checkLaw(law)).toEqual([]);
    expect(law.fit.residuals).toHaveLength(40);
    expect([law.form.id, ranks.map((rank) => rank.form)]).toEqual(["hinge", ["hinge", "linear"]]);
    const knee = law.constants.find((constant) => constant.id === "knee")!.value;
    expect(Math.abs(knee - KNEE) / KNEE).toBeLessThan(0.1);
  });

  it("gives the conditions of a law from a record", () => {
    expect(conditionsOf(recordOf(0, 1, EPYC), { ...SET, conditions: { keepalive: true } })).toEqual({
      class: "rate",
      "cpu.model": EPYC,
      "cpu.limit": { value: 1, unit: "{core}" },
      "memory.limit": { value: 512, unit: "MiB" },
      duration: { value: 1, unit: "s" },
      arrivals: "poisson",
      connections: "pool",
      "connections.size": 64,
      harness: BASE.machine.harness,
      keepalive: true,
    });
  });

  it("gives the digest of the files of the subject as a condition, and no condition for a record with no digest", () => {
    const set: LawSet = SET;
    expect(conditionsOf({ ...recordOf(0, 1, EPYC), files: "a".repeat(64) }, set)["subject.files"]).toBe("a".repeat(64));
    expect(conditionsOf(recordOf(0, 1, EPYC), set)).not.toHaveProperty(["subject.files"]);
    expect(loadConditionsOf({ ...recordOf(0, 1, EPYC), files: "a".repeat(64) }, set)).not.toHaveProperty(["subject.files"]);
    const given = lawSetProblems({ ...SET, conditions: { "subject.files": "a", "base.files": "b" } }, CASES);
    expect(given.map((each) => each.path)).toEqual(["laws.conditions.subject.files", "laws.conditions.base.files"]);
  });

  it("refuses to pool the runs with a prober and the runs with none, and names the prober", () => {
    const withNone = (jobs: readonly LawJob[]): readonly LawJob[] => jobs.map((job) => ({ ...job, records: job.records.map((record) => ({ ...(record as CaseRecord), prober: false as const })) }));
    const [older, later] = [jobsOf(runOf(1), EPYC, 1, 3), withNone(jobsOf(runOf(2), EPYC, 4, 3))];
    expect(conditionsOf(later[0]!.records[0]!, SET)["prober"]).toBe(false);
    expect(conditionsOf(older[0]!.records[0]!, SET)).not.toHaveProperty("prober");
    // the condition comes only from the records: a law set with it would mix the two kinds of record
    expect(lawSetProblems({ ...SET, conditions: { prober: false } }, CASES).map((each) => each.path)).toEqual(["laws.conditions.prober"]);
    const same = lawsOf(FAST_PLAN, withNone([...older, ...later]), FLOORS, OPTIONS);
    expect(same.problems).toEqual([]);
    expect(same.laws.map(({ law }) => law.conditions["prober"])).toEqual([false, false]);
    const { laws, problems } = lawsOf(FAST_PLAN, [...older, ...later], FLOORS, OPTIONS);
    expect(laws).toEqual([]);
    expect(problems.every((each) => each.code === "case" && each.message.endsWith("in prober."))).toBe(true);
    // a gate does not read a law of the runs with a prober from a record with none
    expect(lawDifferences(lawsOf(FAST_PLAN, jobsOf(runOf(1), EPYC, 1, 5), FLOORS, OPTIONS).laws[0]!.law, later[0]!.records[0]!, SET)).toEqual(["prober"]);
  });

  it("refuses to pool the runs of two versions of a subject, and names the files", () => {
    const versionOf = (jobs: readonly LawJob[], files: string): readonly LawJob[] => jobs.map((job) => ({ ...job, records: job.records.map((record) => ({ ...(record as CaseRecord), files })) }));
    const old = jobsOf(runOf(1), EPYC, 1, 3);
    const later = jobsOf(runOf(2), EPYC, 4, 3);
    const same = lawsOf(FAST_PLAN, versionOf([...old, ...later], "a".repeat(64)), FLOORS, OPTIONS);
    expect(same.problems).toEqual([]);
    expect(same.laws.map(({ law }) => law.conditions["subject.files"])).toEqual(["a".repeat(64), "a".repeat(64)]);
    expect(same.laws.flatMap(({ law }) => checkLaw(law))).toEqual([]);
    // a second version, and a record of an older lab with no digest
    for (const other of [versionOf(later, "b".repeat(64)), later]) {
      const { laws, problems } = lawsOf(FAST_PLAN, [...versionOf(old, "a".repeat(64)), ...other], FLOORS, OPTIONS);
      expect(laws).toEqual([]);
      expect(problems).toHaveLength(3 * CASES.length);
      expect(problems.every((each) => each.code === "case" && each.message.endsWith("in subject.files."))).toBe(true);
    }
  });

  it("reads the variable concurrency from the pool of connections of a case, and keeps the size of the pool out of the conditions", () => {
    const set: LawSet = { ...SET, variable: { id: POOL_VARIABLE, unit: "{connection}", scale: "log" } };
    const pooled = { ...CASES[0]!, connections: { mode: "pool" as const, size: 128 } };
    const record = recordFor(pooled, 0, 1, EPYC);
    expect(lawSetProblems(set, [pooled])).toEqual([]);
    expect(lawPointOf(set, set.measures[0]!, record, "job")).toMatchObject({ x: 128 });
    const conditions = conditionsOf(record, set);
    expect(conditions["connections"]).toBe("pool");
    expect(conditions).not.toHaveProperty("connections.size");
    expect(conditionsOf(record, SET)["connections.size"]).toBe(128);
    // a case with no pool, thus a pipeline, gives no amount of the variable
    const { connections: _pool, ...pipelined } = CASES[0]!;
    expect(lawSetProblems(set, [pipelined]).map((each) => each.message)).toEqual([expect.stringContaining(`no amount for the variable "${POOL_VARIABLE}"`)]);
  });

  it("skips a job of another plan, with no CI run, with a problem in its verdict or with no record", () => {
    const problem = { code: "limit" as const, path: "rate/100.lag.max", message: "The lag is above its limit." };
    const jobs: LawJob[] = [
      jobOf(runOf(1), EPYC, 1),
      ...jobsOf(runOf(1), EPYC, 7, 4),
      { ...jobOf(runOf(3), EPYC, 2), timed: timedOf("control", runOf(3), EPYC, "2026-11-20T06:02:00Z") },
      jobOf(null, EPYC, 3),
      jobOf(runOf(4), EPYC, 4, { problems: [problem] }),
      { timed: timedOf("rate", runOf(5), EPYC, "2026-11-20T06:05:00Z"), records: [] },
      { ...jobOf(runOf(6), EPYC, 6), records: [recordOf(0, 6, XEON)] },
    ];
    const { laws, skipped, problems } = lawsOf(FAST_PLAN, jobs, FLOORS, OPTIONS);
    expect(problems).toEqual([]);
    expect(laws).toHaveLength(2);
    expect(laws[0]!.law.evidence.runs).toEqual([runOf(1)]);
    // the jobs are in the order of their names, and a job with no CI run has the name "a local run"
    expect(skipped.map((each) => [each.code, each.message])).toEqual([
      ["job", "The job has no CI run. The evidence of a law is a CI run."],
      ["job", 'The job measured the plan "control", not the plan "rate".'],
      ["job", "The verdict of the job has 1 problems. A law uses only a job with no problem."],
      ["job", "The job has no record of a case of load."],
      ["job", `The record of the case "rate/100" has the CPU model "${XEON}", not "${EPYC}".`],
    ]);
  });

  it("skips a CPU model with fewer than 40 points, and fits the laws of the other models", () => {
    const { laws, skipped, problems } = lawsOf(FAST_PLAN, [jobOf(runOf(1), EPYC, 1), ...jobsOf(runOf(2), XEON, 2)], FLOORS, OPTIONS);
    expect(problems).toEqual([]);
    expect(laws.map(({ law }) => law.id)).toEqual(["node-http/rate/xeon-6975p-c/cpu.request", "node-http/rate/xeon-6975p-c/memory"]);
    expect(skipped).toEqual([{ code: "case", path: "node-http/rate/epyc-7763", message: "The jobs on the CPU model give 25 points. A law needs 40 points or more." }]);
  });

  it("skips a CPU model with fewer jobs than the bootstrap of whole jobs needs", () => {
    // Four jobs give 100 points, but only 35 different draws of whole jobs. The level 0.95 needs 40.
    const { laws, skipped, problems } = lawsOf(FAST_PLAN, [...jobsOf(runOf(1), EPYC, 1, 4), ...jobsOf(runOf(2), XEON, 5)], FLOORS, OPTIONS);
    expect(problems).toEqual([]);
    expect(laws.map(({ law }) => law.id)).toEqual(["node-http/rate/xeon-6975p-c/cpu.request", "node-http/rate/xeon-6975p-c/memory"]);
    expect(skipped).toEqual([
      { code: "case", path: "node-http/rate/epyc-7763", message: "The count of jobs on the CPU model is 4. The bootstrap of a law draws whole jobs, thus a law needs 5 jobs or more." },
    ]);
  });

  it("gives no law for a CPU model with no id, and no law with no job", () => {
    expect(CPU_IDS.other).toBeNull();
    // The Lab run 45562204832 of CAP-67 had a job on an Intel Xeon 6973P-C. Its id is not the id of the 6975P-C.
    expect(cpuEntry(CPU_IDS, "Intel(R) Xeon(R) 6973P-C").value).toBe("xeon-6973p-c");
    expect(cpuEntry(CPU_IDS, "Intel(R) Xeon(R) 6975P-C").value).toBe("xeon-6975p-c");
    // An arm64 runner has an id too. A CPU with the name "unknown" has none, thus two such models do not share a law.
    expect(cpuEntry(CPU_IDS, "Neoverse-N2").value).toBe("neoverse-n2");
    expect(cpuEntry(CPU_IDS, "unknown").value).toBeNull();
    const { laws, problems } = lawsOf(FAST_PLAN, [jobOf(runOf(1), OTHER, 1)], FLOORS, OPTIONS);
    expect(laws).toEqual([]);
    expect(problems).toEqual([{ code: "cpu", path: OTHER, message: `The lab has no id for the CPU model "${OTHER}". Add a part of its name to CPU_IDS.` }]);
    expect(lawsOf(FAST_PLAN, [], FLOORS, OPTIONS).problems).toEqual([{ code: "job", path: "rate", message: 'No job of the plan "rate" gave points.' }]);
    expect(lawsOf({ id: "rate" }, [], FLOORS).problems).toEqual([{ code: "plan", path: "rate", message: 'The plan "rate" has no law set.' }]);
  });

  it("gives no law of a measure with no read in a run, and the laws of the other measures", () => {
    const [job, ...rest] = jobsOf(runOf(1), EPYC, 1);
    const records = job!.records.map((record, index) =>
      index === 3 ? { ...record, runs: record.runs.map((run): RunRecord => (run.index === record.runs[1]!.index ? { ...run, measures: { ...run.measures, memory: null } } : run)) } : record,
    );
    const { laws, problems } = lawsOf(FAST_PLAN, [{ ...job!, records }, ...rest], FLOORS, OPTIONS);
    expect(laws.map(({ law }) => law.id)).toEqual(["node-http/rate/epyc-7763/cpu.request"]);
    expect(problems).toEqual([{ code: "read", path: "node-http/rate/epyc-7763/memory", message: `${CASES[3]!.id} run ${BASE.runs[1]!.index}: The run has no read of memory.` }]);
  });

  it("gives no law of a measure with no noise floor, and uses only the floor jobs with no problem", () => {
    const floors = [
      floorOf(runOf(10), EPYC, 0.5, [{ code: "limit", path: "memory.floor", message: "The floor is above its limit." }]),
      { ...floorOf(runOf(11), EPYC, 1), verdict: { check: "floor", values: { "cpu.request.floor": 0.02 }, problems: [] } },
    ];
    const { laws, skipped, problems } = lawsOf(FAST_PLAN, jobsOf(runOf(1), EPYC, 1), floors, OPTIONS);
    expect(laws.map(({ law }) => [law.id, law.noise.floor])).toEqual([["node-http/rate/epyc-7763/cpu.request", 0.02]]);
    expect(problems).toEqual([{ code: "noise", path: "node-http/rate/epyc-7763/memory", message: "No floor job with no problem has a noise floor of memory." }]);
    expect(skipped.map((each) => each.code)).toEqual(["noise"]);
  });

  it("gives no law whose held-out error is at the limit or above it, and the laws of the other measures", () => {
    // In the other half of the loads, the memory is 1000 times as large. No form of one variable tells the value of a load that it did not see.
    const jobs = jobsOf(runOf(1), EPYC, 1).map((job) => ({
      ...job,
      records: job.records.map((record, index) =>
        index % 2 === 0 ? record : { ...record, runs: record.runs.map((run): RunRecord => ({ ...run, measures: { ...run.measures, memory: { ...run.measures["memory"]!, value: run.measures["memory"]!.value * 1000 } } })) },
      ),
    }));
    const { laws, problems } = lawsOf(FAST_PLAN, jobs, FLOORS, OPTIONS);
    expect(laws.map(({ law }) => law.id)).toEqual(["node-http/rate/epyc-7763/cpu.request"]);
    expect(problems.map((each) => [each.code, each.path])).toEqual([["fit", "node-http/rate/epyc-7763/memory"]]);
    expect(problems[0]!.message).toMatch(/^The held-out residuals have a root mean square of [\d.e+]+, and the limit is 1\. /);
    expect(heldOutError(laws[0]!.law)).toBeLessThan(HELD_OUT_LIMIT);
  });

  it("gives no law when two cases differ in a condition", () => {
    const [job, ...rest] = jobsOf(runOf(1), EPYC, 1);
    const small = { ...job!.records[5]!, case: { ...job!.records[5]!.case, instance: { resources: { cpu: { value: 1, unit: "{core}" }, memory: { value: 256, unit: "MiB" } } } } };
    const { laws, problems } = lawsOf(FAST_PLAN, [{ ...job!, records: job!.records.map((record, index) => (index === 5 ? small : record)) }, ...rest], FLOORS, OPTIONS);
    expect(laws).toEqual([]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ code: "case", path: "node-http/rate/epyc-7763" });
    expect(problems[0]!.message).toContain('differs from the case "rate/100" in memory.limit.');
  });

  it("gives the least served share of a case from its largest latency and its duration", () => {
    // Each run of the plan rate lasts 1 s. A largest latency of 3 ms gives 1000 / 1003.
    expect(servedShare(recordOf(0, 1, EPYC))).toBeCloseTo(1000 / 1003, 12);
    expect(servedShare(recordOf(24, 1, EPYC))).toBeCloseTo(1000 / 1060, 12);
    const lost = recordOf(0, 1, EPYC);
    const noRead = { ...lost, runs: lost.runs.map((run): RunRecord => ({ ...run, measures: { ...run.measures, "latency.max": null } })) };
    expect(servedShare(noRead)).toMatchObject({ code: "read", path: `rate/100 run ${BASE.runs[0]!.index}` });
  });

  it("keeps only the points where the subject served the share of the measure, and gives the knee of its rule", () => {
    const { laws, skipped, problems } = lawsOf({ id: "rate", laws: SERVED }, jobsOf(runOf(1), EPYC, 1), FLOORS, OPTIONS);
    expect(problems).toEqual([]);
    expect(skipped).toEqual([]);
    expect(laws).toHaveLength(1);
    const { law, cut, knee } = laws[0]!;
    // The rates 33000 and 36000 of each job are out: 115 of the 125 points stay.
    expect(law.fit.residuals).toHaveLength(115);
    expect(law.variables).toEqual([{ id: "rate", unit: "{request}/s", min: 100, max: 30000, scale: "log" }]);
    expect(law.conditions["served"]).toBe(0.97);
    expect(checkLaw(law)).toEqual([]);
    expect(cut.map((point) => point.case)).toEqual(Array.from({ length: 5 }, () => ["rate/33000", "rate/36000"]).flat());
    expect(cut[0]).toMatchObject({ rule: "served", job: `${runOf(1).url} at 2026-11-20T06:01:00Z`, max: 60, served: expect.closeTo(1000 / 1060, 12) });
    // 0.3 (1 + x / 36000) is 1.5 times its floor, at 100, where x = 18150.
    expect(knee?.floor?.load).toBe(100);
    expect(Math.abs((knee!.knee.value as number) - 18_150) / 18_150).toBeLessThan(0.1);
    expect(knee?.edge.value).toBeNull();
  });

  it("skips a law of a measure with fewer than 40 points where the subject served its share", () => {
    // Above 5000, the subject did not keep up: 7 points of each job stay.
    const { laws, skipped, problems } = lawsOf({ id: "rate", laws: SERVED }, jobsOf(runOf(1), EPYC, 1, 5, 5000), FLOORS, OPTIONS);
    expect([laws, problems]).toEqual([[], []]);
    expect(skipped).toEqual([{ code: "case", path: "node-http/rate/epyc-7763/latency.p50", message: "35 of 125 points are in the range of the measure (served share 0.97). A law needs 40 points or more." }]);
  });

  it("gives the count of arrivals that the tail of a quantile needs", () => {
    expect([tailNeed(10, 0.5), tailNeed(10, 0.9), tailNeed(10, 0.99), tailNeed(1, 0.99)]).toEqual([20, 100, 1000, 100]);
  });

  it("keeps only the points where each run has the arrivals that the tail of the quantile needs", () => {
    const { laws, skipped, problems } = lawsOf({ id: "rate", laws: TAIL }, tailJobs(), FLOORS, OPTIONS);
    expect([problems, skipped]).toEqual([[], []]);
    const { law, cut } = laws[0]!;
    // The served share cuts 33000 and 36000 of each job. The tail cuts 100 and 300 of each job, and 1000 of the first job: one of its runs has 999 arrivals.
    expect(law.fit.residuals).toHaveLength(5 * 21 - 1);
    expect(law.variables[0]).toMatchObject({ min: 1000, max: 30000 });
    expect([law.conditions["served"], law.conditions["tail"]]).toEqual([0.97, 10]);
    expect(checkLaw(law)).toEqual([]);
    const tails = cut.filter((point) => point.rule === "tail");
    const low = [
      ["rate/100", 101, 1000],
      ["rate/300", 303, 1000],
    ];
    expect(tails.map((point) => [point.case, point.count, point.need])).toEqual([...low, ["rate/1000", 999, 1000], ...low, ...low, ...low, ...low]);
    expect(cut.filter((point) => point.rule === "served")).toHaveLength(10);
  });

  it("gives a problem of a read for a point with no count of arrivals, and a skip for too few points in the range", () => {
    const [first, ...rest] = tailJobs();
    const lost = { ...first!, records: first!.records.map((record, index) => (index > 0 ? record : { ...record, runs: record.runs.map((run): RunRecord => ({ ...run, measures: { ...run.measures, planned: null } })) })) };
    expect(lawsOf({ id: "rate", laws: TAIL }, [lost, ...rest], FLOORS, OPTIONS).problems).toEqual([
      { code: "read", path: "node-http/rate/epyc-7763/latency.p99", message: `rate/100 run ${BASE.runs[0]!.index}: The run has no read of planned.` },
    ]);
    // The tail count 200 needs 20 000 arrivals: the rates from 20000 to 30000 stay, 5 of each job.
    const few: LawSet = { ...TAIL, measures: [{ ...TAIL.measures[0]!, tail: 200 }] };
    expect(lawsOf({ id: "rate", laws: few }, tailJobs(), FLOORS, OPTIONS).skipped).toEqual([
      { code: "case", path: "node-http/rate/epyc-7763/latency.p99", message: "25 of 125 points are in the range of the measure (served share 0.97, tail 200). A law needs 40 points or more." },
    ]);
  });

  it("keeps a law with a knee search that cannot apply, and gives the problem of the search", () => {
    const set: LawSet = { ...SERVED, measures: [{ ...SERVED.measures[0]!, knee: { kind: "rise", share: 0 } }] };
    const { laws, problems } = lawsOf({ id: "rate", laws: set }, jobsOf(runOf(1), EPYC, 1), FLOORS, OPTIONS);
    expect(laws.map(({ law, knee }) => [law.id, knee])).toEqual([["node-http/rate/epyc-7763/latency.p50", undefined]]);
    expect(problems).toEqual([
      { code: "knee", path: "node-http/rate/epyc-7763/latency.p50", message: 'rule.share: The share of the rule "rise" is 0. It must be a finite number above 0.' },
    ]);
  });

  it("gives a summary with a row for each law, each problem and each skipped job", () => {
    const result = lawsOf(FAST_PLAN, [...jobsOf(runOf(1), EPYC, 1), jobOf(null, EPYC, 6), jobOf(runOf(2), OTHER, 7)], FLOORS, OPTIONS);
    const summary = lawsSummaryOf("rate", result);
    expect(summary).toContain("| Law | Form | Constants | Held-out error | Points | Noise floor |");
    expect(summary).toContain(escapeMarkdown("node-http/rate/epyc-7763/cpu.request"));
    expect(summary).toContain("The problems:");
    expect(summary).toContain("The jobs and the CPU models that gave no law, and the floor jobs that gave no noise:");
    expect(lawsSummaryOf("rate", { laws: [], skipped: [], problems: [], known: [] })).toContain("The plan gave no law.");
  });

  it("gives the intervals, the range, the values at its ends, the knee and the points out of each law in the summary", () => {
    const summary = lawsSummaryOf("rate", lawsOf({ id: "rate", laws: SERVED }, jobsOf(runOf(1), EPYC, 1), FLOORS, OPTIONS));
    expect(summary).toContain("Each interval holds the share 0.95 of the bootstrap replicates.");
    expect(summary).toContain("| Law | Range | Value at the start | Value at the end | Knee |");
    expect(summary).toContain(escapeMarkdown("100 to 30000 {request}/s"));
    expect(summary).toContain(escapeMarkdown("(rule floor, share 0.5, floor "));
    expect(summary).toContain("The points that a law leaves out, because the subject served a smaller share than the field `served` of the measure:");
    expect(summary).toContain(escapeMarkdown("rate/33000 (latency.max 60 ms, served 0.9434) of "));
    const tails = lawsSummaryOf("rate", lawsOf({ id: "rate", laws: TAIL }, tailJobs(), FLOORS, OPTIONS));
    expect(tails).toContain("The points that a law leaves out, because a run has fewer arrivals than the field `tail` of the measure needs:");
    expect(tails).toContain(escapeMarkdown("rate/100 (101 arrivals, 1000 needed) of "));
  });
});

const AGE = readPlans(fileURLToPath(new URL("../plans/", import.meta.url))).plans.find((each) => each.id === "age")!;

/** This function gives five jobs of the plan age. The memory of the subject rises by `leak` bytes in each second of its age. */
const ageJobs = (leak: number): readonly LawJob[] =>
  Array.from({ length: 5 }, (_, k) => ({
    timed: timedOf("age", runOf(1), EPYC, `2026-11-20T06:0${k}:00Z`),
    records: (AGE.cases as readonly Case[]).map((value, index): CaseRecord => {
      const record = recordFor(value, index, k + 1, EPYC);
      const add = (leak * ageOf(value)) / 1000;
      return { ...record, runs: record.runs.map((run): RunRecord => ({ ...run, measures: { ...run.measures, memory: { value: run.measures.memory!.value + add, unit: "B" } } })) };
    }),
  }));

describe("the laws of the process age", () => {
  const plan = { id: "age", laws: { ...AGE.laws!, measures: AGE.laws!.measures.filter((each) => each.id === "memory").map((each) => ({ ...each, forms: ["linear"] })) } };

  it("read the age at the end of the middle counted run, after the warm-up run", () => {
    const duration = { value: 60, unit: "s" };
    expect([1, 3, 5].map((runs) => ageOf({ duration, runs }))).toEqual([120_000, 180_000, 240_000]);
  });

  it("give one law over the cases of different durations, with the age as its variable and no condition of the duration", () => {
    const { laws, problems } = lawsOf(plan, ageJobs(2000), FLOORS, OPTIONS);
    expect(problems).toEqual([]);
    expect(laws.map(({ law }) => law.id)).toEqual(["node-http/age/epyc-7763/memory"]);
    const { law } = laws[0]!;
    expect(law.variables).toEqual([{ id: AGE_VARIABLE, unit: "s", min: 10, max: 1200, scale: "linear" }]);
    expect(law.conditions).not.toHaveProperty("duration");
    expect(law.conditions["rate"]).toEqual({ value: 100, unit: "{request}/s" });
  });

  it("give a leak with its rate in the summary, and no drift for a memory that stays", () => {
    const leak = lawsSummaryOf("age", lawsOf(plan, ageJobs(2000), FLOORS, OPTIONS));
    expect(leak).toContain("| Law of the age | Drift | Rate |");
    expect(leak).toMatch(/memory \| rise \| (19|20)\d\d/);
    expect(lawsSummaryOf("age", lawsOf(plan, ageJobs(0), FLOORS, OPTIONS))).toMatch(/memory \| none \| /);
    expect(lawsSummaryOf("rate", lawsOf(FAST_PLAN, jobsOf(runOf(1), EPYC, 1), FLOORS, OPTIONS))).not.toContain("Law of the age");
  });
});

/** This function gives five jobs of the plan rate where the measure `memory` has the same value in each run. Its law has a flat column. */
const flatJobs = (): readonly LawJob[] =>
  jobsOf(runOf(1), EPYC, 1).map((job) => ({
    ...job,
    records: job.records.map((record) => ({ ...record, runs: record.runs.map((run): RunRecord => ({ ...run, measures: { ...run.measures, memory: { value: 30_000_000, unit: "B" } } })) })),
  }));

/** This function gives the set `FAST` with the known mark `known` on the measure `memory`. */
const markedPlan = (known: KnownMark): { readonly id: string; readonly laws: LawSet } => ({
  id: "rate",
  laws: { ...FAST, measures: FAST.measures.map((measure) => (measure.id === "memory" ? { ...measure, known } : measure)) },
});

const MARK: KnownMark = { item: "CAP-57", code: "flat" };
const MEMORY = "node-http/rate/epyc-7763/memory";

describe("the known mark of a measure", () => {
  it("gives the flat column of a measure with no mark as a problem", () => {
    const { laws, problems, known } = lawsOf(FAST_PLAN, flatJobs(), FLOORS, OPTIONS);
    expect(laws.map(({ law }) => law.id)).toEqual(["node-http/rate/epyc-7763/cpu.request"]);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.every((problem) => problem.code === "law" && problem.check === "flat" && problem.path === MEMORY)).toBe(true);
    expect(known).toEqual([]);
  });

  it("gives a known problem as known, with its item, and not as a problem", () => {
    const result = lawsOf(markedPlan(MARK), flatJobs(), FLOORS, OPTIONS);
    expect(result.problems).toEqual([]);
    expect(result.laws.map(({ law }) => law.id)).toEqual(["node-http/rate/epyc-7763/cpu.request"]);
    expect(result.known.length).toBeGreaterThan(0);
    for (const each of result.known) expect(each).toMatchObject({ code: "law", check: "flat", path: MEMORY, item: "CAP-57" });
    const summary = lawsSummaryOf("rate", result);
    expect(summary).toContain("The known problems, each with the item of the roadmap that removes it. They do not fail the fit:");
    expect(summary).toContain(escapeMarkdown("thus its interval has a width of 0. A shape at the edge of its search in each fit gives this. (known until CAP-57)"));
  });

  it("gives each other problem of a measure with a mark as a problem", () => {
    const [job, ...rest] = flatJobs();
    const records = job!.records.map((record, index) =>
      index === 3 ? { ...record, runs: record.runs.map((run): RunRecord => (run.index === record.runs[1]!.index ? { ...run, measures: { ...run.measures, memory: null } } : run)) } : record,
    );
    const { problems, known } = lawsOf(markedPlan(MARK), [{ ...job!, records }, ...rest], FLOORS, OPTIONS);
    expect(problems).toEqual([{ code: "read", path: MEMORY, message: `${CASES[3]!.id} run ${BASE.runs[1]!.index}: The run has no read of memory.` }]);
    expect(known).toEqual([]);
  });

  it("gives a problem when the fit of a measure with a mark gives a law, because the item must remove the mark", () => {
    const { laws, problems, known } = lawsOf(markedPlan(MARK), jobsOf(runOf(1), EPYC, 1), FLOORS, OPTIONS);
    expect(laws.map(({ law }) => law.id)).toEqual(["node-http/rate/epyc-7763/cpu.request", MEMORY]);
    expect(problems).toEqual([
      { code: "known", path: MEMORY, message: 'The plan marks the problem "flat" of the measure as known until CAP-57, but the fit gave a law. Remove the mark.' },
    ]);
    expect(known).toEqual([]);
  });

  it("gives no read of a mark on a CPU model with too few jobs", () => {
    const { problems, known, skipped } = lawsOf(markedPlan(MARK), flatJobs().slice(0, 4), FLOORS, OPTIONS);
    expect([problems, known]).toEqual([[], []]);
    expect(skipped.map((each) => each.path)).toEqual(["node-http/rate/epyc-7763"]);
  });
});

describe("the law set of a plan", () => {
  it("finds no problem in the law set of the plan rate", () => {
    expect(RATE.laws?.measures.map((measure) => measure.id)).toEqual(["cpu.request", "memory", "memory.high", "latency.p50", "latency.p90", "latency.p99"]);
    expect(lawSetProblems(RATE.laws, RATE.cases)).toEqual([]);
  });

  it("gives a problem for each part that is not correct", () => {
    const bad = {
      class: "Rate",
      variable: { id: "Rate", unit: "requests", scale: "square" },
      measures: [
        { id: "lag.max", title: "", residual: "square", forms: ["hinge", "hinge", "spline"] },
        { id: "memory", title: "The memory", residual: "absolute", forms: [] },
        { id: "memory", title: "The memory", residual: "absolute" },
        3,
      ],
      conditions: { "cpu.model": "AMD", Node: "26", "memory.limit": { value: 1, unit: "parsecs" } },
    };
    expect(lawSetProblems(bad, RATE.cases).map((each) => each.path)).toEqual([
      "laws.class",
      "laws.variable.id",
      "laws.variable.unit",
      "laws.variable.scale",
      "laws.measures[0].id",
      "laws.measures[0].title",
      "laws.measures[0].residual",
      "laws.measures[0].forms[1]",
      "laws.measures[0].forms[2]",
      "laws.measures[1].forms",
      "laws.measures[2].id",
      "laws.measures[3]",
      "laws.conditions.cpu.model",
      "laws.conditions.Node",
      "laws.conditions.memory.limit",
      "laws.conditions.memory.limit",
    ]);
    const shares = {
      ...SET,
      measures: [
        { ...SERVED.measures[0]!, served: 1, tail: 2.5 },
        { ...SET.measures[0]!, served: "0.97", tail: 10, knee: { kind: "peak" } },
        { ...SET.measures[1]!, knee: { kind: "floor" } },
      ],
    };
    const found = lawSetProblems(shares, RATE.cases);
    expect(found.map((each) => each.path)).toEqual([
      "laws.measures[0].served",
      "laws.measures[0].tail",
      "laws.measures[1].served",
      "laws.measures[1].tail",
      "laws.measures[1].knee.kind",
      "laws.measures[2].knee.share",
    ]);
    expect(found[1]!.message).toBe("The tail count is not a whole number above 0.");
    expect(found[3]!.message).toBe('The measure "cpu.request" is not a quantile. Only latency.p50, latency.p90, latency.p99 have a tail.');
    const marks = {
      ...SET,
      measures: [
        { ...SET.measures[0]!, known: "CAP-57" },
        { ...SET.measures[1]!, known: { item: "cap 57", code: "replicates" } },
        { ...SERVED.measures[0]!, known: { code: "flat" } },
      ],
    };
    expect(lawSetProblems(marks, RATE.cases)).toEqual([
      { code: "laws", path: "laws.measures[0].known", message: "The known mark is not a record." },
      { code: "laws", path: "laws.measures[1].known.item", message: 'The item is not the id of an item of the roadmap, for example "CAP-57".' },
      { code: "laws", path: "laws.measures[1].known.code", message: "The code is not one of flat." },
      { code: "laws", path: "laws.measures[2].known.item", message: 'The item is not the id of an item of the roadmap, for example "CAP-57".' },
    ]);
    expect(lawSetProblems([], RATE.cases)).toEqual([{ code: "laws", path: "laws", message: "The law set is not a record." }]);
    expect(lawSetProblems({ ...SET, measures: [] }, RATE.cases).map((each) => each.path)).toEqual(["laws.measures"]);
  });

  it("gives a problem for a case with another class, with no amount of the variable, or a start case", () => {
    const [first, second] = CASES;
    const other: Case = { ...first!, demand: { ...first!.demand, classes: [{ ...first!.demand.classes[0]!, id: "other" }] } };
    const sized = lawSetProblems({ ...SET, variable: { id: "size", unit: "B", scale: "linear" } }, [second!]);
    expect(lawSetProblems(SET, [other, second!]).map((each) => each.path)).toEqual(["cases[0].demand.classes"]);
    expect(sized).toEqual([{ code: "laws", path: "cases[0].demand", message: 'The demand gives no amount for the variable "size" of the law "rate/300".' }]);
    const start = readPlans(fileURLToPath(new URL("../plans/", import.meta.url))).plans.flatMap((plan) => plan.cases).find(isStartCase);
    expect(start).toBeDefined();
    expect(lawSetProblems(SET, [start!]).map((each) => each.path)).toEqual(["cases[0]"]);
  });
});

const COMMAND = fileURLToPath(new URL("./laws.main.ts", import.meta.url));

/** This function writes the folder of one job, as the artifact of a timed run holds it. */
const writeJob = (folder: string, name: string, timed: Timed, records: readonly CaseRecord[]): void => {
  mkdirSync(join(folder, name));
  records.forEach((record, index) => writeFileSync(join(folder, name, `record-${index}.json`), JSON.stringify(record)));
  const files = records.map((record, index) => ({ case: record.case.id, record: `record-${index}.json`, result: `result-${index}.json` }));
  writeFileSync(join(folder, name, "timed.json"), JSON.stringify({ ...timed, files }));
};

describe("the laws of an overhead", () => {
  const PLAN_OVERHEAD = { id: "overhead", laws: OVERHEAD_SET };
  const MODEL = "epyc-7763";

  it("finds no problem in the law set of the plan overhead", () => {
    expect(OVERHEAD.laws?.base).toBe("bare");
    expect(lawSetProblems(OVERHEAD.laws, OVERHEAD.cases)).toEqual([]);
  });

  it("gives one law of each measure for the service side: its value less the value of the bare side in each pair of each job", () => {
    const result = lawsOf(PLAN_OVERHEAD, overheadJobsOf(EPYC), FLOORS, OPTIONS);
    expect(result.problems).toEqual([]);
    expect(result.laws.map(({ law }) => law.id)).toEqual(["cpu.request", "memory", "memory.high"].map((id) => `node-http-service/overhead/${MODEL}/${id}.overhead`));
    for (const { law } of result.laws) {
      expect(checkLaw(law)).toEqual([]);
      expect(law.subject).toBe("node-http-service");
      expect(law.measure.id.endsWith(OVERHEAD_SUFFIX)).toBe(true);
      expect(law.conditions).toMatchObject({ base: "node-http", class: "rate", "cpu.model": EPYC });
      expect(law.title).toContain(": the overhead over node-http, on the CPU");
      expect(law.fit.residuals).toHaveLength(50);
      expect(law.points).toHaveLength(50);
      expect(law.variables[0]).toMatchObject({ id: "rate", min: 100, max: 8000 });
    }
    const [cpu, memory] = result.laws;
    expect(cpu?.law.form.id).toBe("linear");
    expect(cpu?.law.constants.map((each) => each.value)).toEqual([expect.closeTo(0.05, 2), expect.closeTo(0.000_002, 6)]);
    expect(memory?.law.constants[0]?.value).toBeCloseTo(2_000_000, -5);
    const summary = lawsSummaryOf("overhead", result);
    const row = (...cells: readonly string[]): string => `| ${cells.map((cell) => escapeMarkdown(cell)).join(" | ")} |`;
    expect(summary).toContain("| Overhead law | Base | At the start | At the end |");
    expect(summary).toContain(row(`node-http-service/overhead/${MODEL}/cpu.request.overhead`, "node-http", "an overhead", "an overhead"));
    expect(summary).toContain(row(`node-http-service/overhead/${MODEL}/memory.high.overhead`, "node-http", "0 is in the interval", "0 is in the interval"));
  });

  it("keeps the digest of the files of each side, and refuses two versions of the base side", () => {
    const versionOf = (bare: (job: number) => string): readonly LawJob[] =>
      overheadJobsOf(EPYC).map((job, index) => ({ ...job, records: job.records.map((record) => ({ ...(record as CaseRecord), files: record.case.id.endsWith("/bare") ? bare(index) : "s".repeat(64) })) }));
    const { laws, problems } = lawsOf(PLAN_OVERHEAD, versionOf(() => "b".repeat(64)), FLOORS, OPTIONS);
    expect(problems).toEqual([]);
    expect(laws).toHaveLength(3);
    for (const { law } of laws) expect(law.conditions).toMatchObject({ base: "node-http", "base.files": "b".repeat(64), "subject.files": "s".repeat(64) });
    const mixed = lawsOf(PLAN_OVERHEAD, versionOf((job) => (job === 4 ? "c" : "b").repeat(64)), FLOORS, OPTIONS);
    expect(mixed.laws).toEqual([]);
    expect(mixed.problems.length).toBeGreaterThan(0);
    expect(mixed.problems.every((each) => each.message.endsWith("in base.files."))).toBe(true);
  });

  it("gives a problem for a side with no base record in its job, and for the two sides of a pair with different loads", () => {
    const lonely = overheadJobsOf(EPYC).map((job, index) => (index === 0 ? { ...job, records: job.records.filter((record) => record.case.id !== "overhead/100/bare") } : job));
    const alone = lawsOf(PLAN_OVERHEAD, lonely, FLOORS, OPTIONS);
    expect(alone.laws).toEqual([]);
    expect(alone.problems.map((each) => each.message)).toEqual([expect.stringContaining('"overhead/100/service" of https://github.com/mark1russell7/capacity/actions/runs/40')]);
    expect(alone.problems[0]?.message).toContain('has no record of its base side "overhead/100/bare"');
    const longer = (record: CaseRecord): CaseRecord => ({ ...record, case: { ...record.case, duration: { value: 2, unit: "s" } } });
    const apart = overheadJobsOf(EPYC).map((job, index) =>
      index === 0 ? { ...job, records: job.records.map((record) => (record.case.id === "overhead/500/bare" ? longer(record) : record)) } : job,
    );
    const problems = lawsOf(PLAN_OVERHEAD, apart, FLOORS, OPTIONS).problems;
    expect(problems.map((each) => each.message)).toEqual([expect.stringContaining('"overhead/500/service" and "overhead/500/bare"')]);
    expect(problems[0]?.message).toContain("differ in duration. The two sides of a pair have one load.");
  });

  it("gives a problem for a base that is not a name, a case that is not a side of a pair, a pair with no base or no other side, and a condition base", () => {
    const cases = OVERHEAD.cases as readonly Case[];
    const paths = (set: unknown, list: readonly Case[] = cases): readonly string[] => lawSetProblems(set, list).map((each) => each.path);
    expect(paths({ ...OVERHEAD_SET, base: "Bare" })).toEqual(["laws.base"]);
    expect(paths({ ...OVERHEAD_SET, conditions: { base: "node-http" } })).toEqual(["laws.conditions.base"]);
    expect(paths(OVERHEAD_SET, [...cases, { ...cases[0]!, id: "bare" }])).toEqual([`cases[${cases.length}].id`]);
    expect(paths(OVERHEAD_SET, cases.filter((value) => value.id !== "overhead/100/bare"))).toEqual(["laws.base"]);
    expect(paths(OVERHEAD_SET, cases.filter((value) => value.id !== "overhead/100/service"))).toEqual(["laws.base"]);
    expect(lawSetProblems(OVERHEAD_SET, cases.filter((value) => value.id !== "overhead/100/service"))[0]?.message).toContain("has only the base side");
  });
});

describe("the command of the laws", () => {
  // The plan rate has 39 forms of 6 laws, and each of its fits has a bootstrap.
  // Thus the test fits 40 points, the least count of a law: the 8 lowest rates of 5 jobs, the least count of jobs.
  it("writes a correct law file of each measure of the plan rate from the folders of the jobs, and exits 0", () => {
    const folder = mkdtempSync(join(tmpdir(), "capacity-laws-"));
    try {
      jobsOf(runOf(1), EPYC, 1).forEach((job, index) => writeJob(folder, `lab-rate-${index + 1}-1`, job.timed, job.records.slice(0, 8)));
      writeJob(folder, "lab-floor-1-1", FLOORS[0]!, []);
      const idle = idleJobAt(EPYC, runOf(1));
      writeJob(folder, "lab-idle-1-1", idle.timed, idle.records);
      [0.1, 0.12, 0.2, 0.15, 0.11].forEach((floor, k) =>
        writeJob(folder, `lab-floor-gc-${k + 1}-1`, timedOf("floor-gc", runOf(k + 30), EPYC, `2026-12-22T05:0${k}:00Z`, { check: "floor-gc", values: { "gc.share.floor": floor }, problems: [] }), []),
      );
      const out = join(folder, "out");
      const before = join(folder, "before");
      const OLD = { ...runOf(0), date: "2026-11-01T06:00:00Z" };
      const [old] = lawsOf(FAST_PLAN, jobsOf(OLD, EPYC, 1), FLOORS, OPTIONS).laws;
      for (const measure of RATE.laws!.measures) {
        const id = `node-http/rate/epyc-7763/${measure.id}`;
        const law = { ...old!.law, id, measure: { id: measure.id, unit: recordOf(0, 1, EPYC).runs[0]!.measures[measure.id]!.unit }, conditions: { ...old!.law.conditions, node: "v24.0.0" } };
        mkdirSync(join(before, "node-http", "rate", "epyc-7763"), { recursive: true });
        writeFileSync(join(before, `${id}.law.json`), JSON.stringify(law));
      }
      const result = spawnSync(process.execPath, [COMMAND, "fit", "--records", folder, "--out", out, "--runs", "40", "--before", before], { encoding: "utf8" });
      expect(result.stderr).toBe("");
      expect(result.stdout).not.toContain("The problems:");
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("### The laws of the plan rate");
      expect(result.stdout).toMatch(/\| `gc\.share` \| 5 \|.*\| 0\.1 to 0\.2 \| 0\.3 \|/);
      // the summary checks each new law against a held-out job, and the 5 jobs of this test are too few for a read
      const heldOut = result.stdout.split("### The laws against a job that they did not see")[1] ?? "";
      expect(heldOut.match(/^\| node.*no read/gm)).toHaveLength(RATE.laws!.measures.length);
      const files = readdirSync(join(out, "node-http", "rate", "epyc-7763")).sort();
      expect(files).toEqual(RATE.laws!.measures.map((measure) => `${measure.id}.law.json`).sort());
      for (const name of files) {
        const law = readLaw(JSON.parse(readFileSync(join(out, "node-http", "rate", "epyc-7763", name), "utf8")));
        expect(law.tag).toBe("ok");
        // the history has the one run of the jobs, and the run of the older file
        const [older, own] = law.tag === "ok" ? (law.value.history ?? []) : [];
        expect(own).toMatchObject({ run: runOf(1), form: law.tag === "ok" ? law.value.form.id : "", points: 40 });
        expect(older).toMatchObject({ run: { url: OLD.url }, conditions: { node: "v24.0.0" } });
        // a measure with an idle part is net, and its law keeps the idle base of the job of the plan idle
        const net = NET_MEASURES.some((measure) => name === `${measure}.law.json`);
        expect(law.tag === "ok" ? [law.value.conditions["idle"], law.value.idle === undefined] : name).toEqual(net ? ["net", false] : [undefined, true]);
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }, 60_000);

  it("exits 0 for a known problem, and writes no law of its measure", () => {
    const folder = mkdtempSync(join(tmpdir(), "capacity-laws-"));
    try {
      mkdirSync(join(folder, "records"));
      // the median of the jobs has one value in each run, and the plan marks that flat column
      const plansFolder = join(folder, "plans");
      cpSync(fileURLToPath(new URL("../plans/", import.meta.url)), plansFolder, { recursive: true });
      const marked = { ...RATE, laws: { ...RATE.laws!, measures: RATE.laws!.measures.filter((each) => each.id === "cpu.request" || each.id === "latency.p50").map((each) => (each.id === "latency.p50" ? { ...each, known: MARK } : each)) } };
      writeFileSync(join(plansFolder, "rate.json"), JSON.stringify(marked));
      const flat = (record: CaseRecord): CaseRecord => ({ ...record, runs: record.runs.map((run): RunRecord => ({ ...run, measures: { ...run.measures, "latency.p50": { value: 0.3, unit: "ms" } } })) });
      jobsOf(runOf(1), EPYC, 1).forEach((job, index) => writeJob(join(folder, "records"), `lab-rate-${index + 1}-1`, job.timed, job.records.slice(0, 8).map(flat)));
      writeJob(join(folder, "records"), "lab-floor-1-1", FLOORS[0]!, []);
      const idle = idleJobAt(EPYC, runOf(1));
      writeJob(join(folder, "records"), "lab-idle-1-1", idle.timed, idle.records);
      const out = join(folder, "out");
      const result = spawnSync(process.execPath, [COMMAND, "fit", "--records", join(folder, "records"), "--out", out, "--runs", "40", "--before", join(folder, "none"), "--plans", plansFolder], { encoding: "utf8" });
      expect([result.status, result.stderr]).toEqual([0, ""]);
      expect(result.stdout).not.toContain("The problems:");
      expect(result.stdout).toContain(escapeMarkdown("(known until CAP-57)"));
      expect(readdirSync(join(out, "node-http", "rate", "epyc-7763"))).toEqual(["cpu.request.law.json"]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }, 60_000);

  it("gives the exit code 1 for records with no job of a plan with a law set", () => {
    const folder = mkdtempSync(join(tmpdir(), "capacity-laws-"));
    try {
      writeJob(folder, "lab-floor-1-1", FLOORS[0]!, []);
      const result = spawnSync(process.execPath, [COMMAND, "fit", "--records", folder, "--out", join(folder, "out")], { encoding: "utf8" });
      expect(result.status).toBe(1);
      expect(result.stdout).toBe("No job of the 1 jobs of the records is a job of a plan with a law set or a start law set.\n");
      const usage = spawnSync(process.execPath, [COMMAND, "fit", "--out", folder], { encoding: "utf8" });
      expect(usage.status).toBe(1);
      expect(usage.stderr).toContain("The command needs --records and --out.");
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("the command history", () => {
  it("adds the history to the law files with points one time, and changes no other field", () => {
    const folder = mkdtempSync(join(tmpdir(), "capacity-laws-"));
    try {
      const law = lawsOf(FAST_PLAN, jobsOf(runOf(1), EPYC, 1), FLOORS, OPTIONS).laws[0]!.law;
      const { points: _, ...old } = law;
      const file = join(folder, "cpu.law.json");
      writeFileSync(file, JSON.stringify(law));
      writeFileSync(join(folder, "old.law.json"), JSON.stringify(old));
      const first = spawnSync(process.execPath, [COMMAND, "history", "--laws", folder], { encoding: "utf8" });
      expect([first.stderr, first.stdout]).toEqual(["", "1 law files got their history.\n"]);
      const { history, ...rest } = JSON.parse(readFileSync(file, "utf8")) as Law;
      expect(rest).toEqual(law);
      expect(history).toHaveLength(1);
      expect(history?.[0]?.constants).toEqual(law.constants.map((constant) => ({ id: constant.id, value: expect.closeTo(constant.value, 9) })));
      expect(JSON.parse(readFileSync(join(folder, "old.law.json"), "utf8"))).toEqual(old);
      expect(spawnSync(process.execPath, [COMMAND, "history", "--laws", folder], { encoding: "utf8" }).stdout).toBe("0 law files got their history.\n");
      expect(spawnSync(process.execPath, [COMMAND, "history"], { encoding: "utf8" }).stderr).toContain("The command needs --laws.");
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("the laws net of the idle base", () => {
  const JOBS = jobsOf(runOf(1), EPYC, 1);
  const IDLE = [idleBaseAt(EPYC)];
  const record = JOBS[0]!.records[0]!;
  const job = "a job";

  it("gives the value of a measure less the idle part of its record, and the gross value with no net mark", () => {
    const run = (index: number) => record.runs[index]!.measures;
    const nets = record.runs.map((_, index) => run(index)["cpu.request"]!.value - (0.01 * run(index).elapsed!.value * 1000) / run(index).answered!.value);
    expect(netValueOf({ id: "cpu.request", net: true }, record, job, IDLE)).toBeCloseTo([...nets].sort((a, b) => a - b)[1]!, 12);
    const memory = netValueOf({ id: "memory" }, record, job) as number;
    // the net memory leaves out the page cache of the run and the own memory of the idle base
    expect(netValueOf({ id: "memory", net: true }, record, job, IDLE)).toBeCloseTo(memory - PAGE_CACHE - 1_000_000, 6);
    expect(netValueOf({ id: "memory.high", net: true }, record, job, IDLE)).toBeCloseTo((netValueOf({ id: "memory.high" }, record, job) as number) - PAGE_CACHE - 2_000_000, 6);
  });

  it("gives a problem for a record with no idle base: another CPU model, another subject or no base", () => {
    for (const bases of [[], [idleBaseAt(XEON)], [idleBaseAt(EPYC, "node-http-service")]]) {
      expect(netValueOf({ id: "memory", net: true }, record, job, bases)).toEqual({
        code: "read",
        path: record.case.id,
        message: `The record has no idle base: no idle record of the subject node-http with its load in the job a job and the CPU model ${EPYC}.`,
      });
    }
  });

  it("fits each law to the net values, with the condition idle and a title that tells it", () => {
    const gross = lawsOf(FAST_PLAN, JOBS, FLOORS, OPTIONS);
    const net = lawsOf(NET_PLAN, JOBS, FLOORS, { ...OPTIONS, idle: IDLE });
    expect(net.problems).toEqual([]);
    expect(net.laws.map(({ law }) => law.id)).toEqual(gross.laws.map(({ law }) => law.id));
    for (const { law } of net.laws) {
      expect(law.conditions["idle"]).toBe("net");
      expect(law.title).toContain(", net of the idle base, on the CPU");
      expect(checkLaw(law)).toEqual([]);
    }
    const [cpu, memory] = net.laws.map(({ law }) => law);
    const [grossCpu, grossMemory] = gross.laws.map(({ law }) => law);
    // each net point is below its gross point by the idle part: about 0.103 ms of CPU time, and 1 MB of memory with the page cache of 1.4 MB
    const values = (law: typeof cpu) => (law?.points ?? []).map((point) => point.value);
    values(cpu).forEach((value, index) => expect(values(grossCpu)[index]! - value).toBeCloseTo(0.103, 2));
    values(memory).forEach((value, index) => expect(values(grossMemory)[index]! - value).toBeCloseTo(PAGE_CACHE + 1_000_000, -1));
  });

  it("keeps in each law the idle base of its fit: one base of the subject, the load and the CPU model", () => {
    const net = lawsOf(NET_PLAN, JOBS, FLOORS, { ...OPTIONS, idle: IDLE });
    expect(net.laws).toHaveLength(2);
    for (const { law } of net.laws) {
      expect(law.idle).toEqual({ load: loadOf(CASES[0]!), cpu: EPYC, bases: 1, runs: 3, measures: IDLE[0]!.measures });
      expect(readLaw(JSON.parse(JSON.stringify(law)))).toEqual({ tag: "ok", value: law });
    }
    expect(lawsOf(FAST_PLAN, JOBS, FLOORS, OPTIONS).laws.map(({ law }) => law.idle)).toEqual([undefined, undefined]);
  });

  it("keeps the median of each idle measure over the bases of the CPU model, and leaves out another model and another subject", () => {
    /** This function gives the idle base of the fixtures, `scale` times the CPU and the memory, in the job `job`. */
    const scaled = (job: string, cpu: string, scale: number, subject = "node-http"): JobIdleBase => {
      const base = idleBaseAt(cpu, subject);
      const measures = Object.fromEntries(Object.entries(base.measures).map(([name, amount]) => [name, { ...amount, value: amount.value * scale }]));
      return { ...base, job, measures: measures as JobIdleBase["measures"] };
    };
    const bases = [scaled("i1", EPYC, 0.5), scaled("i2", EPYC, 1), scaled("i3", EPYC, 2), scaled("i4", XEON, 100), scaled("i5", EPYC, 100, "node-http-service")];
    const net = lawsOf(NET_PLAN, JOBS, FLOORS, { ...OPTIONS, idle: bases });
    expect(net.problems).toEqual([]);
    for (const { law } of net.laws) {
      expect(law.idle).toMatchObject({ cpu: EPYC, bases: 3, runs: 9 });
      expect(law.idle?.measures).toEqual(bases[1]!.measures);
    }
  });

  it("gives a problem for the idle base of a law with two loads or with no base", () => {
    const pooled: CaseRecord = { ...record, case: { ...record.case, connections: { mode: "pool", size: 8 } } };
    expect(lawIdleOf("a law", "node-http", EPYC, [record, pooled], IDLE)).toEqual({ code: "read", path: "a law", message: "The points of the law have 2 loads. The idle base of a law needs one load." });
    expect(lawIdleOf("a law", "node-http", EPYC, [record], [idleBaseAt(XEON), idleBaseAt(EPYC, "node-http-service")])).toMatchObject({ code: "read", path: "a law" });
    expect(lawIdleOf("a law", "node-http", OTHER, [record], [idleBaseAt(OTHER)])).toMatchObject({ code: "read", path: "a law" });
    // a base from a cell with a prober does not go to records with none
    const quiet = { ...record, prober: false as const };
    expect(lawIdleOf("a law", "node-http", EPYC, [quiet], [idleBaseAt(EPYC)])).toMatchObject({ code: "read", path: "a law" });
    expect(lawIdleOf("a law", "node-http", EPYC, [quiet], [idleBaseAt(EPYC), { ...idleBaseAt(EPYC), prober: false }])).toMatchObject({ bases: 1 });
  });

  it("gives a problem of each law with no idle base, and no law", () => {
    const result = lawsOf(NET_PLAN, JOBS, FLOORS, OPTIONS);
    expect(result.laws).toEqual([]);
    expect(new Set(result.problems.map((each) => each.code))).toEqual(new Set(["read"]));
    expect(result.problems[0]?.message).toContain("The record has no idle base");
  });

  it("refuses a net mark that is not true, and a net mark on a measure with no idle part", () => {
    expect(NET_MEASURES).toEqual(["cpu.request", "memory", "memory.high"]);
    const set = (measure: Record<string, unknown>) => ({ ...SET, measures: [{ ...SET.measures[0], ...measure }] });
    const messages = (measure: Record<string, unknown>) => lawSetProblems(set(measure), CASES).map((each) => `${each.path}: ${each.message}`);
    expect(messages({ net: true })).toEqual([]);
    expect(messages({ net: false })).toEqual(["laws.measures[0].net: The net mark is not true."]);
    expect(messages({ id: "latency.p50", net: true })).toEqual(['laws.measures[0].net: The measure "latency.p50" has no idle part. Only cpu.request, memory, memory.high take the net mark.']);
  });
});

describe("the prediction of a knee in a law set", () => {
  it("is an interval with its reason, on a measure with a knee rule", () => {
    const messages = (measure: Record<string, unknown>) => lawSetProblems({ ...SET, measures: [{ ...SET.measures[0], ...measure }] }, CASES).map((each) => `${each.path}: ${each.message}`);
    const knee = { kind: "floor", share: 1 };
    expect(messages({ knee, prediction: { low: 1, high: 2, why: "a reason" } })).toEqual([]);
    expect(messages({ knee: undefined, prediction: { low: 1, high: 2, why: "a reason" } })).toEqual(["laws.measures[0].prediction: A prediction needs the knee rule of its measure in the field knee."]);
    expect(messages({ knee, prediction: { low: 2, high: 1, why: " " } })).toEqual([
      "laws.measures[0].prediction: The prediction is not an interval of two numbers above 0, the low end first.",
      "laws.measures[0].prediction: The prediction has no reason in the field why.",
    ]);
  });
});

describe("the laws of the garbage collector", () => {
  const HEAP = readPlans(fileURLToPath(new URL("../plans/", import.meta.url))).plans.find((each) => each.id === "gc-heap")!;
  const MIB = 1024 * 1024;
  // the true law of the fixtures: 2 % of the time, and 0.01 % more for each MiB of live heap
  const shareOf = (heap: number): number => 2 + (0.01 * heap) / MIB;
  const jobs: readonly LawJob[] = Array.from({ length: 5 }, (_, k) => ({
    timed: timedOf("gc-heap", runOf(1), EPYC, `2026-12-22T06:0${k}:00Z`),
    records: (HEAP.cases as readonly Case[]).map((value, index) => {
      const record = recordFor(value, index, k + 1, EPYC);
      const heap = caseLevel(value, "heap");
      return { ...record, runs: record.runs.map((run, r): RunRecord => ({ ...run, measures: { ...run.measures, "gc.share": { value: shareOf(heap) + 0.01 * wave(index, k, r), unit: "%" } } })) };
    }),
  }));
  const plan = { id: "gc-heap", laws: { ...HEAP.laws!, measures: HEAP.laws!.measures.filter((each) => each.id === "gc.share").map((each) => ({ ...each, forms: FAST_FORMS })) } };
  const gcFloor: Timed = { ...timedOf("floor-gc", runOf(20), EPYC, "2026-12-22T05:00:00Z"), verdict: { check: "floor-gc", values: { "gc.share.floor": 0.04 }, problems: [] } };

  it("gives the law of the share of time in garbage collection over the live heap, with the noise of the plan floor-gc", () => {
    const { laws, problems } = lawsOf(plan, jobs, [...FLOORS, gcFloor], OPTIONS);
    expect(problems).toEqual([]);
    expect(laws.map(({ law }) => law.id)).toEqual(["node-http-gc/gc-heap/epyc-7763/gc.share"]);
    const [{ law }] = laws as readonly [(typeof laws)[number]];
    expect(checkLaw(law)).toEqual([]);
    expect(law.measure).toEqual({ id: "gc.share", unit: "%" });
    expect(law.form.id).toBe("linear");
    expect(law.noise).toEqual({ floor: 0.04, cpu: EPYC, runs: [runOf(20)] });
    expect(law.variables).toEqual([{ id: "heap", unit: "B", min: 8 * MIB, max: 232 * MIB, scale: "linear" }]);
  });

  it("tells if the runs refute the prediction of the knee that the plan holds", () => {
    const prediction = HEAP.laws!.measures[0]!.prediction!;
    // the line of the fixtures goes from 2.08 % to 4.32 %: it is two times its floor at 216 MiB, below the prediction
    const { laws, problems } = lawsOf(plan, jobs, [...FLOORS, gcFloor], OPTIONS);
    expect(problems).toEqual([]);
    expect(laws[0]!.prediction).toEqual(prediction);
    const { knee } = laws[0]!;
    expect(knee!.knee.value! / MIB).toBeCloseTo(216, 0);
    expect(readPrediction(prediction, knee!).refuted).toBe(true);
    const plain = (each: Laws): string => lawsSummaryOf("gc-heap", each).replaceAll("\\", "");
    expect(plain({ laws, skipped: [], problems, known: [] })).toMatch(/\| \[247463936, 260046848\] B \|.*\| refuted \|/);
    // a share that stays at its floor has no knee, and the prediction past the last case holds
    const flat = jobs.map((job, k) => ({
      ...job,
      records: job.records.map((record, index) => ({ ...record, runs: record.runs.map((run, r): RunRecord => ({ ...run, measures: { ...run.measures, "gc.share": { value: 2 + 0.01 * wave(index, k, r), unit: "%" } } })) })),
    }));
    const still = lawsOf(plan, flat, [...FLOORS, gcFloor], OPTIONS);
    const text = plain(still);
    expect(text).toContain("| no knee to 243269632 B | not refuted |");
    expect(text).toContain("no knee in the range");
  });

  it("gives no law with only the plan floor, because that plan has no noise of the collector", () => {
    const { laws, problems } = lawsOf(plan, jobs, FLOORS, OPTIONS);
    expect(laws).toEqual([]);
    expect(problems).toEqual([{ code: "noise", path: "node-http-gc/gc-heap/epyc-7763/gc.share", message: "No floor job with no problem has a noise floor of gc.share." }]);
  });
});
