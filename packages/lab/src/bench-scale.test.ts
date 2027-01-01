import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { GATE_LOOKS, readGateRecord, type PairedTime } from "@mark1russell7/rigor-bench";
import type { ArmProcess } from "@mark1russell7/rigor-bench/fresh";
import {
  AA_ARM,
  BASE_ARM,
  BENCH_CHANGES_FORMAT,
  BENCH_FORMAT,
  BENCH_LIMITS_FORMAT,
  BENCH_LIMIT_RUNS,
  BENCH_RECORD,
  BENCH_ROUNDS,
  BENCH_SLOTS,
  BENCH_TRIES,
  HEAD_ARM,
  benchCases, kneeLaws,
  benchAgainOf,
  benchGate,
  benchLimitsOf,
  benchNotesOf,
  benchRead,
  benchRunReads,
  benchRunsSummaryOf,
  benchSummaryOf,
  pairedTimes,
  readBenchChanges,
  readBenchLimits,
  readBenchRecords,
  readsRate,
  resultHash,
  slotJobs,
  type BenchAgainJob,
  type BenchCaseRead,
  type BenchJob,
  type BenchChange,
  type BenchRecord,
} from "./bench-scale.ts";
import { latestAttempts, readCompositions, readLaws } from "./jobs.ts";

/** This folder holds the files of the package capacity. */
const CAPACITY = fileURLToPath(new URL("../../capacity/", import.meta.url));

const ROUNDS = BENCH_ROUNDS;

/**
 * This function gives the children of a run of 3 arms on one case: the base, the A/A base and the head. The head takes
 * `factor` times the time of the base. The order of the arms turns each round, and the times have a small seeded spread.
 */
const processesOf = (id: string, factor: number, rounds: number = ROUNDS): { processes: ArmProcess[]; aa: PairedTime[] } => {
  const processes: ArmProcess[] = [];
  const aa: PairedTime[] = [];
  for (let round = 0; round < rounds; round += 1) {
    const wobble = 1 + 0.002 * ((round % 3) - 1);
    const order = round % 2 === 0 ? [BASE_ARM, AA_ARM, HEAD_ARM] : [HEAD_ARM, AA_ARM, BASE_ARM];
    const ms: Record<string, number> = { [BASE_ARM]: 100 * wobble, [AA_ARM]: 100 / wobble, [HEAD_ARM]: 100 * factor * wobble };
    for (const [position, arm] of order.entries()) processes.push({ arm, case: id, round, position, ms: ms[arm] as number });
    aa.push({ case: id, round, first: order.indexOf(BASE_ARM) < order.indexOf(AA_ARM) ? "a" : "b", a: ms[BASE_ARM] as number, b: ms[AA_ARM] as number });
  }
  return { processes, aa };
};

const ENV = { cpu: "Test CPU", cores: 4, os: "linux", arch: "x64", node: "v26.0.0" };

/** This function gives one bench job of a case in a slot: the children of `processesOf` with the slot and the try. */
const jobOf = (id: string, factor: number, slot: number, tried = 1): BenchJob => ({ slot, try: tried, ...processesOf(id, factor) });

const recordOf = (id: string, factor: number, same = true, commits = { base: "a".repeat(40), head: "b".repeat(40) }, slot = 1, tried = 1): BenchRecord => ({
  format: BENCH_FORMAT,
  case: id,
  commits,
  env: ENV,
  rounds: ROUNDS,
  ...processesOf(id, factor),
  same,
  // A changed case has a different hash on the head.
  hashes: { base: `base-${id}`, head: same ? `base-${id}` : `head-${id}` },
  slot,
  try: tried,
});

/** This function gives the records of the first try of a case: one record for each slot. */
const pairOf = (id: string, factor: number, same = true): BenchRecord[] => Array.from({ length: BENCH_SLOTS }, (_, index) => recordOf(id, factor, same, undefined, index + 1));

/** This number is the noise cap of the gate, from the file of the limits. */
const NOISE_CAP = readBenchLimits(fileURLToPath(new URL("../bench-limits.json", import.meta.url)))?.noiseCap.limit ?? Number.NaN;

/** This noise is above the cap by a small share, as on the runner that made the gate red. */
const NOISE = 1.02 * NOISE_CAP;

/** This function gives the record of a job on a noisy machine: each A/A pair is approximately `noise` apart on a log scale. */
const noisyOf = (record: BenchRecord, noise: number): BenchRecord => ({
  ...record,
  env: { ...ENV, cpu: "Noisy CPU", runner: "runner-7" },
  aa: record.aa.map((each, index) => ({ ...each, b: each.a * Math.exp(index % 2 === 0 ? noise : -noise) })),
});

/** The rounds of a slot at the last look of the gate. */
const LAST_LOOK = GATE_LOOKS.at(-1) ?? 48;

let folder = "";
afterEach(() => {
  if (folder !== "") rmSync(folder, { recursive: true, force: true });
  folder = "";
});

