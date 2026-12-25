import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { cpuFactor } from "@mark1russell7/capacity";
import { describe, expect, it } from "vitest";
import { SUBJECTS, caseProblems, labSubjectOf, type Case } from "./case.ts";
import { cellOf, commandOf, streamsOf, subjectOf } from "./cell.ts";
import { conditionsOf, lawsOf } from "./laws.ts";
import { EPYC, FAST, FAST_PLAN, FLOORS, OPTIONS, XEON, jobsOf, recordOf, runOf } from "./law-fixtures.ts";
import type { LawJob } from "./manifest.ts";
import { planProblems, readPlans, withNode, type Plan } from "./plan.ts";
import { NODE_IMAGE, nodeSubjectName, nodeVersionOf, subjectDigest } from "./subjects.ts";

const DIGEST = `sha256:${"a".repeat(64)}`;
const NODE_26 = `node:26.3.0-alpine@${DIGEST}`;
const PLANS = readPlans(fileURLToPath(new URL("../plans/", import.meta.url))).plans;
const planOf = (id: string): Plan => PLANS.find((each) => each.id === id)!;
const RATE = planOf("rate");
const LOAD = RATE.cases[0] as Case;
const MOVED = withNode(RATE, NODE_26).cases[0] as Case;

/** These jobs are the fixture jobs of the plan rate, with their cases on another Node. */
const moved = (jobs: readonly LawJob[]): readonly LawJob[] =>
  jobs.map((job) => ({ ...job, records: job.records.map((record) => ({ ...record, case: { ...record.case, subject: "node-http-node26", node: NODE_26 } })) }));

describe("an image of Node", () => {
  it("gives its major and its full version, for Alpine with a digest and Node 22.19 or later", () => {
    expect(nodeVersionOf(NODE_26)).toEqual({ major: 26, version: "26.3.0" });
    expect(nodeVersionOf(NODE_IMAGE)?.major).toBe(24);
    expect(nodeVersionOf(`node:22.19.0-alpine3.22@${DIGEST}`)).toEqual({ major: 22, version: "22.19.0" });
    for (const bad of ["", "node:26", "node:26.3.0-alpine", `node:26-alpine@${DIGEST}`, `node:26.3.0-bookworm-slim@${DIGEST}`, `node:22.18.0-alpine@${DIGEST}`, `node:20.19.0-alpine@${DIGEST}`, `evil/node:26.3.0-alpine@${DIGEST}`, `${NODE_26} --privileged`]) {
      expect(nodeVersionOf(bad), bad).toBeUndefined();
    }
  });
});

describe("a case on another Node", () => {
  it("runs the program and the files of the subject on the image, and sends the same bytes", () => {
    expect(caseProblems(MOVED)).toEqual([]);
    expect(MOVED).toEqual({ ...LOAD, subject: "node-http-node26", node: NODE_26 });
    const cell = cellOf(MOVED, { cpus: 4 });
    const plain = cellOf(LOAD, { cpus: 4 });
    expect(cell.target).toEqual({ ...plain.target, image: NODE_26, subject: { kind: "pinned", image: NODE_26 } });
    expect(cell.client).toEqual(plain.client);
    // the name of the subject is in the header host: another length changes the network bytes of each request
    expect(streamsOf(MOVED)).toEqual(streamsOf(LOAD));
    expect(commandOf(MOVED)).toEqual(commandOf(LOAD));
    expect(subjectDigest(subjectOf(MOVED))).not.toBe(subjectDigest(subjectOf(LOAD)));
  });

  it("finds each subject of the lab on the image", () => {
    const version = nodeVersionOf(NODE_26)!;
    for (const subject of Object.values(SUBJECTS)) {
      expect(labSubjectOf({ subject: nodeSubjectName(subject.name, version), node: NODE_26 })).toEqual({ ...subject, image: NODE_26 });
    }
  });

  it("refuses an image that is not correct, and a subject with no end or another end than the major of the image", () => {
    const codes = (value: Case): readonly string[] => caseProblems(value).map((each) => `${each.code} ${each.path}`);
    expect(codes({ ...MOVED, node: "node:26" })).toEqual(["node node"]);
    expect(codes({ ...MOVED, node: 26 as unknown as string })).toEqual(["node node"]);
    expect(codes({ ...MOVED, subject: "node-http" })).toEqual(["subject subject"]);
    expect(codes({ ...MOVED, subject: "node-http-node24" })).toEqual(["subject subject"]);
    expect(codes({ ...LOAD, subject: "node-http-node26" })).toEqual(["subject subject"]);
  });
});

