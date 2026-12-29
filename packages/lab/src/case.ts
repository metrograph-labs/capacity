import { SLUG, demandProblems, instanceProblems, type Amounts, type Demand, type Instance, type Problem } from "@mark1russell7/capacity";
import { connectionsProblems, type LoadConnections } from "@mark1russell7/harness";
import { isRecord } from "@mark1russell7/optional/read";
import { convertible, isQuantity, kindOf, valueIn, type Quantity } from "@mark1russell7/quantity";
import type { ScheduleOptions } from "@mark1russell7/rigor-chaos";
import { FIELDS, LIMITS, UNITS, type Field, type RequestClass } from "./subject/class.ts";
import { DOCUMENTS_BARE, DOCUMENTS_HTTP, DOCUMENTS_MCP, DOCUMENTS_WEBSOCKET, NODE_HTTP, NODE_HTTP2, NODE_HTTP_GC, NODE_HTTP_PARTS, NODE_HTTP_RUNS, NODE_HTTP_SERVICE, NODE_IMAGE_TEXT, NODE_TLS, NODE_WEBSOCKET, nodeSubjectName, nodeVersionOf, type LabSubject } from "./subjects.ts";

/** This text is the format of a case file. */
export const CASE_FORMAT = "capacity-case/1";

/** These subjects are the subjects that a case can name, by their names. */
export const SUBJECTS: Readonly<Record<string, LabSubject>> = Object.fromEntries(
  [NODE_HTTP, NODE_HTTP_GC, NODE_TLS, NODE_HTTP2, NODE_WEBSOCKET, NODE_HTTP_SERVICE, NODE_HTTP_PARTS, NODE_HTTP_RUNS, DOCUMENTS_BARE, DOCUMENTS_HTTP, DOCUMENTS_WEBSOCKET, DOCUMENTS_MCP].map((subject) => [subject.name, subject]),
);

/**
 * This function gives the subject of a case, or undefined for a case with no such subject. A case with an image of Node (`Case.node`) has a
 * subject of `SUBJECTS` on that image. The subject keeps its own name, thus each request has the same bytes on each Node.
 */
export const labSubjectOf = ({ subject, node }: Pick<Case, "subject" | "node">): LabSubject | undefined => {
  if (node === undefined) return Object.hasOwn(SUBJECTS, subject) ? SUBJECTS[subject] : undefined;
  const version = typeof node === "string" ? nodeVersionOf(node) : undefined;
  const base = version === undefined ? undefined : Object.values(SUBJECTS).find((each) => nodeSubjectName(each.name, version) === subject);
  return base === undefined ? undefined : { ...base, image: node };
};

/**
 * This function gives the name of the subject of a case in `SUBJECTS`, on each Node. A case with `Case.node` has a different name in its
 * field `subject`. Thus a check that knows the subjects by their names reads this function.
 */
export const subjectNameOf = (value: Pick<Case, "subject" | "node">): string => labSubjectOf(value)?.name ?? value.subject;

/**
 * These resources are the resources of an instance that the lab limits, with the unit of each. A
 * container has a CPU quota and a memory limit. The lab has no limit for the network.
 */
export const CASE_RESOURCES: Readonly<Record<string, string>> = { cpu: "{core}", memory: "B" };

/**
 * These levels are the levels of a demand that a subject holds, with the unit of each. `heap` is the live heap of the subject.
 * The other levels are the parts of the service runner (`subject/parts.ts`) and the runs of a workflow runner (`subject/runs.ts`). Only a subject that names a level takes it (`LabSubject.levels`).
 */
export const CASE_LEVELS: Readonly<Record<string, string>> = {
  heap: "B",
  loops: "{loop}",
  checks: "{check}",
  period: "ms",
  decisions: "{decision}/{request}",
  retries: "{retry}/{request}",
  open: "{run}",
  starts: "{run}/{request}",
  steps: "{step}/{run}",
};

