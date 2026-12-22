import { describe, expect, it } from "vitest";
import { lawDrift, type DriftVerdict } from "./drift.ts";
import { catalogForm, constantIdsOf, formOf } from "./forms.ts";
import type { Law } from "./law.ts";
import { sampleLaw, wave } from "./sample.fixture.ts";

/** This function gives a law of the memory over the age. Each replicate moves the constant `id` by the amount `move` times a wave, and each other constant by a small share. */
const memoryLaw = (formId: string, constants: Readonly<Record<string, number>>, id: string, move: number): Law => {
  const form = catalogForm(formId);
  if (form === undefined) throw new Error(`The catalog has no form "${formId}".`);
  const ids = constantIdsOf(form);
  return {
    ...sampleLaw(),
    measure: { id: "memory", unit: "B" },
    variables: [{ id: "age", unit: "s", min: 10, max: 1200, scale: "linear" }],
    form: formOf(form, { variable: "age" }),
    constants: ids.map((each) => ({ id: each, value: constants[each]! })),
    replicates: Array.from({ length: 200 }, (_, row) => ids.map((each, column) => constants[each]! + (each === id ? move : 0.001 * constants[each]!) * wave(row, column))),
  };
};

const LINE = { base: 40_000_000 };
const WARM = { base: 30_000_000, warm: 8_000_000, settle: 40 };

describe("the drift of a law", () => {
  it.each<[string, string, Law, DriftVerdict, number]>([
    ["a slope with an interval that holds zero", "linear", memoryLaw("linear", { ...LINE, slope: 20 }, "slope", 100), "none", 20],
    ["a slope above zero", "linear", memoryLaw("linear", { ...LINE, slope: 500 }, "slope", 100), "rise", 500],
    ["a slope below zero", "linear", memoryLaw("linear", { ...LINE, slope: -500 }, "slope", 100), "fall", -500],
    ["a warm-up with no drift after it", "drift", memoryLaw("drift", { ...WARM, drift: 20 }, "drift", 100), "none", 20],
    ["a warm-up with a drift after it", "drift", memoryLaw("drift", { ...WARM, drift: 500 }, "drift", 100), "rise", 500],
  ])("gives the verdict and the rate of %s, form %s", (_name, _form, law, verdict, rate) => {
    const drift = lawDrift(law);
    if (drift.tag === "err") throw new Error(drift.error.message);
    expect(drift.value).toMatchObject({ variable: "age", verdict, rate, unit: "B/s", level: 0.95 });
    const { low, high } = drift.value.interval;
    expect(low).toBeLessThan(rate);
    expect(high).toBeGreaterThan(rate);
    expect(low <= 0 && high >= 0).toBe(verdict === "none");
  });

  it("gives the verdict at the level of the query: a lower level has a narrower interval", () => {
    const law = memoryLaw("linear", { ...LINE, slope: 80 }, "slope", 100);
    expect(lawDrift(law)).toMatchObject({ value: { verdict: "none", level: 0.95 } });
    expect(lawDrift(law, { level: 0.5 })).toMatchObject({ value: { verdict: "rise", level: 0.5 } });
  });

  it("gives a problem for a form with no steady slope, a law of two variables and a level that the replicates cannot show", () => {
    expect(lawDrift(sampleLaw())).toMatchObject({ tag: "err", error: { code: "shape", path: "form.id", message: expect.stringContaining('"hinge" has no steady slope') } });
    const law = memoryLaw("linear", { ...LINE, slope: 500 }, "slope", 100);
    const two = { ...law, variables: [...law.variables, { id: "rate", unit: "{request}/s", min: 1, max: 2, scale: "linear" as const }] };
    expect(lawDrift(two)).toMatchObject({ tag: "err", error: { code: "shape", path: "variables" } });
    expect(lawDrift(law, { level: 0.9999 })).toMatchObject({ tag: "err", error: { code: "level" } });
  });
});
