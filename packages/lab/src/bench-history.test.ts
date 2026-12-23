import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { benchHistory, benchSkipReason, benchVerdictOf, earlierRuns, jobsOfNeeds, lastVerdict, type ApiPages, type JobEnd, type PullFacts } from "./bench-history.ts";

const PULL: PullFacts = { repo: "o/r", branch: "fix/a b", headRepo: "o/r", created: Date.parse("2026-12-20T00:00:00Z"), run: 100 };

interface Run {
  readonly id: number;
  readonly event?: "pull_request" | "workflow_dispatch";
  readonly jobs?: readonly JobEnd[];
  readonly at?: string;
  readonly repo?: string;
  readonly title?: string;
}

const RED: readonly JobEnd[] = [{ name: "Lab / bench-gate", conclusion: "failure" }, { name: "Lab / bench-final", conclusion: "skipped" }];
const GREEN: readonly JobEnd[] = [{ name: "Lab / bench-gate", conclusion: "success" }, { name: "Lab / bench-final", conclusion: "skipped" }];
const SKIPPED: readonly JobEnd[] = [{ name: "Lab / bench-gate", conclusion: "skipped" }, { name: "Lab / bench-final", conclusion: "skipped" }];

const recordsOf = (runs: readonly Run[], event: string): readonly unknown[] =>
  runs.filter((run) => (run.event ?? "pull_request") === event).map((run) => ({
    id: run.id,
    head_sha: String(run.id).padStart(40, "a"),
    html_url: `https://github.com/o/r/actions/runs/${run.id}`,
    created_at: run.at ?? "2026-12-21T00:00:00Z",
    head_repository: { full_name: run.repo ?? "o/r" },
    display_title: run.title ?? "Lab",
  }));

/** This function gives a reader of the API over some runs, and the paths that it read. Each element is on a page of its own. */
const apiOf = (runs: readonly Run[]): { readonly api: ApiPages; readonly paths: string[] } => {
  const paths: string[] = [];
  const api: ApiPages = async (path) => {
    paths.push(path);
    const event = /[?&]event=(\w+)/u.exec(path)?.[1];
    if (event !== undefined) return [{ workflow_runs: [] }, ...recordsOf(runs, event).map((run) => ({ workflow_runs: [run] }))];
    const id = Number(/runs\/(\d+)\/jobs/u.exec(path)?.[1]);
    return (runs.find((run) => run.id === id)?.jobs ?? SKIPPED).map((job) => ({ jobs: [{ name: job.name, conclusion: job.conclusion ?? null }] }));
  };
  return { api, paths };
};

/** This function gives the context `needs` of a run that skipped its bench. */
const needsOf = (results: Readonly<Record<string, string>> = {}, outputs: Readonly<Record<string, Readonly<Record<string, string>>>> = {}): unknown =>
  Object.fromEntries(
    Object.entries({ changes: "success", plan: "success", bench: "skipped", "bench-gate": "skipped", "bench-final": "skipped", ...results }).map(([job, result]) => [job, { result, outputs: outputs[job] ?? {} }]),
  );

const SKIP = { event: "pull_request", start: "none", needs: needsOf({ plan: "skipped" }) };

describe("the verdict of the bench of a run", () => {
  it.each<[string, string | undefined, string | undefined, "green" | "red" | undefined]>([
    ["a gate that passed at its first look", "success", "skipped", "green"],
    ["a second try that passed", "success", "success", "green"],
    ["a gate that failed", "failure", "skipped", "red"],
    ["a second try that failed", "success", "failure", "red"],
    ["a gate past its time limit", "timed_out", "skipped", "red"],
    ["a cancelled second try", "success", "cancelled", undefined],
    ["a second try in progress", "success", undefined, undefined],
    ["a cancelled gate", "cancelled", "skipped", undefined],
    ["a skipped bench", "skipped", "skipped", undefined],
  ])("%s", (_, gate, final, verdict) => {
    // A called workflow writes its caller before the name of the job, and a dispatch does not.
    for (const prefix of ["Lab / ", ""]) expect(benchVerdictOf([{ name: `${prefix}bench-gate`, conclusion: gate }, { name: `${prefix}bench-final`, conclusion: final }])).toBe(verdict);
  });

  it.each<[string, string | undefined, string | undefined, "green" | "red" | undefined]>([
    ["a second try that passed", "success", "skipped", "green"],
    ["a second try beyond the limit", "failure", "skipped", "red"],
    ["a last try that passed", "success", "success", "green"],
    ["a last try with no read", "success", "failure", "red"],
    ["a last try in progress", "success", undefined, undefined],
    ["a cancelled gate of the second try", "cancelled", "skipped", undefined],
    ["a cancelled last try", "success", "cancelled", undefined],
  ])("with a gate after the second try: %s", (_, again, final, verdict) => {
    const jobs = [{ name: "Lab / bench-gate", conclusion: "success" }, { name: "Lab / bench-again-gate", conclusion: again }, { name: "Lab / bench-final", conclusion: final }];
    expect(benchVerdictOf(jobs)).toBe(verdict);
    const needs = Object.fromEntries(jobs.map((job) => [job.name.replace("Lab / ", ""), { result: job.conclusion }]));
    expect(benchVerdictOf(jobsOfNeeds(needs))).toBe(verdict);
  });

  it("is undefined for a run with no Lab jobs", () => {
    expect(benchVerdictOf([{ name: "CI / checks", conclusion: "failure" }])).toBeUndefined();
  });
});

