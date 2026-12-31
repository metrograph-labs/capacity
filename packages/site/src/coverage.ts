import type { KneeRule } from "@mark1russell7/capacity";

/**
 * The coverage of the goal of capacity: a law for each load variable, each measure, each subject and each CPU model.
 * This module has no browser code and reads no file. The page gives it the law files and the plans of the lab.
 */

/** A subject is one part of the goal: bare Node, the service runner, the procedures host, or one app. It has the subject ids of the lab. */
export interface Subject {
  readonly id: string;
  readonly title: string;
  readonly note: string;
  /** These ids are the subjects of the lab that measure this layer, in the field `subject` of a case or a law. */
  readonly ids: readonly string[];
}

/** This id is the subject of the lab that watches its garbage collector. No other subject of requests gives the GC measures. */
export const GC_SUBJECT = "node-http-gc";

/** These subjects are the layers of the goal, in the order of the page. Each subject id of the lab is in one of them. */
export const SUBJECTS: readonly Subject[] = [
  { id: "node", title: "Bare Node", note: "A Node server with no framework, on HTTP/1.1, TLS, HTTP/2 and WebSocket.", ids: ["node-http", GC_SUBJECT, "node-tls", "node-http2", "node-websocket"] },
  { id: "runner", title: "The service runner", note: "The same server on @mark1russell7/service. A law of this layer is the cost above bare Node.", ids: ["node-http-service", "node-http-parts", "node-http-runs"] },
  {
    id: "host",
    title: "The procedures host",
    note: "A document service on a bare handler and on the procedures host, over HTTP, WebSocket and MCP. A law of this layer is the cost of a typed call above the bare handler.",
    ids: ["documents-bare", "documents-http", "documents-websocket", "documents-mcp"],
  },
  { id: "alerts", title: "alerts", note: "The alerts app, with fakes of its outside services.", ids: ["alerts", "alerts-runtime"] },
  { id: "sink", title: "The OTLP sink", note: "The sink of OpenTelemetry signals, with its store on SQLite.", ids: ["otel-sink"] },
];

/** A row is one load variable of the goal, or a variable of one app. */
export interface Row {
  readonly id: string;
  readonly title: string;
}

/** These rows are the load variables of the goal, in the order of the grid of the lab (`LOAD_GRID`). A test holds the two lists equal. */
export const VARIABLES: readonly Row[] = [
  { id: "rate", title: "The rate of the requests" },
  { id: "body", title: "The bytes of the body of a request" },
  { id: "alloc", title: "The bytes that a request allocates and then drops" },
  { id: "work", title: "The CPU time of a request on the main thread" },
  { id: "wait", title: "The wait of a request with no CPU time" },
  { id: "reply", title: "The bytes of the body of a reply" },
  { id: "concurrency", title: "The connections of the pool, each with one request in flight" },
  { id: "heap", title: "The live heap that the subject holds" },
  { id: "age", title: "The duration of each run" },
];

/** These titles are the titles of the levels of the runner: the parts that a plan of the lab adds. They are not variables of the goal. */
export const PART_TITLES: Readonly<Record<string, string>> = {
  loops: "The count of loops of the process",
  checks: "The count of checks of the service",
  period: "The period of each loop and each check",
  decisions: "The decisions of a limiter for each request",
  retries: "The retries for each request",
  open: "The open runs of the workflow runner",
  starts: "The runs that each request starts",
  steps: "The steps of each run",
};

/** A family is one column of the matrix: the measures of one resource. */
export interface Family {
  readonly id: string;
  readonly short: string;
  readonly title: string;
}

/** These families are the measures of the goal, in the order of the columns. */
export const FAMILIES: readonly Family[] = [
  { id: "cpu", short: "CPU", title: "CPU time" },
  { id: "memory", short: "Mem", title: "Memory" },
  { id: "gc", short: "GC", title: "Garbage collection time" },
  { id: "lag", short: "Lag", title: "Event-loop lag" },
  { id: "network", short: "Net", title: "Network bytes" },
  { id: "latency", short: "Lat", title: "Latency" },
];

/** This family is the start of an app: the time to ready and the other facts of a start that are not a cost. It is not a part of the goal. */
export const START: Family = { id: "start", short: "Start", title: "The start: the time and the memory to ready" };

