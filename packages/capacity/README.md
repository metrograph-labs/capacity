# @mark1russell7/capacity

This package has the performance and capacity models. A law gives one measure of a subject as a function of its load variables, with an interval. A workload gives the load. An instance type gives the resources of one instance, and a limit set gives the ceilings.

**State: the [roadmap](../../docs/ROADMAP.md) tells the state of each item.** The first npm release of the package is CAP-8.

## Entries

| Entry | What it has |
| --- | --- |
| `@mark1russell7/capacity` | The records of a law, a workload, a composition, an instance type, a limit set and the contract of an app, with their checks. It also has the value of a law and of a composition, the catalog of forms, the fit of a law, the algebra of demands, the use of a limit and the jobs in service at one time. A browser can import it. |
| `@mark1russell7/capacity/schema` | The schema of each file, with `readLaw`, `readWorkload`, `readComposition`, `readInstance`, `readLimits` and `readApp`. This entry needs `zod`. |
| `@mark1russell7/capacity/limits/<id>.json` | Each limit file of the folder `limits`: the limit sets, the brackets and the lines that the lab measured. An app imports its file and uses the values, with no copy. Alerts reads `alerts-routes.line.json`. The file `alerts-scale.line.json` gives the persons, the feeds and the open incidents that one copy holds. |

The package holds the models and the rules. It measures nothing, and it reads no file.

## A law

A law is plain data, thus a law file is JSON. Its format is `capacity-law/1`.

| Field | What it is |
| --- | --- |
| `id` | The id of the law, for example `node-http/reply/cpu`. |
| `title` | One line that tells a person what the law gives. |
| `subject` | The id of the server that the runs measured. |
| `measure` | The quantity that the law gives: an id and a unit, for example `cpu` in `{core}·ms/{request}`. |
| `variables` | The load variables. Each has an id, a unit, a range and a scale (`linear` or `log`). |
| `conditions` | Each fact that stays constant in the measurement: the Node version, the CPU model, the limits of the container. |
| `form` | The math of the law: an id and a Vex program. |
| `constants` | The fitted numbers that the program reads, each with an id and a value. |
| `replicates` | More fits of the constants, from resamples of the points. Each row has one number for each constant. |
| `fit` | The method, the residuals of the law, and each form that lost with its error. |
| `points` | Optional. Each point that the fit used, in the order of the residuals: its load, its value, the index of its run in `evidence.runs` and the start time of its job. |
| `bounds` | Optional. Each run that gave only a lower bound of the measure, for example a start that failed at its heap limit. A bound has the fields of a point, and its value is the largest value that the run is sure to have. |
| `history` | Optional. The constants of the form for each run, in the order of the dates: the run, the form, the count of points, the constants and each condition with a different value in the law. |
| `evidence` | The CI runs that measured the points: an address, a commit and a time for each. |
| `noise` | The noise floor of the measure on one CPU model, the CPU model, and the CI runs that measured the floor. |
| `idle` | Optional. The idle base of a law with the condition `idle` "net": its load, its CPU model, the counts `bases` and `runs`, and the median of each idle measure. |

A law holds for the ranges of its variables and for its conditions. A value outside a range is an extrapolation, and the answer says so.

Each measure of a law is a cost. Past the range of a variable, no run measured the cost. Thus a value past a range holds: it is not lower than the value at the nearest edge of the ranges. A cost that falls with the load stays flat past the edge, and a cost that rises keeps its law. The rule applies to each replicate. Thus a law that falls past its measures cannot give a cost below 0, or an instance that does not fill at any load.

The units are canonical units of `@mark1russell7/quantity`. A request rate is in `{request}/s`. A cost of one request has a unit with `{request}` below the line, for example `{core}·ms/{request}` or `B/{request}`.

### CPU time is in core-seconds

A CPU cost of one request is in `{core}·ms/{request}`. A request rate times that cost is in `{core}·ms/s`, and that unit converts to `{core}`.

Thus the CPU use of a load compares with the CPU of an instance, and no special rule is necessary. The unit `ms/s` counts nothing in particular, thus it does not convert to `{core}`.

### The form is a program

The form of a law is a Vex program, not code of this package. The program reads each variable and each constant by its id. This program is a hinge, where the cost goes up faster after a knee:

```ts
import { app, lit, ref } from "@mark1russell7/vex";

// c0 + c1 * rate + c2 * max(0, rate - knee)
const hinge = app(
  "add",
  app("add", ref("c0"), app("multiply", ref("c1"), ref("rate"))),
  app("multiply", ref("c2"), app("max", lit(0), app("subtract", ref("rate"), ref("knee")))),
);
```

A new form needs no change of this package. The tools of Vex examine and explain a program.

### The doubt is in the replicates

A law does not keep an interval for each constant. It keeps the replicates: each row is a fit of all the constants to one resample of the points. Thus the rows keep how the constants move together.

Each query evaluates the program with each row and reads its interval from the values. Thus an interval is correct for each query, also for a query that joins laws.

### The residuals are out of sample

Each residual of `fit.residuals` compares one measured point with a fit that did not use that point. An absolute residual is the difference. A relative residual is the ratio less 1.

### A run that failed at a limit is a lower bound

A run that fails at a limit gives no value of its measure. But it tells that the measure was at the limit or above it. A fit of only the runs that finished is too low near the limit. The option `atLeast` of `fitLaw` marks each point that is a lower bound. The fit then takes the largest likelihood of the values and the bounds together.

- The points with a value alone fix the constants, thus a fit of only bounds is an error.
- A bound has no residual, and `fit.residuals` has one residual for each point with a value.
- The bootstrap draws the bounds with the group of their job.

## The value of a law

```ts
import { lawValue } from "@mark1russell7/capacity";
import { readLaw } from "@mark1russell7/capacity/schema";

const law = readLaw(JSON.parse(text));
if (law.tag === "ok") {
  const answer = lawValue(law.value, { rate: 3000 });
  // answer.value: { value: 0.135, unit: "{core}·ms/{request}", level: 0.95,
  //   interval: { low: 0.1339, high: 0.1359 }, run: { low: 0.1276, high: 0.1424 }, outside: [] }
}
```

| Field | What it is |
| --- | --- |
| `value` | The value of the program with the constants of the law. |
| `unit` | The unit of the measure. |
| `level` | The level of the two ranges. It is 0.95 when the query gives none. |
| `interval` | The doubt of the law: the share `level` of the values of the replicates. It always holds the value. |
| `run` | Where one measured run falls: the interval, made wider by the residuals. A gate compares a new run with this range. |
| `spread` | The residuals that give `run`: `all` or `load`. |
| `outside` | The variables whose value is outside its range. With a name in this list, the value is an extrapolation. |

`lawValue` gives a problem, not a value, in three cases:

- The point does not give each variable, or it gives a name that is not a variable.
- The law has too few replicates or residuals for the level. `leastCount(level)` gives the least count: 40 for the level 0.95.
- The program has no finite value at the point.

`constantIntervals(law)` gives each constant with the interval of its replicates.

### The run range at one load

The runs at one load can agree better than the runs at a different load. The default `run` uses the residuals of all loads together. It is then too wide at a load with a low spread, and too narrow at a load with a high spread. The option `spread: "load"` gives the width of each load.

```ts
const answer = lawValue(law, { rate: 3000 }, { spread: "load" });
```

- **The size.** The size at a load is the root of the mean square of its residuals. The mean square of all residuals counts as one more residual, in a mean of logarithms. Thus a few runs that agree by chance do not give a range of no width.
- **The range.** Each residual is divided by the size that the other residuals give at its load. The quantiles of these values times the size at the point give the range.
- **Between two loads.** The size is on a line between the sizes of the two nearest loads. A log variable uses the logarithm of the load.
- **The points.** The points of the law file (`points`) tell the load of each residual. A law with no points, or with more than one variable, gives the range of all residuals. The field `spread` of the answer is then `all`.

A study left out each job in turn, for the 48 law files with points. At the level 0.95, 0.077 of the runs were outside the range of all loads. With the range of one load, 0.066 of them were outside. The width of the range changes with the law. For `latency.p50.overhead`, the median width fell to 0.08 of the width of all loads. For half of the laws, it is 1.02 or more of that width: their runs have almost the same spread at each load.

## The drift of a law

A drift is the steady change of a measure for each unit of its variable. For the memory of a process over its age, a drift above zero is a leak.

```ts
import { lawDrift } from "@mark1russell7/capacity";

const drift = lawDrift(law);
// drift.value: { variable: "age", verdict: "rise", rate: 500, interval: { low: 405, high: 595 }, unit: "B/s", level: 0.95 }
```

| Verdict | The interval of the slope |
| --- | --- |
| `none` | It holds zero. The runs show no drift. |
| `rise` | It is above zero. The field `rate` tells how fast. |
| `fall` | It is below zero. |

The law has one variable and the form `linear` or `drift`. The form `drift` has a warm-up that settles, and the rate leaves the warm-up out. Each other form gives a problem.

## A law on a different machine

The cost of a request depends on the CPU model of the machine. `cpuFactor` compares two laws of one measure, each on its CPU model. `moveLaw` moves a law with that factor.

```ts
import { cpuFactor, moveLaw } from "@mark1russell7/capacity";

const factor = cpuFactor(lawOnEpyc, lawOnXeon);
// factor.value: { from: "AMD EPYC 7763", to: "Intel(R) Xeon(R) …", factor: 1.6, interval: { low: 1.57, high: 1.63 }, shape: { low: 0.98, high: 1.03 }, … }
const moved = moveLaw(otherLawOnEpyc, factor.value, "node-http/reply/xeon-8370c/latency");
```

- **The factor.** It is the geometric mean of the ratio of the two laws, at 9 loads of the range that they share. Each pair of replicates gives one factor, and they give the interval.
- **The shape.** The ratio at a load, divided by the factor, is in this range. A range far from 1 tells that one factor does not move the law well.
- **Only the CPU model can differ.** A different version of Node or a different limit gives a problem, because the factor holds that difference too.
- **The moved law.** The factor is a constant of the law, with its replicates. Thus the interval of a value holds the uncertainty of the law and of the factor.
- **No run measured a moved law.** Its condition `cpu.measured` tells the CPU model of its runs. A law net of an idle base does not move.

## The start of a page

A law of this package comes from runs. The start of a web page has a law by calculation, with no fit. `pageStart` gives its round trips, its network time and its CPU time on a device. `pageStartKnees` tells which part to change first.

```ts
import { pageStart, pageStartKnees } from "@mark1russell7/capacity";

const page = { bytes: 100_000, files: 7, levels: 2, textBytes: 204_800 };
const phone = { rttMs: 500, bytesPerMs: 200, connections: 6, textMsPerKib: 1 };
pageStart(page, phone); // { trips: 3, networkMs: 2000, cpuMs: 200 }
pageStartKnees(page, phone); // { files: 12, bytes: 300000 }
```

- **The round trips.** The HTML takes one. The files then take one for each level after it, or one for each group of `connections` files, if that is more.
- **The knee of the files.** Up to this count, one more file adds no round trip.
- **The knee of the bytes.** Above it, the bytes take more time than the round trips.

## The knee of a law

The knee is the first load where the cost of a request starts to grow fast. The edge is the first load where the law has no finite value, for example the capacity of a queue.

```ts
import { lawKnee } from "@mark1russell7/capacity";

const knee = lawKnee(law, "rate", { kind: "slope", factor: 2 });
// knee.value.knee: { value: 2500, interval: { low: 2453, high: 2548 }, outside: false }
// knee.value.edge: { value: null, interval: { low: null, high: null }, outside: false }
```

A rule tells when the cost grows fast. The law obeys the rule at the knee, and not before it.

| Rule | The knee |
| --- | --- |
| `{ kind: "rise", share }` | The first load where the value is `1 + share` times the value at the start of the search. |
| `{ kind: "slope", factor }` | The first load where the slope is `factor` times the slope at the start of the search. |
| `{ kind: "floor", share }` | The first load after the floor where the value is `1 + share` times the floor. The floor of a row is its least value on the grid, before its edge. |

The rule `floor` is for a law that falls before it grows, for example a latency with a cold start at a low rate. The knee has the field `floor`: the `load` and the `value` of the floor of the constants.

