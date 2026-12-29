// The laws with a shape at an end of its search (law-edges.ts), and the command `laws.main.ts edges`.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { catalogForm, formOf, FORMS, separableOf, type CatalogForm, type Law } from "@mark1russell7/capacity";
import { fitSeparable } from "@mark1russell7/rigor-statistics";
import { afterEach, describe, expect, it } from "vitest";
import { readLawFile, readLaws } from "./jobs.ts";
import { endOf, lawEdgesOf, lawEdgesSummaryOf, newStateOf, searchEndsOf } from "./law-edges.ts";
import { readPlans } from "./plan.ts";

const LAWS = fileURLToPath(new URL("../../capacity/laws/", import.meta.url));
const COMMAND = fileURLToPath(new URL("./laws.main.ts", import.meta.url));
const { plans } = readPlans(fileURLToPath(new URL("../plans/", import.meta.url)));
const MEMORY = "node-http-service/overhead/xeon-6975p-c/memory.overhead";
const formOfId = (id: string): CatalogForm => catalogForm(id)!;
const memory = readLawFile(join(LAWS, `${MEMORY}.law.json`));

/** This law is the memory law of the overhead as a fit gave it before the rule: a power with the exponent -1.5, and no points. */
const { points: _points, history: _history, ...bare } = memory;
const RUN = { url: "https://github.com/metrograph-labs/capacity/actions/runs/1", commit: "0".repeat(40), date: "2026-11-22T19:36:56Z" };
/** These made points have a knee at 1500, from 8 jobs. A new Lab run replaces the points of the law file, thus no test reads those. */
const POINTS = Array.from({ length: 8 }, (_, job) =>
  [100, 500, 1000, 2000, 3000, 4000, 6000, 8000].map((rate, index) => ({
    load: { rate },
    value: (1 + rate / 1000 - Math.max(0, rate - 1500) / 1000) * 1e6 * (1 + 0.01 * Math.sin(7 * job + 3 * index)),
    run: 0,
    job: `job-${job}`,
  })),
).flat();
const atEnd = (count: number, estimate = -1.4999999999644682): Law => ({
  ...bare,
  evidence: { runs: [RUN, RUN, RUN] },
  form: formOf(formOfId("power"), { variable: "rate" }),
  constants: [
    { id: "base", value: 9950495.7 },
    { id: "scale", value: -8703995344.8 },
    { id: "exponent", value: estimate },
  ],
  replicates: Array.from({ length: 1000 }, (_, index) => [9950495.7 + index, -8703995344.8 - index, index < count ? -1.5 : -1.2]),
});

/** These curves move the shapes of each form to the two ends of their search, and also leave them inside it. */
const CURVES: Readonly<Record<string, (x: number) => number>> = {
  steep: (x) => 1 + (x / 1000) ** 6,
  square: (x) => 1 + (x / 9300) ** 2,
  line: (x) => 1 + x / 1000,
  root: (x) => Math.sqrt(x),
  falls: (x) => 1 + (x / 1000) ** -3,
  bends: (x) => 5 - 1e-7 * x * x,
  saturates: (x) => 1 - Math.exp(-x / 5),
  retrograde: (x) => (1000 * x) / (1 + 1e-5 * x * x),
  lastUp: (x) => (x >= 9300 ? 50 : 1),
  firstUp: (x) => (x <= 100 ? 50 : 1),
};

const folders: string[] = [];
afterEach(() => folders.splice(0).forEach((each) => rmSync(each, { recursive: true, force: true })));

