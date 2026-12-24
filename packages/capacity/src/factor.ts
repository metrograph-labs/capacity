import { err, ok, type Result } from "@mark1russell7/optional";
import { app, ref } from "@mark1russell7/vex";
import { DEFAULT_LEVEL, type Law, type LawProblem, type Variable } from "./law.ts";
import { intervalOf, levelProblem, pointValuesOf, type LevelOptions, type Range } from "./value.ts";

/** This name is the condition of a law that holds the CPU model of its runs. */
const CPU = "cpu.model";

/** This name is the condition of a moved law that holds the CPU model of its runs. Its condition `cpu.model` is the machine that the law is for. */
export const MEASURED_CPU = "cpu.measured";

/** This id is the constant of a moved law that holds the factor. */
const FACTOR = "cpuFactor";

/** This count is the number of loads that the factor reads in the shared range of the two laws. */
const LOADS = 9;

/** A CPU factor tells how a cost changes from the CPU model `from` to the CPU model `to`. The cost on `to` is the factor times the cost on `from`. */
export interface CpuFactor {
  readonly from: string;
  readonly to: string;
  readonly factor: number;
  readonly interval: Range;
  readonly level: number;
  /** These values are the factor of each pair of bootstrap replicates, one of each law. */
  readonly replicates: readonly number[];
  /**
   * This range is the lowest and the highest ratio of the two laws in their shared range, each divided by the factor. With one factor for each
   * load, both ends are 1. A wide range tells that one factor does not move the law well.
   */
  readonly shape: Range;
}

const problem = (code: LawProblem["code"], path: string, message: string): LawProblem => ({ code, path, message });

const cpuOf = (law: Law): string | undefined => {
  const cpu = law.conditions[CPU];
  return typeof cpu === "string" ? cpu : undefined;
};

/** This function gives the names of the conditions that differ between two laws, without the CPU model. An amount is equal by its value and its unit. */
const otherDifferences = (a: Law, b: Law): readonly string[] => {
  const conditionKey = (law: Law, name: string): string => {
    const value = law.conditions[name];
    return typeof value === "object" ? `${value.value} ${value.unit}` : `${typeof value} ${String(value)}`;
  };
  return [...new Set([...Object.keys(a.conditions), ...Object.keys(b.conditions)])].filter((name) => name !== CPU && conditionKey(a, name) !== conditionKey(b, name));
};

/** This function gives the loads from `low` to `high`, at equal steps of the scale of the variable. */
const loadsOf = (variable: Variable, low: number, high: number): readonly number[] =>
  Array.from({ length: LOADS }, (_, index) => {
    const share = index / (LOADS - 1);
    // the ends are exact, thus no load is outside a law by a rounding
    if (share === 0 || share === 1) return share === 0 ? low : high;
    return variable.scale === "log" ? low * (high / low) ** share : low + (high - low) * share;
  });

/**
 * This function gives the CPU factor of two laws of one measure of one subject, each on its CPU model. The factor is the geometric mean
 * of the ratio of the two laws, at loads in the range that they share. Each pair of replicates gives one factor, and the
 * interval is the share `level` of them.
 *
 * The laws can differ only in their CPU model. A difference in another condition, for example the version of Node, gives a problem, because
 * the factor then holds that difference too. A law of more variables, no shared range and a value of 0 or less give a problem too.
 */
