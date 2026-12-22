import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { COMMAND_TIME } from "./start-fixtures.ts";
import { changedLimits, pinMoveOf, pinMoveSummaryOf, pinnedCommitOf, pinsOf, type LimitsTexts, type PinFile } from "./start-pin.ts";

const COMMAND = fileURLToPath(new URL("./start-pin.main.ts", import.meta.url));
const LIMITS = fileURLToPath(new URL("../../capacity/limits/", import.meta.url));
const APP = "https://github.com/metrograph-labs/alerts.git";
const OLD = "2".repeat(40);
const NEW = "b".repeat(40);
const TAIL = "alerts-tail-gate.limits.json";
const START = "alerts-start-gate.limits.json";

/** This function gives a workflow of an app as alerts has it: two gates, each with a pinned workflow and a pinned input. */
const workflow = (uses: string = OLD, input: string = uses): string =>
  [
    "jobs:",
    "  changes:",
    "    steps:",
    `      - uses: actions/checkout@${"3".repeat(40)} # v7.0.1`,
    "  start-gate:",
    `    uses: metrograph-labs/capacity/.github/workflows/start-gate.yml@${uses}`,
    "    with:",
    "      commit: ${{ github.sha }}",
    `      capacity: ${input}`,
    "",
    "  start-gate-tail:",
    `    uses: metrograph-labs/capacity/.github/workflows/start-gate.yml@${uses} # main`,
    "    with:",
    `      capacity: "${input}"`,
    `      limits: ${TAIL}`,
    "",
  ].join("\n");

const file = (text: string, path = "start-gate.yml"): PinFile => ({ path, text });

/** This function gives the text of a limits file of an app, with one value that a derivation changes. */
const limits = (value: number, app = APP, format = "capacity-start-limits/1"): string => JSON.stringify({ format, app, commit: "c".repeat(40), points: [{ id: "tail", value }] });

const EARLIER: LimitsTexts = { [START]: limits(1), [TAIL]: limits(1), "other.limits.json": limits(1, "https://github.com/metrograph-labs/other.git"), "alerts-scale.limits.json": limits(1, APP, "capacity-limits/1") };

describe("the pins of an app", () => {
  it("finds each call of a workflow and each input, and no pin of another repository", () => {
    expect(pinsOf([file(workflow())]).map(({ line, kind, commit }) => [line, kind, commit])).toEqual([
      [6, "uses", OLD],
      [9, "input", OLD],
      [12, "uses", OLD],
      [14, "input", OLD],
    ]);
    // An input from an expression is no pin: it has no commit to move.
    expect(pinsOf([file("      capacity: ${{ inputs.capacity || github.sha }}")])).toEqual([]);
  });

  it("gives the one commit of the pins, and an error for no pin and for two commits", () => {
    expect(pinnedCommitOf([file(workflow())])).toBe(OLD);
    expect(() => pinnedCommitOf([file("jobs: {}")])).toThrow("The workflow files have no pin of metrograph-labs/capacity: start-gate.yml.");
    expect(() => pinnedCommitOf([file(workflow(OLD, NEW))])).toThrow("name 2 commits");
  });
});

describe("the changed limits of an app", () => {
  it("names a file with new values and a file that went away, and not a new layout, a new file or a file of another app", () => {
    expect(changedLimits(EARLIER, EARLIER, APP)).toEqual([]);
    expect(changedLimits(EARLIER, { ...EARLIER, [TAIL]: JSON.stringify(JSON.parse(EARLIER[TAIL]!), null, 2) }, APP)).toEqual([]);
    expect(changedLimits(EARLIER, { ...EARLIER, "new.limits.json": limits(1) }, APP)).toEqual([]);
    expect(changedLimits(EARLIER, { ...EARLIER, "other.limits.json": limits(2, "https://github.com/metrograph-labs/other.git") }, APP)).toEqual([]);
    expect(changedLimits(EARLIER, { ...EARLIER, "alerts-scale.limits.json": limits(2, APP, "capacity-limits/1") }, APP)).toEqual([]);
    expect(changedLimits(EARLIER, { ...EARLIER, [TAIL]: limits(2) }, APP)).toEqual([TAIL]);
    const { [START]: _gone, ...rest } = EARLIER;
    expect(changedLimits(EARLIER, { ...rest, [TAIL]: limits(2) }, APP)).toEqual([START, TAIL]);
  });

  it("gives an error for a limits file that is not JSON", () => {
    expect(() => changedLimits({ [TAIL]: "{" }, EARLIER, APP)).toThrow(`The limits file ${TAIL} is not JSON.`);
  });
});