describe("benchCases", () => {
  const catalog = { laws: readLaws(join(CAPACITY, "laws")), compositions: readCompositions(join(CAPACITY, "compositions")) };
  const cases = benchCases(catalog);

  it("gives a scale case, a reach case and a slider case for each composition of the processor time over the rate, a reach case for each memory over the events, and the cases knee and fit", () => {
    const cpus = catalog.compositions.filter((each) => each.measure.id === "cpu" && readsRate(each, catalog)).map((each) => each.id);
    expect(cpus.length).toBeGreaterThan(0);
    // The compositions of alerts read a level of events, not the rate of a class. Their case is the reach of the memory.
    expect(catalog.compositions.filter((each) => each.measure.id === "cpu" && !readsRate(each, catalog)).map((each) => each.id)).toEqual(["alerts-runtime/xeon-6975p-c/cpu"]);
    expect(cases.map((each) => each.id)).toEqual([...cpus.flatMap((id) => [`scale:${id}`, `reach:${id}`, `slider:${id}`]), "reach:alerts-runtime/xeon-6975p-c/memory", "knee", "fit"]);
  });

  it("fits the form of the case fit to its points, near the constants that made them", async () => {
    const api = await import("@mark1russell7/capacity");
    const fit = cases.find((each) => each.id === "fit")?.run(api) as { form: { id: string }; constants: readonly { id: string; value: number }[]; replicates: readonly unknown[] };
    expect(fit.form.id).toBe("scalability");
    expect(fit.replicates).toHaveLength(40);
    const at = Object.fromEntries(fit.constants.map((each) => [each.id, each.value]));
    expect(at["unit"]).toBeGreaterThan(850);
    expect(at["unit"]).toBeLessThan(950);
    expect(at["coherency"]).toBeCloseTo(0.0006, 4);
  });

  it("reads the events of the level case: the memory of 1 GiB, less a headroom of 0.2, holds 50 to 70 events each second", async () => {
    const api = await import("@mark1russell7/capacity");
    const reach = cases.find((each) => each.id.startsWith("reach:alerts-runtime/"))?.run(api) as { binding: string; factor: { value: number } };
    expect(reach.binding).toBe("memory");
    expect(reach.factor.value).toBeGreaterThan(50);
    expect(reach.factor.value).toBeLessThan(70);
  });

  it("gives the case knee the first law of each form, and the same laws for a larger catalog", () => {
    const laws = kneeLaws(catalog.laws);
    const forms = new Set(catalog.laws.map((each) => each.form.id));
    expect(laws.map((each) => each.form.id).sort()).toEqual([...forms].sort());
    for (const law of laws) expect(catalog.laws.filter((each) => each.form.id === law.form.id && each.id < law.id)).toEqual([]);
    // A copy of each law with an id after each id of the catalog adds no form, thus the case keeps its laws.
    const larger = [...catalog.laws, ...catalog.laws.map((each) => ({ ...each, id: `zz/${each.id}` }))];
    expect(kneeLaws(larger).map((each) => each.id)).toEqual(laws.map((each) => each.id));
  });

  it("gives the same hash for two calls of a case, so a child of each arm has one hash", async () => {
    const api = await import("@mark1russell7/capacity");
    const fast = cases.find((each) => each.id.startsWith("reach:node-http/"));
    expect(fast).toBeDefined();
    if (fast === undefined) return;
    expect(resultHash(fast.run(api))).toBe(resultHash(fast.run(api)));
  });
});

describe("resultHash", () => {
  it("gives the same hash for two orders of the keys, and writes an infinite number as null", () => {
    expect(resultHash({ a: 1, b: [2, Infinity] })).toBe(resultHash({ b: [2, null], a: 1 }));
    expect(resultHash({ a: 1 })).not.toBe(resultHash({ a: 2 }));
  });

  it("gives the same hash when a number changes only past its 12th significant digit", () => {
    // These two values are the reach of the case scale:node-http on the base and on the head of CAP-76: one bit apart.
    expect(resultHash({ factor: 33.77034684862871 })).toBe(resultHash({ factor: 33.7703468486287 }));
    expect(resultHash({ factor: 33.77034684862871 })).not.toBe(resultHash({ factor: 33.7703468487 }));
    expect(resultHash({ zero: -0, small: 1e-300 })).toBe(resultHash({ zero: 0, small: 1.0000000000001e-300 }));
  });
});

describe("pairedTimes", () => {
  it("gives one record for each round, with the base as a, the head as b and the arm that started first", () => {
    const { processes } = processesOf("x", 0.5);
    const records = pairedTimes(processes);
    expect(records).toHaveLength(ROUNDS);
    expect(records[0]).toEqual({ case: "x", round: 0, first: "a", a: processes[0]?.ms, b: processes[2]?.ms });
    expect(records[1]?.first).toBe("b");
  });

  it("gives no record for a round without the head", () => {
    const { processes } = processesOf("x", 0.5);
    expect(pairedTimes(processes.filter((each) => !(each.arm === HEAD_ARM && each.round === 0)))).toHaveLength(ROUNDS - 1);
  });
});

describe("benchRead", () => {
  const COMMITS = { base: "a".repeat(40), head: "b".repeat(40) };

  it("passes a head that takes half the time of the base when each of the two jobs reads it at the first look", () => {
    const read = benchRead([jobOf("x", 0.5, 1), jobOf("x", 0.5, 2)], { limit: 1.1 });
    expect(read.gate.outcome).toBe("pass");
    expect(read.margin).toBeCloseTo(Math.log(1.1), 12);
    expect(read.more).toEqual([]);
    const [x] = read.cases;
    expect(x?.ratio).toBeCloseTo(0.5, 2);
    expect([x?.outcome, x?.look, x?.slots]).toEqual(["within", BENCH_ROUNDS, [BENCH_ROUNDS, BENCH_ROUNDS]]);
    expect(x?.jobs.map((each) => [each.below, each.rounds])).toEqual([
      [BENCH_ROUNDS, BENCH_ROUNDS],
      [BENCH_ROUNDS, BENCH_ROUNDS],
    ]);
    const summary = benchSummaryOf(read, COMMITS);
    expect(summary).toContain("| Pairs below the margin, each job | Look |");
    expect(summary).toContain(`| ${BENCH_ROUNDS} of ${BENCH_ROUNDS}, ${BENCH_ROUNDS} of ${BENCH_ROUNDS} | ${BENCH_ROUNDS} |`);
  });

  it("blocks a head that takes twice the time of the base", () => {
    const read = benchRead([jobOf("x", 2, 1), jobOf("x", 2, 2)], { limit: 1.1 });
    expect(read.gate.outcome).toBe("block");
    expect(read.cases[0]?.outcome).toBe("beyond");
  });

  it("asks for the next look of a case with a read in one job only, and gives the rounds of each slot", () => {
    const read = benchRead([jobOf("x", 0.5, 1), jobOf("y", 0.5, 1), jobOf("y", 0.5, 2)], { limit: 1.1 });
    expect(read.gate.outcome).toBe("no read");
    expect(read.more).toEqual([{ case: "x", rounds: BENCH_ROUNDS }]);
    expect(read.cases.map((each) => [each.case, each.outcome, each.slots])).toEqual([
      ["x", "cannot decide", [BENCH_ROUNDS, 0]],
      ["y", "within", [BENCH_ROUNDS, BENCH_ROUNDS]],
    ]);
    expect(benchSummaryOf(read, COMMITS)).toContain("| none |");
  });

  it("cannot decide a case when the A/A noise of a job is above the noise cap, and more rounds do not change it", () => {
    const job = jobOf("x", 0.5, 1);
    const noisy = job.aa.map((each, index) => ({ ...each, b: each.b * (index % 2 === 0 ? 1.5 : 0.7) }));
    const read = benchRead([{ ...job, aa: noisy }, jobOf("x", 0.5, 2)], { limit: 1.1, noiseCap: 0.05 });
    expect(read.gate.outcome).toBe("no read");
    expect([read.cases[0]?.outcome, read.cases[0]?.capped]).toEqual(["cannot decide", true]);
    expect(read.cases[0]?.reason).toContain("noise cap 0.05");
    expect(read.more).toEqual([]);
  });
});