describe("the ends of the search of a shape", () => {
  const xs = Array.from({ length: 24 }, (_, index) => 100 + 400 * index);

  it("are the exponents -1.5 and 4 for a power", () => {
    expect(searchEndsOf(formOfId("power"), xs)).toMatchObject([{ shape: "exponent", low: -1.5, high: 4 }]);
  });

  // The rule of the brackets is in rigor-statistics, and it exports no ends. This test fails when that rule and the ends are different.
  it.each(FORMS.filter((form) => form.shapes.length > 0).map((form) => [form.id, form] as const))("are the ends that fitSeparable gives for the form %s", (_id, form) => {
    const model = separableOf(form, xs);
    const ends = searchEndsOf(form, xs);
    let outer = 0;
    for (const [name, curve] of Object.entries(CURVES)) {
      const fit = fitSeparable(model, xs, xs.map(curve))!;
      fit.edges.forEach((edge, index) => {
        const value = fit.shapes[index]!;
        const { candidates } = model.shapes[index]!;
        const width = candidates[1]! - candidates[0]!;
        // the end of a bracket inside the grid is a candidate that is not the first or the last end of the search
        if (edge !== null && candidates.some((each) => Math.abs(each - value) <= 1e-6 * Math.max(width, Math.abs(each))) && endOf(ends[index]!, value) === undefined) return;
        if (edge !== null) outer += 1;
        expect([name, value, endOf(ends[index]!, value) ?? null]).toEqual([name, value, edge]);
      });
    }
    if (form.id !== "hinge") expect(outer).toBeGreaterThan(0);
  });

  it("are the first and the last load for a knee, and the largest load for the low end of a capacity", () => {
    expect(searchEndsOf(formOfId("hinge"), xs)).toMatchObject([{ shape: "knee", low: 100, high: 9300 }]);
    expect(searchEndsOf(formOfId("queue"), xs)[0]?.low).toBe(9300);
  });

  it("have a low end below the high end for each form of the catalog", () => {
    for (const form of FORMS) for (const { low, high } of searchEndsOf(form, xs)) expect(low).toBeLessThan(high);
  });
});

describe("the laws with a shape at an end of its search", () => {
  // The gate of each law file. The test of the package capacity reads only the laws that have points.
  it("are no law of the package capacity", () => {
    const { read, edges } = lawEdgesOf(readLaws(LAWS));
    expect(read).toBeGreaterThan(50);
    expect(edges).toEqual([]);
  });

  it("have the estimate at an end, or more replicates there than the interval leaves out", () => {
    expect(lawEdgesOf([atEnd(828)]).edges).toEqual([{ law: MEMORY, form: "power", shape: "exponent", value: -1.4999999999644682, end: "low", atEnd: 828, replicates: 1000 }]);
    expect(lawEdgesOf([atEnd(26, -1.2)]).edges).toEqual([{ law: MEMORY, form: "power", shape: "exponent", value: -1.2, atEnd: 26, replicates: 1000 }]);
    expect(lawEdgesOf([atEnd(25, -1.2)]).edges).toEqual([]);
  });

  it("skip a law of two variables and a form that is not in the catalog", () => {
    const law = atEnd(828);
    const two = { ...law, id: "two", variables: [...law.variables, ...law.variables] };
    const other = { ...law, id: "other", form: { ...law.form, id: "other" } };
    const found = lawEdgesOf([two, other]);
    expect(found).toEqual({ read: 0, edges: [], skipped: ["two", "other"] });
    expect(lawEdgesSummaryOf(found, () => "")).toContain("`two`, `other`.");
  });

  it("get a new form from their points, and need Lab runs with no points", { timeout: 60_000 }, () => {
    expect(newStateOf(atEnd(828), plans)).toBe("No points in the file. The records of its 3 Lab runs, or new runs of the plan overhead, give a new fit.");
    expect(newStateOf({ ...atEnd(828), points: POINTS }, plans, { runs: 60 })).toBe("The form hinge wins.");
    expect(newStateOf({ ...atEnd(828), id: "a/no-plan/c/d", points: POINTS }, plans)).toBe("No plan has the measure of the law.");
  });
});

describe("the command edges", () => {
  const run = (...args: readonly string[]) => spawnSync(process.execPath, [COMMAND, "edges", ...args], { encoding: "utf8" });

  it("lists a law with the fault and its state after the rule, and gives the exit code 1", () => {
    const folder = mkdtempSync(join(tmpdir(), "capacity-edges-"));
    folders.push(folder);
    const file = join(folder, `${MEMORY}.law.json`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(atEnd(828)));
    const ran = run("--laws", folder);
    expect([ran.status, ran.stderr]).toEqual([1, ""]);
    expect(ran.stdout).toContain("### The laws with a shape at an end of its search: 1 of 1");
    expect(ran.stdout).toContain(`| \`${MEMORY}\` | power | exponent = -1.50000 | low | 828 of 1000 | No points in the file.`);
  });

  it("gives the exit code 0 for the laws of the package capacity", () => {
    expect(run()).toMatchObject({ status: 0, stderr: "", stdout: expect.stringMatching(/^### The laws with a shape at an end of its search: 0 of \d+\n/) });
  });
});
