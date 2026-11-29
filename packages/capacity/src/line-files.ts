/**
 * This module reads the line files of the package and their catalog: the law files and the limit sets. The test of the
 * line files and the command `line.main.ts` use it.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Result } from "@mark1russell7/optional";
import type { LimitSet } from "./instance.ts";
import type { Law } from "./law.ts";
import { lineFileOf, type LineCatalog, type LineFile, type LineSpec } from "./line.ts";
import { readLaw, readLimits } from "./schema.ts";

/** This folder holds the law files of the package. */
export const LAWS_FOLDER: string = fileURLToPath(new URL("../laws/", import.meta.url));
/** This folder holds the limit sets and the line files of the package. */
export const LIMITS_FOLDER: string = fileURLToPath(new URL("../limits/", import.meta.url));
/** This suffix is the suffix of a line file. */
export const LINE_SUFFIX = ".line.json";

/** This function gives the paths of the files with the suffix in a folder and its subfolders, with forward slashes, in order. */
export const filesOf = (folder: string, suffix: string): readonly string[] =>
  readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(suffix))
    .map((name) => name.split(sep).join("/"))
    .sort();

/** This function reads a file with a reader, or throws with each problem of the file. */
const readWith = <T>(read: (data: unknown) => Result<T, readonly { path: string; message: string }[]>, path: string): T => {
  const result = read(JSON.parse(readFileSync(path, "utf8")));
  if (result.tag === "err") throw new Error(`${path}:\n${result.error.map((each) => `  ${each.path}: ${each.message}`).join("\n")}`);
  return result.value;
};

/** This function reads each law file and each limit set of the package. */
export const readLineCatalog = (laws: string = LAWS_FOLDER, limits: string = LIMITS_FOLDER): LineCatalog => ({
  laws: filesOf(laws, ".law.json").map((name): Law => readWith(readLaw, join(laws, name))),
  limits: filesOf(limits, ".limits.json").map((name): LimitSet => readWith(readLimits, join(limits, name))),
});

/** This function gives the spec of a line file: its inputs, with no line. */
export const lineSpecOf = (file: LineSpec): LineSpec => ({
  format: file.format,
  id: file.id,
  title: file.title,
  laws: file.laws,
  variable: file.variable,
  condition: file.condition,
  limits: file.limits,
  limit: file.limit,
});

/** This function reads a line file and gives the line file of its spec from the catalog, or throws with the problem. */
export const expectedLineFile = (path: string, catalog: LineCatalog): { readonly read: LineFile; readonly expected: LineFile } => {
  const read = JSON.parse(readFileSync(path, "utf8")) as LineFile;
  const expected = lineFileOf(lineSpecOf(read), catalog);
  if (expected.tag === "err") throw new Error(`${path}: ${expected.error.path}: ${expected.error.message}`);
  return { read, expected: expected.value };
};