- **Each row has its own floor.** Thus the knee of a replicate is always after its floor, and the interval holds the uncertainty of the floor.
- **A replicate with no floor above 0** has no knee. The field `noFloor` counts these replicates, and the interval leaves them out.
- **Too many replicates with no floor** give a problem. The interval can leave out the replicates of one tail of the level, for example 25 of 1000 at the level 0.95.

The search goes along the range of the variable. The options `from` and `to` change it, and the point `at` gives each other variable. The search tests a grid of `KNEE_STEPS` steps on the scale of the variable, then a bisection finds each crossing. The option `steps` changes the count.

| Field | What it is |
| --- | --- |
| `knee`, `edge` | A crossing: its `value`, its `interval` from the replicates, and `outside`, true when the value is outside the range of the variable. |
| `value` | The load of the crossing. It is `null` when the search finds no crossing. |
| `interval` | The share `level` of the crossings of the replicates. An end past the end of the search is `null`. |
| `search` | The loads where the search starts and stops. |
| `outside` | The other variables whose value at the point is outside its range. |

`lawKnee` gives a problem, not a knee, in these cases:

- The variable is not a variable of the law, or the point does not give each other variable.
- The search range, the rule or the count of steps is not correct. A share is more than 0, and a factor is more than 1.
- The law has too few replicates for the level.
- The constants or a replicate give no value at the start of the search. The path names the row.
- The rule cannot apply at the start: a rise needs a value more than 0, and a slope needs a slope more than 0. A floor must be more than 0.

`kneeRuleProblem(rule, path)` examines a rule from data, for example from a plan file. It gives the problem of the rule, or `undefined`.

The search finds a pole where the value grows as a power or as a logarithm, also between two floats. At a pole, each step nearer adds as much size as the step before. Near a finite peak, each step nearer adds much less.

Two edges in one step of the grid can hide the first edge. Increase `steps` for a law with poles near each other. A finite peak narrower than 1e-9 of a step can look like a pole.

## The reach of a law

The reach is the inverse query of one law. It gives the largest load that one amount holds, for example the largest age of a log that fits in a limit of memory.

```ts
import { quantity } from "@mark1russell7/quantity";
import { lawReach, limitAmount } from "@mark1russell7/capacity";

// The start memory: 200 MB, 40 MB for each day of the log, and 50 kB for each live report.
const reach = lawReach(law, "days", quantity(0.9, "GiB"), { at: { reports: 2000 } });
// reach.value.crossing: { value: 16.66, interval: { low: 15.2, high: 18.35 }, outside: false }

// The amount of a limit on an instance is the ceiling less the headroom.
const amount = limitAmount(limits.memory, instance);
if (amount.tag === "ok") lawReach(law, "days", amount.value, { at: { reports: 2000 } });
```

`lawReach(law, variable, amount, options)` gives the first load where the law is more than the amount. Before that load, the law holds the amount. Thus for a law that grows along the variable, the crossing is the largest load that holds the amount.

- The amount is a quantity. The function converts it to the unit of the measure of the law. The field `amount` of the result is that value.
- When the law is more than the amount at the start of the search, the crossing is the start.
- When the law holds the amount on all of the search, the crossing is `null`.
- A pole is more than each amount, thus the crossing is before the pole.

The options, the search and the fields `edge`, `search` and `outside` are as in a knee. The field `crossing` replaces the field `knee`.

`lawReach` gives each problem of `lawKnee` that is not about a rule. It also gives a problem for an amount that is not finite, or that does not convert to the unit of the measure.

## The check of a law

`checkLaw(law)` gives each problem of a law, with a code and the path of the field. `readLaw(data)` examines the shape of the data first, then it uses `checkLaw`.

- Each id is lower-case words. Each unit is a canonical unit.
- Each range goes from a finite number to a larger finite number. A range on the scale `log` starts above 0.
- The program reads each variable and each constant, and no other name.
- The law has a finite value at each corner and at the middle of its ranges.
- The law has 40 replicates and 40 residuals or more. Each replicate has one finite number for each constant.
- Each constant is in the range of its replicates.
- The replicates of each constant have a width. A column of one value gives the code `flat`. A shape at the edge of its search in each fit gives this. `fitLaw` with the option `intervals` gives a different form or an error for such a constant.
- Each form that lost has an error, and the form of the law is not in that list.
- The evidence names one run or more, each with an `https` address, a full commit and a UTC time.
- A law with points has one point for each residual. Each point gives a finite value of each variable in its range, a finite value and the index of a run of the evidence.
- A law with a history has one entry for each run, in the order of the dates. An entry with the form of the law has the constants of the law.
- The noise has a floor of 0 or more and a CPU model. It names its runs as the evidence does.
- A law with the condition `idle` "net" has an idle base, and a law with an idle base has the condition. The base has a load and a CPU model. It has 1 base or more, at least 1 run for each base and a finite amount of each measure.

The noise floor is two standard deviations of the differences of A/A pairs: two equal cases, each in its own container. A difference of two measurements below the floor is not a result. The plan `floor` of the lab measures it each night, on the CPU model of the runner.

A law has 8 variables at most.

## The catalog of forms

`FORMS` has the forms of a law of one variable, as data. Each form is a sum of terms. A term is a constant times a basis, and the basis is a Vex program. A shape constant changes the shape of a form, not its size.

| Form | Value | Shape constants |
| --- | --- | --- |
| `constant` | `base` | |
| `linear` | `base + slope·x` | |
| `power` | `base + scale·x^exponent` | `exponent` |
| `fall-power` | `base + excess / x + scale·x^exponent` | `exponent` |
| `logarithm` | `base + scale·ln(x)` | |
| `hinge` | `base + slope·x + bend·max(0, x − knee)` | `knee` |
| `queue` | `base + scale·capacity / (capacity − x)` | `capacity` |
| `scalability` | `unit·x / (1 + contention·(x − 1) + coherency·x·(x − 1))` | `contention`, `coherency` |
| `drift` | `base + drift·x + warm·(1 − e^(−x / settle))` | `settle` |

The `fall-power` form has a cost at a low load that falls as the load grows, and then a power of the load. The `queue` form is the delay of a queue, and it has no finite value at its capacity. The `scalability` form is the universal scalability law of the throughput at a concurrency. The `drift` form is a measure over the age of a process: a warm-up that settles, and a steady drift.

Each shape constant has a grid of start values and bounds. A fit refines the constant inside its bounds:

- The `knee` is inside the range of the variable.
- The `capacity` is past the largest load.
- The `contention`, the `coherency` and the `settle` time are 0 or more.
- The `exponent` has no bounds.

```ts
import { catalogForm, formOf, slopeOf, startOf } from "@mark1russell7/capacity";

const hinge = catalogForm("hinge");
if (hinge !== undefined) {
  // the program of a law: it reads the variable rate and the constants c0, c1, c2 and knee
  const form = formOf(hinge, { variable: "rate", constants: { base: "c0", slope: "c1", bend: "c2" } });
  const slope = slopeOf(hinge, { variable: "rate" });
  const start = startOf(hinge, { x: rates, y: costs });
  // start.value: { constants: [{ id: "base", value: … }, …, { id: "knee", value: … }], rss: … }
}
```

- `formOf` and `programOf` give the program of the value. `slopeOf` gives the program of the slope: the change of the value for each unit of the variable. A test compares each slope with a central difference of the value.
- `formValues` and `formSlopes` evaluate the two programs at some values of the variable.
- `startOf` gives the least-squares fit of one form. It is `fitSeparable` of `@mark1russell7/rigor-statistics`. At each value on the grid of each shape constant, least squares fits the constants of the terms. Then a golden-section search refines each shape constant inside its bounds.
- `separableOf` gives a form as a separable model of `@mark1russell7/rigor-statistics`. Its design has one column for each term.

A form that holds another form as a special case fits at least as well. For example, a hinge with `bend` 0 is a line. Thus the sum of the squared residuals of a hinge start is not larger than that of the line. The refine does not increase the sum. A property test holds this order for six pairs of forms.

## The fit of a law

`fitLaw` fits a law of one variable to its points. It gives the form, the constants, the replicates and the record of the fit of a law.

```ts
import { fitLaw } from "@mark1russell7/capacity";

const result = fitLaw({ x: rates, y: costs }, { binding: { variable: "rate" }, residual: "relative" });
if (result.tag === "ok") {
  const { form, constants, replicates, fit, ranks } = result.value;
  // ranks: each form that competed, best first, with the error of its held-out residuals
}
```

- **The rank:** each form of the catalog competes. The form with the smallest root mean square of its held-out residuals wins.
- **The groups:** by default, the points of one load are one group. The held-out fit holds out each group, and the bootstrap draws whole groups. The option `groups` gives other groups.
- **The groups of the bootstrap:** the option `bootstrapGroups` gives the groups that the bootstrap draws. The default is the list `groups`. A plan that fixes its loads has no random load. Thus its bootstrap draws the independent units of its data, for example whole jobs.
- **The least count of groups:** a run draws as many groups as the data has, and a fit does not see their order. Thus `g` groups give `bootstrapDraws(g)` different draws: 35 for 4 groups. The interval of the level 0.95 needs 40 values, thus `leastGroups(0.95)` is 5. With fewer groups of the bootstrap, the fit gives an error.
- **The replicates:** each run of the bootstrap fits the winner to a resample of the groups of the bootstrap. The default is 1000 runs. A law needs 40 replicates for the level 0.95.
- **The losers:** the record keeps each other form with a held-out prediction at each point. The list `ranks` also keeps each form with no fit, with its reason.
- **A relative fit:** with `residual: "relative"`, the fit uses the weights `1 / y^2`. Thus it fits the ratios, not the differences.
- **The interval of a knee:** `constantIntervals` gives the interval of each constant from the replicates. For a hinge, this is the interval of its knee.

- **A law with its intervals:** the best form can have a constant with the same value in each replicate. An example is a hinge with its knee at the same load in each fit. `readLaw` refuses such a law. With `intervals: true`, this form does not win, and the next form does. The list `ranks` tells the reason. The rule is the rule of `readLaw`: it reads the full range of the replicates, not the interval of a level. With no such form, or with fewer than 40 measured points, the fit gives an error.

A test fits a hinge with its knee between two loads. The interval of the knee holds the true knee, and `checkLaw` finds no problem in the law.

### The history of a law

The constants of a law come from the points of all its runs. The history tells the constants of each run, thus a change of Node or of the runner is visible.

- `runFits` fits the form of a law to the points of each run. The form does not compete again, thus the constants of two runs have the same meaning.
- A run gives no entry when its points are not more than the constants, or when its loads are fewer than the constants.
- `lawHistory` also keeps the entries of an older law file with the same id. An entry of an older law keeps each condition with a different value in the new law.
- `withHistory` gives the law with its history in the field `history`.

The constants of one fit move together. For example, a smaller exponent and a larger scale can give the same cost. Thus read the value of the law at one load first, then the constants.

## The law files

The folder `laws` holds the law files that the lab gives, one file for each law: `laws/<subject>/<plan>/<cpu>/<measure>.law.json`. The workflow `laws.yml` gives the files from the records of named Lab runs. The README of the lab tells the command and the workflow.

```sh
gh workflow run laws.yml -R metrograph-labs/capacity -f runs='<run of the plan rate> <run of the plan floor>'
```

The workflow opens a draft pull request that puts the files into the folder. A test reads each file with `readLaw`. The id of each law is its path, and each run of its evidence and its noise is a run of CI. A folder with no law file fails the test.

Each file that the workflow gives keeps the points of its fit in the field `points`. The site draws them on the curve of the law. A file from a fit before the field has no points. The next fit of `laws.yml` gives them.

### The laws of the request rate

The Laws run 44987398580 gives the laws of the plan `rate` on the Intel Xeon 6975P-C. Their points are the 200 cases of the 8 jobs of the Lab runs 44964347304 and 44977025221 on that CPU model. The floor jobs of the Lab run 44467543161 give the noise. Each law has 1000 replicates, and the bootstrap draws whole jobs. Each interval holds 0.95 of the replicates.

