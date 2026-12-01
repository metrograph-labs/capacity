import type { Law, LawGate, LawGateCase } from "@mark1russell7/capacity";
import { describe, expect, it } from "vitest";
import { gateAgainOf } from "./gate-again.ts";
import type { PlanGate } from "./gate.ts";
import { CASES } from "./law-fixtures.ts";
import type { Plan } from "./plan.ts";

const PLAN = { id: "gate", jobs: 13, cases: CASES } as unknown as Plan;
const XEON = "Intel(R) Xeon(R) 6975P-C";
const EPYC = "AMD EPYC 7763 64-Core Processor";
const CPU = "node-http/rate/xeon-6975p-c/cpu.request";
const LAWS = [{ id: CPU }, { id: "node-http/rate/xeon-6975p-c/memory" }, { id: "node-http/other/epyc-7763/memory" }] as unknown as readonly Law[];
const NO_LAW = `The plan "rate" has no law on the CPU model "${EPYC}".`;

/** This function gives a case of a gate with an outcome, and a count of new jobs for a case that cannot decide. */
const caseOf = (outcome: LawGateCase["outcome"], more?: number): LawGateCase =>
  ({ case: CPU, outcome, reason: "1 jobs read the law.", jobs: [], noRead: [], sides: [], ...(more === undefined ? {} : { more }) }) as LawGateCase;

/** This function gives the gate of the plan, with its cases, the CPU model of each job and the jobs that no law reads. */
const resultOf = (outcome: LawGate["outcome"], cases: readonly LawGateCase[], cpus: readonly string[], unread: PlanGate["unread"] = []): PlanGate => ({
  plan: PLAN.id,
  laws: "rate",
  expected: "pass",
  gate: { outcome, cases } as unknown as LawGate,
  unread,
  cpus,
});

describe("gateAgainOf", () => {
  it("gives no new job for a gate with the outcome of its plan", () => {
    expect(gateAgainOf([resultOf("pass", [caseOf("within")], [XEON, XEON])], [PLAN], LAWS)).toEqual({ entries: [], problems: [] });
  });

  it("gives a problem and no new job for a gate that blocks against its plan", () => {
    const again = gateAgainOf([resultOf("block", [caseOf("beyond")], [XEON, XEON])], [PLAN], LAWS);
    expect(again.entries).toEqual([]);
    expect(again.problems[0]).toContain('gives "block". The plan expects "pass". New jobs cannot change it.');
  });

  it("gives the new jobs of a case that cannot decide, from the share of the jobs on its CPU model", () => {
    // 2 of 13 jobs ran on the model of the law. One more job on that model needs 13 / 2 jobs, rounded up: 7.
    const cpus = [XEON, XEON, ...Array.from({ length: 11 }, () => EPYC)];
    const again = gateAgainOf([resultOf("no read", [caseOf("cannot decide", 1)], cpus)], [PLAN], LAWS);
    expect(again.problems).toEqual([]);
    expect(again.entries.map((each) => [each.plan, each.run, each.models])).toEqual(Array.from({ length: 7 }, (_, index) => ["gate", 14 + index, "xeon-6975p-c"]));
    expect(again.entries[0]?.minutes).toBeGreaterThan(0);
  });

  it("gives the count of jobs of the plan at most", () => {
    const cpus = [XEON, ...Array.from({ length: 12 }, () => EPYC)];
    expect(gateAgainOf([resultOf("no read", [caseOf("cannot decide", 2)], cpus)], [PLAN], LAWS).entries).toHaveLength(13);
  });

  it("gives a problem for a case that no count of new jobs can decide", () => {
    const again = gateAgainOf([resultOf("no read", [caseOf("cannot decide")], [XEON])], [PLAN], LAWS);
    expect(again.entries).toEqual([]);
    expect(again.problems[0]).toContain(`The case ${CPU} of the plan gate cannot decide, also with 16 new jobs.`);
  });

  it("measures the plan again on the CPU models of its laws when each job was on a model with no law", () => {
    const unread = [{ job: "a", reason: NO_LAW }];
    const again = gateAgainOf([resultOf("no read", [], [EPYC], unread)], [PLAN], LAWS);
    expect(again.problems).toEqual([]);
    expect(again.entries).toHaveLength(13);
    expect(new Set(again.entries.map((each) => each.models))).toEqual(new Set(["xeon-6975p-c"]));
  });

  it("gives a problem for a gate with no case and a job with another problem", () => {
    const unread = [
      { job: "a", reason: NO_LAW },
      { job: "b", reason: "The verdict of the job has 2 problems. A law uses only a job with no problem." },
    ];
    const again = gateAgainOf([resultOf("no read", [], [EPYC, XEON], unread)], [PLAN], LAWS);
    expect(again.entries).toEqual([]);
    expect(again.problems[0]).toContain("The gate of the plan gate has no case. New jobs cannot give one: The verdict of the job has 2 problems.");
  });
});