describe("slotJobs", () => {
  it("gives one job for each slot, and the rounds of a later try of a slot continue after the rounds of the earlier try", () => {
    const pool = slotJobs([jobOf("x", 0.5, 2, 2), jobOf("x", 0.5, 1), jobOf("y", 0.5, 1), jobOf("x", 0.5, 1, 2)]);
    expect(pool.map((each) => each.job)).toEqual(["slot 1", "slot 2"]);
    const [one, two] = pool;
    const roundsOf = (records: readonly PairedTime[] | undefined, id: string): number[] => (records ?? []).filter((each) => each.case === id).map((each) => each.round);
    expect(roundsOf(one?.candidate, "x")).toEqual(Array.from({ length: 2 * BENCH_ROUNDS }, (_, round) => round));
    expect(roundsOf(one?.aa, "x")).toEqual(Array.from({ length: 2 * BENCH_ROUNDS }, (_, round) => round));
    expect(roundsOf(one?.candidate, "y")).toEqual(Array.from({ length: BENCH_ROUNDS }, (_, round) => round));
    expect(roundsOf(two?.candidate, "x")).toEqual(Array.from({ length: BENCH_ROUNDS }, (_, round) => round));
    expect([...(one?.candidate ?? []), ...(one?.aa ?? [])].every((each) => (each as { job?: string }).job === "slot 1")).toBe(true);
  });
});

describe("benchAgainOf", () => {
  const IDS = ["x", "y", "z"];

  it("gives no job for a pass, and two jobs of the first look for a case with no record", () => {
    expect(benchAgainOf(benchGate(pairOf("x", 0.5), ["x"]), ["x"])).toEqual([]);
    expect(benchAgainOf(benchGate([...pairOf("x", 0.5), ...pairOf("y", 0.5)], IDS), IDS)).toEqual(
      Array.from({ length: BENCH_SLOTS }, (_, index) => ({ case: "z", index, slot: index + 1, try: 2, rounds: BENCH_ROUNDS })),
    );
  });

  it("gives a job only for each slot with fewer rounds than the next look, in the order of the cases", () => {
    const gate = benchGate([recordOf("z", 0.5), ...pairOf("y", 0.5), recordOf("x", 0.5, true, undefined, 2)], IDS);
    expect(benchAgainOf(gate, IDS)).toEqual([
      { case: "x", index: 0, slot: 1, try: 2, rounds: BENCH_ROUNDS },
      { case: "z", index: 1, slot: 2, try: 2, rounds: BENCH_ROUNDS },
    ]);
  });

  it("gives no job when a change of value has no reason", () => {
    const changed = benchGate([...pairOf("x", 0.5, false), ...pairOf("y", 0.5)], IDS);
    expect(changed.unexplained).toEqual(["x"]);
    expect(benchAgainOf(changed, IDS)).toEqual([]);
  });

  it("gives no job when a case is beyond the limit, also when its noise is above the noise cap", () => {
    expect(benchAgainOf(benchGate([...pairOf("x", 0.5), ...pairOf("y", 3)], IDS), IDS)).toEqual([]);
    const beyond = benchGate(pairOf("x", 3).map((each) => noisyOf(each, NOISE)), IDS, { noiseCap: NOISE_CAP });
    expect([beyond.read.cases[0]?.outcome, beyond.read.noisy.length]).toEqual(["beyond", BENCH_SLOTS]);
    expect(benchAgainOf(beyond, IDS)).toEqual([]);
  });
});

