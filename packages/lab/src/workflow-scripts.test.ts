// The scripts of the workflows that open a pull request with no person (start-pin.yml, runner-load.yml, laws.yml, bench-limits.yml). Each test runs the script of a step
// as the runner does: with bash, the environment of the step and the files of this repository.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LIMITS_FORMAT } from "@mark1russell7/capacity";
import { parseWorkflow } from "@mark1russell7/conventions";
import { quantity } from "@mark1russell7/quantity";
import { afterEach, describe, expect, it } from "vitest";
import { ROOT } from "./pull-plan.ts";
import { COMMAND_TIME, START_GATE_PLAN, startJobsOf, startLimitJobsOf, writeStartJobs } from "./start-fixtures.ts";
import type { StartGate } from "./start-gate.ts";
import { startCaseOf, startLimitsOf } from "./start-limits.ts";
import { pinnedCommitOf } from "./start-pin.ts";
import { withArmCommit } from "./plan.ts";

/** This folder has the workflows of the repository. */
const WORKFLOWS = join(ROOT, ".github", "workflows");

const folders: string[] = [];
afterEach(() => folders.splice(0).forEach((each) => rmSync(each, { recursive: true, force: true })));

const makeFolder = (): string => {
  const folder = mkdtempSync(join(tmpdir(), "workflow-scripts-"));
  folders.push(folder);
  return folder;
};

