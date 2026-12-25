import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { LAW_FORMAT, catalogForm, compositionValue, formOf, isLawTerm, scaleRule, type Amounts, type Composition, type Law } from "@mark1russell7/capacity";
import { describe, expect, it } from "vitest";
import { ALERTS_COMPOSITIONS, APP_COMPOSITIONS, OTEL_SINK_COMPOSITIONS, composedOf, type CompositionSpec } from "./compose.ts";
import { readCompositions, readLaws } from "./jobs.ts";
import { readPlans } from "./plan.ts";

const CAPACITY = fileURLToPath(new URL("../../capacity/", import.meta.url));
const PLANS = readPlans(fileURLToPath(new URL("../plans/", import.meta.url))).plans;
const COMMAND = fileURLToPath(new URL("./compose.main.ts", import.meta.url));
/** This number is the time budget of a test that starts the command, in ms. */
const COMMAND_TIME = 60_000;

const LAWS = readLaws(join(CAPACITY, "laws"));

/** The variable of a law of the tests, with its range. */
type Variable = Law["variables"][number];
const BURST: Variable = { id: "burst", unit: "{event}/s", min: 0, max: 80, scale: "linear" };
const LOG: Variable = { id: "log", unit: "MiB", min: 4, max: 953, scale: "log" };

const INCIDENTS: Variable = { id: "incidents", unit: "{incident}", min: 0, max: 3000, scale: "linear" };

/** This function gives a law `base + slope * variable` with an id. The rows of the law change the slope by 4 % or less. */
const lawOf = (id: string, unit: string, variable: Variable, base: number, slope: number): Law => ({
  format: LAW_FORMAT,
  id,
  title: id,
  subject: id.split("/")[0]!,
  measure: { id: id.split("/").at(-1)!, unit },
  variables: [variable],
  conditions: { "cpu.model": "Intel(R) Xeon(R) 6975P-C" },
  form: formOf(catalogForm("linear")!, { variable: variable.id }),
  constants: [
    { id: "base", value: base },
    { id: "slope", value: slope },
  ],
  replicates: Array.from({ length: 41 }, (_, row) => [base, slope * (1 + (row - 20) / 500)]),
  fit: { method: "least-squares", residual: "absolute", residuals: Array.from({ length: 41 }, () => 0), losers: [] },
  evidence: { runs: [] },
  noise: { floor: 0, cpu: "Intel(R) Xeon(R) 6975P-C", runs: [] },
});

const UNITS = { "watch-cores": "{core}", "watch-heap-peak": "B", "watch-peak": "B" } as const;
type LawName = keyof typeof UNITS;
const NAMES = Object.keys(UNITS) as readonly LawName[];

/** This function gives the laws of a start plan of alerts, one for each name, with one slope. */
const planLaws = (plan: string, variable: Variable, slope: number, names: readonly LawName[] = NAMES): readonly Law[] =>
  names.map((name) => lawOf(`alerts-runtime/${plan}/xeon-6975p-c/main/first/${name}`, UNITS[name], variable, 1000, slope));

/** The laws of the catalog with a burst law: 2 MB of memory and of used heap for each event each second of the burst. */
const WITH_BURST = [...LAWS, ...planLaws("alerts-start-burst", BURST, 2_000_000)];

const find = (compositions: readonly Composition[], measure: string): Composition => compositions.find((each) => each.measure.id === measure)!;
const plansOf = (composition: Composition): readonly string[] => composition.terms.filter(isLawTerm).map((term) => term.law.split("/")[1]!);

/** This function gives the value of a composition at one event each second and other levels. */
const valueAt = (composition: Composition, laws: readonly Law[], levels: Amounts = {}): number => {
  const result = compositionValue(composition, { laws }, { classes: [], levels: { event: { value: 1, unit: "{event}/s" }, ...levels } });
  if (result.tag === "err") throw new Error(result.error.message);
  return result.value.value;
};

describe("the specs of the apps", () => {
  it.each(APP_COMPOSITIONS.map((spec) => [spec.subject, spec] as const))("%s: its compositions are the composition files of the package capacity", (subject, spec) => {
    // A difference tells that new laws are in the catalog. Write the files again with `node src/compose.main.ts`.
    expect(composedOf(spec, LAWS)).toEqual(readCompositions(join(CAPACITY, "compositions")).filter((each) => each.subject === subject));
  });

  it.each(APP_COMPOSITIONS.map((spec) => [spec.subject, spec] as const))("%s: each plan of a part gives each law that the spec reads, over the variable of the base", (_, spec) => {
    for (const part of spec.parts) {
      for (const id of part.plans) {
        const startLaws = PLANS.find((plan) => plan.id === id)?.startLaws;
        const laws = startLaws?.measures.map((measure) => measure.law) ?? [];
        const needed = spec.measures.filter(({ measure }) => part.measures?.includes(measure.id) ?? true).map((measure) => measure.law);
        expect(laws).toEqual(expect.arrayContaining(needed));
        if (part.base !== undefined) expect(Object.keys(part.base)).toEqual([startLaws?.variable.id]);
      }
    }
  });
});

