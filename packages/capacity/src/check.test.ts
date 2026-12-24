import { app, lit, offset, ref, type Expr } from "@mark1russell7/vex";
import { describe, expect, it } from "vitest";
import { checkLaw } from "./check.ts";
import type { Law, LawRunFit, RunPoint, Variable } from "./law.ts";
import { hinge, sampleLaw, samplePoints } from "./sample.fixture.ts";

type Change = (law: Law) => Law;

const withProgram = (program: unknown): Change => (law) => ({ ...law, form: { ...law.form, program: program as Expr } });
const withVariable = (change: Partial<Variable>): Change => (law) => ({
  ...law,
  variables: [{ ...(law.variables[0] as Variable), ...change }],
});
const withRun = (change: Partial<Law["evidence"]["runs"][number]>): Change => (law) => ({
  ...law,
  evidence: { runs: [{ ...(law.evidence.runs[0] as Law["evidence"]["runs"][number]), ...change }] },
});
const withNoise = (change: Partial<Law["noise"]>): Change => (law) => ({ ...law, noise: { ...law.noise, ...change } });
const withNoiseRun = (change: Partial<Law["noise"]["runs"][number]>): Change => (law) => ({
  ...law,
  noise: { ...law.noise, runs: [{ ...(law.noise.runs[0] as Law["noise"]["runs"][number]), ...change }] },
});

/** This idle base is the base of a net law: the median of three bases of the CPU model. */
const IDLE: NonNullable<Law["idle"]> = {
  load: '{"connections":{"mode":"pipeline"},"instance":{"resources":{}}}',
  cpu: "AMD EPYC 7763 64-Core Processor",
  bases: 3,
  runs: 9,
  measures: { "cpu.rate": { value: 0.01, unit: "{core}" }, "memory.own": { value: 1_000_000, unit: "B" } },
};

/** This function gives the sample law net of its idle base, with a change of the base. */
const withIdle = (change: Partial<typeof IDLE>): Change => (law) => ({ ...law, conditions: { ...law.conditions, idle: "net" }, idle: { ...IDLE, ...change } });

/** This entry is a correct entry of the history of the sample law. */
const ENTRY: LawRunFit = { run: sampleLaw().evidence.runs[0]!, form: "hinge", points: 60, constants: sampleLaw().constants };

/** This function changes the one entry of the history of the sample law. */
const withEntry = (change: Partial<LawRunFit>): Change => (law) => ({ ...law, history: [{ ...ENTRY, ...change }] });

const withPoint = (change: (point: RunPoint) => RunPoint): Change => (law) => ({
  ...law,
  points: samplePoints().map((point, index) => (index === 3 ? change(point) : point)),
});

