import { median } from "@mark1russell7/rigor-statistics";
import { sideOf, subjectNameOf } from "./case.ts";
import { RATE_MEASURES, rateCheck } from "./rate.ts";
import { caseValue, measured } from "./reads.ts";
import type { CaseRecord, LoadMeasure, LoopMeasure, RunMeasure } from "./record.ts";
import { DOCUMENTS_BARE, DOCUMENTS_HTTP, DOCUMENTS_MCP, DOCUMENTS_WEBSOCKET, NODE_HTTP, NODE_HTTP_SERVICE } from "./subjects.ts";
import type { Check, CheckProblem } from "./verdict.ts";

/** These are the two sides of a pair of the plan `overhead`: the last part of the id of each case, and its subject. */
export const OVERHEAD_SIDES: { readonly bare: string; readonly service: string } = {
  bare: NODE_HTTP.name,
  service: NODE_HTTP_SERVICE.name,
};

/** An overhead measure is the name of a measure that the checks of the overhead compare in each pair. */
export type OverheadMeasure =
  | Extract<RunMeasure | LoadMeasure, "cpu.request" | "memory" | "memory.high" | "network.rx.request" | "network.tx.request" | "latency.p50" | "latency.p90" | "latency.p99">
  | LoopMeasure;

/**
 * These measures are the measures of an overhead: of the service runner, or of the procedures host. They are the CPU time, the memory, the bytes and the latency
 * of a request. They are also the lag and the busy part of the event loop.
 */
export const OVERHEAD_MEASURES: readonly OverheadMeasure[] = [
  "cpu.request",
  "memory",
  "memory.high",
  "network.rx.request",
  "network.tx.request",
  "latency.p50",
  "latency.p90",
  "latency.p99",
  "loop.lag.mean",
  "loop.lag.max",
  "loop.busy",
];

/** This function gives the load of a case: the case with no id, no title and no subject. The cases of a pair have one load. */
const loadOf = (record: CaseRecord): string => JSON.stringify({ ...record.case, id: undefined, title: undefined, subject: undefined });

/** The options of a check of sides: the subject of each side, and the names of its values. */
interface SidesOptions {
  /** This record gives the subject of each side. One side is `bare`, the base of each other side. */
  readonly sides: Readonly<Record<string, string>>;
  /** This function gives the name of the value of a measure of a side in one pair. */
  readonly one: (pair: string, side: string, measure: OverheadMeasure) => string;
  /** This function gives the name of the median of a measure of a side over the pairs. */
  readonly all: (side: string, measure: OverheadMeasure) => string;
}

/** This name is the side of the base in each pair of a check of sides. */
const BASE_SIDE = "bare";

/**
 * This function gives the check of a plan with sides. Each pair of the plan sends one load to the subject of each side, on one
 * runner. A pair is the cases `<pair>/<side>`. The overhead of a side is its value less the value of the side `bare`.
 *
 * The check gives each value and each problem of the check `rate`. A case with no partner, another subject or another load
 * is a problem.
 */
