import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Law } from "@mark1russell7/capacity";
import { quantity } from "@mark1russell7/quantity";
import { readGateRecord } from "@mark1russell7/rigor-bench";
import { describe, expect, it } from "vitest";
import { readLaws } from "./jobs.ts";
import { EPYC, OTHER, runOf, timedOf } from "./law-fixtures.ts";
import type { LawJob } from "./manifest.ts";
import { readPlans, withArmCommit, type Plan } from "./plan.ts";
import { COMMAND_TIME } from "./start-fixtures.ts";
import { startLawGateOf, startLawGateProblems } from "./start-law-gate.ts";
import { START_MEASURES, START_RECORD_FORMAT, type StartMeasure, type StartReading, type StartRecord } from "./start-measure.ts";
import { isStartCase, type StartCase } from "./start.ts";

// The jobs of the tests come from the points of the law files: each CI job of a law gives one start record again, with its
// real readings and its real noise. Thus a job of the tests is a job of the app, and only the commit of its arm is new.

const LAWS = readLaws(fileURLToPath(new URL("../../capacity/laws/", import.meta.url)));
const PLANS = readPlans(fileURLToPath(new URL("../plans/", import.meta.url))).plans;
const HEAD = "9".repeat(40);
const IDS = ["alerts-start-persons", "alerts-start-feeds"] as const;

const planOf = (id: string): Plan => PLANS.find((each) => each.id === id)!;
const lawsOf = (id: string): readonly Law[] => LAWS.filter((law) => law.id.startsWith(`${law.subject}/${id}/`));

/** This function changes one value of a reading, for example to add a cost to the app. */
type Change = (value: number, measure: StartMeasure, x: number, job: number) => number;

/** This function gives the jobs of the laws of a plan again, at the commit `commit`. */
const jobsOf = (id: string, change: Change = (value) => value, { commit = HEAD, cpu }: { readonly commit?: string; readonly cpu?: string } = {}): LawJob[] => {
  const plan = withArmCommit(planOf(id), { arm: "main", commit });
  const value = plan.cases.find(isStartCase) as StartCase;
  const set = plan.startLaws!;
  const laws = lawsOf(id);
  const names = [...new Set(laws[0]!.points!.map((point) => point.job!))].sort();
  return names.map((name, job): LawJob => {
    const machine = cpu ?? (laws[0]!.conditions["cpu.model"] as string);
    const readings = value.points.flatMap((point, position): StartReading[] => {
      const x = point.at[set.variable.id]!.value;
      const measures: Partial<Record<StartMeasure, unknown>> = {};
      for (const measure of set.measures) {
        const law = laws.find((each) => each.id.endsWith(`/${measure.law}`))!;
        const found = law.points!.find((each) => each.job === name && each.load[set.variable.id] === x);
        if (found !== undefined) measures[measure.id] = quantity(change(found.value, measure.id, x, job), START_MEASURES[measure.id]);
      }
      return Object.keys(measures).length === 0 ? [] : [{ arm: "main", point: point.id, round: 0, position, measures } as unknown as StartReading];
    });
    const failures = value.points.filter((point) => !readings.some((each) => each.point === point.id)).map((point) => ({ case: point.id, arm: "main", round: 0, kind: "heap", reason: "The heap reached its limit." }));
    const points = value.points.map((point) => ({ id: point.id, sizes: { [set.variable.id]: point.at[set.variable.id] } }));
    const record = { format: START_RECORD_FORMAT, case: value, machine: { cpu: machine }, readings, points, failures } as unknown as StartRecord;
    return { timed: timedOf(id, runOf(70 + job), machine, `2026-12-20T07:${String(job).padStart(2, "0")}:00Z`), records: [], starts: [record] };
  });
};

const gateOf = (id: string, jobs: readonly LawJob[]) => startLawGateOf(planOf(id), jobs, LAWS, { commit: HEAD });
const outcomes = (id: string, jobs: readonly LawJob[]): Record<string, string> => Object.fromEntries(gateOf(id, jobs).gate.cases.map((each) => [each.case.split("/").at(-1)!, each.outcome]));