export const cpuFactor = (from: Law, to: Law, options: LevelOptions = {}): Result<CpuFactor, LawProblem> => {
  const level = options.level ?? DEFAULT_LEVEL;
  const noLevel = levelProblem(from, level, true) ?? levelProblem(to, level, true);
  if (noLevel !== undefined) return err(noLevel);
  const [here, there] = [cpuOf(from), cpuOf(to)];
  if (here === undefined || there === undefined || here === there) {
    return err(problem("condition", `conditions.${CPU}`, `The two laws need two different CPU models. They have ${String(here)} and ${String(there)}.`));
  }
  if (from.subject !== to.subject) return err(problem("condition", "subject", `The laws have the subjects "${from.subject}" and "${to.subject}". A CPU factor compares one subject.`));
  if (from.measure.id !== to.measure.id || from.measure.unit !== to.measure.unit) {
    return err(problem("unit", "measure", `The laws have the measures "${from.measure.id}" and "${to.measure.id}". A CPU factor compares one measure in one unit.`));
  }
  const changed = otherDifferences(from, to);
  if (changed.length > 0) return err(problem("condition", "conditions", `The laws differ in ${changed.join(", ")} too. A CPU factor compares two laws that differ only in ${CPU}.`));
  const [a, ...moreA] = from.variables;
  const [b, ...moreB] = to.variables;
  if (a === undefined || b === undefined || moreA.length > 0 || moreB.length > 0 || a.id !== b.id || a.unit !== b.unit) {
    return err(problem("shape", "variables", "A CPU factor compares two laws of the same one variable."));
  }
  const [low, high] = [Math.max(a.min, b.min), Math.min(a.max, b.max)];
  if (!(low < high)) return err(problem("range", "variables", `The laws share no range of ${a.id}: ${a.min} to ${a.max}, and ${b.min} to ${b.max}.`));
  const rows = Math.min(from.replicates.length, to.replicates.length) + 1;
  const logs = Array.from({ length: rows }, () => 0);
  const ratios: number[] = [];
  for (const load of loadsOf(a, low, high)) {
    const mine = pointValuesOf(from, { [a.id]: load });
    if (mine.tag === "err") return mine;
    const theirs = pointValuesOf(to, { [b.id]: load });
    if (theirs.tag === "err") return theirs;
    for (let row = 0; row < rows; row++) {
      const ratio = (theirs.value.values[row] as number) / (mine.value.values[row] as number);
      if (!(ratio > 0) || !Number.isFinite(ratio) || !((mine.value.values[row] as number) > 0)) {
        return err(problem("value", "form.program", `At the ${a.id} ${load}, a value of a law is 0 or less. A factor needs values above 0.`));
      }
      logs[row] = (logs[row] as number) + Math.log(ratio) / LOADS;
      if (row === 0) ratios.push(ratio);
    }
  }
  const [factor, ...replicates] = logs.map(Math.exp) as [number, ...number[]];
  const shape = { low: Math.min(...ratios) / factor, high: Math.max(...ratios) / factor };
  return ok({ from: here, to: there, factor, interval: intervalOf(factor, replicates, level), level, replicates, shape });
};

/**
 * This function moves a law to a different CPU model: each value of the new law is the factor times the value of the law. The
 * factor and its replicates become a constant of the law. Thus the interval of a value holds the uncertainty of the law and of the factor.
 *
 * No run measured the new law. Its condition `cpu.measured` tells the CPU model of its runs, and its evidence is the evidence of the law.
 * It has no run points, because they are values of the old machine. The noise floor and the absolute residuals scale by the factor.
 *
 * The function gives a problem for a law of a CPU model that is not `factor.from`, and for a law that is moved already. A law net of an
 * idle base gives a problem too, because that base is a measured value of the old machine.
 */
export const moveLaw = (law: Law, factor: CpuFactor, id: string): Result<Law, LawProblem> => {
  const cpu = cpuOf(law);
  if (cpu !== factor.from) return err(problem("condition", `conditions.${CPU}`, `The law is of the CPU model ${String(cpu)}. The factor moves a law of ${factor.from}.`));
  if (Object.hasOwn(law.conditions, MEASURED_CPU) || law.constants.some((constant) => constant.id === FACTOR)) {
    return err(problem("condition", `conditions.${MEASURED_CPU}`, "The law is moved already. Move the measured law."));
  }
  if (law.idle !== undefined) return err(problem("idle", "idle", "The law is net of an idle base of its machine. A factor does not move that base."));
  if (factor.replicates.length === 0) return err(problem("replicates", "factor.replicates", "The factor has no replicates."));
  const { points: _points, bounds: _bounds, ...rest } = law;
  return ok({
    ...rest,
    id,
    title: `${law.title}, moved to ${factor.to}`,
    conditions: { ...law.conditions, [CPU]: factor.to, [MEASURED_CPU]: factor.from },
    form: { id: `${law.form.id}-moved`, program: app("multiply", ref(FACTOR), law.form.program) },
    constants: [...law.constants, { id: FACTOR, value: factor.factor }],
    replicates: law.replicates.map((row, index) => [...row, factor.replicates[index % factor.replicates.length] as number]),
    fit: law.fit.residual === "absolute" ? { ...law.fit, residuals: law.fit.residuals.map((value) => value * factor.factor) } : law.fit,
    noise: { ...law.noise, floor: law.noise.floor * factor.factor },
  });
};