describe("a case above the noise cap", () => {
  // The bench has nine cases, and the gate corrects its level over all of them.
  const QUIET = Array.from({ length: 8 }, (_, index) => `quiet-${index + 1}`);
  const ids = ["x", ...QUIET];
  const quiet = QUIET.flatMap((id) => pairOf(id, 0.5));
  const gateOfNoise = (records: readonly BenchRecord[], others: readonly BenchRecord[] = quiet): ReturnType<typeof benchGate> => benchGate([...others, ...records], ids, { noiseCap: NOISE_CAP });
  const xOf = (gate: ReturnType<typeof benchGate>): BenchCaseRead | undefined => gate.read.cases.find((each) => each.case === "x");

  /** This function gives the record of each job of a later try, as its runner gives it. A job that `isNoisy` names is on a noisy machine. */
  const recordsOfJobs = (jobs: readonly BenchAgainJob[], isNoisy: (slot: number, tried: number) => boolean): BenchRecord[] =>
    jobs.map((job) => {
      const record = { ...recordOf(job.case, 0.5, true, undefined, job.slot, job.try), rounds: job.rounds, ...processesOf(job.case, 0.5, job.rounds) };
      return isNoisy(job.slot, job.try) ? noisyOf(record, NOISE) : record;
    });

  /** This function starts the tries as the workflow does: each gate gives the jobs of the next try, and the gate after the last try decides. */
  const runTries = (isNoisy: (slot: number, tried: number) => boolean): { readonly gate: ReturnType<typeof benchGate>; readonly tries: readonly (readonly BenchAgainJob[])[] } => {
    const records = recordsOfJobs([1, 2].map((slot, index) => ({ case: "x", index, slot, try: 1, rounds: BENCH_ROUNDS })), isNoisy);
    const tries: (readonly BenchAgainJob[])[] = [];
    for (let tried = 2; tried <= BENCH_TRIES; tried += 1) {
      const jobs = benchAgainOf(gateOfNoise(records), ids, tried);
      if (jobs.length === 0) break;
      tries.push(jobs);
      records.push(...recordsOfJobs(jobs, isNoisy));
    }
    return { gate: gateOfNoise(records), tries };
  };

  it("gets one new job for its noisy slot, and passes when the new machine is quiet", () => {
    const { gate, tries } = runTries((slot, tried) => slot === 2 && tried === 1);
    expect(tries).toEqual([[{ case: "x", index: 0, slot: 2, try: 2, rounds: BENCH_ROUNDS }]]);
    expect([gate.read.gate.outcome, xOf(gate)?.outcome, xOf(gate)?.slots]).toEqual(["pass", "within", [BENCH_ROUNDS, BENCH_ROUNDS]]);
    expect(xOf(gate)?.noise).toBeLessThan(NOISE_CAP);
    expect(gate.read.noisy.map((each) => [each.slot, each.try, each.use])).toEqual([[2, 1, "replaced"]]);
  });

  it("gets new jobs two times at most, and the gate is red when each machine is noisy", () => {
    const { gate, tries } = runTries((slot) => slot === 2);
    expect(tries.map((jobs) => jobs.map((job) => [job.slot, job.try, job.rounds]))).toEqual([
      [[2, 2, BENCH_ROUNDS]],
      [
        [1, 3, LAST_LOOK - BENCH_ROUNDS],
        [2, 3, LAST_LOOK],
      ],
    ]);
    expect([gate.read.gate.outcome, xOf(gate)?.outcome, xOf(gate)?.capped]).toEqual(["no read", "cannot decide", true]);
    expect(gate.read.noisy.map((each) => [each.slot, each.try, each.use])).toEqual([
      [2, 1, "replaced"],
      [2, 2, "replaced"],
      [2, 3, "in the read"],
    ]);
  });

  it("passes only when no job of its read is noisy, for each choice of the noisy jobs of the three tries", () => {
    const jobs = [1, 2].flatMap((slot) => [1, 2, 3].map((tried) => `${slot}.${tried}`));
    for (let choice = 0; choice < 2 ** jobs.length; choice += 1) {
      const noisy = new Set(jobs.filter((_, index) => (choice >> index) % 2 === 1));
      const { gate, tries } = runTries((slot, tried) => noisy.has(`${slot}.${tried}`));
      // The first look decides this case, thus each slot needs one quiet job. A later noisy job of a quiet slot is after the read.
      const passes = [1, 2].every((slot) => [1, 2, 3].some((tried) => !noisy.has(`${slot}.${tried}`)));
      expect([[...noisy], gate.read.gate.outcome]).toEqual([[...noisy], passes ? "pass" : "no read"]);
      expect(tries.length).toBeLessThan(BENCH_TRIES);
    }
  });

  it("does not pass when a later look needs the rounds of a noisy job of the last try", () => {
    const job = (slot: number, tried: number, rounds: number): BenchAgainJob => ({ case: "x", index: 0, slot, try: tried, rounds });
    const [quietFirst, noisyLast, quietLast] = recordsOfJobs([job(1, 1, 12), job(1, 3, 36), job(2, 3, 48)], (slot) => slot === 1) as [BenchRecord, BenchRecord, BenchRecord];
    const one = { ...quietFirst, ...processesOf("x", 0.5, 12) };
    expect(xOf(gateOfNoise([one, noisyLast, quietLast]))?.outcome).toBe("within");
    // Two slow rounds of slot 2 move the case to a later look, which uses the noisy rounds of slot 1.
    const slow = { ...quietLast, processes: quietLast.processes.map((each) => (each.arm === HEAD_ARM && each.round < 2 ? { ...each, ms: each.ms * 3 } : each)) };
    const gate = gateOfNoise([one, noisyLast, slow]);
    expect([gate.read.gate.outcome, xOf(gate)?.capped, gate.read.noisy.map((each) => each.use)]).toEqual(["no read", true, ["in the read"]]);
  });

  it("does not stop the next try of another case, and its noisy job is replaced also when the case has no read", () => {
    const first = quiet.filter((each) => !(each.case === "quiet-1" && each.slot === 2));
    const split = [noisyOf(recordOf("x", 1.1, true, undefined, 1), NOISE), recordOf("x", 0.5, true, undefined, 2)];
    const gate = gateOfNoise(split, first);
    expect([xOf(gate)?.outcome, xOf(gate)?.capped]).toEqual(["cannot decide", false]);
    expect(benchAgainOf(gate, ids).map((job) => [job.case, job.slot, job.rounds])).toEqual([
      ["x", 1, 24],
      ["x", 2, 12],
      ["quiet-1", 2, 12],
    ]);
  });

  it("is in the notes of the summary with its noise and its machine", () => {
    const { gate } = runTries((slot, tried) => slot === 2 && tried === 1);
    const notes = benchNotesOf(gate);
    expect(notes).toContain(`above the noise cap ${NOISE_CAP}.`);
    expect(notes).toContain(`| x | 2 | 1 | ${NOISE.toFixed(4)} | Noisy CPU\\, runner\\-7 | replaced |`);
    expect(benchNotesOf(runTries(() => false).gate)).toBe("");
  });
});

/**
 * This function gives a record of a slot with some rounds of a head that is 1.3 times slower than the base, from the first
 * round. The other rounds have equal arms. The arms are one commit, as in an A/A proof.
 */
const slowRecordOf = (id: string, slot: number, tried: number, rounds: number, slow: number): BenchRecord => {
  const { processes, aa } = processesOf(id, 1, rounds);
  const commit = "c".repeat(40);
  return {
    ...recordOf(id, 1, true, { base: commit, head: commit }, slot, tried),
    rounds,
    processes: processes.map((each) => (each.arm === HEAD_ARM && each.round < slow ? { ...each, ms: each.ms * 1.3 } : each)),
    aa,
  };
};

/** The pairs of the case that had no read on the runners: 10 of 12 and 12 of 12 below the margin, then 8 of 12 and 12 of 12. */
const FIRST_TRY = [slowRecordOf("x", 1, 1, 12, 2), slowRecordOf("x", 2, 1, 12, 0)];
const SECOND_TRY = [slowRecordOf("x", 1, 2, 12, 4), slowRecordOf("x", 2, 2, 12, 0)];

