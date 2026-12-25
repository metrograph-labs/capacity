/**
 * The gates that a pull request needs. The job `give-way` of `pull-request.yml` starts the command `pull-plan.main.ts`.
 *
 * No hand list says what a gate reads. `esbuild` finds each module that the programs of `lab.yml` load, and each npm package
 * with its version. The plan files give the subjects. The folders and files of {@link DATA} are the only names of data, and a
 * test starts the programs and records each file that they read.
 *
 * The plan fails closed. A path that no program loads and that no class of {@link KNOWN} holds starts each gate.
 */
import { readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isRecord, recordOf } from "@mark1russell7/optional/read";
import { buildSync } from "esbuild";
import { labSubjectOf } from "./case.ts";
import { FLOOR_PLAN, type Plan } from "./plan.ts";
import { isStartCase } from "./start.ts";

/** This folder is the root of the repository. */
export const ROOT: string = fileURLToPath(new URL("../../../", import.meta.url));

/** The work of the Lab for a change, from the least to the most. `plans` has no gate plan. `smoke` is one job of the plan `control`. */
export const LAB_STARTS = ["none", "smoke", "plans", "gates"] as const;

/** One value of {@link LAB_STARTS}. It is the input `start` of `lab.yml`. */
export type LabStart = (typeof LAB_STARTS)[number];

/** The programs of the bench. The bench starts its child from its path, so no import names the child. */
export const BENCH_PROGRAMS: readonly string[] = ["bench-scale.main.ts", "bench-scale.child.ts"];

/** The programs of each part of the Lab. The command `bench-arms.main.ts` decides if the bench starts. */
export const PROGRAMS: Readonly<Record<"gates" | "plans", readonly string[]>> = {
  gates: ["timed.main.ts", "gate.main.ts", "swap.main.ts"],
  plans: [...BENCH_PROGRAMS, "bench-arms.main.ts"],
};

/** The data that the programs of each part read, as folders and files from the root. The plan files are not here. */
export const DATA: Readonly<Record<"gates" | "plans", readonly string[]>> = {
  gates: ["packages/capacity/laws/"],
  plans: ["packages/capacity/laws/", "packages/capacity/compositions/", "packages/lab/bench-changes.json", "packages/lab/bench-limits.json"],
};

/** The files that decide the plan. A change of one of them starts each gate. */
export const PLAN_FILES: readonly string[] = ["pull-plan.ts", "pull-plan.main.ts", "plan-inputs.ts", "plan-inputs.main.ts"].map((name) => `packages/lab/src/${name}`);

/** The files of the check of the rig records. */
export const RIGS_FILES: readonly string[] = ["docs/rigs.json", ".github/workflows/rigs.yml"];

/** The workflow of the Lab. A change of it starts the smoke run. */
export const LAB_FILE = ".github/workflows/lab.yml";

/** The lock file. A new version of a package that the programs load starts the smoke run. */
export const LOCK = "pnpm-lock.yaml";

/** The manifest that pins the harness. A new range of a package that the programs load starts the plans of the package. */
export const LAB_MANIFEST = "packages/lab/package.json";

/** The classes of the paths that the plan knows. Such a path starts only what loads it. Any other path starts each gate. */
export const KNOWN: readonly RegExp[] = [
  // Text, tests, the other workflows and the site. No program of the Lab loads them.
  /\.md$/,
  /\.test\.ts$/,
  /^(?:docs|notes|\.changeset|\.github|packages\/site)\//,
  // The code and the data of a package. The modules and the data of the programs give the parts that read them.
  /^packages\/(?:lab|capacity|documents)\/(?:src|test|plans|laws|compositions|limits|instances)\//,
  /^packages\/lab\/bench-[\w-]+\.json$/,
  // The settings of the tools. The lock file holds the packages. A tsconfig.json is not here, because esbuild reads it.
  /^(?:packages\/[\w-]+\/)?(?:package\.json|LICENSE|tsconfig\.(?:test|scripts)\.json|tsdown\.config\.ts|vitest\.config\.ts)$/,
  /^(?:pnpm-lock\.yaml|pnpm-workspace\.yaml|renovate\.json|ste\.config\.json|\.dependency-cruiser\.ts|\.gitignore|\.gitattributes)$/,
];

