import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { LAW_PACKAGES, loadedPackages, packageConditionsOf, startPackages, withNoPackages } from "./packages.ts";
import { NODE_HTTP, NODE_HTTP_RUNS, NODE_HTTP_SERVICE, subjectPackages } from "./subjects.ts";

/** This folder is the package lab. */
const LAB = fileURLToPath(new URL("../", import.meta.url));

/** This function gives the version of a package that the package lab has. */
const installed = (name: string): string => (JSON.parse(readFileSync(`${LAB}node_modules/${name}/package.json`, "utf8")) as { readonly version: string }).version;

describe("the packages of a program", () => {
  it("are the packages of its modules, with the version that is installed", () => {
    const inputs = { "node_modules/@mark1russell7/lag/dist/node.js": {}, "node_modules/@mark1russell7/lag/dist/index.js": {}, "src/packages.ts": {} } as never;
    expect(loadedPackages({ inputs }, LAB)).toEqual({ "@mark1russell7/lag": installed("@mark1russell7/lag") });
    expect(loadedPackages({ inputs: {} }, LAB)).toEqual({});
  });

  it("are different for each subject: the bare server loads no service", () => {
    expect(subjectPackages(NODE_HTTP)["@mark1russell7/service"]).toBeUndefined();
    expect(subjectPackages(NODE_HTTP)["@mark1russell7/lag"]).toBe(installed("@mark1russell7/lag"));
    expect(subjectPackages(NODE_HTTP_SERVICE)).toMatchObject({ "@mark1russell7/service": installed("@mark1russell7/service"), "@mark1russell7/lag": installed("@mark1russell7/lag") });
    // the workflow runner brings its own otel-ts, and the law must tell the version that ran
    expect(subjectPackages(NODE_HTTP_RUNS)["@mark1russell7/otel-ts"]).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("of a start have the bench harness", () => {
    expect(startPackages()["@mark1russell7/rigor-bench"]).toBe(installed("@mark1russell7/rigor-bench"));
    expect(startPackages()).toBe(startPackages());
  });
});

describe("the conditions of the packages", () => {
  it("have the packages of the list only, by their short names", () => {
    expect(packageConditionsOf({ "@mark1russell7/service": "1.2.3", typescript: "7.0.0" })).toEqual({ service: "1.2.3" });
    expect(packageConditionsOf(undefined)).toEqual({});
  });

  it("go away for a gate, and each other condition stays", () => {
    const own = Object.fromEntries(Object.keys(LAW_PACKAGES).map((name) => [name, "1.0.0"]));
    expect(withNoPackages({ ...own, harness: "2.0.0", node: "26" })).toEqual({ harness: "2.0.0", node: "26" });
  });
});
