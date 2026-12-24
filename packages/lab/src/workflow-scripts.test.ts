// The scripts of the workflows that open a pull request with no person (start-pin.yml, runner-load.yml). Each test runs the script of a step
// as the runner does: with bash, the environment of the step and the files of this repository.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseWorkflow } from "@mark1russell7/conventions";
import { afterEach, describe, expect, it } from "vitest";
import { ROOT } from "./pull-plan.ts";
import { COMMAND_TIME } from "./start-fixtures.ts";

const folders: string[] = [];
afterEach(() => folders.splice(0).forEach((each) => rmSync(each, { recursive: true, force: true })));

const makeFolder = (): string => {
  const folder = mkdtempSync(join(tmpdir(), "workflow-scripts-"));
  folders.push(folder);
  return folder;
};

/** This function gives the script of one step of a workflow of this repository. */
const scriptOf = (file: string, job: string, step: string): string => {
  const workflow = parseWorkflow(file, readFileSync(join(ROOT, ".github", "workflows", file), "utf8"));
  const found = workflow.jobs.find((each) => each.id === job)?.steps.find((each) => each.label === step);
  if (found === undefined || found.run === "") throw new Error(`The job ${job} of ${file} has no script "${step}".`);
  return found.run;
};

interface Ran {
  readonly status: number | null;
  readonly text: string;
  readonly output: string;
}

/** This function runs a script in a folder with the flags of a step with the shell `bash`. */
const runScript = (script: string, cwd: string, env: Readonly<Record<string, string>>): Ran => {
  const files = makeFolder();
  const output = join(files, "output");
  const { status, stdout, stderr } = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", script], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, RUNNER_TEMP: files, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: join(files, "page.md"), ...env },
  });
  return { status, text: stdout + stderr, output: existsSync(output) ? readFileSync(output, "utf8") : "" };
};

/** This function runs one git command in a folder and gives its output. */
const git = (cwd: string, ...args: readonly string[]): string => {
  const { status, stdout, stderr } = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
  if (status !== 0) throw new Error(stderr);
  return stdout.trim();
};

describe("the workflow of the pin (start-pin.yml)", () => {
  const LIMITS = join("packages", "capacity", "limits");
  const TAIL = "alerts-tail-gate.limits.json";
  const URL = "https://github.com/metrograph-labs/alerts.git";

  it("names each app of the start limits one time, and no app of another owner", { timeout: COMMAND_TIME }, () => {
    const script = scriptOf("start-pin.yml", "apps", "The apps of the limits files");
    const own = runScript(script, ROOT, { GITHUB_REPOSITORY_OWNER: "metrograph-labs" });
    expect([own.status, own.output]).toEqual([0, `apps=[{"url":"${URL}","repo":"metrograph-labs/alerts","name":"alerts"}]\n`]);
    const other = runScript(script, ROOT, { GITHUB_REPOSITORY_OWNER: "another-owner" });
    expect([other.status, other.output]).toEqual([0, "apps=[]\n"]);
  });

  /** This function makes a repository with two commits of the limits files, and an app whose pin is the first commit or `pin`. */
  const setup = (pin?: string): { readonly folder: string; readonly head: string; readonly path: string } => {
    const folder = makeFolder();
    mkdirSync(join(folder, LIMITS), { recursive: true });
    cpSync(join(ROOT, LIMITS, TAIL), join(folder, LIMITS, TAIL));
    git(folder, "init", "-q");
    git(folder, "add", ".");
    git(folder, "commit", "-q", "-m", "one");
    const first = git(folder, "rev-parse", "HEAD");
    const text = readFileSync(join(folder, LIMITS, TAIL), "utf8");
    writeFileSync(join(folder, LIMITS, TAIL), text.replace(/"commit": "[0-9a-f]{40}"/, `"commit": "${"d".repeat(40)}"`));
    git(folder, "commit", "-q", "-a", "-m", "two");
    const path = join(folder, "app", ".github", "workflows", "start-gate.yml");
    mkdirSync(join(folder, "app", ".github", "workflows"), { recursive: true });
    writeFileSync(path, `jobs:\n  gate:\n    uses: metrograph-labs/capacity/.github/workflows/start-gate.yml@${pin ?? first}\n    with:\n      capacity: ${pin ?? first}\n`);
    return { folder, head: git(folder, "rev-parse", "HEAD"), path };
  };
  // The script starts the command from the root of the checkout. The command of this repository stands in for it.
  const script = scriptOf("start-pin.yml", "move", "The move of the pins").replaceAll("packages/lab/src/start-pin.main.ts", join(ROOT, "packages/lab/src/start-pin.main.ts"));

  it("moves the pin of an app to the commit with the new limits, and writes the text of the pull request", { timeout: COMMAND_TIME }, () => {
    const { folder, head, path } = setup();
    const temp = makeFolder();
    const ran = runScript(script, folder, { APP: URL, GITHUB_SHA: head, RUNNER_TEMP: temp });
    expect([ran.status, ran.output]).toEqual([0, `changed=["${TAIL}"]\n`]);
    expect(readFileSync(path, "utf8").match(new RegExp(head, "g"))).toHaveLength(2);
    expect(readFileSync(join(temp, "body.md"), "utf8")).toContain(TAIL);
  });

  it("stops for a pin that is not a commit of main, and moves no pin", { timeout: COMMAND_TIME }, () => {
    const pin = "e".repeat(40);
    const { folder, head, path } = setup(pin);
    const ran = runScript(script, folder, { APP: URL, GITHUB_SHA: head });
    expect(ran.status).toBe(1);
    expect(ran.text).toContain(`::error::The pin ${pin} is not a commit before ${head}.`);
    expect(readFileSync(path, "utf8")).toContain(pin);
  });
});

