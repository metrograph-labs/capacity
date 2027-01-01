import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { GATE_JOBS } from "@mark1russell7/capacity";
import { valueIn } from "@mark1russell7/quantity";
import { binomialTest } from "@mark1russell7/rigor-statistics";
import { afterEach, describe, expect, it } from "vitest";
import { CASE_FORMAT, MAX_ARRIVALS, arrivalsOf, caseLevel, isIdleCase, requestClassOf, type Case } from "./case.ts";
import { windowOf } from "./cell.ts";
import { CONTROL_CASES } from "./control.ts";
import { FLOOR_IDS, FLOOR_PAIRS, floorPair } from "./floor.ts";
import { expectedOf } from "./gate.ts";
import { NET_MEASURES, tailNeed } from "./laws.ts";
import {
  GATE_MISS,
  GATE_PLAN_JOBS,
  LAW_CPU_SHARE,
  MAX_JOB_MINUTES,
  MAX_JOBS,
  PLAN_FORMAT,
  SETUP_MINUTES,
  LAW_PLAN_JOBS,
  LAW_RUN_CPU_SHARE,
  lawChance,
  gateJobsFor,
  gatePlanProblems,
  matrixOf,
  runsOf,
  planMinutes,
  planProblems,
  planSwap,
  readPlans,
  selectPlans,
  type Plan,
} from "./plan.ts";
import { startRecordOf } from "./start-fixtures.ts";
import type { StartLawSet } from "./start-laws.ts";
import { startRecordProblems, type StartRecord } from "./start-measure.ts";
import { isStartCase, startWindowOf, type StartCase } from "./start.ts";

const PLANS = fileURLToPath(new URL("../plans/", import.meta.url));

const CASE: Case = {
  format: CASE_FORMAT,
  id: "node-http/idle",
  title: "One request each second",
  subject: "node-http",
  instance: { resources: { cpu: { value: 1, unit: "{core}" }, memory: { value: 256, unit: "MiB" } } },
  demand: { classes: [{ id: "idle", rate: { value: 1, unit: "{request}/s" }, request: {} }], levels: {} },
  duration: { value: 10, unit: "s" },
  arrivals: { arrivals: "uniform" },
  runs: 2,
};

const PLAN: Plan = { format: PLAN_FORMAT, id: "idle", title: "An idle subject", check: null, triggers: ["schedule"], cases: [CASE] };

/** A start law set of the time to ready over the size of the log. */
const START_SET: StartLawSet = {
  variable: { id: "log", unit: "MiB", scale: "log" },
  measures: [{ id: "ready", law: "ready", title: "The time to ready", residual: "absolute" }],
};

const plan = (more: Partial<Plan>): Plan => ({ ...PLAN, ...more });
const paths = (value: unknown): readonly string[] => planProblems(value as Plan).map((each) => `${each.code} ${each.path}`);

