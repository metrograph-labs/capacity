import { controlCheck } from "./control.ts";
import { floorCheck, gcFloorCheck } from "./floor.ts";
import { gateCheck } from "./gate.ts";
import { idleCheck } from "./idle.ts";
import { hostOverheadCheck, overheadCheck } from "./overhead.ts";
import { rateCheck } from "./rate.ts";
import type { CaseRecord } from "./record.ts";
import { recordProblems, type Check, type CheckName, type Verdict } from "./verdict.ts";

/** These checks are the checks that a plan can name, by their names. The names are `CHECK_NAMES` of `verdict.ts`, in the same order. */
export const CHECKS: Readonly<Record<string, Check>> = { control: controlCheck, floor: floorCheck, "floor-gc": gcFloorCheck, rate: rateCheck, gate: gateCheck, overhead: overheadCheck, "overhead-host": hostOverheadCheck, idle: idleCheck } satisfies Readonly<Record<CheckName, Check>>;

/**
 * This function gives the verdict of the records of a plan. First it gives the problems of each
 * record (`recordProblems`). Then it gives the values and the problems of the check `check` of `CHECKS`. A plan
 * with no check (`null`) gets only the problems of each record.
 *
 * It throws a `RangeError` for a name that `CHECKS` does not have.
 */
export const verdictOf = (check: string | null, records: readonly CaseRecord[]): Verdict => {
  const own = records.flatMap(recordProblems);
  if (check === null) return { check, values: {}, problems: own };
  const judge = Object.hasOwn(CHECKS, check) ? CHECKS[check] : undefined;
  if (judge === undefined) throw new RangeError(`The lab has no check "${check}". It has ${Object.keys(CHECKS).join(", ")}.`);
  const { values, problems } = judge(records);
  return { check, values, problems: [...own, ...problems] };
};
