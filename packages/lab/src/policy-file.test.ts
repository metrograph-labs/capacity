import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { liveCheck, liveDrift, ratesAsLevels, type Amounts, type Demand } from "@mark1russell7/capacity";
import { describe, expect, it } from "vitest";
import { expectedScalePolicy, policyFrom, policyModel, POLICY_SUFFIX } from "./policy-file.ts";
import { LIMITS_FOLDER } from "./start-line.ts";

/** One rule of alerts takes approximately 14 s, and a policy has two rules. */
const POLICY_TIME = 180_000;

describe("the scale policy files of the package capacity", () => {
  const files = readdirSync(LIMITS_FOLDER).filter((name) => name.endsWith(POLICY_SUFFIX));

  it("has the policy of alerts", () => {
    expect(files).toContain(`alerts${POLICY_SUFFIX}`);
  });

  it.each(files)("%s is the policy of its loads, its laws and its limits", (name) => {
    const { read, expected } = expectedScalePolicy(join(LIMITS_FOLDER, name));
    expect(`${read.id}${POLICY_SUFFIX}`, "The name of a policy file is its id.").toBe(name);
    // A difference tells that a law, a composition, an instance or a limit changed. Write the file again with `node src/start-line.main.ts policy`.
    expect(read).toEqual(expected);
  }, POLICY_TIME);

  it("refuses a file that is not a policy", () => {
    const folder = mkdtempSync(join(tmpdir(), "capacity-policy-"));
    try {
      const file = join(folder, `bad${POLICY_SUFFIX}`);
      writeFileSync(file, "{}");
      expect(() => expectedScalePolicy(file)).toThrow("is not a correct policy:");
    } finally {
      rmSync(folder, { recursive: true });
    }
  });
});

describe("the live check of alerts", () => {
  it("reads the laws of alerts at a live load, and raises the flag for a memory that the laws do not give", () => {
    const file = join(LIMITS_FOLDER, `alerts${POLICY_SUFFIX}`);
    const policy = policyFrom(file);
    const model = policyModel(join(file, "..", ".."), policy);
    // A window of the live metrics gives the rate of the class "event", and the laws of alerts read this rate as a level.
    const demand: Demand = ratesAsLevels({ classes: [{ id: "event", rate: { value: 2, unit: "{event}/s" }, request: {} }], levels: {} });
    const checkAt = (values: Amounts) => {
      const check = liveCheck(model, demand, { running: 1, values }, { given: policy.given, whole: policy.whole, most: 8 });
      if (check.tag === "err") throw new Error(`${check.error.path}: ${check.error.message}`);
      return check.value;
    };
    const laws = Object.fromEntries(checkAt({}).uses.map((use) => [use.measure, use.law.value]));
    const good = checkAt(laws);
    expect(good).toMatchObject({ running: 1, needed: { value: 1 }, enough: true, outside: false, unread: [] });
    expect(good.reads.map((read) => read.measure)).toEqual(Object.keys(laws).sort());
    expect(good.headroom).toBeGreaterThan(0);
    expect(good.next.factor.value).toBeGreaterThan(1);
    const memory = laws["memory"]!;
    const bad = checkAt({ ...laws, memory: { ...memory, value: memory.value * 2 } });
    expect(bad.reads.filter((read) => read.side === "high").map((read) => read.measure)).toEqual(["memory"]);
    expect(liveDrift([bad, bad, bad]).measures.filter((each) => each.drifts !== null)).toMatchObject([{ measure: "memory", drifts: "high" }]);
  }, POLICY_TIME);
});