/** This function gives the script of one step of a workflow of this repository. */
const scriptOf = (file: string, job: string, step: string): string => {
  const workflow = parseWorkflow(file, readFileSync(join(WORKFLOWS, file), "utf8"));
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

describe("the limits that the start gate of an app reads (start-gate.yml)", () => {
  const LIMITS = join("packages", "capacity", "limits");
  const START = "alerts-start-gate.limits.json";
  const HEAD = "a".repeat(40);
  const text = readFileSync(join(WORKFLOWS, "start-gate.yml"), "utf8");
  const checkouts = parseWorkflow("start-gate.yml", text).jobs.flatMap((job) => job.steps.filter((step) => step.uses === "actions/checkout").map((step) => ({ job: job.id, ref: step.with["ref"] })));

  /** This function gives the text of the limits file of the fixture, with a budget of the peak memory at each point. */
  const limitsText = (peak: number): string => {
    const limits = startLimitsOf(START_GATE_PLAN, startLimitJobsOf());
    const points = limits.points.map((each) => each.id);
    const ceiling = { kind: "amount", amount: quantity(peak, "B") };
    return JSON.stringify({ ...limits, budgets: [{ points, limits: { format: LIMITS_FORMAT, id: "budget", title: "The budget of the app", limits: [{ id: "start.peak", measure: "start.peak", ceiling, headroom: 0 }] } }] });
  };

  it("checks out this repository at the pin of the app in each job", () => {
    expect(text).toContain("\n  CAPACITY: ${{ inputs.capacity || github.sha }}\n");
    expect(checkouts.map(({ job }) => job)).toEqual(["plan", "lab", "gate", "lab-again", "gate-again"]);
    for (const { ref } of checkouts) expect(ref).toBe("${{ env.CAPACITY }}");
  });

  it("reads new limits only after the pin of the app moves", { timeout: COMMAND_TIME }, () => {
    // The repository has two commits: the peaks of the head are 300 to 308 MB, thus the first budget holds them and the second does not.
    const origin = makeFolder();
    mkdirSync(join(origin, LIMITS), { recursive: true });
    const commit = (peak: number): string => {
      writeFileSync(join(origin, LIMITS, START), limitsText(peak));
      git(origin, "add", ".");
      git(origin, "commit", "-q", "-m", String(peak));
      return git(origin, "rev-parse", "HEAD");
    };
    git(origin, "init", "-q");
    const first = commit(400_000_000);
    const path = join(origin, "app", ".github", "workflows", "start-gate.yml");
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, `jobs:\n  gate:\n    uses: metrograph-labs/capacity/.github/workflows/start-gate.yml@${first}\n    with:\n      capacity: ${first}\n`);
    const pin = (): string => pinnedCommitOf([{ path, text: readFileSync(path, "utf8") }]);

    const records = makeFolder();
    const armed = startCaseOf(withArmCommit(START_GATE_PLAN, { arm: "main", commit: HEAD }), START_GATE_PLAN.cases[0]!.id);
    writeStartJobs(records, startJobsOf(5, 60, (record) => ({ ...record, case: armed })));
    const script = scriptOf("start-gate.yml", "gate", "The start gate").replaceAll("packages/lab/src/start-gate.main.ts", join(ROOT, "packages/lab/src/start-gate.main.ts"));
    /** This function does the job gate of the app: a checkout at the ref of the workflow, and then the script of the gate in it. */
    const gate = (): Ran => {
      const checkout = makeFolder();
      const ref = checkouts.find(({ job }) => job === "gate")?.ref === "${{ env.CAPACITY }}" ? pin() : "HEAD";
      git(checkout, "clone", "-q", "--no-checkout", origin, ".");
      git(checkout, "checkout", "-q", ref);
      return runScript(script, checkout, { RECORDS: records, COMMIT: HEAD, BASE: "", COUNT: "5", LIMITS: START, ACCEPT: "false", START_MAIN: "main", RECORD: join(checkout, "start-gate.record.json") });
    };
    const before = gate();
    expect([before.status, before.text]).toEqual([0, expect.stringContaining("in 5 runs: pass")]);
    expect(before.output).toBe("again=false\n");

    // The new limits are on main, and the app still has its pin: the gate gives the same verdict.
    const second = commit(200_000_000);
    expect(pin()).toBe(first);
    expect(gate().text).toBe(before.text);

    const move = scriptOf("start-pin.yml", "move", "The move of the pins").replaceAll("packages/lab/src/start-pin.main.ts", join(ROOT, "packages/lab/src/start-pin.main.ts"));
    const moved = runScript(move, origin, { APP: "https://github.com/metrograph-labs/alerts.git", GITHUB_SHA: second });
    expect([moved.status, moved.output]).toEqual([0, `changed=["${START}"]\n`]);
    expect(pin()).toBe(second);
    const after = gate();
    expect([after.status, after.text]).toEqual([1, expect.stringContaining("above the budget of the app\\, 200000000 B")]);
  });

  it("starts the second look only for a gate that writes again=true, and its runs and records have names of their own", () => {
    const jobs = new Map(parseWorkflow("start-gate.yml", text).jobs.map((job) => [job.id, job]));
    const second = "${{ !cancelled() && needs.gate.result == 'success' && needs.gate.outputs.again == 'true' }}";
    expect(text.split("\n").filter((line) => line.trim() === `if: ${second}`)).toHaveLength(2);
    expect(text).toContain("\n      again: ${{ steps.gate.outputs.again }}\n");
    const namesOf = (job: string, action: string, key: string): readonly (string | undefined)[] => (jobs.get(job)?.steps ?? []).filter((step) => step.uses === action).map((step) => step.with[key]);
    const first = "lab-${{ matrix.plan }}-${{ matrix.run }}-${{ github.run_attempt }}";
    expect(namesOf("lab", "actions/upload-artifact", "name")).toEqual([first]);
    expect(namesOf("lab-again", "actions/upload-artifact", "name")).toEqual([`lab-again-${first.slice("lab-".length)}`]);
    // The pattern of the first look does not match a record of the second look: no plan has the name "again".
    expect(namesOf("gate", "actions/download-artifact", "pattern")).toEqual(["lab-${{ needs.plan.outputs.plan }}-*"]);
    expect(namesOf("gate-again", "actions/download-artifact", "pattern")).toEqual(["lab-${{ needs.plan.outputs.plan }}-*", "lab-again-${{ needs.plan.outputs.plan }}-*"]);
  });

  it("decides the second look with the records of both looks", { timeout: COMMAND_TIME }, () => {
    const temp = makeFolder();
    const armed = startCaseOf(withArmCommit(START_GATE_PLAN, { arm: "main", commit: HEAD }), START_GATE_PLAN.cases[0]!.id);
    for (const [folder, run] of [["first-records", 60], ["start-records", 61]] as const) writeStartJobs(join(temp, folder), startJobsOf(5, run, (record) => ({ ...record, case: armed })));
    const checkout = makeFolder();
    mkdirSync(join(checkout, LIMITS), { recursive: true });
    writeFileSync(join(checkout, LIMITS, START), limitsText(400_000_000));
    const script = scriptOf("start-gate.yml", "gate-again", "The start gate after the second look").replaceAll("packages/lab/src/start-gate.main.ts", join(ROOT, "packages/lab/src/start-gate.main.ts"));
    const record = join(checkout, "start-gate.record.json");
    const ran = runScript(script, checkout, { EARLIER: join(temp, "first-records"), RECORDS: join(temp, "start-records"), COMMIT: HEAD, BASE: "", COUNT: "5", LIMITS: START, ACCEPT: "false", START_MAIN: "main", RECORD: record });
    expect([ran.status, ran.text, ran.output]).toEqual([0, expect.stringContaining("in 5 runs: pass"), ""]);
    const { gate } = JSON.parse(readFileSync(record, "utf8")) as { readonly gate: StartGate };
    expect(gate.earlier?.map((each) => each.id)).toEqual([1, 2, 3, 4, 5].map((job) => `60/${job}/1`));
  });
});