describe("the last try of a case with no read", () => {
  // The gate corrects its level over all its cases. The bench of the red run had nine, and eight of them had a read at the first look.
  const QUIET = Array.from({ length: 8 }, (_, index) => `quiet-${index + 1}`);
  const quiet = QUIET.flatMap((id) => [1, 2].map((slot) => slowRecordOf(id, slot, 1, 12, 0)));
  const ids = ["x", ...QUIET];
  const gateOfTries = (records: readonly BenchRecord[], cases: readonly string[] = ids): ReturnType<typeof benchGate> => benchGate([...quiet, ...records], cases);
  const readOf = (gate: ReturnType<typeof benchGate>): BenchCaseRead | undefined => gate.read.cases.find((each) => each.case === "x");

  it("a case with no read at 24 rounds gets the rounds up to the last look, in one more try", () => {
    expect(benchAgainOf(gateOfTries(FIRST_TRY), ids)).toEqual([1, 2].map((slot, index) => ({ case: "x", index, slot, try: 2, rounds: 12 })));
    const second = gateOfTries([...FIRST_TRY, ...SECOND_TRY]);
    const read = readOf(second);
    expect([read?.outcome, read?.slots, read?.jobs.map((job) => [job.below, job.rounds])]).toEqual(["cannot decide", [24, 24], [[18, 24], [24, 24]]]);
    expect(benchAgainOf(second, ids, BENCH_TRIES)).toEqual([1, 2].map((slot, index) => ({ case: "x", index, slot, try: 3, rounds: LAST_LOOK - 24 })));
  });

  it("the last look decides the case after the last try", () => {
    const read = readOf(gateOfTries([...FIRST_TRY, ...SECOND_TRY, slowRecordOf("x", 1, 3, 24, 4), slowRecordOf("x", 2, 3, 24, 0)]));
    expect([read?.outcome, read?.look, read?.slots]).toEqual(["within", LAST_LOOK, [LAST_LOOK, LAST_LOOK]]);
  });

  it("a case with no read at the last look gets no more rounds, and the gate does not pass", () => {
    const noisy = gateOfTries([...FIRST_TRY, ...SECOND_TRY, slowRecordOf("x", 1, 3, 24, 12), slowRecordOf("x", 2, 3, 24, 0)]);
    expect([noisy.read.gate.outcome, readOf(noisy)?.outcome, noisy.read.more]).toEqual(["no read", "cannot decide", []]);
    expect(benchAgainOf(noisy, ids, BENCH_TRIES)).toEqual([]);
  });

  it("the last try takes a slot with a lost job to the last look too, and measures a case with no record at the first look", () => {
    const lost = gateOfTries([...FIRST_TRY, SECOND_TRY[0] as BenchRecord], [...ids, "y"]);
    expect(benchAgainOf(lost, [...ids, "y"], BENCH_TRIES).map((each) => [each.case, each.slot, each.try, each.rounds])).toEqual([
      ["x", 1, 3, LAST_LOOK - 24],
      ["x", 2, 3, LAST_LOOK - 12],
      ["y", 1, 3, BENCH_ROUNDS],
      ["y", 2, 3, BENCH_ROUNDS],
    ]);
  });
});

describe("the command gate of bench-scale.main.ts", () => {
  const ids = benchCases({ laws: readLaws(join(CAPACITY, "laws")), compositions: readCompositions(join(CAPACITY, "compositions")) }).map((each) => each.id);
  const id = ids[0] ?? "";
  const named = (record: BenchRecord): BenchRecord => ({ ...record, case: id, processes: record.processes.map((each) => ({ ...each, case: id })), aa: record.aa.map((each) => ({ ...each, case: id })) });
  /** This function writes each record into an artifact folder of its own, as the workflow does. */
  const write = (name: string, records: readonly BenchRecord[]): string => {
    for (const [index, record] of records.entries()) {
      const into = join(folder, name, `${name}-${index}-1`);
      mkdirSync(into, { recursive: true });
      writeFileSync(join(into, BENCH_RECORD), JSON.stringify(record));
    }
    return join(folder, name);
  };
  const start = (args: readonly string[]): SpawnSyncReturns<string> =>
    spawnSync(process.execPath, [fileURLToPath(new URL("./bench-scale.main.ts", import.meta.url)), "gate", ...args], { encoding: "utf8", env: { PATH: process.env["PATH"] ?? "", GATE_RECORD_DIR: join(folder, "records") } });

  it("a noisy case gets a new job with the cap of bench-limits.json, and a case that is noisy each time fails the last gate", { timeout: 60_000 }, () => {
    folder = mkdtempSync(join(tmpdir(), "bench-noise-"));
    const quiet = ids.slice(1).flatMap((other) => pairOf(other, 0.5));
    const noisyTry = (tried: number): BenchRecord => named(noisyOf(recordOf("x", 0.5, true, undefined, 2, tried), NOISE));
    const records = write("bench", [named(recordOf("x", 0.5)), noisyTry(1), ...quiet]);
    const out = join(folder, "output");
    const handed = start(["--records", records, "--again-out", out, "--latest"]);
    expect([handed.status, handed.stderr]).toEqual([0, ""]);
    expect(JSON.parse(readFileSync(out, "utf8").replace("again=", ""))).toEqual([{ case: id, index: 0, slot: 2, try: 2, rounds: BENCH_ROUNDS }]);
    expect(handed.stdout).toContain("| Noisy CPU\\, runner\\-7 | in the read |");
    expect(handed.stdout).toContain("1 fresh jobs of the try 2 replace each noisy job and take their slots");
    const again = write("bench-again", [noisyTry(2), noisyTry(3)]);
    const last = start(["--records", records, "--again", again, "--latest"]);
    expect(last.status).toBe(1);
    expect(last.stdout.match(/\| Noisy CPU\\, runner\\-7 \|/g)).toHaveLength(3);
    const quietAgain = write("quiet-again", [named(recordOf("x", 0.5, true, undefined, 2, 2))]);
    expect(start(["--records", records, "--again", quietAgain, "--latest"]).status).toBe(0);
  });

  it("the gate of the second try hands a case with no read to the last try, and the gate with no --again-out fails", { timeout: 60_000 }, () => {
    folder = mkdtempSync(join(tmpdir(), "bench-tries-"));
    const quiet = ids.slice(1).flatMap((other) => [1, 2].map((slot) => slowRecordOf(other, slot, 1, 12, 0)));
    const records = write("bench", [...FIRST_TRY.map(named), ...quiet]);
    const again = write("bench-again", SECOND_TRY.map(named));
    const out = join(folder, "output");
    const handed = start(["--records", records, "--again", again, "--again-out", out, "--latest"]);
    expect([handed.status, handed.stderr]).toEqual([0, ""]);
    expect(JSON.parse(readFileSync(out, "utf8").replace("again=", ""))).toEqual([1, 2].map((slot, index) => ({ case: id, index, slot, try: 3, rounds: 24 })));
    expect(handed.stdout).toContain("2 fresh jobs of the try 3 take their slots");
    expect(existsSync(join(folder, "records"))).toBe(false);
    const last = start(["--records", records, "--again", again, "--latest"]);
    expect(last.status).toBe(1);
    expect(last.stdout).toContain("no read");
    const record = readGateRecord(JSON.parse(readFileSync(join(folder, "records", "bench-scale.json"), "utf8")));
    expect([record.outcome, record.enforced, record.cases.length]).toEqual(["no read", true, ids.length]);
    expect(record.cases.filter((each) => each.outcome !== "within").map((each) => each.case)).toEqual([id]);
  });
});