/**
 * These measures are the measures of the subject that each run of the lab records (`RUN_MEASURES`, the latency
 * quantiles of `LOAD_MEASURES`, `LOOP_MEASURES` and `GC_MEASURES` of the lab). A test holds this list equal to the lists of the lab.
 */
export const RECORD_MEASURES: readonly string[] = [
  "elapsed",
  "cpu",
  "cpu.user",
  "cpu.system",
  "cpu.throttled",
  "cpu.request",
  "memory",
  "memory.peak",
  "memory.high",
  "memory.own",
  "memory.own.high",
  "network.rx",
  "network.tx",
  "network.rx.request",
  "network.tx.request",
  "latency.p50",
  "latency.p90",
  "latency.p99",
  "latency.max",
  "loop.lag.mean",
  "loop.lag.max",
  "loop.busy",
  "gc.share",
  "gc.pause.max",
  "gc.heap.limit",
];

/**
 * These families are the families of the measures of a start record of the lab (`START_MEASURES` of the lab). A test holds
 * the keys equal to the keys of the lab. The family `start` has the times to ready, the reads of the disk and the heap
 * limit of V8. It also has the counts and the times of the writes of a snapshot. The other measures are costs of the app.
 */
export const START_FAMILIES: Readonly<Record<string, string>> = {
  ready: "start",
  readiness: "start",
  firstPass: "start",
  copy: "start",
  ballast: "start",
  close: "start",
  end: "start",
  peak: "memory",
  rss: "memory",
  anon: "memory",
  file: "memory",
  heap: "memory",
  external: "memory",
  live: "memory",
  read: "start",
  faults: "start",
  heapPeak: "memory",
  livePeak: "memory",
  gc: "gc",
  fullGc: "gc",
  watchPeak: "memory",
  watchRss: "memory",
  watchAnon: "memory",
  watchHeap: "memory",
  watchHeapPeak: "memory",
  watchLive: "memory",
  watchGc: "gc",
  watchCpu: "cpu",
  watchCores: "cpu",
  startCpu: "cpu",
  startLongest: "lag",
  startBlocks: "lag",
  watchLongest: "lag",
  watchBlocks: "lag",
  passes: "start",
  limit: "start",
  writes: "start",
  writeLongest: "lag",
  writeStore: "start",
  writeRows: "start",
  writeWall: "start",
  writeCpu: "cpu",
};

/**
 * This function gives the family of a measure id, or undefined for a measure of no family (`elapsed`). The suffix
 * `.overhead` of a law of the service runner does not change the family. `start` gives the start measure of each law name
 * of a start plan, for example `watch-cores` to `watchCores`. Such a law name has the family of its start measure.
 */
export const familyOf = (measure: string, start: Readonly<Record<string, string>> = {}): string | undefined => {
  const id = measure.replace(/\.overhead$/, "");
  const startMeasure = Object.hasOwn(start, id) ? start[id] : undefined;
  if (startMeasure !== undefined) return START_FAMILIES[startMeasure] ?? START.id;
  const head = id.split(".")[0] ?? "";
  if (head === "loop") return "lag";
  return FAMILIES.some((each) => each.id === head) ? head : undefined;
};

/** A law entry is the part of a law file that the matrix reads. `path` finds the whole file. */
export interface LawEntry {
  readonly path: string;
  readonly id: string;
  readonly title: string;
  readonly subject: string;
  readonly variables: readonly string[];
  readonly measure: string;
  readonly unit: string;
  readonly cpu: string;
  /** This id is the class of the law (its condition `class`), or undefined for a law with no class. */
  readonly lawClass: string | undefined;
}

/** A plan entry is the part of a plan of the lab that the matrix reads. It has the subjects of the cases and the variable of the laws. */
export interface PlanEntry {
  readonly id: string;
  readonly title: string;
  readonly subjects: readonly string[];
  /** This id is the variable that the laws of the plan move, or undefined for a plan with no laws. */
  readonly variable: string | undefined;
  /** These ids are the start measures of the plan (its field `startLaws`), by the name of their law. A plan of requests has none. */
  readonly start: Readonly<Record<string, string>>;
  /** This id is the class of the law set of the plan, or undefined for a plan with no law set. */
  readonly lawClass: string | undefined;
  /** These rules are the knee rules of the law set of the plan, by the id of the measure. */
  readonly knees: Readonly<Record<string, KneeRule>>;
  /** These ids are the measures of the law set of the plan. A plan with no law set has none. */
  readonly measures: readonly string[];
  /** These predictions are the predictions of a knee in the law set of the plan, by the id of the measure. */
  readonly predictions: Readonly<Record<string, Prediction>>;
}