describe("the draft pull request of new laws (laws.yml)", () => {
  const script = scriptOf("laws.yml", "pull", "The files of the new laws");
  const START = "alerts-runtime/alerts-start-event/xeon-6975p-c/main/first/heap.law.json";
  const RATE = "node-http-service/rate/xeon-6975p-c/latency.p50.law.json";
  const TOGETHER = "node-http/xeon-6975p-c/cpu.composition.json";
  const COMMANDS = [
    "packages/lab/src/compose.main.ts",
    "packages/lab/src/start-line.main.ts line packages/capacity/limits/alerts-scale.line.json",
    "packages/lab/src/start-line.main.ts policy packages/capacity/limits/alerts.scale.json",
    "packages/lab/src/start-line.main.ts reach packages/capacity/limits/alerts-fold.reach.json packages/capacity/limits/alerts-burst.reach.json",
  ];

  /** This function runs the step in a repository with one law, for the files of a fit. A false `node` writes its arguments, and it fails for the word `fails`. */
  const runPull = (laws: Readonly<Record<string, string>>, { fit = "success", fails = "no word" } = {}) => {
    const folder = makeFolder();
    const temp = makeFolder();
    const bin = makeFolder();
    const write = (path: string, text: string): void => {
      mkdirSync(join(path, ".."), { recursive: true });
      writeFileSync(path, text);
    };
    write(join(folder, "packages/capacity/laws", RATE), "old");
    write(join(folder, "packages/capacity/compositions", TOGETHER), "old");
    git(folder, "init", "-q");
    git(folder, "add", ".");
    git(folder, "commit", "-q", "-m", "one");
    for (const [name, text] of Object.entries(laws)) write(join(temp, "laws", name), text);
    writeFileSync(join(bin, "node"), `#!/bin/sh\necho "$*" >> "${temp}/calls"\ncase "$*" in *"${fails}"*) echo "The base point is out of the range."; exit 1 ;; esac\n`, { mode: 0o755 });
    const ran = runScript(script, folder, { LAWS: join(temp, "laws"), RUNS: "1 2", FIT: fit, GITHUB_RUN_ID: "77", GITHUB_WORKSPACE: folder, RUNNER_TEMP: temp, PATH: `${bin}:${process.env["PATH"] ?? ""}` });
    const read = (name: string): string => (existsSync(join(temp, name)) ? readFileSync(join(temp, name), "utf8") : "");
    return { ...ran, body: read("body.md"), calls: read("calls").split("\n").filter(Boolean), law: readFileSync(join(folder, "packages/capacity/laws", RATE), "utf8"), folder };
  };

  it("opens no pull request for a fit with no law, and for laws that the repository has", () => {
    expect(runPull({})).toMatchObject({ status: 0, output: "open=false\n", body: "" });
    expect(runPull({ [RATE]: "old" })).toMatchObject({ status: 0, output: "open=false\n", calls: [] });
  });

  it("puts a new law in the package and names it in the text, and starts no command of alerts for another service", () => {
    const ran = runPull({ [RATE]: "new" });
    expect(ran).toMatchObject({ status: 0, output: "open=true\n", law: "new", calls: [] });
    expect(ran.body).toContain(`- \`${RATE}\`\n`);
    expect(ran.body).not.toContain("red");
  });

  it("puts a composition in the folder of the compositions, also with no new law", () => {
    const ran = runPull({ [TOGETHER]: "new" });
    expect(ran).toMatchObject({ status: 0, output: "open=true\n", law: "old", calls: [] });
    expect(readFileSync(join(ran.folder, "packages/capacity/compositions", TOGETHER), "utf8")).toBe("new");
    expect(existsSync(join(ran.folder, "packages/capacity/laws", TOGETHER))).toBe(false);
    expect(ran.body).toContain(`- \`${TOGETHER}\`\n`);
  });

  it("starts the commands of the README in their order for a law of alerts", () => {
    const ran = runPull({ [START]: "new" });
    expect(ran).toMatchObject({ status: 0, output: "open=true\n", calls: COMMANDS });
    const shown = readFileSync(join(ROOT, "packages/lab/README.md"), "utf8").split("### The files that new laws change")[1]?.split("```")[1] ?? "";
    expect(shown.match(/^node .*$/gm)?.map((line) => line.replace("node src/", "packages/lab/src/").replaceAll("../capacity/", "packages/capacity/"))).toEqual(COMMANDS);
  });

  it("opens the draft also for a red fit and for a command with an error, and its text tells each of them", () => {
    const ran = runPull({ [START]: "new" }, { fit: "failure", fails: "policy" });
    expect(ran).toMatchObject({ status: 0, output: "open=true\n", calls: COMMANDS });
    expect(ran.body).toContain("**The job of the fit is red.**");
    expect(ran.body).toContain(`- \`${COMMANDS[2]}\`: **an error**. The base point is out of the range.`);
    expect(ran.text).toContain("::warning title=laws::");
  });

  it("makes a draft against the branch of the dispatch, and never merges it", () => {
    const open = scriptOf("laws.yml", "pull", "The draft pull request");
    expect(open).toContain('gh pr create --draft -R "$GITHUB_REPOSITORY" --base "$GITHUB_REF_NAME"');
    expect(open).not.toContain("gh pr merge");
  });
});

