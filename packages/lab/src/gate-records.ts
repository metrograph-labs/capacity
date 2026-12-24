import { gateRecord, gateRunPlace, writeGateRecord, type GateRecordCase } from "@mark1russell7/rigor-bench";
import type { LawGateCase } from "@mark1russell7/capacity";
import type { BenchGate } from "./bench-scale.ts";

/** One gate of the lab: its id, its title, if its outcome decides the job, and its cases. */
export interface LabGate {
  /** This id is the name of the record file, so each gate of a job has its own id. */
  readonly gate: string;
  readonly title: string;
  /** This flag is false for a gate that informs, for example a first look that hands its cases to a second look. */
  readonly enforced: boolean;
  readonly cases: readonly GateRecordCase[];
}

/**
 * This function writes the record of a gate (`gate-run/1`) into the folder `GATE_RECORD_DIR`. Without that folder, it
 * writes nothing. A gate writes its record for each outcome, thus also for a pass.
 */
export const keepRecord = (gate: LabGate): void => {
  writeGateRecord(gateRecord({ ...gate, at: new Date(), ...gateRunPlace(process.env) }));
};

/**
 * This function gives the record cases of a gate of laws. A case has only its outcome: the gate tests two sides of the
 * run range of a law, so no single limit decides the case.
 */
export const lawRecordCases = (cases: readonly Pick<LawGateCase, "case" | "outcome">[]): GateRecordCase[] => cases.map((each) => ({ case: each.case, outcome: each.outcome }));

/**
 * This function gives the record cases of the gate of the bench, each with its median ratio and the limit.
 * - A case with no record is `cannot decide`.
 * - A case with a change of value that no file explains is `beyond`, also when its time is within the limit.
 */
export const benchRecordCases = (gate: Pick<BenchGate, "read" | "missing" | "unexplained">): GateRecordCase[] => [
  ...gate.read.cases.map((each) => ({
    case: each.case,
    outcome: gate.unexplained.includes(each.case) ? "beyond" : each.outcome,
    ...(Number.isFinite(each.ratio) ? { value: each.ratio } : {}),
    limit: gate.read.limit,
    unit: "ratio",
  })),
  ...gate.missing.map((id) => ({ case: id, outcome: "cannot decide" })),
];
