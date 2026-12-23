import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { LAW_FORMAT, catalogForm, formOf, type Law } from "@mark1russell7/capacity";
import { describe, expect, it } from "vitest";
import { readPlans } from "./plan.ts";
import { REACH_FORMAT, REACH_SUFFIX, expectedReachFile, reachFileOf, reachSpecOf, readReachFile, type ReachSpec } from "./reach-file.ts";
import type { StartCase } from "./start.ts";
import { LIMITS_FOLDER } from "./start-line.ts";

const COMMAND = fileURLToPath(new URL("./start-line.main.ts", import.meta.url));
/** This number is the time budget of a test that starts the command, in ms. */
const COMMAND_TIME = 60_000;

const RUN = { url: "https://github.com/metrograph-labs/capacity/actions/runs/1", commit: "b47c6cb2acc36e80b06fd29913f2617ed609fcae", date: "2026-12-01T00:00:00Z" };

/** This function gives a law `base + slope * events` of the fold, with a range to 900000 events. The rows change the slope by 4 % or less. */
const lawOf = (name: string, unit: string, base: number, slope: number, { cpu = "a-cpu", start = "first" } = {}): Law => ({
  format: LAW_FORMAT,
  id: `shop/fold/${cpu}/main/${start}/${name}`,
  title: name,
  subject: "shop",
  measure: { id: name, unit },
  variables: [{ id: "events", unit: "{event}", min: 60_000, max: 900_000, scale: "linear" }],
  conditions: { commit: "abc" },
  form: formOf(catalogForm("linear")!, { variable: "events" }),
  constants: [
    { id: "base", value: base },
    { id: "slope", value: slope },
  ],
  replicates: Array.from({ length: 41 }, (_, row) => [base * (1 + (row - 20) / 5000), slope * (1 + (row - 20) / 500)]),
  fit: { method: "least-squares", residual: "absolute", residuals: Array.from({ length: 41 }, () => 0), losers: [] },
  evidence: { runs: [RUN] },
  noise: { floor: 0, cpu, runs: [RUN] },
});

// The fold of the tests takes 1 ms for each event and 10 s at the start. Its memory is 100 MB, and 1 kB for each event.
const LAWS = [lawOf("ready", "s", 10, 0.001), lawOf("peak", "B", 100_000_000, 1000)];
const SPEC: ReachSpec = {
  format: REACH_FORMAT,
  id: "fold",
  title: "The reach of a fold",
  plan: "shop/fold",
  arm: "main",
  variable: { id: "events", unit: "{event}" },
  to: 10_000_000,
  questions: [
    { id: "hour", title: "The fold passes 60 minutes", law: "ready", amount: { value: 60, unit: "min" } },
    { id: "memory", title: "The memory passes 600 MB", law: "peak", amount: { value: 600, unit: "MB" } },
  ],
};

describe("the reach file of a start plan", () => {
  it("gives the amount where each law passes its limit, with its interval and the end of the law", () => {
    const [hour, memory] = reachFileOf(SPEC, LAWS).answers;
    // 3600 s less 10 s is 3590000 events at 1 ms. The law ends at 900000 events, thus the answer is a forecast.
    expect(hour).toMatchObject({ question: "hour", law: "shop/fold/a-cpu/main/first/ready", cpu: "a-cpu", commit: "abc", end: 900_000, extrapolated: true });
    expect(Math.abs(hour!.reach! - 3_590_000)).toBeLessThan(10);
    expect(hour!.low!).toBeLessThan(hour!.reach!);
    expect(hour!.high!).toBeGreaterThan(hour!.reach!);
    // 600 MB less 100 MB is 500000 events at 1 kB, inside the law.
    expect(memory).toMatchObject({ question: "memory", extrapolated: false });
    expect(Math.abs(memory!.reach! - 500_000)).toBeLessThan(10);
  });

  it("gives null for a limit past the end of the search, as a forecast", () => {
    expect(reachFileOf({ ...SPEC, to: 1_000_000 }, LAWS).answers[0]).toMatchObject({ reach: null, extrapolated: true });
  });

  it("gives an answer for each CPU model, and it leaves out the second starts and the other plans", () => {
    const more = [...LAWS, ...LAWS.map((law) => ({ ...law, id: law.id.replace("a-cpu", "b-cpu") })), lawOf("ready", "s", 1, 1, { start: "second" }), { ...LAWS[0]!, id: "shop/other/a-cpu/main/first/ready" }];
    expect(reachFileOf(SPEC, more).answers.map((each) => each.law)).toEqual(
      ["ready", "peak"].flatMap((law) => ["a-cpu", "b-cpu"].map((cpu) => `shop/fold/${cpu}/main/first/${law}`)),
    );
  });

  it("gives no answer for a plan with no law, and refuses a plan with laws but no law of a question", () => {
    expect(reachFileOf(SPEC, []).answers).toEqual([]);
    expect(() => reachFileOf(SPEC, [LAWS[0]!])).toThrow('it has no law "peak" for the question "memory"');
    expect(() => reachFileOf({ ...SPEC, variable: { id: "routes", unit: "{route}" } }, LAWS)).toThrow('does not read the variable "routes"');
  });
});

