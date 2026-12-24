// The gate records of the lab (gate-records.ts), and the record that the command gate.main.ts writes for a plan.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gateRecordOutcome, readGateRecord } from "@mark1russell7/rigor-bench";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BenchCaseRead, BenchGate } from "./bench-scale.ts";
import { benchRecordCases, keepRecord, lawRecordCases } from "./gate-records.ts";
import { CASES, EPYC, recordOf, runOf, timedOf } from "./law-fixtures.ts";

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "gate-records-"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(folder, { recursive: true, force: true });
});

describe("the record cases of the gate of the bench", () => {
  const caseOf = (id: string, outcome: BenchCaseRead["outcome"], ratio = 1.01): BenchCaseRead => ({ case: id, outcome, ratio }) as BenchCaseRead;
  const gateOfCases = (cases: readonly BenchCaseRead[], more: Partial<BenchGate> = {}): BenchGate => ({ read: { limit: 1.1, cases }, missing: [], unexplained: [], ...more }) as unknown as BenchGate;

  it("have the ratio and the limit of each case, and a pass is a pass", () => {
    const cases = benchRecordCases(gateOfCases([caseOf("x", "within")]));
    expect(cases).toEqual([{ case: "x", outcome: "within", value: 1.01, limit: 1.1, unit: "ratio" }]);
    expect(gateRecordOutcome(cases)).toBe("pass");
  });

  it("are not a pass when a case has no record, and a block when a change of value has no reason", () => {
    expect(gateRecordOutcome(benchRecordCases(gateOfCases([caseOf("x", "within")], { missing: ["y"] })))).toBe("no read");
    expect(gateRecordOutcome(benchRecordCases(gateOfCases([caseOf("x", "within")], { unexplained: ["x"] })))).toBe("block");
  });

  it("leave out a ratio that is not a number, so the record stays valid", () => {
    expect(benchRecordCases(gateOfCases([caseOf("x", "cannot decide", Number.NaN)]))).toEqual([{ case: "x", outcome: "cannot decide", limit: 1.1, unit: "ratio" }]);
  });
});

describe("keepRecord", () => {
  const gate = { gate: "lab-x", title: "x", enforced: true, cases: lawRecordCases([{ case: "law", outcome: "beyond" }]) };

  it("writes the record into the folder of the environment, with the outcome of the cases", () => {
    vi.stubEnv("GATE_RECORD_DIR", folder);
    keepRecord(gate);
    const record = readGateRecord(JSON.parse(readFileSync(join(folder, "lab-x.json"), "utf8")));
    expect([record.gate, record.outcome, record.enforced, record.cases]).toEqual(["lab-x", "block", true, [{ case: "law", outcome: "beyond" }]]);
  });

  it("writes nothing without the folder", () => {
    vi.stubEnv("GATE_RECORD_DIR", "");
    keepRecord(gate);
    expect(readdirSync(folder)).toEqual([]);
  });
});

describe("the command gate.main.ts", () => {
  const COMMAND = fileURLToPath(new URL("./gate.main.ts", import.meta.url));

  /** This function starts the gate on one job of the plan gate-rate. The job read no law of the plan, so the gate has no read. */
  const start = (args: readonly string[]) => {
    const at = join(folder, "runs", "lab-gate-rate-1-1");
    mkdirSync(at, { recursive: true });
    const files = CASES.map((_, index) => {
      const record = recordOf(index, 1, EPYC);
      writeFileSync(join(at, `${index}.record.json`), JSON.stringify(record));
      return { case: record.case.id, record: `${index}.record.json`, result: `${index}.result.json` };
    });
    writeFileSync(join(at, "timed.json"), JSON.stringify({ ...timedOf("gate-rate", runOf(100), EPYC, "2026-11-21T06:01:00Z"), files }));
    const out = join(folder, "records");
    const env = { PATH: process.env["PATH"] ?? "", GATE_RECORD_DIR: out };
    const result = spawnSync(process.execPath, [COMMAND, "--records", join(folder, "runs"), ...args], { encoding: "utf8", env });
    const file = join(out, "lab-gate-rate.json");
    return { status: result.status, stderr: result.stderr, record: existsSync(file) ? readGateRecord(JSON.parse(readFileSync(file, "utf8"))) : undefined };
  };

  it("writes the record of a gate that decides, and the record of a first look does not say that it decides", { timeout: 60_000 }, () => {
    const last = start([]);
    expect(last.status, last.stderr).toBe(1);
    expect([last.record?.outcome, last.record?.enforced]).toEqual(["no read", true]);
    const first = start(["--again-out", join(folder, "output")]);
    expect([first.record?.outcome, first.record?.enforced]).toEqual(["no read", false]);
  });
});
