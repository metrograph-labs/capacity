import { constants } from "node:buffer";
import { fileURLToPath } from "node:url";
import { judge, loadPlanOf, type Cell, type CellResult, type Manifest, type ProbeEvent, type Run } from "@mark1russell7/harness";
import { describe, expect, it } from "vitest";
import { MAX_ARRIVALS, arrivalsOf, type Case } from "./case.ts";
import { cellOf, streamsOf } from "./cell.ts";
import { readPlans } from "./plan.ts";
import { recordOf } from "./record.ts";

/** This folder holds the plans of the lab. */
const PLANS = fileURLToPath(new URL("../plans/", import.meta.url));

/** The prober gives approximately this count of bytes for each arrival. A cell with no prober has none of them. */
const PROBER_BYTES = 2_100;

/** The monotonic clock of a host that started 11 days ago, in ns. Each time then has its most digits. */
const START = 987_654_321_987_654;

/** The case with the most arrivals of the plan `rate`. */
const LARGEST = (readPlans(PLANS).plans.find((each) => each.id === "rate")!.cases as readonly Case[]).at(-1)!;

/** One run of the case with the lines of the client `load`: a line for each send and a line for each reply, with long numbers. */
const runOfCase = (value: Case): Run => {
  const { streams } = loadPlanOf(streamsOf(value));
  const lines = streams.flatMap((stream) =>
    stream.schedule.times.flatMap((planned, i): readonly ProbeEvent[] => {
      const t = START + Math.round(planned * 1e6);
      return [
        { ev: "sent", t: t + 1_234_567, k: stream.key, i, wait: 1_123_456_789 },
        { ev: "replied", t: t + 1_987_654_321, k: stream.key, i, status: 200 },
      ];
    }),
  );
  return { environment: 0, index: 1, events: [{ ev: "scheduled", t: START }, ...lines], fault: null, kernel: [], netns: 4_026_532_001, targetNetns: 4_026_532_002, lost: 0, streams };
};

const resultOf = (cell: Cell, runs: readonly Run[]): CellResult => ({
  cell,
  manifests: [{ kernel: "6.11.0", architecture: "x86_64", docker: "28.1.1", harness: { image: "h", id: "i", packages: [], version: "0.16.46" } } as unknown as Manifest],
  warmups: [],
  runs,
  ...judge(cell, runs),
  at: { started: "2026-12-29T18:00:00.000Z", ended: "2026-12-29T18:01:00.000Z" },
});

describe("the raw result of the largest case", () => {
  const cell = cellOf(LARGEST, { cpus: 4 });
  const run = runOfCase(LARGEST);
  const result = resultOf(cell, [run]);
  const arrivals = run.streams![0]!.schedule.times.length;

  it("has a run of the whole duration at the highest rate, and the record reads each reply", () => {
    // a Poisson process gives its mean count within 2 % here
    expect(Math.abs(arrivals / arrivalsOf(LARGEST) - 1)).toBeLessThan(0.02);
    const record = recordOf(LARGEST, result, { cpu: "x", cores: 4 });
    expect(record.runs[0]!.measures.planned?.value).toBe(arrivals);
    expect(record.runs[0]!.measures.answered?.value).toBe(arrivals);
  });

  it("stays below half of the longest text of Node at MAX_ARRIVALS, because the cell has no prober", () => {
    const each = JSON.stringify(result).length / arrivals + (cell.prober === false ? 0 : PROBER_BYTES);
    // the text keeps the lines of each arrival: a text with no line proves nothing
    expect(each).toBeGreaterThan(150);
    expect(each * MAX_ARRIVALS).toBeLessThan(constants.MAX_STRING_LENGTH / 2);
  });
});
