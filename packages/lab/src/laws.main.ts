/**
 * The command of the laws. The workflow `laws.yml` starts it in CI, because the fit of the laws of a
 * plan takes minutes.
 *
 * ```text
 * node src/laws.main.ts fit --records <folder> [--records <folder>] --out <folder> [--runs <count>] [--seed <number>] [--before <folder>] [--plans <folder>]
 * node src/laws.main.ts history --laws <folder>
 * node src/laws.main.ts changes [--laws <folder>] [--baselines <folder>]
 * node src/laws.main.ts refit --law <id> [--law <id>] [--laws <folder>] [--runs <count>] [--seed <number>]
 * node src/laws.main.ts held-out --law <id> [--law <id>] [--laws <folder>] [--runs <count>] [--seed <number>]
 * node src/laws.main.ts edges [--laws <folder>] [--runs <count>] [--seed <number>]
 * node src/laws.main.ts waiting [--cpu <id>] [--laws <folder>] [--plan <id>] [--ref <branch>] [--jobs <count>]
 * ```
 *
 * - `fit` reads each manifest `timed.json` in each folder `--records` and in its subfolders, and the
 *   records of each manifest. The jobs of each plan with a law set give the laws of the plan
 *   (`lawsOf`). The jobs of the check `floor` give the noise of each law. The jobs of each plan with
 *   a start law set give its start laws (`startLawsOf`). The A/A pairs of the base give their noise.
 * - The idle records of each job give the idle bases (`idleBasesOf`). A measure with the net mark fits each point net of its base.
 *   The summary tells each bad idle record. A point with no idle base is a problem of its law.
 * - It writes each law into `<out>/<id>.law.json`, then it reads each file again with `readLaw`.
 * - Each law keeps its history: the constants of each run (`withHistory`). The folder `--plans` holds the plan files, and the default is the folder of the lab.
 *   The folder `--before` holds the older law files, and
 *   the default is the folder of the laws of `@mark1russell7/capacity`. A run of an older file stays in the history.
 * - The jobs of the plan `together` give a check of the composed laws (`togetherOf`). The check reads the laws of `--before` and the
 *   new laws. It writes the composition of each measure into `<out>/<id>.composition.json`, and the law of a pair of variables where the check finds one.
 * - The summary also has the CPU time of one round, one poll, one decision and one retry of the runner (`partCostsOf`).
 *   It also has the CPU time of one run, one step and one read of an open run of a workflow runner.
 * - When a CPU model has a law of each part, the command writes the weights of the stability border into `<out>/<subject>/border/<cpu>.border.json` (`borderWeightsOf`).
 *   The laws of the parts can come from this fit and from the folder `--before`. The summary then compares the cost of the runner from its
 *   parts with the cost from the pairs of the plan `overhead` (`overheadAgreementOf`). A cost that does not agree is a fact, not a problem.
 * - For each CPU model with a law of a part, the command writes the file `<out>/<subject>/parts/<cpu>.parts.json` (`partsFilesOf`).
 *   A new law of a part or of the overhead gives a new file, and the other laws come from the folder `--before`.
 *   It has the costs, their predictions and their sum, and the page of the site reads it. The summary names the cost that no law of a part holds.
 * - A noise floor with no limit gets its limit in the summary, from 5 floor jobs or more (`floorLimitsOf`).
 * - `history` adds the history to each law file of a folder that has the points of its fit and no history. It fits no new law.
 * - `refit` fits each law `--law` again from the points of its own file (`refitLaw`), and writes the file. It needs no Lab run.
 *   Use it after a change of `fitLaw` that changes the form of a law. The default folder is the folder of `@mark1russell7/capacity`.
 * - `held-out` reads each job of a law `--law` against a fit of the other jobs (`heldOutJobs`). It needs no Lab run and writes no file.
 *   The summary of `fit` has the same check of each new law. A law that does not hold is a fact of the summary, not a problem.
 * - `edges` gives each law with a shape at an end of its search (`lawEdgesOf`), and its state after the rule of `fitLaw` (`newStateOf`).
 *   It writes no file. A law with the fault gives the exit code 1.
 * - `changes` compares each law with its law from before the last raise of the packages (`changesFilesOf`). It writes the file
 *   `<laws>/changes/<cpu>.changes.json` of each CPU model. The command `fit` writes these files too.
 * - `waiting` gives the plans with no law on a CPU model, or with a law of other packages than the lockfile (`waitingPlans`). It also gives the
 *   commands that start their Lab runs, each with the floor plans of its laws. The default CPU id is `LAW_CPU`. It starts no run.
 *   With `--plan`, it gives only these plans, and it refuses a plan that does not wait. When the plan `together` waits, it also gives the state of
 *   each law of the ladders (`ladderLawsOf`).
 *   `--ref` is the branch of the runs, and the default is `main`. `--jobs` is the count of jobs of each plan, and the default is `LAW_PLAN_JOBS`.
 * - It writes a summary into `GITHUB_STEP_SUMMARY`. A problem, or no law, gives the exit code 1. A known
 *   problem (the field `known` of a measure) does not.
 * - `--runs` is the count of the bootstrap runs of each fit, and `--seed` is the seed of each fit.
 *   The defaults are the defaults of `fitLaw`.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { withHistory, type Composition, type Law } from "@mark1russell7/capacity";
import { readText, recordOf } from "@mark1russell7/optional/read";
import { errorMessage, escapeMarkdown } from "@mark1russell7/text";
import { agreementSummaryOf, borderLawsOf, borderPathOf, borderSummaryOf, borderWeightsOf, overheadAgreementOf } from "./border.ts";
import { floorLimitsOf, floorLimitsSummaryOf } from "./floor-limits.ts";
import { heldOutSummaryOf } from "./held-out.ts";
import { idleBasesOf } from "./idle.ts";
import { COMPOSITION_SUFFIX, LAW_SUFFIX, readCompositions, readJobs, readLawFile, readLaws } from "./jobs.ts";
import { changesFilesOf, changesSummaryOf } from "./law-changes.ts";
import { lawEdgesOf, lawEdgesSummaryOf, newStateOf } from "./law-edges.ts";
import { LAW_CPU, chosenWaiting, waitingPlans, waitingSummaryOf } from "./law-runs.ts";
import { CPU_IDS, lawsOf, lawsSummaryOf, type LawsOptions, type LawsProblem } from "./laws.ts";
import { LAW_PLAN_JOBS, readPlans, type Plan } from "./plan.ts";
import { lawFormsOf, refitLaw, type RefitOptions } from "./refit.ts";
import { startLawsOf } from "./start-laws.ts";
import { partsFilesOf, partsSumSummaryOf, slugOf } from "./parts-sum.ts";
import { partCostsOf, partSummaryOf } from "./parts.ts";
import { TOGETHER_PLAN, ladderLawsOf, ladderLawsSummaryOf, togetherOf, togetherSummaryOf } from "./together.ts";

/** This folder holds the plan files of the lab. */
const PLANS = fileURLToPath(new URL("../plans/", import.meta.url));