const sidesCheck = ({ sides, one, all }: SidesOptions): Check => {
  const others = Object.keys(sides).filter((side) => side !== BASE_SIDE);
  return (records) => {
    const rate = rateCheck(records);
    const values: Record<string, number> = { ...rate.values };
    const problems: CheckProblem[] = [...rate.problems];
    const byId = new Map(records.map((record) => [record.case.id, record]));
    const names = new Set<string>();
    for (const record of records) {
      const id = record.case.id;
      const { pair, side } = sideOf(id);
      if (!Object.hasOwn(sides, side)) {
        problems.push({ code: "record", path: id, message: `The case ${id} is not a side of a pair. The id of a side ends with ${Object.keys(sides).map((name) => `/${name}`).join(" or ")}.` });
        continue;
      }
      const subject = sides[side];
      if (subjectNameOf(record.case) !== subject) {
        problems.push({ code: "record", path: id, message: `The case ${id} has the subject ${record.case.subject}. The ${side} side of a pair has the subject ${subject}.` });
      }
      names.add(pair);
    }

    const pairs: { readonly name: string; readonly side: string; readonly bare: CaseRecord; readonly other: CaseRecord }[] = [];
    for (const name of names) {
      const absent = Object.keys(sides).filter((side) => !byId.has(`${name}/${side}`));
      for (const side of absent) problems.push({ code: "record", path: name, message: `The pair ${name} has no record of the case ${name}/${side}.` });
      const bare = byId.get(`${name}/${BASE_SIDE}`);
      for (const side of others) {
        const other = byId.get(`${name}/${side}`);
        if (bare === undefined || other === undefined) continue;
        if (loadOf(bare) !== loadOf(other)) {
          problems.push({ code: "record", path: name, message: `The cases ${bare.case.id} and ${other.case.id} have different loads. Thus their difference is not the cost of the side ${side}.` });
        } else pairs.push({ name, side, bare, other });
      }
    }

    // the check rate gives the problem of each measure of RATE_MEASURES
    for (const measure of OVERHEAD_MEASURES.filter((each) => !(RATE_MEASURES as readonly string[]).includes(each))) {
      const read = new Set(pairs.flatMap(({ bare, other }) => (measured(bare, measure) && measured(other, measure) ? [bare, other] : [])));
      for (const record of read) {
        const value = caseValue(record, measure);
        if (typeof value !== "number") problems.push(value);
      }
    }
    for (const side of others) {
      const own = pairs.filter((pair) => pair.side === side);
      for (const measure of OVERHEAD_MEASURES) {
        const overheads: number[] = [];
        for (const { name, bare, other } of own) {
          if (!measured(bare, measure) || !measured(other, measure)) continue;
          const low = caseValue(bare, measure);
          const high = caseValue(other, measure);
          if (typeof low !== "number" || typeof high !== "number") continue;
          values[one(name, side, measure)] = high - low;
          overheads.push(high - low);
        }
        if (overheads.length > 0 && overheads.length === own.length) values[all(side, measure)] = median(overheads);
      }
    }
    return { values, problems };
  };
};

/**
 * This check is the check of the plan `overhead`. Each pair of the plan sends one load to the bare subject and
 * to the service subject, on one runner. Thus the difference of a pair is the cost of the service runner at that load.
 *
 * - The check gives each value and each problem of the check `rate`. Thus each run must answer each request,
 *   and its driver must have a lag of `RATE_LAG_LIMIT` or less.
 * - A pair is the cases `<pair>/bare` and `<pair>/service`, with the subjects of `OVERHEAD_SIDES` and one load.
 *   A case with no partner, another subject or another load is a problem.
 * - `<pair>.<measure>` is the overhead at the load of the pair: the median of the case service less the median of the case bare.
 * - `<measure>.overhead` is the median of the overheads of the pairs, for each measure of `OVERHEAD_MEASURES`.
 */
export const overheadCheck: Check = sidesCheck({ sides: OVERHEAD_SIDES, one: (pair, _side, measure) => `${pair}.${measure}`, all: (_side, measure) => `${measure}.overhead` });

/** These are the four sides of a pair of the plan `overhead-host`: the bare handler, and the procedures host on each wire. */
export const HOST_SIDES: { readonly bare: string; readonly http: string; readonly websocket: string; readonly mcp: string } = {
  bare: DOCUMENTS_BARE.name,
  http: DOCUMENTS_HTTP.name,
  websocket: DOCUMENTS_WEBSOCKET.name,
  mcp: DOCUMENTS_MCP.name,
};

/**
 * This check is the check of the plan `overhead-host`. Each pair of the plan sends the same calls to the bare handler and to
 * the procedures host over HTTP, WebSocket and MCP. Thus a difference is the cost of the host on that wire.
 *
 * - It has the rules of the check `overhead`, with the four sides of `HOST_SIDES`.
 * - `<pair>/<side>.<measure>.overhead` is the overhead of a side at the load of the pair.
 * - `<side>.<measure>.overhead` is the median of the overheads of the side over the pairs.
 */
export const hostOverheadCheck: Check = sidesCheck({ sides: HOST_SIDES, one: (pair, side, measure) => `${pair}/${side}.${measure}.overhead`, all: (side, measure) => `${side}.${measure}.overhead` });