describe("the reach files of the package capacity", () => {
  const files = readdirSync(LIMITS_FOLDER).filter((name) => name.endsWith(REACH_SUFFIX));

  it("has the reach of a full fold of alerts", () => {
    expect(files).toContain(`alerts-fold${REACH_SUFFIX}`);
  });

  it.each(files)("%s has the answers of its laws", (name) => {
    const { read, expected } = expectedReachFile(join(LIMITS_FOLDER, name));
    expect(`${read.id}${REACH_SUFFIX}`, "The name of a reach file is its id.").toBe(name);
    // A difference tells that new laws are in the catalog. Write the file again with `node src/start-line.main.ts reach`.
    expect(read).toEqual(expected);
  });

  it.each(files)("%s asks for laws that its plan gives, over the variable of the plan", (name) => {
    const read = readReachFile(join(LIMITS_FOLDER, name));
    const plan = readPlans(fileURLToPath(new URL("../plans/", import.meta.url))).plans.find((each) => read.plan.endsWith(`/${each.id}`))!;
    expect(plan.startLaws!.variable).toMatchObject(read.variable);
    expect(plan.startLaws!.measures.map((each) => each.law)).toEqual(expect.arrayContaining(read.questions.map((each) => each.law)));
  });

  it("asks for the memory and the heap limit of the target of the fold", () => {
    const { questions } = readReachFile(join(LIMITS_FOLDER, `alerts-fold${REACH_SUFFIX}`));
    const amountOf = (id: string) => questions.find((each) => each.id === id)!.amount;
    const plan = readPlans(fileURLToPath(new URL("../plans/", import.meta.url))).plans.find((each) => each.id === "alerts-fold")!;
    for (const { target } of plan.cases as readonly StartCase[]) expect([amountOf("memory"), amountOf("heap")]).toEqual([target.memory, target.heapLimit]);
  });
});

describe("the command reach", () => {
  it("writes the answers of the laws of the package of the file", { timeout: COMMAND_TIME }, () => {
    const root = mkdtempSync(join(tmpdir(), "capacity-reach-"));
    try {
      const file = join(root, "limits", `fold${REACH_SUFFIX}`);
      const laws = join(root, "laws");
      for (const folder of [join(root, "limits"), laws]) mkdirSync(folder);
      writeFileSync(file, JSON.stringify({ ...SPEC, answers: [] }));
      const start = () => spawnSync(process.execPath, [COMMAND, "reach", file], { encoding: "utf8" });
      expect(start().stdout).toContain("no law of the plan shop/fold, thus no answer");
      LAWS.forEach((law, index) => writeFileSync(join(laws, `${index}.law.json`), JSON.stringify(law)));
      const done = start();
      expect([done.status, done.stderr]).toEqual([0, ""]);
      expect(done.stdout).toContain("past the end of the law at 900000");
      const written = readReachFile(file);
      expect(written).toEqual(reachFileOf(reachSpecOf(written), LAWS));
      expect(readFileSync(file, "utf8").endsWith("}\n")).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