describe("the plan files of the lab", () => {
  it("have no problem, and the id of each plan is the name of its file", () => {
    const { plans, problems } = readPlans(PLANS);
    expect(problems).toEqual([]);
    expect(plans.map((each) => each.id)).toContain("control");
  });

  it("have the plan of the positive control, with its check and its two cases, on each pull request and each night", () => {
    const control = readPlans(PLANS).plans.find((each) => each.id === "control");
    expect(control?.check).toBe("control");
    expect(control?.triggers).toEqual(["pull_request", "schedule"]);
    expect(control?.cases.map((each) => each.id)).toEqual([CONTROL_CASES.base, CONTROL_CASES.more]);
    // each case: 4 runs with the warm-up, each run in a window of 2 x 10 s and a drain of 30 s
    expect(planMinutes(control!)).toBe(SETUP_MINUTES + Math.ceil((2 * 4 * 50) / 60));
  });

  it("have the plan of the noise floor, with its check and its A/A pairs of the case control/base, each night", () => {
    const { plans } = readPlans(PLANS);
    const floor = plans.find((each) => each.id === "floor");
    const base = plans.find((each) => each.id === "control")?.cases.find((each) => each.id === CONTROL_CASES.base);
    expect(floor?.check).toBe("floor");
    expect(floor?.triggers).toEqual(["schedule"]);
    const ids = Array.from({ length: FLOOR_PAIRS }, (_, index) => floorPair(index + 1)).flatMap((pair) => [pair.a, pair.b]);
    expect(floor?.cases.map((each) => each.id)).toEqual(ids);
    for (const each of floor?.cases ?? []) expect({ ...each, id: base?.id, title: base?.title }).toEqual(base);
    // 10 cases: each one 4 runs with the warm-up, each run in a window of 2 x 10 s and a drain of 30 s
    expect(planMinutes(floor!)).toBe(SETUP_MINUTES + Math.ceil((10 * 4 * 50) / 60));
  });

  it("have the two plans of the laws of the garbage collector and their noise floor, by hand only", () => {
    const { plans } = readPlans(PLANS);
    const [heap, alloc, floor] = ["gc-heap", "gc-alloc", "floor-gc"].map((id) => plans.find((each) => each.id === id)!);
    for (const each of [heap!, alloc!, floor!]) {
      expect(each.triggers).toEqual([]);
      expect(planProblems(each)).toEqual([]);
      expect((each.cases as readonly Case[]).every((value) => value.subject === "node-http-gc")).toBe(true);
    }
    // each plan moves one variable, and 5 jobs give the 40 points of a law
    const amounts = (plan: Plan, id: string): readonly number[] => (plan.cases as readonly Case[]).map((value) => (id === "heap" ? caseLevel(value, "heap") : requestClassOf(value.demand.classes[0]!.request).alloc));
    for (const [plan, moved, held] of [[heap!, "heap", "alloc"], [alloc!, "alloc", "heap"]] as const) {
      expect(plan.laws?.variable.id).toBe(moved);
      expect(plan.laws?.measures.map((each) => each.id)).toEqual(["gc.share", "gc.pause.max", "latency.p90"]);
      const values = amounts(plan, moved);
      expect(values).toEqual([...new Set(values)].sort((a, b) => a - b));
      expect(5 * values.length).toBeGreaterThanOrEqual(40);
      expect(new Set(amounts(plan, held)).size).toBe(1);
    }
    // the noise floor is at a load of the two plans: a live heap of 64 MiB, and 1 MiB for each request
    const loads = (plan: Plan): readonly string[] => (plan.cases as readonly Case[]).map((value) => `${caseLevel(value, "heap")} ${requestClassOf(value.demand.classes[0]!.request).alloc}`);
    expect(floor!.check).toBe("floor-gc");
    expect(floor!.cases.map((each) => each.id)).toEqual(Array.from({ length: FLOOR_PAIRS }, (_, index) => floorPair(index + 1, "floor-gc")).flatMap((pair) => [pair.a, pair.b]));
    expect(new Set(loads(floor!)).size).toBe(1);
    expect(loads(heap!)).toContain(loads(floor!)[0]);
    expect(loads(alloc!)).toContain(loads(floor!)[0]);
  });

  it("have the two gate plans of the laws of the request rate, in 13 jobs: the first also on a pull request, the second adds a cost and must block", () => {
    const { plans } = readPlans(PLANS);
    const [pass, block] = ["gate-rate", "gate-rate-cost"].map((id) => plans.find((each) => each.id === id)!);
    expect(pass!.triggers).toEqual(["pull_request", "schedule"]);
    expect(block!.triggers).toEqual(["schedule"]);
    for (const each of [pass!, block!]) {
      expect([each.check, each.gate, each.jobs]).toEqual(["gate", { laws: "rate" }, GATE_PLAN_JOBS]);
      expect(each.cases.map((value) => value.id)).toEqual([...FLOOR_IDS, "rate/2000", "rate/3000", "rate/4000", "rate/5000"]);
      expect(gatePlanProblems(each, plans)).toEqual([]);
    }
    expect([expectedOf(pass!), expectedOf(block!)]).toEqual(["pass", "block"]);
  });

  it("have the plan of the idle base, with its check, by hand only: the two subjects of the plan overhead with no request", () => {
    const { plans } = readPlans(PLANS);
    const idle = plans.find((each) => each.id === "idle");
    expect(idle?.check).toBe("idle");
    expect(idle?.triggers).toEqual([]);
    expect(planProblems(idle!)).toEqual([]);
    const cases = (idle?.cases ?? []) as readonly Case[];
    expect(cases.map((each) => [each.id, each.subject, isIdleCase(each)])).toEqual([
      ["idle/bare", "node-http", true],
      ["idle/service", "node-http-service", true],
    ]);
    // each case has the instance, the connections and the class of a case of the plan overhead, at the rate 0
    const load = plans.find((each) => each.id === "overhead")!.cases[0] as Case;
    for (const each of cases) {
      expect([each.instance, each.connections, each.demand.levels]).toEqual([load.instance, load.connections, load.demand.levels]);
      expect(each.demand.classes).toEqual([{ ...load.demand.classes[0], rate: { value: 0, unit: "{request}/s" } }]);
      expect(arrivalsOf(each)).toBe(0);
    }
    // 2 cases: each one 6 runs with the warm-up, each run in a window of the hold of 60 s and a drain of 30 s
    expect(cases.map((each) => valueIn(windowOf(each), "s"))).toEqual([90, 90]);
    expect(planMinutes(idle!)).toBe(SETUP_MINUTES + Math.ceil((2 * 6 * 90) / 60));
  });

  it("have the plan idle-order: the cases of the plan idle in the reverse order, by hand only", () => {
    const { plans } = readPlans(PLANS);
    const idle = plans.find((each) => each.id === "idle")!;
    const order = plans.find((each) => each.id === "idle-order");
    expect([order?.check, order?.triggers]).toEqual(["idle", []]);
    expect(planProblems(order!)).toEqual([]);
    const cases = (order?.cases ?? []) as readonly Case[];
    expect(cases.map((each) => each.id)).toEqual(["idle-order/service", "idle-order/bare"]);
    // each case is the case of the plan idle with the same side, with a new id and title
    for (const each of cases) {
      const same = (idle.cases as readonly Case[]).find((value) => value.subject === each.subject)!;
      expect({ ...each, id: same.id, title: same.title }).toEqual(same);
    }
  });

  it("refuses an idle case in a plan with a law set", () => {
    const { plans } = readPlans(PLANS);
    const overhead = plans.find((each) => each.id === "overhead")!;
    const idle = plans.find((each) => each.id === "idle")!.cases[0] as Case;
    expect(paths({ ...overhead, cases: [...overhead.cases, { ...idle, id: "overhead/0/bare" }] })).toEqual([`laws cases[${overhead.cases.length}].idle`]);
  });

  it("have the plan of the request rate, with its check, by hand only: the bare request at a sweep of rates", () => {
    const rate = readPlans(PLANS).plans.find((each) => each.id === "rate");
    expect(rate?.check).toBe("rate");
    expect(rate?.triggers).toEqual([]);
    const cases = (rate?.cases ?? []) as readonly Case[];
    const rates = cases.map((each) => valueIn(each.demand.classes[0]!.rate, "{request}/s"));
    expect(rates).toHaveLength(31);
    expect([rates[0], rates.at(-1)]).toEqual([100, 36_000]);
    // from 100 to 1000, the rates are on equal steps of the logarithm: 8 steps of one decade
    const low = rates.filter((value) => value <= 1000);
    expect(low).toEqual(Array.from({ length: 9 }, (_, step) => Math.round(100 * 10 ** (step / 8))));
    // the floor of the 90th percentile was near 734 requests each second: the rates 562 and 750 hold it
    expect([low.filter((value) => value < 734).at(-1), low.find((value) => value > 734)]).toEqual([562, 750]);
    // the 90th percentile keeps the point of each low rate: each run plans the arrivals that its tail needs, also with 4 deviations fewer
    const tail = rate!.laws!.measures.find((measure) => measure.id === "latency.p90")!.tail!;
    for (const each of cases) expect(arrivalsOf(each) - 4 * Math.sqrt(arrivalsOf(each))).toBeGreaterThanOrEqual(tailNeed(tail, 0.9));
    // the rates rise, and from 4000 each step is 25 % of its rate or less
    rates.slice(1).forEach((value, index) => {
      expect(value).toBeGreaterThan(rates[index]!);
      if (rates[index]! >= 4000) expect(value / rates[index]!).toBeLessThanOrEqual(1.25);
    });
    // each case is the first case at its own rate: one class of the bare request, on a pool of 64 connections
    const first = cases[0]!;
    expect(first.connections).toEqual({ mode: "pool", size: 64 });
    expect(first.arrivals).toEqual({ arrivals: "poisson", seed: "rate" });
    cases.forEach((each, index) => {
      expect(each.id).toBe(`rate/${rates[index]}`);
      expect(each.demand.classes.map((entry) => [entry.id, entry.request])).toEqual([["rate", {}]]);
      expect({ ...each, id: first.id, title: first.title, demand: first.demand }).toEqual(first);
    });
    // each run is longer than 1 s, as in the other plans of a light load
    expect(first.duration).toEqual({ value: 4, unit: "s" });
    // the case with the most arrivals: 4 runs of 4 s at 36000 requests each second, with the warm-up run
    expect(Math.max(...cases.map((each) => (each.runs + 1) * arrivalsOf(each)))).toBe(576_000);
    expect(MAX_ARRIVALS).toBeGreaterThanOrEqual(576_000);
    // 31 cases: each one 4 runs with the warm-up, each run in a window of 2 x 4 s and a drain of 30 s
    expect(planMinutes(rate!)).toBe(SETUP_MINUTES + Math.ceil((31 * 4 * 38) / 60));
    expect(planMinutes(rate!)).toBeLessThanOrEqual(MAX_JOB_MINUTES);
  });

  it("fit each measure with an idle part net of the idle base, in the plans of the request rate and of the overhead", () => {
    const { plans } = readPlans(PLANS);
    for (const id of ["rate", "overhead"]) {
      const { measures } = plans.find((each) => each.id === id)!.laws!;
      expect(measures.filter((measure) => measure.net === true).map((measure) => measure.id), id).toEqual(NET_MEASURES);
    }
  });

  it("have the plan of the process age, with the check of the rate, by hand only: one load for longer and longer runs", () => {
    const age = readPlans(PLANS).plans.find((each) => each.id === "age")!;
    expect([age.check, age.triggers, age.laws?.variable.id]).toEqual(["rate", [], "age"]);
    const cases = age.cases as readonly Case[];
    const seconds = cases.map((each) => valueIn(each.duration, "s"));
    expect(seconds).toEqual([5, 10, 20, 30, 60, 90, 120, 180, 300, 600]);
    const first = cases[0]!;
    cases.forEach((each, index) => {
      expect(each.id).toBe(`age/${seconds[index]}`);
      expect({ ...each, id: first.id, title: first.title, duration: first.duration }).toEqual(first);
    });
    expect(Math.max(...cases.map((each) => (each.runs + 1) * arrivalsOf(each)))).toBeLessThanOrEqual(MAX_ARRIVALS);
    expect(planMinutes(age)).toBeLessThanOrEqual(MAX_JOB_MINUTES);
  });

  it("have the plan of the start of alerts: no check, no trigger, only start cases, in the time of one job", () => {
    // CAP-62 retired the plans alerts-start-files, alerts-start-horizon, alerts-start-disk-mean and alerts-start-disk-peak. The README of the lab keeps their results.
    // CAP-62 also moved the log ladder to the contract of alerts, in the plan alerts-start-log.
    const plans = [
      ["alerts-start-log", ["alerts-start-log/ladder"], ["main"]],
      ["alerts-start-log-1gb", ["alerts-start-log-1gb/ladder"], ["main"]],
      ["alerts-start-incidents-3000", ["alerts-start-incidents-3000/ladder"], ["main"]],
      ["alerts-start-crowd", ["alerts-start-crowd/limits", "alerts-start-crowd/room"], ["main"]],
      ["alerts-fold", ["alerts-fold/low", "alerts-fold/high"], ["main"]],
      ["alerts-start-burst", ["alerts-start-burst/ladder"], ["main"]],
      ["alerts-start-bytes-mean", ["alerts-start/bytes-mean"], ["main"]],
      ["alerts-start-bytes-peak", ["alerts-start/bytes-peak"], ["main"]],
      ["otel-sink-start-store", ["otel-sink-start-store/ladder"], ["main"]],
      ["otel-sink-start-traces", ["otel-sink-start-traces/ladder"], ["main"]],
    ] as const;
    for (const [id, cases, arms] of plans) {
      const start = readPlans(PLANS).plans.find((each) => each.id === id);
      expect(start?.check).toBeNull();
      expect(start?.triggers).toEqual([]);
      const values = (start?.cases ?? []).filter(isStartCase);
      expect(values.map((value) => value.id)).toEqual(cases);
      for (const value of values) expect(value.arms.map((arm) => arm.id)).toEqual(arms);
      const seconds = values.reduce((sum, value) => sum + valueIn(startWindowOf(value), "s"), 0);
      expect(planMinutes(start!)).toBe(SETUP_MINUTES + Math.ceil(seconds / 60));
      expect(planMinutes(start!)).toBeLessThanOrEqual(MAX_JOB_MINUTES);
    }
  });

  it("have a crowd plan of alerts: 1000 open incidents for 1000 and 3000 persons, with limits that fail a job", () => {
    const plan = readPlans(PLANS).plans.find((each) => each.id === "alerts-start-crowd");
    const [limits, room] = (plan?.cases ?? []).filter(isStartCase);
    expect(limits!.points.map((point) => [point.at["persons"]?.value, point.at["incidents"]?.value])).toEqual([[1000, 1000], [3000, 1000]]);
    // With no swap, the container stops a start that passes its memory. Thus a ready start has its peak below the limit.
    expect([valueIn(limits!.target.memory, "B"), valueIn(limits!.target.swap, "B")]).toEqual([1_011_425_280, 0]);
    // The second case has the same starts of the same commit in a large container, and no limit.
    expect([room!.points, room!.arms, room!.seeder, room!.seed]).toEqual([limits!.points, limits!.arms, limits!.seeder, limits!.seed]);
    expect(valueIn(room!.target.heapLimit!, "B")).toBeGreaterThan(4 * valueIn(limits!.target.heapLimit!, "B"));
    expect(room!.observed).toEqual([]);

    // 3000 persons have a limit of memory and not of time. Thus their window is the time limit of a start, above 3 min for each million routes.
    expect([limits!.limit, limits!.windows.at(-1), limits!.observed[1]?.window].map((each) => valueIn(each!, "s"))).toEqual([900, 900, 900]);

    // A record of starts that are ready in 15 s has no problem. Each other record fails its job at the point of the limit.
    const ready = (ms: number): StartRecord => {
      const record = startRecordOf(0, limits);
      return { ...record, pairs: ["main~aa"], readings: record.readings.map((each) => ({ ...each, measures: { ...each.measures, readiness: { value: ms, unit: "ms" } } })) };
    };
    const observed = (record: StartRecord): string[] => startRecordProblems(record).filter((each) => each.code === "observed").map((each) => each.path);
    const small = "alerts-start-crowd/limits: main on persons-1000-incidents-1000 in 20 s";
    const large = "alerts-start-crowd/limits: main on persons-3000-incidents-1000 in 15 min";
    expect(observed(ready(15_000))).toEqual([]);
    expect(observed(ready(20_000))).toEqual([small]);
    for (const kind of ["heap", "memory"] as const) {
      const record = ready(15_000);
      const failures = limits!.points.map((point) => ({ arm: "main", case: point.id, round: 0, reason: `ran out of ${kind}`, kind }));
      expect(observed({ ...record, readings: record.readings.filter((each) => each.arm !== "main"), failures })).toEqual([small, large]);
    }
  });

  it("have a log ladder of alerts up to 1 GB: the laws of the old ladder, the base of the compositions, and one build that accepts the log", () => {
    const plans = readPlans(PLANS).plans;
    const old = plans.find((each) => each.id === "alerts-start-log");
    const plan = plans.find((each) => each.id === "alerts-start-log-1gb");
    const [ladder] = (plan?.cases ?? []).filter(isStartCase);
    const sizes = ladder!.points.filter((point) => point.after === undefined).map((point) => valueIn(point.at["log"]!, "B"));
    // The live log was 815.6 MB on 2026-12-02. The old ladder ends at 400 MB, thus each law of the live log was an extrapolation.
    expect(Math.max(...sizes)).toBe(1_000_000_000);
    expect(sizes.filter((size) => size > 400_000_000).length).toBeGreaterThanOrEqual(4);
    // The terms of the compositions have a base of 16 MiB, thus the new laws hold it too.
    expect(sizes).toContain(16 * 1024 * 1024);
    expect(plan?.startLaws).toEqual(old?.startLaws);
    // The contract of an older build refuses a log above 400 MB. Thus the seeder and the arm are the same build.
    expect(ladder!.arms.map((arm) => arm.commit)).toEqual([ladder!.seeder]);
    // The other facts of the start are those of the old ladder, thus the two ladders compare.
    const before = (old?.cases ?? []).filter(isStartCase)[0]!;
    expect([ladder!.target, ladder!.watch, ladder!.probe]).toEqual([before.target, before.watch, before.probe]);
  });

  it("have two ladders of the sink: its store, and the rate of the exports of spans, with enough points for a law and one base point", () => {
    const plans = readPlans(PLANS).plans;
    const ladderOf = (id: string): StartCase => (plans.find((each) => each.id === id)?.cases ?? []).filter(isStartCase)[0]!;
    const [store, traces] = [ladderOf("otel-sink-start-store"), ladderOf("otel-sink-start-traces")];
    // A law needs 40 points, and a plan has 5 jobs.
    for (const { points } of [store, traces]) expect(5 * points.length).toBeGreaterThanOrEqual(40);
    expect([traces.target, traces.arms, traces.seeder, traces.watch]).toEqual([store.target, store.arms, store.seeder, store.watch]);
    // The seed is the bench of the same build. The contract accepts a store from 2 MB to 400 MB.
    expect(store.arms.map((arm) => arm.commit)).toEqual([store.seeder]);
    const sizes = store.points.map((point) => valueIn(point.at["store"]!, "B"));
    expect([Math.min(...sizes), Math.max(...sizes)]).toEqual([2 * 1024 * 1024, 400_000_000]);
    // The two ladders meet at the base point. A body of 16 KiB is below the limit of the receiver.
    const base = traces.points.map((point) => point.at["store"]!);
    expect(new Set(base.map((amount) => valueIn(amount, "B")))).toEqual(new Set([16 * 1024 * 1024]));
    expect(sizes).toContain(16 * 1024 * 1024);
    expect(traces.points.map((point) => valueIn(point.at["traces"]!, "{request}/s"))).toEqual([0, 1, 3, 10, 20, 40, 60, 80, 100]);
  });

  it("have an incidents ladder of alerts up to 3000: the laws and the facts of the old ladder, and one build that accepts the count", () => {
    const plans = readPlans(PLANS).plans;
    const old = plans.find((each) => each.id === "alerts-start-incidents");
    const plan = plans.find((each) => each.id === "alerts-start-incidents-3000");
    const [ladder] = (plan?.cases ?? []).filter(isStartCase);
    const before = (old?.cases ?? []).filter(isStartCase)[0]!;
    const counts = ladder!.points.map((point) => point.at["incidents"]!.value);
    expect(counts).toEqual([0, 10, 500, 1000, 1400, 1800, 2200, 2600, 3000]);
    // The old ladder ends at 1000. Thus the count 1000 compares the two ladders, and 5 rungs are above it.
    expect(Math.max(...before.points.map((point) => point.at["incidents"]!.value))).toBe(1000);
    expect(plan?.startLaws).toEqual(old?.startLaws);
    // Each other level stays at the base point of the compositions. The newer contract also has the level tail, at 0.
    const zero = before.points[0]!.at;
    const base = { ...zero, tail: { value: 0, unit: "{event}" } };
    for (const point of ladder!.points) expect({ ...point.at, incidents: zero["incidents"] }).toEqual(base);
    // The contract of an older build refuses a count above 1000. Thus the seeder and the arm are the same build.
    expect(ladder!.arms.map((arm) => arm.commit)).toEqual([ladder!.seeder]);
    expect([ladder!.target, ladder!.watch, ladder!.probe, ladder!.windows]).toEqual([before.target, before.watch, before.probe, before.windows]);
  });

  it("have a plan of the full fold of alerts: the events of the run, 1 GB of memory, a heap of 1536 MB and the disk of the cloud machine", () => {
    const plans = readPlans(PLANS).plans;
    const plan = plans.find((each) => each.id === "alerts-fold");
    const cases = (plan?.cases ?? []).filter(isStartCase);
    const disk = (plans.find((each) => each.id === "alerts-start-bytes-mean")?.cases ?? []).filter(isStartCase)[0]!.target.disk!;
    // The seed sets the bytes of the log, and the run counts its events. Thus the law is over the events, and no point sets them.
    expect(plan?.startLaws?.from).toBe("run");
    expect(plan?.startLaws?.variable).toEqual({ id: "events", unit: "{event}", scale: "log" });
    expect(plan?.startLaws?.measures.map((measure) => measure.id)).toEqual(["ready", "peak", "heapPeak"]);
    // One law reads the two cases, thus their target, their arm and their watch are the same. Only the time limit differs.
    const [low, high] = cases as [StartCase, StartCase];
    expect([high.target, high.arms, high.watch, high.seeder]).toEqual([low.target, low.arms, low.watch, low.seeder]);
    expect(valueIn(low.target.memory, "B")).toBe(1_011_425_280);
    expect(valueIn(low.target.heapLimit!, "MiB")).toBe(1536);
    expect(low.target.cache).toBe("cold");
    expect([low.target.disk?.readBytes, low.target.disk?.writeBytes, low.target.disk?.readOps]).toEqual([disk.readBytes, disk.writeBytes, disk.readOps]);
    // A start with no snapshot folds the whole log. A second start or a tail reads a snapshot, thus no point has one.
    const points = cases.flatMap((value) => value.points);
    for (const point of points) expect([point.after, point.at["tail"]?.value]).toEqual([undefined, 0]);
    expect(points.map((point) => valueIn(point.at["log"]!, "B"))).toEqual([...[64, 128, 256, 512, 768].map((size) => size * 1024 * 1024), 1_000_000_000]);
  });

  it("have a plan of a burst of events of alerts: the watch holds the whole burst, and the rungs go past the highest live minute", () => {
    const plan = readPlans(PLANS).plans.find((each) => each.id === "alerts-start-burst");
    const [ladder, ...more] = (plan?.cases ?? []).filter(isStartCase);
    expect(more).toEqual([]);
    const rates = ladder!.points.map((point) => point.at["burst"]!.value);
    // The highest minute of the live copy had 34.7 events each second. A burst of 0 is the base of the ladder.
    expect(rates[0]).toBe(0);
    expect(rates.filter((rate) => rate > 34.7).length).toBeGreaterThanOrEqual(3);
    expect(new Set(rates).size).toBe(rates.length);
    for (const point of ladder!.points) {
      const end = valueIn(point.at["burstStart"]!, "s") + valueIn(point.at["burstTime"]!, "s");
      // The load starts before the app, and the watch starts at ready. Thus the watch ends at least 60 s after the burst.
      expect(valueIn(point.at["burstTime"]!, "s")).toBe(60);
      expect(valueIn(ladder!.watch, "s") - end).toBeGreaterThanOrEqual(60);
      expect(point.at["event"]).toEqual({ value: 1, unit: "{event}/s" });
    }
    expect(plan?.startLaws?.variable.id).toBe("burst");
    expect(plan?.startLaws?.measures.map((measure) => measure.id)).toEqual(["watchCores", "watchPeak", "watchHeapPeak"]);
  });

  it("have a plan of the time of a burst: the point of 35 events each second for 60 s is in the two plans of a burst", () => {
    const { plans } = readPlans(PLANS);
    const [byRate, byTime] = ["alerts-start-burst", "alerts-start-burst-time"].map((id) => plans.find((each) => each.id === id)!);
    const [rates, times] = [byRate!, byTime!].map((plan) => plan.cases.filter(isStartCase)[0]!);
    // Two plans with one shared point give the peak of the memory over the rate and over the time. The two differ in no other amount.
    const shared = rates!.points.find((point) => point.at["burst"]!.value === 35)!;
    expect(times!.points.map((point) => point.at)).toContainEqual(shared.at);
    for (const point of times!.points) expect({ ...point.at, burstTime: shared.at["burstTime"] }).toEqual(shared.at);
    expect([times!.arms, times!.seeder, times!.seed, times!.target]).toEqual([rates!.arms, rates!.seeder, rates!.seed, rates!.target]);
    const seconds = times!.points.map((point) => valueIn(point.at["burstTime"]!, "s"));
    expect(seconds).toEqual([...new Set(seconds)].sort((a, b) => a - b));
    expect([seconds.filter((each) => each < 60).length, seconds.filter((each) => each > 60).length].every((count) => count >= 3)).toBe(true);
    // 5 jobs give the 40 points of a law, and the watch ends at least 60 s after the longest burst
    expect(byTime!.jobs! * seconds.length).toBeGreaterThanOrEqual(40);
    for (const point of times!.points) expect(valueIn(times!.watch, "s") - valueIn(point.at["burstStart"]!, "s") - valueIn(point.at["burstTime"]!, "s")).toBeGreaterThanOrEqual(60);
    expect(byTime!.startLaws?.variable).toEqual({ id: "burstTime", unit: "s", scale: "log" });
    expect(byTime!.startLaws?.measures.map((measure) => measure.id)).toEqual(["watchPeak", "watchHeapPeak"]);
    expect([byTime!.triggers, planProblems(byTime!)]).toEqual([[], []]);
    expect(planMinutes(byTime!)).toBeLessThanOrEqual(MAX_JOB_MINUTES);
  });

  it("have the plan of the start of alerts from its contract: the arms on the commit of the seeder, the seed of the contract", () => {
    // The run 45044576905 compared this case with the same start through the start subject of the lab. The two agreed, thus CAP-62 deleted the subject case.
    const plan = readPlans(PLANS).plans.find((each) => each.id === "alerts-start-app");
    expect(plan?.check).toBeNull();
    expect(plan?.triggers).toEqual([]);
    const [contract, ...more] = (plan?.cases ?? []).filter(isStartCase);
    expect(more).toEqual([]);
    expect([contract?.id, contract?.app, contract?.subject]).toEqual(["alerts-start-app/contract", "https://github.com/metrograph-labs/alerts.git", "alerts-runtime"]);
    // The seed script of the contract gives seedStore the seed al124, the log and the sizes of the cache files of one live copy.
    expect(contract!.seed).toBe("al124");
    expect(new Set(contract!.arms.map((arm) => arm.commit))).toEqual(new Set([contract!.seeder]));
    expect(planMinutes(plan!)).toBeLessThanOrEqual(MAX_JOB_MINUTES);
  });

  it("start alerts from its contract at the knee of the cloud log, with the commit that names the pass and write lines", () => {
    // The two plans of the bytes of the disk keep the points of the knee, and the start after the start of file-1844.
    // CAP-65 moved them to the contract of alerts at caf260b, the first commit whose contract names the lines pass and write.
    // The arm cloud (350cff5) has no contract, thus its two facts of the machine stay in the README of the lab, with the run 45001158462.
    for (const id of ["alerts-start-bytes-mean", "alerts-start-bytes-peak"]) {
      const [knee] = readPlans(PLANS).plans.find((each) => each.id === id)?.cases ?? [];
      if (!isStartCase(knee)) throw new Error(`The plan ${id} has no start case.`);
      expect([knee.app, knee.subject, knee.seeder]).toEqual(["https://github.com/metrograph-labs/alerts.git", "alerts-runtime", "caf260b702ceb1cd8b47ba2880ff6515d568c702"]);
      expect(knee.arms.map((arm) => arm.commit)).toEqual([knee.seeder]);
      expect(knee.target.cache).toBe("cold");
      // The cut point is the file of 18:44Z times the share of the body characters up to the last good start.
      expect(knee.points.map((point) => [point.id, point.at["log"]?.value, point.after])).toEqual([
        ["cut-1030", Math.round((197156864 * 154047519) / 158938576), undefined],
        ["file-1844", 197156864, undefined],
        ["file-1844-again", 197156864, "file-1844"],
      ]);
      expect(knee.observed).toEqual([]);
    }
  });
});