describe("the move of the pins", () => {
  it("moves each pin to the new commit when the limits change, and changes no other line", () => {
    const move = pinMoveOf([file(workflow()), file("on: push\n", "ci.yml")], { to: NEW, app: APP, earlier: EARLIER, now: { ...EARLIER, [TAIL]: limits(2) } });
    expect([move.from, move.to, move.changed]).toEqual([OLD, NEW, [TAIL]]);
    expect(move.files).toEqual([file(workflow(NEW))]);
    const summary = pinMoveSummaryOf(move);
    expect(summary).toContain(`moves 4 pins of the start gate from \`${OLD.slice(0, 7)}\` to \`${NEW.slice(0, 7)}\``);
    expect(summary).toContain(`- [\`${TAIL}\`](https://github.com/metrograph-labs/capacity/blob/${NEW}/packages/capacity/limits/${TAIL})`);
  });

  it("moves no pin when the limits are the same, or when the app is at the commit", () => {
    const same = pinMoveOf([file(workflow())], { to: NEW, app: APP, earlier: EARLIER, now: EARLIER });
    expect([same.changed, same.files]).toEqual([[], []]);
    expect(pinMoveSummaryOf(same)).toContain("are the same. Thus the pins stay.");
    const there = pinMoveOf([file(workflow(NEW))], { to: NEW, app: APP, earlier: EARLIER, now: { ...EARLIER, [TAIL]: limits(2) } });
    expect(there.files).toEqual([]);
  });

  it("gives an error for a commit that is not a full id", () => {
    expect(() => pinMoveOf([file(workflow())], { to: "main", app: APP, earlier: EARLIER, now: EARLIER })).toThrow("The commit is not 40 hexadecimal digits: main.");
  });
});

describe("the command of the pins", () => {
  const folders: string[] = [];
  afterEach(() => folders.splice(0).forEach((each) => rmSync(each, { recursive: true, force: true })));

  /** This function makes a folder with one workflow, the limits files of this repository before a derivation, and the files after it. */
  const setup = (change: (text: string) => string): { readonly folder: string; readonly path: string; readonly args: readonly string[] } => {
    const folder = mkdtempSync(join(tmpdir(), "start-pin-"));
    folders.push(folder);
    const path = join(folder, "start-gate.yml");
    writeFileSync(path, workflow());
    for (const [name, edit] of [["earlier", (text: string) => text], ["now", change]] as const) {
      mkdirSync(join(folder, name));
      writeFileSync(join(folder, name, TAIL), edit(readFileSync(join(LIMITS, TAIL), "utf8")));
    }
    return { folder, path, args: ["move", "--app", APP, "--to", NEW, "--earlier", join(folder, "earlier"), "--limits", join(folder, "now"), "--body", join(folder, "body.md"), path] };
  };
  const run = (args: readonly string[], folder: string) =>
    spawnSync(process.execPath, [COMMAND, ...args], { encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: join(folder, "output"), GITHUB_STEP_SUMMARY: join(folder, "page.md") } });

  it("writes the commit of the pins, moves them after a derivation, and tells the files in the output of the step", { timeout: COMMAND_TIME }, () => {
    const { folder, path, args } = setup((text) => text.replace(/"commit": "[0-9a-f]{40}"/, `"commit": "${"d".repeat(40)}"`));
    expect(execFileSync(process.execPath, [COMMAND, "commit", path], { encoding: "utf8" })).toBe(`${OLD}\n`);
    const { status, stderr } = run(args, folder);
    expect([status, stderr]).toEqual([0, ""]);
    expect(readFileSync(path, "utf8")).toBe(workflow(NEW));
    expect(readFileSync(join(folder, "output"), "utf8")).toBe(`changed=["${TAIL}"]\n`);
    expect(readFileSync(join(folder, "body.md"), "utf8")).toBe(readFileSync(join(folder, "page.md"), "utf8"));
  });

  it("writes no workflow when the limits are the same, and gives the exit code 1 for a problem", { timeout: COMMAND_TIME }, () => {
    const { folder, path, args } = setup((text) => text);
    expect(run(args, folder).status).toBe(0);
    expect(readFileSync(path, "utf8")).toBe(workflow());
    expect(readFileSync(join(folder, "output"), "utf8")).toBe("changed=[]\n");
    const wrong = run(["away"], folder);
    expect([wrong.status, wrong.stderr]).toEqual([1, expect.stringContaining('The command "away" is not commit or move.')]);
  });
});
