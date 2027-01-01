/**
 * The command of the bench of the scale query. The workflow `lab.yml` starts it. Only CI times a bench.
 *
 * ```text
 * node src/bench-scale.main.ts cases
 * node src/bench-scale.main.ts measure --case <id> --base <commit> --out <folder> [--slot <n>] [--try <n>] [--rounds <count>]
 * node src/bench-scale.main.ts gate --records <folder> [--limit <ratio>] [--noise-cap <log ratio>] [--changes <file>]
 *   [--again-out <file>] [--again <folder>] [--latest]
 * node src/bench-scale.main.ts limits --runs <folder> [--out <file>]
 * node src/bench-scale.main.ts runs --list <file> --runs <folder>
 * ```
 *
 * - `cases` prints the matrix of the bench jobs as JSON: `BENCH_SLOTS` entries for each case, each with its slot and its index.
 * - `measure` makes a git worktree of the base commit and a git worktree of `HEAD`, and installs each one (`measureBench`).
 *   Thus it times commits: a change that is not in a commit is not in the head arm. Then it times one case with `freshArms` of
 *   `@mark1russell7/rigor-bench`. Each round starts one fresh child for the base, the head and a second base child.
 *   The two base children are the A/A pair. The command also operates the case once in this process on each commit, and compares the hashes of the two values.
 *   It writes the record `bench.json` into the folder `--out`, with the slot and the try of the job. The default rounds are `BENCH_ROUNDS`.
 * - `gate` reads each record in the folder `--records` and its subfolders. It gives the verdict of the claim "the head is not
 *   slower than the A/A arm by more than `--limit` times" for each case with `benchRead`, and writes a summary into
 *   `GITHUB_STEP_SUMMARY`. The exit code is 1 when the gate does not pass or when a case has no record. The summary names
 *   each case whose value the head changes.
 * - When the base and the head are the same commit, the run is an A/A proof. Then the gate reads the claim in the two directions:
 *   a head that is faster than the base by more than the limit fails too.
 * - The file `--changes` gives the changes of value that the head makes on purpose. The default is `packages/lab/bench-changes.json`.
 *   The gate does not time such a case against the base. A change of value that the file does not name gives the exit code 1.
 * - With `--again-out`, a gate with no read of some cases does not decide. It writes the matrix `again` of `benchAgainOf` into the
 *   file of the outputs of the job. Its fresh jobs take each slot of these cases to their next look.
 *   A job above the noise cap gets a new job on a new runner, which replaces it. A case beyond the limit is not measured again.
 * - With `--again`, the gate adds the records of that folder to the rounds of their slots.
 * - With `--again` and `--again-out`, the gate is the gate of the second try. Its matrix `again` is the last try, `BENCH_TRIES`,
 *   and it takes each case with no read to the last look. The gate after the last try has no `--again-out`, thus it decides.
 * - With `--latest`, the gate reads only the latest try of each artifact folder `<name>-<attempt>` (`latestAttempts`).
 *   This gate decides.
 * - The noise cap of the gate comes from `packages/lab/bench-limits.json`. The option `--noise-cap` replaces it.
 * - `limits` reads the records of each subfolder of `--runs`. The workflow `bench-limits.yml` starts it in CI. Each subfolder holds the records of one CI run, from
 *   `gh run download <run> -p "bench-*"`. The command writes the limits of 5 or more runs into the file `--out`.
 * - `runs` tells which Lab runs of the file `--list` give the limits, and why each other run does not (`benchRunReads`). The file is
 *   the output of `gh run list -w lab.yml --json databaseId,headBranch`. The last line is the command that comes next. A run of `main`
 *   with no subfolder, or with a file that the command cannot read, is not read. Its reason tells which one.
 */
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gateLine, jobModels, writeGateLine } from "@mark1russell7/rigor-bench";
import { errorMessage } from "@mark1russell7/text";
import { benchRecordCases, keepRecord } from "./gate-records.ts";
import { measureBench } from "./bench-run.ts";
import {
  BENCH_CHANGES,
  BENCH_LIMIT,
  BENCH_LIMITS,
  BENCH_RECORD,
  BENCH_ROUNDS,
  BENCH_SLOTS,
  BENCH_TRIES,
  benchCases,
  benchAgainOf,
  benchGate,
  benchLimitsOf,
  benchNotesOf,
  benchRunReads,
  benchRunsSummaryOf,
  benchSummaryOf,
  readBenchChanges,
  readBenchLimits,
  readBenchRecords,
  type BenchRecord,
  type LabRun,
} from "./bench-scale.ts";
import { readCompositions, readLaws } from "./jobs.ts";

/** This folder is the root of the repository of this command. */
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** This file is the child of each arm. */
const CHILD = fileURLToPath(new URL("./bench-scale.child.ts", import.meta.url));