/** The inputs of one part of the Lab. */
export interface Inputs {
  /** The files that the part loads or reads, from the root. An entry with `/` at its end is a folder. */
  readonly files: ReadonlySet<string>;
  /** The npm packages that the part loads, each as `<name>@<version>`. */
  readonly packages: ReadonlySet<string>;
}

/**
 * This function gives the absolute path of each file that some entries load in a checkout. An entry is a path from the folder of
 * the lab programs, an absolute path or a package. An import of only a type is not a file of an entry.
 */
export function modulesOf(entries: readonly string[], root: string = ROOT): readonly string[] {
  const source = join(root, "packages", "lab", "src");
  const { metafile } = buildSync({ entryPoints: [...entries], absWorkingDir: source, bundle: true, platform: "node", format: "esm", target: "node24", outdir: source, external: ["*.node"], metafile: true, write: false, logLevel: "silent" });
  return Object.keys(metafile.inputs).map((path) => join(source, path));
}

/** This function gives the modules of the repository and the npm packages that some entries load. An import of only a type is not one. */
export function graphOf(entries: readonly string[]): Inputs {
  const files = new Set<string>();
  const packages = new Set<string>();
  for (const path of modulesOf(entries)) {
    const found = /^.*\/node_modules\/(?:@[^/]+\/)?[^/]+/.exec(path.split(sep).join("/"))?.[0];
    if (found === undefined) {
      files.add(relative(ROOT, path).split(sep).join("/"));
      continue;
    }
    const manifest: unknown = JSON.parse(readFileSync(join(found, "package.json"), "utf8"));
    if (!isRecord(manifest)) throw new Error(`The package ${found} has no manifest.`);
    packages.add(`${String(manifest["name"])}@${String(manifest["version"])}`);
  }
  return { files, packages };
}

/** This function gives the entries and the files of some plans. The entries are the programs of the subjects, and a gate adds the plans of its laws. */
function ofPlans(plans: readonly Plan[]): { readonly entries: readonly string[]; readonly files: readonly string[] } {
  const entries = new Set<string>();
  const files = new Set<string>();
  for (const plan of plans) {
    for (const id of [plan.id, ...(plan.gate === undefined ? [] : [plan.gate.laws, FLOOR_PLAN])]) files.add(`packages/lab/plans/${id}.json`);
    for (const value of plan.cases) {
      if (isStartCase(value)) throw new Error(`The plan "${plan.id}" has a start case, and this module does not know the files of a start.`);
      const subject = labSubjectOf(value);
      if (subject === undefined) throw new Error(`The lab has no subject "${value.subject}".`);
      entries.add(`./subject/${subject.program}`);
      for (const each of subject.packages ?? []) entries.add(each);
      for (const name of subject.files) files.add(`packages/lab/src/subject/${name}`);
    }
  }
  return { entries: [...entries], files: [...files] };
}

/** This function gives the inputs of each part of the Lab, for the plans that a pull request can start. The part `plans` is the bench and the plans with no gate. */
export function labInputs(plans: readonly Plan[]): Readonly<Record<"gates" | "plans", Inputs>> {
  const part = (id: "gates" | "plans"): Inputs => {
    const own = ofPlans(plans.filter((plan) => (plan.gate !== undefined) === (id === "gates")));
    const graph = graphOf([...PROGRAMS[id].map((name) => `./${name}`), ...own.entries]);
    return { files: new Set([...graph.files, ...own.files, ...DATA[id]]), packages: graph.packages };
  };
  return { gates: part("gates"), plans: part("plans") };
}

/** One change of a pull request: its paths, and the text of a file at the base and at the head. */
export interface Change {
  readonly paths: readonly string[];
  /** This function gives the text of a file at the base commit, or undefined when the base does not have it. */
  readonly before: (path: string) => string | undefined;
  /** This function gives the text of a file at the head, or undefined when the head does not have it. */
  readonly after: (path: string) => string | undefined;
}

/** The answer of the plan: the work of the Lab, the check of the rig records, and the reason of each. */
export interface PullPlan {
  readonly lab: LabStart;
  readonly rigs: boolean;
  /** This field tells that each plan starts. The job `plan` of `lab.yml` then leaves out no plan (`choosePlans`). */
  readonly every: boolean;
  readonly reasons: { readonly lab: string; readonly rigs: string };
}