/** This unit is the unit of the rate of a class: the driver sends requests. */
export const CASE_RATE = "{request}/s";

/** This number is the most runs that a case can count. */
export const MAX_RUNS = 20;

/** This time is the longest schedule of one run. */
export const MAX_DURATION: Quantity = { value: 600, unit: "s" };

/**
 * This count is the most planned arrivals of a case: of each run and of its warm-up run together.
 * A cell of a case has no prober (`cellOf`). Its raw result keeps approximately 160 bytes for each arrival: a line for the
 * send, a line for the reply, and the times of the harness. Thus 600000 arrivals are approximately 100 MB, below the 512 MiB
 * of one JSON text in Node. A test measures the bytes of these lines. It starts no cell.
 */
export const MAX_ARRIVALS = 600_000;

/**
 * A case is one measurement as data: a subject, the resources of its container, and the demand that
 * the driver sends to it. A case file is this record as JSON.
 *
 * The demand is a demand of `@mark1russell7/capacity`. Each class is one stream of the driver, at
 * the rate of the class. The variables of its request are the fields of a request class (`body`,
 * `alloc`, `work`, `wait` and `reply`). A field that the request does not name is 0.
 */
export interface Case {
  readonly format: typeof CASE_FORMAT;
  readonly id: string;
  readonly title: string;
  /** This name is the name of a subject of `SUBJECTS`. With the field `node`, it is the name of the subject on that Node (`nodeSubjectName`). */
  readonly subject: string;
  /**
   * This image is the image of Node of the subject, with its digest. A dispatch gives it to each case of its plans
   * (`withNode`). The driver keeps its own Node. With no value, the subject has the image of `SUBJECTS`.
   */
  readonly node?: string;
  /** This instance gives the CPU and the memory of the container of the subject. */
  readonly instance: Instance;
  readonly demand: Demand;
  /** This time is the time of the schedule of each run. For an idle case, it is the hold of each run. */
  readonly duration: Quantity;
  /** These options select the arrivals of each stream: in equal steps, or a Poisson process with a seed. */
  readonly arrivals: ScheduleOptions;
  /**
   * These connections carry the arrivals of each stream. They are a pipeline on one connection, a pool of
   * `size` connections, or a new connection for each arrival. Each connection of a pool has one request in flight.
   * With no value, each stream is a pipeline on one connection.
   */
  readonly connections?: LoadConnections;
  /** This count is the runs that the record counts. One warm-up run comes before them. */
  readonly runs: number;
  /**
   * This time is an added CPU time that the subject spends on each request, in a unit that converts to "us". It makes a
   * slower subject, for example to prove that a gate of the laws blocks a slower subject. It is not a condition of a law,
   * because the laws compare the subject. With no value, the subject adds no time.
   */
  readonly cost?: Quantity;
  /**
   * This flag makes an idle case. Each run of an idle case holds the open connections and sends no request for its
   * duration. Each class has the rate 0 and keeps its request. The run gives the base of each total measure (`idleBaseOf`).
   * With no value, the case is a case of load.
   */
  readonly idle?: boolean;
}

/**
 * This time is the shortest hold of an idle case. At the reading period of a cell, 250 ms, it gives 40 readings of
 * the series of the resources.
 */
export const IDLE_MIN_HOLD: Quantity = { value: 10, unit: "s" };

/** This function gives the connections of a case. A case with no value has a pipeline on one connection. */
export const connectionsOf = (value: Pick<Case, "connections">): LoadConnections => value.connections ?? { mode: "pipeline" };

/** This function gives true for an idle case (`Case.idle`). */
export const isIdleCase = (value: Case): boolean => value.idle === true;

/** A case problem code names the part of a case that is not correct. */
export type CaseProblemCode =
  | "shape"
  | "format"
  | "id"
  | "subject"
  | "node"
  | "instance"
  | "demand"
  | "request"
  | "level"
  | "duration"
  | "arrivals"
  | "connections"
  | "runs"
  | "cost"
  | "idle"
  | "load";