describe("the compositions of the OTLP sink", () => {
  const sinkLaws = (plan: string, variable: Variable, slope: number): readonly Law[] =>
    NAMES.map((name) => lawOf(`otel-sink/${plan}/xeon-6975p-c/main/first/${name}`, UNITS[name], variable, name === "watch-cores" ? 0.01 : 80_000_000, name === "watch-cores" ? slope / 100_000_000 : slope));
  const exportsLaws = sinkLaws("otel-sink-start-traces", { id: "traces", unit: "{request}/s", min: 0, max: 100, scale: "linear" }, 1_000_000);
  const storeLaws = sinkLaws("otel-sink-start-store", { id: "store", unit: "MiB", min: 2, max: 381, scale: "log" }, 500_000);

  it("come from the laws of its exports and of its store, and wait for both", () => {
    expect(composedOf(OTEL_SINK_COMPOSITIONS, exportsLaws)).toEqual([]);
    const compositions = composedOf(OTEL_SINK_COMPOSITIONS, [...exportsLaws, ...storeLaws]);
    expect(compositions.map((each) => each.id)).toEqual(["cpu", "heap", "memory"].map((id) => `otel-sink/xeon-6975p-c/${id}`));
    expect(find(compositions, "memory").title).toBe("The highest memory of the OTLP sink under the load of the exports of spans and the store on the Intel Xeon 6975P-C");
  });

  it("give a scale rule: the exports each second that need one more instance, for a store", () => {
    const laws = [...exportsLaws, ...storeLaws];
    const compositions = composedOf(OTEL_SINK_COMPOSITIONS, laws);
    const model = {
      instance: { resources: { memory: { value: 256, unit: "MB" } } },
      limits: [{ id: "memory", measure: "memory", ceiling: { kind: "resource", resource: "memory" }, headroom: 0.1 }],
      compositions: [find(compositions, "memory")],
      catalog: { laws, compositions },
    } as const;
    const given = { store: { value: 116, unit: "MiB" } };
    const rule = scaleRule(model, { classes: [], levels: { traces: { value: 1, unit: "{request}/s" } } }, { given });
    if (rule.tag === "err") throw new Error(rule.error.message);
    // 230.4 MB less 80 MB of the process and 50 MB of the store above its base leaves 100.4 MB, thus 100.4 exports of 1 MB
    expect(rule.value).toMatchObject({ count: { value: 1 }, extrapolated: false, next: { count: 1, binding: "memory" } });
    expect(Math.abs((rule.value.next?.factor.value ?? 0) - 100.4)).toBeLessThan(0.5);
  });
});

