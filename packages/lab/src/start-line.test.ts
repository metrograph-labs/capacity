import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { LIMITS_FORMAT, type LimitSet } from "@mark1russell7/capacity";
import { quantity, type Quantity } from "@mark1russell7/quantity";
import { describe, expect, it } from "vitest";
import { EPYC, XEON, runOf, timedOf } from "./law-fixtures.ts";
import { readPlans } from "./plan.ts";
import { isScaleLine } from "./scale-line.ts";
import {
  BRACKET_SUFFIX,
  bracketHoldOf,
  expectedStartLine,
  LIMITS_FOLDER,
  LINE_SUFFIX,
  lineAt,
  readStartBracket,
  START_BRACKET_FORMAT,
  START_LINE_FORMAT,
  startBracketOf,
  startLineOf,
  type StartBracket,
  type StartBracketPoint,
  type StartLineSpec,
} from "./start-line.ts";
import { START_MEASURES, START_RECORD_FORMAT, type StartMeasure, type StartReading, type StartRecord } from "./start-measure.ts";
import type { StartCase } from "./start.ts";
import type { LawJob } from "./manifest.ts";

// The jobs of the tests are 5 jobs of the plan alerts-start-routes-limit-mid in two CI runs, as the run 46304639355 gave them.

const PLAN = readPlans(fileURLToPath(new URL("../plans/", import.meta.url))).plans.find((each) => each.id === "alerts-start-routes-limit-mid")!;
const PLAN_CASE = PLAN.cases[0] as StartCase;
const TEMPLATE = PLAN_CASE.points[0]!;
/** This function gives a point of the case with the inputs of the first point of the plan, and the persons and the incidents. */
const casePoint = (persons: number, incidents: number): StartCase["points"][number] => ({
  id: `persons-${persons}-incidents-${incidents}`,
  at: { ...TEMPLATE.at, persons: quantity(persons, "{person}"), incidents: quantity(incidents, "{incident}") },
});
/** The case of the tests has the points of the run 46304639355, thus a change of the grid of the plan does not change the tests. */
const CASE: StartCase = { ...PLAN_CASE, points: [casePoint(1000, 100), casePoint(1000, 200), casePoint(1000, 300), casePoint(1000, 400), casePoint(200, 1000)] };
const MID = { ...PLAN, cases: [CASE] };
const ROUTES = { id: "routes", unit: "{route}" };
const CLOUD = 556_269_568;
const LIMIT = 1_174_405_120;
const HOME = 2_348_810_240;
const MB = 1_000_000;

/** This function gives the routes of a point of alerts: 8 routes for each person, and one for each person and incident. */
const routesOf = (at: StartCase["points"][number]["at"]): number => (at["persons"]?.value ?? 0) * ((at["incidents"]?.value ?? 0) + 8);

/**
 * This function gives the start record of one job. A point of 1000 persons fails above 100 incidents. The point of 200
 * persons and 1000 incidents fails on the first two jobs, and it gives a heap peak of 800 MB on the others.
 */
const jobRecordOf = (job: number): StartRecord => {
  const readings: StartReading[] = [];
  const failures: { arm: string; case: string; round: number; reason: string; kind: string }[] = [];
  for (const point of CASE.points) {
    const persons = point.at["persons"]?.value ?? 0;
    const incidents = point.at["incidents"]?.value ?? 0;
    const fails = (persons === 1000 && incidents > 100) || (persons === 200 && job < 2);
    for (const [copy, arm] of ["main", "main~aa"].entries()) {
      if (fails) {
        failures.push({ arm, case: point.id, round: 0, reason: "reached the heap limit of V8", kind: "heap" });
        continue;
      }
      const base = Object.fromEntries(Object.entries(START_MEASURES).map(([name, unit]) => [name, quantity(1, unit)])) as Record<StartMeasure, Quantity>;
      const heapPeak = quantity((persons === 1000 ? 530 : 800) * MB + MB * job + 1000 * copy, "B");
      readings.push({ arm, point: point.id, round: 0, position: copy, measures: { ...base, heapPeak }, open: [], stalled: false, ballasts: [], samples: [], amounts: { routes: quantity(routesOf(point.at), "{route}") } } as unknown as StartReading);
    }
  }
  return {
    format: START_RECORD_FORMAT,
    case: CASE,
    machine: { cpu: job < 2 ? EPYC : XEON },
    job: String(job + 1),
    pairs: ["main~aa"],
    readings,
    orders: CASE.points.map((point) => ({ case: point.id, round: 0, arms: ["main", "main"] })),
    failures,
    skipped: [],
  } as unknown as StartRecord;
};

const jobsOf = (count = 5): LawJob[] =>
  Array.from({ length: count }, (_, job) => {
    const record = jobRecordOf(job);
    return { timed: timedOf(MID.id, runOf(job < 3 ? 60 : 61), record.machine.cpu, `2026-11-29T20:${String(job).padStart(2, "0")}:00Z`), records: [], starts: [record] };
  });