/** A case problem tells what is not correct, and where: `path` is the path of the field in the case. */
export type CaseProblem = Problem<CaseProblemCode>;

const problem = (code: CaseProblemCode, path: string, message: string): CaseProblem => ({ code, path, message });

const isField = (name: string): name is Field => (FIELDS as readonly string[]).includes(name);

/**
 * This function gives an amount as a whole number in a unit, or undefined. The factor of a
 * conversion is a binary float, thus a value within one part in 10^9 of a whole number is that number.
 */
const wholeIn = (amount: Quantity, unit: string): number | undefined => {
  const value = valueIn(amount, unit);
  const whole = Math.round(value);
  return Math.abs(value - whole) <= 1e-9 * Math.max(1, Math.abs(value)) ? whole : undefined;
};

/** This function gives the problems of the request of one class: each variable must be a field of a request class. */
const requestProblems = (request: Amounts, path: string): readonly CaseProblem[] =>
  Object.entries(request).flatMap(([name, amount]) => {
    const at = `${path}.${name}`;
    if (!isField(name)) return [problem("request", at, `The lab has no variable "${name}". The variables of a request are ${FIELDS.join(", ")}.`)];
    const unit = UNITS[name];
    if (!isQuantity(amount) || !convertible(amount.unit, unit)) return [problem("request", at, `"${name}" is not an amount in a unit that converts to "${unit}".`)];
    const value = wholeIn(amount, unit);
    if (value === undefined || value < 0 || value > LIMITS[name]) {
      return [problem("request", at, `"${name}" is ${valueIn(amount, unit)} ${unit}. It must be a whole number of ${unit} from 0 to ${LIMITS[name]}.`)];
    }
    return [];
  });

/** This function gives the problems of the instance of a case: a CPU and a memory, and no other resource. */
const resourceProblems = (instance: Instance): readonly CaseProblem[] => {
  const found = instanceProblems(instance).map((each) => problem("instance", `instance.${each.path}`, each.message));
  if (found.length > 0) return found;
  const missing = Object.keys(CASE_RESOURCES)
    .filter((name) => !Object.hasOwn(instance.resources, name))
    .map((name) => problem("instance", `instance.resources.${name}`, `The instance has no "${name}". A case gives the ${name} of its container.`));
  const extra = Object.keys(instance.resources)
    .filter((name) => !Object.hasOwn(CASE_RESOURCES, name))
    .map((name) => problem("instance", `instance.resources.${name}`, `The lab cannot limit "${name}". It limits ${Object.keys(CASE_RESOURCES).join(" and ")}.`));
  return [...missing, ...extra];
};

/**
 * This function gives the problems of the demand of a case: a demand with a class. Each class of a case of load has a
 * rate above 0. Each class of an idle case (`idle`) has the rate 0.
 */
const caseDemandProblems = (demand: Demand, idle: boolean): readonly CaseProblem[] => {
  const found = demandProblems(demand).map((each) => problem("demand", `demand.${each.path}`, each.message));
  if (found.length > 0) return found;
  const problems: CaseProblem[] = [];
  if (demand.classes.length === 0) problems.push(problem("demand", "demand.classes", "The demand has no class. A case sends one class or more."));
  demand.classes.forEach((entry, index) => {
    const path = `demand.classes[${index}]`;
    if (!convertible(entry.rate.unit, CASE_RATE)) {
      problems.push(problem("demand", `${path}.rate`, `The rate of the class "${entry.id}" does not convert to "${CASE_RATE}".`));
    } else if (idle && entry.rate.value !== 0) {
      problems.push(problem("demand", `${path}.rate`, `The rate of the class "${entry.id}" is not 0. An idle case sends no request.`));
    } else if (!idle && !(entry.rate.value > 0)) {
      problems.push(problem("demand", `${path}.rate`, `The rate of the class "${entry.id}" is not above 0.`));
    }
    problems.push(...requestProblems(entry.request, `${path}.request`));
  });
  for (const [name, amount] of Object.entries(demand.levels)) {
    const at = `demand.levels.${name}`;
    const unit = Object.hasOwn(CASE_LEVELS, name) ? CASE_LEVELS[name] : undefined;
    if (unit === undefined) {
      problems.push(problem("level", at, `A subject cannot hold the level "${name}". It holds ${Object.keys(CASE_LEVELS).join(", ")}.`));
    } else if (!convertible(amount.unit, unit) || (wholeIn(amount, unit) ?? -1) < 0) {
      problems.push(problem("level", at, `The level "${name}" is not a whole number of ${unit}, 0 or more.`));
    }
  }
  return problems;
};

