/**
 * The new fit of a law from its own points (CAP-57). A law file keeps the points of its fit. Thus a new rule of `fitLaw` can act on a
 * law of an earlier version with no new Lab run. The points, the conditions, the evidence and the noise stay.
 */
import { checkLaw, FORMS, fitLaw, withHistory, type FormRank, type Law } from "@mark1russell7/capacity";
import { err, ok, type Result } from "@mark1russell7/optional";
import { OVERHEAD_SUFFIX } from "./laws.ts";
import type { Plan } from "./plan.ts";

/**
 * This function gives the ids of the forms that compete for a law, from the plan of its id (`<subject>/<plan>/...`). A measure of a
 * plan with no list of forms gives each form of `FORMS`. The function gives undefined for a law whose plan or measure is not in the plans.
 */
export const lawFormsOf = (law: Pick<Law, "id" | "measure">, plans: readonly Plan[]): readonly string[] | undefined => {
  const parts = law.id.split("/");
  const plan = plans.find((each) => each.id === parts[1]);
  const measure =
    plan?.laws?.measures.find((each) => each.id === law.measure.id || `${each.id}${OVERHEAD_SUFFIX}` === law.measure.id) ?? plan?.startLaws?.measures.find((each) => each.law === parts.at(-1));
  return measure === undefined ? undefined : (measure.forms ?? FORMS.map((form) => form.id));
};

/** These options set the count of the runs and the seed of the bootstrap. The defaults are the defaults of `fitLaw`. */
export interface RefitOptions {
  readonly runs?: number;
  readonly seed?: number;
}

/** A refit is the law of a new fit, and the rank of each form that competed. */
export interface Refit {
  readonly law: Law;
  readonly ranks: readonly FormRank[];
}

/**
 * This function fits a law again from its own points, with the forms `forms`. The bootstrap draws whole jobs, as the first fit does.
 * Thus a law that no rule changes gets the same constants and the same replicates. The history of the law has the new form for its runs.
 *
 * The function gives an error for a law with no points and for a law of two variables or more. A fit that gives no correct law is also an error.
 */
export const refitLaw = (law: Law, forms: readonly string[], options: RefitOptions = {}): Result<Refit, string> => {
  const [variable, ...others] = law.variables;
  const measured = law.points ?? [];
  if (measured.length === 0) return err(`The law ${law.id} has no points. Only a Lab run gives it a new fit.`);
  if (variable === undefined || others.length > 0) return err(`The law ${law.id} has ${law.variables.length} variables. A new fit needs a law of one variable.`);
  const points = [...measured, ...(law.bounds ?? [])];
  const fitted = fitLaw(
    { x: points.map((point) => point.load[variable.id] ?? Number.NaN), y: points.map((point) => point.value) },
    {
      ...options,
      forms: FORMS.filter((form) => forms.includes(form.id)),
      binding: { variable: variable.id },
      residual: law.fit.residual,
      bootstrapGroups: points.map((point) => `${point.run}/${point.job}`),
      ...(points.length === measured.length ? {} : { atLeast: points.map((_, index) => index >= measured.length) }),
    },
  );
  if (fitted.tag === "err") return err(`The law ${law.id}: ${fitted.error}`);
  const { form, constants, replicates, fit, ranks } = fitted.value;
  const next = withHistory({ ...law, form, constants, replicates, fit }, law);
  const [problem] = checkLaw(next);
  return problem === undefined ? ok({ law: next, ranks }) : err(`The law ${law.id}: ${problem.path}: ${problem.message}`);
};