describe("the reason of a skipped bench", () => {
  it.each<[string, Parameters<typeof benchSkipReason>[0], string]>([
    ["no path of the Lab", SKIP, "the push did not touch their paths"],
    ["the smoke run", { ...SKIP, start: "smoke", needs: needsOf() }, "the push did not touch their paths"],
    ["two equal arms", { ...SKIP, start: "plans", needs: needsOf({}, { plan: { equal: "true" } }) }, "did not touch their paths. The base and the head load the same bytes"],
    ["the stamp of a pass", { ...SKIP, start: "plans", needs: needsOf({ plan: "skipped" }, { changes: { pass: "https://github.com/o/r/actions/runs/7" } }) }, "the same inputs passed in an earlier run, https://github.com/o/r/actions/runs/7"],
    ["a plan that failed", { ...SKIP, start: "gates", needs: needsOf({ plan: "failure" }) }, 'the job plan has the result "failure"'],
    ["the night", { event: "schedule", needs: needsOf() }, "the night starts no bench"],
    ["a dispatch with no bench", { event: "workflow_dispatch", needs: needsOf() }, "the dispatch asked for no bench"],
  ])("%s", (_, run, text) => {
    expect(benchSkipReason(run)).toContain(text);
  });

  it("is undefined when the bench started", () => {
    expect(benchSkipReason({ ...SKIP, start: "plans", needs: needsOf({ bench: "success" }) })).toBeUndefined();
  });
});

describe("the bench of the earlier heads", () => {
  const historyOf = (runs: readonly Run[]): ReturnType<typeof benchHistory> => benchHistory(SKIP, PULL, apiOf(runs).api);

  it("is red for a red bench with no green bench after it, over the heads that skipped it", async () => {
    const { ok, text } = await historyOf([{ id: 60, jobs: GREEN }, { id: 70, jobs: RED }, { id: 80 }, { id: 90 }]);
    expect(ok).toBe(false);
    expect(text).toContain("the push did not touch their paths");
    expect(text).toContain("https://github.com/o/r/actions/runs/70");
  });

  it("is not red after a green bench of a later head", async () => {
    const { ok, text } = await historyOf([{ id: 70, jobs: RED }, { id: 80, jobs: GREEN }, { id: 90 }]);
    expect(ok).toBe(true);
    expect(text).toContain("https://github.com/o/r/actions/runs/80");
  });

  it("is not red when no earlier head has a verdict", async () => {
    expect(await historyOf([{ id: 90 }])).toEqual({ ok: true, text: "The bench jobs were skipped: the push did not touch their paths. No earlier head of this pull request has a verdict of the bench." });
  });

  it("takes a dispatch with no named base, also after the current run, and not a dispatch with a named base", async () => {
    const bare = GREEN.map((job) => ({ ...job, name: job.name.replace("Lab / ", "") }));
    const red: Run = { id: 70, jobs: RED };
    expect((await historyOf([red, { id: 110, event: "workflow_dispatch", jobs: bare }])).ok).toBe(true);
    expect((await historyOf([red, { id: 110, event: "workflow_dispatch", jobs: bare, title: "Lab, the bench against abc" }])).ok).toBe(false);
  });

  it("leaves out the current run, a later run, a fork, and an earlier pull request of the same branch", async () => {
    const runs: readonly Run[] = [{ id: 100 }, { id: 101 }, { id: 90 }, { id: 80, repo: "fork/r" }, { id: 70, at: "2026-12-19T00:00:00Z" }];
    const { api, paths } = apiOf(runs);
    expect((await earlierRuns(PULL, api)).map((run) => run.id)).toEqual([90]);
    expect(paths[0]).toContain("branch=fix%2Fa%20b&");
  });

  it("reads the jobs of no run before the newest verdict", async () => {
    const { api, paths } = apiOf([{ id: 60, jobs: RED }, { id: 70, jobs: GREEN }, { id: 80 }]);
    expect((await lastVerdict(PULL, api))?.run.id).toBe(70);
    expect(paths.filter((path) => path.includes("/jobs"))).toEqual(["repos/o/r/actions/runs/80/jobs?per_page=100", "repos/o/r/actions/runs/70/jobs?per_page=100"]);
  });

  it("throws for an answer with no list, because no read is not a pass", async () => {
    await expect(benchHistory(SKIP, PULL, async () => [{ message: "Not Found" }])).rejects.toThrow('no correct list "workflow_runs"');
  });

  it("reads no earlier run when the bench of the run decided, or with no pull request", async () => {
    const { api, paths } = apiOf([{ id: 70, jobs: RED }]);
    const own = { ...SKIP, start: "plans", needs: needsOf({ bench: "success", "bench-gate": "success" }) };
    expect(await benchHistory(own, PULL, api)).toEqual({ ok: true, text: "The bench of this run is green." });
    expect((await benchHistory({ event: "schedule", needs: needsOf() }, undefined, api)).ok).toBe(true);
    expect(paths).toEqual([]);
  });
});