describe("the compositions of alerts from its laws", () => {
  it("have a term of a short burst in the memory and in the used heap when the burst has laws", () => {
    const compositions = composedOf(ALERTS_COMPOSITIONS, WITH_BURST);
    for (const measure of ["memory", "heap"]) {
      expect(plansOf(find(compositions, measure))).toContain("alerts-start-burst");
      expect(find(compositions, measure).title).toContain("the open incidents and a short burst of events on the Intel Xeon 6975P-C");
    }
    // The CPU of the watch is a mean over more time than the burst.
    expect(plansOf(find(compositions, "cpu"))).not.toContain("alerts-start-burst");
  });

  it("give more memory with a burst, and the same memory with no burst", () => {
    const before = find(composedOf(ALERTS_COMPOSITIONS, LAWS), "memory");
    const after = find(composedOf(ALERTS_COMPOSITIONS, WITH_BURST), "memory");
    const steady = valueAt(before, LAWS);
    expect(valueAt(after, WITH_BURST)).toBeCloseTo(steady, 3);
    expect(valueAt(after, WITH_BURST, { burst: { value: 0, unit: "{event}/s" } })).toBeCloseTo(steady, 3);
    // The highest minute of the live load has 34.7 events each second.
    expect(valueAt(after, WITH_BURST, { burst: { value: 34.7, unit: "{event}/s" } }) - steady).toBeCloseTo(34.7 * 2_000_000, 0);
  });

  it("read the log laws up to 1 GB when they are there, and the shorter ladder when one measure is not there", () => {
    const longer = [...LAWS, ...planLaws("alerts-start-log-1gb", LOG, 50_000)];
    for (const composition of composedOf(ALERTS_COMPOSITIONS, longer)) {
      expect(plansOf(composition)).toContain("alerts-start-log-1gb");
      expect(plansOf(composition)).not.toContain("alerts-start-log");
    }
    const part = [...LAWS, ...planLaws("alerts-start-log-1gb", LOG, 50_000, ["watch-peak"])];
    expect(composedOf(ALERTS_COMPOSITIONS, part)).toEqual(composedOf(ALERTS_COMPOSITIONS, LAWS));
  });

  it("read the incidents laws up to 3000 when they are there, and the shorter ladder when one measure is not there", () => {
    const longer = [...LAWS, ...planLaws("alerts-start-incidents-3000", INCIDENTS, 20_000)];
    for (const composition of composedOf(ALERTS_COMPOSITIONS, longer)) {
      expect(plansOf(composition)).toContain("alerts-start-incidents-3000");
      expect(plansOf(composition)).not.toContain("alerts-start-incidents");
    }
    const part = [...LAWS, ...planLaws("alerts-start-incidents-3000", INCIDENTS, 20_000, ["watch-cores", "watch-peak"])];
    expect(composedOf(ALERTS_COMPOSITIONS, part)).toEqual(composedOf(ALERTS_COMPOSITIONS, LAWS));
  });

  it.each([
    { state: "a log of 815.6 MB", given: { log: { value: 815.6, unit: "MB" } }, more: planLaws("alerts-start-log-1gb", LOG, 50_000) },
    { state: "2000 open incidents", given: { incidents: { value: 2000, unit: "{incident}" } }, more: planLaws("alerts-start-incidents-3000", INCIDENTS, 20_000) },
  ])("give a scale rule with no extrapolation at $state when the longer ladder has laws", ({ given, more }) => {
    const extrapolated = (laws: readonly Law[]): boolean => {
      const compositions = composedOf(ALERTS_COMPOSITIONS, laws);
      const model = {
        instance: { resources: { memory: { value: 1024, unit: "MiB" } } },
        limits: [{ id: "memory", measure: "memory", ceiling: { kind: "resource", resource: "memory" }, headroom: 0.1 }],
        compositions: [find(compositions, "memory")],
        catalog: { laws, compositions },
      } as const;
      const rule = scaleRule(model, { classes: [], levels: { event: { value: 1, unit: "{event}/s" } } }, { given });
      if (rule.tag === "err") throw new Error(rule.error.message);
      return rule.value.extrapolated;
    };
    expect(extrapolated(LAWS)).toBe(true);
    expect(extrapolated([...LAWS, ...more])).toBe(false);
  });

  it("give no composition for a CPU model with no law of a part", () => {
    const other = LAWS.filter((law) => law.id.includes("/alerts-start-event/")).map((law) => ({ ...law, id: law.id.replace("xeon-6975p-c", "epyc-7763") }));
    expect(composedOf(ALERTS_COMPOSITIONS, [...LAWS, ...other]).map((each) => each.id)).toEqual(composedOf(ALERTS_COMPOSITIONS, LAWS).map((each) => each.id));
    expect(composedOf(ALERTS_COMPOSITIONS, [])).toEqual([]);
  });

  it("refuse a base point that the law of a part does not hold", () => {
    const late = [...LAWS, ...planLaws("alerts-start-log-1gb", { ...LOG, min: 64 }, 50_000)];
    expect(() => composedOf(ALERTS_COMPOSITIONS, late)).toThrow('The base 16 MiB of "log" is not in the range of the law');
    const wrong: CompositionSpec = { ...ALERTS_COMPOSITIONS, parts: [ALERTS_COMPOSITIONS.parts[0]!, { ...ALERTS_COMPOSITIONS.parts[1]!, base: { feeds: { value: 10, unit: "{feed}" } } }] };
    expect(() => composedOf(wrong, LAWS)).toThrow('does not read the base "feeds"');
  });
});

describe("the command of the compositions", () => {
  it("writes each composition, and refuses a folder with no laws", { timeout: COMMAND_TIME }, () => {
    const out = mkdtempSync(join(tmpdir(), "capacity-compose-"));
    try {
      const done = spawnSync(process.execPath, [COMMAND, "--out", out], { encoding: "utf8" });
      expect([done.status, done.stderr]).toEqual([0, ""]);
      const name = "alerts-runtime/xeon-6975p-c/memory.composition.json";
      expect(readFileSync(join(out, name), "utf8")).toBe(readFileSync(join(CAPACITY, "compositions", name), "utf8"));
      // an app that waits for its Lab runs is in the output, and it has no file
      expect(done.stdout).toContain("otel-sink: no CPU model with a law of each part");
      const empty = join(out, "none");
      const refused = spawnSync(process.execPath, [COMMAND, "--laws", join(out, "alerts-runtime"), "--out", empty], { encoding: "utf8" });
      expect(refused.status).toBe(1);
      expect(refused.stderr).toContain("has no CPU model with a law of each part");
      expect(readdirSync(out)).toEqual(["alerts-runtime"]);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