| Measure | Form | Knee, or a constant of the form | Range, requests each second | Held-out error |
| --- | --- | --- | --- | --- |
| `cpu.request` | power | exponent −0.481 [−0.490, −0.471] | 100 to 36000 | 0.104 |
| `memory` | hinge | constant `knee` 13840 [11200, 16880] | 100 to 36000 | 0.012 |
| `memory.high` | hinge | constant `knee` 14940 [11000, 17890] | 100 to 36000 | 0.012 |
| `latency.p50` | queue | knee 12750 [12220, 13180] | 100 to 33000 | 0.779 |
| `latency.p90` | fall-power | knee 3289 [3076, 3507] | 100 to 33000 | 0.497 |
| `latency.p99` | hinge | knee 6840 [5750, 8524] | 1000 to 33000 | 0.445 |

- **The held-out error** is the root mean square of the relative held-out residuals.
- **The CPU time of each request** falls as the rate increases.
- **The memory** increases by approximately 80 B for each request each second, up to the constant `knee` of the hinge. After it, the memory stays approximately flat.
- **The range of the latency laws.** A latency law keeps the points where the subject served 0.97 of the offered rate or more. Thus its range ends at 33000. The tail count cuts the rates 100 and 300 from the law of the 99th percentile.
- **The knee of a latency** is the first rate after its floor where the latency is more than two times that floor (the rule `floor` of the plan, with the share 1). The median has its knee at 12750, before the measured one near 16000. The 90th percentile has its knee at 3289, and the 99th percentile at 6840.
- **The median has the form `queue`.** The forms `power` and `fall-power` have the exponent 4, the high end of their search. That exponent is a limit of the search, thus `fitLaw` refuses the two forms and the next form wins. The points are the medians of 8 jobs of the Lab runs 44964347304 and 44977025221.
- **The median law does not follow the fall at a low rate.** At 100 requests each second, the law gives 0.10 ms and the jobs gave 0.35 ms. From 6000 to 14000, the law is above the jobs. The jobs reach two times their floor near 16000, thus the knee of the law comes too early.
- **The Intel Xeon Platinum 8573C and the AMD EPYC 9V45 have no law.** Each had one job of 25 points. The bootstrap draws whole jobs, thus a law needs 5 jobs (CAP-58).

A test of the lab reads these files with the plan `rate`. Each measure of the plan has a law on each CPU model of the folder, except a measure with a known mark. Each law has the served share and the tail count of its measure. Each law also has a finite value at each end of its range and a held-out error below 1. Each knee and its interval are in the range.

### The laws of the overhead

The Laws run 45069050798 gives the laws of the plan `overhead` on the Intel Xeon 6975P-C. A point is the value of the service subject less the value of the bare subject, in one pair of one job. The points come from the 9 jobs on that CPU model of the Lab runs 45061643369, 45063129123 and 45066776472. These runs have one commit of the subjects. The floor jobs of the Lab run 44467543161 give the noise.

| Measure | Form | At 100 requests each second | At 8000 requests each second | Held-out error |
| --- | --- | --- | --- | --- |
| `cpu.request.overhead` | logarithm | 0.232 [0.215, 0.248] {core}·ms | 0.064 [0.060, 0.069] {core}·ms | 0.019 {core}·ms |
| `memory.overhead` | hinge | 1.24 [1.15, 1.34] MB | 9.80 [9.23, 10.4] MB | 2.64 MB |
| `memory.high.overhead` | hinge | 1.17 [0.90, 1.54] MB | 10.4 [9.86, 11.1] MB | 2.84 MB |
| `latency.p50.overhead` | hinge | 0.093 [0.088, 0.098] ms | 1.36 [1.19, 1.52] ms | 0.37 ms |
| `latency.p90.overhead` | queue | −0.039 [−0.202, 0.134] ms | 10.4 [9.39, 11.5] ms | 1.81 ms |
| `latency.p99.overhead` | logarithm | 1.04 [0.56, 1.47] ms at 1000 | 13.7 [12.8, 14.4] ms | 3.52 ms |

- **The held-out error** is the root mean square of the absolute held-out residuals. A difference can be 0 or less, thus a relative residual has no meaning.
- **The CPU time of the runner** is 0.232 {core}·ms for each request at 100 requests each second, and 0.064 at 8000. At 8000, the bare subject uses 0.035.
- **The memory of the runner** is approximately 1.2 MB at 100 requests each second, and approximately 10 MB from 1000 requests each second.
- **The two memory laws have a new fit.** Their first forms were `power` and `fall-power`, each with an exponent at an end of its search. The next form is `hinge`, with a larger held-out error. The fit read the records of the same 9 jobs again, and the files have their points.
- **The latency of the runner** has no interval that holds 0, except the 90th percentile at 100 requests each second.
- **The median has the knee 5676**, with the interval 5435 to 5822 requests each second. Before the knee, the runner adds approximately 0.1 ms to the median.
- **The points of the median** are 77 pairs of the Lab runs 45473196105 and 45562005022. The command `refit` of the lab fitted the law again from these points. The form `power` had an exponent at the end of its search.
- **The 99th percentile starts at 1000 requests each second.** The tail count cuts the pairs at 100 and 500 requests each second. Thus its law has 53 points.
- **The AMD EPYC 7763, 9V45 and 9V74 and the Intel Xeon Platinum 8370C have no law.** Their jobs gave 24, 16, 16 and 8 points.

A test of the lab reads these files with the plan `overhead`. Each law names the subject of its base side, and its residual is absolute. Its held-out error is less than its largest value at an end of its range.

### The laws of alerts after AL-172

The Laws run 45865927867 gives the laws of six plans of alerts on the Intel Xeon 6975P-C (CAP-37 and CAP-101). It fits the Lab runs 45768940420, 45824688099 and 45824722253, at alerts `a1709b9`.