/** This plan starts each gate. The command gives it after an error. */
export const everyGate = (reason: string): PullPlan => ({ lab: "gates", rigs: true, every: true, reasons: { lab: reason, rigs: reason } });

/** This function gives the fields of a manifest. A manifest that is not there has none. */
const manifestOf = (text: string | undefined): Readonly<Record<string, unknown>> => {
  const value: unknown = JSON.parse(text ?? "null");
  return isRecord(value) ? value : {};
};

/** This function tells if a manifest changes a field that gives the file of an import. */
const givesOtherFiles = (before: string | undefined, after: string | undefined): boolean =>
  ["name", "type", "main", "exports", "imports"].some((field) => JSON.stringify(manifestOf(before)[field]) !== JSON.stringify(manifestOf(after)[field]));

/** This function gives the dependencies of a manifest whose range changed. */
function movedRanges(before: string | undefined, after: string | undefined): ReadonlySet<string> {
  const ranges = (text: string | undefined): Readonly<Record<string, unknown>> => recordOf(manifestOf(text), "dependencies") ?? {};
  const [old, now] = [ranges(before), ranges(after)];
  return new Set([...Object.keys(old), ...Object.keys(now)].filter((name) => old[name] !== now[name]));
}

/** This function tells if a lock file has a package at a version. */
export const locks = (lock: string, id: string): boolean => lock.includes(`\n  '${id}':`) || lock.includes(`\n  ${id}:`);

const nameOf = (id: string): string => id.slice(0, id.lastIndexOf("@"));

/** This function gives the reason that a change starts a part of the Lab, or undefined. */
function reasonOf(inputs: Inputs, { paths, before, after }: Change): string | undefined {
  const reads = (path: string): boolean => inputs.files.has(path) || [...inputs.files].some((each) => each.endsWith("/") && path.startsWith(each));
  const file = paths.find((path) => reads(path) && !path.endsWith(".md") && !path.endsWith(".test.ts"));
  if (file !== undefined) return file;
  const folders = new Set([...inputs.files].map((each) => each.split("/").slice(0, 2).join("/")));
  const manifest = paths.find((path) => path.endsWith("/package.json") && folders.has(path.slice(0, -"/package.json".length)) && givesOtherFiles(before(path), after(path)));
  if (manifest !== undefined) return manifest;
  if (!paths.includes(LAB_MANIFEST)) return undefined;
  const names = new Set([...inputs.packages].map(nameOf));
  const range = [...movedRanges(before(LAB_MANIFEST), after(LAB_MANIFEST))].find((name) => names.has(name));
  return range === undefined ? undefined : `${range} in ${LAB_MANIFEST}`;
}

/** This function gives the reason that a change starts the smoke run, or undefined. */
function smokeReason(inputs: readonly Inputs[], { paths, before }: Change): string | undefined {
  if (paths.includes(LAB_FILE)) return LAB_FILE;
  if (!paths.includes(LOCK)) return undefined;
  const base = before(LOCK) ?? "";
  const moved = inputs.flatMap((each) => [...each.packages]).find((id) => !locks(base, id));
  return moved === undefined ? undefined : `${moved} in ${LOCK}`;
}

/** This function gives the gates that a change starts, with the reason of each. */
export function pullPlanOf(inputs: ReturnType<typeof labInputs>, change: Change): PullPlan {
  const every = change.paths.find((path) => PLAN_FILES.includes(path)) ?? change.paths.find((path) => !KNOWN.some((known) => known.test(path)));
  if (every !== undefined) return everyGate(every);
  const rig = change.paths.find((path) => RIGS_FILES.includes(path));
  const found: readonly (readonly [LabStart, string | undefined])[] = [
    ["gates", reasonOf(inputs.gates, change)],
    ["plans", reasonOf(inputs.plans, change)],
    ["smoke", smokeReason([inputs.gates, inputs.plans], change)],
  ];
  const [lab, reason] = found.find((each) => each[1] !== undefined) ?? ["none" as const, undefined];
  return { lab, rigs: rig !== undefined, every: false, reasons: { lab: reason ?? "No input changed.", rigs: rig ?? "No input changed." } };
}
