import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { catalogForm, formOf, lawKnee, lawValue, type Law } from "@mark1russell7/capacity";
import { readLaw } from "@mark1russell7/capacity/schema";
import { median } from "@mark1russell7/rigor-statistics";
import { describe, expect, it } from "vitest";
import { runOf, wave } from "./law-fixtures.ts";
import { HELD_OUT_LIMIT, heldOutError, OVERHEAD_SUFFIX } from "./laws.ts";
import { readPlans, type Plan } from "./plan.ts";
import { isStartCase } from "./start.ts";

/** This folder holds the law files of the plans. A pull request puts them into the package capacity: `<subject>/<plan>/<cpu>/<measure>.law.json`. */
const LAWS = fileURLToPath(new URL("../../capacity/laws/", import.meta.url));
const PLANS = readPlans(fileURLToPath(new URL("../plans/", import.meta.url))).plans;
const SUFFIX = ".law.json";

/**
 * These folders are the folders of the law files, each `<subject>/<plan>`. A folder that goes away fails the test,
 * because a folder with no file gives no read, not a pass.
 */
const FOLDERS = ["node-http-gc/gc-alloc", "node-http-gc/gc-heap", "node-http-parts/parts-checks", "node-http-parts/parts-decisions", "node-http-parts/parts-loops", "node-http-service/overhead", "node-http/rate"];

/**
 * These measures of a folder have no law, because the fit of the runs refused it. The test fails when such a law comes, and then the
 * entry must go. Each reason is from the Lab runs 52631422863 and 53171429553:
 * - `latency.p90` has held-out residuals with a root mean square of 2.94 in `gc-alloc` and of 1275 in `gc-heap`. The limit is `HELD_OUT_LIMIT`.
 * - `gc.share` of `gc-heap` has a shape at an end of its search in 410 of 1000 replicates. The rule permits 25.
 */
const REFUSED: Readonly<Record<string, readonly string[]>> = { "node-http-gc/gc-alloc": ["latency.p90"], "node-http-gc/gc-heap": ["gc.share", "latency.p90"] };

/**
 * These folders hold the laws of start plans, each `<subject>/<plan>`. Their files are
 * `<cpu>/<arm>/<start>/<law>.law.json`, and the start law set of the plan names each law.
 */
const START_FOLDERS = ["alerts-runtime/alerts-start-event", "alerts-runtime/alerts-start-feeds", "alerts-runtime/alerts-start-incidents", "alerts-runtime/alerts-start-log", "alerts-runtime/alerts-start-persons", "alerts-runtime/alerts-start-routes"];

const files = readdirSync(LAWS, { recursive: true, encoding: "utf8" })
  .filter((name) => name.endsWith(SUFFIX))
  .map((name) => name.split(sep).join("/"))
  .sort();

/** This function gives the folder `<subject>/<plan>` of a law file. */
const folderOf = (name: string): string => name.split("/").slice(0, 2).join("/");

/** These files are the law files of the plans with a law set. */
const rateFiles = files.filter((name) => FOLDERS.includes(folderOf(name)));
/** These files are the law files of the start plans. */
const startFiles = files.filter((name) => START_FOLDERS.includes(folderOf(name)));

/** This function reads one law file, or throws with each problem of the file. */
const lawOf = (name: string): Law => {
  const result = readLaw(JSON.parse(readFileSync(join(LAWS, name), "utf8")));
  if (result.tag === "err") throw new Error(result.error.map((each) => `${each.path}: ${each.message}`).join("\n"));
  return result.value;
};

/** This function gives the smallest middle value of the runs at one load, and the highest middle value from that load to the end of the range. */
const riseOf = (law: Law): { readonly floor: number; readonly highest: number } => {
  const variable = law.variables[0]!.id;
  const loads = Map.groupBy(law.points ?? [], (point) => point.load[variable] as number);
  const middles = [...loads].sort(([one], [other]) => one - other).map(([, points]) => median(points.map((point) => point.value)));
  const floor = Math.min(...middles);
  return { floor, highest: Math.max(...middles.slice(middles.indexOf(floor))) };
};

/** This function gives the plan of a folder. It throws when no plan has a law set with the id of the folder. */
const planOf = (folder: string): Plan & { readonly laws: NonNullable<Plan["laws"]> } => {
  const plan = PLANS.find((each) => each.id === folder.split("/")[1]);
  if (plan?.laws === undefined) throw new Error(`No plan with a law set has the id of the folder "${folder}".`);
  return plan as Plan & { readonly laws: NonNullable<Plan["laws"]> };
};

