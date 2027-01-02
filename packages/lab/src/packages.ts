/**
 * The packages of a program. A law tells the cost of the code that ran, thus its record has the version of each package that ran.
 * The versions come from the modules that esbuild reads for a program, thus no list by hand can be wrong for a subject.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ConditionValue } from "@mark1russell7/capacity";
import { buildSync, type Metafile } from "esbuild";

/** The version of each package that a program loads, by the name of the package. Two versions of one package are one text: `0.1.0, 0.2.0`. */
export type PackageVersions = Readonly<Record<string, string>>;

/**
 * These packages have a condition in a law, by the name of the condition. A new version of one of them can change the cost of a request or
 * of a start. The harness is not in the list, because each record of load has its version already (`Machine.harness`).
 */
export const LAW_PACKAGES: Readonly<Record<string, string>> = {
  service: "@mark1russell7/service",
  lag: "@mark1russell7/lag",
  "otel-ts": "@mark1russell7/otel-ts",
  "rigor-bench": "@mark1russell7/rigor-bench",
};

/** This expression finds the folder and the name of the package of a module: the last `node_modules` of its path. */
const PACKAGE_PATH = /^(.*\/node_modules\/((?:@[^/]+\/)?[^/]+))\//;

/** This function gives the packages of the modules of a bundle. `folder` is the working folder of the bundle. A module of this repository has no package. */
export const loadedPackages = ({ inputs }: Pick<Metafile, "inputs">, folder: string): PackageVersions => {
  const found = new Map<string, Set<string>>();
  for (const path of new Set(Object.keys(inputs).map((input) => PACKAGE_PATH.exec(resolve(folder, input).replaceAll("\\", "/"))?.[1]))) {
    if (path === undefined) continue;
    const { name, version } = JSON.parse(readFileSync(`${path}/package.json`, "utf8")) as { readonly name: string; readonly version: string };
    found.set(name, (found.get(name) ?? new Set()).add(version));
  }
  return Object.fromEntries([...found].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, versions]) => [name, [...versions].sort().join(", ")]));
};

/** This function gives the conditions of a law from the packages of its record (`LAW_PACKAGES`). A record of an older lab has no packages, thus it gives no condition. */
export const packageConditionsOf = (packages: PackageVersions | undefined): Readonly<Record<string, ConditionValue>> =>
  Object.fromEntries(Object.entries(LAW_PACKAGES).flatMap(([id, name]) => (packages?.[name] === undefined ? [] : [[id, packages[name]]])));

/** This function removes the conditions of the packages. A gate measures a new version against the law of an older version, thus the two can differ. */
export const withNoPackages = <T>(conditions: Readonly<Record<string, T>>): Readonly<Record<string, T>> =>
  Object.fromEntries(Object.entries(conditions).filter(([name]) => !Object.hasOwn(LAW_PACKAGES, name)));

let start: PackageVersions | undefined;

/** This function gives the packages of the start program of the app cases (`subject/app-start.main.ts`). The packages of the app are not in it: the commit of the arm gives them. */
export const startPackages = (): PackageVersions => {
  const folder = fileURLToPath(new URL("./subject/", import.meta.url));
  start ??= loadedPackages(
    buildSync({ entryPoints: ["app-start.main.ts"], absWorkingDir: folder, bundle: true, platform: "node", format: "esm", outdir: folder, write: false, metafile: true, logLevel: "silent" }).metafile,
    folder,
  );
  return start;
};
