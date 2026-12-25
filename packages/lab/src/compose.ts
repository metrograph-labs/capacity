/**
 * This module makes the compositions of an app from its laws. A composition spec names the parts of the load, and the
 * start plans that measure each part. The law of the first part is the start of the sum. Each other law adds its change
 * from its base point.
 *
 * New laws change the compositions with no edit by hand. A part names its plans in order, and the first plan with laws
 * gives the term. Thus a longer ladder replaces a shorter one when its laws are in the catalog. A test compares the
 * composition files with the laws, thus it fails when new laws come and the files stay.
 */
import { COMPOSITION_FORMAT, type Amounts, type Composition, type Law, type LawTerm, type Measure } from "@mark1russell7/capacity";
import { convertible, valueIn } from "@mark1russell7/quantity";
import { listOf } from "@mark1russell7/text/english";

/** A composed measure is one measure of an app with the law that gives it in each start plan. */
export interface ComposedMeasure {
  /** This measure is the measure of the composition, for example `memory` in B. */
  readonly measure: Measure;
  /** This name is the last part of the id of the law, for example `watch-peak`. */
  readonly law: string;
  /** This text is the start of the title, for example `The highest memory of the alerts process`. */
  readonly title: string;
}

/** A composed part is one variable of the load, with the plans that measure it. */
export interface ComposedPart {
  /** This text names the part in the title, for example `the persons`. */
  readonly title: string;
  /** These ids are the start plans of the part. The first plan with a law of each measure gives the terms. */
  readonly plans: readonly string[];
  /** This point is the base point of the term. The first part has none: its law is the start of the sum. */
  readonly base?: Amounts;
  /** With true, a CPU model with no law of the part gets its compositions with no term for it. */
  readonly optional?: boolean;
  /** These ids are the measures that the part has a term in. The default is each measure. */
  readonly measures?: readonly string[];
}

/** A composition spec names the parts and the measures of the compositions of one app. */
export interface CompositionSpec {
  readonly subject: string;
  /** This id is the arm of the laws. */
  readonly arm: string;
  readonly measures: readonly ComposedMeasure[];
  readonly parts: readonly ComposedPart[];
}

/** This number is the count of the parts of the id of a start law: `<subject>/<plan>/<cpu>/<arm>/<start>/<law>`. */
const ID_PARTS = 6;

/** This spec is the spec of the compositions of alerts. */
export const ALERTS_COMPOSITIONS: CompositionSpec = {
  subject: "alerts-runtime",
  arm: "main",
  measures: [
    { measure: { id: "cpu", unit: "{core}" }, law: "watch-cores", title: "The CPU of the alerts process" },
    { measure: { id: "heap", unit: "B" }, law: "watch-heap-peak", title: "The highest used heap of the alerts process" },
    { measure: { id: "memory", unit: "B" }, law: "watch-peak", title: "The highest memory of the alerts process" },
  ],
  parts: [
    { title: "the events", plans: ["alerts-start-event"] },
    { title: "the persons", plans: ["alerts-start-persons"], base: { persons: { value: 10, unit: "{person}" } } },
    { title: "the feeds", plans: ["alerts-start-feeds"], base: { feeds: { value: 10, unit: "{feed}" } } },
    { title: "the log", plans: ["alerts-start-log-1gb", "alerts-start-log"], base: { log: { value: 16, unit: "MiB" } } },
    { title: "the open incidents", plans: ["alerts-start-incidents-3000", "alerts-start-incidents"], base: { incidents: { value: 10, unit: "{incident}" } } },
    {
      title: "a short burst of events",
      plans: ["alerts-start-burst"],
      base: { burst: { value: 0, unit: "{event}/s" } },
      optional: true,
      // The CPU of the watch is a mean over 180 s, and the burst is 60 s. Thus that law does not tell the CPU of the burst.
      measures: ["heap", "memory"],
    },
  ],
};

/**
 * This spec is the spec of the compositions of the OTLP sink. The laws of the exports start the sum, because their points hold the
 * sink under load. The base of the store is the store of these points: 16 MiB.
 */