describe("the gate of the start laws", () => {
  it.each(IDS)("passes the jobs of the laws of %s at a new commit, and reads each law in each job", (id) => {
    const jobs = jobsOf(id);
    const result = gateOf(id, jobs);
    expect(result.unread).toEqual([]);
    expect(result.gate.outcome).toBe("pass");
    expect(result.gate.cases.map((each) => each.case)).toEqual(
      lawsOf(id)
        .map((law) => law.id)
        .sort(),
    );
    for (const each of result.gate.cases) {
      expect(each.outcome).toBe("within");
      expect(each.noRead).toEqual([]);
      expect(each.jobs).toHaveLength(jobs.length);
    }
  });

  it.each(IDS)("blocks a start of %s that costs 1.2 times its laws, and also a start that costs 0.8 times", (id) => {
    const high = gateOf(id, jobsOf(id, (value) => value * 1.2));
    expect(high.gate.outcome).toBe("block");
    expect(high.gate.cases.find((each) => each.case.endsWith("/peak"))).toMatchObject({ outcome: "beyond", reason: expect.stringContaining("above its law") });
    const low = gateOf(id, jobsOf(id, (value) => value * 0.8));
    expect(low.gate.outcome).toBe("block");
    expect(low.gate.cases.find((each) => each.case.endsWith("/heap-peak"))).toMatchObject({ outcome: "beyond", reason: expect.stringContaining("a new fit must replace it") });
  });

  it("blocks a new cost of each person, and only on the measure that has it", () => {
    // 200 kB of heap for each person: 0.2 MB at one person and 600 MB at 3000 persons
    const found = outcomes("alerts-start-persons", jobsOf("alerts-start-persons", (value, measure, x) => (measure === "heap" ? value + 200_000 * x : value)));
    expect(Object.entries(found).filter(([, outcome]) => outcome !== "within")).toEqual([["heap", "beyond"]]);
  });

  it("does not block one slow job", () => {
    for (const id of IDS) expect(gateOf(id, jobsOf(id, (value, _measure, _x, job) => (job === 0 ? value * 2 : value))).gate.outcome, id).toBe("pass");
  });

  it("gives no read for one job, for a CPU model with no law and for no job", () => {
    const [id] = IDS;
    expect(gateOf(id, jobsOf(id).slice(0, 1)).gate.outcome).toBe("no read");
    for (const cpu of [OTHER, EPYC]) {
      const other = gateOf(id, jobsOf(id, undefined, { cpu }));
      expect(other.gate.outcome).toBe("no read");
      expect(other.unread[0]?.reason).toContain(`no law on the CPU model "${cpu}"`);
    }
    expect(gateOf(id, []).gate.outcome).toBe("no read");
    // the jobs of another plan are not jobs of the gate
    expect(gateOf(id, jobsOf("alerts-start-feeds")).cpus).toEqual([]);
  });

  it("gives no read for a job of another commit, and for a job with another condition of the law", () => {
    const [id] = IDS;
    const old = gateOf(id, jobsOf(id, undefined, { commit: "8".repeat(40) }));
    expect(old.gate.outcome).toBe("no read");
    expect(old.unread[0]?.reason).toContain(`not at ${HEAD}`);
    const change = (part: (value: StartCase) => Partial<StartCase>): LawJob[] =>
      jobsOf(id).map((job) => ({ ...job, starts: job.starts!.map((record) => ({ ...record, case: { ...record.case, ...part(record.case) } })) }));
    const watch = gateOf(id, change(() => ({ watch: quantity(30, "s") })));
    expect(watch.gate.outcome).toBe("no read");
    expect(watch.gate.cases[0]?.noRead[0]?.reason).toContain("in watch.");
    // the commit of the arm can differ, and each other fact of the arm cannot
    const arm = gateOf(id, change((value) => ({ arms: value.arms.map((each) => ({ ...each, config: "other" })) })));
    expect(arm.gate.cases[0]?.noRead[0]?.reason).toContain("in arm.");
  });

  it("tells a start that failed as a read that the law left out", () => {
    const [first] = gateOf("alerts-start-persons", jobsOf("alerts-start-persons")).gate.cases;
    expect(first?.jobs[0]?.unread).toEqual([expect.stringContaining("The heap reached its limit.")]);
  });

  it("throws for a plan with no start law", () => {
    expect(() => startLawGateOf(planOf("rate"), [], LAWS, { commit: HEAD })).toThrow(RangeError);
  });
});