describe("the problems of a plan", () => {
  it("gives no problem for a correct plan", () => {
    expect(planProblems(PLAN)).toEqual([]);
  });

  it("refuses a plan that is not a record, and a plan with no case", () => {
    expect(paths(null)).toEqual(["shape "]);
    expect(paths([])).toEqual(["shape "]);
    expect(paths(plan({ cases: [] }))).toEqual(["case cases"]);
  });

  it("examines the format, the id, the title, the check and the triggers", () => {
    expect(paths(plan({ format: "capacity-plan/2" as typeof PLAN_FORMAT }))).toEqual(["format format"]);
    expect(paths(plan({ id: "control/base" }))).toEqual(["id id"]);
    expect(paths(plan({ id: "Control" }))).toEqual(["id id"]);
    expect(paths(plan({ title: " " }))).toEqual(["id title"]);
    expect(paths(plan({ check: "nope" }))).toEqual(["check check"]);
    expect(paths(plan({ check: "toString" }))).toEqual(["check check"]);
    expect(paths(plan({ check: "control" }))).toEqual([]);
    expect(paths(plan({ triggers: ["push"] as unknown as Plan["triggers"] }))).toEqual(["trigger triggers[0]"]);
    expect(paths(plan({ triggers: ["schedule", "schedule"] }))).toEqual(["trigger triggers[1]"]);
    expect(paths(plan({ triggers: "schedule" as unknown as Plan["triggers"] }))).toEqual(["trigger triggers"]);
    expect(paths(plan({ triggers: [] }))).toEqual([]);
  });

  it("examines each case, with the path of the case, and refuses a case id two times", () => {
    expect(paths(plan({ cases: [CASE, { ...CASE, runs: 0 }] }))).toEqual(["case cases[1].runs", "case cases[1].id"]);
    expect(paths(plan({ cases: [null as unknown as Case] }))).toEqual(["case cases[0]"]);
  });

  it("examines a start case with the rules of a start case, and puts its time in the time of the job", () => {
    const start = readPlans(PLANS).plans.find((each) => each.id === "alerts-start-log")!.cases[0] as StartCase;
    expect(paths(plan({ cases: [CASE, { ...start, rounds: 0 }] }))).toEqual(["case cases[1].rounds"]);
    const seconds = valueIn(startWindowOf(start), "s") + (CASE.runs + 1) * valueIn(windowOf(CASE), "s");
    expect(planMinutes(plan({ cases: [CASE, start] }))).toBe(SETUP_MINUTES + Math.ceil(seconds / 60));
  });

  it("examines the count of jobs: a whole number from 1 to the most jobs of a matrix", () => {
    for (const jobs of [0, 1.5, MAX_JOBS + 1, Number.NaN]) expect(paths(plan({ jobs }))).toEqual(["jobs jobs"]);
    expect(paths(plan({ jobs: "2" as unknown as number }))).toEqual(["jobs jobs"]);
    expect(paths(plan({ jobs: 1 }))).toEqual([]);
    expect(paths(plan({ jobs: MAX_JOBS }))).toEqual([]);
  });

  it("examines the shape of a gate plan: its id, the id of the plan of its laws, the check gate, no law set and GATE_PLAN_JOBS jobs or more", () => {
    const gate = plan({ id: "gate-idle", check: "gate", gate: { laws: "rate" }, jobs: GATE_PLAN_JOBS });
    expect(paths(gate)).toEqual([]);
    expect(paths({ ...gate, id: "idle" })).toEqual(["gate id"]);
    expect(paths({ ...gate, gate: {} })).toEqual(["gate gate"]);
    expect(paths({ ...gate, gate: { laws: "Rate" } })).toEqual(["gate gate"]);
    expect(paths({ ...gate, check: "rate" })).toEqual(["gate check"]);
    expect(paths({ ...gate, jobs: GATE_PLAN_JOBS - 1 })).toEqual(["gate jobs"]);
    expect(paths({ ...gate, jobs: undefined })).toEqual(["gate jobs"]);
    const rate = readPlans(PLANS).plans.find((each) => each.id === "rate")!;
    expect(paths({ ...gate, laws: rate.laws })).toContain("gate laws");
    expect(paths({ ...gate, startLaws: START_SET })).toContain("gate startLaws");
  });

  it("examines a start law set: only start cases, and no law set with it", () => {
    const start = readPlans(PLANS).plans.find((each) => each.id === "alerts-start-log")!.cases[0] as StartCase;
    expect(paths(plan({ cases: [start], startLaws: START_SET }))).toEqual([]);
    expect(paths(plan({ cases: [CASE, start], startLaws: START_SET }))).toEqual(["laws cases[0]"]);
    expect(paths(plan({ cases: [start], startLaws: { ...START_SET, measures: [] } }))).toEqual(["laws startLaws.measures"]);
    const rate = readPlans(PLANS).plans.find((each) => each.id === "rate")!;
    expect(paths(plan({ cases: [start], laws: rate.laws!, startLaws: START_SET }))).toEqual(["laws startLaws"]);
  });

  it("refuses a plan whose job needs more than the time of one job", () => {
    const long: Case = { ...CASE, duration: { value: 600, unit: "s" }, runs: 20 };
    expect(planMinutes(plan({ cases: [long] }))).toBeGreaterThan(MAX_JOB_MINUTES);
    expect(paths(plan({ cases: [long] }))).toEqual(["time cases"]);
  });
});