describe("the noise cap of the bench (bench-limits.yml)", () => {
  const script = scriptOf("bench-limits.yml", "limits", "The bench records of the Lab runs");
  const RUNS = ["101", "102"];

  /** This function runs the download with a false `gh`, which gives `from` for each run and writes each call. */
  const runDownload = (runs: string, from: string) => {
    const temp = makeFolder();
    const bin = makeFolder();
    writeFileSync(join(bin, "gh"), `#!/bin/sh\nif [ "$1" = api ]; then echo "${from}"; else echo "$*" >> "${temp}/calls"; fi\n`, { mode: 0o755 });
    const ran = runScript(script, temp, { RUNS: runs, RECORDS: "records", GITHUB_REPOSITORY: "o/r", PATH: `${bin}:${process.env["PATH"] ?? ""}` });
    return { ...ran, calls: existsSync(join(temp, "calls")) ? readFileSync(join(temp, "calls"), "utf8").trim().split("\n") : [] };
  };

  it("downloads the bench records of each run into a folder with the id of the run", () => {
    const ran = runDownload(RUNS.join(" "), ".github/workflows/lab.yml main");
    expect([ran.status, ran.calls]).toEqual([0, RUNS.map((run) => `run download ${run} -R o/r -p bench-* -D records/${run}`)]);
  });

  it("refuses a run of another branch or workflow, and an id that is not a number", () => {
    expect(runDownload("101", ".github/workflows/lab.yml feat/x")).toMatchObject({ status: 1, calls: [], text: expect.stringContaining("is not a run of the Lab on main") });
    expect(runDownload("101", ".github/workflows/laws.yml main")).toMatchObject({ status: 1, calls: [] });
    expect(runDownload("10a", ".github/workflows/lab.yml main")).toMatchObject({ status: 1, calls: [], text: expect.stringContaining('The run id "10a" is not a number.') });
  });

  it("fails its step when the command gives an error, and makes only a draft", () => {
    const failed = runScript(scriptOf("bench-limits.yml", "limits", "The new noise cap"), ROOT, { RUNS: "101", RECORDS: makeFolder() });
    expect([failed.status, failed.text]).toEqual([1, expect.stringContaining("The limits need the records of 5 or more CI runs, and 0 runs have records.")]);
    const open = scriptOf("bench-limits.yml", "limits", "The draft pull request");
    expect(open).toContain("gh pr create --draft");
    expect(open).not.toContain("gh pr merge");
  });
});