/** This function gives the problems of the arrivals of a case. */
const arrivalProblems = (arrivals: ScheduleOptions): readonly CaseProblem[] => {
  if (!isRecord(arrivals)) return [problem("arrivals", "arrivals", 'The arrivals are not a record, for example { "arrivals": "uniform" }.')];
  if (arrivals.arrivals === "uniform") return [];
  if (arrivals.arrivals !== "poisson") return [problem("arrivals", "arrivals.arrivals", 'The arrivals are not "uniform" or "poisson".')];
  const { seed } = arrivals;
  return (typeof seed === "string" && seed.length > 0) || (typeof seed === "number" && Number.isInteger(seed))
    ? []
    : [problem("arrivals", "arrivals.seed", "The Poisson arrivals have no seed: a text or a whole number.")];
};

/**
 * This function gives the problems of the flag `idle` of a case. The flag is true or false. An idle case holds for
 * `IDLE_MIN_HOLD` or more, and it has no cost, because it sends no request. The demand check gives the rate 0 of each class.
 */
const idleProblems = (value: Case): readonly CaseProblem[] => {
  if (value.idle !== undefined && typeof value.idle !== "boolean") return [problem("idle", "idle", "The flag idle is not true or false.")];
  if (!isIdleCase(value)) return [];
  const problems: CaseProblem[] = [];
  const { duration } = value;
  if (isQuantity(duration) && kindOf(duration.unit) === "time" && valueIn(duration, "s") < valueIn(IDLE_MIN_HOLD, "s")) {
    problems.push(problem("idle", "duration", `The hold of the idle case is ${valueIn(duration, "s")} s. An idle case holds for ${IDLE_MIN_HOLD.value} ${IDLE_MIN_HOLD.unit} or more.`));
  }
  if (value.cost !== undefined) problems.push(problem("idle", "cost", "An idle case has no cost. It sends no request."));
  return problems;
};

/**
 * This function gives the problems of a case of a subject with a wire (`LabSubject.wire`). A call of the document service has
 * a body or a reply, and no other work. Its driver has one call in flight on each connection, thus the case needs a pool.
 */
const wireProblems = (value: Case): readonly CaseProblem[] => {
  if (labSubjectOf(value)?.wire === undefined) return [];
  const problems = value.demand.classes.flatMap((entry, index) => {
    const at = `demand.classes[${index}].request`;
    const { alloc, work, wait, body, reply } = requestClassOf(entry.request);
    if (alloc > 0 || work > 0 || wait > 0) return [problem("request", at, `The subject "${value.subject}" has only the variables body and reply.`)];
    return body > 0 && reply > 0 ? [problem("request", at, `A call of the subject "${value.subject}" has a body or a reply, not both.`)] : [];
  });
  return connectionsOf(value).mode === "pool" ? problems : [...problems, problem("connections", "connections", `The subject "${value.subject}" needs a pool of connections.`)];
};

/**
 * This function gives the problem of a case of a protocol subject (`LabSubject.protocol`) with a pipeline. Its driver has one
 * request in flight on each connection, thus the case needs a pool or a new connection for each request.
 */
const protocolProblems = (value: Case): readonly CaseProblem[] =>
  labSubjectOf(value)?.protocol !== undefined && connectionsOf(value).mode === "pipeline"
    ? [problem("connections", "connections", `The subject "${value.subject}" needs a pool of connections or fresh connections.`)]
    : [];