describe("the problems of a gate plan against the other plans", () => {
  const { plans } = readPlans(PLANS);
  const gate = plans.find((each) => each.id === "gate-rate")!;
  const codes = (value: Plan, others: readonly Plan[] = plans): readonly string[] => gatePlanProblems(value, others).map((each) => `${each.code} ${each.path}`);
  const load = gate.cases.findIndex((value) => !FLOOR_IDS.includes(value.id));

  it("gives no problem for a case of the plan of the laws with a cost", () => {
    const cases = gate.cases.map((value, index) => (index === load ? { ...value, cost: { value: 50, unit: "us" } } : value));
    expect(codes({ ...gate, cases })).toEqual([]);
  });

  it("refuses a plan of the laws with no law set, and a folder with no plan floor", () => {
    expect(codes({ ...gate, gate: { laws: "floor" } })).toEqual(["gate gate.laws"]);
    expect(codes(gate, plans.filter((each) => each.id !== "floor"))).toEqual(["gate cases"]);
  });

  it("refuses a plan with an A/A pair that is not the pair of the plan floor, or with no such pair", () => {
    expect(codes({ ...gate, cases: gate.cases.slice(1) })).toEqual(["gate cases"]);
    const cases = gate.cases.map((value, index) => (index === 0 ? { ...value, runs: 4 } : value));
    expect(codes({ ...gate, cases })).toEqual(["gate cases"]);
  });

  it("refuses a case that differs from the case of the plan of the laws in more than its cost, and a case with no such case", () => {
    const runs = gate.cases.map((value, index) => (index === load ? { ...value, runs: 4 } : value));
    expect(codes({ ...gate, cases: runs })).toEqual([`gate cases[${load}]`]);
    const other = gate.cases.map((value, index) => (index === load ? { ...value, id: "rate/350" } : value));
    expect(codes({ ...gate, cases: other })).toEqual([`gate cases[${load}]`]);
  });
});