/** Each case breaks one rule of a law. The check must find the problem with this code at this path. */
const cases: readonly (readonly [name: string, change: Change, code: string, path: string])[] = [
  ["a different format", (law) => ({ ...law, format: "capacity-law/2" as Law["format"] }), "format", "format"],
  ["an id with a space", (law) => ({ ...law, id: "Node HTTP" }), "id", "id"],
  ["an empty title", (law) => ({ ...law, title: " " }), "id", "title"],
  ["a subject with a capital", (law) => ({ ...law, subject: "Node" }), "id", "subject"],
  ["a unit that is an alias", (law) => ({ ...law, measure: { id: "cpu", unit: "µs" } }), "unit", "measure.unit"],
  ["a unit that is no unit", withVariable({ unit: "requests each second" }), "unit", "variables[0].unit"],
  ["a range that does not move", withVariable({ min: 4000 }), "range", "variables[0]"],
  ["a range that is not finite", withVariable({ max: Number.POSITIVE_INFINITY }), "range", "variables[0]"],
  ["a log scale from 0", withVariable({ min: 0 }), "range", "variables[0]"],
  ["a variable with a bad name", withVariable({ id: "request rate" }), "id", "variables[0].id"],
  ["two variables with one name", (law) => ({ ...law, variables: [...law.variables, ...law.variables] }), "id", "variables"],
  [
    "more variables than the limit",
    (law) => ({
      ...law,
      variables: Array.from({ length: 9 }, (_, index) => ({ ...(law.variables[0] as Variable), id: `v${index}` })),
    }),
    "range",
    "variables",
  ],
  ["a condition that is not finite", (law) => ({ ...law, conditions: { cores: Number.NaN } }), "condition", "conditions.cores"],
  ["a condition with a bad unit", (law) => ({ ...law, conditions: { memory: { value: 1, unit: "megs" } } }), "condition", "conditions.memory"],
  ["a condition with a bad name", (law) => ({ ...law, conditions: { "CPU model": "x" } }), "id", "conditions.CPU model"],
  ["no constant", (law) => ({ ...law, constants: [], replicates: law.replicates.map(() => []) }), "constant", "constants"],
  [
    "a constant that is not finite",
    (law) => ({ ...law, constants: law.constants.map((constant, index) => (index === 1 ? { ...constant, value: Number.NaN } : constant)) }),
    "constant",
    "constants[1].value",
  ],
  [
    "a constant with the name of a variable",
    (law) => ({ ...law, constants: law.constants.map((constant, index) => (index === 0 ? { ...constant, id: "rate" } : constant)) }),
    "id",
    "constants[0].id",
  ],
  [
    "two constants with one name",
    (law) => ({ ...law, constants: law.constants.map((constant, index) => (index === 1 ? { ...constant, id: "c0" } : constant)) }),
    "id",
    "constants",
  ],
  ["too few replicates", (law) => ({ ...law, replicates: law.replicates.slice(0, 39) }), "replicates", "replicates"],
  [
    "a replicate with a missing number",
    (law) => ({ ...law, replicates: law.replicates.map((row, index) => (index === 5 ? row.slice(1) : row)) }),
    "replicates",
    "replicates[5]",
  ],
  [
    "a constant outside each of its replicates",
    (law) => ({ ...law, constants: law.constants.map((constant, index) => (index === 0 ? { ...constant, value: 8 } : constant)) }),
    "replicates",
    "constants[0].value",
  ],
  [
    "a constant with the same value in each replicate, as a shape at the edge of its search gives",
    (law) => ({
      ...law,
      replicates: law.replicates.map((row, index) => row.map((value, column) => (column === 1 ? (law.constants[1]?.value as number) * (1 - 1e-11 * (index % 2)) : value))),
    }),
    "flat",
    "constants[1]",
  ],
  ["a program that is not an expression", withProgram({ tag: "what" }), "program", "form.program"],
  ["a program that is not there", withProgram(undefined), "program", "form.program"],
  ["a program that reads an unknown name", withProgram(app("add", hinge, ref("size"))), "read", "form.program"],
  ["a program that reads a nested name", withProgram(app("add", hinge, ref(["c0", "low"]))), "read", "form.program"],
  ["a program that reads a different record", withProgram(app("add", hinge, ref("rate", [offset(1)]))), "read", "form.program"],
  ["a program that does not read a constant", withProgram(app("add", ref("c0"), app("multiply", ref("c1"), ref("rate")))), "read", "form.program"],
  ["a program with an unknown op", withProgram(app("smooth", hinge)), "value", "form.program"],
  [
    "a program with no value at a corner",
    withProgram(app("add", hinge, app("divide", lit(1), app("subtract", ref("rate"), lit(100))))),
    "value",
    "form.program",
  ],
  [
    "a replicate with no value at the middle",
    (law) => ({
      ...withProgram(app("add", hinge, app("sqrt", app("subtract", ref("c0"), lit(0.0785)))))(law),
    }),
    "value",
    "replicates",
  ],
  ["a fit with no method", (law) => ({ ...law, fit: { ...law.fit, method: "" } }), "fit", "fit.method"],
  ["too few residuals", (law) => ({ ...law, fit: { ...law.fit, residuals: law.fit.residuals.slice(0, 39) } }), "fit", "fit.residuals"],
  [
    "a residual that is not finite",
    (law) => ({ ...law, fit: { ...law.fit, residuals: [...law.fit.residuals, Number.NaN] } }),
    "fit",
    "fit.residuals",
  ],
  [
    "a loser that is the form of the law",
    (law) => ({ ...law, fit: { ...law.fit, losers: [{ form: "hinge", error: { mae: 1, rmse: 2 } }] } }),
    "fit",
    "fit.losers[0].form",
  ],
  [
    "a loser with a mean error above its root mean square error",
    (law) => ({ ...law, fit: { ...law.fit, losers: [{ form: "linear", error: { mae: 2, rmse: 1 } }] } }),
    "fit",
    "fit.losers[0].error",
  ],
  [
    "two losers with one form",
    (law) => ({ ...law, fit: { ...law.fit, losers: [...law.fit.losers, ...law.fit.losers] } }),
    "fit",
    "fit.losers",
  ],
  ["no run", (law) => ({ ...law, evidence: { runs: [] } }), "evidence", "evidence.runs"],
  ["a run with no secure address", withRun({ url: "http://example.com/run" }), "evidence", "evidence.runs[0].url"],
  ["a run with a short commit", withRun({ commit: "0123456" }), "evidence", "evidence.runs[0].commit"],
  ["a run with a date and no time", withRun({ date: "2026-11-18" }), "evidence", "evidence.runs[0].date"],
  ["a run with a date that does not exist", withRun({ date: "2026-13-40T00:00:00Z" }), "evidence", "evidence.runs[0].date"],
  ["a noise floor below 0", withNoise({ floor: -0.001 }), "noise", "noise.floor"],
  ["a noise floor that is not finite", withNoise({ floor: Number.POSITIVE_INFINITY }), "noise", "noise.floor"],
  ["a noise with no CPU model", withNoise({ cpu: " " }), "noise", "noise.cpu"],
  ["a noise with no run", withNoise({ runs: [] }), "noise", "noise.runs"],
  ["a noise run with no secure address", withNoiseRun({ url: "http://example.com/run" }), "noise", "noise.runs[0].url"],
  ["a noise run with a short commit", withNoiseRun({ commit: "89abcde" }), "noise", "noise.runs[0].commit"],
  ["a noise run with a date and no time", withNoiseRun({ date: "2026-11-19" }), "noise", "noise.runs[0].date"],
  ["a net law with no idle base", (law) => ({ ...law, conditions: { ...law.conditions, idle: "net" } }), "idle", "idle"],
  ["an idle base in a law of gross values", (law) => ({ ...law, idle: IDLE }), "idle", "idle"],
  ["an idle base with no load", withIdle({ load: " " }), "idle", "idle.load"],
  ["an idle base with no CPU model", withIdle({ cpu: "" }), "idle", "idle.cpu"],
  ["an idle base of no base", withIdle({ bases: 0 }), "idle", "idle.bases"],
  ["an idle base with a part of a run", withIdle({ runs: 2.5 }), "idle", "idle.runs"],
  ["an idle base with fewer runs than bases", withIdle({ runs: 2 }), "idle", "idle.runs"],
  ["an idle base with no measure", withIdle({ measures: {} }), "idle", "idle.measures"],
  ["an idle measure that is not finite", withIdle({ measures: { "cpu.rate": { value: Number.NaN, unit: "{core}" } } }), "idle", "idle.measures.cpu.rate"],
  ["an idle measure with a bad unit", withIdle({ measures: { "memory.own": { value: 1, unit: "megs" } } }), "idle", "idle.measures.memory.own"],
  ["an idle measure with a bad name", withIdle({ measures: { "Memory own": { value: 1, unit: "B" } } }), "id", "idle.measures.Memory own"],
  ["fewer points than residuals", (law) => ({ ...law, points: samplePoints().slice(1) }), "point", "points"],
  ["a point with no value of the variable", withPoint((point) => ({ ...point, load: {} })), "point", "points[3].load.rate"],
  ["a point with a variable that the law does not have", withPoint((point) => ({ ...point, load: { ...point.load, size: 1 } })), "point", "points[3].load.size"],
  ["a point outside the range of the variable", withPoint((point) => ({ ...point, load: { rate: 5000 } })), "point", "points[3].load.rate"],
  ["a point with a value that is not finite", withPoint((point) => ({ ...point, value: Number.NaN })), "point", "points[3].value"],
  ["a point with no run of the evidence", withPoint((point) => ({ ...point, run: 1 })), "point", "points[3].run"],
  ["a point with a run that is not an index", withPoint((point) => ({ ...point, run: 0.5 })), "point", "points[3].run"],
  ["an entry of the history with a run that has no commit", withEntry({ run: { ...ENTRY.run, commit: "main" } }), "history", "history[0].run.commit"],
  ["an entry of the history with a bad form", withEntry({ form: "The hinge" }), "id", "history[0].form"],
  ["an entry of the history with no point", withEntry({ points: 0 }), "history", "history[0].points"],
  ["an entry of the history with no constant", withEntry({ form: "linear", constants: [] }), "history", "history[0].constants"],
  ["an entry of the history with a constant two times", withEntry({ form: "linear", constants: [{ id: "base", value: 1 }, { id: "base", value: 2 }] }), "history", "history[0].constants"],
  ["an entry of the history with a constant that is not finite", withEntry({ form: "constant", constants: [{ id: "base", value: Number.NaN }] }), "history", "history[0].constants"],
  ["an entry of the history with the form of the law and other constants", withEntry({ constants: [{ id: "base", value: 1 }] }), "history", "history[0].constants"],
  ["a run two times in the history", (law) => ({ ...law, history: [ENTRY, ENTRY] }), "history", "history"],
  ["a history that is not in the order of the dates", (law) => ({ ...law, history: [{ ...ENTRY, run: { ...ENTRY.run, url: `${ENTRY.run.url}2`, date: "2026-12-18T14:00:00Z" } }, ENTRY] }), "history", "history[1]"],
  ["bounds and no points", (law) => ({ ...law, bounds: samplePoints().slice(0, 1) }), "point", "bounds"],
  ["an empty list of bounds", (law) => ({ ...law, points: samplePoints(), bounds: [] }), "point", "bounds"],
  ["a bound with no value of the variable", (law) => ({ ...law, points: samplePoints(), bounds: [{ ...samplePoints()[0]!, load: {} }] }), "point", "bounds[0].load.rate"],
  ["a bound with no run of the evidence", (law) => ({ ...law, points: samplePoints(), bounds: [{ ...samplePoints()[0]!, run: 1 }] }), "point", "bounds[0].run"],
  ["a point with a job that is not a time", withPoint((point) => ({ ...point, job: "the second job" })), "point", "points[3].job"],
];