/**
 * This function gives the problems of the levels of a case for its subject. A subject takes the level `heap` and the levels
 * that it names. A case with loops, checks or open runs needs a `period` above 0, because the period is the time between two
 * rounds. A case with runs needs `steps` above 0.
 */
const levelProblems = (value: Case): readonly CaseProblem[] => {
  const taken = ["heap", ...(labSubjectOf(value)?.levels ?? [])];
  const problems = Object.keys(value.demand.levels)
    .filter((name) => !taken.includes(name))
    .map((name) => problem("level", `demand.levels.${name}`, `The subject "${value.subject}" does not take the level "${name}". It takes ${taken.join(", ")}.`));
  if (problems.length > 0) return problems;
  const some = (...names: readonly string[]): boolean => names.some((name) => caseLevel(value, name) > 0);
  return [
    ...(some("loops", "checks", "open") && !some("period") ? [problem("level", "demand.levels.period", "The case has loops, checks or open runs, and no period above 0.")] : []),
    ...(some("open", "starts") && !some("steps") ? [problem("level", "demand.levels.steps", "The case has runs, and no steps above 0.")] : []),
  ];
};

/**
 * This function examines a case and gives each problem that it finds. A case with no problem gives
 * an empty list.
 *
 * It examines the format, the id, the title and the subject. It examines the instance and the
 * demand with `instanceProblems` and `demandProblems` of `@mark1russell7/capacity`. Then it
 * examines what the lab can do: the resources that it limits, the request variables and the levels.
 * A subject refuses a level that it does not take (`levelProblems`).
 * It examines the connections with `connectionsProblems` of `@mark1russell7/harness`. The cost must be a whole number
 * of us, up to the limit of the field `work`. A case of the document service has a pool and small calls (`wireProblems`). A case of a protocol subject has no pipeline (`protocolProblems`).
 * A case with no other problem must plan `MAX_ARRIVALS` or fewer (`arrivalsOf`).
 *
 * Each class of a case of load has a rate above 0. An idle case (`Case.idle`) has the rate 0 in each class, no cost and a
 * hold of `IDLE_MIN_HOLD` or more.
 */