describe("the reader of the plan files", () => {
  let folder: string | undefined;
  afterEach(() => {
    if (folder !== undefined) rmSync(folder, { recursive: true, force: true });
    folder = undefined;
  });

  it("names the file of each problem, and keeps only the plans with no problem", () => {
    folder = mkdtempSync(join(tmpdir(), "capacity-plans-"));
    writeFileSync(join(folder, "idle.json"), JSON.stringify(PLAN));
    writeFileSync(join(folder, "other.json"), JSON.stringify(PLAN));
    writeFileSync(join(folder, "broken.json"), "{");
    writeFileSync(join(folder, "bad.json"), JSON.stringify(plan({ id: "bad", cases: [] })));
    writeFileSync(join(folder, "notes.txt"), "not a plan");
    const { plans, problems } = readPlans(folder);
    expect(plans.map((each) => each.id)).toEqual(["idle"]);
    expect(problems.map((each) => `${each.code} ${each.path}`)).toEqual(["case bad.json: cases", "shape broken.json", "id other.json: id"]);
  });
});

describe("the count of jobs of a gate plan", () => {
  /** This function gives the chance of fewer than 2 jobs on the CPU model with laws, in n jobs at a share. */
  const miss = (jobs: number, share: number): number => binomialTest(GATE_JOBS - 1, jobs, share, "less");

  it("gives 13 jobs at the share 5/12 of the Lab run 45016177414: 12 jobs miss 2 jobs more than 1 time in 100", () => {
    expect(LAW_CPU_SHARE).toBe(5 / 12);
    expect(GATE_MISS).toBe(0.01);
    expect(gateJobsFor(LAW_CPU_SHARE)).toBe(13);
    expect(GATE_PLAN_JOBS).toBe(13);
    expect(miss(13, LAW_CPU_SHARE)).toBeLessThan(GATE_MISS);
    expect(miss(12, LAW_CPU_SHARE)).toBeGreaterThanOrEqual(GATE_MISS);
    // 6 jobs, the count of each plan in that run, give no read of a plan 1 time in 5
    expect(miss(6, LAW_CPU_SHARE)).toBeCloseTo(0.208, 3);
  });

  it("gives 48 jobs for the 5 jobs of a law, at the share of the Lab runs: 24 jobs miss them 1 time in 3", () => {
    expect(LAW_RUN_CPU_SHARE).toBe((21 + 22 + 49) / (72 + 96 + 240));
    expect(LAW_PLAN_JOBS).toBe(48);
    expect(lawChance(LAW_PLAN_JOBS)).toBeGreaterThan(1 - GATE_MISS);
    expect(lawChance(LAW_PLAN_JOBS - 1)).toBeLessThanOrEqual(1 - GATE_MISS);
    // 11 of the 17 plans of these three runs got their 5 jobs from 24
    expect(lawChance(24)).toBeCloseTo(11 / 17, 1);
    // the gates keep 13 jobs: at the share of these runs, they miss 17 times in 100
    expect(miss(GATE_PLAN_JOBS, LAW_RUN_CPU_SHARE)).toBeCloseTo(0.17, 2);
    // the share of the gates does not agree with these runs
    expect(binomialTest(92, 408, LAW_CPU_SHARE, "less")).toBeLessThan(1e-6);
  });

  it("gives the least count: each count below it misses more often than the chance", () => {
    for (const share of [0.1, 0.25, 0.5, 0.8]) {
      for (const chance of [0.05, 0.01, 0.001]) {
        const jobs = gateJobsFor(share, chance);
        expect(miss(jobs, share)).toBeLessThan(chance);
        if (jobs > GATE_JOBS) expect(miss(jobs - 1, share)).toBeGreaterThanOrEqual(chance);
      }
    }
  });

  it("gives more jobs for a smaller share, a smaller chance and a larger need", () => {
    expect(gateJobsFor(0.25)).toBeGreaterThan(gateJobsFor(0.5));
    expect(gateJobsFor(0.5, 0.001)).toBeGreaterThan(gateJobsFor(0.5, 0.01));
    expect(gateJobsFor(0.5, 0.01, 3)).toBeGreaterThan(gateJobsFor(0.5, 0.01, 2));
    expect(gateJobsFor(1)).toBe(GATE_JOBS);
    // one job: the chance of no job on the model is 0.5 ** n, below 0.01 from 7 jobs
    expect(gateJobsFor(0.5, 0.01, 1)).toBe(7);
  });

  it("refuses a share, a chance or a need out of range, and a count above MAX_JOBS", () => {
    for (const share of [0, -0.1, 1.1, Number.NaN]) expect(() => gateJobsFor(share)).toThrow(RangeError);
    for (const chance of [0, 1, Number.NaN]) expect(() => gateJobsFor(0.5, chance)).toThrow(RangeError);
    for (const need of [0, 1.5]) expect(() => gateJobsFor(0.5, 0.01, need)).toThrow(RangeError);
    expect(() => gateJobsFor(0.001)).toThrow(/256 jobs/);
  });
});