describe("benchGate", () => {
  it("joins the records of the slots and the tries of a case, and a case is the same only when each job gives the same value", () => {
    const tries = [...pairOf("x", 0.5), recordOf("x", 0.5, true, undefined, 1, 2), recordOf("x", 0.5, true, undefined, 2, 2)];
    const result = benchGate([...tries, ...pairOf("y", 0.5)], ["x", "y"]);
    expect(result.read.cases.map((each) => [each.case, each.slots])).toEqual([
      ["x", [2 * BENCH_ROUNDS, 2 * BENCH_ROUNDS]],
      ["y", [BENCH_ROUNDS, BENCH_ROUNDS]],
    ]);
    expect(result.read.gate.outcome).toBe("pass");
    const changed = benchGate([recordOf("x", 0.5), recordOf("x", 0.5, false, undefined, 2)], ["x"]);
    expect(changed.changed).toEqual(["x"]);
    expect(changed.read.cases[0]?.same).toBe(false);
  });

  it("reads a record with no slot and no try as a job of slot 1 of the first try", () => {
    const { slot: _slot, try: _try, ...old } = recordOf("x", 0.5);
    const result = benchGate([old, recordOf("x", 0.5, true, undefined, 2)], ["x"]);
    expect(result.read.cases[0]?.slots).toEqual([BENCH_ROUNDS, BENCH_ROUNDS]);
    expect(result.read.gate.outcome).toBe("pass");
  });

  it("reads the records of all the cases, and names the cases with no record and the changed cases", () => {
    const result = benchGate([...pairOf("x", 0.5), ...pairOf("y", 0.6, false)], ["x", "y", "z"]);
    expect(result.read.cases.map((each) => each.case)).toEqual(["x", "y"]);
    expect(result.missing).toEqual(["z"]);
    expect(result.changed).toEqual(["y"]);
    expect(result.unexplained).toEqual(["y"]);
    expect(benchSummaryOf(result.read, result.commits)).toContain("| y |");
    expect(benchNotesOf(result)).toContain("The gate stops: y.");
  });

  it("does not time a case that the head changes on purpose, and names a change of value with other hashes as unused", () => {
    const change: BenchChange = { case: "y", base: "base-y", head: "head-y", reason: "The base gave no value." };
    const result = benchGate([...pairOf("x", 0.5), ...pairOf("y", 3, false)], ["x", "y"], { changes: [change] });
    expect(result.read.cases.map((each) => each.case)).toEqual(["x"]);
    expect(result.read.gate.outcome).toBe("pass");
    expect(result.intended.map((each) => [each.case, each.reason])).toEqual([["y", "The base gave no value."]]);
    expect(result.intended[0]?.headMs).toBeGreaterThan(result.intended[0]?.baseMs ?? Infinity);
    expect(result.unexplained).toEqual([]);
    expect(result.unused).toEqual([]);
    expect(benchNotesOf(result)).toContain("| y |");
    const old = benchGate([...pairOf("x", 0.5), ...pairOf("y", 3, false)], ["x", "y"], { changes: [{ ...change, head: "head-old" }] });
    expect(old.unexplained).toEqual(["y"]);
    expect(old.unused).toEqual(["y"]);
    expect(old.read.gate.outcome).toBe("block");
  });

  it("refuses records of two pairs of commits, and a run with no record", () => {
    expect(() => benchGate([recordOf("x", 0.5), recordOf("y", 0.5, true, { base: "c".repeat(40), head: "b".repeat(40) })], ["x", "y"])).toThrow(/two pairs/);
    expect(() => benchGate([], ["x"])).toThrow(/no bench record/);
  });
});

describe("readBenchChanges", () => {
  it("gives no change for a file that does not exist, and refuses a file of another format", () => {
    folder = mkdtempSync(join(tmpdir(), "bench-changes-"));
    const file = join(folder, "changes.json");
    expect(readBenchChanges(file)).toEqual([]);
    const changes = [{ case: "x", base: "a", head: "b", reason: "A fix." }];
    writeFileSync(file, JSON.stringify({ format: BENCH_CHANGES_FORMAT, changes }));
    expect(readBenchChanges(file)).toEqual(changes);
    writeFileSync(file, JSON.stringify({ format: "other", changes }));
    expect(() => readBenchChanges(file)).toThrow(/not a file of changes/);
  });
});