describe("the plans of the gate of the start laws", () => {
  it.each(IDS)("gives %s laws, enough rungs and the target of its laws", (id) => {
    expect(startLawGateProblems(planOf(id), LAWS)).toEqual([]);
  });

  it("tells a plan with no law, with too few rungs and with another target", () => {
    const plan = planOf("alerts-start-persons");
    const [value] = plan.cases as readonly StartCase[];
    expect(startLawGateProblems(plan, [])).toHaveLength(1);
    const few = startLawGateProblems({ ...plan, cases: [{ ...value!, points: value!.points.slice(0, 1) }] }, LAWS);
    expect(few).toHaveLength(lawsOf(plan.id).length);
    expect(few[0]?.message).toContain("reads 1 rungs");
    const target = startLawGateProblems({ ...plan, cases: [{ ...value!, target: { ...value!.target, cpus: 1 } }] }, LAWS);
    expect(target[0]?.message).toContain("target of the law");
  });
});

describe("the command of the gate of the start laws", () => {
  const COMMAND = fileURLToPath(new URL("./start-law-gate.main.ts", import.meta.url));

  /** This function starts the command on the jobs in a new folder. */
  const run = (jobs: readonly LawJob[], args: readonly string[]) => {
    const folder = mkdtempSync(join(tmpdir(), "start-law-gate-"));
    try {
      jobs.forEach((job, index) => {
        const name = join(folder, `lab-${job.timed.plan}-${index + 1}-1`);
        mkdirSync(name, { recursive: true });
        writeFileSync(join(name, "start.record.json"), JSON.stringify(job.starts![0]));
        writeFileSync(join(name, "timed.json"), JSON.stringify({ ...job.timed, files: [{ case: job.starts![0]!.case.id, record: "start.record.json", result: "none.json" }] }));
      });
      const records = join(folder, "records");
      const env: NodeJS.ProcessEnv = { ...process.env, GATE_RECORD_DIR: records };
      delete env["GITHUB_STEP_SUMMARY"];
      const result = spawnSync(process.execPath, [COMMAND, "--runs", folder, ...args], { encoding: "utf8", env });
      const outcomes = existsSync(records) ? readdirSync(records).map((name) => readGateRecord(JSON.parse(readFileSync(join(records, name), "utf8")))).map((record) => [record.gate, record.outcome]) : [];
      return { ...result, outcomes: Object.fromEntries(outcomes) as Record<string, string> };
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  };
  const plans = IDS.flatMap((id) => ["--plan", id]);

  it("gives the exit code 0 for a pass, and 1 for a block and for a plan with no job", { timeout: COMMAND_TIME }, () => {
    const pass = run(
      IDS.flatMap((id) => jobsOf(id)),
      [...plans, "--commit", HEAD],
    );
    expect(pass.stderr).toBe("");
    expect(pass.status).toBe(0);
    expect(pass.stdout).toContain("The gate gives **pass**.");
    expect(pass.outcomes).toEqual(Object.fromEntries(IDS.map((id) => [`start-law-${id}`, "pass"])));
    const block = run(
      IDS.flatMap((id) => jobsOf(id, (value) => (id === IDS[1] ? value * 1.2 : value))),
      [...plans, "--commit", HEAD],
    );
    expect(block.status).toBe(1);
    expect(block.stdout).toContain("The gate gives **block**");
    expect(block.outcomes[`start-law-${IDS[1]}`]).toBe("block");
    const none = run(jobsOf(IDS[0]), [...plans, "--commit", HEAD]);
    expect(none.status).toBe(1);
    expect(none.stdout).toContain("The gate gives **no read**");
    expect(none.outcomes[`start-law-${IDS[1]}`]).toBe("no read");
    expect(run([], ["--commit", HEAD]).stderr).toContain("needs --plan");
  });
});