/** This folder holds the files of the package capacity. Each arm reads its laws and its compositions. */
const CAPACITY = fileURLToPath(new URL("../../capacity/", import.meta.url));

const USAGE = [
  "node src/bench-scale.main.ts cases",
  "node src/bench-scale.main.ts measure --case <id> --base <commit> --out <folder> [--slot <n>] [--try <n>] [--rounds <count>]",
  "node src/bench-scale.main.ts gate --records <folder> [--limit <ratio>] [--noise-cap <log ratio>] [--changes <file>] [--again-out <file>] [--again <folder>] [--latest]",
  "node src/bench-scale.main.ts limits --runs <folder> [--out <file>]",
  "node src/bench-scale.main.ts runs --list <file> --runs <folder>",
].join("\n");

const catalogOf = () => ({ laws: readLaws(join(CAPACITY, "laws")), compositions: readCompositions(join(CAPACITY, "compositions")) });

const positive = (text: string | undefined, name: string): number | undefined => {
  if (text === undefined) return undefined;
  const value = Number(text);
  if (!(Number.isFinite(value) && value > 0)) throw new Error(`The value of ${name}, "${text}", is not a number above 0.`);
  return value;
};

const cases = (): void => {
  const matrix = benchCases(catalogOf()).flatMap((each, position) =>
    Array.from({ length: BENCH_SLOTS }, (_, index) => ({ case: each.id, slot: index + 1, index: position * BENCH_SLOTS + index })),
  );
  process.stdout.write(`${JSON.stringify(matrix)}\n`);
};