/** A prediction is the interval where a person expects the knee of a law, from before the first run of its plan (`KneePrediction` of the lab). */
export interface Prediction {
  readonly low: number;
  readonly high: number;
  readonly why: string;
  /** This text is the unit of the variable of the plan. */
  readonly unit: string;
}

/** The state of a cell: a law, a measure with no law, a plan that waits for its Lab runs, or no plan. */
export type CellState = "law" | "measured" | "waits" | "none";

/** These states are the states of a cell, in the order of the bars of the page. */
export const CELL_STATES: readonly CellState[] = ["law", "measured", "waits", "none"];

/** A cell is one load variable, one family and one subject on one CPU model. */
export interface Cell {
  readonly subject: string;
  readonly row: string;
  readonly family: string;
  readonly state: CellState;
  /** This value is true for a cell of the goal: a variable of `VARIABLES` and a family of `FAMILIES`. */
  readonly goal: boolean;
  readonly laws: readonly LawEntry[];
  /** These plans of the lab measure the cell, or they wait for the runs that measure it. */
  readonly plans: readonly PlanEntry[];
  /** These plans are the plans of the cell with no law on the CPU model. */
  readonly waiting: readonly PlanEntry[];
}

/** The matrix of one subject: its rows, its columns and its cells, row by row. */
export interface SubjectMatrix {
  readonly subject: Subject;
  readonly rows: readonly Row[];
  readonly families: readonly Family[];
  readonly cells: readonly (readonly Cell[])[];
}

/** This rule finds the end of a subject id on another Node of the lab, for example `node-http-node26` (`nodeSubjectName` of the lab). */
const NODE_END = /-node(\d+)$/;

/** This function gives the subject id with no end of another Node. */
const plainId = (id: string): string => id.replace(NODE_END, "");

/** This function gives the layer `subject` on another Node. Its cells are not a part of the goal. */
const onNode = (subject: Subject, major: string): Subject => ({
  id: `${subject.id}-node${major}`,
  title: `${subject.title}, on Node ${major}`,
  note: `The laws of this layer on Node ${major}. They are not a part of the goal.`,
  ids: subject.ids.map((id) => `${id}-node${major}`),
});

/**
 * This function gives the subject of a subject id of the lab, and throws a `RangeError` for an id of no subject. An id on another
 * Node gives its layer on that Node.
 */
export const subjectOf = (id: string): Subject => {
  const found = SUBJECTS.find((each) => each.ids.includes(plainId(id)));
  if (found === undefined) throw new RangeError(`The subject id "${id}" is in no subject of the page. Add it to SUBJECTS.`);
  const major = NODE_END.exec(id)?.[1];
  return major === undefined ? found : onNode(found, major);
};

/** This function gives each layer on another Node that has a law on the CPU model. The order is the major, and then the order of `SUBJECTS`. */
const nodeLayers = (laws: readonly LawEntry[], cpu: string): readonly Subject[] => {
  const ids = new Set(laws.filter((law) => law.cpu === cpu).map((law) => law.subject));
  const majors = [...new Set([...ids].flatMap((id) => NODE_END.exec(id)?.[1] ?? []))].sort((a, b) => Number(a) - Number(b));
  return majors.flatMap((major) => SUBJECTS.map((subject) => onNode(subject, major))).filter((layer) => layer.ids.some((id) => ids.has(id)));
};

/** This function gives the short name of a CPU model: the model with no trademark signs. */
export const cpuName = (model: string): string => model.replace(/\((R|TM)\)/g, "").replace(/\s+/g, " ").trim();

/**
 * This function gives the CPU models of the laws. The model with the most laws comes first, because the page opens on the
 * first model. Models with the same count of laws are in the order of their names.
 */
export const cpuModels = (laws: readonly LawEntry[]): readonly string[] => {
  const counts = new Map<string, number>();
  for (const each of laws) counts.set(each.cpu, (counts.get(each.cpu) ?? 0) + 1);
  return [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)! || (a < b ? -1 : a > b ? 1 : 0));
};

/** This function gives the plan of a law from its id, `<subject>/<plan>/<cpu>/<measure>`. */
const planIdOf = (id: string): string | undefined => id.split("/")[1];

