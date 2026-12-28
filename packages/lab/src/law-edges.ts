/**
 * The laws whose shape is at an end of its search. Such a shape is a limit of the search, not a measured value. `fitLaw` refuses it
 * in a new fit. A law file from a time before that rule can still have one, and this module finds it from the file alone.
 */
import { catalogForm, DEFAULT_LEVEL, separableOf, type CatalogForm, type Law } from "@mark1russell7/capacity";
import { SEPARABLE_EDGE_TOLERANCE } from "@mark1russell7/rigor-statistics";
import type { Plan } from "./plan.ts";
import { lawFormsOf, refitLaw, type RefitOptions } from "./refit.ts";

/** The two ends of the search of a shape. An end with no limit is infinite. */
export interface SearchEnds {
  readonly shape: string;
  readonly low: number;
  readonly high: number;
}

/**
 * This function gives the ends of the full search of each shape of a form, for the values `xs` of its variable. The refine of a shape
 * goes one step past the first and the last candidate of its grid. The bounds of the shape clip it. A grid between the points has the
 * bounds as its ends.
 */
export const searchEndsOf = (form: CatalogForm, xs: readonly number[]): readonly SearchEnds[] =>
  separableOf(form, xs).shapes.map(({ id, candidates, min = Number.NEGATIVE_INFINITY, max = Number.POSITIVE_INFINITY }, index) => {
    const step = (end: number | undefined, next: number | undefined): number => 2 * (end ?? Number.NaN) - (next ?? Number.NaN);
    if (form.shapes[index]?.grid.kind === "inside") return { shape: id, low: min, high: max };
    return { shape: id, low: Math.max(min, step(candidates[0], candidates[1])), high: Math.min(max, step(candidates.at(-1), candidates.at(-2))) };
  });

/** The end of a search where a value stays, or undefined for a value inside the search. */
export const endOf = ({ low, high }: SearchEnds, value: number): "low" | "high" | undefined => {
  const near = SEPARABLE_EDGE_TOLERANCE * (Number.isFinite(high - low) ? high - low : Math.max(1, Math.abs(value)));
  if (value - low <= near) return "low";
  return high - value <= near ? "high" : undefined;
};

/** A law with a shape at an end of its search. */
export interface LawEdge {
  readonly law: string;
  readonly form: string;
  readonly shape: string;
  /** This number is the shape of the estimate. */
  readonly value: number;
  /** This text is the end where the shape of the estimate stays. It is absent when only replicates stay at an end. */
  readonly end?: "low" | "high";
  /** This number is the count of the replicates with the shape at an end. */
  readonly atEnd: number;
  readonly replicates: number;
}

/** The result of a look at the laws: each law with the fault, and each law that the look cannot read. */
export interface LawEdges {
  /** This number is the count of the laws that the look read. */
  readonly read: number;
  readonly edges: readonly LawEdge[];
  /** These laws have two variables or more, or a form that is not in the catalog. */
  readonly skipped: readonly string[];
}

/** This function gives the loads of the points and the bounds of a law. A law with no points gives the two ends of its range. */
const loadsOf = ({ variables: [variable], points = [], bounds = [] }: Law): readonly number[] =>
  variable === undefined ? [] : points.length === 0 ? [variable.min, variable.max] : [...points, ...bounds].map((point) => point.load[variable.id] ?? Number.NaN);

/**
 * This function finds each law with a shape at an end of its search. The rule is the rule of `fitLaw`. The estimate is at an end, or
 * the interval of the level 0.95 cannot leave out each replicate at an end.
 *
 * The function reads the constants and the replicates of the file, thus it needs no points and no new fit.
 */
export const lawEdgesOf = (laws: readonly Law[]): LawEdges => {
  const edges: LawEdge[] = [];
  const skipped: string[] = [];
  for (const law of laws) {
    const form = catalogForm(law.form.id);
    if (form === undefined || law.variables.length !== 1) {
      skipped.push(law.id);
      continue;
    }
    const cut = Math.floor((law.replicates.length * (1 - DEFAULT_LEVEL)) / 2 + 1e-9);
    for (const [index, ends] of searchEndsOf(form, loadsOf(law)).entries()) {
      // the constants of a law are the constant of each term, then each shape
      const column = form.terms.length + index;
      const value = law.constants[column]?.value ?? Number.NaN;
      const end = endOf(ends, value);
      const atEnd = law.replicates.filter((row) => endOf(ends, row[column] ?? Number.NaN) !== undefined).length;
      if (end !== undefined || atEnd > cut) edges.push({ law: law.id, form: form.id, shape: ends.shape, value, ...(end === undefined ? {} : { end }), atEnd, replicates: law.replicates.length });
    }
  }
  return { read: laws.length - skipped.length, edges, skipped };
};

/**
 * This function gives the state of a law after the rule of `fitLaw`. A law with points gets a new fit (`refitLaw`), and the text names
 * the form that wins, or the reason for no law. A law with no points needs its Lab runs.
 */
export const newStateOf = (law: Law, plans: readonly Plan[], options: RefitOptions = {}): string => {
  if ((law.points ?? []).length === 0) return `No points in the file. The records of its ${law.evidence.runs.length} Lab runs, or new runs of the plan ${law.id.split("/")[1] ?? ""}, give a new fit.`;
  const forms = lawFormsOf(law, plans);
  if (forms === undefined) return "No plan has the measure of the law.";
  const next = refitLaw(law, forms, options);
  return next.tag === "err" ? `No law: ${next.error}` : `The form ${next.value.law.form.id} wins.`;
};

/** This function gives the laws with the fault as Markdown: a table with the state of each law after the rule. `stateOf` gives that state. */
export const lawEdgesSummaryOf = ({ read, edges, skipped }: LawEdges, stateOf: (law: string) => string): string => {
  const rows = edges.map(
    (each) => `| \`${each.law}\` | ${each.form} | ${each.shape} = ${each.value.toPrecision(6)} | ${each.end ?? "inside"} | ${each.atEnd} of ${each.replicates} | ${stateOf(each.law)} |`,
  );
  return [
    `### The laws with a shape at an end of its search: ${edges.length} of ${read}`,
    "",
    ...(rows.length === 0 ? [] : ["| Law | Form | Shape | End of the estimate | Replicates at an end | After the rule |", "| --- | --- | --- | --- | --- | --- |", ...rows, ""]),
    ...(skipped.length === 0 ? [] : [`This look does not read a law of two variables, or a form that is not in the catalog: ${skipped.map((id) => `\`${id}\``).join(", ")}.`, ""]),
  ].join("\n");
};