export const OTEL_SINK_COMPOSITIONS: CompositionSpec = {
  subject: "otel-sink",
  arm: "main",
  measures: [
    { measure: { id: "cpu", unit: "{core}" }, law: "watch-cores", title: "The CPU of the OTLP sink" },
    { measure: { id: "heap", unit: "B" }, law: "watch-heap-peak", title: "The highest used heap of the OTLP sink" },
    { measure: { id: "memory", unit: "B" }, law: "watch-peak", title: "The highest memory of the OTLP sink" },
  ],
  parts: [
    { title: "the exports of spans", plans: ["otel-sink-start-traces"] },
    { title: "the store", plans: ["otel-sink-start-store"], base: { store: { value: 16, unit: "MiB" } } },
  ],
};

/** These specs are the specs of the apps with start laws. The command `compose.main.ts` writes the compositions of each one that has its laws. */
export const APP_COMPOSITIONS: readonly CompositionSpec[] = [ALERTS_COMPOSITIONS, OTEL_SINK_COMPOSITIONS];

/** This function gives the name of a CPU model for a title: `Intel Xeon 6975P-C` for `Intel(R) Xeon(R) 6975P-C`. */
const cpuTitle = (law: Law): string => String(law.conditions["cpu.model"] ?? law.noise.cpu).replace(/\((?:R|TM)\)/g, "");

/** This function throws an `Error` when a law does not hold the base point of its part. */
const checkBase = (law: Law, base: Amounts): void => {
  for (const [id, amount] of Object.entries(base)) {
    const variable = law.variables.find((each) => each.id === id);
    if (variable === undefined || !convertible(amount.unit, variable.unit)) throw new Error(`The law "${law.id}" does not read the base "${id}" in "${amount.unit}".`);
    const value = valueIn(amount, variable.unit);
    if (value < variable.min || value > variable.max) {
      throw new Error(`The base ${amount.value} ${amount.unit} of "${id}" is not in the range of the law "${law.id}": ${variable.min} to ${variable.max} ${variable.unit}.`);
    }
  }
};

/**
 * This function gives the compositions of an app from its laws: one for each measure on each CPU model. The order is the
 * order of the CPU models, then of the measures. A CPU model with no law of a part that is not optional gets none.
 *
 * It throws an `Error` for a base point that is not in the range of its law.
 */
export const composedOf = (spec: CompositionSpec, laws: readonly Law[]): readonly Composition[] => {
  const byId = new Map(laws.map((law) => [law.id, law]));
  const cpus = [...new Set(laws.map((law) => law.id.split("/")).filter((parts) => parts.length === ID_PARTS && parts[0] === spec.subject).map((parts) => parts[2] as string))].sort();
  return cpus.flatMap((cpu): readonly Composition[] => {
    const lawOf = (plan: string, { law }: ComposedMeasure): Law | undefined => byId.get(`${spec.subject}/${plan}/${cpu}/${spec.arm}/first/${law}`);
    const measuresOf = (part: ComposedPart): readonly ComposedMeasure[] => spec.measures.filter(({ measure }) => part.measures?.includes(measure.id) ?? true);
    const chosen = spec.parts.map((part) => ({ part, plan: part.plans.find((plan) => measuresOf(part).every((measure) => lawOf(plan, measure) !== undefined)) }));
    if (chosen.some(({ part, plan }) => plan === undefined && part.optional !== true)) return [];
    return spec.measures.map((measure): Composition => {
      const read = chosen.flatMap(({ part, plan }) => {
        const law = plan === undefined || !measuresOf(part).includes(measure) ? undefined : lawOf(plan, measure);
        return law === undefined ? [] : [{ part, law }];
      });
      const [first] = read;
      if (first === undefined) throw new Error(`The measure "${measure.measure.id}" of "${spec.subject}" has no part.`);
      return {
        format: COMPOSITION_FORMAT,
        id: `${spec.subject}/${cpu}/${measure.measure.id}`,
        title: `${measure.title} under the load of ${listOf(read.map(({ part }) => part.title))} on the ${cpuTitle(first.law)}`,
        subject: spec.subject,
        measure: measure.measure,
        terms: read.map(({ part, law }): LawTerm => {
          if (part.base === undefined) return { law: law.id, over: "instance" };
          checkBase(law, part.base);
          return { law: law.id, over: "instance", base: part.base };
        }),
      };
    });
  });
};