describe("the selection of the plans", () => {
  const CONTROL = plan({ id: "control", triggers: ["pull_request", "schedule"] });
  const NIGHT = plan({ id: "night", triggers: ["schedule"] });
  const HAND = plan({ id: "hand", triggers: [] });
  const ALL = [CONTROL, NIGHT, HAND];
  const ids = (event: string, chosen: readonly string[] = []): readonly string[] => selectPlans(ALL, { event, ids: chosen }).map((each) => each.id);

  it("gives the plans of the trigger of the event: a dispatch with no ids is as a pull request", () => {
    expect(ids("pull_request")).toEqual(["control"]);
    expect(() => ids("push")).toThrow(RangeError);
    expect(ids("workflow_dispatch")).toEqual(["control"]);
    expect(ids("schedule")).toEqual(["control", "night"]);
  });

  it("leaves out the gate plans of a selection by the event with gates false, not of a selection by ids", () => {
    const gate = plan({ id: "gate-idle", check: "gate", gate: { laws: "rate" }, jobs: GATE_PLAN_JOBS, triggers: ["pull_request", "schedule"] });
    const of = (selection: { event: string; ids?: readonly string[]; gates?: boolean }): readonly string[] =>
      selectPlans([...ALL, gate], { ids: [], ...selection }).map((each) => each.id);
    expect(of({ event: "pull_request" })).toEqual(["control", "gate-idle"]);
    expect(of({ event: "pull_request", gates: true })).toEqual(["control", "gate-idle"]);
    expect(of({ event: "pull_request", gates: false })).toEqual(["control"]);
    expect(of({ event: "schedule", gates: false })).toEqual(["control", "night"]);
    expect(of({ event: "workflow_dispatch", ids: ["gate-idle"], gates: false })).toEqual(["gate-idle"]);
    expect(() => selectPlans([gate], { event: "pull_request", ids: [], gates: false })).toThrow(/selects no plan/);
  });

  it("gives the plans of the ids of a dispatch, in the order of the plans, also a plan with no trigger", () => {
    expect(ids("workflow_dispatch", ["hand", "control"])).toEqual(["control", "hand"]);
  });

  it("refuses an id that no plan has, an event that starts no plan, and a selection with no plan", () => {
    expect(() => ids("workflow_dispatch", ["nope"])).toThrow(/No plan has the id "nope"/);
    expect(() => ids("issues")).toThrow(RangeError);
    expect(() => selectPlans([HAND], { event: "schedule", ids: [] })).toThrow(/selects no plan/);
  });
});