describe("benchLimitsOf", () => {
  it("gives the noise cap of the A/A pairs of 5 runs or more, and refuses fewer runs", () => {
    const runs = new Map(Array.from({ length: BENCH_LIMIT_RUNS }, (_, run) => [`run-${run}`, [recordOf("x", 1), recordOf("y", 1)]] as const));
    const limits = benchLimitsOf(runs);
    expect(limits.format).toBe(BENCH_LIMITS_FORMAT);
    expect(limits.runs).toHaveLength(BENCH_LIMIT_RUNS);
    expect(limits.jobs).toBe(2 * BENCH_LIMIT_RUNS);
    expect(limits.rounds).toBe(BENCH_ROUNDS);
    expect(limits.noiseCap.limit).toBeGreaterThanOrEqual(limits.noiseCap.worst);
    runs.delete("run-0");
    expect(() => benchLimitsOf(runs)).toThrow(/5 or more CI runs/);
  });

  it("takes the two jobs of a case and a job of a later try, as a real run of the bench has them", () => {
    const jobs = [recordOf("x", 1), recordOf("x", 1, true, undefined, 2), recordOf("x", 1, true, undefined, 1, 2)];
    const limits = benchLimitsOf(new Map(Array.from({ length: BENCH_LIMIT_RUNS }, (_, run) => [`run-${run}`, jobs] as const)));
    expect(limits.jobs).toBe(jobs.length * BENCH_LIMIT_RUNS);
    expect(limits.noiseCap.values).toHaveLength(jobs.length * BENCH_LIMIT_RUNS);
  });

  it("refuses a record of fewer rounds than a job of the gate", () => {
    const runs = new Map(Array.from({ length: BENCH_LIMIT_RUNS }, (_, run) => [`run-${run}`, [{ ...recordOf("x", 1), rounds: run === 3 ? 6 : BENCH_ROUNDS }]] as const));
    expect(() => benchLimitsOf(runs)).toThrow(`The case x of the run run-3 has 6 rounds, and a job of the gate has ${BENCH_ROUNDS} or more.`);
  });

  it("reads the limits of a file, gives undefined for no file, and refuses a file of another format", () => {
    folder = mkdtempSync(join(tmpdir(), "bench-limits-"));
    const file = join(folder, "limits.json");
    expect(readBenchLimits(file)).toBeUndefined();
    const limits = benchLimitsOf(new Map(Array.from({ length: BENCH_LIMIT_RUNS }, (_, run) => [`run-${run}`, [recordOf("x", 1)]] as const)));
    writeFileSync(file, JSON.stringify(limits));
    expect(readBenchLimits(file)?.noiseCap.limit).toBe(limits.noiseCap.limit);
    writeFileSync(file, JSON.stringify({ format: "other" }));
    expect(() => readBenchLimits(file)).toThrow(/not a file of limits/);
  });
});

describe("the file bench-limits.json", () => {
  it("comes from 5 runs or more, and each job has the rounds of a job of the gate", () => {
    const limits = readBenchLimits(fileURLToPath(new URL("../bench-limits.json", import.meta.url)));
    expect(new Set(limits?.runs).size).toBeGreaterThanOrEqual(BENCH_LIMIT_RUNS);
    // a file from before the field has records of 6 rounds
    expect(limits?.rounds ?? 6).toBeGreaterThanOrEqual(BENCH_ROUNDS);
    const cap = limits!.noiseCap;
    expect(cap.limit).toBeCloseTo(cap.worst + cap.spread, 3);
    expect(cap.worst).toBe(Math.max(...cap.values));
  });
});

describe("the runs that give the noise cap", () => {
  const short = { ...recordOf("y", 1), rounds: 6 };
  const list = [1, 2, 3, 4, 5, 6].map((databaseId) => ({ databaseId, headBranch: databaseId === 2 ? "a-branch" : "main" }));
  const records = new Map<string, readonly BenchRecord[] | Error>([["1", [recordOf("x", 1), recordOf("x", 1, true, undefined, 2)]], ["2", [recordOf("x", 1)]], ["3", [recordOf("x", 1), short]], ["4", []], ["5", new Error("not JSON")]]);

  it("are the runs on main with 12 rounds in each bench job, and each other run has its reason", () => {
    expect(benchRunReads(list, records)).toEqual([
      { run: "1", jobs: 2, rounds: BENCH_ROUNDS },
      { run: "2", jobs: 1, rounds: BENCH_ROUNDS, reason: "a run on the branch a-branch" },
      { run: "3", jobs: 2, rounds: 6, reason: "a bench job of 6 rounds" },
      { run: "4", jobs: 0, rounds: 0, reason: "no bench record" },
      { run: "5", jobs: 0, rounds: 0, unread: true, reason: "its records have a fault: not JSON" },
      { run: "6", jobs: 0, rounds: 0, unread: true, reason: "its records are not in the folder" },
    ]);
  });

  it("tell how many runs are missing and the command that comes next", () => {
    const few = benchRunsSummaryOf(benchRunReads(list.slice(0, 4), records));
    expect(few).toContain(`1 of 4 runs count, and the limits need ${BENCH_LIMIT_RUNS}. Missing: 4.`);
    expect(few).toContain("gh workflow run lab.yml -R metrograph-labs/capacity --ref main -f bench=only");
    const enough = Array.from({ length: BENCH_LIMIT_RUNS }, (_, index) => ({ run: String(index), jobs: 14, rounds: BENCH_ROUNDS }));
    expect(benchRunsSummaryOf(enough)).toContain("gh workflow run bench-limits.yml -R metrograph-labs/capacity -f runs='0 1 2 3 4'");
  });

  it("ask for the records of a run that the query did not read, before they ask for a new bench", () => {
    const text = benchRunsSummaryOf(benchRunReads(list, records));
    expect(text).toContain("Not read: 2 runs.");
    expect(text).toContain('for run in 5 6; do mkdir -p "records/$run"; gh run download "$run"');
    expect(text).not.toContain("bench=only");
  });

  it("come from the commands runs and limits, which read the artifacts of each run", { timeout: 60_000 }, () => {
    folder = mkdtempSync(join(tmpdir(), "bench-runs-"));
    const runs = join(folder, "runs");
    const ids = Array.from({ length: BENCH_LIMIT_RUNS }, (_, index) => 101 + index);
    for (const id of ids) {
      for (const [name, slot] of [["bench-0-1", 1], ["bench-1-1", 2], ["bench-1-2", 2]] as const) {
        mkdirSync(join(runs, String(id), name), { recursive: true });
        writeFileSync(join(runs, String(id), name, BENCH_RECORD), JSON.stringify(recordOf("x", 1, true, undefined, slot)));
      }
    }
    const listed = join(folder, "list.json");
    const out = join(folder, "limits.json");
    writeFileSync(listed, JSON.stringify(ids.map((databaseId) => ({ databaseId, headBranch: "main" }))));
    const command = fileURLToPath(new URL("./bench-scale.main.ts", import.meta.url));
    const start = (...args: readonly string[]) => spawnSync(process.execPath, [command, ...args], { encoding: "utf8" });
    const read = start("runs", "--list", listed, "--runs", runs);
    expect([read.status, read.stderr]).toEqual([0, ""]);
    expect(read.stdout).toContain("101: counts, 2 jobs of 12 rounds or more.");
    const limited = start("limits", "--runs", runs, "--out", out);
    expect([limited.status, limited.stderr]).toEqual([0, ""]);
    // the second try of a job replaces its first try
    expect(readBenchLimits(out)).toMatchObject({ runs: ids.map(String), jobs: 2 * BENCH_LIMIT_RUNS });
    // one bad file is the reason of its run, and the other runs still count
    mkdirSync(join(runs, "99"));
    mkdirSync(join(runs, "100", "bench-0-1"), { recursive: true });
    writeFileSync(join(runs, "100", "bench-0-1", BENCH_RECORD), "{");
    writeFileSync(listed, JSON.stringify([99, 100, ...ids].map((databaseId) => ({ databaseId, headBranch: "main" }))));
    const faulty = start("runs", "--list", listed, "--runs", runs);
    expect([faulty.status, faulty.stderr]).toEqual([0, ""]);
    // the folder of a run with no bench artifact is empty
    expect(faulty.stdout).toContain("99: does not count, no bench record.");
    expect(faulty.stdout).toContain("100: does not count, its records have a fault: ");
    expect(faulty.stdout).toContain(`${ids.length} of ${ids.length + 2} runs count`);
    expect(start("limits", "--runs", runs, "--out", out).status).toBe(1);
    expect(start("runs", "--runs", runs)).toMatchObject({ status: 1, stderr: expect.stringContaining("The command needs --list and --runs.") });
  });
});

