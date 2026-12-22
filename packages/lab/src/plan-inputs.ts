import { existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync, type Metafile } from "esbuild";
import { APP_START_PROGRAM, FAKES_PROGRAM } from "./start-app.ts";
import { FLOOR_PLAN, type Plan } from "./plan.ts";
import { isStartCase } from "./start.ts";
import { SUBJECTS } from "./case.ts";
import { DRIVERS } from "./subjects.ts";

/** This folder is the root of the repository. */
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** This folder holds the modules of the lab. Each module name of this file is relative to it. */
const SOURCE = fileURLToPath(new URL("./", import.meta.url));

/** This program is the one that a job of a plan starts: `timed.main.ts measure`. */
const PROGRAM = "timed.main.ts";

/** This program makes the swap of the target of a start case, in the step before the program. */
const SWAP_PROGRAM = "swap.main.ts";

/**
 * These modules are the modules that the lab loads with a lazy import, each with the plans that load it. A plan with no start
 * case does not load the module of a start. The rule of a plan of load thus leaves its files out.
 */
export const LAZY: Readonly<Record<string, "start">> = { "start-measure.ts": "start" };

/**
 * A plan rule is a job rule of the selector of precise CI: the files that a job reads. The job of a plan is `lab/<plan>`. The
 * rule names no package, because each path is exact. The selector has its own rules for the lockfile and the workflows.
 */
export interface PlanRule {
  readonly workflow: "lab.yml";
  readonly job: string;
  readonly packages: "none";
  /** These paths are paths and globs from the root of the repository, in order. */
  readonly paths: readonly string[];
}

/** This function gives a path from the root of the repository, with forward slashes. */
const fromRoot = (path: string): string => relative(ROOT, path).split(sep).join("/");

const graphs = new Map<string, Metafile["inputs"]>();

/**
 * This function gives the modules of the repository that an entry loads, with their imports. An entry is a path or the name of
 * an export of a package of the workspace. `esbuild` finds the imports, thus an import of only a type is not in the graph.
 */
const graphOf = (entry: string): Metafile["inputs"] => {
  const known = graphs.get(entry);
  if (known !== undefined) return known;
  const { metafile } = buildSync({ entryPoints: [entry], absWorkingDir: SOURCE, bundle: true, platform: "node", format: "esm", target: "node24", outdir: SOURCE, external: ["*.node"], metafile: true, write: false, logLevel: "silent" });
  graphs.set(entry, metafile.inputs);
  return metafile.inputs;
};

const isOurs = (path: string): boolean => !path.split("/").includes("node_modules") && !path.includes(":");

/** This function gives the paths of the modules that the entry loads with no lazy import, and the lazy imports of these modules. */
const loadedBy = (entry: string): { readonly modules: readonly string[]; readonly lazy: readonly string[] } => {
  const graph = graphOf(entry);
  const imported = new Set(Object.values(graph).flatMap((each) => each.imports.map((one) => one.path)));
  const seen = new Set<string>(Object.keys(graph).filter((path) => !imported.has(path)));
  const lazy = new Set<string>();
  for (const path of seen) {
    for (const each of graph[path]?.imports ?? []) {
      if (each.external === true) continue;
      if (each.kind === "dynamic-import") lazy.add(each.path);
      else seen.add(each.path);
    }
  }
  return { modules: [...seen].filter(isOurs).map((path) => fromRoot(join(SOURCE, path))), lazy: [...lazy].filter(isOurs) };
};

/** This function gives the package files of the packages of the workspace that own the modules. A package file gives the exports and the versions. */
const manifestsOf = (modules: readonly string[]): readonly string[] =>
  [...new Set(modules.map((path) => path.split("/").slice(0, 2).join("/")))].map((folder) => `${folder}/package.json`).filter((path) => existsSync(join(ROOT, path)));

/**
 * This function gives the files of the repository that can change the records of a plan, as paths and globs from its root.
 *
 * - **The program:** each module that the measure command loads, and the package files of their packages. A module behind a
 *   lazy import (`LAZY`) is an input only of a plan that loads it. An unknown lazy import throws, because no rule covers it.
 * - **The subjects:** the files of the subject of each case of load, and the modules of the packages that they import. The
 *   driver of a wire or of a protocol is also an input.
 * - **A start case:** the program of the child, the program of the fakes and the program of the swap. The tree of the app is not an input, because the
 *   plan pins its commit.
 * - **The data:** the plan file. A gate plan also reads the plan of its laws, the plan of the noise floor and the law files.
 *
 * The other plan files are not inputs. The command reads them too, but only a broken one stops the job.
 * The selector has global rules for the lockfile and the workflows, thus these paths do not name them.
 */
export const planInputs = (plan: Plan, lazy: Readonly<Record<string, "start">> = LAZY): readonly string[] => {
  const starts = plan.cases.some(isStartCase);
  const entries = new Set<string>([`./${PROGRAM}`]);
  const files = new Set<string>([`packages/lab/plans/${plan.id}.json`]);
  if (starts) for (const name of [...Object.keys(lazy), `subject/${APP_START_PROGRAM}`, `subject/${FAKES_PROGRAM}`, SWAP_PROGRAM]) entries.add(`./${name}`);
  for (const value of plan.cases) {
    if (isStartCase(value)) continue;
    const subject = SUBJECTS[value.subject];
    if (subject === undefined) throw new Error(`The plan "${plan.id}" has the subject "${value.subject}", and the lab has no such subject.`);
    entries.add(`./subject/${subject.program}`);
    for (const name of subject.files) files.add(`packages/lab/src/subject/${name}`);
    for (const each of subject.packages ?? []) entries.add(each);
    if (subject.wire !== undefined) entries.add(DRIVERS.documents);
    if (subject.protocol !== undefined) entries.add(DRIVERS.protocols);
  }
  if (plan.gate !== undefined) for (const path of [`packages/lab/plans/${plan.gate.laws}.json`, `packages/lab/plans/${FLOOR_PLAN}.json`, "packages/capacity/laws/**"]) files.add(path);
  const loaded = [...entries].map(loadedBy);
  const unknown = [...new Set(loaded.flatMap((each) => each.lazy))].filter((path) => !Object.hasOwn(lazy, path));
  if (unknown.length > 0) throw new Error(`The list LAZY does not have these lazy imports: ${unknown.join(", ")}. Add each one with the plans that load it.`);
  const modules = loaded.flatMap((each) => each.modules);
  return [...new Set([...files, ...modules, ...manifestsOf(modules)])].sort();
};

/** This function gives the job rule of each plan, in the order of the plans. */
export const planRules = (plans: readonly Plan[]): readonly PlanRule[] =>
  plans.map((plan) => ({ workflow: "lab.yml", job: `lab/${plan.id}`, packages: "none", paths: planInputs(plan) }));