/** This function gives a point of a bracket at 1000 persons, or at the persons of `persons`. */
const pointOf = (incidents: number, fields: Partial<StartBracketPoint>, persons = 1000): StartBracketPoint => ({
  id: `persons-${persons}-incidents-${incidents}`,
  at: { persons: quantity(persons, "{person}"), incidents: quantity(incidents, "{incident}") },
  starts: 10,
  failures: 0,
  kinds: [],
  worst: 500 * MB,
  amount: persons * (incidents + 8),
  ...fields,
});

const FAILED: Partial<StartBracketPoint> = { failures: 10, kinds: ["heap"], worst: null, amount: null };

/** This function gives a bracket of the plan `plan` at a heap limit, with its points. */
const bracketOf = (plan: string, ceiling: number, points: readonly StartBracketPoint[]): StartBracket => ({
  format: START_BRACKET_FORMAT,
  plan,
  case: `${plan}/grid`,
  subject: "alerts-runtime",
  app: null,
  arm: "main",
  commit: "fda7d62ee4f1f89aedcd898d4733e883b9d80f3f",
  target: CASE.target,
  ceiling: quantity(ceiling, "B"),
  variable: ROUTES,
  measure: { id: "heapPeak", unit: "B" },
  runs: [],
  cpus: [EPYC],
  points,
});

const LIMITS: LimitSet = {
  format: LIMITS_FORMAT,
  id: "alerts-scale",
  title: "The limits of one copy of alerts",
  limits: [{ id: "heap", measure: "heap", ceiling: { kind: "resource", resource: "heap" }, headroom: 0.2 }],
};

const SPEC: StartLineSpec = { format: START_LINE_FORMAT, id: "alerts-routes", title: "The routes line of alerts", brackets: ["cloud", "mid", "home"], limits: "alerts-scale", limit: "heap" };

const BRACKETS: readonly StartBracket[] = [
  bracketOf("home", HOME, [pointOf(100, {}), pointOf(400, {}), pointOf(600, FAILED)]),
  bracketOf("cloud", CLOUD, [pointOf(20, { worst: 400 * MB }), pointOf(40, FAILED)]),
  bracketOf("mid", LIMIT, [pointOf(100, {}), pointOf(200, FAILED), pointOf(1000, { failures: 6, kinds: ["heap"], worst: 808 * MB }, 200)]),
];

describe("the start bracket", () => {
  it("counts the starts and the failures of each point, with the worst heap peak and the routes of the readings", () => {
    const bracket = startBracketOf(MID, jobsOf(), { variable: ROUTES, measure: "heapPeak" });
    expect(bracket).toMatchObject({ format: START_BRACKET_FORMAT, plan: MID.id, case: CASE.id, arm: "main", ceiling: { value: LIMIT, unit: "B" }, variable: ROUTES, measure: { id: "heapPeak", unit: "B" } });
    expect(bracket.runs.map((each) => each.id)).toEqual(["60/1/1", "60/2/1", "60/3/1", "61/4/1", "61/5/1"]);
    expect(bracket.cpus).toEqual([EPYC, XEON].sort());
    const [low, next] = bracket.points;
    expect(low).toMatchObject({ id: "persons-1000-incidents-100", starts: 10, failures: 0, kinds: [], worst: 534 * MB + 1000, amount: 108_000 });
    expect(next).toMatchObject({ id: "persons-1000-incidents-200", starts: 10, failures: 10, kinds: ["heap"], worst: null, amount: null });
    expect(bracket.points.at(-1)).toMatchObject({ id: "persons-200-incidents-1000", starts: 10, failures: 4, worst: 804 * MB + 1000, amount: 201_600 });
  });

  it("gives the hold of the mid run: 108000 routes, with the failure of the other shape at 201600", () => {
    const bracket = startBracketOf(MID, jobsOf(), { variable: ROUTES, measure: "heapPeak" });
    expect(bracketHoldOf(bracket, 0.2)).toEqual({
      hold: 108_000,
      held: "persons-1000-incidents-100",
      fail: 201_600,
      failed: ["persons-1000-incidents-200", "persons-1000-incidents-300", "persons-1000-incidents-400", "persons-200-incidents-1000"],
    });
  });

  it("refuses a case with no heap limit, a reading with no amount, and fewer than 5 jobs", () => {
    const bare = { ...MID, cases: [{ ...CASE, target: { ...CASE.target, heapLimit: null } }] };
    expect(() => startBracketOf(bare, jobsOf(), { variable: ROUTES, measure: "heapPeak" })).toThrow(`The case "${CASE.id}" has no heap limit.`);
    expect(() => startBracketOf(MID, jobsOf(), { variable: { id: "holds", unit: "{hold}" }, measure: "heapPeak" })).toThrow('has no amount of the variable "holds"');
    expect(() => startBracketOf(MID, jobsOf(4), { variable: ROUTES, measure: "heapPeak" })).toThrow("The limits need the records of 5 or more CI runs");
  });
});