describe("the matrix of the workflow", () => {
  it("gives one job for each run of each plan, with the time limit of the plan", () => {
    const other = plan({ id: "other", cases: [CASE, { ...CASE, id: "node-http/idle-2" }] });
    expect(matrixOf([PLAN, other], [1, 2])).toEqual({
      include: [
        { plan: "idle", run: 1, minutes: planMinutes(PLAN), swap: 0 },
        { plan: "idle", run: 2, minutes: planMinutes(PLAN), swap: 0 },
        { plan: "other", run: 1, minutes: planMinutes(other), swap: 0 },
        { plan: "other", run: 2, minutes: planMinutes(other), swap: 0 },
      ],
    });
    expect(planMinutes(other)).toBeGreaterThan(planMinutes(PLAN));
  });

  it("gives each plan its count of jobs with no list of runs, and 1 job to a plan with no count", () => {
    const three = plan({ id: "three", jobs: 3 });
    expect(matrixOf([PLAN, three]).include.map((each) => `${each.plan} ${each.run}`)).toEqual(["idle 1", "three 1", "three 2", "three 3"]);
    expect(matrixOf([three], [2]).include.map((each) => each.run)).toEqual([2]);
    expect(() => matrixOf([plan({ jobs: MAX_JOBS }), three])).toThrow(/at most 256/);
  });

  it("gives each job of a plan the most swap of a target of its start cases, and 0 to a plan with no start case", () => {
    const app = readPlans(PLANS).plans.find((each) => each.id === "alerts-start-app");
    if (app === undefined) throw new Error("The plan alerts-start-app is not in the folder of the plans.");
    const most = Math.max(...app.cases.filter(isStartCase).map((value) => valueIn(value.target.swap, "B")));
    expect(most).toBeGreaterThan(0);
    expect(matrixOf([app], [1]).include[0]?.swap).toBe(most);
    const [first] = app.cases.filter(isStartCase);
    if (first === undefined) throw new Error("The plan alerts-start-app has no start case.");
    const more: StartCase = { ...first, id: `${first.id}-more`, target: { ...first.target, swap: { value: 5, unit: "GiB" } } };
    expect(planSwap({ ...app, cases: [...app.cases, more] })).toBe(5 * 1024 ** 3);
    expect(planSwap(PLAN)).toBe(0);
  });

  it("reads the runs of a dispatch: a list, a count or no text", () => {
    expect(runsOf("")).toBeUndefined();
    expect(runsOf("[3,1]")).toEqual([3, 1]);
    expect(runsOf("3")).toEqual([1, 2, 3]);
    expect(matrixOf([PLAN], runsOf(String(LAW_PLAN_JOBS))).include).toHaveLength(LAW_PLAN_JOBS);
    for (const text of ["0", "1.5", String(MAX_JOBS + 1), "x", "{}", '"2"']) expect(() => runsOf(text)).toThrow(/not a JSON list or a count/);
  });

  it("refuses runs that are not different whole numbers above 0, and a matrix that GitHub does not start", () => {
    for (const runs of [[], [0], [1.5], [1, 1], [Number.NaN]]) expect(() => matrixOf([PLAN], runs)).toThrow(RangeError);
    const runs = Array.from({ length: MAX_JOBS + 1 }, (_, index) => index + 1);
    expect(() => matrixOf([PLAN], runs)).toThrow(/at most 256/);
    expect(matrixOf([PLAN], runs.slice(0, MAX_JOBS)).include).toHaveLength(MAX_JOBS);
  });
});
