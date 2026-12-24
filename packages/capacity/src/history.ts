import { fitSeparable } from "@mark1russell7/rigor-statistics";
import { catalogForm, modelProblem, separableOf } from "./forms.ts";
import type { ConditionValue, Law, LawRunFit, RunPoint } from "./law.ts";

/** This function tells if two values of a condition are equal: the same plain value, or the same amount in the same unit. */
const sameCondition = (a: ConditionValue | undefined, b: ConditionValue | undefined): boolean =>
  typeof a === "object" && typeof b === "object" ? a.value === b.value && a.unit === b.unit : a === b;

/**
 * This function gives the fit of the form of a law to the points of each of its runs, in the order of the dates. The form
 * does not compete again, thus the constants of two runs have the same meaning.
 *
 * A run gives no fit when its points are not more than the constants. It also gives none when its points have fewer
 * loads than constants, and when the least-squares fit has no value. A law with no points, with more than one variable or with a form that is not
 * in the catalog gives an empty list. The fit of a run also reads the lower bounds of the run (`Law.bounds`).
 */
export const runFits = (law: Law): readonly LawRunFit[] => {
  const form = catalogForm(law.form.id);
  const [variable, ...others] = law.variables;
  if (law.points === undefined || form === undefined || variable === undefined || others.length > 0) return [];
  const count = law.constants.length;
  const byRun = new Map<number, RunPoint[]>();
  for (const point of law.points) byRun.set(point.run, [...(byRun.get(point.run) ?? []), point]);
  const bounds = law.bounds ?? [];
  const fits = [...byRun].flatMap(([index, measured]): LawRunFit[] => {
    const run = law.evidence.runs[index];
    const points = [...measured, ...bounds.filter((bound) => bound.run === index)];
    const atLeast = points.map((_, at) => at >= measured.length);
    const x = points.map((point) => point.load[variable.id] ?? Number.NaN);
    const y = points.map((point) => point.value);
    if (run === undefined || !x.every(Number.isFinite) || measured.length <= count || new Set(x.slice(0, measured.length)).size < count) return [];
    const model = separableOf(form, x);
    if (modelProblem(form, model) !== undefined) return [];
    if (law.fit.residual === "relative" && y.some((value) => value === 0)) return [];
    const fit = fitSeparable(model, x, y, {
      ...(law.fit.residual === "relative" ? { weights: y.map((value) => 1 / (value * value)) } : {}),
      ...(points.length > measured.length ? { atLeast } : {}),
    });
    if (fit === null) return [];
    const values = [...fit.coefficients, ...fit.shapes];
    if (values.length !== count || !values.every(Number.isFinite)) return [];
    return [{ run, form: law.form.id, points: points.length, constants: law.constants.map((constant, at) => ({ id: constant.id, value: values[at] as number })) }];
  });
  return byDate(fits);
};

/** This function puts some fits in the order of the dates of their runs. */
const byDate = (fits: readonly LawRunFit[]): readonly LawRunFit[] => [...fits].sort((a, b) => Date.parse(a.run.date) - Date.parse(b.run.date));

/**
 * This function gives the history of a law. It has the constants of the form for each run (`runFits`). It also has the
 * entries of an older law that the new law does not measure again. Thus a new fit from new runs keeps the constants of the runs before it.
 *
 * An entry of the older law keeps its form. It also keeps each condition that has a different value in the new law, for example the
 * version of Node. The function gives the entries of the older law only when the two laws have the same id and the same unit.
 */
export const lawHistory = (law: Law, before?: Law): readonly LawRunFit[] => {
  const own = runFits(law);
  if (before === undefined || before.id !== law.id || before.measure.unit !== law.measure.unit) return own;
  const measured = new Set(law.evidence.runs.map((run) => run.url));
  const older = (before.history ?? runFits(before)).filter((entry) => !measured.has(entry.run.url)).map(({ conditions, ...entry }): LawRunFit => {
    const all = { ...before.conditions, ...conditions };
    const other = Object.fromEntries(Object.entries(all).filter(([name, value]) => !sameCondition(value, law.conditions[name])));
    return Object.keys(other).length === 0 ? entry : { ...entry, conditions: other };
  });
  return byDate([...older, ...own]);
};

/** This function gives a law with its history (`lawHistory`). A law with no entry has no field `history`. */
export const withHistory = (law: Law, before?: Law): Law => {
  const { history: _, ...rest } = law;
  const history = lawHistory(rest, before);
  return history.length === 0 ? rest : { ...rest, history };
};