const measure = async (args: readonly string[]): Promise<void> => {
  const { values } = parseArgs({ args: [...args], options: { case: { type: "string" }, base: { type: "string" }, out: { type: "string" }, slot: { type: "string" }, try: { type: "string" }, rounds: { type: "string" } } });
  if (values.case === undefined || values.base === undefined || values.out === undefined) throw new Error(`The command needs --case, --base and --out.\n${USAGE}`);
  const rounds = positive(values.rounds, "--rounds") ?? BENCH_ROUNDS;
  const slot = positive(values.slot, "--slot") ?? 1;
  const tried = positive(values.try, "--try") ?? 1;
  if (!Number.isInteger(slot) || slot > BENCH_SLOTS) throw new Error(`The slot ${slot} is not a whole number from 1 to ${BENCH_SLOTS}.`);
  const found = benchCases(catalogOf()).find((each) => each.id === values.case);
  if (found === undefined) throw new Error(`The bench has no case "${values.case}".`);
  const scratch = mkdtempSync(join(tmpdir(), "bench-scale-"));
  try {
    const record = await measureBench({
      repo: ROOT,
      base: values.base,
      scratch,
      command: ["node", CHILD],
      setup: [["pnpm", "install", "--frozen-lockfile"]],
      case: found,
      rounds,
      slot,
      try: tried,
      onProcess: (each) => process.stdout.write(`round ${each.round}, ${each.arm}: ${each.ms.toFixed(2)} ms\n`),
      onWarning: (warning) => process.stdout.write(`${warning}\n`),
    });
    mkdirSync(values.out, { recursive: true });
    writeFileSync(join(values.out, BENCH_RECORD), `${JSON.stringify(record, null, 1)}\n`);
    process.stdout.write(`The case ${found.id} has ${record.processes.length} children on ${record.env.cpu}. The base and the head give ${record.same ? "the same value" : "different values"}: ${record.hashes.base} and ${record.hashes.head}.\n`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
};

const gate = (args: readonly string[]): void => {
  const { values } = parseArgs({ args: [...args], options: { records: { type: "string" }, limit: { type: "string" }, "noise-cap": { type: "string" }, changes: { type: "string" }, again: { type: "string" }, "again-out": { type: "string" }, latest: { type: "boolean" } } });
  if (values.records === undefined) throw new Error(`The command needs --records.\n${USAGE}`);
  const limit = positive(values.limit, "--limit") ?? BENCH_LIMIT;
  const noiseCap = positive(values["noise-cap"], "--noise-cap") ?? readBenchLimits(join(ROOT, "packages", "lab", BENCH_LIMITS))?.noiseCap.limit;
  const latest = { latest: values.latest === true };
  const first = readBenchRecords(values.records, latest);
  const records = values.again === undefined ? first : [...first, ...readBenchRecords(values.again, latest)];
  const ids = benchCases(catalogOf()).map((each) => each.id);
  const changes = readBenchChanges(values.changes ?? join(ROOT, "packages", "lab", BENCH_CHANGES));
  const result = benchGate(records, ids, { limit, changes, ...(noiseCap === undefined ? {} : { noiseCap }) });
  const againOut = values["again-out"];
  const again = againOut === undefined ? [] : benchAgainOf(result, ids, values.again === undefined ? 2 : BENCH_TRIES);
  const againCases = [...new Set(again.map((each) => each.case))];
  const replaces = result.read.noisy.some((each) => each.use === "in the read" && againCases.includes(each.case)) ? "replace each noisy job and " : "";
  const againNote = again.length === 0 ? [] : [`The gate has no read of ${againCases.length} cases yet, so ${again.length} fresh jobs of the try ${again[0]?.try} ${replaces}take their slots to a later look: ${againCases.join(", ")}.`, ""];
  const text = [benchSummaryOf(result.read, result.commits), benchNotesOf(result), ...againNote].join("\n");
  process.stdout.write(text);
  const summary = process.env["GITHUB_STEP_SUMMARY"];
  if (summary) appendFileSync(summary, text);
  if (againOut !== undefined) {
    appendFileSync(againOut, `again=${JSON.stringify(again)}\n`);
  }
  // A later try decides, so this gate writes no gate line and no record, and it does not fail.
  if (again.length > 0) return;
  const title = "The bench of the scale query";
  const line = gateLine(result.read.cases, {
    title,
    enforced: true,
    models: jobModels(records.map((each) => ({ cpu: each.env.cpu }))),
  });
  writeGateLine(line, { summary: undefined });
  keepRecord({ gate: "bench-scale", title, enforced: true, cases: benchRecordCases(result) });
  if (result.read.gate.outcome !== "pass" || result.missing.length > 0 || result.unexplained.length > 0) process.exitCode = 1;
};

/** This function gives a value for each subfolder of a folder, from its path. The name of a subfolder is the id of its CI run. */
const byRun = <T>(folder: string, read: (path: string) => T): ReadonlyMap<string, T> =>
  new Map(
    readdirSync(folder, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => [entry.name, read(join(folder, entry.name))] as const),
  );

/** This function gives the bench records of the latest tries of a run. It throws an `Error` for a file that it cannot read. */
const recordsOf = (path: string): readonly BenchRecord[] => readBenchRecords(path, { latest: true });

/** This function gives the records of a run, or the `Error` of the read. Thus one bad file does not hide the other runs. */
const recordsOrFault = (path: string): readonly BenchRecord[] | Error => {
  try {
    return recordsOf(path);
  } catch (error: unknown) {
    return error instanceof Error ? error : new Error(errorMessage(error));
  }
};

/** The command `runs`: the Lab runs that give the limits, and the reason of each other run. */
const runs = (args: readonly string[]): void => {
  const { values } = parseArgs({ args: [...args], options: { list: { type: "string" }, runs: { type: "string" } } });
  if (values.list === undefined || values.runs === undefined) throw new Error(`The command needs --list and --runs.\n${USAGE}`);
  const list = JSON.parse(readFileSync(values.list, "utf8")) as readonly LabRun[];
  process.stdout.write(benchRunsSummaryOf(benchRunReads(list, byRun(values.runs, recordsOrFault))));
};

/** The command `limits`: the limits of the gate from the records of earlier CI runs. */
const limits = (args: readonly string[]): void => {
  const { values } = parseArgs({ args: [...args], options: { runs: { type: "string" }, out: { type: "string" } } });
  if (values.runs === undefined) throw new Error(`The command needs --runs.\n${USAGE}`);
  const found = benchLimitsOf(byRun(values.runs, recordsOf));
  const out = values.out ?? join(ROOT, "packages", "lab", BENCH_LIMITS);
  const before = readBenchLimits(out);
  writeFileSync(out, `${JSON.stringify(found, null, 2)}\n`);
  process.stdout.write(
    `The noise cap is ${found.noiseCap.limit}: the worst A/A spread ${found.noiseCap.worst.toFixed(4)} plus the spread ${found.noiseCap.spread.toFixed(4)}, from ${found.jobs} jobs of ${found.rounds} rounds or more in ${found.runs.length} runs.\n`,
  );
  if (before !== undefined) process.stdout.write(`The noise cap before is ${before.noiseCap.limit}, from ${before.jobs} jobs of ${before.runs.length} runs.\n`);
};

const main = async (): Promise<void> => {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "cases") return cases();
  if (command === "measure") return measure(rest);
  if (command === "gate") return gate(rest);
  if (command === "limits") return limits(rest);
  if (command === "runs") return runs(rest);
  throw new Error(`The command "${command ?? ""}" is not a command of the bench.\n${USAGE}`);
};

try {
  await main();
} catch (error: unknown) {
  process.stderr.write(`${errorMessage(error)}\n`);
  process.exitCode = 1;
}