describe("the hold of a bracket", () => {
  it("does not hold a point over the share of the ceiling, or a point with a failure", () => {
    const bracket = bracketOf("mid", LIMIT, [pointOf(50, {}), pointOf(100, { worst: 0.81 * LIMIT }), pointOf(150, FAILED)]);
    expect(bracketHoldOf(bracket, 0.2)).toEqual({ hold: 58_000, held: "persons-1000-incidents-50", fail: 108_000, failed: ["persons-1000-incidents-100", "persons-1000-incidents-150"] });
    expect(bracketHoldOf(bracket, 0.15).hold).toBe(108_000);
  });

  it("does not hold an amount above a failure of another shape, or above a failure with no amount and no point below it", () => {
    // The shape of 200 persons fails at 150 incidents: 31600 routes, below the 58000 routes of 1000 persons and 50 incidents.
    const other = bracketOf("mid", LIMIT, [pointOf(10, {}), pointOf(50, {}), pointOf(150, { failures: 1, kinds: ["heap"] }, 200)]);
    expect(bracketHoldOf(other, 0.2)).toEqual({ hold: 18_000, held: "persons-1000-incidents-10", fail: 31_600, failed: ["persons-200-incidents-150"] });
    const unknown = bracketOf("mid", LIMIT, [pointOf(10, {}), pointOf(50, {}), pointOf(20, FAILED, 200)]);
    expect(() => bracketHoldOf(unknown, 0.2)).toThrow('The bracket of "mid" holds no point at the headroom 0.2.');
  });

  it("refuses a headroom out of the range and a bracket with no point that holds", () => {
    expect(() => bracketHoldOf(BRACKETS[1]!, 1)).toThrow(RangeError);
    expect(() => bracketHoldOf(bracketOf("mid", LIMIT, [pointOf(100, FAILED)]), 0.2)).toThrow("Add a smaller point.");
  });
});

describe("the line of the brackets", () => {
  const line = startLineOf(SPEC, BRACKETS, [LIMITS]);

  it("gives the hold of each bracket, in the order of the ceilings, with the headroom of the limit", () => {
    expect(line).toMatchObject({ ...SPEC, variable: ROUTES, measure: { id: "heapPeak", unit: "B" }, unit: "B", headroom: 0.2 });
    expect(line.points.map((each) => [each.plan, each.ceiling, each.hold, each.fail])).toEqual([
      ["cloud", CLOUD, 28_000, null],
      ["mid", LIMIT, 108_000, 201_600],
      ["home", HOME, 408_000, null],
    ]);
  });

  it("gives the point of the largest ceiling that is not above the ceiling of a copy", () => {
    expect(lineAt(line, quantity(CLOUD - 1, "B"))).toBeUndefined();
    expect(lineAt(line, quantity(CLOUD, "B"))?.plan).toBe("cloud");
    expect(lineAt(line, quantity(2, "GiB"))?.plan).toBe("mid");
    expect(lineAt(line, quantity(64, "GiB"))?.plan).toBe("home");
    expect(() => lineAt(line, quantity(1, "s"))).toThrow(RangeError);
  });

  it("refuses a missing bracket or limit, two brackets with one ceiling, and brackets that do not agree", () => {
    expect(() => startLineOf({ ...SPEC, brackets: ["none"] }, BRACKETS, [LIMITS])).toThrow('names the plan "none", and it has no bracket.');
    expect(() => startLineOf({ ...SPEC, limit: "cpu" }, BRACKETS, [LIMITS])).toThrow('names the limit "cpu"');
    expect(() => startLineOf({ ...SPEC, brackets: ["mid", "copy"] }, [...BRACKETS, { ...BRACKETS[2]!, plan: "copy" }], [LIMITS])).toThrow("have one ceiling");
    // The home target fails at 58000 routes, and the smaller mid target holds 108000.
    const wrong = bracketOf("home", HOME, [pointOf(10, {}), pointOf(50, { failures: 1, kinds: ["heap"] })]);
    expect(() => startLineOf(SPEC, [BRACKETS[1]!, BRACKETS[2]!, wrong], [LIMITS])).toThrow("The brackets do not agree");
  });
});

describe("the bracket and line files of the package capacity", () => {
  const names = readdirSync(LIMITS_FOLDER);

  it("are of their format, with the name of their plan or their id", () => {
    for (const name of names.filter((each) => each.endsWith(BRACKET_SUFFIX))) {
      expect(`${readStartBracket(join(LIMITS_FOLDER, name)).plan}${BRACKET_SUFFIX}`, name).toBe(name);
    }
  });

  it("are the line of their spec, from the brackets and the limit set", () => {
    // A scale line comes from the laws, and `scale-line.test.ts` holds it.
    for (const name of names.filter((each) => each.endsWith(LINE_SUFFIX) && !isScaleLine(join(LIMITS_FOLDER, each)))) {
      const { read, expected } = expectedStartLine(join(LIMITS_FOLDER, name));
      expect(name, "The name of a line file is its id.").toBe(`${read.id}${LINE_SUFFIX}`);
      // A difference tells that a bracket or a limit changed after the line file. Write it again with `node src/start-line.main.ts line`.
      expect(read, name).toEqual(expected);
    }
  });
});
