import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, onTestFinished } from "vitest";
import { SELECTION_FORMAT, choosePlans, choosePlansFrom } from "./plan-choice.ts";
import { planJob, readPlans, selectPlans, type Plan, type matrixOf } from "./plan.ts";

const { plans } = readPlans(fileURLToPath(new URL("../plans/", import.meta.url)));
const PULL: readonly Plan[] = selectPlans(plans, { event: "pull_request", ids: [] });
const [FIRST, ...OTHERS] = PULL as readonly [Plan, ...Plan[]];
const idsOf = (each: readonly Plan[]): readonly string[] => each.map(({ id }) => id);

/** This function gives the text of a record that tells for each plan if it runs. */
const selectionText = (runs: (plan: Plan) => boolean, more: readonly unknown[] = []): string => JSON.stringify({ format: SELECTION_FORMAT, jobs: [...more, ...PULL.map((plan) => ({ ...planJob(plan), run: runs(plan), because: { kind: "none" }, packages: [] }))] });

describe("the choice of the plans", () => {
  it("leaves out only a plan that the change does not reach, and names it", () => {
    const { plans: kept, note } = choosePlans(PULL, selectionText((plan) => plan !== FIRST));
    expect(idsOf(kept)).toEqual(idsOf(OTHERS));
    expect(note).toBe(`The change does not reach these plans, thus they do not start: ${FIRST.id}.`);
    expect(choosePlans(PULL, selectionText(() => false)).plans).toEqual([]);
    expect(choosePlans(PULL, selectionText(() => true))).toEqual({ plans: PULL, note: "Each plan starts: the change can reach each one." });
  });

  it("keeps a plan with no choice, with a choice of another workflow and with a choice that is not true or false", () => {
    const { job } = planJob(FIRST);
    for (const jobs of [[], [{ workflow: "ci.yml", job, run: false }], [{ ...planJob(FIRST), run: "false" }], [null, "text"]]) {
      expect(choosePlans(PULL, JSON.stringify({ format: SELECTION_FORMAT, jobs })).plans).toEqual(PULL);
    }
  });

  it("keeps each plan for a record with no read, another format, text that is not JSON and a file that is not there", () => {
    const cases: readonly (readonly [string, RegExp])[] = [
      [JSON.stringify({ format: SELECTION_FORMAT, noRead: "git gave no diff" }), /no read: git gave no diff/],
      [JSON.stringify({ format: "selection/2", jobs: [] }), /does not have the format selection\/1/],
      [JSON.stringify({ format: SELECTION_FORMAT }), /has no jobs/],
      ["", /Each plan starts: .*JSON/],
    ];
    for (const [text, note] of cases) {
      const choice = choosePlans(PULL, text);
      expect(choice.plans).toEqual(PULL);
      expect(choice.note).toMatch(note);
    }
    expect(choosePlansFrom(PULL, "/no/such/file.json")).toEqual({ plans: PULL, note: expect.stringMatching(/ENOENT/) });
  });
});

describe("the option --selection of the command", () => {
  /** This function starts a command of the timed runs with a record, and gives its JSON and its standard error. */
  const start = (command: "plan" | "gates", event: string, text: string): { readonly out: unknown; readonly log: string } => {
    const folder = mkdtempSync(join(tmpdir(), "capacity-choice-"));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    const file = join(folder, "selection.json");
    writeFileSync(file, text);
    const result = spawnSync(process.execPath, [fileURLToPath(new URL("timed.main.ts", import.meta.url)), command, "--event", event, "--selection", file], { encoding: "utf8" });
    expect(result.status).toBe(0);
    return { out: JSON.parse(result.stdout), log: result.stderr };
  };

  it("starts the chosen plans of a pull request, and the matrix can be empty", () => {
    const { out, log } = start("plan", "pull_request", selectionText((plan) => plan === FIRST));
    expect(new Set((out as ReturnType<typeof matrixOf>).include.map((entry) => entry.plan))).toEqual(new Set([FIRST.id]));
    expect(log).toContain("The change does not reach these plans");
    expect(start("plan", "pull_request", selectionText(() => false)).out).toEqual([]);
    expect(start("gates", "pull_request", selectionText(() => false)).out).toEqual([]);
  }, 60_000);

  it("does not read the record for the schedule, thus each night measures each plan", () => {
    const { out, log } = start("plan", "schedule", selectionText(() => false));
    expect(new Set((out as ReturnType<typeof matrixOf>).include.map((entry) => entry.plan))).toEqual(new Set(idsOf(selectPlans(plans, { event: "schedule", ids: [] }))));
    expect(log).not.toContain("does not reach");
  }, 60_000);

  it("gets the record of the action select in the two commands of the workflow", () => {
    const text = readFileSync(new URL("../../../.github/workflows/lab.yml", import.meta.url), "utf8");
    expect(text).toContain('node packages/lab/src/plan-inputs.main.ts > "$RUNNER_TEMP/lab-jobs.json"');
    expect(text).toContain("jobs-file: ${{ runner.temp }}/lab-jobs.json");
    expect(text).toContain("SELECTION: ${{ steps.selection.outputs.file }}");
    expect(text.match(/timed\.main\.ts (plan|gates) --event "\$EVENT" .*--selection "\$SELECTION"\)/g)).toHaveLength(2);
  });
});