/** This function gives the id of the measure of a law file of a plan: an overhead law has the suffix of an overhead. */
const lawMeasureOf = (plan: Plan & { readonly laws: NonNullable<Plan["laws"]> }, id: string): string => (plan.laws.base === undefined ? id : `${id}${OVERHEAD_SUFFIX}`);

/** These plans give the laws of the size of a request and of a reply, for each protocol. */
const SIZE_PLANS = ["size", "http2", "tls", "websocket"].flatMap((protocol) => [`${protocol}-body`, `${protocol}-reply`]);

describe("the knees of the laws of the size", () => {
  /** This function gives a law of the wire bytes of a plan: 180 bytes of headers and `slope` bytes for each byte of the variable. */
  const wireLaw = (plan: Plan, slope: number): Law => {
    const { id } = plan.laws!.variable;
    return {
      format: "capacity-law/1",
      id: `test/${plan.id}/epyc-7763/network`,
      title: "A law of a test",
      subject: "test",
      measure: { id: "network", unit: "B/{request}" },
      variables: [{ id, unit: "B", min: 16, max: 4_194_304, scale: "log" }],
      conditions: {},
      form: formOf(catalogForm("linear")!, { variable: id }),
      constants: [{ id: "base", value: 180 }, { id: "slope", value: slope }],
      replicates: Array.from({ length: 200 }, (_, row) => [180 * (1 + 0.01 * wave(row, 1, 1)), slope]),
      fit: { method: "a law of a test", residual: "relative", residuals: [], losers: [] },
      evidence: { runs: [runOf(1)] },
      noise: { floor: 0.01, cpu: "a CPU", runs: [runOf(1)] },
    };
  };

  it.each(SIZE_PLANS)("%s: each measure has a knee rule, thus each law names its knee or tells that its range has none", (id) => {
    const plan = PLANS.find((each) => each.id === id)!;
    const { measures, variable } = plan.laws!;
    expect(measures.map((each) => [each.id, each.knee])).toEqual(measures.map((each) => [each.id, { kind: "floor", share: 1 }]));
    for (const { id: measure, knee: rule } of measures.filter((each) => each.id.startsWith("network."))) {
      const knee = lawKnee(wireLaw(plan, 1), variable.id, rule!);
      if (knee.tag === "err") throw new Error(`${measure}: ${knee.error.message}`);
      // 180 + x is two times 180 + 16 at 212 bytes: there the body is more than the headers
      expect(knee.value.knee.value).toBeCloseTo(212, 0);
      expect(knee.value.knee.interval.low).toBeLessThan(212);
      expect(knee.value.knee.interval.high).toBeGreaterThan(212);
      const flat = lawKnee(wireLaw(plan, 0), variable.id, rule!);
      expect(flat.tag === "ok" && flat.value.knee.value).toBeNull();
    }
  });
});

describe("the bodies that the driver sends", () => {
  /**
   * The most bytes of bodies that the driver sent in time in each of the 6 jobs of the Lab run 52604271719: 100 bodies of 1 MiB
   * each second. The median lag of a job was 4.8 ms or less. At 400 MiB each second it was 21 to 94 ms, and 5 jobs had a run past the limit of 30.9 ms.
   */
  const SENT_IN_TIME = 100 * 1_048_576;

  it("are at or below the load that the driver sent in time, because a late run voids each point of its job", () => {
    const loads = PLANS.flatMap(({ cases }) => cases.flatMap((each) => (isStartCase(each) ? [] : [each])))
      .map(({ id, demand }) => ({ id, bytes: demand.classes.reduce((sum, { rate, request }) => sum + rate.value * (request["body"]?.value ?? 0), 0) }));
    expect(loads.filter(({ bytes }) => bytes > SENT_IN_TIME)).toEqual([]);
    // The largest body of the ladder is at that load, thus its law reaches as far as the driver does.
    expect(Math.max(...loads.map(({ bytes }) => bytes))).toBe(SENT_IN_TIME);
  });
});

