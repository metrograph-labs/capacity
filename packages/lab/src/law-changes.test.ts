import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Law } from "@mark1russell7/capacity";
import { describe, expect, it } from "vitest";
import { readLaws } from "./jobs.ts";
import { changesFilesOf, changesSummaryOf, lawChangeRead, lawsWithNoCause, needsCause } from "./law-changes.ts";

const LAWS_FOLDER = fileURLToPath(new URL("../../capacity/laws/", import.meta.url));
const BASELINES_FOLDER = fileURLToPath(new URL("../baselines/", import.meta.url));
const LAWS = readLaws(LAWS_FOLDER);
const BASELINES = readLaws(BASELINES_FOLDER);
const CAUSES = JSON.parse(readFileSync(join(BASELINES_FOLDER, "causes.json"), "utf8")) as Readonly<Record<string, string>>;

const BASE = BASELINES.find((law) => law.id === "node-http-service/overhead/xeon-6975p-c/cpu.request.overhead")!;

/** This function gives a law of a later run, with its linear constants times a factor. A logarithm has two linear constants. */
const laterLaw = (factor: number, change: Partial<Law> = {}): Law => ({
  ...BASE,
  constants: BASE.constants.map((each) => ({ ...each, value: each.value * factor })),
  replicates: BASE.replicates.map((row) => row.map((value) => value * factor)),
  conditions: { ...BASE.conditions, service: "0.15.8", harness: "0.16.47" },
  evidence: { ...BASE.evidence, runs: BASE.evidence.runs.map((run) => ({ ...run, url: `${run.url}0` })) },
  ...change,
});

describe("the change of a law", () => {
  it("has an interval at the two ends and at the middle of the shared loads, and the versions of the two runs", () => {
    expect(BASE.form.id).toBe("logarithm");
    const read = lawChangeRead(laterLaw(1.5), BASE);
    expect(read).toMatchObject({ law: BASE.id, state: "larger", unit: BASE.measure.unit, conditions: [] });
    expect(read.packages).toEqual([
      { name: "harness", before: "0.16.23", after: "0.16.47" },
      { name: "service", before: "0.11.8", after: "0.15.8" },
    ]);
    const [{ min, max }] = BASE.variables as [Law["variables"][number]];
    expect(read.points.map((each) => each.load["rate"])).toEqual([min, Math.sqrt(min * max), max]);
    for (const point of read.points) {
      expect(point.share!.value).toBeCloseTo(0.5, 9);
      expect(point.change.interval.low).toBeLessThanOrEqual(point.change.value);
      expect(point.change.interval.high).toBeGreaterThanOrEqual(point.change.value);
    }
  });

  it("is smaller, or the same when the intervals hold zero", () => {
    expect(lawChangeRead(laterLaw(0.5), BASE).state).toBe("smaller");
    expect(lawChangeRead(laterLaw(1), BASE).state).toBe("same");
  });

  it("names each other condition that differs, because the change is then not only a change of the packages", () => {
    const later = laterLaw(1.5);
    const read = lawChangeRead({ ...later, conditions: { ...later.conditions, duration: { value: 4, unit: "s" }, prober: "none" } }, BASE);
    expect(read.conditions).toEqual(["duration", "prober"]);
  });

  it("reads only the loads that the two laws share", () => {
    const [variable] = BASE.variables as [Law["variables"][number]];
    const narrow = lawChangeRead(laterLaw(1.5, { variables: [{ ...variable, min: 500, max: 99_999 }] }), BASE);
    expect(narrow.points.map((each) => each.load["rate"]).filter((_, index) => index !== 1)).toEqual([500, variable.max]);
    expect(lawChangeRead(laterLaw(1.5, { variables: [{ ...variable, min: 90_000, max: 99_999 }] }), BASE)).toMatchObject({ state: "apart", points: [], why: "The two laws have no load in common." });
    expect(lawChangeRead(laterLaw(1.5, { variables: [{ ...variable, id: "body" }] }), BASE)).toMatchObject({ state: "apart", why: "The two laws have different variables." });
    expect(lawChangeRead(laterLaw(1.5, { measure: { ...BASE.measure, unit: "s" } }), BASE).state).toBe("apart");
  });

  it("waits while the repository has the older law, and a law with no older law is new", () => {
    expect(lawChangeRead(BASE, BASE).state).toBe("waits");
    expect(lawChangeRead(laterLaw(1), undefined).state).toBe("new");
  });
});

