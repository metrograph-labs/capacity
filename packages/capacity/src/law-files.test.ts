import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { evaluate, space, type Expr } from "@mark1russell7/vex";
import { tiered } from "@mark1russell7/vex-compiler";
import { fitSeparable } from "@mark1russell7/rigor-statistics";
import { catalogForm, separableOf } from "./forms.ts";
import type { Law } from "./law.ts";
import { LAW_DOMAINS, recordOf, valuesAt } from "./program.ts";
import { readLaw } from "./schema.ts";

/** This folder holds the law files that the workflow `laws.yml` gives. A pull request puts them here. */
const LAWS = fileURLToPath(new URL("../laws/", import.meta.url));
const SUFFIX = ".law.json";
/** This pattern accepts the URL of a run of GitHub Actions. A timed run starts only in CI. */
const CI_RUN = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+$/;

const files = readdirSync(LAWS, { recursive: true, encoding: "utf8" })
  .filter((name) => name.endsWith(SUFFIX))
  .map((name) => name.split(sep).join("/"))
  .sort();

/** This function gives the value of a program at each record from the interpreter of Vex, with no compiler. */
const interpretedValues = (program: Expr, records: readonly Readonly<Record<string, number>>[]): readonly (number | undefined)[] => {
  const at = space.array(records);
  return at.keys.map((origin) => {
    const found = evaluate(program, { space: at, origin, domains: LAW_DOMAINS });
    return found.ok && typeof found.value === "number" && Number.isFinite(found.value) ? found.value : undefined;
  });
};

describe("the law files", () => {
  it("has a law file or more", () => {
    // A folder with no file gives no read, not a pass.
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files)("%s is a law with the id of its path and runs of CI", (name) => {
    const result = readLaw(JSON.parse(readFileSync(join(LAWS, name), "utf8")));
    // The diff of a failure shows each problem of the file.
    expect(result.tag === "err" ? result.error : []).toEqual([]);
    if (result.tag !== "ok") return;
    const law = result.value;
    expect(law.id).toBe(name.slice(0, -SUFFIX.length));
    expect(law.evidence.runs.length).toBeGreaterThan(0);
    for (const run of [...law.evidence.runs, ...law.noise.runs]) expect(run.url).toMatch(CI_RUN);
  });
});

/**
 * This function gives a text for each range of a law that does not start and end at a measured point. The page and the
 * scale rule read `max` as the largest measured rung. A bound comes from a start that failed, thus it is not a measured point.
 */
const rangesPastPoints = (law: Law): readonly string[] =>
  law.variables.flatMap(({ id, min, max }) => {
    const loads = (law.points ?? []).map((point) => point.load[id] ?? Number.NaN);
    const [low, high] = [Math.min(...loads), Math.max(...loads)];
    return low === min && high === max ? [] : [`${law.id}: the range of ${id} is ${min} to ${max}, and its points are ${low} to ${high}`];
  });

describe("the ranges of the law files", () => {
  const laws = files.flatMap((name) => {
    const result = readLaw(JSON.parse(readFileSync(join(LAWS, name), "utf8")));
    return result.tag === "ok" && result.value.points !== undefined ? [result.value] : [];
  });

  it("each law with points starts and ends at a measured point, thus no value past the runs reads as a measurement", () => {
    expect(laws.length).toBeGreaterThan(0);
    expect(laws.flatMap(rangesPastPoints)).toEqual([]);
  });

  it("finds a law that stops early: its range goes to the end of the plan, and its last points are failed starts", () => {
    const law = laws.find((each) => each.variables.length === 1 && (each.points?.length ?? 0) > 1)!;
    const variable = law.variables[0]!;
    const end = variable.max * 2;
    const bounds = [{ ...law.points![0]!, load: { [variable.id]: end } }];
    // The bound alone changes nothing: the range still ends at the last measured point.
    expect(rangesPastPoints({ ...law, bounds })).toEqual([]);
    expect(rangesPastPoints({ ...law, bounds, variables: [{ ...variable, max: end }] })).toEqual([
      `${law.id}: the range of ${variable.id} is ${variable.min} to ${end}, and its points are ${variable.min} to ${variable.max}`,
    ]);
  });
});

describe("the shapes of the law files", () => {
  const laws = files.flatMap((name) => {
    const result = readLaw(JSON.parse(readFileSync(join(LAWS, name), "utf8")));
    return result.tag === "ok" && result.value.points !== undefined && result.value.variables.length === 1 ? [result.value] : [];
  });

  it("no law with points has a shape at an end of its search, because that shape is a limit of the search", () => {
    expect(laws.length).toBeGreaterThan(0);
    const atEnd = laws.filter((law) => {
      const form = catalogForm(law.form.id);
      const id = law.variables[0]?.id ?? "";
      const points = [...(law.points ?? []), ...(law.bounds ?? [])];
      if (form === undefined) throw new Error(`The form ${law.form.id} of ${law.id} is not in the catalog.`);
      const x = points.map((point) => point.load[id] ?? Number.NaN);
      const y = points.map((point) => point.value);
      const fit = fitSeparable(separableOf(form, x), x, y, {
        ...(law.fit.residual === "relative" ? { weights: y.map((value) => 1 / (value * value)) } : {}),
        ...(law.bounds === undefined ? {} : { atLeast: points.map((_, index) => index >= (law.points?.length ?? 0)) }),
      });
      return fit?.edges.some((edge) => edge !== null) === true;
    });
    expect(atEnd.map((law) => law.id)).toEqual([]);
  });
});

describe("the compiled programs of the law files", () => {
  it.each(files)("%s compiles to tier 2, and tier 2 gives the values of the interpreter at each row", (name) => {
    const result = readLaw(JSON.parse(readFileSync(join(LAWS, name), "utf8")));
    if (result.tag !== "ok") throw new Error(`${name} is not a law.`);
    const law = result.value;
    const program = tiered(law.form.program, { domains: LAW_DOMAINS });
    // A form with no generated code runs on tier 1, about 5 times slower. The reason tells which part of the form stops it.
    expect(program.reason).toBeUndefined();
    expect(program.tier).toBe(2);
    const middle = Object.fromEntries(law.variables.map((variable) => [variable.id, (variable.min + variable.max) / 2]));
    const names = law.constants.map((constant) => constant.id);
    const rows = [law.constants.map((constant) => constant.value), ...law.replicates];
    const records = rows.map((row) => recordOf(names, row, middle));
    const interpreted = interpretedValues(law.form.program, records);
    const at = space.array(records);
    const compiled = at.keys.map((origin) => {
      const found = program.run({ space: at, origin });
      return found.ok && typeof found.value === "number" && Number.isFinite(found.value) ? found.value : undefined;
    });
    expect(compiled).toEqual(interpreted);
    expect(program.stats.fallbacks).toBe(0);
    // The values of the package come from the same programs.
    expect(valuesAt(law.form.program, records)).toEqual(interpreted);
  });
});