describe("the law files of the plans", () => {
  it("has the law files of each folder, and each folder has a plan with a law set", () => {
    expect([...new Set(files.map(folderOf))].sort()).toEqual([...FOLDERS, ...START_FOLDERS].sort());
    for (const folder of FOLDERS) expect(planOf(folder).laws.measures.length).toBeGreaterThan(0);
  });

  it.each(FOLDERS)("%s has a law of each measure of its law set on each CPU model of the folder, except the measures with a known mark or a refused fit", (folder) => {
    const plan = planOf(folder);
    const inside = files.filter((name) => folderOf(name) === folder).map((name) => name.slice(folder.length + 1));
    const models = [...new Set(inside.map((name) => name.split("/")[0]!))];
    expect(models.length).toBeGreaterThan(0);
    // Each known code refuses the law, thus a measure with a known mark has no law file until its item removes the mark.
    const measures = plan.laws.measures
      .filter((measure) => measure.known === undefined && !(REFUSED[folder] ?? []).includes(measure.id))
      .map((measure) => `${lawMeasureOf(plan, measure.id)}${SUFFIX}`)
      .sort();
    for (const model of models) expect(inside.filter((name) => name.startsWith(`${model}/`)).map((name) => name.slice(model.length + 1))).toEqual(measures);
  });

  it.each(rateFiles)("%s has the rules of its measure, a finite value with an interval at each end of its range, and its knee in the range", (name) => {
    const law = lawOf(name);
    const plan = planOf(folderOf(name));
    const measure = plan.laws.measures.find((each) => lawMeasureOf(plan, each.id) === law.measure.id);
    expect(measure).toBeDefined();
    if (measure === undefined) return;
    expect([law.conditions["served"], law.conditions["tail"]]).toEqual([measure.served, measure.tail]);
    // An overhead law names the subject of its base side, and its residual is absolute: a difference can be 0 or less.
    if (plan.laws.base !== undefined) {
      const base = (plan.cases as readonly { readonly id: string; readonly subject: string }[]).find((each) => each.id.endsWith(`/${plan.laws.base}`));
      expect([law.conditions["base"], law.fit.residual]).toEqual([base?.subject, "absolute"]);
    }
    const variable = law.variables[0]!;
    for (const load of [variable.min, variable.max]) {
      const value = lawValue(law, { [variable.id]: load });
      expect(value.tag === "err" ? value.error : []).toEqual([]);
      if (value.tag !== "ok") continue;
      expect([value.value.value, value.value.interval.low, value.value.interval.high].every(Number.isFinite)).toBe(true);
      expect(value.value.outside).toEqual([]);
      // Only a difference can be below 0. A law of another measure can go below 0 by no more than the noise of its jobs.
      if (plan.laws.base === undefined) expect(value.value.value).toBeGreaterThan(-(law.noise?.floor ?? 0));
    }
    expect(heldOutError(law)).toBeLessThan(HELD_OUT_LIMIT);
    if (measure.knee === undefined) return;
    const knee = lawKnee(law, variable.id, measure.knee);
    expect(knee.tag === "err" ? knee.error : []).toEqual([]);
    if (knee.tag !== "ok") return;
    const { value, interval } = knee.value.knee;
    // A law can have no knee only when its runs agree: from the floor to the end of the range, no middle value gets to the value of the knee.
    if (value === null) {
      if (measure.knee.kind !== "floor") throw new Error(`The rule ${measure.knee.kind} of ${name} has no check of a range with no knee.`);
      // A law with no points gives no read, not a pass.
      expect(law.points?.length ?? 0).toBeGreaterThan(0);
      const { floor, highest } = riseOf(law);
      expect(highest).toBeLessThan((1 + measure.knee.share) * floor);
      return;
    }
    // The knee and its interval are in the range of the law, and the range has no pole. A knee at the start of the range is not a knee.
    for (const load of [value, interval.low, interval.high]) {
      expect(load).not.toBeNull();
      expect(load as number).toBeGreaterThan(variable.min);
      expect(load as number).toBeLessThanOrEqual(variable.max);
    }
    expect(knee.value.edge.value).toBeNull();
  });
});

describe("the law files of the start plans", () => {
  it.each(startFiles)("%s is a law of the start law set of its plan, with a finite value at each end of its range", (name) => {
    const law = lawOf(name);
    const plan = PLANS.find((each) => each.id === folderOf(name).split("/")[1]);
    expect(plan?.startLaws).toBeDefined();
    if (plan?.startLaws === undefined) return;
    const parts = name.split("/");
    // The path is `<subject>/<plan>/<cpu>/<arm>/<start>/<law>.law.json`.
    expect(parts.length).toBe(6);
    expect(["first", "second"]).toContain(parts[4]);
    const measure = plan.startLaws.measures.find((each) => `${each.law}${SUFFIX}` === parts[5]);
    expect(measure).toBeDefined();
    if (measure === undefined) return;
    expect(law.fit.residual).toBe(measure.residual);
    const variable = law.variables[0]!;
    expect([law.variables.length, variable.id]).toEqual([1, plan.startLaws.variable.id]);
    for (const load of [variable.min, variable.max]) {
      const value = lawValue(law, { [variable.id]: load });
      expect(value.tag === "err" ? value.error : []).toEqual([]);
      if (value.tag !== "ok") continue;
      expect([value.value.value, value.value.interval.low, value.value.interval.high].every(Number.isFinite)).toBe(true);
    }
    expect(heldOutError(law)).toBeLessThan(HELD_OUT_LIMIT);
  });
});