describe("checkLaw", () => {
  it("finds no problem in the sample law", () => {
    expect(checkLaw(sampleLaw())).toEqual([]);
  });

  it("finds no problem in the sample law with the points of its fit", () => {
    expect(checkLaw({ ...sampleLaw(), points: samplePoints() })).toEqual([]);
    // a bound has no residual, and its load can be past the range of the measured points
    expect(checkLaw({ ...sampleLaw(), points: samplePoints(), bounds: [{ ...samplePoints()[0]!, load: { rate: 5000 } }] })).toEqual([]);
  });

  it("finds no problem in a law with a history", () => {
    expect(checkLaw(withEntry({})(sampleLaw()))).toEqual([]);
  });

  it("finds no problem in a law net of its idle base", () => {
    expect(checkLaw(withIdle({})(sampleLaw()))).toEqual([]);
  });

  it("finds no problem in a law with no variable", () => {
    const law = sampleLaw();
    const constant: Law = {
      ...law,
      variables: [],
      form: { id: "constant", program: ref("c0") },
      constants: law.constants.slice(0, 1),
      replicates: law.replicates.map((row) => row.slice(0, 1)),
      fit: { ...law.fit, losers: [] },
    };
    expect(checkLaw(constant)).toEqual([]);
  });

  it.each(cases)("finds %s", (_name, change, code, path) => {
    const problems = checkLaw(change(sampleLaw()));
    expect(problems.map((problem) => `${problem.code} ${problem.path}`)).toContain(`${code} ${path}`);
  });

  it("gives each problem a message that is a sentence", () => {
    for (const [, change] of cases) {
      for (const problem of checkLaw(change(sampleLaw()))) {
        expect(problem.message).toMatch(/^[A-Z"].*\.$/);
      }
    }
  });
});