/** This function gives the CPU id of a CPU model from the ids of its laws, for example `xeon-6975p-c`. */
export const cpuIdOf = (laws: readonly LawEntry[], cpu: string): string | undefined => laws.find((law) => law.cpu === cpu)?.id.split("/")[2];

/** These ids are the plans that give the noise of a law. A test holds them equal to the lab. */
const FLOOR = { plain: "floor", gc: "floor-gc" } as const;

/** This count is the jobs of each plan of a dispatch (`LAW_PLAN_JOBS` of the lab). A test holds the two equal. */
const LAW_JOBS = 48;

/**
 * This function gives the command that starts the Lab runs of some plans on one CPU model. The command also names the plans
 * that give the noise of their laws. A test holds it equal to the command of the lab (`dispatchOf` and `floorPlansOf`).
 */
export const dispatchText = (plans: readonly PlanEntry[], cpuId: string): string => {
  const measures = plans.flatMap((plan) => plan.measures);
  const floors = [...(measures.some((id) => !id.startsWith("gc.")) ? [FLOOR.plain] : []), ...(measures.some((id) => id.startsWith("gc.")) ? [FLOOR.gc] : [])];
  return `gh workflow run lab.yml -R metrograph-labs/capacity --ref main -f plans=${[...plans.map((plan) => plan.id), ...floors].join(",")} -f runs=${LAW_JOBS} -f models=${cpuId} -f bench=none`;
};

/**
 * This function gives the matrix of each subject on one CPU model. Each cell has the first state of this list that is true:
 *
 * - `law`: a law of its subject, variable and family is on the CPU model.
 * - `measured`: a plan of the lab moves its variable and records its family, and that plan has another law on the CPU model.
 * - `waits`: such a plan has no law on the CPU model, thus it waits for a Lab run with sufficient jobs.
 * - `none`: no plan moves its variable and records its family.
 *
 * The command `waiting` of the lab uses the same rule. Only a plan of `GC_SUBJECT` records the family `gc` of a request.
 *
 * A layer with laws on another Node (`nodeLayers`) comes after the layers of the goal. It has only the variables of its laws.
 */
export const coverage = (laws: readonly LawEntry[], plans: readonly PlanEntry[], cpu: string): readonly SubjectMatrix[] => {
  const start: Readonly<Record<string, string>> = Object.assign({}, ...plans.map((plan) => plan.start));
  const recorded = new Set(RECORD_MEASURES.map((each) => familyOf(each)).filter((each) => each !== undefined));
  // A start plan measures the families of the measures of its laws. A plan of requests records each family of RECORD_MEASURES.
  const familiesOf = (plan: PlanEntry): ReadonlySet<string> => {
    const measures = Object.values(plan.start);
    if (measures.length > 0) return new Set(measures.map((id) => START_FAMILIES[id] ?? START.id));
    return plan.subjects.includes(GC_SUBJECT) ? recorded : new Set([...recorded].filter((id) => id !== "gc"));
  };
  const ran = new Set(laws.filter((law) => law.cpu === cpu).map((law) => planIdOf(law.id)));
  const layers = [...SUBJECTS.map((subject) => ({ subject, inGoal: true })), ...nodeLayers(laws, cpu).map((subject) => ({ subject, inGoal: false }))];
  return layers.map(({ subject, inGoal }) => {
    const mine = laws.filter((law) => law.cpu === cpu && subject.ids.includes(law.subject));
    const measuring = plans.filter((plan) => plan.variable !== undefined && plan.subjects.some((id) => subject.ids.includes(id)));
    const own = [...new Set([...mine.flatMap((law) => law.variables), ...measuring.map((plan) => plan.variable!)])]
      .filter((id) => !VARIABLES.some((each) => each.id === id))
      .map((id) => ({ id, title: PART_TITLES[id] ?? `The ${id} of the app` }));
    const hasStart = measuring.some((plan) => familiesOf(plan).has(START.id)) || mine.some((law) => familyOf(law.measure, start) === START.id);
    const families = hasStart ? [...FAMILIES, START] : FAMILIES;
    const rows = [...VARIABLES, ...own].filter((row) => inGoal || mine.some((law) => law.variables.includes(row.id)));
    const cells = rows.map((row) =>
      families.map((family): Cell => {
        const cellLaws = mine.filter((law) => law.variables.includes(row.id) && familyOf(law.measure, start) === family.id);
        const cellPlans = measuring.filter((plan) => plan.variable === row.id && familiesOf(plan).has(family.id));
        const waiting = cellPlans.filter((plan) => !ran.has(plan.id));
        const state: CellState = cellLaws.length > 0 ? "law" : cellPlans.length > waiting.length ? "measured" : cellPlans.length > 0 ? "waits" : "none";
        const goal = inGoal && VARIABLES.some((each) => each.id === row.id) && FAMILIES.some((each) => each.id === family.id);
        return { subject: subject.id, row: row.id, family: family.id, state, goal, laws: cellLaws, plans: cellPlans, waiting };
      }),
    );
    return { subject, rows, families, cells };
  });
};