/** This folder holds the law files of the package capacity. The history of a new law starts from its file in this folder. */
const LAWS = fileURLToPath(new URL("../../capacity/laws/", import.meta.url));

/** This folder holds each law from before the last raise of the packages, with the package versions of its runs. Its file `causes.json` has the cause of each larger cost. */
const BASELINES = fileURLToPath(new URL("../baselines/", import.meta.url));

/** This folder holds the composition files of the package capacity. */
const COMPOSITIONS = fileURLToPath(new URL("../../capacity/compositions/", import.meta.url));

/** This file has the version of the harness of the lab. */
const MANIFEST = fileURLToPath(new URL("../package.json", import.meta.url));

const USAGE =
  "node src/laws.main.ts fit --records <folder> [--records <folder>] --out <folder> [--runs <count>] [--seed <number>] [--before <folder>] [--plans <folder>]\n" +
  "node src/laws.main.ts history --laws <folder>\n" +
  "node src/laws.main.ts changes [--laws <folder>] [--baselines <folder>]\n" +
  "node src/laws.main.ts refit --law <id> [--law <id>] [--laws <folder>] [--runs <count>] [--seed <number>]\n" +
  "node src/laws.main.ts held-out --law <id> [--law <id>] [--laws <folder>] [--runs <count>] [--seed <number>]\n" +
  "node src/laws.main.ts edges [--laws <folder>] [--runs <count>] [--seed <number>]\n" +
  "node src/laws.main.ts waiting [--cpu <id>] [--laws <folder>] [--plan <id>] [--ref <branch>] [--jobs <count>]";

