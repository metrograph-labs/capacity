import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Law } from "@mark1russell7/capacity";
import { describe, expect, it } from "vitest";
import { readLaws } from "./jobs.ts";
import { CHECKED_PACKAGES, lawProgramPackages, staleLaws, staleLawsSummaryOf } from "./law-packages.ts";
import { packageConditionsOf, startPackages } from "./packages.ts";
import { NODE_HTTP, NODE_HTTP_SERVICE, subjectPackages } from "./subjects.ts";

const LAWS = readLaws(fileURLToPath(new URL("../../capacity/laws/", import.meta.url)));

/** This function gives the version of the harness of the package lab. */
const HARNESS = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { readonly dependencies: Record<string, string> }).dependencies["@mark1russell7/harness"]!;

/** This function gives a law of a subject whose run had the packages of the lockfile, with a change. */
const lawOf = (subject: string, change: Readonly<Record<string, string | undefined>> = {}): Law => {
  const own = LAWS.find((law) => law.subject === subject)!;
  const conditions = { ...own.conditions, harness: HARNESS, ...packageConditionsOf(lawProgramPackages(own)), ...change };
  return { ...own, conditions: Object.fromEntries(Object.entries(conditions).filter(([, value]) => value !== undefined)) as Law["conditions"] };
};

describe("staleLaws", () => {
  it("gives no problem for a law from the packages of the lockfile", () => {
    expect(staleLaws([lawOf(NODE_HTTP.name), lawOf(NODE_HTTP_SERVICE.name)], { harness: HARNESS })).toEqual([]);
    expect(staleLawsSummaryOf([])).toBe("Each law is from the packages of the lockfile.\n");
  });

  it("gives a problem for a law from an older service, lag or harness, and for a law with no version", () => {
    const service = subjectPackages(NODE_HTTP_SERVICE)["@mark1russell7/service"]!;
    const old = staleLaws([lawOf(NODE_HTTP_SERVICE.name, { service: "0.13.9" })], { harness: HARNESS });
    expect(old).toEqual([{ law: lawOf(NODE_HTTP_SERVICE.name).id, package: "service", measured: "0.13.9", locked: service }]);
    expect(staleLawsSummaryOf(old)).toContain(`\`service\` 0.13.9, and the lockfile has ${service}`);
    expect(staleLaws([lawOf(NODE_HTTP.name, { lag: "0.0.1", harness: "0.0.2" })], { harness: HARNESS }).map((each) => [each.package, each.measured])).toEqual([["harness", "0.0.2"], ["lag", "0.0.1"]]);
    expect(staleLaws([lawOf(NODE_HTTP_SERVICE.name, { service: undefined })], { harness: HARNESS }).map((each) => [each.package, each.measured])).toEqual([["service", null]]);
  });

  it("compares only the packages that the program of a law loads", () => {
    const newer = { ...subjectPackages(NODE_HTTP) };
    expect(newer["@mark1russell7/service"]).toBeUndefined();
    expect(staleLaws([lawOf(NODE_HTTP.name)], { harness: HARNESS })).toEqual([]);
  });

  it("compares a start law with the start program and with no harness", () => {
    const own = LAWS.find((law) => law.conditions["start"] !== undefined)!;
    const { harness: _harness, ...conditions } = { ...own.conditions, ...packageConditionsOf(startPackages()) } as Law["conditions"];
    expect(staleLaws([{ ...own, conditions }], { harness: "0.0.0" })).toEqual([]);
    expect(staleLaws([{ ...own, conditions: { ...conditions, "rigor-bench": "0.0.1" } }], { harness: "0.0.0" }).map((each) => each.package)).toEqual(["rigor-bench"]);
  });

  it("refuses a law of a subject that the lab does not know", () => {
    expect(() => staleLaws([{ ...lawOf(NODE_HTTP.name), subject: "other" }], { harness: HARNESS })).toThrow(RangeError);
  });
});

// The class of the bug: npm has a new service, the lockfile takes it, and the page still shows the cost of the old one.
describe("the laws of the repository", () => {
  it("come from a run with the packages of the lockfile", () => {
    expect(LAWS.length).toBeGreaterThan(0);
    expect(CHECKED_PACKAGES).toContain("service");
    const stale = staleLaws(LAWS, { harness: HARNESS });
    expect(stale, staleLawsSummaryOf(stale)).toEqual([]);
  });
});