describe("the changes files", () => {
  it("have one file for each CPU model, with each law", () => {
    const files = changesFilesOf([laterLaw(1.5)], [BASE], { [BASE.id]: "The runner has one more loop." });
    expect([...files.keys()]).toEqual(["changes/xeon-6975p-c.changes.json"]);
    const [file] = [...files.values()];
    expect(file!.laws.map((each) => [each.law, each.state, each.cause])).toEqual([[BASE.id, "larger", "The runner has one more loop."]]);
    expect(lawsWithNoCause(file!)).toEqual([]);
    expect(changesSummaryOf(file!).replaceAll("\\", "")).toContain("| larger | +50.0 % (+50.0 % to +50.0 %) |");
  });

  it("name each law with a larger cost and no cause", () => {
    const [file] = [...changesFilesOf([laterLaw(1.5)], [BASE]).values()];
    expect(lawsWithNoCause(file!)).toEqual([BASE.id]);
    expect(changesSummaryOf(file!)).toContain("no cause");
    const [smaller] = [...changesFilesOf([laterLaw(0.5)], [BASE]).values()];
    expect(lawsWithNoCause(smaller!)).toEqual([]);
  });

  it("need a cause for a comparison that fails, because it can hide a larger cost", () => {
    const later = laterLaw(1.5, { measure: { ...BASE.measure, unit: "s" } });
    const [file] = [...changesFilesOf([later], [BASE]).values()];
    expect(file!.laws.map((each) => each.state)).toEqual(["apart"]);
    expect(lawsWithNoCause(file!)).toEqual([BASE.id]);
    const [told] = [...changesFilesOf([later], [BASE], { [BASE.id]: "The unit is now s." }).values()];
    expect(lawsWithNoCause(told!)).toEqual([]);
  });

  it("name each older law with no new law, and need its cause", () => {
    const lost = BASELINES.find((law) => law.id === "node-http-service/overhead/xeon-6975p-c/latency.p90.overhead")!;
    const [file] = [...changesFilesOf([laterLaw(1)], [BASE, lost]).values()];
    expect(file!.laws.map((each) => [each.law, each.state])).toEqual([[BASE.id, "same"], [lost.id, "gone"]]);
    expect(lawsWithNoCause(file!)).toEqual([lost.id]);
    expect(changesSummaryOf(file!)).toContain("- no new law: 1");
    const [told] = [...changesFilesOf([laterLaw(1)], [BASE, lost], { [lost.id]: "The fit had too few jobs." }).values()];
    expect(lawsWithNoCause(told!)).toEqual([]);
  });

  it("come from the command, and the command needs no run", { timeout: 60_000 }, () => {
    const out = mkdtempSync(join(tmpdir(), "capacity-changes-"));
    try {
      const { status, stdout, stderr } = spawnSync(process.execPath, [fileURLToPath(new URL("./laws.main.ts", import.meta.url)), "changes", "--laws", out], { encoding: "utf8" });
      // an empty folder has no law, thus there is no file
      expect({ status, stdout, stderr }).toEqual({ status: 0, stdout: "", stderr: "" });
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});

// The class of the bug: a new law lands, and the page shows the change of the law before it. Or a cost grows, and nobody tells why.
describe("the changes of the repository", () => {
  const files = changesFilesOf(LAWS, BASELINES, CAUSES);

  it("are the changes of its laws. When this fails, start the command: node src/laws.main.ts changes", () => {
    expect(files.size).toBeGreaterThan(0);
    for (const [path, value] of files) expect(JSON.parse(readFileSync(join(LAWS_FOLDER, path), "utf8")), path).toEqual(JSON.parse(JSON.stringify(value)));
  });

  it("have a cause for each law that needs one, and no cause for another law", () => {
    const laws = [...files.values()].flatMap((file) => file.laws);
    expect([...files.values()].flatMap(lawsWithNoCause)).toEqual([]);
    const grown = new Set(laws.filter(needsCause).map((each) => each.law));
    expect(Object.keys(CAUSES).filter((id) => !grown.has(id))).toEqual([]);
  });

  it("have a baseline with the version of the service for each law of the service", () => {
    const service = BASELINES.filter((law) => law.subject === "node-http-service");
    expect(service.length).toBeGreaterThan(0);
    for (const law of service) expect(law.conditions["service"], law.id).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