- AL-172 of alerts decreased the live heap of the start (`start.live`) from 177 MB to 81 MB. Thus the laws of the earlier builds do not hold, and these laws replace them.
- Each law is of the arm `main` at the first start. Its folder is `laws/alerts-runtime/<plan>/xeon-6975p-c/main/first`.
- A law needs 40 points or more on one CPU model. The jobs on the AMD EPYC models and the Xeon 6973P-C gave fewer points, thus no law.
- The routes laws of the AMD EPYC 9V74 came from an earlier build. Thus this change removes them.
- A start that reaches the heap limit of V8 gives no reading. Thus a law sees only the starts that fit. The fit takes such a start as a lower bound, but the records of these runs do not have its used heap. The next Lab run of the plan gives it.
- The compositions of alerts add these laws as terms, in [The compositions of alerts](#the-compositions-of-alerts).

### The laws of the events of alerts

The plan is `alerts-start-event`. The variable is `event`, the events each second from 0 to 70.

| The measure | 0 events each second | 16 events each second | 70 events each second |
| --- | --- | --- | --- |
| `ready` | 5.6 s | 5.6 s | 5.6 s |
| `watch-peak` | 289 MB | 508 MB | 868 MB |
| `watch-heap-peak` | 124 MB | 248 MB | 464 MB |
| `watch-cores` | 0.022 core | 0.076 core | 0.197 core |

- 5 starts of the 2 Lab runs reached the heap limit of V8, at the rungs 60 and 70.
- The law `watch-heap-peak` bends at 43 events each second. Part of the bend comes from the starts that failed, because they have no reading.

### The laws of the persons and the feeds of alerts

The plans are `alerts-start-persons` and `alerts-start-feeds`. The variables are `persons`, from 1 to 3000, and `feeds`, from 1 to 10000.

| The measure | 1 person | 3000 persons | 1 feed | 10000 feeds |
| --- | --- | --- | --- | --- |
| `ready` | 5.2 s | 15.7 s | 5.6 s | 16.0 s |
| `peak` | 262 MB | 511 MB | 271 MB | 689 MB |
| `watch-peak` | 269 MB | 794 MB | 284 MB | 677 MB |
| `watch-heap-peak` | 104 MB | 475 MB | 117 MB | 374 MB |
| `watch-cores` | 0.003 core | 0.948 core | 0.021 core | 0.201 core |

- Alerts cannot start with 10000 persons on the 1 GB target. Each start at that rung reached the heap limit of V8.
- The CPU of the watch grows as a power of the persons, with the exponent 0.74.

### The laws of the routes of alerts

The plan is `alerts-start-routes`. The variable is `routes`, from 8 to 18000. Alerts gives it in the line `amounts` of its run.

| The measure | 8 routes | 11000 routes | 18000 routes |
| --- | --- | --- | --- |
| `ready` | 5.6 s | 7.3 s | 8.5 s |
| `heap` | 103 MB | 142 MB | 166 MB |
| `heap-peak` | 114 MB | 159 MB | 176 MB |
| `peak` | 257 MB | 326 MB | 358 MB |
| `watch-peak` | 259 MB | 421 MB | 506 MB |

- Alerts cannot start with 100000 routes on the 1 GB target. At alerts `a1709b9`, each of the 52 starts at that rung reached the heap limit of V8 (556 MB), in both shapes.
- The limit of the routes is 40000 routes, from a grid at 20000, 40000, 70000 and 100000 routes (CAP-99).

### The laws of the log of alerts

The plan is `alerts-start-log`. The variable is `log`, from 2 MiB to 382 MiB, the range of the contract of alerts.

| The measure | 16 MiB | 188 MiB | 382 MiB |
| --- | --- | --- | --- |
| `ready` | 5.7 s | 9.8 s | 19.0 s |
| `heap-peak` | 119 MB | 166 MB | 185 MB |
| `peak` | 272 MB | 330 MB | 357 MB |
| `watch-peak` | 291 MB | 333 MB | 345 MB |
| `watch-heap-peak` | 116 MB | 121 MB | 126 MB |
| `watch-cores` | 0.021 core | 0.029 core | 0.031 core |

- The log does not stop a start on the 1 GB target: each start of each rung was ready.
- The memory of the process in the watch grows as the logarithm of the log, but the used heap stays almost level. Thus the memory of the log is outside the heap.
- The CPU of the watch also grows as the logarithm of the log: 7.4 millicores more at 188 MiB than at 16 MiB (CAP-96). A second start from the snapshot uses a constant 0.016 core.
- The compositions of alerts add the laws `watch-peak`, `watch-heap-peak` and `watch-cores` as terms with a base of 16 MiB.
- The law `watch-cores` comes from the Lab runs of CAP-107. The other laws of a first start come from older runs, which have no measure `watchCores`. Each law names its runs in `noise.runs`.

### The laws of the open incidents of alerts

The plan is `alerts-start-incidents` (CAP-101). The variable is `incidents`, the open incidents from 0 to 1000, at 10 persons.

| The measure | 0 incidents | 10 incidents | 1000 incidents |
| --- | --- | --- | --- |
| `ready` | 5.7 s | 5.7 s | 6.2 s |
| `peak` | 271 MB | 271 MB | 319 MB |
| `watch-peak` | 281 MB | 286 MB | 370 MB |
| `watch-heap-peak` | 103 MB | 115 MB | 194 MB |
| `watch-cores` | 0.020 core | 0.021 core | 0.085 core |

- Each start of each rung was ready.
- The compositions of alerts add the laws `watch-peak`, `watch-heap-peak` and `watch-cores` as terms with a base of 10 incidents. The other plans have 10 incidents.

## The gate of the laws

The gate tells if new measured values stay in the run ranges of their laws. A pull request that makes a subject slower or larger moves its values out of the ranges. `lawGate` gives the gate, and `lawRead` gives one read.

```ts
import { lawGate } from "@mark1russell7/capacity";

const reads = [{ point: { rate: 1000 }, value: 0.061 }];
const gate = lawGate([{ law, jobs: [{ job: "job 1", reads }, { job: "job 2", reads }] }]);
if (gate.outcome === "block") console.log(gate.reason);
```

- **A read.** A measured value at a load point falls `within`, `high` or `low` against the range `run` of `lawValue`. The option `spread` selects the range of all loads or of one load. A point outside the range of a variable gives no read.
- **A job.** A read of a job that agrees with its law falls on one side with a chance of `(1 - level) / 2` or less. The binomial test of the count of each side gives the p of the job.
- **A side.** `partialConjunction` joins the p of the jobs for the claim "two jobs or more show this side" (`GATE_JOBS`). One job on an odd runner cannot block alone.
- **The family.** `holm` corrects the tests of the two sides of each law at the level 0.01 (`GATE_ALPHA`). A rejected side is a block.
- **The size of the family.** The option `family` sets the count of laws before the reads. The default is the count of cases. A law with no power stays in the family.
- **A low side is a block too.** The subject is faster or smaller than its law, thus the law is out of date. A new fit must replace it.
- **No read.** The function `gateOf` of `@mark1russell7/rigor-bench` joins the laws. A law with fewer than two jobs gives no read. So does a law with too few reads to reject a side. A gate with no law gives no read. It does not pass.

### A second look

A gate with no read can measure more jobs and look again. The level stays at `alpha` over the two looks.

- **No power.** A law is not tested when its best p is above `alpha / (2 × family)`. The best p is the p with each read on one side. It depends only on the counts, thus this choice does not spend the level.
- **More jobs.** A case of a law with no power gets `more` when it gives `again`, the reads of one new job. `more` is the least count of new jobs with which the law can decide, `MAX_MORE_JOBS` at most.
- **The second look.** The option `decided` gives the cases of the first look. Each decided case keeps its outcome. The function tests the other cases with all jobs.
- **The level.** Each law is tested at one look at most. Each look gives a false block with a chance of `alpha` times its share of the tests, or less. The sum is `alpha` or less.
- **The lab.** The job `gate` of the workflow writes the new jobs of each gate with no read. The job `lab-again` measures them on the CPU models of the laws, and the job `gate-final` gives the second look (CAP-122).

### The reads that a job needs

A job with few reads cannot reject a side, also when each of its reads is on that side. More jobs do not correct this. `gateReadsFor(jobs, laws)` gives the least count of reads in each job with which the gate can decide a law.

- **The rule.** It is the least count r for which `jobs` jobs, each with r reads on one side, give a p of `alpha / (2 × laws)` or less.
- **An example.** At 13 jobs and 9 laws, a job needs 3 reads. With 2 reads, the best p is 12 × 0.025² = 0.0075. That is above 0.01 / 18.
- **The use.** A plan of a gate gives each job at least this count of points in the range of each law. The lab examines each gate plan against its law files with this rule.

The caller gives the jobs of each law. Each job measured the subject in the conditions of the law. A job with `noRead` gives no read, for example a job with a noise floor over its limit. The lab gives the jobs, the noise rule and the workflow (CAP-26).

A study used the 8 jobs of the laws of the request rate on the Intel Xeon 6975P-C, at eight rates from 1000 to 30000:

- With no change, no job had more than one read out of a range on one side.
- With 0.01 ms more CPU time for each request, each job had 6 of 8 reads of `cpu.request` above the range.
- With 0.005 ms more, each job had 1 or 2 such reads. That is below a block.

These jobs are the evidence of the laws, thus the study is in sample. The Lab runs of CAP-26 test the gate on new jobs.

## The jobs in service

`inService(stays, options)` gives a bound on the most jobs in service at one time, for each key. A stay is a key, a start and an end. A job can be a CI run, a request or a lease.

```ts
import { inService } from "@mark1russell7/capacity";

const reads = inService([
  { key: "ci.yml@pull", start: 0, end: 10 },
  { key: "ci.yml@pull", start: 2, end: 12 },
  { key: "ci.yml@pull", start: 30, end: 36 },
]);
// reads[0]: { key: "ci.yml@pull", stays: 3, expected: 2, peak: 2 }
// The windows are 0, 2 and 30 minutes. S(0) = S(2) = 1, and S(30) = 0.
```

The model is the law of Little in its general form, with an envelope of the arrivals:

- **The arrivals.** `arrivalWindows(starts)` gives item `j` as the shortest window that holds `j + 1` starts. Item 0 is 0.
- **The stays.** The survival law `S(t)` of the stays comes from `kaplanMeier` of `@mark1russell7/rigor-statistics`. It uses the last 30 stays of each key (`IN_SERVICE_LAST`).
- **A job in progress.** A stay with no end is censored at `now`. The survival law keeps it as a stay of at least that length.
- **The bound.** The jobs that start in the shortest window of `j` starts are all in service at its end with the chance `S(window)`. Thus `expected` is the sum of `S(window j)` over `j`, and `peak` is its ceiling.

The gate of this function reads the CI runs of a repository over 7 days (`test/fixtures/ci-runs.json`). For each of 18 keys, `peak` is from 1 to 2 times the true peak of the runs. An example is 13 against 10 for the pull requests of `lab.yml`.

The lab gives the keys of a repository from its Actions records (`runner-load.main.ts`). The rule `runner-peak` of `@mark1russell7/conventions` takes the values as its option `runs` (CAP-125).

## A workload

A workload is the load on an app: the classes of its requests, each with a rate. It is plain data, thus a workload file is JSON. Its format is `capacity-workload/1`.

| Field | What it is |
| --- | --- |
| `id` | The id of the workload, for example `shop/peak`. |
| `title` | One line that tells a person what the workload is. |
| `classes` | The request classes. Each has an id, a rate and the variables of one request. |
| `levels` | The amounts that the whole app holds at one time, for example the open connections. |
| `source` | The origin of the workload: a plan with a note, or the metrics of an app with a window. |

```json
{
  "format": "capacity-workload/1",
  "id": "shop/peak",
  "title": "The peak hour of a shop",
  "classes": [
    {
      "id": "read",
      "rate": { "value": 900, "unit": "{request}/s" },
      "request": { "reply": { "value": 2, "unit": "KiB" }, "wait": { "value": 5, "unit": "ms" } }
    },
    {
      "id": "write",
      "rate": { "value": 6000, "unit": "{request}/min" },
      "request": { "body": { "value": 4, "unit": "KiB" }, "wait": { "value": 20, "unit": "ms" } }
    }
  ],
  "levels": { "connections": { "value": 400, "unit": "{connection}" } },
  "source": { "kind": "plan", "note": "The forecast of the last week of November." }
}
```

Each amount is an amount of `@mark1russell7/quantity`: a value and a canonical unit. The name of a variable or a level is the id of a law variable, thus a law reads it.

### A class is one point

A class has one value for each variable of its request. Requests of two sizes are two classes.

A law can bend, thus a law at the mean size does not give the mean cost. Give a spread of sizes as more classes, not as one class with a mean.

### What a workload does not have

- A workload does not have the state of an instance, for example the size of its heap or its age. A query gives that state.
- A workload does not have the count of the requests in flight. That count is a rate times a duration, and a law gives the duration.
- A workload does not tell how a level divides between instances. That is a property of the app.
- A workload is not a load schedule. A load schedule of `@mark1russell7/rigor-chaos` is the plan of the arrivals of one measured run.

## The algebra of demands

A demand is the classes and the levels of a workload, with no name and no source. Each operation takes a demand and gives a demand, or a problem. A workload is a demand, thus each operation takes a workload.

| Function | What it gives |
| --- | --- |
| `scaleDemand(demand, by)` | A demand that is `by` times as large: each rate and each level, times `by`. |
| `mergeDemands(first, second)` | The sum of two demands. The rates of one class add, and the levels add. |
| `shareOf(demand, instances, options)` | The demand on one of `instances` equal instances. A level in `options.whole` does not divide. |
| `totalRate(demand, unit)` | The sum of the rates of the classes, in `unit`. |
| `loadPointOf(demand, id, law, given, options)` | The load point of one class for a law. With `options.load` set to `"total"`, the variable `rate` is the total rate. |
| `instancePointOf(demand, law, given)` | The load point of the instance for a law: the total rate and the levels, with no request. |

No operation changes the variables of a request: more clients do not make a request larger.

The sum has the laws of addition:

- The order and the groups of the demands do not change the sum. They can change the unit of an amount, and not the amount.
- The demand `NO_DEMAND`, with no class and no level, is the zero of the sum.
- A scale of a sum is the sum of the scales of its parts.

Property tests hold each of these laws on generated demands, with rates and levels in different units.

Two demands add only when they agree. A class of the two demands has an equal request in each. Rates that count different things do not add, for example `{request}/s` and `{event}/s`.

### From a demand to the value of a law

This example uses a law with the variables `rate`, `body` and `heap`.

```ts
import { lawValue, loadPointOf, shareOf } from "@mark1russell7/capacity";

// The demand on one of four instances, then the cost of one request of the class `write` there.
const share = shareOf(workload, 4);
if (share.tag === "ok") {
  const point = loadPointOf(share.value, "write", law, { heap: { value: 512, unit: "MiB" } });
  // point.value: { rate: 25, body: 4096, heap: 512 }
  if (point.tag === "ok") lawValue(law, point.value);
}
```

`loadPointOf` finds one amount for each variable of the law, and converts it to the unit of the variable:

- The variable `rate` is the rate of the class.
- Each other variable is a variable of the request of the class, a level of the demand, or an amount of `given`.
- The amounts of `given` are the state of an instance, for example the size of its heap.

It gives a problem for a variable with no amount, and for a variable with two amounts.

### A workload from live metrics

`observedWorkload(observation, name)` gives the workload of a window of metrics. An observation has the count of the requests of each class in the window.

```ts
import { observedWorkload } from "@mark1russell7/capacity";

const workload = observedWorkload(
  {
    origin: "https://metrics.example/shop",
    from: "2026-11-18T14:00:00Z",
    to: "2026-11-18T14:05:00Z",
    classes: [{ id: "read", count: { value: 270000, unit: "{request}" }, request: {} }],
    levels: {},
  },
  { id: "shop/observed", title: "The shop from 14:00 to 14:05" },
);
// workload.value.classes[0].rate: { value: 900, unit: "{request}/s" }
```

The rate of a class is its count, divided by the seconds of the window. Thus it is the mean rate of the window. For the load at a peak, give the window of the peak.

## The check of a workload

`checkWorkload(workload)` gives each problem of a workload, with a code and the path of the field. `readWorkload(data)` examines the shape of the data first, then it uses `checkWorkload`.

- Each id is lower-case words. Two classes do not have one id.
- A rate is a count in a unit of time, and it is 0 or more.
- Each amount is a finite value in a canonical unit.
- A variable has units of one kind in each class.
- A name is not a level and a variable. The name `rate` is only the rate of a class.
- A plan has a note. The window of a metrics source goes from a UTC time to a later UTC time.

A workload with no class is correct: an app can have no request.

## The contract of an app

The contract of an app is one record that each app gives to the lab and to the models. The bare subjects of the lab give the same record. The file `capacity-app.json` (`APP_FILE`) at the root of the repository of an app holds its contract, in the format `capacity-app/1`. A repository with more than one subject keeps each contract next to its subject.

| Part | What it tells |
| --- | --- |
| `variables` | Each load variable: its kind, its unit and its range. A `request` variable comes with each request, a `level` stays in the app, and a `store` is in the store at the start. The run gives a `run` variable in its line `amounts`, and no workload sets it. |
| `classes` | Each kind of request: the range of its rate, its request variables and its entry. The entry is a request of HTTP with a path template, or an outside service. |
| `start` | The commands `install`, `check` and `seed`, and the process `run` with its ready signal and its lines. A command is a program and its arguments, with no shell. |
| `services` | Each outside service that the app calls, and the fake that the lab starts in its place. |
| `metrics` | Each live series of the app: a counter or a gauge, its unit and what it measures. |

The entry of a class of HTTP can have a `content`: the format of its body as data. It has the media type and four texts: `open`, `item`, `between` and `close`. `bodyMaker(content, bytes)` gives the bodies at one count of bytes. A body has as many items as fit, and spaces before `close` fill the rest.

| Token | Its value |
| --- | --- |
| `{time.ns}` | The time of the send in nanoseconds from the epoch, as 19 digits |
| `{request.id}` | The id of the request, as 32 hexadecimal digits |
| `{item.id}` | The id of the item, as 16 hexadecimal digits. Only `item` can hold it. |

The id of a series is the name of its metric. A metric with attributes has them after its name, for example `app.requests{app.class="read"}`.

The lab puts a value into each placeholder of a command before the start: `{port}`, `{store}`, `{workload}`, `{service.<id>}` and `{variable.<id>}`. `fillPlaceholders(text, values)` does this, and `requestPath(entry, amounts)` gives the path of a request of HTTP.

### The lines of a run

The field `lines` of `start.run` names the JSON lines of the output of the run that the lab records. Each line has a `kind`, an `ev` and a `title`. The lab keeps each line of the output that is a JSON object with that `ev`.

| Kind | What the lab reads |
| --- | --- |
| `pass` | The end of one pass of the loop of the app. The lab counts the passes in the watch after ready. |
| `write` | One write of the snapshot. The fields `longestMs`, `writeMs`, `rowsMs`, `wallMs` and `cpuMs` give its times in milliseconds. |
| `readings` | One collection of the live metrics. The field `readings` is a list of `SeriesReading`: `{ series, at, value }`. `collectReadings` of `@mark1russell7/otel-ts/pull` gives this list. |
| `amounts` | The amounts of the run variables. The field `amounts` gives each run variable by its id, in its unit. The lab keeps the last line of the watch. |

`APP_LINE_KINDS` is the closed set of the kinds. A run with no line of a kind gives no reading of that kind.

A contract with a `run` variable has a line `amounts`. Only a store or a level variable goes into the seed as `{variable.<id>}`.

```json
"lines": [{ "kind": "pass", "ev": "lab-pass", "title": "The end of a pass of the loop" }]
```

### The check of a contract

`checkApp(app)` gives each problem of a contract, with a code and the path of the field. `readApp(data)` examines the shape of the data first, then it uses `checkApp`.

- Each id is unique in its list. The name `rate` is only the rate of a class.
- Each unit is a canonical unit. Each range goes from a finite amount to the same or a larger amount. A range on the scale `log` starts above 0.
- The rate of a class is a count in a unit of time.
- A request of HTTP sets each request variable of its class, in its path or in its body. The body is in bytes.
- The content of a body has only printable ASCII and the known tokens. The smallest amount of the variable `body` holds one item.
- Each command has a program and a folder in the repository. It holds only the placeholders of its place.
- The run gets its port, the store and the URL of each service. The seed gets the store and sets each store variable. Each fake gets its port.
- The seed can get the amount of a store or a level variable. It writes the state of the app at the point, and the run opens it.
- Each series has the kind and the unit of what it measures. Two series do not measure the same thing.
- Each line of the run has an `ev` that is not empty. Two lines do not have the same kind or the same `ev`.

### The live metrics of an app

`metricsGaps(app)` gives each part of the demand that the live metrics of the app cannot give. A gap is the rate of a class, the total of a request variable, or a level. A contract with no gap gives its whole demand from its metrics.

`observationOf(app, window, readings)` gives the observation of a window from the readings of the series. Then `observedWorkload` gives the workload of the window.

```ts
import { observationOf, observedWorkload } from "@mark1russell7/capacity";
import { readApp } from "@mark1russell7/capacity/schema";

const app = readApp(contractData); // the data of capacity-app.json
if (app.tag === "ok") {
  const window = { origin: "https://metrics.example/shop", from: "2026-11-22T14:00:00Z", to: "2026-11-22T14:01:00Z" };
  const observation = observationOf(app.value, window, [
    { series: "shop_read_total", at: "2026-11-22T14:00:00Z", value: 0 },
    { series: "shop_read_total", at: "2026-11-22T14:01:00Z", value: 54000 },
    // and the readings of the other series of the contract
  ]);
  // observation.value.classes[0].count: { value: 54000, unit: "{request}" }
  // observedWorkload(observation.value, name).value.classes[0].rate: { value: 900, unit: "{request}/s" }
}
```

- The count of a class is the increase of its counter (`counterIncrease`). A value below the value before it is a new start of the process, thus the increase adds the whole value.
- The mean of a request variable is the increase of its total, divided by the count of its class.
- A level is the mean over time of the readings of its gauge (`timeWeightedMean` of `@mark1russell7/rigor-statistics`). The weight of a reading is the time around it, thus a missed reading does not move the mean of a steady level.
- The option `without` names the classes that are not part of the load, for example a class that only the lab drives. Such a class needs no counter.

`liveMeasures(app, window, readings)` gives the live value of each measure, from the series with the target `{ measure }`. A gauge gives its mean over time, or its largest reading for a measure in `options.peak`. A counter gives its increase in each second, and a counter of processor seconds gives busy cores.

`ratesAsLevels(demand)` gives the rate of each class as a level, for a law that reads the rate as a level.

### A workload against its app

`appWorkloadProblems(app, workload)` examines a workload against the contract of its app. Each class of the workload is a class of the app: the class that its field `of` names, or else its id. Thus a workload can have two classes of one class of the app, for example small reads and large reads.

The rates, the amounts and the levels of the workload are in the ranges of the app. Each class of the workload gives each request variable of its class of the app.

## The composition of laws

A composition gives one measure of a subject as a sum of laws over a demand. Layer 1 is the CPU of a bare Node server. Layer 2 is layer 1 plus the cost of the service runner.

```json
{
  "format": "capacity-composition/1",
  "id": "runner/cpu",
  "title": "The CPU of a server on the service runner",
  "subject": "runner",
  "measure": { "id": "cpu", "unit": "{core}" },
  "terms": [
    { "composition": "node-http/cpu" },
    { "law": "runner/reply/cpu", "over": "each" }
  ]
}
```

Each term gives parts, and the value is the sum of the parts.

| Term | Its parts |
| --- | --- |
| `{ "law": id, "over": "each" }` | One part for each class of the demand, at the load point of the class |
| `{ "law": id, "over": ["read", "write"] }` | One part for each class in the list |
| `{ "law": id, "over": "instance" }` | One part at the load point of the instance, for example the memory of the process |
| `{ "composition": id }` | The value of the composition `id` over the same demand |

Each term can have a `factor`, a finite number other than 0. A law term over classes can have `"load": "total"`. Then the variable `rate` of the law is the total rate, not the rate of the class. Use it when the cost of one request changes with the load of the whole process. The garbage collection is an example.

### A term with a base gives a change

A ladder measures one level and holds the other levels at a base point. A law of that ladder gives the whole value at its level, not the part of its level. Thus two such laws do not add. A term with a `base` gives the change of its law from the base point:

```json
{ "law": "alerts-runtime/alerts-start-persons/xeon-6975p-c/main/first/watch-peak", "over": "instance", "base": { "persons": { "value": 10, "unit": "{person}" } } }
```

- The value is the law at the load point, less the law at the base point. The base point is the load point with the amounts of `base`.
- The term gives two parts: the part at the load point, and the part at the base point with the weight times -1. The part at the base point has `base: true`.
- The two parts read the same replicate in each row. Thus the doubt of the constant of the law cancels, and the interval is the interval of the change.
- A demand and a state with no amount of a variable of `base` stay at the base point. Then the change is exactly 0.
- The model of a sum of changes says that the levels add. The test of that model is CAP-67, the levels of alerts together.

### A term with an idle measure adds the idle base

A law with the condition `idle` "net" gives the value less the idle base of its process. A sum of net values alone is too low by that base. A term with an `idle` adds one idle measure of the law:

```json
[
  { "law": "bare/cost", "over": "each" },
  { "law": "bare/cost", "over": "instance", "idle": "cpu.rate" }
]
```

- The name is a measure of the field `idle` of the law, for example `cpu.rate` or `memory.own.high`.
- The term has the scope `instance`. Each instance has one idle base for all of its classes, thus the scale rule counts it in each instance.
- The part names its measure in `idle`. The amount has no doubt of its own, thus its interval is its value.
- A layer over a different layer has its own idle base. It adds its own idle measure, and it adds the idle measure of the lower layer with the `factor` -1.
- A composition with a net law and no idle measure is a problem with the code `term`. A term with a `base` needs none, because the idle base cancels in its change.

### The units tell the weight of a part

The weight of a part is the number that multiplies the value of its law. The quotient of the unit of the composition and the unit of the law decides it.

- A quotient with no dimension needs no rate. A law in `MiB` gives `GiB` times `1/1024`.
- A quotient that is a rate needs the rate of the part. A law in `{core}·ms/{request}` gives `{core}` times the rate of its class in `{request}/ms`.
- A different quotient is a problem. CPU time does not give memory, and a rate of `{event}/s` does not give a count of requests.

The unit of a composition is canonical. It is not a level, for example `dB`, and not an absolute temperature, because the values of these units do not add.

### Each interval goes through the sum

```ts
import { compositionValue } from "@mark1russell7/capacity";

const cpu = compositionValue(layer2, { laws, compositions: [layer1] }, workload, { level: 0.95 });
// cpu.value.value: the CPU of the instance, in {core}
// cpu.value.parts: the part of each term and each class, with its weight
```

- Replicate `i` of the composition is the sum of row `i` of each law, each times its weight. Thus the interval is the share `level` of these sums. The count of rows is the least count of the laws that the composition reads.
- The range `run` is the interval plus the change from the interval to the run of each part. This sum is exact when the noise of the parts moves together. For independent noise it is wider than the true range, thus it is on the safe side for a limit.
- A factor less than 0 changes the ends of each range of its part.
- The value is an extrapolation, with `extrapolated` true, when a part reads a variable outside the range of its law.

Row `i` of each law is one draw of the doubt of that law. Laws from separate fits have independent rows.

The sum has the laws of a linear map, and property tests hold each of them:

- A factor on each term scales the value, the interval, the run and the replicates. A factor less than 0 turns each range.
- The order of the terms does not change the value.
- A nested composition gives the value of its terms in line, times its factor.
- A composition of constant costs scales with the demand, and the sum of two demands gives the sum of the values.

### The factor of retries

A client that tries again multiplies the load of a service. `retryFactor(failure, tries)` gives the factor: the mean count of tries for each request, `(1 − f^n) / (1 − f)`. The factor is `n` when each try fails.

```ts
import { retryFactor, scaleDemand } from "@mark1russell7/capacity";

retryFactor(0.1, 3); // 1.11
const more = scaleDemand(demand, retryFactor(0.1, 3)); // the demand of the service with the retries
```

- `retryLoad(failure, tries)` gives the load for each good answer. `arrivals` is the count of tries that arrive at the service for one good answer: `1 / (1 − f)`. The count of tries is not in it, and `answered` is the share of the requests with a good answer.
- The factors of layers multiply. Three layers with 3 tries send 27 requests when each try fails.
- The function takes each failure as independent. In an overload, more load makes more failures. Thus the factor is the least load of an overload.

`lawChange(law, from, to)` gives the change of a law between two load points, with its interval. Each replicate gives the two values. Thus a doubt that they share goes out. The lab divides the change by a count to get the cost of one check or of one retry.

### The variables together

A ladder moves one load variable, and a composition of ladders adds the changes. These functions tell if that sum is correct when all the variables move together:

- `ladderComposition(name, first, others)` gives the composition: the first law, and the change of each other law from its base.
- `heldOutCheck(composition, catalog, points)` compares the composition with points that no law used. Each demand gives one read: the median of its jobs against the range of one more measured value. The check has the count of the reads inside, the p of the count (a binomial test) and the flag `holds`.
- `pairLaw(check, points, options)` tries each pair of variables with the term `scale · (a − a0) · (b − b0)`. It ranks the pairs by their held-out error. The p of each pair has the Holm correction. When the best pair helps, it gives the variables, the form, the constant and the replicates of a law.
- `variableRanking(points, options)` gives the share of the variance of each variable, alone and with its products (the Sobol indices).

The term of a pair is 0 where one of the two variables is at its base. Thus it changes no ladder.

### The check of a composition

`checkComposition(composition)` gives each problem of a composition, with a code and the path of the field. `readComposition(data)` examines the shape of the data first.

- Each id is lower-case words, and the title is not empty.
- A composition has one term or more. A list of classes is not empty, and it has each class one time.
- A term over the instance does not read the rate of a class.
- A base names one variable or more. Each name is a name, not `rate`, and each amount is finite.
- A composition does not name itself.

`compositionValue` also finds these problems:

- A missing law or composition, and a cycle of compositions.
- A base that names a variable that its law does not have, or an amount in a unit that does not convert.
- Two records with one id.
- A law with too few replicates for the level. Each problem of a part has the path of its term in front, for example `terms[0].write.rate`.

### The compositions of the service runner

The folder `compositions` holds the composition files: `compositions/<subject>/<cpu>/<measure>.composition.json`. Each term names a law file of the folder `laws`.

| Composition | Its terms |
| --- | --- |
| `node-http/xeon-6975p-c/cpu` | The law `cpu.request` of the plan `rate`, over each class, at the total rate |
| `node-http/xeon-6975p-c/memory` | The law `memory.high` of the plan `rate`, over the instance |
| `node-http-service/xeon-6975p-c/cpu` | The composition `node-http/xeon-6975p-c/cpu`, and the law `cpu.request.overhead`, over each class, at the total rate |
| `node-http-service/xeon-6975p-c/memory` | The composition `node-http/xeon-6975p-c/memory`, and the law `memory.high.overhead`, over the instance |

The CPU is in `{core}`, and the memory is in MiB. A demand has one class at the rate. Each interval holds 0.95 of the replicates.

| Measure | Requests each second | Layer 1 | Layer 2 | The part of the runner | Its share of layer 2 |
| --- | --- | --- | --- | --- | --- |
| CPU | 100 | 0.027 [0.026, 0.028] | 0.050 [0.048, 0.052] | 0.023 [0.022, 0.025] | 46 % |
| CPU | 1000 | 0.090 [0.089, 0.092] | 0.234 [0.228, 0.241] | 0.144 [0.138, 0.149] | 61 % |
| CPU | 2000 | 0.131 [0.129, 0.133] | 0.365 [0.360, 0.372] | 0.235 [0.229, 0.241] | 64 % |
| CPU | 4000 | 0.189 [0.187, 0.192] | 0.553 [0.545, 0.561] | 0.364 [0.356, 0.371] | 66 % |
| CPU | 8000 | 0.276 [0.274, 0.279] | 0.791 [0.757, 0.827] | 0.515 [0.481, 0.551] | 65 % |
| Memory | 100 | 30.1 [30.0, 30.1] | 31.1 [30.8, 31.5] | 1.1 [0.8, 1.4] | 3 % |
| Memory | 1000 | 30.1 [30.1, 30.2] | 40.0 [39.8, 40.3] | 9.8 [9.7, 10.2] | 25 % |
| Memory | 2000 | 30.2 [30.2, 30.2] | 40.5 [40.3, 40.8] | 10.3 [10.1, 10.7] | 25 % |
| Memory | 4000 | 30.3 [30.3, 30.4] | 40.8 [40.4, 41.2] | 10.5 [10.1, 10.8] | 26 % |
| Memory | 8000 | 30.6 [30.6, 30.7] | 40.1 [39.8, 40.6] | 9.5 [9.2, 9.9] | 24 % |

- **The runner uses more CPU than the server.** From 1000 requests each second, the part of the runner is approximately 1.5 to 2 times the CPU of the bare server.
- **The CPU laws read the total rate.** The CPU time of one request falls as the load of the process increases, thus each class reads the total rate.
- **The sum holds only over one base.** An overhead law is a difference in one job. Thus its composition adds it to the laws of its base subject, with the same conditions.
- **The range of layer 2 is 100 to 8000 requests each second**, the range of the overhead laws. The laws of layer 1 go to 36000.

A test reads each composition file with `readComposition`. The id of each composition is its path. It has a value at each end of the range of its laws, with no extrapolation. A test also holds the part of the runner above 0 at each end of the range.

### The compositions of alerts

| Composition | Its terms |
| --- | --- |
| `alerts-runtime/xeon-6975p-c/cpu` | The law `watch-cores` of the plans `alerts-start-event`, `alerts-start-persons`, `alerts-start-feeds`, `alerts-start-log` and `alerts-start-incidents`, over the instance |
| `alerts-runtime/xeon-6975p-c/memory` | The law `watch-peak` of the same five plans, over the instance |
| `alerts-runtime/xeon-6975p-c/heap` | The law `watch-heap-peak` of the same five plans, over the instance |

- The law of the events gives the whole value. Its variable `event` is a level of the demand, in `{event}/s`.
- The laws of the persons and the feeds are terms with a base: 10 persons and 10 feeds, the base point of the ladders.
- The laws of the log are terms with a base of 16 MiB, for the memory, the heap and the CPU.
- A demand of alerts is `{ classes: [], levels: { event, persons, feeds, log } }`. A scale of the demand scales each level in it.
- A level that does not grow with the load goes in the option `given` of the query. An example is 2 persons when the events grow.
- A demand with only `event` gives the values of the compositions before CAP-37.

## An instance type

An instance type is one size of a machine or a container: the amount of each resource of one instance. It is plain data, thus an instance file is JSON. Its format is `capacity-instance/1`.

| Field | What it is |
| --- | --- |
| `id` | The id of the instance type, for example `container/small`. |
| `title` | One line that tells a person what the instance type is. |
| `resources` | The amount of each resource, by its name. Each amount is above 0. |

```json
{
  "format": "capacity-instance/1",
  "id": "container/small",
  "title": "A container with 2 cores and 4 GiB of memory",
  "resources": {
    "cpu": { "value": 2, "unit": "{core}" },
    "memory": { "value": 4, "unit": "GiB" },
    "network": { "value": 1, "unit": "Gbit/s" }
  }
}
```

Three names have one meaning in each instance. A resource with one of these names is in a unit that converts to the unit of this table:

| Resource | Unit | What it is |
| --- | --- | --- |
| `cpu` | `{core}` | The CPU time that the instance gives in a unit of time. |
| `memory` | `B` | The memory of the instance. |
| `network` | `bit/s` | The rate of the network of the instance. |

An instance can have more resources, for example `disk`. No resource is necessary by name: a limit names the resource that it reads.

An instance is the resources with no name, as a demand is the load of a workload with no name. `loadPointOf` takes the resources as `given`, for a law that has a resource as a variable.

## Limits

A limit is a ceiling on one measure, with headroom. A limit set is a list of limits with a name. It is plain data, thus a limits file is JSON. Its format is `capacity-limits/1`.

| Field | What it is |
| --- | --- |
| `id` | The id of the limit, for example `cpu`. |
| `measure` | The id of the measure that the limit holds, for example `cpu` or `latency.p99`. |
| `ceiling` | The amount that the measure does not pass: a fixed amount, or a resource of the instance. |
| `headroom` | The share of the ceiling that stays free: 0 or more, and below 1. |

```json
{
  "format": "capacity-limits/1",
  "id": "web/default",
  "title": "The limits of a web service",
  "limits": [
    { "id": "cpu", "measure": "cpu", "ceiling": { "kind": "resource", "resource": "cpu" }, "headroom": 0.3 },
    { "id": "memory", "measure": "memory", "ceiling": { "kind": "resource", "resource": "memory" }, "headroom": 0.2 },
    { "id": "sent", "measure": "network.tx", "ceiling": { "kind": "resource", "resource": "network" }, "headroom": 0.5 },
    {
      "id": "latency",
      "measure": "latency.p99",
      "ceiling": { "kind": "amount", "amount": { "value": 200, "unit": "ms" } },
      "headroom": 0.1
    }
  ]
}
```

The amount of a limit is its ceiling, times 1 less the headroom. On the instance above, the limit `cpu` has the amount 1.4 cores, and the limit `latency` has the amount 180 ms.

A ceiling that is a resource follows the instance: a larger instance gives a larger amount. A ceiling that is a fixed amount is equal on each instance.

A limit set names no instance. Thus one limit set serves each instance type.

### The limits files of the gates

The folder `limits` holds the limits files that the lab gives from CI runs. The CI gate of an app reads its file at a commit of this repository.

| File | The gate | How the lab gives it |
| --- | --- | --- |
| `limits/alerts-start-gate.limits.json` | The start of alerts: the used heap, the peak of the resident set and the time to ready, at two sizes of the log and at 40000 routes | The plan `alerts-start-gate` and the command `start-limits.main.ts`. The README of the lab tells them. |

Each point of a start limits file holds one limit set of the format `capacity-limits/1`. A test of the lab reads the file.

### The instance files

The folder `instances` holds the instance files, one instance type in each file. The id of each type is its path. A test reads each file with `readInstance`.

| Instance type | CPU | Memory | Heap | Where the amounts come from |
| --- | --- | --- | --- | --- |
| `small-cloud-1gb` | 0.25 core | 676 MB | 556 MB | A small cloud machine with 1 GB that runs alerts. Its CPU is the baseline share of a shared core. Its memory is the free memory before the start of alerts. |
| `lab-target-1gb` | 2 cores | 1011 MB | 556 MB | The target of the lab: the limits of its container and the heap limit of V8 |

The limits file `limits/alerts-scale.limits.json` holds the limits of one copy of alerts:

| Limit | Ceiling | Headroom | Why |
| --- | --- | --- | --- |
| `cpu` | The CPU of the instance | 0.3 | The baseline of a shared core is a mean. A burst of events needs more for a short time. |
| `memory` | The memory of the instance | 0.2 | The law gives the peak of a watch of 180 s. A longer run and a larger log give higher peaks. |
| `heap` | The heap limit of V8 | 0.2 | The same reason as the memory |

### What an instance type and a limit do not have

- An instance type does not have a price. A price list is a different file, because prices change and sizes do not ([The cost in money](#the-cost-in-money)).
- A limit does not name a request class. The query that reads the limit gives the value of each measure.
- A limit is not a floor: no limit keeps a measure above an amount.

## The use of a limit

| Function | What it gives |
| --- | --- |
| `limitAmount(limit, instance)` | The amount of a limit on an instance: the ceiling less the headroom. |
| `limitUse(limit, instance, value)` | The share of that amount that a value takes, and if the limit holds. |
| `limitUses(limits, instance, values)` | The use of each limit, from the largest use to the smallest. |

```ts
import { limitUses } from "@mark1russell7/capacity";

// 900 requests in each second, with 0.5 core-milliseconds for each request.
const uses = limitUses(limits.limits, instance, {
  cpu: { value: 450, unit: "{core}·ms/s" },
  memory: { value: 2.88, unit: "GiB" },
  "network.tx": { value: 50, unit: "Mbit/s" },
  "latency.p99": { value: 45, unit: "ms" },
});
// uses.value[0]: { limit: "memory", measure: "memory", value: { value: 2.88, unit: "GiB" },
//   amount: { value: 3.2, unit: "GiB" }, use: 0.9, holds: true }
```

- A use is the value, divided by the amount of the limit. A limit holds when its use is 1 or less.
- The first use of `limitUses` is the limit that binds: the limit nearest to its amount, or the furthest above it.
- The value converts to the unit of the ceiling. A value in a unit of a different kind is a problem.
- A limit with no value is a problem, not a limit that holds.
- Two limits with equal uses keep the order of the list.

Property tests hold the laws of the use on generated limits, instances and values, with amounts in different units:

- The use follows a scale of the value, and the inverse of a scale of the ceiling.
- The use does not change with the unit of the value, or with the unit of the ceiling.
- The use, times 1 less the headroom, is the value divided by the ceiling.
- A larger instance divides the use of each resource ceiling, and it does not change the use of a fixed ceiling.
- The order of the limits does not change the use of a limit.

Two controls show that these tests find a wrong use: one use that does not read the units, and one that keeps no headroom.

## The check of an instance type and a limit set

`checkInstance(type)` and `checkLimits(set)` give each problem, with a code and the path of the field. `readInstance(data)` and `readLimits(data)` examine the shape of the data first.

- Each id is lower-case words. The name of a resource starts with a lower-case letter, and it has only letters and digits.
- An instance has one resource or more. Each resource is a finite amount above 0, in a canonical unit.
- The resources `cpu`, `memory` and `network` convert to their units.
- A headroom is 0 or more, and below 1.
- A fixed ceiling is a finite amount above 0, in a canonical unit.
- Two limits do not have one id. Two limits can hold one measure.

A limit set with no limit is correct. `instanceProblems(instance)` and `limitProblems(limit)` examine an instance and a limit that are not in a file.

## The scale rule

A scale model holds an instance, its limits, a composition for each measure of a limit, and the catalog of the compositions.

| Function | What it gives |
| --- | --- |
| `scaleRule(model, demand, options)` | The lowest count of instances that holds each limit at the demand, the limit that binds, and the load of the next step. |
| `countReach(model, count, demand, options)` | The highest load that a count of instances holds, as a factor of the demand, and the limit that breaks first. |
| `scaleLadder(model, demand, range, options)` | The two queries at each factor of the demand in a range, from one search for a demand that divides. |

```ts
import { scaleRule } from "@mark1russell7/capacity";

const model = { instance, limits: limits.limits, compositions: [cpu, memory], catalog };
const rule = scaleRule(model, workload, { whole: ["heap"] });
// rule.value.count: { value: 5, interval: { low: 5, high: 6 } }
// rule.value.binding: "cpu"
// rule.value.next.factor.value: 1.11, thus 5 instances hold 1.11 times the demand.
```

- The demand divides between the instances, as in `shareOf`. A level in `options.whole` does not divide.
- With a name in `whole`, the ladder has one search for each count of `reachAt`, and it keeps that search. Each `ruleAt` searches one time.
- Each larger count also holds each limit. A null count is more than `options.most` instances, 2 to the power 20 when the options give none.
- The binding limit needs the most instances. It is null when one instance holds each limit.
- `next` is the reach of the count. The factor of `next` is the load where the service needs one more instance.
- A count and a factor have an interval from the replicates of the laws. Row `i` of each limit reads row `i` of each law, thus the rows pair.
- The field `binds` of each limit is the share of the replicates where that limit binds.
- When one instance holds each limit in a replicate, the limit with the largest use binds there. Thus the shares of `binds` add to 1.
- The flag `extrapolated` tells that a law reads a variable outside its range at the count.
- The flag `edge` tells that a composition has no value past the count, and that the edge sets the count.

The interval tells the doubt of the laws. It does not tell the noise of one run. The headroom of a limit holds that noise.

The search reads a grid along the share of one instance, `1 / n`, on a log scale. A bisection then finds each crossing. Two crossings in one step of the grid can hide the first.

Tests hold the scale rule and the reach against each other on generated demands: the count holds the load, and one instance less does not.

### The scale rule for infrastructure code

`scalePolicy(name, model, loads, options)` gives the scale rule as a record that infrastructure code reads. The `loads` are the lowest and the highest load of the whole service. The record is plain data, and its format is `capacity-scale/1`.

| Field | What it is |
| --- | --- |
| `instance` | The size of one instance: the id of its instance file and its resources |
| `count` | The lowest and the highest count of instances |
| `steps` | Each metric that adds an instance: the measure of one instance, its threshold, and the threshold as a share of the ceiling |
| `extrapolated` | True when a law reads a variable outside its range at one of the loads |
| `source`, `loads`, `given`, `whole`, `least` | The inputs of the rule |

- A count is the high end of the interval of `scaleRule` at its load. Thus it holds each limit in the doubt of the laws.
- `options.least` is the smallest count that the owner accepts, for example 2 for two failure domains.
- A threshold is the ceiling of a limit, less its headroom. Add an instance when the mean of the metric over the instances is above it.
- A policy with one count has no step. A load that no count holds gives a problem, because the next step is a larger instance.
- `readScalePolicy` reads a policy file, and `checkScalePolicy` gives each problem of a policy.

OpenTofu reads a policy file with `jsondecode`:

```hcl
locals {
  scale = jsondecode(file("web.scale.json"))
}

resource "kubernetes_horizontal_pod_autoscaler_v2" "web" {
  metadata { name = "web" }
  spec {
    min_replicas = local.scale.count.low
    max_replicas = local.scale.count.high
    scale_target_ref {
      api_version = "apps/v1"
      kind        = "Deployment"
      name        = "web"
    }
    dynamic "metric" {
      for_each = local.scale.steps
      content {
        type = "Resource"
        resource {
          name = metric.value.metric
          target {
            type                = "Utilization"
            average_utilization = floor(100 * metric.value.share)
          }
        }
      }
    }
  }
}
```

The percentage of that autoscaler is a share of the request of the container. Thus set the request of the container to the resource of `instance`.

The file `limits/alerts.scale.json` is the policy of alerts on the small cloud machine, for 0.62 to 8 events each second at 1000 open incidents. The copies of alerts are replicas, so the events are whole. The policy is 1 copy with no step. Past 8.1 events each second, the interval of the laws reaches the memory limit, and the next step is a larger instance. The command `start-line.main.ts policy` of the lab writes the file, and a test holds it equal to the laws.

### The scale rule of alerts

The test `src/scale-files.test.ts` reads the laws, the compositions, the instance files and the limits of alerts (CAP-37). The query `countReach` gives the highest rate of events that one copy holds. The laws are of alerts `a1709b9`, after AL-172.

| Instance type | Limits | The rate of one copy, events each second | The limit that binds first | The next limits |
| --- | --- | --- | --- | --- |
| `small-cloud-1gb` | The limits file | 18.4 [16.1, 21.4] | `memory` | `heap` at 41.6, `cpu` at 45.1 |
| `small-cloud-1gb` | No headroom | 28.2 [24.6, 33.0] | `memory` | `cpu` at 166, `heap` at 362 |
| `lab-target-1gb` | The limits file | 41.6 [37.1, 52.6] | `heap` | `memory` at 51.6 |
| `lab-target-1gb` | No headroom | 115 [87.8, past the search] | `memory` | `heap` at 362 |

- On the small cloud machine, the memory binds first, at less than half of the rate where the heap binds.
- On the lab target with the limits file, the heap binds first in 84 % of the replicates, and the memory in 16 %.
- The laws of the events end at 70 events each second. Thus each reach past 70 is an extrapolation.
- The lab target with no headroom is not correct past 70. 5 starts reached the heap limit of V8 at the rungs 60 and 70, but a failed start gives no reading. Thus the heap laws see only the starts that fit. The next Lab run of the events gives these starts as lower bounds (CAP-103).
- Each law is of the Intel Xeon 6975P-C. The CPU of the cloud machine is a different model, thus its CPU reach is a forecast.
- Each law is at the base point of the ladder: 16 MiB of log, 10 feeds, 10 persons and 10 incidents.

The persons, the feeds, the incidents and the log are levels too. A query scales one level, and the option `given` holds the others.

| Instance type | Limits | The load of the query | The reach of one copy | The limit that binds first | The next limits |
| --- | --- | --- | --- | --- | --- |
| `small-cloud-1gb` | The limits file | The events, with 2 persons and 5 feeds | 18.9 [16.5, 22.0] events each second | `memory` | `heap` at 42.5, `cpu` at 48.0 |
| `small-cloud-1gb` | The limits file | The persons, with 0 events | 287 [281, 296] persons | `cpu` | `memory` at 1080, `heap` at 2477 |
| `small-cloud-1gb` | The limits file | The feeds, with 0 events | 5668 [4415, 6271] feeds | `memory` | `cpu` at 8490, `heap` at 12468 |
| `small-cloud-1gb` | The limits file | The open incidents, with 0 events at the live setup | 2790 [2602, 2979] incidents | `cpu` | `memory` at 4150, `heap` at 19478 |
| `small-cloud-1gb` | No headroom | The persons, with 0 events | 474 [466, 485] persons | `cpu` | `memory` at 1988, `heap` at 3924 |
| `lab-target-1gb` | The limits file | The persons, with 0 events | 2477 [2401, 2568] persons | `heap` | `memory` at 3038, `cpu` at 5049 |
| `lab-target-1gb` | No headroom | The persons, with 0 events | 3924 [3717, 4167] persons | `heap` | `memory` at 4881, `cpu` at 8199 |

- At the base log of 16 MiB, 2 persons and 5 feeds hold more events than the base point of 10 and 10: 18.9, not 18.4.
- On the small cloud machine, the CPU of the persons binds first. The CPU of the watch grows as a power of the persons, with the exponent 0.74.
- With no headroom on the lab target, the heap binds at 3924 [3717, 4167] persons. Each job of the lab started with 3000 persons and stopped on the heap with 10000.
- The law of the persons ends at 3000, and the law of the incidents ends at 1000. Thus a reach past these values is an extrapolation.
- At the live setup with 1000 open incidents, the memory is 408 MB, below the limit of 541 MB. Thus each count of incidents of the law fits.

#### The log

The log is a level too. Each query has 2 persons and 5 feeds in `given`, and the log in `given` for the events.

| The log | `small-cloud-1gb`, the limits file | `small-cloud-1gb`, no headroom | `lab-target-1gb`, the limits file | `lab-target-1gb`, no headroom |
| --- | --- | --- | --- | --- |
| 16 MiB, the base point | 18.9 [16.5, 22.0], `memory` | 28.8 [25.1, 33.7], `memory` | 42.5 [37.9, 57.5], `heap` | 117 [89.3, past], `memory` |
| 64 MiB | 17.2 [15.0, 19.9], `memory` | 27.0 [23.6, 31.5], `memory` | 42.3 [33.7, 54.9], `heap` | 110 [85.1, past], `memory` |
| 128 MiB | 16.3 [14.3, 18.9], `memory` | 26.1 [22.8, 30.4], `memory` | 42.1 [32.6, 51.1], `heap` | 106 [82.8, past], `memory` |
| 188 MiB, the live store | 15.8 [13.8, 18.4], `memory` | 25.7 [22.3, 29.9], `memory` | 40.6 [32.0, 49.4], `memory` | 104 [81.6, past], `memory` |
| 256 MiB | 15.4 [13.5, 17.9], `memory` | 25.3 [22.0, 29.4], `memory` | 38.9 [31.6, 47.9], `memory` | 102 [80.7, past], `memory` |
| 382 MiB, the largest log of the contract | 14.9 [13.0, 17.3], `memory` | 24.8 [21.6, 28.8], `memory` | 36.8 [31.1, 46.0], `memory` | 100 [79.4, past], `memory` |

Each cell is the events each second of one copy and the limit that binds first.

- The live store had a log of 197,156,864 B (188 MiB) on 2026-11-22. At that log, one copy on the small cloud machine holds 15.8 events each second, not 18.9.
- The memory of the watch grows as the logarithm of the log. Thus the reach falls slowly over the log.
- With no events, each log of the contract fits on the small cloud machine. At 382 MiB, the memory is 336 [328, 343] MB, below the limit of 541 MB.
- On the lab target with the limits file, the log moves the first limit from the heap to the memory between 128 MiB and 188 MiB.
- The cells with no headroom on the lab target are past 70 events each second, thus they are extrapolations (CAP-103).

#### The check against the cloud copy

The live setup has 2 persons, 5 feeds and the live log. At 0.01 event each second, the compositions give these values. The test `src/scale-files.test.ts` holds them.

| Measure | Value | Interval |
| --- | --- | --- |
| `memory`, the highest memory of the process | 324 MB | [316, 331] MB |
| `heap`, the highest used heap | 122 MB | [117, 136] MB |

A 24 h series of the cloud copy measured its resident set each 5 minutes (AL-190, from 2026-11-25). The first 10 minutes of each child are not in this table.

| The child of the series | The build of alerts | Hours | The resident set |
| --- | --- | --- | --- |
| 1 to 3 | Before AL-172 | 9 | 323 MB to 486 MB |
| 4 | After AL-172 | 12.3 | 312 MB to 406 MB, median 368 MB |
| 5 | After AL-172 | 0.3 | 344 MB to 392 MB |

- The rule before AL-172 gave 473 [462, 484] MB. The highest value of the children 1 to 3 was 486 MB.
- The rule after AL-172 gives 324 MB. The median of the child 4 is 368 MB, and its highest value is 406 MB. Thus the rule is low by approximately 44 MB.
- The small cloud machine gives 676 MB to the app. With 20 % of headroom, the limit is 541 MB. The highest value of the child 4 is below it.

##### The cause of the gap: the open incidents (CAP-104)

The live setup of the rule had 10 open incidents, the base of the incidents law. The cloud copy had more than 800. The copies import the reports of each other, and the cloud config is the same as the home config. Thus the home log gives the open incidents of the cloud copy. The home log of 2026-11-25 and 2026-11-26 gave these counts, with the fold of alerts at each hour. A live incident is an open incident that is not retired. The rule has 66 feeds, the feeds of the home copy in that time.

| The hour (UTC) | Open incidents | Live incidents | The median of the hour in the series | The rule at the live incidents |
| --- | --- | --- | --- | --- |
| 11-25 18:00 | 1176 | 840 | 364 MB | 402 MB |
| 11-26 00:00 | 1292 | 860 | 353 MB | 403 MB |
| 11-26 03:00 | 1320 | 879 | 363 MB | 404 MB |
| 11-26 08:00 | 1492 | 1203 | 358 MB | 423 MB, an extrapolation |
| 11-26 13:00 | 1814 | 1537 | 395 MB | 440 MB, an extrapolation |

- **The cause.** The open incidents explain the gap and the rise. The live incidents rose from 879 to 1537 between 03:00 and 13:00. In that time, the resident set of the child 4 rose by 32 MB, approximately 0.049 MB for each incident. The incidents law gives 0.055 MB for each incident.
- **Not the hours.** The child 3 operated for 7 hours at night with a flat resident set, and its live incidents stayed between 840 and 860. Thus the age of the process does not cause the rise.
- **Not the feeds.** The rule gives 3 MB more at 74 feeds than at 5 feeds.
- **The rule is high at the live incidents.** At each hour, the rule at the live incidents is 38 MB to 66 MB above the median of the hour. The rule gives the highest memory of a start and its watch, and the series has no value of the first 10 minutes of a child.
- **The end of the law.** The incidents law ends at 1000 incidents. Thus the rule at more incidents is an extrapolation. CAP-135 measures the incidents up to 3000.

##### The memory of the fold goes away (CAP-110)

After a change of the snapshot key, alerts folds the full log. At the live log, a start with that fold holds 42 MB more than a start from the snapshot. The series tells if this memory stays.

| The hour after the start | A child with a new key | A child that starts from the snapshot |
| --- | --- | --- |
| 0 | 389 MB | 353 MB to 364 MB |
| 1 | 363 MB | 353 MB to 364 MB |
| 2 | 358 MB | 353 MB to 364 MB |
| 3 | 355 MB | 353 MB to 364 MB |

- **The answer.** The memory of the fold goes away in approximately 1 to 2 hours. The two children had different builds of alerts, thus this is one comparison and not a law.
- **The rule agrees with it.** The rule without the memory of the fold gives 362 MB at 879 live incidents and 398 MB at 1537. The medians of the series are 363 MB and 395 MB. The test `src/scale-files.test.ts` holds the two values.
- **No second start is necessary.** The deploy command of alerts folds the log in its own process while the runtime is stopped. Then the runtime starts from the new snapshot.
- **The rule keeps the first start.** A start can fold the full log in its own process in some cases: a broken snapshot, or a new source. The rule gives the highest memory, thus it keeps the term `first`.

#### The scale line

The file `limits/alerts-scale.line.json` gives these reaches as data. Its format is `capacity-line/1`. An app reads the file in its configuration check, and it fits no law. Each point is one instance file, with its CPU, its memory ceiling and its heap limit. For each variable, the point has one hold with 0 events:

| Field | What it is |
| --- | --- |
| `hold` | The amount to use: the low end of the interval, and not past the end of the laws |
| `low`, `estimate` | The low end of the interval and the estimate of the reach, or null past the search |
| `binding` | The limit that binds first |
| `end` | The end of the laws of the variable |
| `extrapolated` | True when the estimate is past the end of the laws. Then the reach is a forecast, and `hold` stays at the end of the laws. |

| Instance type | Persons | Feeds | Open incidents |
| --- | --- | --- | --- |
| `small-cloud-1gb` | 281, `cpu` | 4415, `memory` | 1000, the end of the laws |
| `lab-target-1gb` | 2401, `heap` | 10000, the end of the laws | 1000, the end of the laws |

- Each hold is for one variable alone. The other variables stay at the base point of their laws. A copy that is near two holds at the same time needs its own query.
- The hold of the open incidents is the end of their law. New laws up to 3000 incidents move it.
- The command `start-line.main.ts line` of the lab writes the file. A test of the lab fails when the file is not the line of the laws, the compositions and the limits.

#### A second copy

A copy of alerts is one runtime on one computer. Each copy loads the same configuration, fetches each source with its own account and keeps its own log. Thus the copies are replicas for failover (AL-16 of alerts), and no event divides between them.

- **The events are whole.** The rule gives `whole: ["event"]` to `scaleRule` and `countReach`. Then 2 copies on the small cloud machine hold 18.4 events each second, the same as one copy.
- **A second copy adds no events.** At 25 events each second, no count of copies holds the load. A rule that divides the events gives 2 copies, and that count is wrong. The test `src/scale-files.test.ts` holds the two answers.
- **The step past the reach of one copy is a larger instance.** The count of copies comes from the failure domains, not from the load.
- **One copy on each computer.** The lock of the home folder stops a second runtime on one folder, because SQLite has one writer. A second folder on one computer needs its own ports, its own accounts and the memory of a second start.
- **The model.** A name in `whole` is a level or the id of a class. Thus the rule of a replicated service with request classes also keeps each rate whole.

#### The live load

The home copy of alerts gave the counts of its log on 2026-12-02, for the 7 days to 04:02 UTC. Each copy fetches and logs on its own, thus the cloud copy has approximately the same rates.

| Measure | Value |
| --- | --- |
| The mean of 7 days | 0.62 events each second |
| The mean of 24 h | 0.78 events each second |
| The highest minute | 34.7 events each second, on 2026-11-28 at 20:14 UTC |
| The highest 5 minutes | 8.54 events each second |
| The feeds | 74 |
| The persons | 2 |
| The log | 815.6 MB: 729,834 events in 16.3 days |

At this setup, one copy on the small cloud machine holds these events each second. The memory binds first in each row.

| The log | Events each second |
| --- | --- |
| 188 MiB | 15.5 [13.6, 18.0] |
| 382 MiB, the end of the log laws | 14.7 [12.8, 17.0] |
| 815.6 MB, the home log | 13.8 [12.0, 15.9], an extrapolation |

- **The open incidents.** These rows have 10 open incidents. The live copy has more than 800 (CAP-104). One copy with 74 feeds holds 9.4 [8.1, 11.3] events each second at 1000 incidents, the end of the incidents law. At 1537 incidents, it holds 7.4 [5.5, 9.4] events each second, an extrapolation.
- **The mean fits.** At 1537 incidents, one copy holds approximately 7.4 events each second. The mean of 7 days is approximately 12 times less.
- **The highest 5 minutes are near the limit.** 8.54 events each second is more than 7.4 and in the interval. The rule is high at the live incidents, thus the copy probably holds them. CAP-135 gives a value with no extrapolation.
- **The highest minute is not in the laws.** 34.7 events each second is more than 7.4. The laws measure a steady rate during the watch of a start. Thus they do not tell the memory of a burst of one minute. The plan `alerts-start-burst` of the lab measures it.
- **The instance.** The small cloud machine of 1 GB holds the live load. The catalog has no smaller instance file. Other machine types need CAP-39.
- **The log grows.** The log grows by approximately 50 MB each day. The memory grows as the logarithm of the log, but the log laws end at 382 MiB. The plan `alerts-start-log-1gb` of the lab measures logs up to 1 GB.

#### The start of the new config

The plan `alerts-start-config` measures the start of alerts at the live log, at the commit `621d741`. The point `old` has the old config. Each other point adds one level of the new config, and the point `all` adds the three levels. The first Lab run (2026-11-26, 5 jobs, 30 children at each point) gave these means.

| Point | The live heap at ready | The peak of the resident set at ready | Readiness |
| --- | --- | --- | --- |
| `old` | 79.65 MB | 335.7 MB | 10.80 s |
| `gdelt` | 79.82 MB | 338.7 MB | 10.58 s |
| `score` | 79.82 MB | 342.1 MB | 10.49 s |
| `chain` | 79.96 MB | 341.5 MB | 10.73 s |
| `all` | 80.15 MB | 345.8 MB | 10.48 s |

- **The levels.** The three levels add 0.5 MB of live heap and approximately 10 MB of resident set at the start. They do not change the readiness.
- **The heap of the start.** AL-172 of alerts decreased the live heap at ready from 177 MB to 80 MB. The laws of [The laws of alerts after AL-172](#the-laws-of-alerts-after-al-172) have this change.

The rule does not tell these parts yet:

- The incidents law up to 3000 open incidents, for the live copy with no extrapolation. The plan `alerts-start-incidents-3000` gives it after its runs (CAP-135).
- New laws of the events with the failed starts as lower bounds (CAP-103). The fit, the records and the laws take the bounds. A Lab run is left.
- The logs past 382 MiB. The plan `alerts-start-log-1gb` gives their laws after its runs, and the log terms then read them.
- The memory of a short burst of events. The plan `alerts-start-burst` gives its laws after its runs. Then the memory and the used heap get a term of the level `burst`. The file `limits/alerts-burst.reach.json` asks for the largest burst of a machine with 1 GB, and for the memory of 34.7 events each second. Its lists `answers` and `amounts` are empty until then.
- The time of a full fold. The file `limits/alerts-fold.reach.json` asks for the events of the log where a fold passes 60 minutes. Its list `answers` is empty until the plan `alerts-fold` has laws.

## The cost in money

The prices of instance types are input data. The package holds no price, only the format `capacity-prices/1`. A price list has a source, a date and one price for each instance type. `readPrices` of the entry `/schema` reads it.

```json
{
  "format": "capacity-prices/1",
  "id": "cloud/sample",
  "title": "The prices of two machines",
  "source": "https://example.com/prices",
  "date": "2026-12-22",
  "prices": [{ "instance": "container/small", "price": { "value": 0.09, "unit": "USD/h" } }]
}
```

| Function | What it gives |
| --- | --- |
| `requestCost(model, demand, price)` | The cost of one request at a load: the price of the instances of `scaleRule`, divided by the rate |
| `instanceCosts(models, list, demand)` | That cost on each instance type, from the lowest to the highest |

```ts
import { requestCost } from "@mark1russell7/capacity";

const found = requestCost(model, demand, { value: 0.09, unit: "USD/h" });
// found.value: { unit: "USD/{request}", count: { value: 3, … }, binding: "cpu", cost: { value: 1.5e-8, … }, full: { value: 1.25e-8, … }, … }
```

- **The cost.** It holds the part of each instance that does no work. Thus it falls as the load rises, until the next instance starts.
- **The full cost.** It is the cost at the highest load of that count of instances, where the `binding` limit breaks.
- **The interval.** It comes from the doubt of the laws. A price has no interval.
- **No end.** A null is a cost with no value: no count of instances in the search holds the load.
- **The currency.** Two currencies have no fixed rate, thus `instanceCosts` refuses a list that mixes them.
- **The CPU model.** Each instance type needs the laws of its CPU model. `moveLaw` moves a law from a different one.
- **What it does not count.** The network, the disk and the discounts of a provider are not in the cost. `@mark1russell7/stack-spend` has the plans and the monthly limits of a provider.

## The live check of a law

`liveCheck(model, demand, state, options)` reads the laws at the live load of a service. The `state` is the count of the running instances and the live value of each measure on one instance.

```ts
import { liveCheck, liveDrift, liveMeasures } from "@mark1russell7/capacity";

const values = liveMeasures(app, window, readings);
if (values.tag === "ok") {
  const check = liveCheck(model, demand, { running: 2, values: values.value });
  // check.value.needed: { value: 2, interval: { low: 2, high: 2 } }, the instances that the load needs now
  // check.value.headroom: 0.25, the free share of the limit that binds
  // check.value.next.factor.value: 1.33, two instances hold the load up to 1.33 times the live load
  // check.value.outside: true when a live value is outside the range of its laws
}
const drift = liveDrift(checks); // the checks of many windows
// drift.drifts: true when a law does not agree with the live values
```

| Field | What it tells |
| --- | --- |
| `needed`, `enough` | The count that the live load needs, and if the running count is the high end of it or more. |
| `next` | The load of the next step, as a factor of the live load. A factor below 1 tells that the running count is too small. |
| `uses`, `headroom` | The use of each limit on one instance, from the laws and from the live value. The largest use sets the headroom. |
| `reads`, `outside` | Each live value against the range of its laws for one run, with the side and the ratio. |
| `unread` | The measures with a live value and no law. |

- A correct law has 5 % of its windows outside a range of 95 %. Thus one window outside is not a drift.
- `liveDrift` counts the windows on each side. It gives the exact binomial test of each side, with the Holm correction over the measures.
- The chance of one false flag is 1 % for each call. Use windows that do not overlap, because the test counts them as independent.
- A window past the range of a law does not count. The law has its end there, and the app did not change.

The measure of a window and the measure of a law must be the same thing. For a law of a peak, use the peak of the gauge.

## The homes of the parts

| Part | Home |
| --- | --- |
| Units and amounts | `@mark1russell7/quantity` |
| Means, quantiles, least squares, the fit of a separable model with its bootstrap and held-out ranks, and the tests of the gate (`binomialTest`, `holm`, `partialConjunction`) | `@mark1russell7/rigor-statistics` |
| The outcomes of a gate: pass, block and no read (`gateOf`) | `@mark1russell7/rigor-bench` |
| Programs and their evaluation | `@mark1russell7/vex` and `@mark1russell7/vex-domains` |
| A value or an error | `@mark1russell7/optional` |
| The property tests of the algebra | `@mark1russell7/rigor-testkit` on `fast-check` |