describe("the records of the gates (the action gate-record)", () => {
  const ACTION = "mark1russell7/template/.github/actions/gate-record";
  /** Each command of a gate that writes a record into GATE_RECORD_DIR (keepRecord). */
  const GATE = /node packages\/lab\/src\/(?:gate\.main\.ts|start-law-gate\.main\.ts|bench-scale\.main\.ts gate) /;
  const files = readdirSync(join(ROOT, ".github", "workflows")).filter((name) => name.endsWith(".yml"));
  const jobs = files.flatMap((file) =>
    parseWorkflow(file, readFileSync(join(ROOT, ".github", "workflows", file), "utf8"))
      .jobs.filter((job) => job.steps.some((step) => GATE.test(step.run)))
      .map((job) => ({ file, job })),
  );

  it("each job with a gate starts the record before the gate, and keeps it after the gate, also when the gate blocks", () => {
    const names = jobs.map(({ file, job }) => `${file} ${job.id}`).sort();
    expect(names).toEqual(["lab.yml bench-again-gate", "lab.yml bench-final", "lab.yml bench-gate", "lab.yml gate", "lab.yml gate-final", "start-law-gate.yml gate"]);
    for (const { file, job } of jobs) {
      const at = (mode: string): number => job.steps.findIndex((step) => step.uses.startsWith(ACTION) && step.with["mode"] === mode);
      const gate = job.steps.findIndex((step) => GATE.test(step.run));
      expect([file, job.id, at("start") >= 0 && at("start") < gate, at("upload") > gate, job.steps[at("upload")]?.if]).toEqual([file, job.id, true, true, "always()"]);
    }
  });

  it("no job downloads its records into the folder gate-records, because the action empties that folder", () => {
    const paths = jobs.flatMap(({ job }) => job.steps.map((step) => step.with["path"] ?? "")).filter((each) => each !== "");
    expect(paths.length).toBeGreaterThanOrEqual(jobs.length);
    expect(paths.filter((each) => each.endsWith("/gate-records"))).toEqual([]);
  });
});

describe("the weekly refresh of the measured runs (runner-load.yml)", () => {
  const script = scriptOf("runner-load.yml", "refresh", "The change of the option");

  /** This function runs the script of the change in a repository with one package.json. The program `gh` of the test tells the count of open pull requests. */
  const change = (options: { readonly fits: string; readonly changed: boolean; readonly open?: number }): Ran => {
    const folder = makeFolder();
    writeFileSync(join(folder, "package.json"), "{}\n");
    git(folder, "init", "-q");
    git(folder, "add", ".");
    git(folder, "commit", "-q", "-m", "one");
    if (options.changed) writeFileSync(join(folder, "package.json"), '{ "runs": [] }\n');
    const bin = makeFolder();
    writeFileSync(join(bin, "gh"), `#!/bin/sh\necho ${String(options.open ?? 0)}\n`, { mode: 0o755 });
    return runScript(script, folder, { FITS: options.fits, GITHUB_REPOSITORY: "owner/name", PATH: `${bin}:${process.env["PATH"] ?? ""}` });
  };

  it("opens a pull request for new values that are within the share", { timeout: COMMAND_TIME }, () => {
    const ran = change({ fits: "true", changed: true });
    expect([ran.status, ran.output]).toEqual([0, "open=true\n"]);
  });

  it.each(["false", ""])("opens no pull request and gives a warning when the output fits is \"%s\"", { timeout: COMMAND_TIME }, (fits) => {
    const ran = change({ fits, changed: true });
    expect([ran.status, ran.output]).toEqual([0, "open=false\n"]);
    expect(ran.text).toContain("::warning title=runner-load::");
  });

  it("opens no pull request for the same values, and none while a refresh is open", { timeout: COMMAND_TIME }, () => {
    const same = change({ fits: "true", changed: false });
    const second = change({ fits: "true", changed: true, open: 1 });
    for (const ran of [same, second]) {
      expect([ran.status, ran.output]).toEqual([0, "open=false\n"]);
      expect(ran.text).not.toContain("::warning");
    }
  });
});
