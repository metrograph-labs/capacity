/**
 * This package has the subjects of the measurement: the programs that a run measures, and the
 * request classes that a run sends to them. It also has the cases: each case is one measurement as
 * data. The cell of a case operates it in the lab of `@mark1russell7/harness`, and the record keeps its measures.
 * A plan is a set of cases that one CI job measures, and the check of their records.
 *
 * @packageDocumentation
 */
export { EMPTY, FIELDS, LIMITS, UNITS, classOf, classProblems, pathOf, requestOf, type Field, type RequestClass } from "./subject/class.ts";
export {
  DOCUMENTS_BARE,
  DOCUMENTS_HTTP,
  DOCUMENTS_MCP,
  DOCUMENTS_WEBSOCKET,
  DRIVERS,
  NODE_HTTP,
  NODE_HTTP2,
  NODE_HTTP_GC,
  NODE_HTTP_PARTS,
  NODE_HTTP_RUNS,
  NODE_HTTP_SERVICE,
  NODE_TLS,
  NODE_WEBSOCKET,
  SUBJECT_FOLDER,
  driverProgram,
  packageFiles,
  subjectDigest,
  subjectFiles,
  type LabSubject,
} from "./subjects.ts";
export {
  CASE_FORMAT,
  CASE_LEVELS,
  CASE_RATE,
  CASE_RESOURCES,
  IDLE_MIN_HOLD,
  MAX_ARRIVALS,
  MAX_DURATION,
  MAX_RUNS,
  SUBJECTS,
  arrivalsOf,
  caseLevel,
  caseProblems,
  isIdleCase,
  requestClassOf,
  type Case,
  type CaseProblem,
  type CaseProblemCode,
} from "./case.ts";
export {
  LOAD_GRID,
  LOAD_UNITS,
  LOAD_VARIABLE_IDS,
  designCases,
  designProblems,
  gridProblems,
  loadOfCase,
  type GridProblem,
  type GridVariable,
  type LoadDesign,
  type LoadVariableId,
} from "./grid.ts";
export {
  DRAIN,
  READING_PERIOD,
  SUBJECT_PORT,
  cellOf,
  commandOf,
  cpuSetsOf,
  streamArrivals,
  streamsOf,
  subjectOf,
  windowOf,
  type CellOptions,
  type CpuSets,
} from "./cell.ts";
export { PROTOCOLS, type Protocol } from "./protocol-links.ts";
export {
  CPUSET_MEASURES,
  LOAD_MEASURES,
  GC_MEASURES,
  LOOP_MEASURES,
  RECORD_FORMAT,
  RUN_MEASURES,
  cpusetMeasures,
  loadMeasures,
  gcMeasures,
  loopMeasures,
  recordOf,
  runMeasures,
  runRecordOf,
  type CaseRecord,
  type CpusetMeasure,
  type Host,
  type LoadMeasure,
  type GcMeasure,
  type LoopMeasure,
  type Machine,
  type Measures,
  type RunMeasure,
  type RunRecord,
} from "./record.ts";
export { measureCase, type MeasureOptions, type Measurement } from "./measure.ts";
export { START_MEASURES, type StartMeasure } from "./start-record.ts";
export { CHECKS, verdictOf } from "./check.ts";
export { CONTROL_CASES, CONTROL_LIMITS, controlCheck, type ControlValue, type Limit } from "./control.ts";
export { FLOOR_K, FLOOR_LIMITS, FLOOR_LIMIT_CPUS, FLOOR_MEASURES, FLOOR_PAIRS, GC_FLOOR_MEASURES, LAW_MEASURES, floorCheck, floorLimit, floorPair, gcFloorCheck, type FloorMeasure, type FloorPair, type PlainMeasure } from "./floor.ts";
export { FLOOR_LIMIT_JOBS, floorLimitsOf, floorLimitsSummaryOf, measuresWithNoLimit, type FloorLimitRead } from "./floor-limits.ts";
export { predictionProblems, readPrediction, type KneePrediction, type PredictionRead } from "./prediction.ts";
export { LAW_CPU, dispatchOf, floorPlansOf, waitingPlans, type WaitingPlan } from "./law-runs.ts";
export { HEAP_LIMIT_SHARES, heapLimitOf, type HeapLimitRead } from "./heap-limit.ts";
export { RATE_LAG_LIMIT, RATE_MEASURES, coresOf, rateCheck, type RateMeasure } from "./rate.ts";
export { HOST_SIDES, OVERHEAD_MEASURES, OVERHEAD_SIDES, hostOverheadCheck, overheadCheck, type OverheadMeasure } from "./overhead.ts";
export {
  IDLE_MEASURES,
  idleBaseFor,
  idleBaseOf,
  idleBasesOf,
  idleCheck,
  idleProblems,
  idleRunMeasures,
  lawIdleBase,
  loadOf,
  medianMeasures,
  netRequestCpu,
  type IdleBase,
  type IdleBases,
  type IdleMeasure,
  type JobIdleBase,
  type LawBase,
  type PointBase,
} from "./idle.ts";
export { LAG_LIMIT, caseValue, countProblems, lagProblems, worstLag } from "./reads.ts";
export {
  CPU_IDS,
  NET_MEASURES,
  RECORD_CONDITIONS,
  conditionsOf,
  lawIdleOf,
  lawSetProblems,
  lawsOf,
  lawsSummaryOf,
  loadConditionsOf,
  netValueOf,
  type FittedLaw,
  type LawMeasure,
  type Laws,
  type LawSet,
  type LawSetProblem,
  type LawsOptions,
  type LawsProblem,
  type LawsProblemCode,
  type LawVariable,
} from "./laws.ts";
export {
  LAW_PLAN_JOBS,
  LAW_RUN_CPU_SHARE,
  MAX_JOB_MINUTES,
  MAX_JOBS,
  PLAN_FORMAT,
  PLAN_ID,
  PLAN_TRIGGERS,
  SETUP_MINUTES,
  matrixOf,
  planMinutes,
  planProblems,
  planSwap,
  readPlans,
  selectPlans,
  type MatrixEntry,
  type Plan,
  type PlanFiles,
  type PlanProblem,
  type PlanProblemCode,
  type PlanTrigger,
  type Selection,
} from "./plan.ts";
export { LAZY, planInputs, planRules, type PlanRule } from "./plan-inputs.ts";
export {
  CLOUD_JOBS,
  cloudBudget,
  cloudBudgetSummary,
  machineFactorSummary,
  machineFactors,
  type CloudBudget,
  type MachineBudget,
  type MachineFactor,
  type MachineFactors,
} from "./cloud.ts";
export {
  BORDER_FORMAT,
  BORDER_SUFFIX,
  borderOf,
  borderPathOf,
  borderSummaryOf,
  borderWeightsOf,
  overheadAgreementOf,
  unlikeConditions,
  type AgreementResult,
  type OverheadAgreement,
  type Border,
  type BorderResult,
  type BorderWeights,
  type ServiceParts,
  type Term,
  type Weight,
} from "./border.ts";
export {
  ADMITTED_PATH,
  COUNTED_TWICE,
  FALLING_COST,
  PARTS_FORMAT,
  PARTS_SUFFIX,
  SERVICE_UNITS,
  partsFilesOf,
  partsSumOf,
  partsSumSummaryOf,
  type PartRead,
  type PartsFile,
  type PartsFiles,
  type PartsSum,
  type PartsSumResult,
  type SumPoint,
} from "./parts-sum.ts";
export { PART_LADDERS, PART_PREDICTIONS, PART_RATE, holdsPrediction, partCostsOf, partSummaryOf, type CostPrediction, type PartCost, type PartCosts, type PartId, type PartLadder } from "./parts.ts";
export { DESIGN_CONDITION, LADDERS, RATE_LADDER, TOGETHER_DESIGN, TOGETHER_GRID, TOGETHER_PLAN, TOGETHER_PREDICTIONS, ladderLawsOf, ladderLawsSummaryOf, togetherOf, togetherSharesOf, togetherSummaryOf, type Ladder, type LadderLaw, type LadderState, type Together, type TogetherPrediction, type TogetherResult } from "./together.ts";
export { filesOf, runOf, summaryOf, timePlan, utcOf, type Environment, type TimeOptions } from "./timed.ts";
export { recordProblems, type Check, type CheckProblem, type CheckProblemCode, type Verdict } from "./verdict.ts";
export { MANIFEST, TIMED_FORMAT, type LawJob, type Timed, type TimedFiles } from "./manifest.ts";