/** This function writes a law into its file, then it reads the file again. */
const writeLaw = (file: string, law: Law): void => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(law, null, 2)}\n`);
  readLawFile(file);
};

/** This function writes a composition into its file, then it reads each composition of the folder again. */
const writeComposition = (out: string, composition: Composition): void => {
  const file = join(out, `${composition.id}${COMPOSITION_SUFFIX}`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(composition, null, 2)}\n`);
  readCompositions(dirname(file));
};

/** This function gives a whole number from an option, or it throws. */
const wholeOf = (name: string, text: string | undefined): number | undefined => {
  if (text === undefined) return undefined;
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`--${name} is not a whole number of 1 or more: ${text}`);
  return value;
};

/** This function gives the plans of the folder, or it throws with each problem of a plan file. */
const plansOf = (folder: string = PLANS): readonly Plan[] => {
  const { plans, problems } = readPlans(folder);
  if (problems.length > 0) throw new Error(`The plan files have problems:\n${problems.map((each) => `  ${each.path}: ${each.message}`).join("\n")}`);
  return plans;
};

const fit = (args: readonly string[]): void => {
  const { values } = parseArgs({
    args: [...args],
    options: { records: { type: "string", multiple: true }, out: { type: "string" }, runs: { type: "string" }, seed: { type: "string" }, before: { type: "string", default: LAWS }, plans: { type: "string", default: PLANS } },
  });
  const { records: folders, out } = values;
  if (folders === undefined || folders.length === 0 || out === undefined) throw new Error(`The command needs --records and --out.\n${USAGE}`);
  const runs = wholeOf("runs", values.runs);
  const seed = wholeOf("seed", values.seed);
  const plans = plansOf(values.plans);
  const jobs = folders.flatMap((folder) => readJobs(folder));
  const idle = idleBasesOf(jobs);
  const options: LawsOptions = { ...(runs === undefined ? {} : { runs }), ...(seed === undefined ? {} : { seed }), idle: idle.bases };
  const floors = jobs.map((job) => job.timed);
  const summaries: string[] = [];
  const fresh: Law[] = [];
  let count = 0;
  let failed = false;
  for (const plan of plans) {
    const own = jobs.filter((job) => job.timed.plan === plan.id);
    if ((plan.laws === undefined && plan.startLaws === undefined) || own.length === 0) continue;
    const result = plan.startLaws === undefined ? lawsOf(plan, own, floors, options) : startLawsOf(plan, own, options);
    for (const { law } of result.laws) {
      const name = `${law.id}${LAW_SUFFIX}`;
      const older = join(values.before, name);
      const next = withHistory(law, existsSync(older) ? readLawFile(older) : undefined);
      writeLaw(join(out, name), next);
      fresh.push(next);
    }
    count += result.laws.length;
    failed ||= result.problems.length > 0;
    summaries.push(lawsSummaryOf(plan.id, result));
  }
  const seen = fresh.filter((law) => law.points !== undefined);
  if (seen.length > 0) summaries.push(heldOutSummaryOf(seen, seed === undefined ? {} : { seed }));
  const catalog = existsSync(values.before) ? readLaws(values.before) : [];
  const parts = partCostsOf(fresh);
  if (parts.costs.length + parts.problems.length > 0) summaries.push(partSummaryOf(parts));
  failed ||= parts.problems.length > 0;
  const writeData = (path: string, value: object): void => {
    const file = join(out, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  };
  const { files, sums } = partsFilesOf(fresh, catalog);
  for (const [path, value] of files) writeData(path, value);
  if (files.size > 0) summaries.push(partsSumSummaryOf(sums));
  failed ||= sums.problems.length > 0;
  if (parts.costs.length > 0) {
    const read = borderLawsOf(fresh, catalog);
    const border = borderWeightsOf(read);
    for (const weights of border.weights) writeData(borderPathOf(weights), weights);
    failed ||= border.problems.length > 0;
    summaries.push(borderSummaryOf(border));
    if (border.weights.length > 0) {
      const agreement = overheadAgreementOf(border.weights, read);
      failed ||= agreement.problems.length > 0;
      summaries.push(agreementSummaryOf(agreement));
    }
  }
  const slugs = new Set(fresh.map((law) => slugOf(law.id)));
  const newer = new Map([...catalog, ...fresh].filter((law) => slugs.has(slugOf(law.id))).map((law) => [law.id, law]));
  for (const [path, value] of changesFilesOf([...newer.values()], readLaws(BASELINES), causesOf(BASELINES))) {
    writeData(path, value);
    summaries.push(changesSummaryOf(value));
  }
  const held = jobs.filter((job) => job.timed.plan === TOGETHER_PLAN);
  if (held.length > 0) {
    const laws = new Map([...catalog, ...fresh].map((law) => [law.id, law]));
    const together = togetherOf(held, [...laws.values()], options);
    for (const { composition, law } of together.results) {
      writeComposition(out, composition);
      if (law !== undefined) writeLaw(join(out, `${law.id}${LAW_SUFFIX}`), law);
    }
    count += together.results.length;
    failed ||= together.problems.length > 0;
    summaries.push(togetherSummaryOf(together));
  }
  if (summaries.length === 0) summaries.push(`No job of the ${jobs.length} jobs of the records is a job of a plan with a law set or a start law set.\n`);
  const skippedFloors: LawsProblem[] = [];
  const limits = floorLimitsSummaryOf(floorLimitsOf(floors, undefined, skippedFloors), skippedFloors);
  if (limits !== "") summaries.push(limits);
  if (idle.problems.length > 0) summaries.push(`### The idle records with no idle base\n\n${idle.problems.map((each) => `- ${escapeMarkdown(each.path)}: ${escapeMarkdown(each.message)}`).join("\n")}\n`);
  const summary = summaries.join("\n");
  process.stdout.write(summary);
  const file = process.env["GITHUB_STEP_SUMMARY"];
  if (file) appendFileSync(file, summary);
  if (failed || count === 0) process.exitCode = 1;
};

/** This function reads the causes of the larger costs, by the id of the law. */
const causesOf = (folder: string): Readonly<Record<string, string>> => JSON.parse(readFileSync(join(folder, "causes.json"), "utf8")) as Readonly<Record<string, string>>;

const changes = (args: readonly string[]): void => {
  const { values } = parseArgs({ args: [...args], options: { laws: { type: "string", default: LAWS }, baselines: { type: "string", default: BASELINES } } });
  for (const [path, value] of changesFilesOf(readLaws(values.laws), readLaws(values.baselines), causesOf(values.baselines))) {
    const file = join(values.laws, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
    process.stdout.write(changesSummaryOf(value));
  }
};

const history = (args: readonly string[]): void => {
  const { values } = parseArgs({ args: [...args], options: { laws: { type: "string" } } });
  const folder = values.laws;
  if (folder === undefined) throw new Error(`The command needs --laws.\n${USAGE}`);
  let count = 0;
  for (const name of readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((each) => each.endsWith(LAW_SUFFIX))) {
    const file = join(folder, name);
    const law = readLawFile(file);
    if (law.history !== undefined) continue;
    const next = withHistory(law);
    if (next.history === undefined) continue;
    writeLaw(file, next);
    count += 1;
  }
  process.stdout.write(`${count} law files got their history.\n`);
};

/** This function reads the options of a command on named laws: the file and the law of each `--law`, and the options of the fit. */
const namedLaws = (args: readonly string[]): { readonly named: readonly { readonly file: string; readonly law: Law }[]; readonly options: RefitOptions } => {
  const { values } = parseArgs({
    args: [...args],
    options: { law: { type: "string", multiple: true }, laws: { type: "string", default: LAWS }, runs: { type: "string" }, seed: { type: "string" } },
  });
  if (values.law === undefined) throw new Error(`The command needs --law.\n${USAGE}`);
  const runs = wholeOf("runs", values.runs);
  const seed = wholeOf("seed", values.seed);
  const named = values.law.map((id) => {
    const file = join(values.laws, `${id}${LAW_SUFFIX}`);
    if (!existsSync(file)) throw new Error(`The folder has no law ${id}.`);
    return { file, law: readLawFile(file) };
  });
  return { named, options: { ...(runs === undefined ? {} : { runs }), ...(seed === undefined ? {} : { seed }) } };
};

const heldOut = (args: readonly string[]): void => {
  const { named, options } = namedLaws(args);
  process.stdout.write(heldOutSummaryOf(named.map((each) => each.law), options));
};

const refit = (args: readonly string[]): void => {
  const { named, options } = namedLaws(args);
  const plans = plansOf();
  for (const { file, law } of named) {
    const { id } = law;
    const forms = lawFormsOf(law, plans);
    if (forms === undefined) throw new Error(`No plan has the measure of the law ${id}.`);
    const next = refitLaw(law, forms, options);
    if (next.tag === "err") throw new Error(next.error);
    writeLaw(file, next.value.law);
    process.stdout.write(`${id}: the form ${law.form.id} before, and the form ${next.value.law.form.id} now.\n`);
    for (const rank of next.value.ranks) process.stdout.write(`- ${rank.form}: ${rank.reason ?? `held-out rmse ${rank.error.rmse.toPrecision(4)}`}\n`);
  }
};

const edges = (args: readonly string[]): void => {
  const { values } = parseArgs({ args: [...args], options: { laws: { type: "string", default: LAWS }, runs: { type: "string" }, seed: { type: "string" } } });
  const runs = wholeOf("runs", values.runs);
  const seed = wholeOf("seed", values.seed);
  const laws = readLaws(values.laws);
  const plans = plansOf();
  const found = lawEdgesOf(laws);
  const stateOf = (id: string): string => newStateOf(laws.find((law) => law.id === id) as Law, plans, { ...(runs === undefined ? {} : { runs }), ...(seed === undefined ? {} : { seed }) });
  process.stdout.write(lawEdgesSummaryOf(found, stateOf));
  if (found.edges.length > 0) process.exitCode = 1;
};

const waiting = (args: readonly string[]): void => {
  const { values } = parseArgs({
    args: [...args],
    options: { cpu: { type: "string", default: LAW_CPU }, laws: { type: "string", default: LAWS }, plan: { type: "string", multiple: true, default: [] }, ref: { type: "string", default: "main" }, jobs: { type: "string", default: String(LAW_PLAN_JOBS) } },
  });
  const known = Object.values(CPU_IDS).filter((id) => id !== null);
  if (!known.includes(values.cpu)) throw new Error(`The CPU id ${values.cpu} is not one of ${known.join(", ")}.`);
  const manifest: unknown = JSON.parse(readFileSync(MANIFEST, "utf8"));
  const harness = readText(recordOf(manifest, "dependencies")?.["@mark1russell7/harness"]);
  if (harness === undefined) throw new Error("The package lab has no version of @mark1russell7/harness.");
  const laws = readLaws(values.laws);
  const chosen = chosenWaiting(waitingPlans(plansOf(), laws, { cpu: values.cpu, harness, compositions: readCompositions(COMPOSITIONS) }), values.plan);
  process.stdout.write(waitingSummaryOf(chosen, values.cpu, undefined, values.ref, Number(values.jobs)));
  if (chosen.some((each) => each.plan === TOGETHER_PLAN)) process.stdout.write(`\n### The laws of the ladders\n\n${ladderLawsSummaryOf(ladderLawsOf(laws, { model: values.cpu, harness }), values.cpu)}`);
};

const main = (): void => {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "fit") return fit(rest);
  if (command === "history") return history(rest);
  if (command === "changes") return changes(rest);
  if (command === "refit") return refit(rest);
  if (command === "held-out") return heldOut(rest);
  if (command === "edges") return edges(rest);
  if (command === "waiting") return waiting(rest);
  throw new Error(`The command "${command ?? ""}" is not fit, history, refit, held-out, edges or waiting.\n${USAGE}`);
};

try {
  main();
} catch (error: unknown) {
  process.stderr.write(`${errorMessage(error)}\n`);
  process.exitCode = 1;
}