describe("readBenchRecords", () => {
  it("reads each record in the subfolders, and refuses a file of another format", () => {
    folder = mkdtempSync(join(tmpdir(), "bench-records-"));
    for (const [name, record] of [["bench-0-1", recordOf("x", 0.5)], ["bench-1-1", recordOf("y", 0.5)]] as const) {
      mkdirSync(join(folder, name));
      writeFileSync(join(folder, name, BENCH_RECORD), JSON.stringify(record));
    }
    expect(readBenchRecords(folder).map((each) => each.case)).toEqual(["x", "y"]);
    writeFileSync(join(folder, "bench-0-1", BENCH_RECORD), JSON.stringify({ format: "other" }));
    expect(() => readBenchRecords(folder)).toThrow(/not a bench record/);
  });

  it("reads the records of the first attempt after a rerun of only the last job, with the option latest", () => {
    folder = mkdtempSync(join(tmpdir(), "bench-records-"));
    for (const [name, record] of [["bench-0-1", recordOf("x", 0.5)], ["bench-1-1", recordOf("y", 0.5)], ["bench-1-2", recordOf("z", 0.5)]] as const) {
      mkdirSync(join(folder, name));
      writeFileSync(join(folder, name, BENCH_RECORD), JSON.stringify(record));
    }
    expect(readBenchRecords(folder, { latest: true }).map((each) => each.case)).toEqual(["x", "z"]);
  });
});

describe("latestAttempts", () => {
  it("keeps the highest attempt of each artifact stem, on each separator, and each path with no artifact folder", () => {
    const paths = ["bench-0-1/bench.json", "bench-1-1\\bench.json", "bench-1-3\\bench.json", "bench-1-2/bench.json", "bench-again-1-2/bench.json", "top.json", "plain/bench.json"];
    expect(latestAttempts(paths)).toEqual(["bench-0-1/bench.json", "bench-1-3\\bench.json", "bench-again-1-2/bench.json", "top.json", "plain/bench.json"]);
    // a stem with ten attempts compares them as numbers
    expect(latestAttempts(["lab-gate-1-9/t.json", "lab-gate-1-10/t.json"])).toEqual(["lab-gate-1-10/t.json"]);
  });
});

describe("the read of an A/A proof", () => {
  const equal = { base: "a".repeat(40), head: "a".repeat(40) };
  /** This function gives the records of one case, one for each slot. */
  const slotsOf = (factor: number, commits: { base: string; head: string }): BenchRecord[] =>
    Array.from({ length: BENCH_SLOTS }, (_, index) => recordOf("x", factor, true, commits, index + 1));

  it("passes when the two arms of one commit have the same time", () => {
    const { read, commits } = benchGate(slotsOf(1, equal), ["x"]);
    expect([read.gate.outcome, read.bothWays]).toEqual(["pass", true]);
    expect(benchSummaryOf(read, commits)).toContain("this run is an A/A proof");
  });

  it("fails for a head that is 12 % faster, and for a head that is 12 % slower", () => {
    const fast = benchGate(slotsOf(1 / 1.12, equal), ["x"]).read;
    expect([fast.gate.outcome, fast.cases[0]?.outcome]).toEqual(["block", "beyond"]);
    expect(fast.cases[0]?.reason).toMatch(/^The base against the head: /u);
    const slow = benchGate(slotsOf(1.12, equal), ["x"]).read;
    expect([slow.gate.outcome, slow.cases[0]?.outcome]).toEqual(["block", "beyond"]);
    expect(slow.cases[0]?.reason).not.toMatch(/^The base against the head: /u);
  });

  it("does not change the gate of two different commits: a faster head passes", () => {
    const { read, commits } = benchGate(slotsOf(1 / 1.12, { base: "a".repeat(40), head: "b".repeat(40) }), ["x"]);
    expect([read.gate.outcome, read.bothWays]).toEqual(["pass", undefined]);
    expect(benchSummaryOf(read, commits)).not.toContain("A/A proof");
  });
});
