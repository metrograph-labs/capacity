// The new fit of a law from its own points (refit.ts), and the command `laws.main.ts refit`.
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Law } from "@mark1russell7/capacity";
import { afterEach, describe, expect, it } from "vitest";
import { readLawFile } from "./jobs.ts";
import { readPlans } from "./plan.ts";
import { lawFormsOf, refitLaw } from "./refit.ts";

const LAWS = fileURLToPath(new URL("../../capacity/laws/", import.meta.url));
const COMMAND = fileURLToPath(new URL("./laws.main.ts", import.meta.url));
const { plans } = readPlans(fileURLToPath(new URL("../plans/", import.meta.url)));
const MEDIAN = "node-http-service/overhead/xeon-6975p-c/latency.p50.overhead";
const HEAP = "alerts-runtime/alerts-start-persons/xeon-6975p-c/main/first/heap";
/** This file has the law of the median with its points. It is a fixture, because a new Lab run replaces the law file of the package. */
const MEDIAN_FILE = fileURLToPath(new URL("../test/fixtures/median-overhead.law.json", import.meta.url));
const lawOf = (id: string): Law => readLawFile(id === MEDIAN ? MEDIAN_FILE : join(LAWS, `${id}.law.json`));

const folders: string[] = [];
afterEach(() => folders.splice(0).forEach((each) => rmSync(each, { recursive: true, force: true })));

describe("the new fit of a law from its own points", () => {
  it("finds the forms of a law in its plan, for an overhead law and for a start law", () => {
    expect(lawFormsOf(lawOf(MEDIAN), plans)).toEqual(["constant", "linear", "power", "fall-power", "logarithm", "hinge", "queue"]);
    expect(lawFormsOf(lawOf(HEAP), plans)?.length).toBeGreaterThan(0);
    expect(lawFormsOf({ ...lawOf(HEAP), id: "alerts-runtime/no-plan/cpu/heap" }, plans)).toBeUndefined();
  });

  it("gives the same law again for a law that no rule changes", { timeout: 60_000 }, () => {
    const law = lawOf(HEAP);
    const next = refitLaw(law, lawFormsOf(law, plans) ?? []);
    if (next.tag === "err") throw new Error(next.error);
    expect(next.value.law).toEqual(law);
  });

  it("gives another form when the form of the law has a shape at an end of its search, and keeps the points", { timeout: 60_000 }, () => {
    const law = lawOf(MEDIAN);
    const next = refitLaw({ ...law, form: { ...law.form, id: "power" } }, ["linear", "power", "hinge"], { runs: 60 });
    if (next.tag === "err") throw new Error(next.error);
    expect(next.value.law.form.id).toBe("hinge");
    expect(next.value.ranks.find((rank) => rank.form === "power")?.reason).toContain("the high end of its search.");
    expect(next.value.law).toMatchObject({ points: law.points, conditions: law.conditions, evidence: law.evidence, noise: law.noise });
    expect(next.value.law.history?.map((entry) => entry.form)).toEqual(["hinge", "hinge"]);
  });

  it("gives an error for a law with no points, for a law of two variables and for forms that give no law", () => {
    const law = lawOf(MEDIAN);
    const { points: _, ...bare } = law;
    expect(refitLaw(bare, ["linear"])).toEqual({ tag: "err", error: `The law ${MEDIAN} has no points. Only a Lab run gives it a new fit.` });
    expect(refitLaw({ ...law, variables: [...law.variables, ...law.variables] }, ["linear"])).toMatchObject({ tag: "err", error: expect.stringContaining("has 2 variables") });
    expect(refitLaw(law, ["power"], { runs: 60 })).toMatchObject({ tag: "err", error: expect.stringContaining("Each form with a fit has a shape at an end of its search.") });
  });
});

describe("the command refit", () => {
  const run = (...args: readonly string[]) => spawnSync(process.execPath, [COMMAND, "refit", ...args], { encoding: "utf8" });

  it("writes the new fit into the file of the law, and tells the rank of each form", { timeout: 60_000 }, () => {
    const folder = mkdtempSync(join(tmpdir(), "capacity-refit-"));
    folders.push(folder);
    const file = join(folder, `${MEDIAN}.law.json`);
    mkdirSync(dirname(file), { recursive: true });
    cpSync(MEDIAN_FILE, file);
    const ran = run("--law", MEDIAN, "--laws", folder, "--runs", "60", "--seed", "2");
    expect([ran.status, ran.stderr]).toEqual([0, ""]);
    expect(ran.stdout).toContain(`${MEDIAN}: the form hinge before, and the form hinge now.`);
    expect(ran.stdout).toContain('- power: The shape "exponent"');
    expect(readLawFile(file).fit.method).toContain("60 fits in 60 bootstrap runs of 10 whole groups (seed 2)");
    expect(readFileSync(file, "utf8").endsWith("}\n")).toBe(true);
  });

  it("gives the exit code 1 for no law and for a law that the folder does not have", () => {
    expect(run()).toMatchObject({ status: 1, stderr: expect.stringContaining("The command needs --law.") });
    expect(run("--law", "a/b/c/d")).toMatchObject({ status: 1, stderr: "The folder has no law a/b/c/d.\n" });
  });
});
