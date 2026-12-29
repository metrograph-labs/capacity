/**
 * Performance and capacity models. A law gives one measure of a subject, for example the CPU time
 * of one request, as a function of its load variables. A workload gives the load: the classes of
 * requests with their rates. The package examines a law and a workload, and it gives the value of
 * a law at a load point, with an interval. The catalog of forms gives the math of a law as data,
 * with its slope and the start values of its fit. The knee of a law is the first load where its
 * cost starts to grow fast. Its edge is the first load with no value. The drift of a law is its steady slope, with its interval. The gate of some laws tells if new
 * measured values stay in the run ranges of their laws.
 *
 * The contract of an app gives its load variables, its classes of requests, its start with fakes of its
 * outside services, and its live metrics. Each app gives the same contract.
 *
 * An instance type gives the resources of one copy of a service. A limit is a ceiling on one
 * measure, with headroom. The package gives the share of each limit that a value takes.
 *
 * @packageDocumentation
 */
export type {
  ConditionValue,
  Constant,
  Evidence,
  Fit,
  FitError,
  Form,
  Law,
  LawIdle,
  LawProblem,
  LawRunFit,
  Loser,
  Measure,
  Noise,
  Problem,
  ProblemCode,
  ResidualKind,
  Run,
  RunPoint,
  Scale,
  Variable,
} from "./law.ts";
export { DEFAULT_LEVEL, LAW_FORMAT, MAX_VARIABLES, bootstrapDraws, leastCount, leastGroups } from "./law.ts";
export { NAME, SLUG } from "./names.ts";
export { checkLaw } from "./check.ts";
export type { Binding, Bounds, CatalogForm, Grid, Points, Shape, Start, Term } from "./forms.ts";
export {
  FORMS,
  FORM_VARIABLE,
  catalogForm,
  constantIdsOf,
  formOf,
  formSlopes,
  formValues,
  gridOf,
  programOf,
  separableOf,
  slopeOf,
  startOf,
} from "./forms.ts";
export type { FormRank, LawFit, LawFitOptions } from "./fit.ts";
export { fitLaw } from "./fit.ts";
export { lawHistory, runFits, withHistory } from "./history.ts";
export type { ConstantInterval, LawValue, LevelOptions, LoadPoint, Range, RunSpread, ValueOptions } from "./value.ts";
export { constantIntervals, lawValue } from "./value.ts";
export type { DriftVerdict, LawDrift } from "./drift.ts";
export { lawDrift } from "./drift.ts";
export type { LawChange, LawDifference } from "./change.ts";
export { lawChange, lawDifference } from "./change.ts";
export { retryFactor, retryLoad, type RetryLoad } from "./retry.ts";
export type { PageDevice, PageLoad, PageStartCost, PageStartKnees } from "./page-start.ts";
export { pageStart, pageStartKnees } from "./page-start.ts";
export type { CpuFactor } from "./factor.ts";
export { MEASURED_CPU, cpuFactor, moveLaw } from "./factor.ts";
export type { Crossing, Floor, Knee, KneeOptions, KneeRule, OpenRange, OpenValue, Reach } from "./knee.ts";
export { KNEE_STEPS, kneeRuleProblem, lawKnee, lawReach } from "./knee.ts";
export type { GateCase, GateJob, GateRead, JobCount, LawGate, LawGateCase, LawGateOptions, LawRead, NoReadJob, ReadSide, SideTest } from "./gate.ts";
export { GATE_ALPHA, GATE_JOBS, gateReadsFor, lawGate, lawRead, MAX_MORE_JOBS } from "./gate.ts";
export type { InService, InServiceOptions, Stay } from "./in-service.ts";
export { arrivalWindows, IN_SERVICE_LAST, inService, inServiceExpected } from "./in-service.ts";
export type {
  Amounts,
  Demand,
  MetricsSource,
  PlanSource,
  Workload,
  WorkloadClass,
  WorkloadProblem,
  WorkloadProblemCode,
  WorkloadSource,
} from "./workload.ts";
export { NO_DEMAND, RATE, WORKLOAD_FORMAT } from "./workload.ts";
export { checkWorkload, demandProblems } from "./workload-check.ts";
export type {
  AppClass,
  AppCommand,
  AppContract,
  AppEntry,
  AppLine,
  AppLineKind,
  AppProblem,
  AppProblemCode,
  AppProcess,
  AppRange,
  AppReady,
  AppRun,
  AppSeries,
  AppService,
  AppStart,
  AppVariable,
  BodyContent,
  HttpEntry,
  MetricsGap,
  SeriesTarget,
  ServiceEntry,
  VariableKind,
} from "./app.ts";
export { APP_FILE, APP_FORMAT, APP_LINE_KINDS } from "./app.ts";
export type { BodyMaker, BodyRequest, BodyToken } from "./app-body.ts";
export { BODY_TOKENS, bodyMaker, contentFaults, smallestBody } from "./app-body.ts";
export { appWorkloadProblems, checkApp, fillPlaceholders, isHttps, metricsGaps, placeholdersOf, requestPath } from "./app-check.ts";
export type { LiveMeasureOptions, MetricsWindow, ObservationOptions, SeriesReading } from "./app-metrics.ts";
export { counterIncrease, liveMeasures, observationOf, ratesAsLevels } from "./app-metrics.ts";
export type { Load, PointLaw, PointOptions, ShareOptions } from "./demand.ts";
export { instancePointOf, loadPointOf, mergeDemands, scaleDemand, shareOf, totalRate } from "./demand.ts";
export type {
  Catalog,
  Composition,
  CompositionOptions,
  CompositionProblem,
  CompositionProblemCode,
  CompositionTerm,
  CompositionValue,
  LawPart,
  LawTerm,
  NestedPart,
  NestedTerm,
  Over,
  PartValue,
} from "./composition.ts";
export { COMPOSITION_FORMAT, checkComposition, compositionValue, isLawTerm } from "./composition.ts";
export type {
  HeldOutCheck,
  HeldOutPoint,
  HeldOutRead,
  PairFit,
  PairOptions,
  PairRank,
  RankingOptions,
  TogetherProblem,
  VariableRank,
  VariableRanking,
} from "./together.ts";
export { heldOutCheck, ladderComposition, pairLaw, variableRanking } from "./together.ts";
export type { Observation, ObservedClass, WorkloadName } from "./observe.ts";
export { observedWorkload } from "./observe.ts";
export type {
  AmountCeiling,
  Ceiling,
  Instance,
  InstanceProblem,
  InstanceProblemCode,
  InstanceType,
  Limit,
  LimitProblem,
  LimitProblemCode,
  LimitSet,
  ResourceCeiling,
} from "./instance.ts";
export { INSTANCE_FORMAT, LIMITS_FORMAT, RESOURCE_UNITS } from "./instance.ts";
export { checkInstance, checkLimits, instanceProblems, limitProblems } from "./instance-check.ts";
export type { LimitUse } from "./limit.ts";
export { limitAmount, limitUse, limitUses } from "./limit.ts";
export type { CountReach, LimitCount, LimitLadder, LimitReach, ScaleLadder, ScaleModel, ScaleOptions, ScaleProblem, ScaleProblemCode, ScaleRule } from "./scale.ts";
export { SCALE_MOST, SCALE_STEPS, countReach, scaleLadder, scaleRule } from "./scale.ts";
export type { CostOptions, CostProblem, InstanceCost, InstanceModel, InstancePrice, PriceList, PriceProblem, RequestCost } from "./price.ts";
export { PRICES_FORMAT, checkPrices, instanceCosts, requestCost } from "./price.ts";
export type { ScaleLoads, ScalePolicy, ScalePolicyModel, ScalePolicyName, ScalePolicyOptions, ScalePolicyProblem, ScalePolicySource, ScaleStep } from "./scale-policy.ts";
export { SCALE_POLICY_FORMAT, SCALE_POLICY_MOST, checkScalePolicy, scalePolicy } from "./scale-policy.ts";
export type { LiveCheck, LiveDrift, LiveState, LiveUse, MeasureDrift, MeasureRead } from "./live-check.ts";
export { DRIFT_ALPHA, liveCheck, liveDrift } from "./live-check.ts";
