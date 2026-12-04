import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readLaws } from "./jobs.ts";

/** This folder holds the law files of the package capacity. */
const LAWS = fileURLToPath(new URL("../../capacity/laws/", import.meta.url));

/** This file holds the dependencies of the package lab. */
const MANIFEST = fileURLToPath(new URL("../package.json", import.meta.url));

const harnessSpec = (): string => {
  const manifest = JSON.parse(readFileSync(MANIFEST, "utf8")) as { readonly dependencies?: Record<string, string> };
  return manifest.dependencies?.["@mark1russell7/harness"] ?? "";
};

// The class of the bug: a dependency of the measurement changes, and the laws keep the old version as a condition.
// Lockfile maintenance (capacity#68) moved the harness from 0.16.23 to 0.16.34. Each gate case then gave no read.
describe("the version of the harness of the laws", () => {
  it("is an exact version in the dependencies of the lab, so no lockfile update changes it", () => {
    expect(harnessSpec()).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("is the version of the lab for each law with a harness condition", () => {
    const versions = readLaws(LAWS).flatMap((law) => {
      const harness = law.conditions["harness"];
      return harness === undefined ? [] : [{ law: law.id, harness }];
    });
    expect(versions.length).toBeGreaterThan(0);
    expect(versions.filter((each) => each.harness !== harnessSpec())).toEqual([]);
  });
});