export const caseProblems = (value: Case): readonly CaseProblem[] => {
  if (!isRecord(value)) return [problem("shape", "", "The case is not a record.")];
  const problems: CaseProblem[] = [];
  if (value.format !== CASE_FORMAT) problems.push(problem("format", "format", `The format is not "${CASE_FORMAT}".`));
  if (typeof value.id !== "string" || !SLUG.test(value.id)) {
    problems.push(problem("id", "id", 'The id is not lower-case words joined by ".", "-" or "/".'));
  }
  if (typeof value.title !== "string" || value.title.trim() === "") problems.push(problem("id", "title", "The case has no title."));
  if (value.node !== undefined && (typeof value.node !== "string" || nodeVersionOf(value.node) === undefined)) {
    problems.push(problem("node", "node", `The image is not ${NODE_IMAGE_TEXT}.`));
  } else if (typeof value.subject !== "string" || labSubjectOf(value) === undefined) {
    const names = `${Object.keys(SUBJECTS).join(", ")}${value.node === undefined ? "" : `, each with the end -node<major> of its image ${value.node}`}`;
    problems.push(problem("subject", "subject", `The subject is not one of ${names}.`));
  }
  problems.push(
    ...(isRecord(value.instance) && isRecord(value.instance.resources)
      ? resourceProblems(value.instance)
      : [problem("shape", "instance", "The instance is not a record with resources.")]),
  );
  problems.push(
    ...(isRecord(value.demand) && Array.isArray(value.demand.classes) && isRecord(value.demand.levels)
      ? caseDemandProblems(value.demand, isIdleCase(value))
      : [problem("shape", "demand", "The demand is not a record with classes and levels.")]),
  );
  const { duration } = value;
  if (!isQuantity(duration) || kindOf(duration.unit) !== "time" || !(duration.value > 0) || valueIn(duration, "s") > valueIn(MAX_DURATION, "s")) {
    problems.push(problem("duration", "duration", `The duration is not a time above 0 and up to ${MAX_DURATION.value} ${MAX_DURATION.unit}.`));
  }
  problems.push(...arrivalProblems(value.arrivals));
  if (value.connections !== undefined) {
    const found = isRecord(value.connections) ? connectionsProblems(value.connections) : ["the connections are not a record"];
    problems.push(...found.map((each) => problem("connections", "connections", `The connections are not correct: ${each}.`)));
  }
  if (!Number.isInteger(value.runs) || value.runs < 1 || value.runs > MAX_RUNS) {
    problems.push(problem("runs", "runs", `The count of runs is not a whole number from 1 to ${MAX_RUNS}.`));
  }
  if (value.cost !== undefined) {
    const us = isQuantity(value.cost) && convertible(value.cost.unit, "us") ? wholeIn(value.cost, "us") : undefined;
    if (us === undefined || us < 0 || us > LIMITS.work) {
      problems.push(problem("cost", "cost", `The cost is not a whole number of us from 0 to ${LIMITS.work}.`));
    }
  }
  problems.push(...idleProblems(value));
  if (problems.length === 0) problems.push(...levelProblems(value), ...wireProblems(value), ...protocolProblems(value));
  if (problems.length === 0 && (value.runs + 1) * arrivalsOf(value) > MAX_ARRIVALS) {
    const all = (value.runs + 1) * arrivalsOf(value);
    problems.push(problem("load", "demand", `The case plans ${all} arrivals in its ${value.runs + 1} runs, with the warm-up run. A case plans at most ${MAX_ARRIVALS}.`));
  }
  return problems;
};

/**
 * This function gives the planned arrivals of one run of a case: the rate of each class times the
 * duration, rounded to a whole number. With Poisson arrivals, it is the mean count of a run.
 */
export const arrivalsOf = (value: Case): number =>
  Math.round(value.demand.classes.reduce((sum, entry) => sum + valueIn(entry.rate, CASE_RATE) * valueIn(value.duration, "s"), 0));

/**
 * This function gives the request class of the request of one class of a case. Each field is the
 * amount of its variable, in the unit of the field. A field that the request does not name is 0.
 * The function throws a `RangeError` for a request with a problem.
 */
export const requestClassOf = (request: Amounts): RequestClass => {
  const problems = requestProblems(request, "request");
  if (problems.length > 0) throw new RangeError(problems.map((each) => each.message).join(" "));
  const fields = FIELDS.map((field): [Field, number] => {
    const amount = request[field];
    return [field, amount === undefined ? 0 : (wholeIn(amount, UNITS[field]) ?? 0)];
  });
  return Object.fromEntries(fields) as Record<Field, number> as RequestClass;
};

/** This function gives the added CPU time of the subject for each request of a case, in us (`Case.cost`). With no cost, it is 0. */
export const caseCost = (value: Case): number => (value.cost === undefined ? 0 : (wholeIn(value.cost, "us") ?? 0));

/** This function gives a level of a case in the unit of the level of `CASE_LEVELS`, or 0 when the demand does not hold it. */
export const caseLevel = (value: Case, name: string): number => {
  const amount = value.demand.levels[name];
  const unit = Object.hasOwn(CASE_LEVELS, name) ? CASE_LEVELS[name] : undefined;
  return amount === undefined || unit === undefined ? 0 : (wholeIn(amount, unit) ?? 0);
};

/** This function gives the pair and the side of a case id `<pair>/<side>`. An id with no `/` has no pair. */
export const sideOf = (id: string): { readonly pair: string; readonly side: string } => {
  const cut = id.lastIndexOf("/");
  return { pair: cut < 0 ? "" : id.slice(0, cut), side: id.slice(cut + 1) };
};
