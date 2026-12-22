import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { quantity } from "@mark1russell7/quantity";
import { describe, expect, it } from "vitest";
import type { Case } from "./case.ts";
import { gcFloorCheck } from "./floor.ts";
import { HEAP_LIMIT_SHARES, heapLimitOf } from "./heap-limit.ts";
import { readPlans } from "./plan.ts";
import { rateCheck } from "./rate.ts";
import type { CaseRecord } from "./record.ts";
import { isStartCase } from "./start.ts";

const MIB = 1024 * 1024;

/** The record of a case of the Lab run 44453927945: 3 runs. Each test gives it a case of a GC plan and a heap limit. */
const BASE = JSON.parse(readFileSync(new URL("../test/fixtures/control-base.record.json", import.meta.url), "utf8")) as CaseRecord;
const { plans } = readPlans(fileURLToPath(new URL("../plans/", import.meta.url)));

/** This function gives the cases of load of a plan. */
const casesOf = (id: string): readonly Case[] => (plans.find((each) => each.id === id)?.cases ?? []).filter((each): each is Case => !isStartCase(each));

/** This function gives a record of a case with a heap limit in bytes in each run. A limit of undefined is a record of an older lab. */
const withLimit = (value: Case, limit: number | null | undefined): CaseRecord => ({
  ...BASE,
  case: value,
  runs: BASE.runs.map((run) => ({
    ...run,
    measures: { ...run.measures, ...(limit === undefined ? {} : { "gc.heap.limit": limit === null ? null : quantity(limit, "B") }) },
  })),
});

const TOP = casesOf("gc-heap").at(-1)!;

describe("heapLimitOf", () => {
  it("passes the limit that V8 takes from a container of 512 MiB, on the highest rung of the live heap", () => {
    for (const limit of [268 * MIB, 280 * MIB]) expect(heapLimitOf(withLimit(TOP, limit))).toEqual({ limit, problems: [] });
  });

  it("refuses a limit that does not come from the memory of the container", () => {
    // the limit of a host with much memory: V8 did not see the memory of the container
    for (const limit of [4_144 * MIB, 240 * MIB]) {
      const { problems } = heapLimitOf(withLimit(TOP, limit));
      expect(problems.map((each) => [each.code, each.path])).toEqual([["limit", TOP.id]]);
      expect(problems[0]?.message).toContain(`from ${HEAP_LIMIT_SHARES.least} to ${HEAP_LIMIT_SHARES.most}`);
    }
  });

  it("refuses a live heap that is not below the limit", () => {
    const over: Case = { ...TOP, demand: { ...TOP.demand, levels: { heap: quantity(268 * MIB, "B") } } };
    expect(heapLimitOf(withLimit(over, 268 * MIB)).problems.map((each) => each.message)).toEqual([expect.stringContaining("must be below the heap limit")]);
  });

  it("tells a run with no read of the limit, and reads nothing from an older lab or from another subject", () => {
    expect(heapLimitOf(withLimit(TOP, null)).problems.map((each) => each.code)).toEqual(["read"]);
    expect(heapLimitOf(withLimit(TOP, undefined))).toEqual({ limit: undefined, problems: [] });
    expect(heapLimitOf(withLimit({ ...TOP, subject: "node-http" }, null))).toEqual({ limit: undefined, problems: [] });
  });

  it("is a part of the checks of the GC plans", () => {
    const name = `${TOP.id}.gc.heap.limit`;
    expect(rateCheck([withLimit(TOP, 268 * MIB)]).values[name]).toBe(268 * MIB);
    const limitsOf = (problems: readonly { readonly message: string }[]): number => problems.filter((each) => each.message.startsWith("The heap limit of V8")).length;
    expect(limitsOf(rateCheck([withLimit(TOP, 4_144 * MIB)]).problems)).toBe(1);
    const floor = casesOf("floor-gc");
    expect(limitsOf(gcFloorCheck(floor.map((each) => withLimit(each, 268 * MIB))).problems)).toBe(0);
    expect(limitsOf(gcFloorCheck(floor.map((each) => withLimit(each, 4_144 * MIB))).problems)).toBe(floor.length);
  });
});
