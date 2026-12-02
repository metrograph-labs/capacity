// The share of the runners (the lab README): one Lab run holds at most 3 runners at one time, on each event.
import { readFileSync } from "node:fs";
import { calledJobs, parseWorkflow, TEMPLATE_CALLED, workflowPeaks } from "@mark1russell7/conventions";
import { describe, expect, it } from "vitest";

/** The most runners that one Lab run holds at one time: 3 jobs of one matrix (CAP-37, CAP-120). */
const RUN_PEAK = 3;

const lab = parseWorkflow("lab.yml", readFileSync(new URL("../../../.github/workflows/lab.yml", import.meta.url), "utf8"));

describe("the share of the runners", () => {
  it("one Lab run holds at most 3 runners at one time on each event", () => {
    // A burst of 1 gives the peak of one run: the antichain with the largest weight of the graph of the needs.
    const [peak] = workflowPeaks([lab], { burst: 1, called: calledJobs(TEMPLATE_CALLED) });
    const classes = Object.entries(peak?.classes ?? {});
    expect(classes.map(([kind]) => kind).sort()).toEqual(["other", "pull", "push"]);
    for (const [kind, value] of classes) expect({ kind, peak: value.peak }).toEqual({ kind, peak: RUN_PEAK });
  });
});