describe("a plan on another Node", () => {
  it("moves each case of each plan of load, with no problem", () => {
    const load = PLANS.filter((plan) => plan.gate === undefined && plan.startLaws === undefined && plan.cases.every((each) => each.format !== "capacity-start/1"));
    expect(load.length).toBeGreaterThan(20);
    for (const plan of load) {
      const own = withNode(plan, NODE_26);
      expect(planProblems(own), plan.id).toEqual([]);
      const floor = plan.id === "floor" || plan.id === "floor-gc";
      expect(own.cases.every((each) => (each as Case).node === (floor ? undefined : NODE_26)), plan.id).toBe(true);
    }
  });

  it("refuses a gate plan, a plan with a start case and an image with no digest", () => {
    expect(() => withNode(planOf("gate-rate"), NODE_26)).toThrow(/is a gate plan/);
    expect(() => withNode(planOf("alerts-start-log"), NODE_26)).toThrow(/has its own image/);
    expect(() => withNode(RATE, "node:26.3.0-alpine")).toThrow(/is not node:<version>-alpine@sha256:<digest>/);
  });
});

describe("the laws on another Node", () => {
  it("have their own ids and name the version of Node, and the laws of the lab stay", () => {
    const jobs = jobsOf(runOf(1), EPYC, 1);
    const own = lawsOf(FAST_PLAN, moved(jobs), FLOORS, OPTIONS);
    expect(own.problems).toEqual([]);
    expect(own.laws.map(({ law }) => law.id)).toEqual(["node-http-node26/rate/epyc-7763/cpu.request", "node-http-node26/rate/epyc-7763/memory"]);
    for (const { law } of own.laws) expect([law.subject, law.conditions["node"]]).toEqual(["node-http-node26", "26.3.0"]);
    for (const { law } of lawsOf(FAST_PLAN, jobs, FLOORS, OPTIONS).laws) expect(law.conditions).not.toHaveProperty("node");
  });

  it("do not mix two versions of Node of one major in one fit", () => {
    const jobs = moved(jobsOf(runOf(1), EPYC, 1));
    const other = jobs.map((job, index) => (index > 0 ? job : { ...job, records: job.records.map((record) => ({ ...record, case: { ...record.case, node: `node:26.4.0-alpine@${DIGEST}` } })) }));
    const { laws, problems } = lawsOf(FAST_PLAN, other, FLOORS, OPTIONS);
    expect(laws).toEqual([]);
    expect(problems[0]?.message).toContain("differs from the case");
    expect(problems[0]?.message).toMatch(/ in node\.$/);
    expect(conditionsOf(recordOf(0, 1, EPYC), FAST)).not.toHaveProperty("node");
  });

  it("give a CPU factor with an interval between two CPU models, and none between two versions of Node", () => {
    const lawOn = (jobs: readonly LawJob[]) => lawsOf(FAST_PLAN, jobs, FLOORS, OPTIONS).laws[0]!.law;
    const epyc = lawOn(moved(jobsOf(runOf(1), EPYC, 1)));
    const factor = cpuFactor(epyc, lawOn(moved(jobsOf(runOf(2), XEON, 6))));
    if (factor.tag === "err") throw new Error(factor.error.message);
    // the two fixtures have one true law, with other noise
    expect(factor.value.factor).toBeCloseTo(1, 1);
    expect(factor.value.interval.low).toBeLessThanOrEqual(factor.value.interval.high);
    expect(cpuFactor(epyc, lawOn(jobsOf(runOf(2), XEON, 6))).tag).toBe("err");
  });
});

describe("the option --node of the timed runs", () => {
  const start = (...args: readonly string[]) => spawnSync(process.execPath, [fileURLToPath(new URL("./timed.main.ts", import.meta.url)), ...args], { encoding: "utf8" });

  it("gives the matrix of the plans, takes an empty text as no option, and refuses a wrong image", () => {
    const args = ["plan", "--event", "workflow_dispatch", "--plans", "rate,floor", "--runs", "2"];
    const plain = start(...args, "--node", "");
    expect([plain.status, plain.stderr]).toEqual([0, ""]);
    const own = start(...args, "--node", NODE_26);
    expect([own.status, own.stderr]).toEqual([0, ""]);
    expect(own.stdout).toBe(plain.stdout);
    const wrong = start(...args, "--node", "node:26");
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toContain('The image "node:26" is not node:<version>-alpine@sha256:<digest>');
    // the job measure examines the image before it starts a case
    const measured = start("measure", "--plan", "rate", "--out", "/nowhere", "--node", "node:26");
    expect(measured.status).toBe(1);
    expect(measured.stderr).toContain('The image "node:26" is not');
  });

  it("gets the input node of the workflow in the jobs plan and lab, through the environment", () => {
    const text = readFileSync(new URL("../../../.github/workflows/lab.yml", import.meta.url), "utf8");
    expect(text.match(/NODE_OF_SUBJECT: \$\{\{ inputs\.node \}\}/g)).toHaveLength(2);
    expect(text).toMatch(/timed\.main\.ts plan --event "\$EVENT" .*--node "\$NODE_OF_SUBJECT"\)/);
    expect(text).toMatch(/timed\.main\.ts measure .*--before "\$BEFORE".*--node "\$NODE_OF_SUBJECT"\n/);
  });
});