describe("the weekly gate of the start laws (start-law-gate.yml)", () => {
  const FILE = "start-law-gate.yml";
  const HEAD = "a".repeat(40);
  const APP = "https://github.com/metrograph-labs/alerts.git";
  const PLANS = /^ {2}PLANS: (.+)$/m.exec(readFileSync(join(WORKFLOWS, FILE), "utf8"))?.[1] ?? "";
  /** This function writes a false program that writes its arguments into a file and gives one line. */
  const fakeProgram = (name: string, line: string): { readonly path: string; readonly calls: () => string } => {
    const bin = makeFolder();
    writeFileSync(join(bin, name), `#!/bin/sh\necho "$*" >> "${bin}/calls"\nprintf '%b\\n' "${line}"\n`, { mode: 0o755 });
    return { path: `${bin}:${process.env["PATH"] ?? ""}`, calls: () => (existsSync(join(bin, "calls")) ? readFileSync(join(bin, "calls"), "utf8").trim() : "") };
  };
  const plan = scriptOf(FILE, "plan", "The plans at the commit of the app");

  it("measures each plan 13 times at the head of the app, and gives the commit to the jobs", { timeout: COMMAND_TIME }, () => {
    const fake = fakeProgram("git", `${HEAD}\\tHEAD`);
    const ran = runScript(plan, ROOT, { PLANS, COMMIT: "", COUNT: "13", PATH: fake.path });
    expect([ran.status, fake.calls()]).toEqual([0, `ls-remote ${APP} HEAD`]);
    const [matrix = "", commit] = ran.output.trim().split("\n");
    expect(commit).toBe(`commit=${HEAD}`);
    const { include } = JSON.parse(matrix.replace(/^matrix=/, "")) as { readonly include: readonly { readonly plan: string; readonly run: number; readonly minutes: number }[] };
    expect(PLANS.split(",").map((id) => include.filter((job) => job.plan === id).map((job) => job.run))).toEqual(PLANS.split(",").map(() => Array.from({ length: 13 }, (_, index) => index + 1)));
    // A job of GitHub ends at 360 minutes.
    expect(Math.max(...include.map((job) => job.minutes))).toBeLessThanOrEqual(360);
  });

  it("takes a commit of a dispatch, and refuses a count that is not a whole number above 0", { timeout: COMMAND_TIME }, () => {
    const fake = fakeProgram("git", "no call");
    const commit = "b".repeat(40);
    const ran = runScript(plan, ROOT, { PLANS, COMMIT: commit, COUNT: "1", PATH: fake.path });
    expect([ran.status, fake.calls(), ran.output.includes(`commit=${commit}\n`)]).toEqual([0, "", true]);
    for (const COUNT of ["0", "1.5", "x"]) expect(runScript(plan, ROOT, { PLANS, COMMIT: commit, COUNT })).toMatchObject({ status: 1, output: "" });
  });

  it("gives each plan, the records and the commit to the command of the gate", () => {
    const fake = fakeProgram("node", "done");
    const ran = runScript(scriptOf(FILE, "gate", "The gate of the start laws"), ROOT, { PLANS, COMMIT: HEAD, RECORDS: "records", PATH: fake.path });
    const plans = PLANS.split(",").map((id) => `--plan ${id}`).join(" ");
    expect([ran.status, fake.calls()]).toEqual([0, `packages/lab/src/start-law-gate.main.ts ${plans} --runs records --commit ${HEAD}`]);
  });
});

describe("the records of the gates (the action gate-record)", () => {
  const ACTION = "mark1russell7/template/.github/actions/gate-record";
  /** Each command of a gate that writes a record into GATE_RECORD_DIR (keepRecord). */
  const GATE = /node packages\/lab\/src\/(?:gate\.main\.ts|start-law-gate\.main\.ts|bench-scale\.main\.ts gate) /;
  const files = readdirSync(WORKFLOWS).filter((name) => name.endsWith(".yml"));
  const jobs = files.flatMap((file) =>
    parseWorkflow(file, readFileSync(join(WORKFLOWS, file), "utf8"))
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