describe("the command bench-history.main.ts", () => {
  let folder = "";
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  /** This function starts the command with a false `gh` that gives the answer of `answers` for each path. */
  const start = (gh: string): SpawnSyncReturns<string> => {
    folder = mkdtempSync(join(tmpdir(), "bench-history-"));
    writeFileSync(join(folder, "gh"), `#!/bin/sh\n${gh}\n`);
    chmodSync(join(folder, "gh"), 0o755);
    const event = { pull_request: { created_at: "2026-12-20T00:00:00Z", head: { ref: "a", repo: { full_name: "o/r" } } } };
    writeFileSync(join(folder, "event.json"), JSON.stringify(event));
    return spawnSync(process.execPath, [fileURLToPath(new URL("./bench-history.main.ts", import.meta.url))], {
      encoding: "utf8",
      env: {
        PATH: `${folder}:${process.env["PATH"] ?? ""}`,
        GITHUB_EVENT_NAME: "pull_request",
        GITHUB_EVENT_PATH: join(folder, "event.json"),
        GITHUB_REPOSITORY: "o/r",
        GITHUB_RUN_ID: "100",
        GITHUB_STEP_SUMMARY: join(folder, "summary.md"),
        NEEDS: JSON.stringify(SKIP.needs),
        START: "none",
      },
    });
  };
  const list = JSON.stringify([{ workflow_runs: recordsOf([{ id: 70 }], "pull_request") }]);
  const answer = (jobs: readonly JobEnd[]): string => `case "$4" in\n*/jobs*) echo '${JSON.stringify([{ jobs }])}' ;;\n*event=pull_request*) echo '${list}' ;;\n*) echo '[{"workflow_runs":[]}]' ;;\nesac`;

  it("fails for a red bench, and its summary has the reason and the run", { timeout: 30_000 }, () => {
    const run = start(answer(RED));
    expect(run.status).toBe(1);
    expect(run.stdout).toMatch(/^::error title=The bench::/u);
    const summary = readFileSync(join(folder, "summary.md"), "utf8");
    expect(summary).toContain("the push did not touch their paths");
    expect(summary).toContain("https://github.com/o/r/actions/runs/70");
  });

  it("passes for a green bench", { timeout: 30_000 }, () => {
    const run = start(answer(GREEN));
    expect([run.status, run.stderr]).toEqual([0, ""]);
    expect(run.stdout).toMatch(/^::notice title=The bench::/u);
  });

  it("fails for an error of the API", { timeout: 30_000 }, () => {
    const run = start("echo 'HTTP 403' >&2; exit 1");
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("HTTP 403");
  });
});