/**
 * This function gives the knee rule of a law. The rule comes from a plan with the class of the law and a case of its subject.
 * It is the rule of the measure of the law in the law set of that plan. A law with no such plan or rule gives undefined.
 */
export const kneeRuleOf = (law: LawEntry, plans: readonly PlanEntry[]): KneeRule | undefined =>
  plans.find((plan) => plan.lawClass !== undefined && plan.lawClass === law.lawClass && plan.subjects.includes(plainId(law.subject)) && law.measure in plan.knees)?.knees[law.measure];

/** A tally counts the cells of each state. `percent` is the share of the cells with a law, from 0 to 100. */
export interface Tally {
  readonly cells: number;
  readonly law: number;
  readonly measured: number;
  readonly waits: number;
  readonly none: number;
  readonly percent: number;
}

/** This function counts the cells of each state. A list with no cell has the percent 0. */
export const tally = (cells: readonly Cell[]): Tally => {
  const count = (state: CellState): number => cells.filter((each) => each.state === state).length;
  const law = count("law");
  return { cells: cells.length, law, measured: count("measured"), waits: count("waits"), none: count("none"), percent: cells.length === 0 ? 0 : (100 * law) / cells.length };
};

/** This function gives the cells of the goal of some matrices: the cells of each variable of the goal and each family of the goal. */
export const goalCells = (matrices: readonly SubjectMatrix[]): readonly Cell[] => matrices.flatMap((matrix) => matrix.cells.flat().filter((each) => each.goal));

/** A next item is the item of the roadmap that gives the law of a cell. */
export interface NextItem {
  /** This id is the id of the item, or undefined for an item that the page names by its title only. */
  readonly id?: string;
  readonly title: string;
}

/** These items of the roadmap give the laws of each variable, of a family and of an app. A test finds each one in `docs/ROADMAP.md`. */
export const ITEMS: Readonly<Record<string, NextItem>> = {
  rate: { id: "CAP-20", title: "Laws of the request rate" },
  size: { id: "CAP-21", title: "Laws of the request size" },
  duration: { id: "CAP-22", title: "Laws of duration and concurrency" },
  heap: { id: "CAP-23", title: "Laws of the heap and garbage collection" },
  age: { id: "CAP-24", title: "Laws of the process age" },
  runner: { id: "CAP-29", title: "The overhead of the service runner" },
  host: { id: "CAP-32", title: "The overhead of the procedures host" },
  lag: { id: "CAP-68", title: "The event-loop lag of a subject" },
  alerts: { id: "CAP-36", title: "The laws of alerts" },
  sink: { id: "CAP-42", title: "The next apps" },
  versions: { id: "CAP-27", title: "Node versions and CPU models" },
};

const ITEM_OF_VARIABLE: Readonly<Record<string, string>> = {
  rate: "rate",
  body: "size",
  reply: "size",
  work: "duration",
  wait: "duration",
  concurrency: "duration",
  alloc: "heap",
  heap: "heap",
  age: "age",
};

/** This function gives the item of the roadmap that gives the law of a cell. The procedures host, each app and each other Node have one item for all their laws. */
export const nextItem = (cell: Cell): NextItem => {
  if (NODE_END.test(cell.subject)) return ITEMS["versions"]!;
  if (cell.subject !== "node" && cell.subject !== "runner") return ITEMS[cell.subject] ?? ITEMS["alerts"]!;
  if (cell.family === "gc") return ITEMS["heap"]!;
  if (cell.family === "lag") return ITEMS["lag"]!;
  if (cell.subject === "runner" && cell.row === "rate") return ITEMS["runner"]!;
  return ITEMS[ITEM_OF_VARIABLE[cell.row] ?? "rate"]!;
};
