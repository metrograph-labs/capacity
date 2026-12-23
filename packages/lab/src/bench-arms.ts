/**
 * The content of the two arms of the bench of the scale query. The job `plan` of `lab.yml` reads it before it starts the bench.
 *
 * The bench times the head against its base commit. When the two arms load the same bytes, the bench has no question to
 * answer. The plan then starts no bench, and it gives the hash of the two arms.
 *
 * The content of an arm is each file that the bench loads or reads in the checkout of the arm:
 *
 * - The modules of its programs and of the package capacity, with the files of each npm package.
 * - The laws, the compositions and the files of the gate.
 *
 * One changed byte, one new file or one other version of a package gives another hash.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { canonicalJson, sha256Hex } from "@mark1russell7/rigor-generators";
import { BENCH_PROGRAMS, DATA, modulesOf } from "./pull-plan.ts";

/** This module is the entry of the package capacity. The bench imports it from the checkout of each arm, from its path. */
export const BENCH_PACKAGE = "packages/capacity/src/index.ts";

/** The content of one arm of the bench. */
export interface ArmContent {
  /** This text is the SHA-256 of the canonical JSON of `files`. */
  readonly hash: string;
  /** The SHA-256 of the bytes of each file, by its path from the root of the checkout. */
  readonly files: Readonly<Record<string, string>>;
}

/** This function gives the files of a data entry of a checkout: the entry, or each file in the folder that ends with `/`. */
const dataFiles = (root: string, entry: string): readonly string[] =>
  entry.endsWith("/")
    ? readdirSync(join(root, entry), { recursive: true, withFileTypes: true })
        .filter((each) => each.isFile())
        .map((each) => join(each.parentPath, each.name))
    : [join(root, entry)];

/** This function gives the content of an arm from some files of its checkout. */
export const contentOf = (root: string, paths: readonly string[]): ArmContent => {
  const files = Object.fromEntries(paths.map((path) => [relative(root, path).split(sep).join("/"), sha256Hex(readFileSync(path))]));
  return { hash: sha256Hex(canonicalJson(files)), files };
};

/**
 * This function gives the content of the arm of a checkout. The checkout has its packages installed. The function throws an
 * `Error` when a file is not there or when a module does not load.
 */
export const armContent = (root: string): ArmContent =>
  contentOf(root, [...modulesOf([...BENCH_PROGRAMS.map((name) => `./${name}`), join(root, BENCH_PACKAGE)], root), ...DATA.plans.flatMap((entry) => dataFiles(root, entry))]);

/** The compare of the two arms. */
export interface ArmsRead {
  /** This flag tells that the two arms load the same bytes. Only this flag stops the bench. */
  readonly equal: boolean;
  /** This text is the reason, in one sentence. */
  readonly reason: string;
  /** The hash of the content of each arm. It is undefined when the read has an error. */
  readonly base?: string;
  readonly head?: string;
}

/** This function compares the contents of the two arms. */
export const armsRead = (base: ArmContent, head: ArmContent): ArmsRead => {
  const hashes = { base: base.hash, head: head.hash };
  const paths = [...new Set([...Object.keys(base.files), ...Object.keys(head.files)])].sort();
  if (base.hash === head.hash) return { equal: true, reason: `The two arms load the same ${paths.length} files.`, ...hashes };
  const other = paths.filter((path) => base.files[path] !== head.files[path]);
  return { equal: false, reason: `${other.length} files are different. The first is ${other[0] ?? "not known"}.`, ...hashes };
};

/** This function gives the summary of the compare in Markdown. */
export const armsSummary = ({ equal, reason, base = "none", head = "none" }: ArmsRead): string =>
  [
    "## The arms of the bench",
    "",
    "| Arm | Content (SHA-256) |",
    "| --- | --- |",
    `| Base | \`${base}\` |`,
    `| Head | \`${head}\` |`,
    "",
    `${reason} ${equal ? "The arms are **equal**, thus the bench does not start." : "The bench starts."}`,
    "",
  ].join("\n");
