// The share of the runners (the lab README): one Lab run holds at most 3 runners at one time, on each event, and
// pull-request.yml is the one workflow of pull requests (CAP-126).
import { readdirSync, readFileSync } from "node:fs";
import { calledJobs, parseWorkflow, TEMPLATE_CALLED, workflowPeaks } from "@mark1russell7/conventions";
import { describe, expect, it } from "vitest";

/** The most runners that one Lab run holds at one time: 3 jobs of one matrix (CAP-37, CAP-120). */
const RUN_PEAK = 3;

/** The most runners of the class pull: 8 runs that wait in the job give-way, and the 7 jobs of ci of one run (CAP-126). */
const PULL_PEAK = 15;

/** The burst of pull requests of the option of the rule runner-peak (package.json). */
const BURST = 9;

const folder = new URL("../../../.github/workflows/", import.meta.url);
const workflows = readdirSync(folder)
  .filter((name) => name.endsWith(".yml"))
  .map((name) => parseWorkflow(name, readFileSync(new URL(name, folder), "utf8")));
const lab = workflows.find((workflow) => workflow.file === "lab.yml");

describe("the share of the runners", () => {
  it("one Lab run holds at most 3 runners at one time on each event", () => {
    // A burst of 1 gives the peak of one run: the antichain with the largest weight of the graph of the needs.
    // pull-request.yml calls lab.yml on a pull request, so lab.yml has no class pull of its own.
    const [peak] = workflowPeaks(lab === undefined ? [] : [lab], { burst: 1, called: calledJobs(TEMPLATE_CALLED) });
    const classes = Object.entries(peak?.classes ?? {});
    expect(classes.map(([kind]) => kind).sort()).toEqual(["other"]);
    for (const [kind, value] of classes) expect({ kind, peak: value.peak }).toEqual({ kind, peak: RUN_PEAK });
  });

  it("pull-request.yml is the one workflow of pull requests, and its class pull holds at most 15 runners", () => {
    const peaks = workflowPeaks(workflows, { burst: BURST, called: calledJobs(TEMPLATE_CALLED) });
    // queue.yml starts only on the type auto_merge_enabled, in the one group queue: it holds one runner.
    const pull = peaks.filter((item) => item.classes.pull !== undefined && item.file !== "queue.yml");
    expect(pull.map((item) => item.file)).toEqual(["pull-request.yml"]);
    expect(pull[0]?.classes.pull?.peak).toBeLessThanOrEqual(PULL_PEAK);
  });

  it("each bench job, the compare of the arms and the choice of the plans take the base of a pull request from the shared action merge-parents", () => {
    const text = readFileSync(new URL("lab.yml", folder), "utf8");
    expect(text.match(/uses: mark1russell7\/template\/\.github\/actions\/merge-parents@/g)).toHaveLength(4);
    expect(text).toContain("base-sha: ${{ steps.parents.outputs.base }}");
    expect(text.match(/BASE: \$\{\{ steps\.parents\.outputs\.base \|\| inputs\.base/g)).toHaveLength(3);
    expect(text).not.toContain("HEAD^1");
  });
});
