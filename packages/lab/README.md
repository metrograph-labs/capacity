# @capacity/lab

This package has the subjects of the measurement: the programs that a run measures, and the request classes that a run sends to them. It also has the cases: each case is one measurement as data. The cell of a case operates it in the lab of `@mark1russell7/harness`, and the record keeps its measures. A plan is a set of cases that one CI job measures, with the check of their records.

**State: CAP-18, CAP-10, CAP-16, CAP-19 and CAP-20 of the [roadmap](../../docs/ROADMAP.md).** The package has the bare subject of layer 1, the case record, the cell of a case and the record of its measures. It also has the plans, the timed runs, the noise floor of each measure and the sweep of the request rate. The package is private: it is a tool of this repository.

## The cases

A case is one measurement as data: a subject, the resources of its container, and the demand that the driver sends to it. A case file is this record as JSON, with the format `capacity-case/1`.

```json
{
  "format": "capacity-case/1",
  "id": "node-http/work-500us",
  "title": "500 us of work at 200 requests each second",
  "subject": "node-http",
  "instance": { "resources": { "cpu": { "value": 1, "unit": "{core}" }, "memory": { "value": 268435456, "unit": "B" } } },
  "demand": {
    "classes": [{ "id": "work", "rate": { "value": 200, "unit": "{request}/s" }, "request": { "work": { "value": 0.5, "unit": "ms" } } }],
    "levels": { "heap": { "value": 67108864, "unit": "B" } }
  },
  "duration": { "value": 30, "unit": "s" },
  "arrivals": { "arrivals": "poisson", "seed": "work-500us" },
  "runs": 5
}
```

The case uses the records of `@mark1russell7/capacity`. Thus a measurement and a law use one model of the load.

| Field | What it is |
| --- | --- |
| `subject` | The name of a subject of `SUBJECTS`, for example `node-http`. |
| `node` | Optional. The image of Node of the subject, with its digest. Refer to "The laws on another Node". |
| `instance` | An instance of `@mark1russell7/capacity`. Its `cpu` and its `memory` are the limits of the container of the subject. |
| `demand` | A demand of `@mark1russell7/capacity`. Each class is one stream of the driver, at the rate of the class. |
| `duration` | The time of the schedule of each run, up to 600 s. |
| `arrivals` | The arrivals of each stream: `uniform`, or `poisson` with a seed. They are the options of a schedule of `@mark1russell7/rigor-chaos`. |
| `connections` | Optional. The connections of each stream: `pipeline`, `pool` with a `size`, or `fresh`. With no value, each stream is a pipeline. |
| `runs` | The count of the runs that the record counts, from 1 to 20. One warm-up run comes before them. |
| `idle` | Optional. The value `true` makes an idle case: each run holds its connections for the duration and sends no request. Refer to "The idle base". |

- **The variables of a request** are the fields of a request class. Each amount converts to the unit of its field, and it is a whole number in that unit. Thus `0.5 ms` of `work` is `500 us`. A field that the request does not name is 0. `requestClassOf` gives the request class.
- **The levels of a demand** are the amounts that the subject holds. The level `heap` is the live heap of the subject, in bytes: the flag `--ballast`. `caseLevel` gives a level in its unit.
- **The check.** `caseProblems` gives each problem of a case, with its path. It uses `instanceProblems` and `demandProblems` of `@mark1russell7/capacity`. Then it examines what the lab can do:
  - The lab limits the CPU and the memory of a container, and not the network. An instance with `network` is a problem.
  - The driver holds no open connection with no request. A level `connections` is a problem.
  - Each class of a case of load has a rate above 0. Each class of an idle case has the rate 0.
  - An idle case has no cost, and its hold is `IDLE_MIN_HOLD` (10 s) or more.
  - The connections are correct for `connectionsProblems` of `@mark1russell7/harness`: a pool has 1 to 1024 connections.
  - A case plans `MAX_ARRIVALS` (600000) arrivals or fewer in its runs and its warm-up run. `arrivalsOf` gives the arrivals of one run.
- **The connections of a class.** Each class is one stream of the driver, and the field `connections` of the case gives the connections of each stream. The driver sends each request at its planned time, and each latency counts from that time.
  - `pipeline` is the default: one connection, and the driver does not wait for a reply before the next request (HTTP pipelining). A request of a pipeline can come in one read with other requests. Thus its CPU cost can be less than the cost of a request of a real client.
  - `pool` keeps `size` connections, each with one request in flight. A due request with no idle connection waits for one. That wait is in its latency, and not in the lag of the driver. A real client sends one request at a time on each connection of a pool.
  - `fresh` opens a new connection for each request. CAP-28 measures that protocol.
- **The size of the raw result.** A cell of a case has no prober (`prober: false`), because the record of a case reads no record of a TCP segment. The raw result then keeps approximately 160 bytes for each arrival. With a prober, it was 2.3 KB. One JSON text in Node has at most 512 MiB. Thus `MAX_ARRIVALS` keeps the raw result of a case near 100 MB or less. `raw-size.test.ts` measures the bytes of the lines of the client on the largest run of the plan `rate`. The test starts no cell: the first Lab run tells the size of a real raw result.
- **The records with no prober.** A prober uses CPU time of the host for each segment. Thus the record tells that its cell had none (`prober`), and each law of such records has the condition `prober` with the value false. A fit and a gate do not mix them with the records of an older lab.

### The grid of load variables

A load variable is one amount of a case that a design moves. `LOAD_GRID` gives the range and the scale of each one:

| Variable | Amount of the case | Unit | Range |
| --- | --- | --- | --- |
| `rate` | the rate of the class | `{request}/s` | 1 to 9000 |
| `body`, `reply` | a field of the request | `B` | 1 to 1 MiB |
| `alloc` | a field of the request | `B` | 1 to 16 MiB |
| `work` | a field of the request | `us` | 1 to 10000 |
| `wait` | a field of the request | `ms` | 1 to 1000 |
| `concurrency` | the size of the pool of connections | `{connection}` | 1 to 256 |
| `heap` | the level `heap` | `B` | 1 MiB to 256 MiB |
| `age` | the duration of each run | `ms` | 1000 to 4000 |

- **The scale.** Each scale is `log`, because a law of a load variable spans orders of magnitude. Each amount is a whole number in its unit.
- **The limit of the arrivals.** The rate and the age together fit `MAX_ARRIVALS` for 3 runs and the warm-up run: 9000 × 4 s × 4 is 144000. A test holds this product.
- **A load design** (`LoadDesign`) has a seed, the variables that it moves, and two counts. `designCases` gives its cases over a base case of one class.
  - `alone` is the count of points of each variable alone. The other variables keep their amounts in the base case.
  - These points come from `oneAtATimePoints` of `@mark1russell7/rigor-generators`, with one point in each stratum of the range. The ids are `<base>/<variable>/<k>`.
  - `together` is the count of points of a Latin hypercube of all the variables. The ids are `<base>/together/<k>`.
- **The check.** `designProblems` gives the problems of the grid, of the shape of the design, and of each case (`caseProblems`).
- **Other ranges.** A design that needs other ranges gives its own grid to `designCases`. `gridProblems` examines that grid.

## The cell and the record

`measureCase(case)` measures a case in three steps. Each step is also a function, and a test can give each part.

1. `cellOf(case, { cpus })` gives the cell of the harness. It has no Docker and no clock.
2. `runCell` of `@mark1russell7/harness` operates the cell in Docker: one warm-up run, then the runs of the case.
3. `recordOf(case, result, host)` gives the record of the result, with the format `capacity-record/1`.

### The cell

| Part | What it is |
| --- | --- |
| The subject | The program of the subject, with the CPU quota and the memory limit of the instance. The level `heap` is its flag `--ballast`. |
| The CPUs | The subject has the first CPUs of the host, one for each started core. The driver and the reader have the other CPUs. `cpuSetsOf` gives them. |
| The driver | The client `load` of the harness. Each class is one stream, at the rate of the class for the duration of the case. |
| The reader | It reads the control group of the subject before and after the schedule, and each 250 ms between them. |
| The window | Two durations and a drain of 30 s. A request with no reply at the end is unfinished. |

A host with fewer CPUs than the subject cores plus one is an error. Thus the driver does not take the CPU time of the subject.

### The record

A record has the case, the machine, the times and one record for each counted run. The warm-up run is not in it. The case gives the load of each run, thus a law gets its load points from the demand of the case.

Each run record has the measures of the container and the measures of the driver. A measure that the run did not read is `null`, not 0.

| Measure | Unit | What it is |
| --- | --- | --- |
| `cpu`, `cpu.user`, `cpu.system` | `{core}·s` | The CPU time of the subject in the run. The control group adds the time of each core. |
| `cpu.throttled` | `s` | The time that the CPU quota stopped the subject. |
| `cpu.request` | `{core}·ms/{request}` | The CPU time for each answered request. |
| `memory` | `B` | The memory of the subject at the end of the run. |
| `memory.peak` | `B` | The peak of the control group, only when it rose in the run. |
| `memory.high` | `B` | The highest reading of the series. It is a low bound of the peak. |
| `memory.own`, `memory.own.high` | `B` | `memory` and `memory.high` less the page cache (`file`) of the same reading. Refer to "The memory difference". |
| `network.rx`, `network.tx` | `B` | The bytes in and out of the subject. `network.rx.request` and `network.tx.request` are the bytes for each answered request. |
| `planned`, `answered`, `failed`, `unsent`, `unfinished` | `{request}` | The counts of the driver. A failed request has a reply with a status outside 200 to 299. |
| `latency.p50`, `latency.p90`, `latency.p99`, `latency.max` | `ms` | The quantiles of the time from the planned time to the reply. |
| `lag.max` | `ms` | The largest delay of a send after its planned time. |
| `cpuset.busy`, `cpuset.user`, `cpuset.nice`, `cpuset.system`, `cpuset.irq`, `cpuset.softirq`, `cpuset.steal` | `{core}` | The use of the CPUs of the subject. The time of each process and interrupt on them counts. |
| `others.cpuset.busy` and the same parts | `{core}` | The use of the CPUs of the driver and of the reader. |
| `loop.lag.mean`, `loop.lag.max` | `ms` | The mean and the largest lag of the event loop of the subject. |
| `loop.busy` | `%` | The busy part of the time of the event loop of the subject. |
| `gc.share` | `%` | The part of the time of the subject in the pauses of its garbage collector. |
| `gc.pause.max` | `ms` | The longest pause of the garbage collector of the subject. |

The measures of the driver are also in `classes`, for each class of the demand.

- **An unfinished request** counts at its age at the end. Thus a quantile of a run with an unfinished request is a low bound. The CPU time of an unfinished request counts, thus `cpu.request` of such a run is too high.
- **The idle cost** of the subject is in each measure of a run. A run of an idle subject needs a hold with no load in the harness. Thus the idle base is CAP-48.
- **The cpuset measures** come from `/proc/stat` between the readings of the resources, in the window of `elapsed`. `busy` is the CPUs less their idle time and their wait for the disk. The other measures are the parts of `busy`. A record of a lab before harness 0.16.23 has no cpuset measures.
- **The loop measures** come from the lines `loop` of the subject. Each subject writes one line each 100 ms with `watchEventLoop` of `@mark1russell7/lag/node`.
  - The watch reads only the delay and the busy part (`SUBJECT_WATCH_DEPS` of `loop.ts`). The default deps of lag 0.5.4 also read the CPU time, the page faults and the pauses of the garbage collector. In two A/B pairs of `gate-rate`, those reads raised `cpu.request` above its law (CAP-140).
  - The lag of a sample is its delay less the 10 ms step of the timer of the watch. A delay below the step gives a lag of 0.
  - `loop.lag.mean` adds the mean of each span times its count. Thus the mean of a run has no error.
  - Only the spans in the window of `elapsed` count. A record of a lab before CAP-68 has no loop measures.
- **The collector measures** come from the lines `gc` of the subject, in the window of `elapsed`. Only the subject `node-http-gc` writes them. A run of each other subject has `null`, because the watch has its own cost (refer to "The subject with a watch of the collector").
- **The lag of the driver** has no limit in the record. The checks `control` and `floor` give a limit at their light load: `LAG_LIMIT`. The check `rate` gives its own limit: `RATE_LAG_LIMIT`.

## The plans

A plan is a set of cases that one CI job measures on one runner, and the check of their records. A plan file is this record as JSON, with the format `capacity-plan/1`, in the folder `plans`. The name of the file is the id of the plan.

| Field | What it is |
| --- | --- |
| `id` | Lower-case words joined by `-`. It is a part of the name of the artifact of each run. |
| `check` | The name of a check of `CHECKS`, or `null`. The check judges the records of the plan. |
| `triggers` | The events that start the plan with no selection by hand: `pull_request` and `schedule`. A person can start each plan by its id. |
| `cases` | The cases of the plan, each a case record or a start case. The ids of the cases are different. |
| `jobs` | The count of jobs of the plan when the workflow gets no list of runs. The default is 1. Each job is on its own runner. |
| `laws` | The law set of the plan: the laws that the records of the plan give. Refer to "The laws". |
| `gate` | The plan of the laws of a gate plan, for example `{ "laws": "rate" }`. Refer to "The gate of the laws". |

- **One runner for each plan.** The cases of a plan share one runner, thus one CPU model. Thus a check can compare two cases, and the points of a law come from one machine.
- **The check.** `planProblems` gives each problem of a plan. It examines each case with `caseProblems`, and each start case with `startCaseProblems`. `readPlans` reads each plan file of a folder, and the id of each plan must be the name of its file.
- **The time of a job.** `planMinutes` gives the time limit of the job of a plan. It is `SETUP_MINUTES` and the window of each run of each case, with the warm-up runs. A start case adds `startWindowOf`. A plan that needs more than 360 minutes is a problem. Put some of its cases in a second plan.

### The positive control

The plan `control` has two cases. The case `control/more` adds 1 ms of CPU work, a reply of 16 KiB and a live heap of 64 MiB to each request of `control/base`. The check `control` (`controlCheck`) gives the problems of the records:

- Each run must answer each planned request, with no failure and no unfinished request.
- The driver of each run must have a lag of `LAG_LIMIT` or less.
- The medians of the records must show each cost in its own measure, inside the limits of `CONTROL_LIMITS`:

| Measure | The limits of the check | The 22 runs |
| --- | --- | --- |
| The change of `cpu.request` | 0.835 to 1.299 ms | 0.990 to 1.145 ms |
| The change of `network.tx.request` | 16388 to 16389 B | 16388.198 B in each run |
| The change of `memory` | 60911616 to 75190272 B | 65671168 to 70430720 B |
| `latency.p50` of the second case | 0.99 to 1.64 ms | 1.209 to 1.424 ms |

Each limit is the worst of the runs, less or plus the spread of the runs, rounded outward. The runs are each run of the plan from 44448319523 to 44892024907, on four CPU models. A run outside a limit is a question about the measure first.

The first limits came from 6 runs on two CPU models. The run 44555583909 on an AMD EPYC 9V45 was outside them, with a change of 1.145 ms. The same commit passed in the next two runs. Thus the cause was the noise of the runner, not the code. Its driver had a lag of 10.0 ms, and the other runs had 2.8 ms or less.

The check is a function of the records, with no Docker. Thus a test examines it with the two records of the Lab run 44453927945, in `test/fixtures`.

### The noise floor

The plan `floor` has 5 A/A pairs. The two cases of a pair are equal: each one is a copy of `control/base`, in its own container. Thus each difference between the cases of a pair is noise. The check `floor` (`floorCheck`) gives these values for each measure of `FLOOR_MEASURES`:

| Value | What it is |
| --- | --- |
| `<measure>.floor` | The noise floor: 2 standard deviations of the 5 differences. A difference is the median of the case b less the median of the case a. |
| `<measure>.level` | The median of the medians of the 10 cases: the level of the measure at this load. |
| `<measure>.bias` | The mean of the 5 differences. The case a always runs first, thus a bias far from 0 is an effect of the order. |
| `lag.max.worst` | The largest lag of the driver in a run. |

- Each run must answer each planned request, with no failure and no unfinished request. The driver of each run must have a lag of `LAG_LIMIT` or less.
- Each floor must be `FLOOR_LIMITS` or less. A larger floor tells that the runners became noisier.
- The loop measures `loop.lag.mean` and `loop.lag.max` of the subject get their limits from the 5 runs of the Lab run 45467258929. The limit of `loop.busy` is 2.036 %, from 20 nights of `main` (`test/fixtures/floor-nights.json`). The limit of the 5 runs, 0.801 %, refused 2 of these nights with no change of the code. A record of a lab before CAP-68 has no loop measures, thus they get no floor.
- The bias is information, not a limit.
- A law keeps the floor of its measure in its field `noise`, with the CPU model and the runs. A difference below the floor is not a result.

| Measure | The limit of the floor | The floors of the 5 runs | The levels of the 5 runs |
| --- | --- | --- | --- |
| `cpu.request` | 0.148 ms | 0.012 to 0.079 ms | 0.152 to 0.309 ms |
| `memory` | 1690514 B | 1137509 to 1414011 B | 29845504 to 30003200 B |
| `memory.high` | 1654583 B | 1011498 to 1333040 B | 30384128 to 30554112 B |
| `network.rx.request` | 0.193 B | 0 to 0.096 B | 106.198 B |
| `network.tx.request` | 0 B | 0 B in each run | 165.132 B |
| `latency.p50` | 0.210 ms | 0.021 to 0.116 ms | 0.226 to 0.418 ms |
| `latency.p90` | 0.705 ms | 0.023 to 0.364 ms | 0.279 to 0.689 ms |
| `latency.p99` | 3.302 ms | 0.116 to 1.709 ms | 0.511 to 3.509 ms |

Each limit is the worst floor plus the spread of the floors, rounded outward. The runs are the 5 runs of the Lab run 44467543161, on four CPU models. The run on an AMD EPYC 9V45 has the worst floor of `latency.p90` and `latency.p99`, and the worst lag of the driver, 8.7 ms.

`LAG_LIMIT` is 19.4 ms. It comes from the worst lag of 27 jobs: the 22 runs of the plan `control` and the 5 runs of the plan `floor`. The worst lags are 0.626 to 10.004 ms.

The floor holds for the load of `control/base` and for the cases of one job on one runner. Two runners can have more noise than the cases of one job. The gate of the laws (CAP-26) compares runs on two runners, thus it measures that noise too. `cpuFactor` of `@mark1russell7/capacity` gives a factor for each CPU model from two laws.

The plan `floor-gc` has 5 A/A pairs of the subject `node-http-gc`, with a live heap of 64 MiB and 1 MiB of allocation for each request. Its check gives the noise floor of `gc.share` and of `gc.pause.max`. A person starts this plan.

| Measure | Limit | The floors of 7 jobs |
| --- | --- | --- |
| `gc.share` | 3.552 % | 0.263 to 1.908 % |
| `gc.pause.max` | 23.437 ms | 2.522 to 12.980 ms |

The jobs are the jobs of the Lab run 52347290868. Each job used the Intel Xeon 6975P-C, thus the limits hold only for that model (`FLOOR_LIMIT_CPUS`). On another model the check has no limit, and a gate gives no read. The level of `gc.share` in these jobs is 1.5 to 2.0 %. The worst floor is as large as the level. Thus one job can miss a share that becomes two times larger.

The summary of the workflow `laws.yml` gives the limits that are not in `FLOOR_LIMITS` (`floorLimitsOf`). Each limit is the worst floor plus the spread of the floors, from 5 jobs or more. With fewer jobs, the summary tells the count of jobs and gives no limit. The command `laws.main.ts waiting` names the measures with no limit.

The plan runs each night, not on each pull request. Its time limit is 54 minutes, and the floor is a property of the runners, not of the code. A test examines the check with records, with no Docker.

### The request rate

The plan `rate` sends the bare request to the bare subject at 31 rates, from 100 to 36000 requests each second. The subject has one core and 512 MiB. The points of the laws of the request rate come from its records (CAP-20). Its law set tells the laws of its records (refer to [The laws](#the-laws)). Its six law files are in `packages/capacity/laws` (CAP-17). The summary of the fit gives the interval of each constant, each value at the ends of a range and each knee (CAP-53).

| Part | The value | Why |
| --- | --- | --- |
| The rates | 100, 133, 178, 237, 316, 422, 562, 750, 1000, 2000 and 3000, then 4000 to 14000 in steps of 1000, then 16000 to 24000 in steps of 2000, then 27000 to 36000 in steps of 3000 | The knee and the limit of one core are not known before the first runs. From 4000, each step is 25 % of its rate or less. From 100 to 1000, the rates are on 8 equal steps of the logarithm. The floor of the 90th percentile was near 734, thus the rates 562 and 750 are on each side of it. |
| The connections | A pool of 64 | A real client has one request in flight on each connection. 64 connections are more than the requests in flight under the limit. Past the limit, the queue is in the driver, and the latency counts it. |
| The arrivals | Poisson, with the seed `rate` | Random arrivals give the queue of a real load below the limit. Each case has the same seed, thus the cases differ only by their rate. |
| The duration | 4 s | It is the time of the other plans of a light load. A case plans at most `MAX_ARRIVALS`. 4 runs of 4 s at 36000 requests each second are 576000 arrivals. Each case has the same duration, thus past the limit the queue of each case grows for the same time. |
| The runs | 3, after one warm-up run | The median of 3 runs, as in the plans `control` and `floor`. Each job is one runner, thus 5 jobs give 5 values of each point. |

The check `rate` (`rateCheck`) gives these values for each case:

| Value | What it is |
| --- | --- |
| `<case>.cores` | The CPU use in cores: the median of the CPU time over the elapsed time of each run (`coresOf`). At the limit of one core, it is near 1. |
| `<case>.<measure>` | The median of the runs, for each measure of `RATE_MEASURES`: `cpu.request`, `memory`, `memory.high`, `latency.p50`, `latency.p90`, `latency.p99`, `lag.max`, `loop.lag.mean`, `loop.lag.max`, `loop.busy`, `cpuset.busy`, `cpuset.user`, `cpuset.system`, `cpuset.irq`, `cpuset.softirq` and `others.cpuset.busy`. |

- Each run must answer each planned request, with no failure and no unfinished request. Past the limit, a run drains its queue in the 30 s of its drain.
- `lag.max.worst` is the largest lag of the driver in a run of the plan.
- `<case>.cpuset.busy` less `<case>.cores` is the use of the CPU of the subject outside its control group. Thus the values tell if the CPU of the subject is full, and which work fills it.
- The driver of each run must have a lag of `RATE_LAG_LIMIT` (30.9 ms) or less. The plan drives the subject past its limit. Thus its driver has more lag than in the light plans.
  - The limit comes from the worst lag of the 5 jobs of the Lab run 44948617847: 9.909 to 20.383 ms, spread 10.474. Its runs had a duration of 1 s and a prober. The first Lab run with 4 s gives the lag again.
  - The worst lag is at `rate/33000` in job 5. There, the latency is 329 ms at p50. Thus the lag is a small part of the latency.
  - Below the limit of the subject, a latency near the lag of its run can be a latency of the driver. The values give `lag.max` and the latencies of each case.
- The plan has no trigger: a person starts it. Its time limit is 99 minutes.

The Lab run 44964347304 gives the use of the CPUs at each rate, with runs of 1 s and a prober. Four of its five jobs were on an Intel Xeon 6975P-C. The values are the medians of these four jobs:

- **The knee.** The median latency stays near 0.13 ms up to 12000 requests each second. It is 0.26 ms at 14000, and 36.7 ms at 36000.
- **The window.** At 1000 requests each second, the window of a run is 1.29 s for a schedule of 1 s. At 36000, it is 1.43 s. This calculation assumes that the 0.29 s outside the schedule is the same at each rate. Then the subject serves approximately 31600 requests each second at 36000.
- **The core of the subject is the limit.** At 36000, CPU 0 is 0.78 busy in the window, thus approximately 0.97 busy in the 1.14 s of load. The subject has approximately 0.64 cores of it.
- **The work outside the subject.** Approximately a third of CPU 0 is work outside the control group of the subject (`cpuset.busy` less `cores`). Its softirq is approximately 0.1 cores.
- **The driver is not the limit.** Its CPUs are 2.37 busy of 3 at 36000. Its user time stays at approximately 1.6 cores from 20000 requests each second. Thus its CPU time for each request falls under load.

### The request size

The plans `size-body` and `size-reply` give the laws of the request size (CAP-21). Each plan moves one size at a light rate, and each other field of the request stays at 0.

- `size-body` moves the body of the request. Its law set has the variable `body`.
- `size-reply` moves the body of the reply. Its law set has the variable `reply`.

| Part | The value | Why |
| --- | --- | --- |
| The sizes | 16 B, 64 B, 256 B, 1 KiB, 4 KiB, 8 KiB, 16 KiB, 32 KiB, 64 KiB, 128 KiB, 256 KiB and 1 MiB, and for the reply also 4 MiB | The buffers of Node and of the socket are from 16 KiB to 64 KiB. Thus the sizes near them have small steps, and the knees are between two sizes. |
| The rate | 100 requests each second | At a reply of 4 MiB, the subject moves 400 MB each second. The rate keeps the core of the subject below its limit. Thus the cost of a byte is not a cost of a queue. |
| The connections, the arrivals and the runs | A pool of 64, Poisson arrivals, 3 runs after one warm-up run | These values are the values of the plan `rate`. Each plan has its own seed. |
| The duration | 4 s | A run has 400 requests. Thus the median of a run is stable at a light rate. |

The body of the request ends at 1 MiB, because the driver cannot send 400 MB each second in time. The Lab run [52604271719](https://github.com/metrograph-labs/capacity/actions/runs/52604271719) had 6 jobs of each plan on 5 CPU models:

| Case | The median lag of the driver in each job | Jobs with a run past the limit of 30.9 ms |
| --- | --- | --- |
| `size-body/1048576` | 2.8 to 4.8 ms | 0 of 6 |
| `size-body/4194304` | 21 to 94 ms | 5 of 6 |
| `size-reply/4194304` | 1.9 to 4.1 ms | 0 of 6 |

- **The loss.** The laws do not use a job with a problem. Thus the one late case voided each other size of these 5 jobs, and only the job on the Xeon 6975P-C passed.
- **The gate.** A test of `plan-laws.test.ts` refuses a plan whose driver sends more than 100 MiB of bodies each second.
- **The other protocols.** The body plans of TLS, HTTP/2 and WebSocket also end at 1 MiB, because their laws have the law of `size-body` as their base.

The two law sets have these measures:

| Measure | The law |
| --- | --- |
| `cpu.request` | The CPU time of one request over the size. Its knee is the first size where the CPU time is two times its floor. |
| `memory.high` | The highest memory of the subject over the size. Its knee is the first size where the memory is two times its floor. |
| `network.rx.request` or `network.tx.request` | The bytes on the wire for one request over the size. The slope is the bytes on the wire for each byte of the body. Its knee is the first size where the bytes are two times their floor. From there, the body is more than the headers. |
| `latency.p50` | The median latency over the size. Its knee is the first size where the latency is two times its floor. |

- Each measure has a knee rule. Thus each law names its knee, or its page tells that the range has none. The plans of the size for HTTP/2, TLS and WebSocket have the same rules.
- The check `rate` judges the records. Each request must have an answer, and the lag of the driver must be `RATE_LAG_LIMIT` or less.
- The plans have no trigger: a person starts each one with [48 runs on one CPU model](#the-runs-of-a-law). The time limit of a job is 51 minutes for `size-body` and 53 minutes for `size-reply`.

### The heap and the garbage collector

The plans `gc-heap` and `gc-alloc` give the laws of the garbage collector (CAP-23). Each plan moves one part of the work of the collector, and the other part stays.

| Plan | The variable | The rungs | What stays |
| --- | --- | --- | --- |
| `gc-heap` | `heap`, the live heap | 8, 64, 112, 144, 176, 192, 208, 216, 224 and 232 MiB | Each request allocates 1 MiB. |
| `gc-alloc` | `alloc`, the allocation of a request | 128 KiB to 16 MiB, in 10 rungs | The live heap is 64 MiB. |

- The rate is 100 requests each second. Thus an allocation of 1 MiB for each request is 100 MiB each second. The allocation rate is the rate times the variable `alloc`.
- The container has 512 MiB. V8 takes its heap limit from the memory of the container: half of the memory for the old space, and the young space. By that rule, the limit of this container is approximately 270 MiB.
- Each run gives the limit as the measure `gc.heap.limit`. `heapLimitOf` examines it in the checks of the three GC plans. The limit must be 0.5 to 0.6 of the memory of the container, and the live heap of the case must be below it.
- The steps of `gc-heap` become smaller near the limit, because the knee is there. The last rung is below the limit, thus the process does not stop.
- The laws are `gc.share`, `gc.pause.max` and `latency.p90`. The knee of `gc.share` is the first load where the share is two times its floor.
- The law set of `gc-heap` holds a prediction of this knee, from before its first run: 236 to 248 MiB.
  - The old space has 256 MiB, and the young space has three parts of 4 MiB.
  - A request allocates in pieces that die in the young space. Thus the live heap has almost no cost while the old space has room for the young space.
  - The last rung is 232 MiB. Thus the prediction is that the law has no knee in its range.
- The summary of `laws.yml` compares the prediction with the interval of the knee (`readPrediction`). A knee with its full interval below 236 MiB refutes the prediction.
- The noise of the first two laws comes from the plan `floor-gc`. The noise of the latency comes from the plan `floor`.
- The plans have no trigger. A person starts each one with [48 runs on one CPU model](#the-runs-of-a-law). Then the workflow `laws.yml` fits the laws.

#### The first run of the collector

The Lab run 52347290868 is the first run of the two plans, on the Intel Xeon 6975P-C.

**The allocation has its law.** 7 jobs gave the law of `gc.share` over `alloc`:

- The share is 0.25 % at 128 KiB for each request, and 12.4 % at 16 MiB. The interval at 16 MiB is 11.6 to 13.1 %.
- The share leaves its floor at 237 KiB for each request. The interval is 148 to 411 KiB.
- `gc.pause.max` has a law too. Do not read it below 256 KiB. At 128 KiB it gives -0.36 ms, and the jobs measured 0.43 to 0.57 ms. The error is smaller than the noise floor of 13 ms.
- `latency.p90` has no law. The shape of its form is at an end of its search in 27 of 1000 replicates, and the rule permits 25.

**The live heap got no law from this run.** 4 jobs of 24 got the CPU model, and a law needs 5. Thus no interval of the knee exists. This table has the median `gc.share` of the 3 runs of each case, in %:

| Live heap | Job 1 | Job 3 | Job 12 | Job 22 | Median |
| --- | --- | --- | --- | --- | --- |
| 8 MiB | 1.39 | 1.72 | 1.75 | 1.24 | 1.56 |
| 64 MiB | 1.37 | 1.76 | 1.72 | 1.64 | 1.68 |
| 112 MiB | 1.48 | 1.86 | 2.10 | 1.65 | 1.76 |
| 144 MiB | 1.72 | 2.03 | 1.93 | 1.55 | 1.83 |
| 176 MiB | 1.85 | 1.96 | 2.29 | 1.59 | 1.90 |
| 192 MiB | 1.82 | **50.93** | 1.81 | 1.79 | 1.82 |
| 208 MiB | 1.90 | 2.97 | 1.84 | 2.15 | 2.03 |
| 216 MiB | 3.60 | 4.38 | 3.39 | **53.73** | 3.99 |
| 224 MiB | 4.62 | 5.34 | 5.31 | 4.19 | 4.96 |
| 232 MiB | 5.51 | 6.38 | 2.11 | 5.05 | 5.28 |

- **The prediction looks wrong.** It put the knee at 236 to 248 MiB, past the last case. The median share is two times its value at 8 MiB between 208 and 216 MiB. Each job goes above two times its own floor at 192 to 224 MiB. These numbers are a read of the table, not the knee of a law. Only the law can refute the prediction.
- **One number of the prediction is wrong.** The prediction used a heap limit of 268 MiB. V8 gave 259 MiB in each run (`gc.heap.limit`).
- **Two cases did not recover.** In one job at 192 MiB and in one job at 216 MiB, the collector took half of the time in all 3 runs. The median latency was 112 to 146 ms and 1651 to 1718 ms, against 0.6 ms in the other jobs. Thus a live heap of 192 MiB is already not safe in a container of 512 MiB.

#### The second run of the collector

The Lab runs 52631422863 and 53171429553 measured the plans again, with the current harness. `gc-alloc` has 5 jobs on the Intel Xeon 6975P-C, and `gc-heap` has 8.

| Plan | `gc.share` | `gc.pause.max` | `latency.p90` |
| --- | --- | --- | --- |
| `gc-alloc` | a law | a law | no law |
| `gc-heap` | no law | a law | no law |

This table has `gc.share` of `gc-heap` in %. Each job has 3 runs of each case, and the table uses their median:

| Live heap | Median of the 8 jobs | Lowest job | Highest job |
| --- | --- | --- | --- |
| 8 MiB | 1.40 | 1.20 | 1.77 |
| 64 MiB | 1.60 | 1.43 | 2.58 |
| 112 MiB | 1.58 | 1.41 | 1.98 |
| 144 MiB | 1.69 | 1.51 | 2.00 |
| 176 MiB | 1.72 | 1.52 | **22.0** |
| 192 MiB | 1.84 | 1.54 | **48.1** |
| 208 MiB | 2.04 | 1.61 | **54.7** |
| 216 MiB | 3.80 | 1.76 | 4.27 |
| 224 MiB | 4.52 | 1.70 | 5.48 |
| 232 MiB | 5.30 | 4.69 | **58.4** |

- **The two runs agree.** The median share is two times its value at 8 MiB between 208 and 216 MiB. The first case at that share is at 176 to 224 MiB in the 8 jobs, thus each job is below the prediction.
- **A case has two states.** Four cases of three jobs did not recover. There, the collector took 18 to 59 % of the time in all 3 runs, and the median latency was 3.9 ms to 7.5 s. In the other jobs, the same cases have a median latency below 1 ms.
- **One curve does not tell two states.** Thus the shape of `gc.share` was at an end of its search in 410 of 1000 replicates, and the rule permits 25. The held-out error of `latency.p90` was 1275. The fit refuses a law with an error of 1 or more (`HELD_OUT_LIMIT`).
- **The law that is left needs two parts.** One part is the share of the jobs that do not recover, over the live heap. The other part is the law of the jobs that recover.

### The variables together

The plan `together` moves 8 load variables at the same time (CAP-25). Each ladder moves one variable, and its laws know no other variable. The points of the plan `together` are held out: no law uses them. They tell if the sum of the ladders is correct.

- The cases come from `designCases` with the constants of `src/together.ts`: 40 points of a Latin hypercube, with a seed. A test compares the plan file with the design.
- The range of each variable is in the range of its ladder. No case needs more than 0.65 cores for its work, thus the queue of a run is stable.
- The composition starts with the law of the plan `base-rate`. This plan moves the rate from 100 to 400 requests each second, with each other variable at its base.
- Each other ladder adds the change of its law from its base:

| Variable | Ladder | Base | Range of the plan `together` |
| --- | --- | --- | --- |
| `body` | `size-body` | 16 B | 16 B to 256 KiB |
| `alloc` | `alloc` | 1 KiB | 1 KiB to 1 MiB |
| `work` | `block-work` | 100 us | 100 us to 1.5 ms |
| `wait` | `inflight` | 1 ms | 1 ms to 250 ms |
| `reply` | `size-reply` | 16 B | 16 B to 256 KiB |
| `concurrency` | `connections` | 64 connections | 128 to 1024 connections |
| `heap` | `heap` | 8 MiB | 8 MiB to 128 MiB |

The workflow `laws.yml` does the check when its runs have jobs of the plan `together` (`togetherOf`). It gives a result for `cpu.request`, `memory.high` and `latency.p50` on each CPU model:

1. It makes the composition of the ladders. It reads the laws from the law files and from the same fit. A missing law, or a law of another harness, is a problem that names the law. Jobs of two designs or of two harness versions are a problem too. Then the measure has no verdict.
2. `heldOutCheck` counts the demands with a measured value in the range of one more run. The composition holds when the count is not too small.
3. Where the composition does not hold, `pairLaw` finds the two variables with a cost together. It writes the law of that pair with the id `node-http/together/<cpu>/<measure>`.
4. `variableRanking` gives the share of the variance of each variable. The summary of the workflow shows the shares with the id of the run (`togetherSharesOf`).
5. The summary compares each result with its prediction (`TOGETHER_PREDICTIONS`).

The files `*.composition.json` of the artifact go into `packages/capacity/compositions`. The job `pull` of the workflow puts them there. The law of a pair is not in the composition at first. When it is a law file on `main`, the next check takes it as a term. The law keeps the seed of its design in the condition `design`. The points of that design are not held out from the law, thus the check gives no verdict of them. Do these steps:

1. Merge the law of the pair and the compositions.
2. Change the seed of `TOGETHER_DESIGN` to `together-2`. Write the plan file again from `designCases(TOGETHER_BASE, TOGETHER_DESIGN, TOGETHER_GRID)`. A test compares the two.
3. Start the plan `together` again, then start `laws.yml` with only that Lab run.

A pair that is not sufficient gives a second law. Its id has the end `.2`.

The plan `block-work` has no law of `memory.high`, thus the composition of the memory has no term for the work.

#### The laws of the ladders that exist

The command `node src/laws.main.ts waiting --plan together` prints this table. A test compares it with the law files.

The check needs 23 laws on xeon-6975p-c. 0 of them are ready.

| Variable | Ladder | `cpu.request` | `memory.high` | `latency.p50` |
| --- | --- | --- | --- | --- |
| rate | `base-rate` | missing | missing | missing |
| body | `size-body` | missing | missing | missing |
| alloc | `alloc` | missing | missing | missing |
| work | `block-work` | missing | no term | missing |
| wait | `inflight` | missing | missing | missing |
| reply | `size-reply` | missing | missing | missing |
| concurrency | `connections` | missing | missing | missing |
| heap | `heap` | missing | missing | missing |

The laws of the plan `rate` are no part of the check, because its request has no work, no body and no heap. The laws of the collector are no part of it too.

#### The runs of the plan `together`

Start the 8 ladders with [48 runs on one CPU model](#the-runs-of-a-law) each. When their laws are on `main`, start the plan `together`. All these runs must have the same version of the harness.

```sh
gh workflow run lab.yml -R metrograph-labs/capacity --ref main -f plans=base-rate,size-body,alloc,block-work,floor -f runs=48 -f models=xeon-6975p-c -f bench=none
gh workflow run lab.yml -R metrograph-labs/capacity --ref main -f plans=inflight,size-reply,connections,heap,floor -f runs=48 -f models=xeon-6975p-c -f bench=none
gh workflow run laws.yml -R metrograph-labs/capacity --ref main -f runs='<the two Lab runs of the ladders>'
gh workflow run lab.yml -R metrograph-labs/capacity --ref main -f plans=together -f runs=48 -f models=xeon-6975p-c -f bench=none
gh workflow run laws.yml -R metrograph-labs/capacity --ref main -f runs='<Lab run of the plan together>'
```

These predictions are from before the first run:

| Measure | The composed laws | The first variable | Why |
| --- | --- | --- | --- |
| `cpu.request` | hold | `work` | The work is CPU time of the main thread, and it adds to each other part. |
| `memory.high` | do not hold, with the pair `alloc` and `heap` | `heap` | V8 lets the garbage grow with the live heap before it collects. The noise floor is only 1.7 MB. |
| `latency.p50` | hold | `wait` | The wait is up to 250 ms. Few of the 40 points have a high rate and a long work, which make a queue. |

#### The share of each variable

No run of the plan `together` has a result. Thus the share of each of the 8 variables is not known.

### The parts of the runner

Six plans give the laws of the parts of the service runner (CAP-30). The subject `node-http-parts` is the service subject with added parts. A part does no work of its own, thus its cost is the cost of the runner.

| Plan | The variable | The rungs | What stays |
| --- | --- | --- | --- |
| `parts-loops` | `loops` | 10 to 700 loops | A period of 100 ms |
| `parts-loops-period` | `period` | 20 ms to 1 s | 100 loops |
| `parts-checks` | `checks` | 10 to 700 checks | A period of 100 ms |
| `parts-checks-period` | `period` | 20 ms to 1 s | 100 checks |
| `parts-decisions` | `decisions`, for each request | 1 to 1000 decisions of a token bucket | No loop and no check |
| `parts-retries` | `retries`, for each request | 1 to 10 retries, each 1 ms after its try | No loop and no check |

- The rate is 100 requests each second on one core. The laws are `cpu.request`, `loop.busy`, `memory.high` and `latency.p50`.
- A case gives each part as a level of its demand. A different subject refuses these levels.
- At its stop, the subject writes the line `parts` with the count of rounds, polls, decisions and retries. The line shows that each part did its work.
- The retries operate beside the reply, thus they do not delay it. Their cost is the CPU time of the client that retries.
- The load that the retries add to the server is a different cost. `retryFactor` of `@mark1russell7/capacity` gives its factor.

The summary of the workflow `laws.yml` gives the CPU time of one round, one poll, one decision and one retry (`partCostsOf`). It divides the change of the law of `cpu.request` by the units that the ladder adds. A loop and a check have two ladders, thus their cost comes in two ways. When the two costs are different, the count or the period has a cost of its own.

Start each plan with [48 runs on one CPU model](#the-runs-of-a-law). A person starts them, because the plans have no trigger.

#### The predictions of the parts

These ranges are from before the first run (`PART_PREDICTIONS`). They come from the laws of `cpu.request` on the Intel Xeon 6975P-C. The high end of a range is the cost of one more event at the same count of events each second.

| One unit | Its law over the ladder | The range, in core-microseconds | The number that gives the high end |
| --- | --- | --- | --- |
| A round of a loop | A line over the count, and the power −1 over the period | 2 to 33 | One more request to the bare server costs 33, from 100 to 7000 requests each second |
| A poll of a check | A line over the count, and the power −1 over the period | 3 to 67 | The runner adds 67 for one more request, from 100 to 7000 requests each second |
| A decision of a limiter | A line over the count of decisions | 0.05 to 2 | No law: a decision is one read of a map and some arithmetic |
| A retry | A line over the count of retries | 5 to 70 | One more request to the bare server costs 70, from 100 to 1000 requests each second |

The summary of `laws.yml` tells for each cost if the prediction holds or is refuted. A new law does not change a prediction.

#### The load of the retries

`retryLoad` of `@mark1russell7/capacity` gives the requests that arrive for one good answer: `1 / (1 − f)` at a share `f` of tries that fail. The ladder `parts-retries` has the same load. After `r` failed tries and one good one, the share of failures is `r / (r + 1)`, and `r + 1` tries arrived. A test drives the retry of the runner with seeded failures, and it compares the count of tries with this number.

#### The sum of the parts

`partsSumOf` adds the parts that the service subject has. It compares the sum with the measured [overhead of the runner](#the-overhead-of-the-runner), from 100 to 8000 requests each second. The service subject has one round each second, the sweep of its idle connections. It has no check, no limiter and no retry.

- The sum agrees at a rate when the two intervals have a value in common.
- When it does not agree, the result has the rest with its interval at each rate, and it names each cost of the rest.
- A rest that falls with the rate is not work that each request adds. It is the fixed CPU time of a run, the idle work of the runner, and work that requests share.
- The rest at the highest rate is the most that the path of an admitted request can cost. The path has an admission, a deadline timer, a scope, counters and an end.
- The prediction is that the sum does not agree. At 100 requests each second the loop adds 0.33 core-microseconds or less to a request, and the runner adds 215 to 248.
- The rest falls to approximately 64 core-microseconds at 8000 requests each second. Thus more than two thirds of the rest at 100 requests each second is not on the path of a request.
- A law of a part from another harness has a different driver. Then the file has the cost, and it has no sum.
- The cost of a part is a change of its law. Thus the fixed CPU time of a run is not in it, and the durations of the runs can be different.
- An overhead law that is net of its idle base holds no loop. Then the loop adds 0 to the sum.

The command `fit` writes the costs, the predictions and the sum into `parts/<cpu>.parts.json` (`partsFilesOf`). A new law of a part or of the overhead gives a new file. The section "The cost of each part of the runner" of the site reads that file. With no file, the section tells that no run is there.

#### The stability border

A service is stable if its load is below `C / (wL · wC)`. The theorem comes from [Metastable Failures in the Wild](https://www.usenix.org/conference/osdi22/presentation/huang-lexiang). The laws of the parts give the numbers (CAP-31).

| Term | What it is | The weights that give it |
| --- | --- | --- |
| `C` | The requests each second that the CPU can serve with no part | The CPU time of one request |
| `wL` | The work that one arrival adds, as a factor | The CPU time of one decision and of one retry, and `retryFactor` |
| `wC` | The loss of capacity, as a factor | The CPU time of one loop round and of one check poll |

- `borderWeightsOf` gives the weights of each CPU model as data, each with its interval and its laws. The format is `capacity-border/1`.
- The workflow `laws.yml` writes a file `border/<cpu>.border.json` when a CPU model has a law of each part. Its summary names the missing parts. The laws can come from two fits with the same harness (`borderLawsOf`).
- `borderOf` gives the four terms for a service: its loops, checks, decisions, retries and CPU.
- A loop and a check have two ladders. Their interval holds the two costs, thus it is wide when the costs do not agree.
- The CPU time of a request comes from `parts-decisions`, less its decisions. It holds the idle work of the runner at 100 requests each second.

The same summary examines the sum of the parts against [the overhead of the runner](#the-overhead-of-the-runner), at 100 requests each second (`overheadAgreementOf`):

- The first cost comes from the parts: the request with no part, less the law of `cpu.request` of the bare server.
- The second cost comes from the pairs of the plan `overhead`. The two costs agree when their intervals have a value in common.
- The two costs need runs with the same conditions, for example the duration and the harness (`unlikeConditions`). A longer run divides its fixed CPU time by more requests. When a condition is different, the summary names it and gives no verdict.
- The ladders and the plans `rate` and `overhead` have runs of 4 s. The laws of an older run with 1 s give no verdict in this row.
- The row also gives the cost of the one loop of the service subject. The rest of the cost is not a part, because this service has no limiter and no retry.

### The runs of a workflow runner

Four plans give the laws of the workflow runner `@mark1russell7/workflow-runner` (CAP-141). The subject `node-http-runs` is the service subject with that runner. The procedure of each step does no work, and the store is in memory. Thus the cost is the cost of the runner.

| Plan | The variable | The rungs | What stays |
| --- | --- | --- | --- |
| `runs-open` | `open` | 50 to 3000 open runs of another runner | A sweep each 100 ms |
| `runs-open-period` | `period` | 20 ms to 1 s between two sweeps | 500 open runs |
| `runs-starts` | `starts`, for each request | 1 to 10 runs with one step | No sweep |
| `runs-steps` | `steps`, for each run | 1 to 25 steps | One run for each request, and no sweep |

- A sweep calls `recover` of the runner. It reads the record of each open run, and it takes each run with no live lease.
- Each open run of the subject has the live lease of another runner. Thus a sweep reads each one and takes none.
- The runs operate beside the reply. The subject drops the record of each run at its end, thus its memory does not grow with the count of runs.
- At its stop, the subject writes the line `runs` with the count of sweeps, open runs, starts, ends and calls. The line shows that the runner did its work.
- A store on a disk has a cost of its own. These laws do not hold it.

The summary of the workflow `laws.yml` gives the CPU time of one read of an open run, one run and one more step (`partCostsOf`). The load of a service is the sum of its parts. For example, 300 open runs with a sweep each 20 s are 15 reads each second.

Start each plan with [48 runs on one CPU model](#the-runs-of-a-law). A person starts them, because the plans have no trigger.

### The process age

The plan `age` sends one load, 100 requests each second, for longer and longer runs: 5 s to 600 s. Its laws have the variable `age`.

| Part | The value | Why |
| --- | --- | --- |
| The age | The end of the middle counted run (`ageOf`): 10 s to 1200 s | A case has one process for all its runs, and the first run is the warm-up. Thus a case of one counted run of the time `T` has the age `2T`. |
| The runs | 1, after one warm-up run | More runs of a case have more ages, and their median hides the drift. |
| The measures | `memory`, `loop.lag.mean`, `cpu.request` and `latency.p50` | A largest value (`loop.lag.max`, `memory.high`) grows with the count of its samples, thus a long run raises it with no drift. |
| The forms | `linear` and `drift` | Each one has a steady slope. `lawDrift` of `@mark1russell7/capacity` reads it. |

- **The drift.** The summary of the laws gives a verdict for each law of the age. An interval of the slope that holds zero is no drift. A rise of the memory is a leak, with its rate in `B/s`.
- **The conditions.** The duration changes between the cases. Thus it is not a condition of a law of the age.
- The plan has no trigger: a person starts it. Its cases need approximately 105 minutes. The first runs must show that the lag of the driver stays under `RATE_LAG_LIMIT` in a run of 600 s.

### The overhead of the runner

The plan `overhead` measures the cost of the service runner (CAP-29). Each pair of the plan sends one load to the bare subject and to the service subject, on one runner. Thus the difference of a pair is the cost of the runner at that load. Refer to [The service subject](#the-service-subject).

| Part | The value | Why |
| --- | --- | --- |
| The pairs | 10 rates: 100, 500, 1000, 1500, 2000, 2500, 3000, 4000, 6000 and 8000 requests each second | The rates stay below the knee of the bare subject, at approximately 12000 requests each second. A law needs 40 points from 5 jobs, thus 8 points in each job. The pairs 1500 and 2500 give the gate of the 99th percentile 4 points (CAP-121). |
| The order | The two cases of a pair are next to each other. The bare case is first in the pairs 100, 1000, 2000, 3000 and 6000. The service case is first in the other pairs. | A drift of the runner in a job adds to the case that comes later. The alternate order puts the drift on the two sides equally. |
| The load | The load of the plan `rate`, with runs of 4 s: the bare request, Poisson arrivals with the seed `rate`, a pool of 64 connections, 3 runs after one warm-up run, one core and 512 MiB | The bare side has the load and the duration of the plan `rate`. A composition adds the two laws, thus their runs must have one duration. |

The check `overhead` (`overheadCheck`) gives each value and each problem of the check `rate`. It also gives these values:

| Value | What it is |
| --- | --- |
| `<pair>.<measure>` | The overhead at the load of the pair: the value of the case `<pair>/service` less the value of the case `<pair>/bare`. |
| `<measure>.overhead` | The median of the overheads of the pairs. |

- The measures are the measures of `OVERHEAD_MEASURES`: `cpu.request`, `memory`, `memory.high`, `network.rx.request`, `network.tx.request`, `latency.p50`, `latency.p90`, `latency.p99`, `loop.lag.mean`, `loop.lag.max` and `loop.busy`.
- A pair has the cases `<pair>/bare` and `<pair>/service`, with the subjects of `OVERHEAD_SIDES` and one load. A case with no partner, another subject or another load is a problem.
- The reply of the service subject has one more header, `content-type`. Thus `network.tx.request` has an overhead of approximately the size of that header.
- Each subject measures the lag of its event loop (CAP-68). Thus `loop.lag.mean.overhead` is the lag that the runner adds. The package `capacity` has the three loop laws on the Intel Xeon 6975P-C.
- The plan has no trigger: a person starts it. Its time limit is 55 minutes.

#### The laws of the overhead

The values of one job are not a law. The law set of the plan has the field `base` with the value `bare`. Thus `lawsOf` gives laws of the overhead, with an interval over the jobs.

| Part | The rule |
| --- | --- |
| The point | The value of the case `<pair>/service` less the value of the case `<pair>/bare` in the same job, at the rate of the pair |
| The id | `node-http-service/overhead/<cpu>/<measure>.overhead`. The id of the measure has the suffix `.overhead` (`OVERHEAD_SUFFIX`). |
| The conditions | The conditions of the service side, and the condition `base`: the subject of the bare side, `node-http` |
| The residual | Absolute. An overhead can be 0, and a relative residual divides by the value. |
| The cuts | A cut of the record of either side removes the point. The served share and the tail count apply to the two sides. |

- In a set with a base, the id of each case is `<pair>/<side>`. Each pair has a case of the base side and a case of another side. `lawSetProblems` gives a problem for each other case.
- A record with no record of the base side in its job is a problem. The two sides of a pair with different loads are a problem too.
- The set has the measures `cpu.request`, `memory`, `memory.high`, `latency.p50`, `latency.p90` and `latency.p99`. The network overhead is exact: 8 B more received and 40 B more sent for each request. Thus it has no law.
- The summary tells for each overhead law, at the two ends of its range, if its interval shows an overhead, a saving or 0.
- The gate of the laws reads each overhead law with the plans `gate-overhead` and `gate-overhead-cost`. Refer to "The gate of the laws".
- A law needs 5 jobs on one CPU model. A runner gets a random CPU model. Thus the laws pool the jobs of more than one run of the plan.
- Each law has the digest of the files of the two sides as the conditions `subject.files` and `base.files`. A fit refuses the runs of two versions of a side. Refer to "The version of a subject".

### The overhead of the procedures host

The plan `overhead-host` measures the cost of a typed call. Each pair of the plan sends the same calls to four sides on one runner. The sides are the bare handler, and the procedures host over HTTP, WebSocket and MCP. Refer to [The subjects of the document service](#the-subjects-of-the-document-service).

| Part | The value | Why |
| --- | --- | --- |
| The pairs | 10 rates: 100, 200, 300, 400, 500, 600, 800, 1000, 1500 and 2000 calls each second | A law needs 40 points from 5 jobs. The run at 300 calls each second has 1200 calls, thus 12 calls above its 99th percentile. The 8 rates from 300 give the law of that percentile 40 points. |
| The call | `doc.get` of a document with a body of 1 KiB | The host examines the input and the output of the call, and it writes the document as JSON. |
| The order | The four cases of a pair are next to each other. The first side of a pair is the second side of the pair before it. | A drift of the runner in a job goes to each side in turn. |
| The load | Poisson arrivals with the seed `rate`, a pool of 64 connections, 4 s, 3 runs after one warm-up run, one core and 512 MiB | It is the load of the plan `overhead`, with a longer run for the lower rates. |

The check `overhead-host` (`hostOverheadCheck`) has the rules of the check `overhead`, with the four sides of `HOST_SIDES`. It gives these values:

| Value | What it is |
| --- | --- |
| `<pair>/<side>.<measure>.overhead` | The value of the side less the value of the side `bare`, at the load of the pair. |
| `<side>.<measure>.overhead` | The median of the overheads of the side over the pairs. |

- The law set has the base `bare`. Thus each wire gets its own laws, for example `documents-mcp/overhead-host/<cpu>/cpu.request.overhead`.
- The three host sides start the same program with the same faces. Thus the difference of two wires is the cost of the wire, and not of the code in memory.
- The driver runs on Node, and its own work is in each latency. It is the same driver on the four sides. Read the difference of two sides, and not the latency of one side.
- The plan has no trigger and no laws yet: a person starts it.

### The idle base

The plan `idle` measures the idle base of each subject (CAP-48): the CPU time and the memory of the process with no request. A case of load mixes the idle part and the part of the requests. Thus the idle base comes from its own kind of case.

- **The idle case.** A case with `"idle": true` is an idle case. Each class keeps its request and has the rate 0. The duration of the case is the hold of each run.
- **The cell.** `cellOf` gives each class a stream at the rate 0, with its request, and it sets `idleBefore` of the harness to the hold. The harness takes the start reading, holds the open connections with no request, then takes the end reading. The series of the resources continues for all of the run.
- **The window.** The window of an idle run is the hold and the drain (`windowOf`). The driver has no arrival, thus it stops at the end of the hold.
- **The laws.** A plan with a law set has no idle case. An idle run answers no request, thus each measure for each request is null.

| Part | The value | Why |
| --- | --- | --- |
| The cases | `idle/bare` with `node-http`, and `idle/service` with `node-http-service` | The two subjects of the plan `overhead`. The difference of the two is the idle cost of the service runner. |
| The load | One core, 512 MiB, a pool of 64 open connections, the class `rate` with the bare request, at the rate 0 | The conditions of the plan `overhead`. Thus a base applies to the points of that plan. |
| The hold | 60 s, in each of 5 runs after one warm-up run | The longest period of the service subject is its liveness window of 45 s. The hold also gives 240 readings at the reading period of 250 ms. |

The check `idle` (`idleCheck`) gives these values. The measures are the measures of `IDLE_MEASURES`.

| Value | What it is |
| --- | --- |
| `<case>.cpu.rate` | The CPU time of the container over the elapsed time of a run, in cores. It is the median over the runs. |
| `<case>.memory.own` | The memory at the end of a run less the page cache, in bytes. It is the median over the runs. |
| `<case>.memory.own.high` | The highest reading of the memory less the page cache in a run, in bytes. It is the median over the runs. |
| `<pair>.<measure>.overhead` | The base of the case `<pair>/service` less the base of the case `<pair>/bare`. |

- Each run of an idle case sends no request, and it lasts the hold or more. A run that is shorter shows a harness with no hold. Each run has a read of each idle measure.
- `idleBaseOf` gives the base of one record. `idleBasesOf` gives the base of each idle record of some jobs (`readJobs`), with the name of the job and the CPU model. It uses only a job with no problem in its verdict.
- `netRequestCpu` gives the CPU time of one request less the idle CPU time of its run. At a low rate, the idle part of `cpu.request` is large.
- `idleBaseFor` gives the idle base of one record of load (CAP-83). The base must have the subject and the load of the record (`loadOf`): its instance and its connections. The rule takes the base of the same job first. Else it takes the idle base of the law. Else it takes the median of each idle measure over the bases of the CPU model of the record.
- The plan `idle-order` has the cases of the plan `idle` in the reverse order. Refer to "The memory difference".
- The plan has no trigger: a person starts it. Its time limit is 38 minutes.

#### The first values

The first Lab run of the plan (2026-11-26, 5 jobs) gave a base for each job, with no problem. Each job had a different CPU model. Each value is the median of the 5 jobs, and the range is the lowest and the highest job.

| Measure | `idle/bare` | `idle/service` | The overhead of the service runner |
| --- | --- | --- | --- |
| `cpu.rate` | 0.0061 core (0.0041 to 0.0093) | 0.0063 core (0.0042 to 0.0092) | +0.0003 core |
| `memory` | 31.95 MB (31.87 to 31.99) | 30.39 MB (30.15 to 30.48) | −1.56 MB |
| `memory.high` | 32.42 MB (32.39 to 32.49) | 31.43 MB (31.24 to 31.47) | −0.99 MB |

- **The CPU time.** An idle subject uses less than 1 % of one core. The CPU model changes the value more than the service runner does.
- **The memory.** The service subject uses approximately 1.5 MB less memory than the bare subject, in each of the 5 jobs. Refer to "The memory difference".

#### The memory difference

The memory of a run is the memory of the control group of the container (`memory.current`). The harness also records its parts: `anon`, `file`, `kernel` and `sock`. The parts of the Lab run 45749159514 show where the difference is (CAP-83).

| Part at the end of a run | `idle/bare` | `idle/service` |
| --- | --- | --- |
| `file`, the page cache | 1.37 to 1.39 MB in each run of each job | 0 in each run of each job |
| `kernel` | approximately 1.4 MB | approximately 1.4 MB |
| `anon`, the heap and the stacks | the two subjects differ by 0.2 to 0.6 MB | |

- **The page cache.** The difference is mostly the page cache. The two subjects read the same files of the image of the lab.
- **The order.** In each job, the case `idle/bare` runs first. Linux charges a page of the page cache to the control group that reads it first. The service container reads the same pages later. They are already in the cache, thus it gets no charge.
- **The probe.** The plan `idle-order` runs the service subject first. If the page cache then moves to the service side, the order is the cause.
- **The result.** In each of the 5 jobs of the Lab run 46450487488, the case `idle-order/service` had 1368064 to 1388544 B of `file`. The case `idle-order/bare` had 0. Thus the order is the cause.
- **The fix.** The page cache is not a cost of the subject. Thus an idle base and a net value use the memory less the page cache (`memory.own`, `memory.own.high`).

#### The laws net of the idle base

A measure of a law set with `"net": true` fits each point net of the idle base of its record (`netValueOf`, CAP-83). Only the measures of `NET_MEASURES` have an idle part. The plans `rate` and `overhead` have the mark on each of these measures. Their laws in the catalog have gross values until the next fit.

| Measure | The net value of a point |
| --- | --- |
| `cpu.request` | The median over the runs of `netRequestCpu`: `cpu.request` less the idle CPU rate times the elapsed time, over the answered requests |
| `memory`, `memory.high` | The median over the runs of `memory.own` or `memory.own.high`, less the same measure of the idle base. The two sides leave out the page cache. |

- **The bases.** The command of the laws and the command of the gate give the idle bases of the jobs of the records (`idleBasesOf`). The summary of the laws tells each bad idle record.
- **No base.** A point with no idle base is a problem of its law. A net law does not take a gross value.
- **The law.** A net law has the condition `idle` "net", and its title tells it. The gate reads each point of a net law net of its base.
- **The base of the law.** A net law keeps the idle base of its fit in the field `idle` (`lawIdleOf`). It is the median of each idle measure over the bases of its subject, its load and its CPU model. A gate plan has no idle case. Thus a gate read with no base of its own job takes the base of the law. The bases of the CPU model come last.
- **The overhead.** An overhead law with the net mark subtracts the base of each side. Thus its value is the overhead of the requests. The idle overhead of the check `idle` is the part with no request. The law keeps only the base of its side. The base side of a gate read takes its base from the jobs.

##### The idle terms of the compositions of Node

A net law gives no idle base. A composition with a net law and no idle term is a problem with the code `term`. Thus the first net laws need these terms, in the same pull request. An idle term on a law of gross values is a problem too, so the terms do not come first.

| Composition | The terms to add, each with `"over": "instance"` |
| --- | --- |
| `node-http/xeon-6975p-c/cpu` | `"law": "node-http/rate/xeon-6975p-c/cpu.request", "idle": "cpu.rate"` |
| `node-http/xeon-6975p-c/memory` | `"law": "node-http/rate/xeon-6975p-c/memory.high", "idle": "memory.own.high"` |
| `node-http-service/xeon-6975p-c/cpu` | `"law": "node-http-service/overhead/xeon-6975p-c/cpu.request.overhead", "idle": "cpu.rate"`, and the term of `node-http` with `"factor": -1` |
| `node-http-service/xeon-6975p-c/memory` | `"law": "node-http-service/overhead/xeon-6975p-c/memory.high.overhead", "idle": "memory.own.high"`, and the term of `node-http` with `"factor": -1` |

The factor -1 takes off the idle base of the bare server, because the base of the service has it too.

## The timed runs

A timed run is one job of the workflow `lab.yml`: it measures one plan on one runner of GitHub. Only CI starts a timed run, because the lab needs Docker and a machine with no other load.

| Event | The plans |
| --- | --- |
| The schedule, each night at 06:37 UTC | Each plan with the trigger `schedule`, on `main`. A red run on `main` tells the owner. |
| A ready pull request that changes an input of the timed runs | Each plan with the trigger `pull_request`, and the bench. A gate plan starts only for a change of an input of the gates. The bench starts only for two different arms ("The arms of the bench"). |
| A ready pull request that changes only `lab.yml`, or the lockfile entry of a package that the programs load | The smoke run: one job of the plan `control`, with no bench and no gate. It finds a break of the runner, the image or the harness. |
| A draft, and a pull request that changes no input | None. The section "The gates of a pull request" tells how the plan finds the inputs. |
| A dispatch by hand, with the input `plans` | The plans of the input. With no input, each plan with the trigger `pull_request`. |

A push to `main` starts no run: the next night measures each merge of the day in one run. A schedule or a pull request with the stamp of an earlier pass starts no plan ("The stamp of a pass").

The input `runs` of a dispatch is a JSON list of numbers, or a count. Each run of each plan is a job on its own runner, thus a limit can take the worst of many runners. For example, 5 runs of the plan `control`:

```sh
gh workflow run lab.yml -R metrograph-labs/capacity --ref <branch> -f plans=control -f runs='[1,2,3,4,5]'
```

### The packages of a law

A law holds for the packages that ran. Each record has the packages that its program loads, with their versions (`packages`). The versions come from the bundle of the program, so no list by hand is necessary. A law keeps four of them as conditions: `service`, `lag`, `otel-ts` and `rigor-bench`. A law has a condition only for a package that its program loads. The bare server loads no service, thus its laws have no `service`.

`staleLaws` compares each law with the lockfile. A law from an older package is stale, and a law with no version of a package is stale too. The test `law-packages.test.ts` fails when the repository has a stale law. A raise of one of these packages thus needs a Lab run on its branch, and its new laws.

A gate does not compare the packages. It measures the new packages against the law of the old ones, and so it can find a slower version.

### The changes after a raise

The folder `baselines` holds each law from before the last raise of the packages. Each file has the package versions of its runs as conditions, and it has no points. The versions come from the lockfile of the commit of each run. The older laws of the service come from the service 0.11.8.

`lawChangeRead` compares a new law with its older law. It reads the two laws at the two ends and at the middle of the loads that they share. Each change has an interval from the replicates of the two laws. The command `fit` writes the changes beside the laws, and the page shows them. This command writes them again:

```sh
node src/laws.main.ts changes
```

- The two laws come from different runs. A change names each other condition that differs, for example the duration of a run. Only a pair of runs with the same conditions gives the change of the packages alone.
- A larger cost needs a cause. A comparison that fails also needs one, because it can hide a larger cost. An older law with no new law has the state `gone`, and it needs a cause too.
- Write the cause into `baselines/causes.json`, with the id of the law as its key. When the cause is not known, write the item of the roadmap that finds it. A test fails for each law that needs a cause and has none.
- Before the next raise of a package, replace the files of `baselines` with the laws of `packages/capacity/laws`, and empty `causes.json`.

### The runs of a law

A law needs 5 jobs on one CPU model, and a runner gets its CPU model at random. 92 of the 408 jobs of three Lab runs got the Intel Xeon 6975P-C, the model of the laws (`LAW_RUN_CPU_SHARE`). Thus 48 jobs give the 5 jobs 99 times in 100 (`LAW_PLAN_JOBS`). 24 jobs give them 2 times in 3: in these runs, 11 of 17 plans got 5 jobs.

The input `models` of a dispatch names the CPU ids that measure (`CPU_IDS`). A job on another CPU model measures nothing. It ends after its setup and keeps its runner for some minutes only.

This command compares the law files with the plans. It gives each plan with no law, each plan with laws from other packages than the lockfile, and the commands that start their runs. It starts no run.

```sh
node src/laws.main.ts waiting
```

The option `--plan` gives the command for the named plans only. A plan that does not wait is an error. For example, these are the plans of the collector:

```sh
node src/laws.main.ts waiting --plan gc-heap --plan gc-alloc
```

- One dispatch starts at most 256 jobs, thus at most 5 plans with 48 runs.
- The option `--jobs` gives another count of jobs for each plan. A plan with long jobs can start with 24, and a second run then adds the jobs that it needs.
- Each command also starts the plans that give the noise of its laws. The laws of the collector need `floor-gc`, and each other law needs `floor`. A fit with no such job gives no law.
- The option `--ref` names the branch of the runs. A new version of a package needs it, because the runs on `main` have the packages of `main`.
- The plan `together` comes last, until its CPU model has a composition of its check. The check needs the laws of each ladder. Merge the laws of the earlier runs before its fit.
- When a dispatch gives fewer than 5 jobs on the model, start it again. Then give the ids of the two Lab runs to `laws.yml`.

### The laws on another Node

The subjects run on the image `NODE_IMAGE`. The input `node` of a dispatch gives another image of Node to the subjects of its plans (`withNode`):

```sh
gh workflow run lab.yml -R metrograph-labs/capacity -f plans=rate,floor -f runs=48 -f bench=none -f models=xeon-6975p-c -f node='node:<version>-alpine@sha256:<digest>'
```

- **The image.** It is the full version on Alpine with the digest of its index, for Node 22.19 or later. An index has the images of x64 and arm64. The command `docker buildx imagetools inspect node:<version>-alpine` prints the digest.
- **The subject.** Each case gets the image in its field `node`, and its subject gets the major as an end, for example `node-http-node26`. The program, its files and each request stay the same.
- **The driver.** It keeps the Node of the lab. Thus a change of a law is a change of the subject.
- **The laws.** They have their own ids, for example `node-http-node26/rate/xeon-6975p-c/cpu.request`, and the condition `node` has the full version. They replace no law of the lab. No gate and no composition reads them.
- **The checks.** A check that knows a subject by its name reads `subjectNameOf`. Thus the pairs of an overhead and the heap limit of V8 have the same checks on each Node.
- **One fit for each Node.** A fit refuses the jobs of two versions. Thus give the runs of one version to one start of `laws.yml`.
- **The noise floor.** The plans `floor` and `floor-gc` stay on the Node of the lab. The floor is the noise of a runner.
- **The plans.** A gate plan and a plan of start cases refuse the input. An empty list of plans has a gate plan, thus name the plans.

The page shows these laws in a layer of their own. They are not a part of the goal.

### The steps of the workflow

The workflow has three steps:

1. The job `plan` reads and examines each plan file. Then `selectPlans` gives the plans of the event, and `matrixOf` gives one job for each run of each plan. A plan with a problem, an unknown id and a selection with no plan stop the workflow.
   Each job gets the time limit of its plan (`planMinutes`) and the swap of its targets (`planSwap`). Some runners have no swap, thus the job adds a swap file when the runner has less.
2. Each job measures its plan with `timePlan`: each case with `measureCase`, and each start case with `measureStart`. Then the check of the plan gives the verdict (`verdictOf`), with the problems of each start record. A verdict with a problem fails the job. The summary of the job has the CPU model, each value of the check and each problem.
3. Each job uploads its folder as the artifact `lab-<plan>-<run>-<attempt>`.

A rerun of the failed jobs of a run uploads only the artifacts of those jobs, with the next try. The other artifacts keep their first try. Thus the gates download the artifacts of all tries. With `--latest`, `gate.main.ts` and the bench gate read only the latest try of each artifact (`latestAttempts`).

### The gates of a pull request

A draft starts one job: `checks` of the shared CI. The other gates start when the pull request becomes ready, and at each push to a ready pull request. A draft has no check with the name `CI OK`. Thus the ruleset of `main` holds the merge until the ready run passes.

The job `give-way` of `pull-request.yml` computes the gates that a change needs, with `pull-plan.main.ts`. The value `lab` is one of these:

| Value | The change | What starts |
| --- | --- | --- |
| `gates` | An input of the gate plans, or an unknown path | Each plan with the trigger `pull_request`, and the bench |
| `plans` | An input of only the bench or the plan `control` | The bench and the plans with no gate |
| `smoke` | `lab.yml`, or the lockfile entry of a package that the programs load | One job of the plan `control` |
| `none` | No input | Only the job `Lab OK`, for the bench of the earlier heads |

- **The modules.** `esbuild` gives each module and each package that the programs of `lab.yml` load. The programs of the subjects come from the plan files. An import of only a type is not an input.
- **The data.** `DATA` of `pull-plan.ts` names the data that the programs read. A test starts the programs, records each file that they read, and fails when an input is missing.
- **The packages.** A new range of a loaded package in `packages/lab/package.json` starts the plans of that package. Thus an update of the harness starts the gates.
- **An unknown path** starts each gate. A path is known when a program loads it, or when a class of `KNOWN` holds it. An error of the plan starts each gate too.
- **The choice of each plan.** With `gates` or `plans`, the job `plan` of `lab.yml` leaves out each plan that the change cannot reach ("The inputs of a plan"). An unknown path and an error of the plan start each plan with no choice.
- **The rig records.** The workflow `rigs.yml` starts for a change of `docs/rigs.json` or of the workflow.
- **The night** starts each plan on `main`, for each merge.

To show the inputs of each part, start `node packages/lab/src/pull-plan.main.ts --list`.

### The arms of the bench

The bench times the head against its base commit. Two arms with the same bytes are the same program, thus their times answer no question. The job `plan` compares the arms with `bench-arms.main.ts` before it starts the bench.

- **The content of an arm.** It is each file that the bench loads or reads in the checkout of the arm. It has the programs of the bench, the package `capacity` and the files of each npm package. It also has the laws, the compositions and the files of the gate.
- **The checkouts.** The bench makes a git worktree for each arm with the same steps (`benchCheckouts`). No arm is the work tree. The child of the bench loads modules of the package `capacity` of the work tree. An arm in the work tree shares them, and its times are then 10 to 14 % less in some cases.
- **The A/A proof.** With one commit in the two arms, the gate reads the claim in the two directions (`bothWaysRead`). Then a head that is too fast is a fault of the bench, and the gate fails. The test `bench-run.test.ts` proves it with no clock. For a proof on the runners, start a dispatch with `bench` "only" and the commit of the branch in `base`.
- **The hash.** The command installs the base commit in a git worktree, as the bench does. The hash of an arm is the SHA-256 of its paths and of the bytes of each file.
- **Two equal hashes** start no bench. The summary of the job `plan` has the two hashes.
- **One changed byte** starts the bench, and so does an error of the compare. The summary names the first file that is different.
- **A dispatch** does not compare the arms. A bench of two equal arms measures the noise and the offset of the bench.

### The tries of the bench

The gate of the bench reads each case at 12, 24 and 48 rounds in each of its two jobs. Each look has a try of its own (`BENCH_TRIES`):

| Try | Jobs | Rounds of each slot after it | The gate after it |
| --- | --- | --- | --- |
| 1 | `bench` | 12 | `bench-gate` |
| 2 | `bench-again`, only for a case with no read or with a noisy job | 24 | `bench-again-gate` |
| 3 | `bench-last`, only for a case with no read or with a noisy job | 48 | `bench-final` |

- **No read is not a pass.** A gate with a next try gives its cases with no read to that try. A case with no read at 48 rounds fails `bench-final`.
- **A noisy job is not a pass.** A job with an A/A noise above the noise cap comes from a noisy machine. The next try measures its slot again on a new runner.
  - The new job has all the rounds of the slot, and the read leaves out the noisy job. The quiet jobs of the case stay.
  - The cap reads only the jobs whose rounds the deciding look uses. In the last try, a quiet slot gets more rounds for a later look, and their noise counts only when that look decides.
  - A case gets new jobs at most two times, in the tries 2 and 3. A case above the noise cap after them fails `bench-final`.
  - The choice reads only the A/A noise. A case beyond the limit gets no new job, also when its noise is above the cap.
  - The summary of each gate names each noisy job: its case, slot, try, noise, CPU model and runner.
- **The cost.** A round of a short case takes approximately 4.8 s, and the fixed steps of a job take 27 s.
  - A second try with 36 rounds costs 229 s more for each case with no read at 12 rounds.
  - A third try costs 283 s for each case with no read at 24 rounds, and one more gate of 24 s.
  - Thus the third try costs less when fewer than 3 of 4 cases reach it. In the two runs with short cases in the second try, 1 of 5 cases had no read at 24 rounds.

### The noise cap of the bench

The file `bench-limits.json` holds the noise cap of the bench gate. The workflow `bench-limits.yml` gives it again from 5 or more Lab runs on `main` with a bench:

```sh
gh workflow run bench-limits.yml -R metrograph-labs/capacity -f runs='<Lab run> <Lab run> <Lab run> <Lab run> <Lab run>'
```

- **The runs that count.** This command tells which Lab runs give the cap, and why each other run does not. Its last line is the command that comes next. It also tells how many runs are missing. A run with no folder in `records` is not read, and then the last line downloads it. A run with an empty folder has no bench.

  ```sh
  gh run list -R metrograph-labs/capacity -w lab.yml --branch main --limit 200 --json databaseId,headBranch > runs.json
  mkdir -p records/<Lab run>
  gh run download <Lab run> -R metrograph-labs/capacity -p 'bench-*' -D records/<Lab run>
  node src/bench-scale.main.ts runs --list runs.json --runs records
  ```

- **The verdict of a run** has no effect. The A/A pair times the base two times. A choice by the verdict hides the jobs with much noise.
- **The cap of today.** The 16 Lab runs on `main` with a bench from 7 to 23 December 2026 give 230 jobs of 12 rounds. The worst A/A spread is 0.0741 and the spread is 0.0686, thus the cap is 0.1427. The cap before was 0.2956, from jobs of 6 rounds.
- **The outliers.** The rule takes out 8 of the 230 jobs. The largest of them has the spread 0.1274, thus none of the 230 jobs is above the cap.
- **The records.** The workflow reads the artifacts `bench-*` of each run. It refuses a run of another branch or another workflow. A case has a job for each slot, and the label of a job has its slot and its try.
- **The rounds.** A job of fewer rounds than 12 is an error, because a job of the gate has 12 rounds or more.
- **The result.** The workflow opens a draft pull request with the new cap and the cap before. A person examines it. The cap of today comes from the command `limits` on the artifacts of the runs. The first run of the workflow itself is left.

### The bench of the earlier heads

A run can skip its bench, and then a red bench of an earlier head has no effect on the check. The command `bench-history.main.ts` reads the earlier runs of the same pull request. The job `Lab OK` starts it.

- **The reason.** The summary tells why the bench jobs were skipped. For example, the push did not touch their paths, or the same inputs passed in an earlier run.
- **The verdict of a run.** The gate of the last try that started decides: `bench-final`, then `bench-again-gate`, then `bench-gate`. A cancelled or skipped bench decides nothing.
- **The rule.** The newest run with a verdict decides. A red bench with no green bench after it fails the job, and the text names the run.
- **The exit.** Correct the cause, or start a dispatch of `lab.yml` on the branch with `bench` "only" and no `base`. After a green bench, start the job `Lab OK` again. A dispatch with a named `base` does not count, because it can compare a commit with itself.
- **An error** of the GitHub API fails the job: no read is not a pass.

### The stamp of a pass

The stamp is the SHA-256 of the inputs of the timed runs: the action `pass-stamp` of the template makes it in the job `changes`.

- **The inputs.** The stamp holds each file of the paths of the step `pass`, the lockfile and `lab.yml`. It also holds the label of the runner and the Node.js major. The limits of the bench are in `packages/lab`.
- **The commits.** A pull request stamps its merge commit and its base, because the bench times the two. A schedule stamps `main`.
- **The skip.** A run with the stamp of an earlier pass starts no plan, no gate and no smoke run. The summary `Lab OK` names the run that passed.
- **The record.** The job `Lab OK` keeps the stamp of each run that started its plans and passed, in the cache of GitHub Actions. A record of `main` is for all runs. A record of a pull request is for that pull request only.
- **A dispatch** gets no stamp: it always starts its plans.
- **A fault** of the stamp gives no stamp. Then the plans start.

### The inputs of a plan

The function `planInputs` gives the files that can change the records of a plan. The command `plan-inputs.main.ts` writes them as job rules (`planRules`), in the format of the selector of precise CI:

```sh
node packages/lab/src/plan-inputs.main.ts                 # each plan of the trigger pull_request
node packages/lab/src/plan-inputs.main.ts --plans rate    # one plan
```

```json
{ "workflow": "lab.yml", "job": "lab/rate", "packages": "none", "paths": ["packages/lab/plans/rate.json", "packages/lab/src/cell.ts"] }
```

- **The modules.** `esbuild` finds each module that the program of the job and the subjects of the plan load. Thus the list follows the code, and no person keeps it.
- **The code of a start.** Only a plan with a start case loads `start-measure.ts`, with a lazy import. Thus a change of the code of a start starts no plan of load. The list `LAZY` names each lazy import, and a lazy import that is not in the list is an error.
- **The data.** The rule has the plan file. A gate plan also has the plan of its laws, the plan `floor` and the law files.
- **The check.** A test starts the program and makes the cells of a plan in a child process. A hook records each file that the child loads or reads. A file that the rule does not cover fails the test.
- **The choice.** In a pull request, the job `plan` of `lab.yml` writes the rules and gives them to the action `select` of the template. The action writes the choice of each plan. `timed.main.ts plan --selection <file>` then leaves out each plan that the change does not reach (`choosePlans`).
- **The safe side.** A rule that fails, a record with no read and a plan with no choice start the plan. A change of the lockfile or of a workflow starts each plan. The schedule and a dispatch do not read the choice, thus each night measures each plan on `main`.
- **The changes with no choice.** An unknown path, an error of `pull-plan.ts` and a change of a file of `PLAN_FILES` start each plan. The input `every` of `lab.yml` then stops the choice.

| A pull request that changes only | The plans of the trigger `pull_request` that it can change |
| --- | --- |
| `src/start-measure.ts` or `src/subject/app-start.main.ts` | 0 of 3 |
| `plans/rate.json` | 1 of 3: `gate-rate` |
| `src/subject/node-http.ts` or `src/gate.ts` | 3 of 3 |

### The share of the runners

The runners of the owner of the repository are a pool of 60 jobs, and the repositories of the owner share it. This repository uses at most 60 % of the pool: 36 jobs at one time.

| Event | The group of the run | A newer run of the group |
| --- | --- | --- |
| A pull request | `pull-request-<ref>` of `pull-request.yml`, which calls this workflow | It cancels the run in progress. |
| The schedule | `lab-schedule` | It waits. GitHub keeps the run in progress and the newest run that waits. |
| A dispatch | `lab-workflow_dispatch-<run>` | It cancels nothing. |

- **A burst of merges.** A push to `main` starts no run. The next night measures each merge of the day in one run.
- **The peak of a run.** Each matrix starts at most 3 jobs at one time (the rule `runner-budget` of `@mark1russell7/conventions`). The bench starts after the lab, its gate and the second look of the gate (CAP-37, CAP-120). Thus a run has at most 3 jobs at one time. The test `runner-share.test.ts` holds this peak.
- **One workflow of pull requests.** `pull-request.yml` is the only workflow with the event `pull_request` (CAP-126). Its job `give-way` lets one run past at a time. Then it calls `ci.yml`, and after it `security.yml`, `lab.yml` and `rigs.yml`. Thus a run holds at most 7 jobs, and 8 runs that wait hold 1 runner each: 15 runners. A draft holds 1 runner and does not wait. The test `runner-share.test.ts` holds this peak.
- **The rule.** At most 2 dispatches go on at one time, next to the one run of a pull request. Each run that waits holds 1 more runner. The schedule starts at 06:37 UTC, when the other runs are few.
- **The measure.** On 1 December 2026 at 18:09 UTC, the Lab runs of pull requests held 18 runners at one time. At 21:55 UTC, the shared pool had 60 jobs in progress and 398 queued jobs. Thus the rule went from 3 runs to 2 runs (CAP-120).
- **The slot.** The first step after the setup of the job `plan` holds the rule: the action `give-way` of the template. A run of a pull request or a dispatch waits while 2 earlier dispatches are open. The run with the lowest id goes first, so the wait ends. A waiting run holds one runner, not the runners of its matrices. The wait stops at 60 minutes: then the run goes on, and a notice names the runs that it counted.
- **The schedule does not wait.** It is the one measure of `main`. GitHub can start it many hours late: on 30 November 2026 at 19:42 UTC. A schedule run holds at most 3 runners: the other jobs of its matrix wait in the run. A night with the stamp of an earlier pass starts no plan.

### The runs at one time

`runner-load.main.ts` measures the most runs at one time of each workflow and class, from the Actions records of a repository (CAP-125). The model is `inService` of `@mark1russell7/capacity`.

```sh
# The Actions API gives at most 1000 runs for each query. Fetch one query for each day.
gh api --paginate "repos/<owner>/<repo>/actions/runs?created=<date>&per_page=100" --jq '.workflow_runs[]' >> runs.jsonl
node src/runner-load.main.ts runs.jsonl --from 2026-11-25 --to 2026-12-02
```

- **The key.** The key of a run is its workflow file and the class of its event (`eventClass` of `@mark1russell7/conventions`), for example `ci.yml@pull`.
- **The stay.** A completed run holds a runner from `run_started_at` to `updated_at`. A run in progress is a censored stay. The read leaves out a skipped run and a queued run.
- **The coverage.** The command stops when the first run is more than one day after `--from`. Then a query lost its oldest days at the cap of 1000 runs.
- **The output.** The last line is JSON: the values of the option `runs` of the rule `runner-peak` of `@mark1russell7/conventions`.

#### The weekly refresh (CAP-129)

```sh
node src/runner-load.main.ts runs.jsonl --refresh ../../package.json
```

- **The window.** The option `--refresh` reads the runs of the 7 days before the read (`REFRESH_DAYS`).
- **The wait.** The runs before the merge of the one workflow of pull requests are of other workflows (`ONE_PULL_SINCE`, CAP-126). Thus the refresh writes no values until its 7 days start after that merge. That is the case from 9 December 2026.
- **The write.** The command writes the values into the option `runs` of the rule `runner-peak` in the root `package.json` (`withRunsOption`).
- **The workflow.** `runner-load.yml` starts each Wednesday. It fetches the records of the last 8 days, one query for each day. When the values change and the peak is within the share, it opens a pull request with the token of the App.
- **The gate.** The check of the conventions in the CI of that pull request reads the new values. The pull request merges by itself when its checks pass.
- **A peak above the share.** The refresh then opens no pull request, because the check refuses its values. The run gives a warning, and its summary has the peak and its parts. A person decides about the share.
- **The peak.** The command also tells the peak of the rule with the new values, its parts and the share (`sharePeak`). It writes `fits` into `GITHUB_OUTPUT`. Thus the refresh shows a refused value before the check.

##### The first refresh

The first refresh read the 252 runs of 15 to 22 December 2026. The rule then counts 40 jobs, and the share is 36. Thus `package.json` does not hold the values, and the burst stays.

| Class | With the burst | With the measured runs |
| --- | --- | --- |
| `pull-request.yml@pull` | 15 jobs, a burst of 9 runs | 14 jobs, 8 measured runs |
| The classes `other` | 7 jobs, the largest class one time | 15 jobs, the sum of the measured classes and the largest other class |
| All classes `push`, and `queue.yml@pull` | 11 jobs | 11 jobs |

- **The cause.** The rule adds up each measured class `other`: `lab.yml`, `start-limits.yml`, `pages.yml` and `security.yml` give 8 jobs. Without the measured runs, the rule counts only the largest class.
- **The true peak.** In the same 7 days, these four classes held at most 6 jobs at one time. The sum of 8 is thus a bound that the records did not reach.
- **The parts of 40.** The one pull workflow gives 14 jobs, and the classes `push` with `queue.yml@pull` give 11. The measured classes `other` give 8. A dispatch of `release.yml` gives 7, because the shared CI in it has 7 jobs.

##### The second refresh

The second refresh read the runs of 17 to 24 December 2026. The rule then counts 47 jobs, and the share is still 36. Thus `package.json` does not hold these values.

| Class | The first refresh | The second refresh |
| --- | --- | --- |
| `pull-request.yml@pull` | 14 jobs, 8 measured runs | 15 jobs, 9 measured runs |
| All classes `push`, and `queue.yml@pull` | 11 jobs | 11 jobs |
| The measured classes `other` | 8 jobs | 14 jobs |
| A dispatch of `release.yml`, the largest other class | 7 jobs | 7 jobs |

- **The cause.** `lab.yml` and `start-limits.yml` each had 2 runs at one time, and a run holds 3 jobs. Each of the two classes thus counts 6 jobs.
- **The true peak.** In these 7 days, at most 2 runs of all classes `other` were in progress at one time. They held at most 6 jobs, and the rule counts 21 jobs for these classes.
- **The bound of the pull runs.** At most 7 runs of `pull-request.yml` were in progress at one time. The model `inService` gives a bound of 9, which is also the burst.
- **The values move.** The peak went from 40 to 47 in two days. A share from one refresh can thus fail the check of the next refresh.
- **The decision.** A share of 40 lets the refresh merge. The peak of the four classes together, in place of their sum, gives 38, so it is not sufficient. To stay at 36, the workflows must hold 4 jobs less. Only a person changes the share.

##### The third read

This read took the runs of 21 to 28 December 2026 by hand, with the same command. `runner-load.yml` came to `main` on 25 December 2026, thus its first Wednesday is 30 December 2026. The rule counts 52 jobs, and the share is still 36. Thus `package.json` does not hold these values.

| Class | The second refresh | The third read |
| --- | --- | --- |
| `pull-request.yml@pull` | 15 jobs, 9 measured runs | 14 jobs, 8 measured runs from 161 runs |
| All classes `push`, and `queue.yml@pull` | 11 jobs | 14 jobs |
| The measured classes `other` | 14 jobs | 17 jobs |
| A dispatch of `release.yml`, the largest other class | 7 jobs | 7 jobs |

- **The option `burst`.** Its value is 9 runs. The one pull workflow gave 8, 9 and 8 in the three reads, thus the burst agrees with the measure. The measured value alone lowers the peak by only 1 job.
- **The cause.** Two workflows are new in the count: `start-law-gate.yml` and `start-pin.yml` give 3 jobs each. No run of `start-pin.yml` is in the window, thus its value is not a measure.
- **The true peak.** At most 3 runs of the classes `other` were in progress at one time, on 27 December 2026. They held at most 9 jobs, and the rule counts 24 jobs for these classes.
- **The trend.** The three reads give 40, 47 and 52 jobs. The growth comes from the classes `push` and `other`. The pull requests stay at 14 or 15 jobs.
- **What is not sufficient.** With 9 jobs in place of the sum of 17, the peak is 44. That is still above 36. To stay at 36, the workflows must hold 16 jobs less.
- **The decision.** Only a person changes the share. Until then, the refresh gives a warning each week, and it opens no pull request.

##### The first timed refresh

The first Wednesday run of `runner-load.yml` ([52823545789](https://github.com/metrograph-labs/capacity/actions/runs/52823545789), 30 December 2026) is green. It read 361 stays from 23 to 30 December 2026. The rule counts 51 jobs, and the share is still 36. Thus the run gave its warning, and it opened no pull request.

| Class | The third read | The first timed refresh |
| --- | --- | --- |
| `pull-request.yml@pull` | 14 jobs, 8 measured runs from 161 runs | 11 jobs, 5 measured runs from 136 runs |
| All classes `push`, and `queue.yml@pull` | 14 jobs | 14 jobs |
| The measured classes `other` | 17 jobs | 19 jobs |
| A dispatch of `release.yml`, the largest other class | 7 jobs | 7 jobs |

- **The cause.** The pull requests hold 3 jobs less than in the third read. `lab.yml` had 3 runs at one time and counts 7 jobs, and `runner-load.yml` itself is a new class with 1 job.
- **The trend.** The four reads give 40, 47, 52 and 51 jobs. Each read is above the share.
- **What is not sufficient.** With no class `other` at all, the peak is 25. With the measured classes `other` only, it is 44. To stay at 36, the workflows must hold 15 jobs less.

### The folder of a run

| File | What it is |
| --- | --- |
| `<case>.record.json` | The record of each case, with the format `capacity-record/1` or `capacity-start-record/1`. The id of the case has `-` for each `/`. |
| `<case>.result.json` | The raw result of the cell of each case, or of the run of the children of a start case. A later analysis can judge it again. |
| `timed.json` | The manifest of the run, with the format `capacity-timed/1`. |

The manifest has the plan, the CI run and its `attempt`. It also has the machine of the first record, the times, the files of each case and the verdict. The CI run (`runOf`) has the form of a run of the evidence of a law: its address, its commit and its UTC time. Thus a law file gets its evidence from the manifest (refer to [The laws](#the-laws)).

- **The CPU model** of a run is `machine.cpu` of the manifest and of each record. The summary of the job also tells it.
- **The commit** of a pull request is the merge commit, because the job measures the code of that commit.
- **A case that throws** stops the plan with no manifest. The files of the cases before it stay in the artifact.
- **The command.** `node src/timed.main.ts plan --event <event>` gives the matrix as JSON, with no Docker. `node src/timed.main.ts measure --plan <id> --out <folder> --run <number>` measures a plan. Only CI starts `measure`. The run turns the order of the arms of a start case.

### The connections, the requests in flight and the work that blocks the loop

Four plans give the laws of duration and concurrency (CAP-22). Each plan moves one amount, and the other amounts stay at the values of the plan `rate`.

| Plan | The variable | The values | The rate | The pool |
| --- | --- | --- | --- | --- |
| `connections` | `concurrency`, the size of the pool | 1 to 1024 connections, in steps of two times | 100 requests each second | The variable |
| `inflight` | `wait`, the wait of a request with no CPU time | 1 ms to 1024 ms, in steps of two times | 100 requests each second | 256 |
| `block-work` | `work`, the CPU time of a request on the main thread | 100 µs to 8000 µs | 100 requests each second | 64 |
| `block-rate` | `rate` | 50 to 400 requests each second | The variable, with a CPU time of 2000 µs for each request | 64 |

- **The open connections.** The harness opens each connection of the pool at the start, and the subject keeps each one. Thus the slope of `memory.high` over `concurrency` is the memory of one open connection.
- **The requests in flight.** At the rate λ, a wait of w gives λ·w requests in flight (the law of Little). Thus the slope of `memory.high` over `wait`, divided by the rate, is the memory of one request in flight. At 1024 ms, approximately 102 requests are in flight. The pool of 256 keeps the client from a queue.
- **The work that blocks the loop.** The work of a request blocks the event loop of the subject. Thus the requests wait in a queue for the loop, and the latency is a queue law. The form `queue` gives its capacity: the work or the rate where the latency has no limit.
- **The load stays below the capacity.** At 8000 µs and 100 requests each second, the loop is busy 0.8 of the time. At 400 requests each second and 2000 µs, it is busy 0.8 of the time too. Past the capacity, the queue grows with no limit, and a run has no stable latency.
- **The lag of the loop.** Each record also has the lag of the loop of the subject (`loop.lag.mean`, CAP-68). The law sets do not read it yet. The latency of the driver holds the wait in the queue.

The law sets have these measures:

| Plan | Measures |
| --- | --- |
| `connections` and `inflight` | `memory.high`, `cpu.request` and `latency.p50`, with the forms `constant`, `linear`, `power`, `logarithm` and `hinge` |
| `block-work` and `block-rate` | `latency.p50` and `latency.p90` with the forms `constant`, `linear`, `power`, `hinge` and `queue`, and `cpu.request` |

- The check `rate` judges the records, as for the plans of the request size.
- The plans have no trigger: a person starts each one with [48 runs on one CPU model](#the-runs-of-a-law).

## The laws

A plan with the field `laws` gives laws from its records. The law set tells the class of its cases, the load variable and each measure of a law. The plans `rate`, `age`, `overhead`, `overhead-host`, `size-body`, `size-reply`, `connections`, `inflight`, `block-work`, `block-rate`, `gc-heap`, `gc-alloc`, `base-rate`, `heap` and `alloc` have a law set. The six plans `parts-*` and the four plans `runs-*` also have one. The variable of a law set is the rate, a field of the request, a level, `age` or `concurrency`. The time of the runs of each case gives `age`, and the size of its pool of connections gives `concurrency`.

```json
"laws": {
  "class": "rate",
  "variable": { "id": "rate", "unit": "{request}/s", "scale": "log" },
  "measures": [
    { "id": "cpu.request", "title": "The CPU time of one request", "residual": "relative", "forms": ["linear", "hinge"] },
    { "id": "latency.p50", "title": "The median latency of a request", "residual": "relative", "served": 0.97, "knee": { "kind": "floor", "share": 1 } }
  ]
}
```

- **The check of the set.** `lawSetProblems` examines the set with the plan. Each case must be a case of load of the class of the set. The demand of each case must give a point of the variable. The time of the runs gives the variable `age`. Each measure must have a noise floor (`FLOOR_MEASURES`).
- **One law for each CPU model.** The id of a law is `<subject>/<plan>/<cpu>/<measure>`, for example `node-http/rate/epyc-7763/cpu.request`. `CPU_IDS` gives the id of each CPU model of the runners. A CPU model with no id gives a problem, not a law.
- **The arm64 runners.** `CPU_IDS` has the id `neoverse-n2`. Node gives the model `unknown` for a CPU part that it does not know. A later release of `@mark1russell7/rigor-bench` gives the name from the part number. Without that release, an arm64 runner gives no law.
- **The points.** Each case of each job gives one point: the median of its runs. A law needs 40 points or more (`leastCount` of the level 0.95). It also needs 5 jobs or more on the CPU model (`leastGroups` of the level 0.95), because the bootstrap draws whole jobs. A CPU model with fewer points or jobs gives no law, and the summary tells it. Dispatch the plan with `-f runs='[1,2,3,4,5]'` or more runs.
- **The jobs.** A job with no CI run, with a problem in its verdict, or with records of two CPU models gives no point. The summary tells each skipped job.
- **The conditions.** The facts that do not change between the points are the conditions of the law (`conditionsOf`). They are the class, the CPU model, the limits, the duration and the arrivals. The connections and the version of the harness are conditions too. The digest of the files of the subject is the condition `subject.files`. A case on another Node also gives the condition `node`. A case with other facts gives a problem.
- **The noise.** Each law gets the floor of its measure from the jobs of the check `floor` on the same CPU model. With no floor on that CPU model, the law gets the largest floor of the jobs.
- **The fit.** `fitLaw` of `@mark1russell7/capacity` fits each form of the measure. The law keeps each form that lost, with its error, in `fit.losers`. `checkLaw` examines each law before the command writes it.
- **The run points.** The law keeps each point of its fit in `points`, in the order of the residuals (`runPointsOf`). A point has its load, its value, the index of its run in the evidence and the start time of its job. The site draws them on the curve. The lower bounds of a fit are in `bounds`, and the site draws them as triangles.
- **The bootstrap draws jobs.** The plan fixes its rates, thus a rate is not a random unit. The independent unit is the job: one runner machine that measures each rate. Each run of the bootstrap draws whole jobs (`bootstrapGroups`). Thus each replicate has each rate, and its interval has the variation between the machines. The held-out fit holds out whole rates, because it ranks the shape of each form.
- **The served share.** A measure with the field `served` keeps only the points where the subject keeps up with the offered rate. The range of the law is the range of these points, and the law has the condition `served`.
- **The tail count.** A quantile measure with the field `tail` keeps only the points with enough arrivals for its quantile. The law has the condition `tail`.
- **The knee.** A measure with the field `knee` gives the knee of each law in its range, with `lawKnee` of `@mark1russell7/capacity`. A search that cannot apply gives a problem, and the law stays.
- **The overhead.** A set with the field `base` gives the laws of the difference of two sides in each pair. Refer to [The laws of the overhead](#the-laws-of-the-overhead).

### The served share

A case keeps up when the subject serves the share `served` of the offered rate or more. `servedShare` gives the least share that the records show:

- Each planned time of a request is in the duration `T` of a run.
- Each reply comes at most `latency.max` after its planned time.
- Thus the subject serves the requests of `T` in `T + latency.max` or less. The share is `T / (T + latency.max)` or more.

The latency is the median of the runs of the case. The plan `rate` gives the share 0.97 to its three latency laws. With runs of 4 s, a case keeps up when its `latency.max` is 123.7 ms or less. With runs of 1 s, the limit is 30.9 ms.

- **Why a cut.** Past the limit of the core, a queue grows in the driver for the duration of the run. Then the latency tells the duration of the case, not a property of the subject. One law of a smooth form cannot fit both regions.
- **The other laws.** The laws of the CPU time and of the memory have good fits on all of the range. Thus their measures have no field `served`.
- **Too few points.** With fewer than 40 points that keep up, the law of the measure goes into the list of skipped laws.

### The tail count

The quantile of a run is a rank of its arrivals. With few arrivals, a high quantile is the latency of a few slow requests, not a property of the subject. The field `tail` of a quantile measure gives the least count `k` of requests in the tail of the quantile.

- **The rule.** A quantile `q` needs `k / (1 - q)` arrivals or more in each run (`tailNeed`). The run of a case with the fewest arrivals decides.
- **The count of the plan `rate`.** The plan gives the count 10 to its three latency laws. Thus the median needs 20 arrivals, the 90th percentile needs 100, and the 99th percentile needs 1000.
- **The cut.** A point with fewer arrivals stays out of the law, and the summary tells it. With fewer than 40 points in the range, the law goes into the list of skipped laws.
- **The cut on the Intel Xeon 6975P-C.** Each run has 111 arrivals at 100 requests each second and 295 at 300. At 1000, each run has 1000 or more. Thus the count cuts the rates 100 and 300 from the law of the 99th percentile. It cuts no point from the laws of the median and of the 90th percentile.

### The knee of a latency

The knee of a latency is the rate where the latency leaves its floor. The plan `rate` gives the rule `{ "kind": "floor", "share": 1 }` to its three latency laws: the first rate where the latency is two times its floor.

- **Why the floor, not the start.** At 100 requests each second, the median latency is 0.35 ms. From 1000 to 12000, it is approximately 0.13 ms. Thus the start value is not the floor.
- **Why a floor for each replicate.** The knee of a replicate is after its own floor. With the floor of the constants as one amount, a replicate with a high start had its knee at 100, the start of the range. That is not a knee.
- **The fall at a low rate.** The median goes from 0.354 ms at 100 to 0.140 ms at 2000. The 90th percentile goes from 0.511 ms to 0.231 ms. The tail count cuts no point of these laws, thus the fall is not an effect of the estimate. It is a cost of the subject at a low rate.
- **The rates below 1000.** The laws of today rest on the rates 100 and 300 there. The plan has the rates 133, 178, 237, 316, 422, 562 and 750 between 100 and 1000. The next fit of the laws has these points. A run of 4 s at 100 requests each second plans 400 arrivals. The 90th percentile needs 100 arrivals in each run, thus its law keeps each low rate.
- **The cause of the fall.** The form `fall-power` gives the fall. The records do not tell its cause. Idle cores and cold caches are candidates.
- **The 99th percentile does not fall.** It goes up from 1.11 ms at 100. The tail count cuts the rates 100 and 300, thus its law starts at 1000. With runs of 4 s, the tail count keeps the rates from 316.
- **Why the tail leaves first.** On the Intel Xeon 6975P-C, the 90th and the 99th percentiles are two times their floor between 3000 and 4000. The median is two times its floor near 16000. A delay that stops a share of the requests can cause this, for example a stop of the event loop. A quantile `p` leaves its floor when that share is more than `1 - p`. The records have no measure of garbage collection, thus this cause is not certain.
- **Each replicate has each rate.** The fall of the 90th percentile rests on the two lowest rates, 100 and 300. A bootstrap of whole rates left out the rate 100 in approximately one third of its replicates. These replicates extrapolated the fall, and 11 of 200 had a value of 0 or less at a low rate. The bootstrap draws whole jobs, thus each replicate has each rate. On the Intel Xeon 6975P-C, no replicate of the three laws has a floor of 0 or less.
- **The law of the median.** The forms `power` and `fall-power` had the smallest held-out error. In each replicate, their exponent is 4: the end of the search of a grid that ends at 3. `fitLaw` gives a reason for a form with a shape at the end of its search, and the next form wins. That form is `queue`, with the knee 12750 and the interval 12220 to 13180.
- **The limit of the law of the median.** Its shape is not the shape of the points. At 100 requests each second it gives 0.10 ms, and the jobs measured 0.354 ms. From 6000 to 14000 it is above the jobs, thus its knee comes before the measured one near 16000. At the rate 33000, 6 of the 190 held-out residuals are -1, thus the lower end of its range for one new job is 0. A form that falls and then has a queue is left.

### A known problem

The field `known` of a measure marks a problem that the fit of the measure gives until an item of the roadmap removes it. No measure has a mark today. The median of the plan `rate` had one until the first fit with the rule for a shape at an end of its search.

- **The codes.** The code is one of `KNOWN_CODES`, the codes of `checkLaw` that come from the data of a fit. Today the list has only `flat`. Each code of the list refuses the law, thus a measure with a mark has no law file.
- **A known problem.** The fit puts a problem of the measure with that code into the list `known`, with its item. The summary tells it, and it does not fail the fit.
- **Each other problem** fails the fit, also a problem of the same measure with another code.
- **A mark that the fit does not meet.** A law of the measure is a problem with the code `known`, and it fails the fit. Thus the item must remove the mark. A measure that gives no fit on a CPU model gives no read of its mark.
- **The check of the plan.** The item is the id of an item of the roadmap, for example `CAP-57`. The code is one of `KNOWN_CODES`.
- **Why a mark, not a red run.** A workflow that fails in each run teaches its readers to ignore a failure. The mark keeps the run green and the reason in the plan.

### The command and the workflow

The fit of the laws of a plan takes minutes, thus only CI starts it. The workflow `laws.yml` downloads the artifacts of each Lab run of its input `runs`, and fits the laws of each plan with a law set.

The fit reads only the manifests and the records. A job of the plan `rate` has approximately 3 GB of raw results. Thus the workflow downloads one artifact at a time, and deletes its raw results before the next download.

```sh
gh workflow run laws.yml -R metrograph-labs/capacity -f runs='<run of the plan rate> <run of the plan floor>'
```

- `node src/laws.main.ts fit --records <folder> --out <folder>` reads each manifest `timed.json` in the folder and in its subfolders.
- It writes each law into `<out>/<id>.law.json`, then it reads the file again with `readLaw`.
- Each law keeps its history: the constants of each run. The runs of the law file in the package capacity stay in the history. The option `--before` gives another folder of older law files.
- `node src/laws.main.ts history --laws <folder>` adds the history to each law file that has the points of its fit and no history. It fits no new law.
- `node src/laws.main.ts refit --law <id> --laws <folder>` fits a law again from the points in its file, with the forms of its plan. Use it after a change of a rule of the fit. It keeps the points, the conditions, the evidence and the noise. A law with no points needs a Lab run.
- `node src/laws.main.ts edges` gives each law with a shape at an end of its search, and its state after the rule of `fitLaw`. A law with points gets a new fit. A law with no points needs the records of its Lab runs. A law with the fault gives the exit code 1.
- `node src/laws.main.ts held-out --law <id>` reads each job of a law against a fit of the other jobs. The law holds when the points of the jobs that a fit did not use are in the range of one more measured value. The summary of `laws.yml` has this check for each new law. A law needs 6 jobs or more for the check.
- A problem, or no law, gives the exit code 1. A known problem does not. Refer to "A known problem". The summary of the job tells each law, each problem, each known problem and each skipped job.
- The summary gives the interval of each constant, the range of each law, its values at the ends of the range and its knee. Each interval holds 0.95 of the replicates. It also tells each point that a law leaves out, with its `latency.max` and its share.
- The workflow uploads the files as the artifact `laws-<run>`. Then its job `pull` opens a draft pull request with them. For laws of alerts, it also starts the four commands of "The files that new laws change". A person examines the laws and makes the pull request ready.

### New laws for a newer harness

Each law has the version of `@mark1russell7/harness` as a condition. Thus one pull request moves the pin and the laws together. The test `harness-pin.test.ts` is red until the two agree.

1. On a branch, put the new exact version in `packages/lab/package.json` and in the lockfile. Then push the branch.
2. Start `lab.yml` on the branch, with the plans `rate`, `overhead`, `floor` and `idle`, with 48 runs and with no bench. The command `waiting --ref <branch>` gives the line.
3. Start `laws.yml` on the same branch, with the id of the Lab run.
4. Examine each law that moved in the draft pull request of the workflow. Its base is the same branch.
5. Add the idle terms of the net laws to the compositions of Node ([the idle terms](#the-idle-terms-of-the-compositions-of-node)). Then merge it into the branch. The gate plans of the pull request then compare new records with the new laws.

```sh
gh workflow run lab.yml -R metrograph-labs/capacity --ref <branch> -f plans=rate,overhead,floor,idle -f runs=48 -f models=xeon-6975p-c -f bench=none
gh workflow run laws.yml -R metrograph-labs/capacity --ref <branch> -f runs='<Lab run>'
```

- **The count of the runs.** A law needs 5 jobs on its CPU model, and 92 of 408 jobs got the model of the laws. `gateJobsFor(LAW_RUN_CPU_SHARE, GATE_MISS, 5)` gives 48 jobs. A plan with 24 jobs gets the 5 only 2 times in 3.
- **Too few jobs.** Start the Lab run again, and give the ids of the two runs to `laws.yml`. The fit pools their jobs.
- **A measure with no new law.** Its old file stays, and the test stays red. Do not write the new version into the old file: the condition tells what measured the law.

### The gate of the laws

A gate plan measures the subject again at some points of the laws of another plan. The gate compares each value with the run range of its law (`planGate`). Thus a change of Node, of the runner or of the subject cannot move a law with no signal.

- **The plan.** A gate plan has the check `gate`, the field `gate` and 13 jobs or more (`GATE_PLAN_JOBS`). Its id starts with `gate-`.
- **The cases.** A gate plan has each A/A pair of the plan `floor`, for the noise floor of its job. Its other cases are cases of the plan of the laws, with the same ids. `gatePlanProblems` examines them.
- **The noise.** A job with a noise floor over its limit (`FLOOR_LIMITS`) gives no read of the laws of that measure.
- **The laws.** A job reads each law of its CPU model. A job on a CPU model with no law gives no read. The laws of the plan `rate` are on the Intel Xeon 6975P-C only.
- **The harness.** Each law has the version of `@mark1russell7/harness` as a condition. A record of a different version gives no read. Thus a new version of the harness needs new laws.
- **The run range.** The gate uses the width of the runs at the load of the read (`spread: "load"`). A law file with no `points` gives one width for all loads, until a new fit writes its points.
- **The version of the subject.** The gate does not compare the digest of the files of a subject. It measures a new version of the subject against the law of an older version.
- **The outcome.** `lawGate` of `@mark1russell7/capacity` counts the reads above and below the run range in each job. A side needs 2 jobs or more, and Holm corrects the family. A gate with too few reads gives "no read". No read is not a pass.
- **The proof.** A case can add a CPU time to each request (`cost`, in us). A plan with a cost expects a block (`expectedOf`). Each other gate plan expects a pass.

The plans `gate-rate` and `gate-rate-cost` measure 4 rates of the plan `rate` from 2000 to 5000 requests each second, in 13 jobs each night. The second plan adds 100 us to each request, thus its gate must block. Thus each night shows that the gate can block, and that the subject agrees with its laws.

The plans `gate-overhead` and `gate-overhead-cost` hold the overhead laws of the service runner (CAP-33). They measure 4 pairs of the plan `overhead`, from 1500 to 3000 requests each second, in 13 jobs each night.

- A read of an overhead law is the service side less the bare side of its pair, in one job.
- The base side must have the subject `base` of the law, the conditions of the service side and the same rate. A rule that cuts either side cuts the read.
- The second plan adds 100 µs to each request of the service side, thus its gate must block.
- The update of `@mark1russell7/service` changes `packages/lab/package.json`. Thus the plan `gate-overhead` starts on the pull request of the update, and a law that moves blocks it.
- A change of only a loaded package in the lockfile or of `lab.yml` starts only the smoke run in its pull request. The next night starts the plans on `main`. To try all the plans on a change of `lab.yml`, start a dispatch on its branch.

The plans `gate-rate` and `gate-overhead` also start on a pull request that changes an input of the gates (CAP-60). The section "The gates of a pull request" tells how the plan finds these files:

| Part | The files |
| --- | --- |
| The subject and the cell | Each module of `packages/lab/src` that the programs of the gates or the subjects load |
| The harness | The range of each loaded package in `packages/lab/package.json`, for example of `@mark1russell7/harness` |
| The laws | `packages/capacity/laws/**`, and the plans `floor`, `rate`, `overhead`, `gate-rate` and `gate-overhead` |
| The gate | Each module of `packages/capacity/src` that the programs load |

A pull request that changes no such file starts no gate plan. The plans `gate-rate-cost` and `gate-overhead-cost` start only each night.

### The points of a gate plan

A job with few reads of a law cannot reject a side of the law, also when each read is on that side. More jobs do not correct this. Thus each job of a gate plan must read each law at enough points (CAP-121).

- **The count.** `gateReadsFor` of `@mark1russell7/capacity` gives the least count of points in each job. At 13 jobs and 9 laws on one CPU model, it is 3.
- **A point that a law reads.** `lawPointsOf` keeps a case of the subject of the law with its variable in the range of the law.
- **The tail.** For a quantile, the planned arrivals of a run less 4 standard deviations of a Poisson count must reach the tail need (`TAIL_MARGIN`).
- **The served share.** The rule `served` depends on the runner, thus the check cannot examine it. The points of a gate plan stay below the edge of each law.
- **The check.** `gatePowerProblems` examines each gate plan against the law files. A test examines each plan of the folder. Thus a new fit that makes the range of a law smaller shows the problem in its pull request.

The overhead gate first measured the pairs 500, 1000, 2000 and 4000. The law of the 99th percentile starts at 1000, thus it cannot read 500. A run at 1000 requests each second for 1 s plans approximately 1000 arrivals: the tail need, with no margin. In the Lab run of pull request 185, the service side at 4000 served less than 0.97 of the rate in 2 of 3 jobs. Thus 2 jobs had 2 reads, and the gate gave no read.

### The count of jobs of a gate plan

A runner gets its CPU model at random, and a side of a law needs 2 jobs on the CPU model with laws. Thus the count of jobs comes from the share of that CPU model.

- **The share.** In the Lab run 45016177414 of CAP-26, 5 of 12 jobs had the Intel Xeon 6975P-C (`LAW_CPU_SHARE`). The others had the AMD EPYC 7763 (4), the Intel Xeon Platinum 8573C (2), the Intel Xeon Platinum 8370C (1) and the AMD EPYC 9V74 (1).
- **The target.** A plan gets fewer than 2 such jobs less than 1 time in 100 (`GATE_MISS`).
- **The count.** `gateJobsFor` gives the least count n with P(X ≤ 1) below the target, for X ~ Binomial(n, 5/12). The chance comes from `binomialTest` of `@mark1russell7/rigor-statistics`.

| Jobs | The chance of fewer than 2 jobs on the CPU model with laws |
| ---: | ---: |
| 6 | 0.21 |
| 12 | 0.015 |
| 13 | 0.009 |

Thus a gate plan has 13 jobs. `planProblems` refuses a gate plan with fewer. A noise floor over its limit also gives no read of a job, and the target does not include it.

The share 5/12 comes from 12 jobs only. In the 408 jobs of three later Lab runs, the share was 0.23 (`LAW_RUN_CPU_SHARE`). At that share, 13 jobs give fewer than 2 such jobs 17 times in 100, and the target needs 27 jobs. The gates keep 13 jobs, because 27 jobs need more of the shared runners. A person makes that choice.

### The early end of a gate plan

The 13 jobs are for the worst case. With a share of 5/12, the first 5 jobs have 2 jobs on the CPU model with laws in more than half of the runs. Thus `measure --before <folder>` reads the records of the earlier jobs of the run first. When they are enough, the job measures nothing.

- **Enough.** `gateEnoughOf` makes the gate of the finished jobs. They are enough when the gate has a case and each case can decide.
- **The other CPU models.** A job on a CPU model with no law gives no read. The second look uses only its CPU model, for the share. Thus its records have no other use.
- **The error level.** A case can decide by its count of jobs and reads. The side of a read has no effect on the stop, thus a false block has the same chance.
- **The power.** Two jobs find a smaller part of the small changes than 5 jobs. `gatePowerProblems` makes sure that 2 jobs can reject a side of each law. At 9 laws, 3 points in each job are enough for 2 jobs and for 13.
- **The jobs at the same time.** The workflow measures 3 jobs of a matrix at once. A job that started before the second record is there measures its plan, and the gate reads it.

The job `gate` of the workflow `lab.yml` starts after the jobs of the plans. It downloads the artifacts `lab-gate-*`, then it starts the command:

```sh
node src/gate.main.ts --records <folder> [--records <folder>] [--laws <folder>] [--latest]
```

- The default folder of the laws is the folder `laws` of the package capacity.
- The summary of the job has a row for each law, each job with no read and the first reads that the laws left out.
- The exit code is 1 when a gate does not give the outcome that its plan expects. A gate with no job also gives 1.

### The runs on cloud machines

The laws hold for the CPU model of the CI runners. Runs on a cloud machine give the factor of its CPU model (CAP-39). These runs cost money, thus a person sets a monthly cap first.

```sh
node src/cloud.main.ts budget --prices prices.json --plans rate,floor --cap 10 --unit USD
node src/cloud.main.ts factors --laws ../capacity/laws --from "Intel(R) Xeon(R) 6975P-C"
```

1. Write the prices of the machine types into a file of the format `capacity-prices/1`. The prices are input data, thus the repository does not hold them.
2. Start `budget`. It counts the time limit of each job, thus the real cost of the jobs is lower. It fails when the total is above the cap.
3. Register one runner for each machine type, with a label of its own. The machine needs 4 CPUs, Docker and privileged containers, as the CI runner.
4. Start the plan `rate` and the plan `floor` with 5 jobs on each label. The input `runner` of `lab.yml` gives the label. With no input, the runner is the runner of the laws.
5. Fit the laws, then start `factors`. It compares each law with the law of the same plan on the CPU model `--from` (`cpuFactor`).

- **The cost of the plans.** `rate` and `floor` with 5 jobs each need at most 11.3 hours on one machine type.
- **What the budget does not count.** The start of a machine is not in the time limit of a job. A provider can also bill a least time, a disk and the network.
- **What the factor does.** `moveLaw` moves each other law to the machine type. Thus `instanceCosts` can compare the types in money.

## The start cases

A start case measures the start of an application, not its load. It gives the time to ready and the memory of a start, at each size of the store, on a model of the target machine. A start case is a record with the format `capacity-start/1`, in a plan.

| Field | What it is |
| --- | --- |
| `subject` | The id of the contract of the app. |
| `app` | The HTTPS URL of the repository of an app with a contract file. Each start case has an app. Refer to the app cases. |
| `seeder` | The commit of the tree that writes the stores. Each arm opens the same stores. |
| `arms` | 1 tree or more of the app, each at a commit. The first arm is the base, and each other arm is compared with it. A ladder of one variable needs only one arm. An arm can also have `ballast`. |
| `points` | The stores of the case. A point gives an amount of each variable of the app, for example the byte size of the log. A point with `after` is a second start. |
| `seed` | The seed of each store. One seed gives the same files. |
| `rounds` | The rounds of one job, from 1 to 10. |
| `watch` | The time of the watch after the ready time, 600 s or less. |
| `limit` | The longest start to the ready signal of the app, 1800 s or less. |
| `windows` | The ready windows of the supervisor of the app, up to the limit, in ascending order. |
| `probe` | The interval of the ready probe of the supervisor, 60 s or less. |
| `samples` | The interval of the samples of each child, from 1 s to 60 s. The default is no samples. |
| `profile` | With `true`, each child keeps a CPU profile from the import of the app to ready (CAP-115). The default is no profile. |
| `target` | The machine that the case models: the image with its Node, the memory, the swap, the CPUs and the heap limit of V8. It can also give the disk, the page cache and the other processes. |
| `observed` | The facts of the target machine: the start of an arm on a point was ready in a window, or it was not. |

`measureStart` does the job of a start case in four steps:

1. It pulls the image of the target. A check child in a container of the target reads the Node version, the limits of the cgroup and the swap of the host. It also reads the heap limit and the CPUs. A fact that is not the fact of the target stops the case.
2. It makes a tree for each arm: a shallow fetch of the commit and the command `install` of the contract. The seed uses an arm at the commit of the seeder, or one more tree.
3. The command `seed` of the contract writes the store of each point one time.
4. `freshRun` of `@mark1russell7/rigor-bench/fresh` starts the children in the order `arms`, with the scope `child`. Each round starts one child of each arm and one A/A child of the base, on each point.

Each child is the program `app-start` in a new container of the target, with the Node of the image and `--expose-gc`. The container has the memory, the swap and the CPUs of the target. Node sizes the heap of V8 from the memory limit of the container, as on the target. The child copies the store and starts the app on the copy. It is ready at the ready signal of the app. Then it reads its memory and continues for the time of the watch.

### The app cases

Each start case is an app case. Its field `app` is the HTTPS URL of the repository of an app with a contract file, `capacity-app.json`. Its `subject` is the id of the contract. The contract of each tree gives the steps of the start. Thus the lab has no subject record for the app. A case with no app has a problem.

- The command `install` of the contract starts on the host, in the tree. The lab changes no file of the tree, thus it does not start the command `check`.
- The command `seed` writes the store of each point. The lab gives it `{store}` and the amount of each store variable, in the unit of the variable.
- The seed can also get the amount of a level variable, for example the routes of a configuration. The point sets this amount, and the record of the point has it.
- The last line of the output of the seed is a JSON record. Its field `amounts` gives the amount of each store variable that the seed wrote.
- The command `run` starts `node`. The lab writes a run file for each arm. The child is the program `app-start`, with the options of Node of the command `run`.
- `app-start` sets the arguments, the folder and the environment of the command `run`. Then it imports the script in its own process. Thus the container holds only the process of the app, as on the target.
- The app is ready at its ready signal: a line of its output, or the status 200 of a path on a free port.
- After the watch, `app-start` sends SIGTERM to its process and measures the close. An app with no listener of SIGTERM has no close time.

The lab does not time the first pass of an app. Thus `limit` is the longest start to the ready signal, and a reading of an app has no first pass.

The lines of the run in the contract give the passes and the writes of the snapshot. `app-start` reads each write of the app to stdout and to stderr.

- `passes` is the count of the lines `pass` from ready to the end of the watch.
- `writes` is each line `write` to the end of the watch, with its times. The measures `writes` to `writeCpu` read them.
- `readings` is each line `readings` to the end of the watch, with its time and its readings. Each reading of the record keeps them in `metrics`.
- `amounts` comes from the last line `amounts` to the end of the watch. Each reading of the record keeps the run variables in `amounts`, with their units.
- A run with no line of a kind gives null for its field. The recorder keeps at most 100,000 lines of each kind.

`app-start` also watches the event loop of the app, with `watchEventLoop` of `@mark1russell7/lag/node`. A liveness probe fails when the loop is blocked, thus a long block stops a start on the target.

- The watch starts before the import of the app. Its first span ends at the ready signal, and its second span is the watch after ready.
- `startLoop` and `watchLoop` give the longest gap of each span, its count of blocks over 50 ms, and the start of the longest block.
- The full GC of `app-start` at ready is in neither span, because it is not work of the app.
- `startCpu` is the CPU time of the process from the import of the app to the ready signal.

The lab examines the contract of each tree before the seed, with `appCaseProblems`:

- Each point names each store variable of the contract and each level variable of its seed, in the range of the contract.
- A point can also name a load variable: the rate of a class, by the id of the class, or a request variable. Each amount is in the range of the contract.
- For a class with a rate above 0, the point names each request variable of the class. A class of HTTP also needs a run with a port: the placeholder `{port}` or a ready signal `http`.
- The Node of the target is in the range `engines.node` of the `package.json` of the tree.
- The options of Node of the command `run` hold no placeholder. An option with a value has the form `--name=value`.
- The command `run` does not set `NODE_OPTIONS`, because the process of the app has started when it sets the environment.

#### The fakes of the outside services

A contract can have outside services, for example a feed or a channel of messages. The lab starts the fake of each service in place of the service:

- Each child of the arm gets a sidecar from `@mark1russell7/rigor-bench/fresh`: a second container that starts before the child. Its memory limit is the field `fakes` of the case, or `FAKES_MEMORY` (1 GiB).
- The sidecar is on the CPUs that the child does not use. Thus the memory and the CPU time of the fakes are not in the measures of the child.
- The program `fakes` of the sidecar starts each fake of the contract, in the tree of the arm. The fake of the service at the index `n` gets the port `4100 + n`.
- The child joins the network of the sidecar. The lab gives `{service.<id>}` the URL of the fake on `127.0.0.1`, and the child has no other network.
- The child starts when each fake gives its ready signal. A fake that ends before the end of the child makes the run fail.
- The fakes get the workload of the point of the child (`workloadOf`). Each class with a rate above 0 at the point is a class of the workload, with the amounts of its requests.
- A point with no rate gives the fakes no load. Thus a start case with no load variable measures the start of the app with no load.
- Each pair of an arm and a point has its own sidecar. The record of the point has the load amounts in its sizes. Thus the rate of a class can be the variable of a start law.

#### The requests of a class of HTTP

A class of a contract can have the entry `http`: its requests come from a client of the app. The lab sends these requests at the rate of the point:

- The driver runs in the sidecar of the child, on the CPUs that the child does not use. The child gets a sidecar also when the contract has no outside service.
- The app gets the port `4099` in place of `{port}`. At a point with no load of HTTP, it gets a free port.
- The load starts at the start of the watch after ready, and it stops at the end of the watch. The program `app-start` starts it on the control port `4098`.
- The load is an open loop with equal steps, from the schedule of `@mark1russell7/rigor-chaos`. Thus a slow app does not make its own load smaller.
- Each request has the method and the path of the class, with the amounts of the point in place of its variables. Its body has the bytes of the variable `body`.
- A class with a `content` in its contract gets a new body for each request, with its content type. The body has as many items as fit, the time of the send and new ids.
- The header `x-capacity-class` names the class of the request.
- After the watch, the driver waits 5 s at most for the last replies. This time is not in the measures of the watch.

Each reading of the record has the field `load`: the read of the driver for each class. It has the counts, the median and the p99 of the latency, the bytes of the replies and the lag of the driver.

A reading does not have the load of its point in these cases, and the record then has a problem. The laws do not use a job with a problem:

- The driver did not send a request, or it sent one more than 19.4 ms after its time (`LAG_LIMIT`).
- The app did not answer a request, or it answered with a status that is not 200 to 299.
- The watch is too short for one request.

A class with no `content` gets a body with no format: the letter `x` again and again. An app that reads the body as JSON refuses it.

#### The ladders of the OTLP sink

The OTLP sink of [otel-ts](https://github.com/mark1russell7/otel-ts) is the second app of the lab. Two plans start it from its contract, with the target of `alerts-start-log`.

| Plan | The rungs | The laws |
| --- | --- | --- |
| `otel-sink-start-store` | The store: 2, 4, 8, 16, 32, 64, 128 and 256 MiB, and 400,000,000 B | The time to ready, the memory, the heap and the CPU of the watch over the store |
| `otel-sink-start-traces` | The exports of spans: 0, 1, 3, 10, 20, 40, 60, 80 and 100 each second, of 16 KiB each, with a store of 16 MiB | The CPU, the memory and the heap of the watch over the rate |

- An export of 16 KiB has 39 spans.
- `OTEL_SINK_COMPOSITIONS` adds the laws of the two plans: the exports, and the change of the store from 16 MiB. Its laws wait for the Lab runs, thus the package `capacity` has no composition of the sink yet.
- The rate stops at 100 exports each second. A job with a late driver or a failed request gives no point to a law, thus the top rung has a margin.
- The plans have no trigger: a person starts them. The laws come after 5 jobs or more on one CPU model.
- The arm and the seeder are one commit of the sink. Its contract has the bodies of the exports and the counters of the receiver.

#### The load ladder of events

The plan `alerts-start-event` starts alerts at 11 rungs of the rate of new events from the fake of its feeds (CAP-66). The watch after ready holds the load, and the law of `watchCores` gives the CPU time of one event.

| Part | The value | Why |
| --- | --- | --- |
| The rungs | `event`: 0, 1, 3, 10, 30, 40, 45, 50, 55, 60 and 70 events each second. Each event has 2000 B. `update` is 0. | The rungs cover the class `event` of the contract to the first limit. The rung 0 gives the cores of an idle app. |
| The base point | 16 MiB of log, 10 feeds, 10 persons and 10 incidents | These are the base levels of the ladders of the levels. |
| The watch | 180 s | Alerts polls its feeds. A long watch holds many polls, thus the CPU time over the watch is near its mean. |
| The measures | `watchCores`, `watchPeak`, `watchHeapPeak` and `ready` | The slope of `watchCores` over the rate is the CPU seconds of one event. Its intercept is the cores of the idle app. |

- The fake of the feeds gives the events of each class at a constant rate, from the first request of the app.
- The fakes run in a sidecar on the other CPUs. Thus the CPU time of the fakes is not in `watchCores`.
- The plan `alerts-start-update` gives the ladder of the class `update` (CAP-35). The laws of the alerts come with CAP-36.

The first run of the plan is [Lab run 45247869988](https://github.com/metrograph-labs/capacity/actions/runs/45247869988), with 5 jobs. Each value is the median of 10 readings, from the 2 arms of each job.

| Events each second | `watchCores` | The live heap | `watchHeapPeak` | `watchPeak` | The GC time in the watch |
| --- | --- | --- | --- | --- | --- |
| 0 | 0.018 | 172 MiB | 199 MiB | 385 MiB | 141 ms |
| 1 | 0.026 | 185 MiB | 241 MiB | 396 MiB | 169 ms |
| 3 | 0.034 | 189 MiB | 251 MiB | 424 MiB | 274 ms |
| 10 | 0.074 | 229 MiB | 362 MiB | 578 MiB | 864 ms |
| 30 | 0.225 | 318 MiB | 428 MiB | 754 MiB | 4481 ms |
| 100 | No reading | No reading | No reading | No reading | No reading |

- The cores increase linearly with the rate. One event costs approximately 7 ms of CPU time.
- The live heap and the GC time increase with the rate. At 100 events each second, each of the 10 starts reached the heap limit of V8 (556 MB).
- Thus the heap limit is the first resource that binds, at a rate from 30 to 100 events each second.
- The jobs are on 3 CPU models. A law needs 5 jobs and 40 points on one CPU model, thus this run gives no law.

The second run is the Lab run [45351701555](https://github.com/metrograph-labs/capacity/actions/runs/45351701555), with 15 jobs. The run [45382785749](https://github.com/metrograph-labs/capacity/actions/runs/45382785749) of `laws.yml` fits the laws over the two runs (CAP-36).

- The 15 jobs on the Intel Xeon 6975P-C give 4 laws, with 75 points from 0 to 30 events each second. The other CPU models have too few jobs.
- Each law is of the arm `main` at the first start. The intervals are 95 % intervals over whole jobs.

| The measure | The law | The limit that it reaches |
| --- | --- | --- |
| `watchCores` | A line: 0.0130 [0.0090, 0.0162] cores, and 5.46 ms [4.62, 6.61] of CPU time for each event | 1 core at 181 [150, 213] events each second |
| `watchHeapPeak` | A hinge: 207.1 MB, and 20.4 MB for each event each second to the bend at 6.2 [0.5, 7.4] events each second. After the bend, 4.9 MB. | The heap limit of V8 at 52 [42, 59] events each second |
| `watchPeak` | A line: 412.0 MB [407.6, 416.5], and 12.41 MB [12.06, 12.81] for each event each second | The memory limit of the target at 48 [47, 50] events each second |
| `ready` | A constant: 5.15 s [4.98, 5.34] | None. The rate of events does not change the time to ready. |

- The memory binds first, not the CPU. At 48 events each second, the law of the cores gives 0.28 cores of the 2 CPUs of the target.
- The two limits of the memory are at 48 and 52 events each second, and their intervals overlap. Thus the lab cannot tell which limit comes first.
- The two reaches are outside the range of the fit. The failures at 100 events each second agree with them: each child reached the heap limit of V8.
- CAP-86 replaces the rung 100 with the rungs 40, 45, 50, 55, 60 and 70. The rungs near 48 and 52 tell which limit comes first. The text after this list gives the result.
- At 30 events each second, two jobs give 0.31 and 0.33 cores, two times the median of 0.155. The line still has the smallest error on the held-out jobs.
- The rule `floor` with the share 1 gives the knees in events each second:
  - `watchCores` at 2.4 [1.4, 3.5]
  - `watchHeapPeak` at 23.0 [19.2, 25.4]
  - `watchPeak` at 33.2 [32.0, 34.3].
- The CPU time of one event is less than the 7 ms of the first run. That value was a median over 3 CPU models.

The third run is the Lab run [45449194236](https://github.com/metrograph-labs/capacity/actions/runs/45449194236), with the rungs from 40 to 70 and 5 jobs of 263 minutes (CAP-86). The run [45479208486](https://github.com/metrograph-labs/capacity/actions/runs/45479208486) of `laws.yml` fits the laws over the three runs. Each record holds its own case, thus the fit pools the runs.

- Each of the 5 jobs reached the heap limit of V8 (556 MB) at the rung 60. The jobs were on three CPU models: Intel Xeon 6975P-C, AMD EPYC 9V74 and AMD EPYC 7763.
- At the rung 55, the used heap was 451 to 465 MiB, and the peak RSS was 346 to 393 MiB. Thus no rung reached the memory limit of the target.
- Thus the heap limit is the first limit of alerts under events, between 55 and 60 events each second.
- The jobs on the Intel Xeon 6975P-C give 4 laws, with 93 points from 0 to 55 events each second. The other CPU models have too few jobs.

| The measure | The law | The limit that it reaches |
| --- | --- | --- |
| `watchCores` | A hinge: 0.0116 [0.0097, 0.0159] cores, and 5.66 ms [4.35, 6.28] of CPU time for each event to the bend at 47.8 [10.0, 49.0] events each second. After the bend, 70.8 ms. | 1 core at 58.0 [57.5, 187] events each second |
| `watchHeapPeak` | A hinge: 205.5 MB [199.1, 215.5], and 20.8 MB [13.0, 24.9] for each event each second to the bend at 6.7 [5.6, 16.8] events each second. After the bend, 3.7 MB. | The heap limit of V8 at 64 [50, 110] events each second |
| `watchPeak` | A hinge: 400.8 MB [396.4, 405.1], and 17.8 MB [16.0, 19.7] for each event each second to the bend at 18.2 [11.7, 20.8] events each second. After the bend, 3.0 MB. | The memory limit of the target at 115 [60, 133] events each second |
| `ready` | A hinge: 5.38 s [4.92, 5.68]. The interval of its slope holds 0. | None. The rate of events does not change the time to ready. |

- The heap limit comes first. Its reach of 64 [50, 110] events each second holds the rung 60, where each job reached the limit.
- The line of the memory of the second run was an extrapolation. The rungs past 30 show that the memory bends, and its reach moves from 48 to 115 events each second.
- After the bend at 48 events each second, each event costs 12 times more CPU time. The GC works hard near the heap limit.
- The rule `floor` with the share 1 gives the knees in events each second:
  - `watchCores` at 2.1 [1.6, 3.6]
  - `watchHeapPeak` at 24.7 [15.9, 27.7]
  - `watchPeak` at 44.2 [35.0, 48.5].

#### The load ladder of updates

The plan `alerts-start-update` starts alerts at 6 rungs of the rate of updates from the fake of its feeds (CAP-35). An update is a new version of a live alert. The law of `watchCores` gives the CPU time of one update.

| Part | The value | Why |
| --- | --- | --- |
| The rungs | `update`: 0, 1, 3, 10, 30 and 100 updates each second. Each update has 2000 B. | The rungs cover the range of the class `update` of the contract, from 0 to 100 each second. The rung 0 gives the cores with no update. |
| The new events | `event` is 1 at each rung. Each event has 2000 B. | The fake of the feeds skips an update when no alert is live. Each live alert comes from an event, thus the ladder needs events. |
| The base point | 16 MiB of log, 10 feeds, 10 persons and 10 incidents | These are the base levels of the ladders of the levels. |
| The watch | 180 s | This is the watch of the ladder of events. A long watch holds many polls, thus the CPU time over the watch is near its mean. |
| The measures | `watchCores`, `watchPeak`, `watchHeapPeak` and `ready` | The slope of `watchCores` over the rate is the CPU seconds of one update. Its intercept is the cores at 1 event each second. |

- The rung `update-0` is the rung `event-1` of the ladder of events. The two ladders meet at this point, thus their readings there must agree.
- The rate of events is constant, thus the law over the rate of updates holds no effect of the events.
- Each alert lives one hour. Thus the live alerts increase by 1 each second, and the seeded random of the fake picks the alert of each update.
- The first event comes 1 s after the first request of the app. The fake skips the updates before it, thus less than 1 s of updates.
- The plan has 5 jobs of 162 minutes.

The first run of the plan is [Lab run 45362275890](https://github.com/metrograph-labs/capacity/actions/runs/45362275890), with 5 jobs. Each value is the median of 10 readings, from the 2 arms of each job. No start failed.

| Updates each second | `watchCores` | The live heap | `watchHeapPeak` | `watchPeak` | The GC time in the watch |
| --- | --- | --- | --- | --- | --- |
| 0 | 0.023 | 185 MiB | 233 MiB | 401 MiB | 197 ms |
| 1 | 0.020 | 179 MiB | 221 MiB | 396 MiB | 129 ms |
| 3 | 0.021 | 183 MiB | 224 MiB | 394 MiB | 164 ms |
| 10 | 0.022 | 179 MiB | 224 MiB | 395 MiB | 169 ms |
| 30 | 0.021 | 183 MiB | 225 MiB | 398 MiB | 162 ms |
| 100 | 0.022 | 183 MiB | 239 MiB | 399 MiB | 169 ms |

- The cores do not increase with the rate of updates. The slope of the least squares line is 0.002 ms of CPU time for each update.
- The cause is in the fake and in the app. Each answer of the fake has only the last version of each live alert. Alerts polls its feeds.
- Thus all the updates of an alert between two polls give one change of that alert. The rate of updates does not set the work of a poll.
- The rung `update-0` agrees with the rung `event-1` of the ladder of events. The cores are 0.023 and 0.026, and `watchPeak` is 401 and 396 MiB.
- The jobs are on 3 CPU models: 3 Xeon 6975P-C, 1 Xeon 6973P-C and 1 EPYC 7763. CAP-36 adds runs and fits the laws.

#### The ladders of the levels and of the log

The plans `alerts-start-feeds`, `alerts-start-persons` and `alerts-start-incidents` start alerts from its contract at 9 rungs of one level (CAP-35). The plan `alerts-start-log` starts it at 9 rungs of its log (CAP-62). Each plan has one app case with one arm, and a start law set of its variable.

| Part | The value | Why |
| --- | --- | --- |
| The rungs | `feeds` and `persons`: 1, 3, 10, 30, 100, 300, 1000, 3000 and 10000. `incidents`: 0, 10, 100, 200, 300, 400, 600, 800 and 1000. `log`: 2, 4, 8, 16, 32, 64, 128 and 256 MiB, and the point `log-max` at 400,000,000 B. | The rungs cover the range of the contract, on the scale of the variable. 9 rungs in each of 5 jobs give 45 points, and a law needs 40. |
| The base point | 16 MiB of log, 10 feeds, 10 persons and 10 incidents | Each ladder holds the other levels at the base point. The three ladders meet at it, thus their readings there must agree. |
| The arm | One arm: alerts at the commit of its levels, with its A/A copy | A ladder gives a law, not a comparison. The A/A copy gives the noise floor of each measure. |
| The limit | 240 s for each start | A start at the base is ready in approximately 6 s. A start that passes the limit has no reading, and the result tells it. |
| The measures | `ready`, `peak`, `heap`, `heapPeak` and `watchPeak` | The time to ready and the memory of a start are inputs of the scale rule. `heapPeak` gives the reach of each level to the heap limit of V8. |
| The second starts | `alerts-start-log` has a point `<rung>-again` after each rung (CAP-107). It opens the home of a first start on that rung. | The cloud copy reads the snapshot of the fold at each start with the same key. Thus a full fold is the start after a change of the key only. The laws `second` measure the other starts. The rule keeps the first start, because the process keeps the memory of a fold until its next start. |

- The target is the target of the plan `alerts-start-app`.
- A start law set refuses a case with points that move a second variable. Otherwise a law of one variable also holds the effect of another variable.
- The routes of alerts are the persons times the incidents and the system incidents. The ladders move one level at a time. Thus their laws do not give the interaction of the two levels. The grid of the routes gives it (CAP-67).
- The plans have no trigger: a person starts them. The time limit of each plan is 151 minutes.
- The contract accepts a log from 2,000,000 B to 400,000,000 B. Thus the log ladder stops at 400,000,000 B, and not at 512 MiB as the old plan `alerts-start`.
- The jobs of one run can land on more than one CPU model. A law needs 5 jobs on one CPU model. Thus a ladder can need a second run of the same plan.

#### The laws of the persons and the feeds

The two Lab runs [45434176798](https://github.com/metrograph-labs/capacity/actions/runs/45434176798) and [45467228308](https://github.com/metrograph-labs/capacity/actions/runs/45467228308) start the ladders of the persons and the feeds, with 11 jobs for each plan (CAP-36). The run [45485195729](https://github.com/metrograph-labs/capacity/actions/runs/45485195729) of `laws.yml` fits the laws over the two runs.

- **No start with 10000 persons.** Each of the 11 jobs of the plan `alerts-start-persons` reached the heap limit of V8 (556 MB) at the rung 10000. The jobs were on 5 CPU models, and the two arms failed the same way.
- Thus alerts cannot start with 10000 persons on the 1 GB target. The persons laws stop at 3000 persons.
- On the Intel Xeon 6975P-C, the persons give 5 jobs and 40 points, and the feeds give 7 jobs and 63 points. The other CPU models have too few jobs.

| The measure | The persons, from 1 to 3000 | The feeds, from 1 to 10000 |
| --- | --- | --- |
| `ready` | A line: 5.25 s [5.14, 5.37], and 3.30 ms [3.24, 3.39] for each person. At 3000, 15.2 s [15.0, 15.5]. | A hinge: 5.25 s [5.06, 5.56] at 1 feed, and 21.6 s [20.2, 24.3] at 10000. |
| `peak` | A power law with the exponent 0.68 [0.48, 1.10]: 386 MB at 1 person, and 597 MB [579, 623] at 3000. | A power law with the exponent 0.67 [0.65, 0.69]: 384 MB at 1 feed, and 702 MB [691, 714] at 10000. |
| `heap` | A hinge: 229 MB at 1 person, and 363 MB [336, 386] at 3000. | A power law with the exponent 0.77 [0.70, 0.83]: 189 MB at 1 feed, and 391 MB [384, 398] at 10000. |
| `heapPeak` | A hinge: 229 MB at 1 person, and 394 MB [375, 418] at 3000. | A line: 244 MB [243, 246], and 27.4 kB [26.9, 28.1] for each feed. At 10000, 519 MB [513, 525]. |
| `watchPeak` | A power law with the exponent 0.47 [0.37, 0.64]: 382 MB at 1 person, and 696 MB [689, 711] at 3000. | A power law with the exponent 0.67 [0.64, 0.68]: 395 MB at 1 feed, and 707 MB [696, 718] at 10000. |
| `watchHeapPeak` | A power law with the exponent 0.46 [0.36, 0.57]: 182 MB at 1 person, and 469 MB [460, 486] at 3000. | A power law with the exponent 0.76: 192 MB at 1 feed, and 439 MB [433, 447] at 10000. |
| `watchCores` | A power law with the exponent 0.63 [0.53, 0.77]: 0.003 core at 1 person, and 0.575 core [0.52, 0.665] at 3000. | A hinge: 0.017 core at 1 feed, and 0.198 core [0.175, 0.221] at 10000. |

- The law `heapPeak` of the persons reaches the heap limit at 6255 persons, outside the range of the fit. The low end of its interval is 4734 persons, and the search found no high end. The failures at 10000 agree with it.
- The laws of the heap of the persons have wide intervals: 40 points is the least count for a law.
- The law `heapPeak` of the feeds reaches the heap limit at 11370 [11120, 11610] feeds, a little past the top rung.
- The law `watchPeak` reaches 676 MB at 2617 [2275, 2773] persons and at 8562 [8147, 9020] feeds. 676 MB is the memory of the small cloud machine with no headroom.
- Each ladder holds the other levels at the base point: 10 feeds or 10 persons, 10 incidents and 16 MiB of log.
- The Laws run [45493330469](https://github.com/metrograph-labs/capacity/actions/runs/45493330469) adds the measures `watchHeapPeak` and `watchCores` over the same two runs (CAP-37). The compositions of alerts read them.
- The CPU of the watch grows faster with the persons than with the feeds: 0.575 core at 3000 persons, and 0.198 core at 10000 feeds.

##### The gate of the start laws

The laws of the persons and the feeds come from one commit of alerts. The app changes each day, thus a law can go out of date. The gate of the start laws measures the same ladders at a new commit, for example the head of `main`. Then it compares each reading with its law (`startLawGateOf`).

- **The jobs.** The gate reads the jobs of the plans `alerts-start-persons` and `alerts-start-feeds` with the arm `main` at the new commit. Give each plan 13 jobs. The laws belong to one CPU model, and approximately 5 of 12 runners have it.
- **The conditions.** A job must have each condition of the law. Only the commit of the arm can differ. Another target, seeder or watch gives no read.
- **A block.** Two jobs or more show the same side of a law, in the tests of `lawGate`. Above the law, the app has a new cost. Below the law, the app costs less. In the two cases, the law is out of date, and a new fit must replace it.
- **No read.** A gate with fewer than two jobs on the CPU model of the laws does not pass. The summary tells each job that no law reads.
- **The power.** On the readings of the laws, the gate passes the start of the laws. It blocks a start that costs 1.2 times or 0.8 times its laws. One slow job of 2 times the cost does not block.

The workflow `start-law-gate.yml` measures and compares each week. A person can also read the records of a run that measured the plans at one commit:

```sh
node src/start-law-gate.main.ts --plan alerts-start-persons --plan alerts-start-feeds --runs runs --commit <app commit>
```

#### The start gate of alerts

The plan `alerts-start-gate` gives the limits of the start of alerts (CAP-49). The CI gate of alerts reads the limits file.

| Part | The value | Why |
| --- | --- | --- |
| The arms | The arm `main`: alerts main at one commit, with its A/A copy. The arm `base`, at the same commit. | The limits read `main` and its A/A copy. The gate gives `main` the head of a pull request and `base` its merge base (CAP-105). |
| The points | `live-1844` at 197,156,864 B of log, and `knee-192` at 192 MiB of log. Each of the two has 10 feeds, 10 persons and 10 incidents. `routes-40000` has 16 MiB of log, 10 feeds, 1000 persons and 40 open incidents. | `live-1844` is the log of the live store when its starts stopped. `knee-192` is the knee of `ready` over the log. `routes-40000` is the limit of the routes (CAP-99). |
| The target | The 1 GB target of the plan `alerts-start-app` | This is the machine of the observations. |
| The rounds | 3 rounds, in 5 jobs | Each job starts 27 children. The time limit of each job is 219 minutes. A job of 18 children ran in 18 to 20 minutes. |

`startLimitsOf(plan, jobs)` gives the limits from the jobs of 5 or more CI runs. Each job is one run. The command writes them:

```sh
gh run download <run> -R metrograph-labs/capacity -D runs
node src/start-limits.main.ts limits --runs runs --out ../capacity/limits/alerts-start-gate.limits.json
```

- **The value of a run.** At a point, it is the upper third of the readings of `main` and `main~aa`, over the rounds of the run (CAP-112). Thus the value of 6 readings is their second largest reading. The limits do not read the arm `base`.
- **The limit.** It is `runLimit` of `@mark1russell7/rigor-bench`: the worst value of the runs plus their spread, rounded up to a whole unit.
- **The refusals.** The command refuses fewer than 5 runs, a record of another version of the case, and a record with a problem.
- **Two CI runs or more.** The command also refuses runs that all come from one CI run. The runners of one CI run can be quieter than usual. On 2026-11-25, one CI run of 10 runs gave a readiness SD of 0.4 s, and three others gave 0.8 to 1.6 s.
- **No start that does not fit.** The command refuses a run with a child that passed a limit of the target. A gate holds a start that fits.

#### The false fails of the start gate

A false fail is a block of the gate when the app did not change (CAP-100). The gate blocks when one value of one run is above its ceiling. Thus a gate of 5 runs reads 30 values.

The estimate uses the t law of the runs at one commit. The chance that one more run is above the limit comes from the mean, the standard deviation and the count of the runs.

| Point | Measure | Limits from 5 runs | Limits from 10 runs (before AL-172) | Limits from 30 runs in 3 CI runs | Limits with `routes-40000` (CAP-99) | Limits after AL-184 (CAP-99) | Limits after the lock file update (CAP-106) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `live-1844` | `start.live` | 2.1 % | 1.4 % | below 0.01 % | below 0.01 % | below 0.01 % | below 0.01 % |
| `live-1844` | `start.peak` | 0.6 % | 0.6 % | below 0.01 % | below 0.01 % | below 0.01 % | below 0.01 % |
| `live-1844` | `start.readiness` | 0.8 % | 0.8 % | below 0.01 % | below 0.01 % | below 0.01 % | below 0.01 % |
| `knee-192` | `start.live` | 8.4 % | 1.8 % | below 0.01 % | below 0.01 % | below 0.01 % | below 0.01 % |
| `knee-192` | `start.peak` | 0.3 % | 0.3 % | below 0.01 % | 0.04 % | below 0.01 % | below 0.01 % |
| `knee-192` | `start.readiness` | 1.7 % | 0.3 % | below 0.01 % | below 0.01 % | below 0.01 % | below 0.01 % |
| `routes-40000` | `start.live` | | | | below 0.01 % | below 0.01 % | below 0.01 % |
| `routes-40000` | `start.peak` | | | | below 0.01 % | below 0.01 % | below 0.01 % |
| `routes-40000` | `start.readiness` | | | | below 0.01 % | below 0.01 % | below 0.01 % |
| `live-1844` | `start.longest` | | | | | | below 0.01 % |
| `live-1844` | `watch.longest` | | | | | | below 0.01 % |
| `knee-192` | `start.longest` | | | | | | below 0.01 % |
| `knee-192` | `watch.longest` | | | | | | below 0.01 % |
| `routes-40000` | `start.longest` | | | | | | below 0.01 % |
| `routes-40000` | `watch.longest` | | | | | | below 0.01 % |
| All | All | 13 % | 5 % | below 0.01 % | 0.04 % | below 0.01 % | 0.04 % |

- **The cause.** The spread of `start.live` is small: 0.4 to 0.7 MB. Thus 5 runs give a limit only 2.5 standard deviations above the mean.
- **The change of the app.** AL-172 of alerts decreased `start.live` from 177 MB to 81 MB. The old limits (179 MB) did not hold the gain. Thus the limits came again from runs at alerts `bfb3dae`, after AL-172.
- **The limits.** `start.live` is 86.1 MB at `live-1844`, 85.2 MB at `knee-192` and 148.2 MB at `routes-40000`. Each limit is 2.5 to 3.2 MB above the mean of its runs.
- **The 30 runs.** The limits come from 3 CI runs of 10 runs each (45883174945, 45883204132 and 45883223392), at alerts `4615e74` with the seeder `3195eba`. Each of the 540 starts was ready. The limits before them came from 30 runs at alerts `a1709b9` (45826996960, 45843984727 and 45861568833). The limits before those came from 30 runs at alerts `bfb3dae`.
- **The step of AL-184.** AL-184 of alerts (client and peer 0.68.12, service 0.12.4) increased `start.live` by approximately 0.9 MB. The heads before it have a job mean of 81.2 to 81.5 MB, and the heads after it have 82.1 to 82.9 MB. The limits from `a1709b9` blocked 3 PRs of alerts that did not change the start. Thus the limits came again from runs after AL-184.
- **The longest block of the watch (CAP-112).** The t law did not see the tail of `watch.longest`. Its median is approximately 100 ms, and 2 of 270 readings at `live-1844` were above 613 ms. On alerts PR 684, a head with no change of the start had 952 ms and 739 ms at `knee-192`, and blocked.
- **The cause of that block.** The value was the largest reading. The head has 6 readings and the base has 3. Thus one spike of a runner blocked the head, and the base held the ceiling.
- **The upper third.** `START_VALUE_SHARE` is 1/3, the quantile `higher` of `@mark1russell7/rigor-statistics`. One spike does not move the value. A long block in 2 or more of 6 readings moves it.
- **The seeded draws.** The tests draw the block from a law of the fit at `aabc434`, with spikes of 4 to 9 times. The table gives the blocks of the gate in each case.

| Value of a run | A head equal to its base (400 draws) | 10 times the block in a third of the readings (200 draws) | 10 times the block in a sixth of the readings (200 draws) |
| --- | --- | --- | --- |
| The largest reading (before CAP-112) | 62 | | |
| The upper third | 5 | 198 | 194 |
| The median | 0 | 199 | 127 |

- **The limits of the upper third.** The limits came again from the same 30 runs at `aabc434`. `watch.longest` is 729 ms at `live-1844` (before: 1545), 460 ms at `knee-192` (before: 613) and 8206 ms at `routes-40000` (before: 8795).
- **The check against the gate runs of alerts.** The 16 gate runs of alerts on 2026-11-26 use 0.990 of a new limit at most. The run 45866774641 of a branch with more growth uses 0.991.
- **A limit at one commit.** An accepted change of the app moves the limits. Thus the gate compares the head with its base in the same job (CAP-105).
- **The lock file update (CAP-106).** The limits come from 30 runs in 3 CI runs (46189246886, 46189276570 and 46189297049) at alerts `aabc434`. The job mean of `start.live` at `live-1844` decreased from 82.9 MB to 81.6 MB. The limit is 84.1 MB at `live-1844`, 83.8 MB at `knee-192` and 147.0 MB at `routes-40000`. Each of the 540 starts was ready.
- **The blocks of the event loop (CAP-59).** The limits also hold `start.longest` and `watch.longest`. One block of the start is 3.1 to 7.6 s at each point, before the ready line. At `routes-40000`, one block of the watch is 2.8 to 6.0 s, after the ready line. A liveness probe that waits less than that block stops the process. The limits are 9.3 s, 9.9 s and 12.0 s for the start, and 1.5 s, 0.6 s and 8.8 s for the watch.
- **A long tail.** `watch.longest` at `live-1844` has a median of 99 ms and one value of 820 ms. The t law does not fit such a tail, thus the estimate of its false fails is too low.
- **The runners of one CI run.** The spread of `start.readiness` changes between the CI runs: 0.4 s, 0.9 s and 1.5 s at `live-1844`. A limit from the quiet CI run alone blocks 4 of 16 PR gates of alerts. Thus the limits command refuses runs of fewer than 2 CI runs.
- **The direct count.** The 16 PR gates of alerts at the commits from `8230423` to `18f3086` reached 15.5 s and 82.2 MB at most. Each one is below the new limits.
- **The gate of the margin.** A test puts each limit above the t bound of one more run, at the tail 0.005. A limit from 5 runs does not pass it.
- **What the estimate does not tell.** The t law takes the 30 runs as one law. The runners of a CI run change the law, thus the real rate is higher. The direct count of the PR gates is the better measure.
- **The time.** The limit of the time uses `readiness`, and not `ready`. The ready probe of a live start measures from the start of the process.
- **The new main (CAP-113).** Main of alerts moved after `aabc434`, and the bases of the PR gates came near the ceiling of `start.live`. The limits come again from 30 runs in 3 CI runs (46257520706, 46271316155 and 46285400735) at alerts `9ca6928`. Each of the 810 starts was ready.

| Point | `start.live` | `start.peak` | `start.readiness` | `start.longest` | `watch.longest` |
| --- | --- | --- | --- | --- | --- |
| `live-1844` | 85.6 MB (before: 82.9) | 450.2 MB (476.3) | 17386 ms (17197) | 10425 ms (9398) | 647 ms (729) |
| `knee-192` | 85.5 MB (83.8) | 459.1 MB (470.7) | 17622 ms (17191) | 10619 ms (9792) | 476 ms (460) |
| `routes-40000` | 148.4 MB (144.9) | 624.8 MB (618.5) | 21318 ms (22390) | 8250 ms (8845) | 7153 ms (8206) |

- **The drift.** Each limit is 0.87 to 1.11 of its value at `aabc434`. `start.live` grew 2 to 3 %, and `start.longest` grew 8 to 11 % at the two light points.
- **The pin `0be50d3` (CAP-119).** Approximately 30 merges of alerts after `9ca6928` added bytes, each inside its paired limit. Main passed the ceiling of `start.live` by 0.1 to 0.6 %.
- **The limits at `0be50d3`.** They come from 15 runs in 3 CI runs (46689242515, 46689454080 and 46727225129).
- **The margin gate.** At 10 runs, the limit of `start.live` at `routes-40000` was 63 KB below the t bound. Thus a third CI run added 5 runs.

| Point | `start.live` | `start.peak` | `start.readiness` | `start.longest` | `watch.longest` |
| --- | --- | --- | --- | --- | --- |
| `live-1844` | 86.9 MB (before: 85.6) | 430.0 MB (450.2) | 17687 ms (17386) | 9700 ms (10425) | 341 ms (647) |
| `knee-192` | 85.8 MB (85.5) | 449.4 MB (459.1) | 16711 ms (17622) | 9963 ms (10619) | 387 ms (476) |
| `routes-40000` | 140.9 MB (148.4) | 597.5 MB (624.8) | 19774 ms (21318) | 6862 ms (8250) | 7770 ms (7153) |

- **The change.** Each limit is 0.53 to 1.09 of its value at `9ca6928`. `start.live` grew 1.5 % at `live-1844`. The limits of `watch.longest` at the two light points fell.
- **The pin `2caa281` (CAP-133).** At alerts `978b6d9`, the base passed the ceilings of `start.live` by 0.2 to 0.7 % at the three points. Alerts PR 794 changed the start path too. Thus the limits come from its merge `2caa281`.
- **The limits at `2caa281`.** They come from 15 runs in 3 CI runs (46947099065, 46947188277 and 46947539284). The derivation kept the budgets of CAP-131.

| Point | `start.live` | `start.peak` | `start.readiness` | `start.longest` | `watch.longest` |
| --- | --- | --- | --- | --- | --- |
| `live-1844` | 88.0 MB (before: 86.9) | 472.9 MB (430.0) | 17228 ms (17687) | 10031 ms (9700) | 363 ms (341) |
| `knee-192` | 87.8 MB (85.8) | 428.0 MB (449.4) | 16857 ms (16711) | 10487 ms (9963) | 561 ms (387) |
| `routes-40000` | 142.0 MB (140.9) | 641.5 MB (597.5) | 18839 ms (19774) | 7011 ms (6862) | 7870 ms (7770) |

- **The change at `2caa281`.** Each limit is 0.95 to 1.45 of its value at `0be50d3`. `start.live` grew 0.7 to 2.3 %. Each limit of a budget point is below its budget.

The limits file has the format `capacity-start-limits/1`. `readStartLimits` reads it.

| Field | What it is |
| --- | --- |
| `format` | `capacity-start-limits/1` |
| `plan`, `case` | The plan and its start case |
| `subject`, `app` | The id of the contract of the app, and the URL of its repository |
| `arm`, `commit`, `seeder` | The arm of the values, the commit of the arm, and the commit of the seed |
| `target` | The target of the case: the image, the memory, the swap, the CPUs and the heap limit |
| `runs` | The runs, in the order of the values. Each run has its `id` (`<CI run>/<job>/<attempt>`), `url`, `job`, `attempt` and `cpu`. |
| `measures` | The measures of the limits: `start.live` and `start.peak` in B, and `start.readiness`, `start.longest` and `watch.longest` in ms. Each one has its reading and its title. |
| `points` | One entry for each point: its `id`, its amounts `at`, its `limits` and its `derivations` |
| `points[].limits` | A limit set of the format `capacity-limits/1`, with the id `<case>/<point>`. Each limit has an amount ceiling and the headroom 0. |
| `points[].derivations` | The result of `runLimit` for each measure: `limit`, `worst`, `spread`, the `values` of the runs, and the `unit` |

A gate reads `points[].limits` with `readLimits` of `@mark1russell7/capacity`. A start passes when each measure is at its ceiling or below it.

##### The workflow of the start gate

The workflow `start-gate.yml` measures a new commit of the app and its base against the limits file (CAP-98, CAP-105). An app calls it from the workflow of its pull requests:

```yaml
start-gate:
  uses: metrograph-labs/capacity/.github/workflows/start-gate.yml@<capacity commit>
  with:
    commit: ${{ github.event.pull_request.head.sha }}
    base: ${{ github.event.pull_request.base.sha }}
    accept: ${{ contains(github.event.pull_request.labels.*.name, 'start-change') }}
    capacity: <capacity commit>
```

- **The commit of the app.** `withArmCommit` gives the arm of the limits the commit `commit`. The seeder keeps its commit, thus each run opens the same stores.
- **A new level of the app.** Only the tree that seeds needs its levels: the tree `seeder`, or the arm at the commit of the seeder. An arm that does not seed needs only its store variables. The tree `seeder` ignores a level that it does not have. An arm ignores a name that another tree of the case has, and refuses a name that no tree has. Thus a gate with a base before a new level and a head after it passes (CAP-111). The lab examines the case after the checkout of all the trees.
- **The levels of AL-160.** The points give `gdelt`, `score` and `chain` the value 0. That is the old config of alerts, the config of the limits.
- **The commit of capacity.** A called workflow runs in the context of its caller. Thus the input `capacity` names the commit that the jobs check out. Give the commit of the `uses` line.
- **The runs.** The job plan gives one job for each run (the input `runs`, 5 by default). The option `--arm` of `timed.main.ts plan` adds the tree of the new commit to the time limit of a job.
- **The value of a run.** It is the value of the limits: `startValueOf`, the upper third of the readings of the arm and its A/A copy at the point. The head has 6 readings, and the base has 3. The base has the value of its own readings.
- **The verdict.** `startGateOf` calls `limitUses` of `@mark1russell7/capacity` for each arm of each run at each point. `start-gate.main.ts` writes the use of each limit into the summary.

The gate compares the head with its base in the same job (CAP-105). The limits came from one commit of the app. After AL-184 added 0.9 MB of `start.live`, the limits from `a1709b9` blocked 3 PRs of alerts that did not change the start. A base on the same runner shows if the change comes from the head.

- **The base.** The input `base` is a commit of the base branch. The job plan finds the merge base of it and the head, with a clone of the app with no files. The arm `base` starts at that merge base. Thus a head that is behind main does not get the changes of main. With no input `base`, the arm keeps the commit of the plan.
- **The paired claim.** `START_PAIRED_LIMITS` gives the limit 1.02 for `start.live`. `pooledLimitVerdict` of `@mark1russell7/rigor-bench` compares the head with its base in each round of each run. The A/A pairs of the head give the noise. A claim that is `beyond` blocks, and a claim that cannot decide gives no read.
- **The second look (CAP-145).** When only the noise of the paired claims stops the gate, the job `lab-again` measures the same count of new runs. Then the job `gate-again` decides. Its paired claims read the runs of both looks, and its ceilings and budgets read the new runs only. There is no third look.
- **One error budget for the looks.** Each of the two looks uses half of the error budget of a paired claim: the level is 0.975, not 0.95. Thus the second look does not give a head a second chance at the same level. A `block` at the first look stays a block, and it starts no second look.
- **The data of the second look.** In the 31 gates of alerts up to 2027-01-01, 4 gave no read, each from the noise of one point. In the draws from 24 recorded gates, one look gave no read in 17 % of the gates. Two looks gave no read in 1.4 %, and no equal head was `beyond`. The first look was not sufficient in 7 of the 24 gates.
- **The data of the limit.** In the 30 runs at alerts `4615e74`, the ratio of two equal builds has an SD of 0.24 to 0.66 % for `start.live`. In 1000 draws of 5 runs, the claim at 1.02 is `within` in each draw. At 1.01, it is `within` in 54 % of the draws.
- **No paired claim of peak and readiness.** Their ratio has an SD of 3.7 to 6.1 %. At each limit up to 1.1, 5 runs cannot decide. Thus they stay on their ceilings.
- **The ceilings and the drift.** A head above a ceiling blocks when its base holds that ceiling in each run. When the base also passes it, main moved. Then the gate gives a drift, which does not block, and the limits need a new derivation at the new main.
- **The growth in a drift (CAP-131).** Each drift line tells the growth of the base above the median of the runs of the limits. Above 5 % (`START_GROWTH_BUDGET`), a new derivation needs the yes of the app.
- **Slow runners do not block (CAP-119, CAP-141).** A measure blocks when the head passes its ceilings in 3 runs or more, or in one run with a use of 2 or more. Smaller passes in fewer runs give the finding `outlier`, which does not block. `START_BLOCK_RUNS` and `START_ONE_RUN_USE` hold the two numbers.
- **The data of the rule.** The limits are the worst of 10 to 15 runs plus the spread, thus one run of 5 passes a ceiling often. In 200 draws of the law of the watch block at 10 limit runs, the old rule blocked 19 equal heads. The rule of 2 runs blocks 3, and it blocks 99 of 100 heads with the fault in a sixth of their readings. The old rule blocked alerts PRs 769 and 781 on one cell each, with uses of 1.002 to 1.243. Their paired claims were `within`.
- **The rule of 3 runs (CAP-141).** Alerts had 20 failed tail gates from 11-29 to 12-03. The rule of 2 runs blocked 10 pull requests on 2 slow runs. The rule of 3 runs removes these 10 blocks, and the 3 blocks of main on `start.live` stay. In the draws of the tests, it blocks 3 of 400 equal heads. It blocks 98 of 100 heads with the fault in a third of their readings, and 97 in a sixth. With 3 runs and no rule of one run, it blocked 59 of 100.
- **A median near a ceiling (CAP-141).** The room of a ceiling is the distance from the median of the runs of the limits to the ceiling. When the median of an arm uses 0.9 of the room or more (`START_NEAR_ROOM`), the gate gives the finding `near`. Then a slow runner passes the ceiling often. When the arm is a commit of main, derive the limits again. A `near` does not block. A share of the ceiling cannot tell it: the median of `start.live` uses 0.990 to 0.998 of its ceiling at the derivation.
- **An accepted change.** The input `accept` changes each block of a ceiling or of a paired limit into the finding `accepted`. The gate then passes, and the summary tells it. A child that did not fit the target still blocks.
- **The budgets (CAP-131).** The field `budgets` of a limits file is a list that the app sets. Each budget is a list of points and a limit set. Each limit is an absolute ceiling of a measure at those points. A point is in one budget at most. A head above its budget blocks on any base, also in a drift and with `accept`. A budget keeps the rule of 2 runs (`START_BUDGET_BLOCK_RUNS`). The command of the limits keeps the budgets of the earlier file. To change a budget, change the file.
- **The time.** The base adds 9 children to the 18 children of a job. A gate of 5 jobs, 3 at a time, takes approximately one hour. A second look takes approximately one hour more.

| Outcome | When | The job |
| --- | --- | --- |
| `pass` | The head holds each ceiling that its base holds, and each paired claim is `within`. A drift, an outlier, a `near` and an accepted change also pass. | It passes. |
| `block` | The head is above a ceiling that its base holds in 3 runs, or above its budget in 2 runs, or in one run with a use of 2 or more. The head is `beyond` a paired limit, or a child did not fit the target. | It fails. |
| `no-read` | A run measured another commit or another version of the case, a record has a problem, a point has no value, a paired claim cannot decide at the last look, or fewer runs have a record than the input `runs`. | It fails. A no read is not a pass. |

The job gate reads the latest try of each job. Thus a rerun of a lost runner gives a read. A rerun of the failed jobs of a gate reruns only the gate, and the gate reads the same records. Then the finding `earlier` names the runs of an earlier try, and the summary tells it first. It does not change the outcome. To measure again, rerun all jobs. A person starts the gate by hand, for example the proof run at the commit of the limits:

```sh
gh workflow run start-gate.yml -R metrograph-labs/capacity --ref main -f commit=<app commit>
```

##### The new derivation of the limits (CAP-132)

Main of the app moves past its limits after many small merges. The workflow `start-limits.yml` finds that case and derives the limits again, with no person.

- **The record of each gate.** The job gate writes its verdict with the facts of its CI run: the event, the ref and the default branch of the app. It uploads the record as the artifact `start-gate-<limits file>` (`startGateRecordOf`).
- **A pass by main.** The arm `base` is always a commit of main: the merge base of a pull request, or the commit of the limits. The head is a commit of main only in a run on the default branch, for example the nightly run. A pass counts with the rule of 3 runs (`startPastOf`).
- **The check.** Each day at 10:59 UTC, the job check reads the records of the last 3 days. A day is past the limits when half of its records with a read have a pass by main (`START_DRIFT_SHARE`). The limits derive again when the 2 latest days with a read are days in a row, and each is past the limits (`startDriftOf`).
- **Old pins do not count.** The check reads only the records against the limits of the current commit. Thus a new derivation does not start again before the app moves its pin. The check also stops when a pull request of a derivation is open.
- **A no read is not a keep (CAP-141).** Fewer than 2 days with a read, or no read today and on the day before, give `no read`. The step gives a warning, and the output `noread` names the files. An app with a pin of capacity before the records gives no record. Then the summary tells that cause.
- **Two CI runs.** The first run measures 5 jobs at the head of the app, with the arm `base` at the same commit. Then it starts the second run with its id. The second run measures 5 more jobs and derives the limits from the 10 jobs.
- **The pull request.** It moves the arms of the plan to the new commit. It writes the new limits with the budgets of the earlier file. It raises the PATCH of `@mark1russell7/capacity`. Its body tells the growth of each median (`startGrowthOf`).
- **The yes of the app.** When a median grew by more than 5 % (`START_GROWTH_BUDGET`), the pull request waits for the yes of the app. Else it merges when its checks pass.

A person starts a derivation by hand:

```sh
gh workflow run start-limits.yml -R metrograph-labs/capacity --ref main -f derive='[{"limits":"alerts-tail-gate.limits.json"}]'
```

##### The pin of the app

An app calls `start-gate.yml` at a commit of this repository, and the gate reads the limits files at that commit. Thus new limits act only after the app moves its pin. A test of `workflow-scripts.test.ts` does the gate before and after the move. The workflow `start-pin.yml` moves it with no person. The test `workflow-scripts.test.ts` runs the scripts of the workflow on the limits files of this repository.

- **The trigger.** A push to `main` that changes a limits file starts the workflow. A person can also start it by hand.
- **The comparison.** The job reads the pin in the workflow `start-gate.yml` of each app. It compares the limits files of the app at the pin with the files of `main` (`changedLimits`). A change of only the layout, a new file or a file of another app moves no pin.
- **The move.** `pinMoveOf` writes the new commit into each call of the workflow and into each input `capacity`. Pins at two commits are a fault, because the code of the gate and its limits are one build.
- **The pull request.** The app gets one pull request from the branch `capacity-pin`. A later change of the limits moves the same pull request. It merges when its checks pass.
- **The token.** The pull request comes from the App that opens the pull requests of a derivation. The App needs the access to `contents`, `pull requests` and `workflows` in the repository of the app.

A person can see the move on a copy of the app, with the limits files at the pin in the folder `earlier`:

```sh
node src/start-pin.main.ts commit <app>/.github/workflows/start-gate.yml
node src/start-pin.main.ts move --app https://github.com/metrograph-labs/alerts.git --to <commit> --earlier earlier --limits ../capacity/limits <app>/.github/workflows/start-gate.yml
```

##### The tail gate of alerts

The cloud copy of alerts starts from an old snapshot and then folds the tail of its log (AL-222). The plan `alerts-tail-gate` holds that start, apart from the start gate (CAP-111).

- **The points.** `tail-53790` starts alerts from an old snapshot with a tail of 53790 events. `tail-53790-again` then starts the same home again.
- **The arms.** The head and its base start in the same job, as in the start gate. The plan is at alerts `2caa281` with the seeder `96862f9` (CAP-133).
- **The limits.** `alerts-tail-gate.limits.json` comes from 15 jobs in 3 CI runs (46947099065, 46947188277 and 46947539284). Each start was ready.
- **The caller.** The input `limits` of `start-gate.yml` names the file. Alerts runs the tail gate each night, and for a pull request that changes a file of the start path.

| Point | `start.live` | `start.peak` | `start.readiness` | `start.longest` | `watch.longest` |
| --- | --- | --- | --- | --- | --- |
| `tail-53790` | 87.9 MB (before: 87.7) | 465.5 MB (468.5) | 19217 ms (18684) | 12613 ms (11640) | 457 ms (292) |
| `tail-53790-again` | 87.7 MB (87.2) | 300.7 MB (300.0) | 4471 ms (6322) | 2793 ms (2151) | 232 ms (213) |

The first start blocks the event loop while it folds the tail. The value of the worst run is 8.6 s. The second start reads the new snapshot, thus the worst run is ready in 3.0 s. Its readiness limit is 4.5 s, because the 15 runs have a spread of 1.5 s.

The nightly gate of alerts at `9737917` blocked on `start.live` of `tail-53790-again`: 86.59 to 86.92 MB. It read the limits before CAP-119 (85.2 MB). Each merge stayed within its paired limit, and the sum passed the ceiling (CAP-130).

The rule for this drift has three parts (CAP-131):

- **The base of a night.** The nightly gives the main commit of its last green night as the base. Then a drift tells the change of one day. After 7 days with no green night, the base is the commit of the limits.
- **The budgets.** The two limits files of alerts have its budget at the points of the live log and of the tail. `start.peak` is at most 600,000,000 B. `start.live` is at most 117,440,512 B, a quarter of the 448 MiB heap of the cloud copy. The gate measures on the target of the plan (1011 MB, a heap of 530 MiB), a proxy of the cloud copy. The growth reads of the cloud copy check the real host. The stress point `routes-40000` has a `start.live` limit of 140.9 MB with no change of the app. Thus it has a looser budget: `start.live` at most 168,000,000 B and `start.peak` at most 680,000,000 B.
- **The growth.** Each drift line tells the growth since the commit of the limits. A new derivation above 5 % waits for the yes of alerts. CAP-132 derives the limits again after drift with this rule.

- **The new pin (CAP-119).** The limits before came from alerts `ddcf510`. At `0be50d3`, `start.longest` of `tail-53790` is 8.6 s in the worst run, above the old limit of 8.0 s.
- **The spread.** The 10 runs have a spread of 4.3 s in `start.readiness` and 3.3 s in `start.longest`. Thus the two time limits grew by 29 % and 48 %.
- **The margin gate.** Each limit passes the t bound of one more run at the tail 0.005.

#### The CPU of a second start

A second start at a large log reads 0 B from the disk. Its GC time is small. Thus the time measures alone do not tell work from a wait (CAP-109).

The measure `startCpu` tells it. The table has the 135 second starts of the tail gate in 3 CI runs of alerts: 46311443234, 46331660454 and 46336032286.

| CPU model | Starts | `ready` median | `startCpu` median | `startCpu` / `ready` | `startLongest` median |
| --- | --- | --- | --- | --- | --- |
| Intel Xeon 6975P-C | 63 | 1444 ms | 1938 ms | 1.34 | 893 ms |
| AMD EPYC 9V45 | 18 | 1457 ms | 2066 ms | 1.42 | 848 ms |
| AMD EPYC 9V74 | 18 | 1916 ms | 2646 ms | 1.39 | 1129 ms |
| Intel Xeon Platinum 8573C | 18 | 2253 ms | 3230 ms | 1.43 | 1377 ms |
| AMD EPYC 7763 | 18 | 2497 ms | 3403 ms | 1.40 | 1503 ms |

- **Work, not a wait.** On each CPU model, the median CPU time is 1.34 to 1.43 times the median time to ready. Thus more than one thread works.
- **The slow starts.** 9 starts have a CPU time below their time to ready. They are 3 groups of 3 rounds in a row, each group in one job. Thus their extra second is a wait for the CPU of the runner.
- **One block.** One block of the event loop is approximately 60% of the time to ready. A CPU profile of the start up to ready names its code (CAP-115).
- **The CPU model.** The slowest model takes 1.7 times the time of the fastest. The second starts of `alerts-start-log` at 128 MiB or more took 1.3 to 5.5 s, also with the slowest on EPYC.
- **The cause.** The code of the block goes to alerts (AL-222).

#### The CPU profile of a start

The plan `alerts-tail-profile` keeps a CPU profile of each start of the tail gate (CAP-115). The probe of alerts does not reach the second start, because it has no fresh process and no services.

- **The profile.** With the field `profile`, `app-start` starts the profiler of V8 before the import of the app. It stops the profiler at the ready signal.
- **The files.** Each profile is `<arm>.<point>.<pid>.cpuprofile` in `profiles/<case>/firsts` or `profiles/<case>/starts` of the records of the job. Chrome DevTools opens it.
- **No judgment.** The profiler slows each start. Thus `startCaseOf` refuses a case with a profile, and the case gives no limits and no gate.
- **The arm.** The plan has one arm at a commit of alerts main, with the seed and the target of the tail gate.
- **The rounds.** The plan has 5 rounds in each of 2 jobs (CAP-117). The first run had 2 rounds. One of its jobs showed a block in a transaction of SQLite and in `addSystemReports`. The other job did not. 5 rounds tell if the block repeats in one machine.

#### The grid of the routes

The plan `alerts-start-routes` starts alerts on a grid of the persons and the open incidents (CAP-67). Its start law set reads the routes from the line `amounts` of the run, with `from: "run"`.

| Part | The value | Why |
| --- | --- | --- |
| The grid | `persons`: 1, 10, 100 and 1000. `incidents`: 0, 10, 100 and 1000. The point with 1000 persons and 1000 incidents is not in the grid. | A route is one person and one open incident or the system incident. Thus the routes are `persons × (incidents + 1)`, from 1 to 101,000. |
| The paths | 4 points give approximately 1000 routes, and 3 points give approximately 100 or 10,000 routes. | Points with the same routes and different levels tell if the routes alone give the cost of a start. |
| The upper limit | 110,000 routes | A start of alerts with 100,100 routes has a peak memory of 868 MB. The target has 1011 MB. |
| The other parts | The base point, the arm, the limit, the measures and the target of the ladders | The grid and the ladders meet at the base point. |

- A start law set from the run accepts points that move more than one variable. No point sets the routes.
- The job of the plan has a time limit of 224 minutes.

#### The routes of a start at home

The plan `alerts-start-routes-limit-home` starts alerts at 100000, 200000 and 400000 routes, in the two shapes of the grid (CAP-108). Its target is a container of 8 GiB. Node v24.21.0 sizes its heap from the memory of the cgroup, thus the heap limit is 2.35 GB.

- **The result.** In 5 jobs of Lab run 46295784403, each of the 60 starts was ready. No start failed at 400000 routes.
- **The margin at 400000 routes.** The heap peak was 1.62 GB or less, 0.69 of the limit. The start was ready in 46.8 s or less, 0.52 of the ready window of 90 s.
- **The cost of a route.** The live peak goes from 479 MB at 200000 routes to 972 MB at 400000 routes, approximately 2.4 KB for each route.
- **The next limit.** The slope of the live peak does not give the limit alone. A start fails on the heap peak, and the heap peak is 1.7 to 2.1 times the live peak. CAP-114 measures the limit at each heap limit with start brackets.

| Routes | Shape | Ready | Heap peak | Live peak |
| --- | --- | --- | --- | --- |
| 100000 | 100 persons, 1000 incidents | 15.8 s | 0.77 GB | 314 MB |
| 100000 | 1000 persons, 100 incidents | 20.0 s | 0.81 GB | 343 MB |
| 200000 | 200 persons, 1000 incidents | 24.8 s | 1.32 GB | 479 MB |
| 200000 | 1000 persons, 200 incidents | 27.3 s | 1.34 GB | 463 MB |
| 400000 | 400 persons, 1000 incidents | 42.8 s | 1.61 GB | 962 MB |
| 400000 | 1000 persons, 400 incidents | 46.8 s | 1.62 GB | 972 MB |

Each value is the largest of the 10 readings at the point: 5 jobs, and the arm with its A/A copy.

#### The routes line of alerts

The routes line of a copy of alerts gives the routes that its heap limit holds (CAP-114). The line has one point for each heap limit. Each point comes from a start bracket.

| Plan | Target | Heap limit | Points |
| --- | --- | --- | --- |
| `alerts-start-routes-limit` | The cloud target | 556 MB | 28000 to 78000 routes, and 20000 to 71000 in the other shape |
| `alerts-start-routes-limit-mid` | A container of 2 GiB | 1.17 GB | 108000 to 208000 routes, and 101000 to 202000 in the other shape |
| `alerts-start-routes-limit-home` | A container of 8 GiB | 2.35 GB | 208000 to 508000 routes, and 202000 to 504000 in the other shape |

- **One commit.** The three plans start alerts at `fda7d62`. A change of the heap of alerts after it moves the line.
- **The default heap.** A container of 4 GiB gets the heap limit of a container of 8 GiB, 2348810240 B. Thus the middle target is a container of 2 GiB.
- **No law.** In a container of 2 GiB, the heap peak at 108000 routes was 0.5 of the limit. Each start at 208000 routes failed. A smooth law does not show this step. Thus the line uses the starts.
- **The shape.** At 201600 routes, 200 persons with 1000 incidents started on 4 of 10 children. 1000 persons with 200 incidents started on none. Thus the routes alone do not give the heap.
- **The bracket.** `start-line.main.ts bracket` writes the start bracket of a plan from 5 or more CI runs. For each point, it has the starts, the failures, the worst heap peak and the routes.
- **The hold.** A point holds when no start failed and its worst heap peak is not above 0.8 of the limit. The headroom of 0.2 comes from `alerts-scale.limits.json`.
- **The line.** The hold of a bracket is the largest routes of a point that holds, below each point that did not hold. A failed start gives no routes. Thus a point with each input equal or larger is above it.
- **The file.** `start-line.main.ts line` writes `limits/alerts-routes.line.json` from the brackets. A test fails when the file is not the line of its brackets.
- **The scale line.** `limits/alerts-scale.line.json` has no bracket. It names its instances, and `start-line.main.ts line` writes it from the laws (`scaleLineOf`). The README of the package `capacity` tells its fields.
- **The scale policy.** `start-line.main.ts policy` writes `limits/alerts.scale.json` from the laws (`expectedScalePolicy`). Infrastructure code reads it.

The Lab runs 46331249632 and 46353047697 give the brackets: 10 jobs on 6 CPU models, and 20 starts at each point.

| Heap limit | Hold | The point of the hold | Its worst heap peak | The first point that fails |
| --- | --- | --- | --- | --- |
| 556 MB | 60480 routes | 60 persons, 1000 incidents | 0.8 of the limit or less | 68000 routes |
| 1.17 GB | 183000 routes | 1000 persons, 175 incidents | 0.73 of the limit | 201600 routes (6 of 20 starts failed) |
| 2.35 GB | 408000 routes | 1000 persons, 400 incidents | 0.69 of the limit | 458000 routes (17 of 20 starts failed) |

- **The step.** At 1.17 GB, the heap peak was 0.73 of the limit at 183000 routes. Each of the 20 starts at 208000 routes failed. Thus a start does not fail near the limit slowly. It fails in one step.
- **The cloud target.** At 556 MB, 1 of 20 starts at 68000 routes reached the heap limit of V8. Each start at 78000 routes in the same shape held. Thus the hold is 60480, below each point with a failure.
- **The headroom.** Each hold is below the headroom of 0.2. The step comes first. Thus the line is the hold, and a copy keeps its routes at the hold or below.

#### The limits of a crowd

The plan `alerts-start-crowd` starts alerts at 1000 open incidents, for 1000 and for 3000 persons. Each person watches the place of each incident, thus a start has 1 or 3 million routes.

| Case | Target | What it gives |
| --- | --- | --- |
| `alerts-start-crowd/limits` | 1011 MB of memory, no swap, a heap limit of 556 MB | A pass or a fail |
| `alerts-start-crowd/room` | A container of 8 GiB, a heap limit of 2.35 GB | The peak and the time of the same starts, with no goal |

- **The two limits.** The plan asks that 1000 persons are ready in 20 s, and that 3000 persons do not run out of memory. The limits are goals, not results.
- **The time of 3000 persons.** Their window is the time limit of a start, 900 s. Thus a slow start passes, and a start with no memory left fails.
- **The text of a fail.** The problem of a fail tells that "the machine was ready", because the field `observed` holds facts of a machine in other plans. Here it tells that alerts missed a goal.
- **The large container.** A start that passes the heap limit of 2.35 GB or the time limit gives no reading, and its job does not fail. The record tells the cause in `failures`.
- **No result.** No run of the lab has measured the plan. On 2027-01-01, one start at each point ran at `633b317` on a shared machine with no container. With a heap limit of 530 MB, the two starts ran out of heap. Thus expect a fail of the first case at this commit.
- **The fail.** The field `observed` holds the limits. In this plan, an observation is a limit of the app and not a fact of a machine. A late start, or a start with no memory left, fails its job.
- **The margin of the probe.** A start is in a window when its readiness and one probe of 500 ms are in it. Thus the first limit accepts a readiness of 19.5 s or less.
- **No swap.** The container stops a start that passes 1011 MB. With swap, a start can pass the memory and be ready.
- **The commit.** The plan pins a commit of alerts that puts up to 1000 persons of an incident in one hold, and makes the routes in parts. To measure a later commit, change the arm and the `seeder`.
- **The run.** The plan has no trigger. A person starts it with `gh workflow run lab.yml -f plans=alerts-start-crowd -f bench=none`.

### The machine model

A start case can also model the disk, the page cache and the other processes of the target machine. With none of them, a child has the fast disk of the host of the lab.

- **The disk.** `target.disk` gives the limits of each child each second: `readBytes`, `readOps`, `writeBytes` and `writeOps`. Its `source` tells where the numbers come from.
  - The lab finds the disk of the work folder, of the data of Docker and of each swap file of the host.
  - The container of each child gets the limits on each of these disks, through `io.max` of cgroup v2.
- **The page cache.** With `cache: "cold"`, the lab copies the store to a home on the host before each child. Then it drops the page cache of the host.
  - The child opens the home in place with `--home`. Thus the open reads the store from the disk.
  - With `warm`, the default, the child copies the store in its container.
- **The other processes.** `target.others` gives the other processes of the target. The `ballast` of an arm gives the steps of its live start that the app does not run, for example a bundler.
  - Each ballast is a process in the container of the child, with `bytes` of resident memory, from the moment `start` or `ready`.
  - Its field `models` tells what it models.
- **A second start.** A point with `after` names an earlier point with the same amounts.
  - Before the children of the point, each arm does one first start on its copy of the home of the earlier point. A first start has no limits of the disk and no ballasts, and it runs to the end of its watch.
  - Each child of the point then opens a copy of the home of its arm.
  - The record keeps each first start: its time, its passes and the size of each file of the home.
- **The samples.** With `samples`, a child reads its own reads from the disk, its major faults and its resident set at each interval. It also reads the memory, the swap and the reads of its container.
  - A worker thread takes the samples. Thus the samples continue while the open blocks the main thread.

| Measure | What it is |
| --- | --- |
| `ready` | The time to the ready signal of the app. |
| `readiness` | The time from the start of the process to the end of the open, less the copy and the ballasts. The ready probe passes after this point. |
| `firstPass` | The time from the end of the open to ready. The program `app-start` gives null, because it does not time the first pass. |
| `copy`, `close`, `end` | The time of the copy of the store, the time of the close, and the time from the start of the process to the line. |
| `ballast` | The time to start the ballasts of the moment `start`. |
| `read`, `faults` | The bytes that the child read from the disk and its count of major page faults, from the start of the process to ready. |
| `peak` | VmHWM at ready: the peak of the resident set of the start. |
| `rss`, `anon`, `file`, `heap`, `external` | The memory at ready. `anon` and `file` are `null` on a machine with no `/proc`. |
| `live` | The used heap after a full GC at ready. |
| `heapPeak`, `livePeak`, `gc`, `fullGc` | The peaks of the used heap and of the live heap over the start, its GC time and its count of full GC events, from the GC profiler. |
| `watchPeak`, `watchRss`, `watchAnon`, `watchHeap` | The peaks of the memory over the watch. |
| `watchHeapPeak`, `watchLive`, `watchGc` | The heap peaks and the GC time of the watch, from the GC profiler. |
| `watchCpu`, `watchCores` | The CPU time of the process over the watch, and that time over the time of the watch. Only the program `app-start` gives them. |
| `startCpu` | The CPU time of the process from the import of the app to the ready signal. |
| `startLongest`, `startBlocks` | The longest block of the event loop from the import of the app to ready, and the count of blocks over 50 ms. |
| `watchLongest`, `watchBlocks` | The longest block of the event loop over the watch, and the count of blocks over 50 ms. |
| `passes` | The count of passes in the watch. |
| `limit` | The heap size limit of V8 in the child. |
| `writes`, `writeLongest` | The count of the writes of the snapshot, and the longest block of the event loop in one write. |
| `writeStore`, `writeRows`, `writeWall`, `writeCpu` | The longest time of one write: the store, the build of the rows, the wall time and the CPU time. |

- **A start that does not fit.** A child that passes a limit of the target is a failure of its arm on its point, with a kind. The kind `time` is the time limit of the child. The kind `memory` is the memory limit of the container. The kind `heap` is the heap limit of V8. A failure has no reading, and the other arms still start.
- **The used heap at a stop.** V8 prints its last garbage collections before it stops a child at its heap limit. The failure keeps the used heap before the last one in `heap.used`, and the phase of the child in `heap.phase`. The heap limit itself is no such value: V8 with a limit of 144 MiB stopped a child at 46 MiB of used heap.
- **The start of the app at a time stop.** The program prints the time of the process before it starts the app. A child that was not ready at the end of its time limit keeps that time in `opened`. A child that was ready before the stop has no such time.
- **The ready windows.** `windowReads` gives the read of each child in each window. A child with a reading is `ready` when its readiness and one probe interval are in the window. Else it is `late`.
- **A failure in a window.** A child over the time limit is `late` in a window when the window and its late margin are in the limit of the child. The late margin is the start of the container, the longest copy of the point and the longest time of a child after its open. Each other failure has `no read`.
- **The observations.** `observationReads` compares each fact of the target machine with the reads of the children of its arm and its A/A copy. A disagreement is a problem: the lab does not model the time of the machine. A fact with a child of `no read` is a problem too.
- **A stalled loop.** A pass can give a wake time that is not after the pass. Then the watch has no more passes. The reading records `stalled`, and the summary tells it.
- **The problems of a record.** `startRecordProblems` examines each start record. Each reading has each needed measure. Each arm and the A/A pair have a child of each point in each round: a reading, a failure or a skip. Each observation agrees with the record.
- **The time of a job.** `startWindowOf` gives the longest time of one job. It is `IMAGE_MARGIN` for each of the 3 steps of the image, `TREE_MARGIN` for each tree, and the seeds at `SEED_RATE`. A point with `after` has no seed. Each child and each first start adds its limit, the watch and `CHILD_MARGIN`.

The container does not model all of the target machine:

- With no machine model, it does not have the other load of the target. That load is its other processes, the traffic of its swap and its waits on the disk.
- A limit of the disk models the rate and the count of the reads. It does not model the delay of each read.
- A read of SQLite with `pread` gives no major fault. Thus the count of major faults is not the count of the reads on the disk.
- The CPUs of the host of the lab are not the CPUs of the target. Thus a time of the lab is a time on the CPU of the record.
- The page cache of the store counts in the memory of the container. The kernel takes back clean cache first.

Two plans measure the start of alerts at the knee of the cloud log, from the contract of alerts. Each one has no check and no trigger.

- `alerts-start-bytes-mean` and `alerts-start-bytes-peak` measure the knee of the cloud log on the model of the cloud machine. The model has a cold cache, the other processes and the disk of the machine.
  - The point `cut-1030` is the log at the last start that was ready in 90 s. A count of the events of the cloud log gives its size.
  - The point `file-1844` is the log when the starts stopped at 90 s. The two points are 3% apart. The point `file-1844-again` is a second start after `file-1844`.
  - The disk has the mean rate or the peak rate of a study of the cloud start. The cap of the operations is the byte rate divided by 4 KiB. Thus the byte rate binds, and not the count of the operations.
  - A live start of the cloud machine read at 3.2 MiB/s or more. Its disk gives a mean of 11.2 KiB and 15.9 ms for each read. The lab does not model that delay.
  - The one arm is alerts at `caf260b`. Its contract names the lines `pass` and `write`, thus each child gives its passes and the times of each write of the snapshot.
  - Before CAP-65, the plans had the start subject `alerts` and the arm `cloud`, the build of the cloud machine. That build has no contract. Its results and its two facts of the machine are in the section below.

The plan `alerts-start-app` starts alerts from its contract, on the commit of the seeder.

- The case `alerts-start-app/contract` starts alerts from `capacity-app.json`. It seeds with the seed `al124` and the cache sizes of one live copy.
- The two arms are the same build. The arm `deploy` adds the ballast of the deploy process at ready.
- The contract of alerts names the passes and the writes of the snapshot from `caf260b` (CAP-65). The bytes plans use that commit. Then CAP-65 removed the start subject `alerts` and its programs.

#### The results of the plans of the start of alerts

The Actions artifacts of these runs expire in February 2027. Thus this section keeps their results. The machine of the observations is a small cloud machine with 2 CPUs, 964.6 MiB of memory and 2 GiB of swap.

An observation is a fact of the machine, for example "the cloud build was not ready in 90 s at `file-1844`". A job exits 1 when the lab reads a window of an observation differently from the machine. CAP-62 retired the plans `alerts-start-files`, `alerts-start-horizon`, `alerts-start-disk-mean` and `alerts-start-disk-peak`. The plan `alerts-start-log` replaced the plan `alerts-start`.

- **`alerts-start`** (retired, the runs [44941391218](https://github.com/metrograph-labs/capacity/actions/runs/44941391218) and [44945165388](https://github.com/metrograph-labs/capacity/actions/runs/44945165388)):
  - Each of the 90 children is ready in each window, but each job exits 1 on one observation.
  - The median `ready` of `cloud` is 4.89 s at 16 MiB, 9.59 s at 256 MiB and 24.12 s at 512 MiB.
  - At 512 MiB, `cloud` has a `peak` of 607.2 to 622.5 MiB and a `heapPeak` of 470.3 to 473.8 MiB.
  - At the point `cloud`, `cloud` and `cloud~aa` have a `readiness` of 2.53 to 4.96 s, and the machine is not ready in 90 s.
- **`alerts-start-files`** (retired, the same runs):
  - Each of the 135 children is ready in 90 s, but each job exits 1 on one observation.
  - With the arm `cloud`, shapes files of 0, 44.2 and 88.4 MiB give a median `peak` of 274.6, 449.7 and 588.9 MiB.
  - At the knee, the median `ready` of `cloud` is 7.66 s at `cut-1030` and 7.81 s at `file-1844`.
  - At `file-1844`, `cloud` and `cloud~aa` have a `readiness` of 2.87 to 6.05 s, and the machine is not ready in 90 s.
- **`alerts-start-horizon`** (retired, the run [44943060999](https://github.com/metrograph-labs/capacity/actions/runs/44943060999)):
  - Each of the 120 children is ready in 90 s, but each job exits 1 on one observation.
  - At `cut-1030`, the median `ready` is 12.78 s for `horizon`, 7.40 s for `new` and 7.07 s for `cloud`.
  - At `cut-1030`, the median `live` heap is 200.8 MiB for `horizon`, 280.7 MiB for `new` and 329.2 MiB for `cloud`.
  - At `file-1844`, `cloud` and `cloud~aa` have a `readiness` of 2.70 to 4.88 s, and the machine is not ready in 90 s.
- **`alerts-start-disk-mean`** (retired, the run [44955644597](https://github.com/metrograph-labs/capacity/actions/runs/44955644597)):
  - The disk had 5.5 MiB/s and 100 operations each second. Each of the 60 children of the jobs 1 to 4 passed its time limit of 660 s.
  - Thus the plan has no reading, and the two observations of the knee have no read. Each job exits 1.
  - Job 5 has no record, because the drop of the page cache took more than 60 s.
  - A first start of each arm, with no limits of the disk and no ballasts, takes 127.4 to 139.9 s.
- **`alerts-start-disk-peak`** (retired, the same run):
  - The disk had 14 MiB/s and 200 operations each second. 73 of 75 children give a reading, and each is late in the windows of 90 s and 308.012 s.
  - At `cut-1030`, the `readiness` of `cloud` is 416.3 to 461.6 s, and that of the other three arms is 473.0 to 501.6 s.
  - At `file-1844-again`, the snapshot arms `checkpoint` and `snapshot` have a `readiness` of 421.6 to 422.7 s, and `full` has 496.1 to 510.6 s.
  - Each job exits 1: at `cut-1030`, `cloud` and `cloud~aa` are late, and the machine is ready in 90 s. Thus the cap of the operations made the disk of the lab too slow. The bytes plans replace it.
- **`alerts-start-bytes-mean`** (with the start subject `alerts`, the run [45001158462](https://github.com/metrograph-labs/capacity/actions/runs/45001158462)):
  - Each child is ready in 90 s, but the machine is not ready at `file-1844`. Thus each job exits 1.
  - At `cut-1030` and `file-1844`, the `readiness` of `cloud` and `cloud~aa` is 62.2 to 67.1 s, and that of `main` is 72.6 to 77.9 s.
  - There, each child of `main` writes one snapshot, and the longest block of one write is 406.6 to 515.1 ms.
  - At `file-1844-again`, the `readiness` of `main` is 60.3 to 60.7 s, and its `firstPass` is at most 0.13 s.
- **`alerts-start-bytes-peak`** (the same run):
  - Each child is ready in 90 s, but the machine is not ready at `file-1844`. Thus each job exits 1.
  - At `cut-1030` and `file-1844`, the `readiness` of `cloud` and `cloud~aa` is 25.5 to 36.6 s, and that of `main` is 28.9 to 39.7 s.
  - There, each child of `main` writes one snapshot, and the longest block of one write is 170.6 to 823.4 ms.
  - At `file-1844-again`, the `readiness` of `main` is 23.9 to 25.5 s, and its `firstPass` is at most 0.14 s.
- **`alerts-start-app`** (the run [45044576905](https://github.com/metrograph-labs/capacity/actions/runs/45044576905)), with the case `alerts-start-app/subject` that CAP-62 deleted:
  - The plan passes, and each of the 90 children of the two cases is ready in 90 s.
  - The case `alerts-start-app/subject` started the same commit and the same store with the start subject of the lab.
  - The medians of `peak` and `live` of the two cases differ by at most 7.8 MiB and 0.4 MiB.

| Point | The median `ready` from the contract | The median `ready` from the subject | The two ranges |
| --- | --- | --- | --- |
| `log-16` | 5.68 s | 5.29 s | 4.46 to 7.33 s and 4.05 to 7.13 s |
| `cut-1030` | 11.72 s | 13.18 s | 9.11 to 15.05 s and 8.76 to 15.83 s |
| `log-256` | 17.06 s | 17.26 s | 11.46 to 19.04 s and 12.44 to 19.37 s |

At each point, the ranges of the two cases overlap. At `cut-1030`, the ratio of the medians is 0.89. That is a little below the lowest A/A ratios of the two cases, 0.93 and 0.91. The lab made no statistical test. The ranges and the memory agree, thus the contract case replaces the subject case.

- **The ladders of the levels and of the log** (the runs [45060628731](https://github.com/metrograph-labs/capacity/actions/runs/45060628731) and [45072989987](https://github.com/metrograph-labs/capacity/actions/runs/45072989987) of the levels, [45073979241](https://github.com/metrograph-labs/capacity/actions/runs/45073979241) and [45080303535](https://github.com/metrograph-labs/capacity/actions/runs/45080303535) of the log, and the run [45087929821](https://github.com/metrograph-labs/capacity/actions/runs/45087929821) of `laws.yml`):
  - Each child of the 35 jobs is ready at each rung, except at 10000 persons. There, each child reached the heap limit of V8.
  - The jobs on the Xeon 6975P-C give 20 laws, 5 measures for each ladder. The jobs on the EPYC 7763 are too few for a law.
  - The knee is the load where the law is two times its floor, by the rule `floor` with the share 1. The intervals are 95 % intervals over whole jobs.

| Ladder | The law of `ready` | The knee of `ready` | The law of `heapPeak` | The first limit of the target |
| --- | --- | --- | --- | --- |
| `persons` | A power law with the exponent 1.15 [0.98, 1.34]. 21.7 s at 3000 persons. | 1045 [813, 1245] persons | 212.6 MB and 71,180 B for each person | The heap limit at 4828 [4646, 5063] persons |
| `feeds` | A power law with the exponent 2.25 [2.17, 2.33]. 72.8 s at 10000 feeds. | 3186 [3023, 3347] feeds | 215.9 MB and 21,320 B for each feed | None up to 10000 feeds |
| `incidents` | A line with 1.23 ms [0.57, 1.89] for each incident. 6.7 s at 1000 incidents. | None up to 1000 incidents | A hinge, 243 MiB at 1000 incidents | None up to 1000 incidents |
| `log` | A hinge with its bend at 183 MiB [85, 189]. 21.0 s at the largest log. | 192 [158, 201] MiB | A hinge, 302 MiB at the largest log | None up to 400,000,000 B |

- The reach of `persons` is outside the range of its fit, 1 to 3000 persons. The failures at 10000 persons agree with it: the law gives 882 MiB there.
- After the heap limit, the memory limit of the target comes next. The law of `watchPeak` reaches it at 6304 [5828, 6876] persons.
- Thus at the base point of the other levels, one instance of alerts on the target starts with at most approximately 4800 persons.
- The rung of 10000 feeds sets the exponent of `feeds`. A fit without that rung does not predict the cliff: its held-out residuals are near 1.4.
- The run [45507817272](https://github.com/metrograph-labs/capacity/actions/runs/45507817272) of `laws.yml` fits the two runs of the log again, with the measure `watchHeapPeak` (CAP-49). It is a logarithm: 188 MB at 16 MiB and 206 MB at the largest log.
- The ladders move one level at a time. The laws of two levels together come with CAP-67.

The plan `alerts-start-log-1gb` moves the end of the log ladder from 400 MB to 1 GB. The log of the home copy was 815.6 MB on 2026-12-02.

- It has 9 rungs from 4 MiB to 1 GB, and 5 rungs are at 400 MB or more. Each rung has a first start and a second start.
- Its laws, its target and its watch are those of `alerts-start-log`. Thus the two ladders compare at the rungs that they share.
- The contract of an older build refuses a log above 400 MB. Thus the seeder and the arm are one newer commit.
- A job needs at most 347 minutes. The plan has no run yet, thus the catalog has no law from it.
- After its laws are in the catalog, the command `compose.main.ts` gives the log terms of the compositions of alerts from them.
- A start at 1 GB can fail. Then its lower bound does not move the end of the law. The tests of the fit hold that, and the test `law-files.test.ts` holds it for each law file.

The plan `alerts-start-incidents-3000` moves the end of the incidents ladder from 1000 to 3000 open incidents. The home copy had more than 1000.

- It has 9 rungs, and 5 rungs are above 1000. The rungs 0, 10 and 1000 are in the two ladders, thus the ladders compare there.
- Its laws, its target and its watch are those of `alerts-start-incidents`. The base of the compositions is 10 incidents, thus the ladder holds that rung.
- The contract of an older build refuses a count above 1000. Thus the seeder and the arm are one newer commit: <https://github.com/metrograph-labs/alerts/pull/947>.
- At 10 persons, 3000 incidents give 30,000 routes. That is below the limit of 60,480 routes for the heap of this target.
- The plan has no run yet, thus the catalog has no law from it.
- After its laws are in the catalog, `compose.main.ts` gives the incidents terms from them. A test with made laws holds this: the scale rule at 2000 incidents is then no extrapolation.
- Until then, the page marks each count above 1000 incidents as a forecast. It marks each load and each next step past the runs of a law in the same way.

The plan `alerts-fold` gives the time and the memory of a full fold as laws of the events of the log. A full fold reads each event of the log again. It comes with a new version of the fold, or with a log that has no snapshot.

- The target is the cloud machine: 1 GB of memory, a heap of 1536 MB, the mean byte rate of its disk and a cold cache.
- The seed sets the bytes of the log, from 64 MiB to 1 GB. The run counts the events, and the laws read that count (`from` is `run`).
- `ready` is the time of the fold, `peak` is its highest resident memory, and `heapPeak` is its highest used heap.
- The logs from 512 MiB have their own case, because they need a time limit of 1500 s. The two cases give one law.
- A start that passes its time limit gives no reading. The result of the fit tells it in `skipped`.
- `lawReach(ready, "events", { value: 60, unit: "min" }, { to })` gives the count of events where a fold passes 60 minutes. The range of the law can end before that count. Then `outside` names `events`, and the count is an extrapolation.
- The file `limits/alerts-fold.reach.json` holds that question and two more: the memory of the machine and the heap limit. `start-line.main.ts reach` writes its answers from the laws.
- The plan has no run yet, thus the catalog has no law from it, and the reach file has no answer.

The plan `alerts-start-burst` gives the memory of a short burst of events. The highest minute of the live load had 34.7 events each second.

- The steady load is 1 event each second. The class `burst` of the contract adds new events for 60 s, at a rate from 0 to 80 each second.
- The burst starts 60 s after the start of the load, and the watch is 180 s. Thus the watch holds the burst and the time after it.
- `watchPeak` and `watchHeapPeak` are the peaks of the memory and of the used heap in the watch, thus they hold the peak of the burst.
- `watchCores` is a mean over the watch, not the CPU of the minute of the burst.
- After its laws are in the catalog, `compose.main.ts` adds the term of the burst to the compositions of the memory and the used heap. The CPU gets no term, because of that mean.
- The file `limits/alerts-burst.reach.json` asks which burst passes the memory of the machine and the heap limit. It also asks for the two peaks at 34.7 events each second. Its answers hold for the base of the plan: a log of 16 MiB, 10 feeds, 10 persons and 10 open incidents. The compositions give them for a different load.
- The plan has no run yet, thus the catalog has no law from it, and the reach file has no answer.

The plan `alerts-start-burst-time` holds the rate of the burst at 35 events each second and moves its time.

- The time has 9 rungs from 10 to 180 s. The watch is 300 s, thus it holds the longest burst and 60 s after it.
- The point of 35 events each second for 60 s is in the two plans. Each other amount is the same in the two. Thus the two laws give the peak of the memory over the rate and over the time.
- The compositions read only the law over the rate, for a burst of 60 s. A composition adds its terms, and a sum does not hold a rate times a time.
- The plan has no run yet.

A person starts a plan by hand, for example with 5 runs:

```sh
gh workflow run lab.yml -R metrograph-labs/capacity --ref <branch> -f plans=alerts-start-log -f runs='[1,2,3,4,5]'
```

### The laws of the start cases

The field `startLaws` of a plan tells the laws that its start records give. `startLawsOf(plan, jobs, options)` fits them.

| Field | What it is |
| --- | --- |
| `variable` | A variable of the subject, for example `log` in MiB. |
| `from` | The source of the value of the variable at each point. With `seed` (the default), the seed of the store gives it. With `run`, the line `amounts` of the run gives it. |
| `measures` | The measures of the readings that get a law, each with its law slug, its title, its residual, its forms and its knee rule. |
| `conditions` | The facts that the records do not hold. A name of `START_CONDITIONS` comes from the records. |

- Each CPU model gets one law for each arm, each kind of start and each measure. The id of a law is `<subject>/<plan>/<cpu>/<arm>/<start>/<law>`.
- A point with the field `after` is a second start. Its laws have the start `second`, and the other laws have the start `first`.
- The conditions hold the image, the seeder, the commit and a hash of the arm and of the target. Thus a law of one build does not mix with a law of another build.
- The A/A pairs of the base on the CPU model and the kind of start give the noise floor of each measure.
- A start that passed a limit of the target has no reading. The result tells it in `skipped`.
- A start that V8 stopped at its heap limit gives a lower bound of the heap peak of its phase: `heapPeak` or `watchHeapPeak`. The fit reads the bound with `atLeast`, and the law keeps it in `bounds`. A bound does not count as one of the 40 points.
- A start that was not ready at the end of its time limit gives a lower bound of `ready`. The bound is the time limit of the child, less the start of the container and the time before the app. It is not above the limit of the case.
- With a variable from the run, a failed start gives no amount. It takes the amount of the finished starts of its arm on its point, when each point of the arm has only one amount.
- A record from before the fields `heap` and `opened` gives no bound.
- A plan has a law set or a start law set, not the two. A plan with a start law set has only start cases.
- A variable from the run is a `run` variable of the contract, for example the routes of alerts. No point sets it. The other variables of the points make it move.

The command `fit` of `laws.main.ts` fits the start laws of each plan with a start law set.

### The files that new laws change

Four commands write the files of the package `capacity` that come from the laws of the apps. Start them in this order after new laws are in the folder `packages/capacity/laws`:

```sh
cd packages/lab
node src/compose.main.ts
node src/start-line.main.ts line ../capacity/limits/alerts-scale.line.json
node src/start-line.main.ts policy ../capacity/limits/alerts.scale.json
node src/start-line.main.ts reach ../capacity/limits/alerts-fold.reach.json ../capacity/limits/alerts-burst.reach.json
```

- **The apps.** `APP_COMPOSITIONS` has one spec for each app with start laws: alerts and the OTLP sink. An app with no law of one of its parts gets no file, and the command names it. The other three commands are for alerts only.
- **The compositions.** A spec, for example `ALERTS_COMPOSITIONS`, names the parts of the load and the plans of each part. The first plan with a law of each measure gives the term. Thus `alerts-start-log-1gb` replaces `alerts-start-log` when its laws come, and `alerts-start-incidents-3000` replaces `alerts-start-incidents`.
- **The base.** Each part after the events has a base point, and its term gives the change from that point. A base point out of the range of a law is an error.
- **The CPU models.** Each CPU model with a law of each part gets its compositions. A part with `optional` has no term where it has no law.
- **The reach.** A reach file tells the amount of a variable where a law passes a limit. The amount has an interval, the end of the law, and a mark when it is a forecast. The page also marks an interval whose high end is past the runs.
- **The needs.** A question of the list `needs` is the opposite. It tells the value of a law at one amount of the variable, for example the memory of a burst of 34.7 events each second.
- **The gate.** Tests compare each file with the laws. They fail when new laws come and a file stays.

## The protocols

Three subjects do the work of the bare subject on a different protocol (CAP-28). They take the same request classes, the same flags and the same lines.

| Subject | The server | The difference from the bare subject |
| --- | --- | --- |
| `node-tls` | `node:https` | HTTP/1.1 on TLS. The handler is the handler of the bare subject. |
| `node-http2` | `node:http2` | HTTP/2 with no TLS. Each request is one stream of a session. |
| `node-websocket` | The package `ws` | One binary frame for each request, and one for its reply. |

The lab makes a new key and a new certificate for each cell of `node-tls` (`certificate.ts`). Thus the repository holds no key. The subject gets the two as files. The driver gets only the certificate (`--ca`), and it trusts no other one. A link to a server with another certificate or another name fails. Each new link does a full handshake.

The raw result of a cell is a public artifact. `measureCase` removes the private key from it (`withNoKey`).

The client `load` of the harness sends HTTP/1.1 on plain TCP only. Thus the driver `protocol-driver.ts` sends the requests of the three subjects. It uses the open loop of the driver of the document service, and it writes the lines of `load`.

The driver has 3 processes on a runner with 4 CPUs (`--processes`, `driver-processes.ts`). Each process sends its part of the arrivals over its part of the pool. The first process gives all of them one start time, and it writes their lines as the lines of one driver. One process has one core, as the subject has. Thus one process cannot take the subject to its limit.

| Plans | The variable | The connections |
| --- | --- | --- |
| `tls-rate`, `http2-rate`, `websocket-rate` | 100 to 36000 requests each second: the ladder of the plan `rate` | A pool of 64 |
| `tls-body`, `http2-body`, `websocket-body` | A body of 16 B to 1 MiB | A pool of 64 |
| `tls-reply`, `http2-reply`, `websocket-reply` | A reply of 16 B to 4 MiB | A pool of 64 |
| `fresh-rate` | 100 to 14000 requests each second to `node-http` | A new TCP connection for each request |
| `tls-fresh-rate` | 20 to 3200 requests each second to `node-tls` | A new connection and a full handshake for each request |

- The plans `rate`, `size-body` and `size-reply` give the same laws of the bare subject. The change between two laws is the cost of the protocol.
- The ladders pass the expected limit of one core, thus the laws can have a knee. A quick run on a shared machine gave these limits: 13500 new connections each second, and 2000 full handshakes. The runs of the lab give the true values.
- The WebSocket used 0.7 cores at 36000 requests each second in that quick run. Thus its ladder can end before the limit. A case plans at most 600000 arrivals (`MAX_ARRIVALS`).
- A closed connection keeps a local port of the driver for one minute. Thus the cell gives the driver the ports 1024 to 65535 (`FRESH_PORTS`), and a case of fresh connections opens fewer connections than that.
- The pool has one queue in each process. Thus an arrival can wait in one process while a connection of a different process is idle. This occurs only near the limit of the subject.
- The latency of a request on a new connection includes the connect and the handshake.
- The driver on Node is not the client `load`. Compare the CPU time and the memory of the subject. Do not compare a latency with a latency of `load`.

Start each plan with [48 runs on one CPU model](#the-runs-of-a-law). A person starts them, because the plans have no trigger.

## The subjects of the document service

The document service is in the package [`@capacity/documents`](../documents/README.md). It has three operations over a store in memory: put, get and list. Four subjects start it.

| Subject | The program | One call |
| --- | --- | --- |
| `documents-bare` | `documents-bare.main.ts`: a handler on `node:http` | `POST /doc/get` |
| `documents-http` | `documents-host.main.ts`: the procedures host | `POST /api/doc/get` |
| `documents-websocket` | `documents-host.main.ts` | A `request` frame on an open WebSocket |
| `documents-mcp` | `documents-host.main.ts` | A `tools/call` in an open session of MCP |

- **The flags and the lines** are the flags and the lines of the bare subject. The time of `--cost` goes into each call of the store.
- **The wire.** The field `wire` of the subject names the way of each call. The cell of such a case has the driver of the package as its client (`wireClient`), on the stock image of Node. The client `load` cannot open a session of MCP or a WebSocket.
- **The request.** A request with `body` is a put, and a request with `reply` is a get of a document of that size. A request with the two, or with `alloc`, `work` or `wait`, is a problem of the case. The case needs a pool of connections.
- **The package `ws`.** The procedures host loads `ws` by its name at its start. Thus `ws` is one of the packages of the host subjects.

## The request classes

A request class is the work that one request asks of a synthetic subject. Each field is one load variable, thus a law can move one variable alone.

| Field | Unit | What the subject does |
| --- | --- | --- |
| `body` | `B` | It reads a request body of this size. |
| `alloc` | `B` | It allocates this memory in small arrays, and it drops them. |
| `work` | `us` | It uses the CPU on the main thread for this CPU time of the process. The event loop does not turn. |
| `wait` | `ms` | It waits this time on a timer, with no CPU time. The request stays in flight. |
| `reply` | `B` | It sends a reply body of this size. |

Each field is a whole number, 0 or more. `UNITS` gives the unit of each field, and `LIMITS` gives its largest value. Each unit is the resolution of its mechanism: the CPU clock of a thread, and a timer of Node.

The other load variables are not in a class:

- The request rate and the concurrency come from the schedule of the driver.
- The live heap comes from the flag `--ballast` of a subject.
- The process age is the length of the run.

### The path of a class

A request names its class in its path. The path names each field that is not 0, thus `/` is the class that asks no work.

```ts
import { EMPTY, classOf, pathOf, requestOf } from "@capacity/lab";

pathOf({ ...EMPTY, work: 500, reply: 1024 }); // "/?work=500&reply=1024"
classOf("/?work=500&reply=1024"); // { body: 0, alloc: 0, work: 500, wait: 0, reply: 1024 }
requestOf({ ...EMPTY, reply: 1024 }, "subject:8080"); // "GET /?reply=1024 HTTP/1.1\r\nhost: subject:8080\r\n\r\n"
```

`requestOf` gives the whole HTTP/1.1 request, with its head and its body. The open-loop driver of `@mark1russell7/harness` sends such texts. A class with a body is a `POST`.

### The work of a request

The file `src/subject/perform.ts` does the work of a class, with no transport. Each synthetic subject uses this file. Thus a difference between two subjects is the cost of the transport and of the layer.

- `work` is CPU time, not time on a clock. A CPU limit that stops the container makes the work longer, and it does not make the work smaller.
- `work` is pieces of a small calculation, with one read of the CPU clock between two pieces. The speed of a piece gives the size of the next piece. Thus the work is user time, and it ends no more than one small piece after its time.
- A test holds the CPU clock on Linux: it moves in steps of 50 microseconds or less. A second test holds the work: no more than 5 % above its time.
- `alloc` allocates pieces of 8 KiB. A piece of this size stays in the young generation of the heap.
- `reply` is a part of one buffer that grows to the largest reply. Thus a reply allocates no memory for its bytes.

## The bare subject

`NODE_HTTP` is the bare subject of layer 1, as data: a server of `node:http` on the stock image of Node. The server has no framework and no runner, because it is the base that each other layer compares with.

| Field | What it is |
| --- | --- |
| `name` | The id of the subject in a law and in a record: `node-http`. |
| `image` | The stock image, pinned by its digest. It is the Node image of the lab clients of the harness. |
| `files` | The files of the subject, in `src/subject`. |
| `program` | The file that Node starts: `node-http.main.ts`. |
| `ready` | The text of the line that tells that the subject serves. |

`subjectFiles(NODE_HTTP)` gives the path of each file in the container, and its content. The files go into the container before it starts, thus the image stays stock. The files import only Node and each other, and Node starts the TypeScript source with no build.

### The version of a subject

`subjectDigest(subject)` gives the version of a subject: a SHA-256 hash of its files, its image and its program. The files include the packages of the subject. Thus a change of the source, of a package or of Node gives a new digest. The digest does not read the names that pnpm and esbuild make (`digestFiles`). These names are the folder of a package in the store, and the hash of a chunk. Thus another package in the lockfile gives no new digest.

- Each record of a case keeps the digest in the field `files`. Each law has it as the condition `subject.files`.
- A fit refuses to pool the records of two versions. The problem names `subject.files`, or `base.files` for the base side of a pair.
- An idle base from another job must have the version of its record.
- A record of an older lab has no digest. Thus a fit also refuses to pool it with a new record. A law file of an older lab stays correct.

### The program

```text
node node-http.main.ts --port N [--ballast BYTES] [--keep-alive-timeout MS]
```

The server is at the defaults of Node, and each flag sets one value over them.

| Flag | What it sets |
| --- | --- |
| `--port` | The port of the listener. With 0, the system gives a free port. |
| `--ballast` | The live heap of the process, in bytes: small objects that stay for its life. |
| `--keep-alive-timeout` | The time that Node keeps an idle connection, in ms. 0 keeps each connection. |

The default keep-alive time of Node is 5000 ms. It closes the connection of a stream that sends less than one request in 5 seconds.

`--ballast` is a setting, not a reading. The used heap of V8 also has garbage, thus the live heap of a run is a reading of the heap (CAP-13).

The server answers 200 with the reply of the class. It answers 400 for a path that is not a class, and for a body of a different size. Thus a request that did not do its work is a failure that the driver counts.

The program writes JSON lines on its standard output. Each line has `ev` and `t`, the time in nanoseconds on `CLOCK_MONOTONIC`.

| Line | When | More fields |
| --- | --- | --- |
| `listening` | The server serves. | `port`, `node`, `pid`, `keepAliveTimeout`, `ballast` (the bytes of the flag), `objects` (the count of the objects of the ballast), `heap` (the used heap in bytes) |
| `stopping` | At SIGTERM or SIGINT. The program closes its listener and each connection, and it ends. | `signal` |
| `fail` | The command line has a problem. The exit code is 1. | `why` |

### What the subject does not have

The subject has no instrument. The CPU time, the memory and the network bytes of a run come from the container (CAP-11). The event-loop lag and the readings of the heap come later from their homes, as a preload of Node (CAP-12 and CAP-13). Thus each subject of each layer has the same instruments, and the subject stays bare.

## The subject with a watch of the collector

The subject `node-http-gc` (`NODE_HTTP_GC`) is the bare subject with a watch of its garbage collector. The program `node-http-gc.main.ts` starts the watch and then the bare program. Thus the two subjects do the same work.

- The watch writes one line `gc` each 100 ms: the length of the span, the count of the pauses, their time and the longest one. The line also gives the heap limit of V8.
- The watch uses the `gc` entries of `PerformanceObserver`. The reads of an earlier watch raised the CPU time of a request (CAP-140). Thus the watch is a subject of its own, and the laws of the CPU time come from the bare subject.
- The digest of the bare subject does not change. Thus the new runs of the bare subject pool with the old runs.

## The service subject

The subject `node-http-service` (`NODE_HTTP_SERVICE`) is layer 2: the work of the bare subject through the service runner of `@mark1russell7/service` (CAP-29). The two subjects do the same work for each class. Thus the difference of their measures is the cost of the runner.

- **The same work.** The server of `node:http` is a transport of the service (`httpTransport`). Each request of a class goes through `handle`, thus the service admits it, counts it and can cut it. The work is `perform`, as in the bare subject.
- **The same reply.** The reply has the bytes of the reply of the bare subject. The service adds one header: `content-type: application/octet-stream`. That header is a cost of the runner, thus the network bytes show it.
- **A pod.** The declaration is a pod at the defaults of Kubernetes, with no dependency and no check. Its probes answer on the same port, after `/health`. A check and its loop are a cost of their own (CAP-30).
- **The same program.** The program `node-http-service.main.ts` has the flags and the lines of the bare subject. The line `listening` comes at the end of the startup of the service, and it also gives `state`.
- **The signals.** The service owns SIGTERM and SIGINT. The program writes `stopping`, and the service drains and closes in the phases of its declaration.
- **Other answers.** A path that is not a class gets 404, and a body of a different size gets 500. The driver counts each as a failure, as it does for the 400 of the bare subject.

### The packages

The service subject starts as an app of this repository starts. Node starts its own files from TypeScript, and its packages are JavaScript in `node_modules`.

- The stock image of Node has no packages. Thus `esbuild` bundles each export of `packages` with the packages that it imports (`packageFiles`). The modules go into `node_modules`, with a `package.json` for each package.
- The two subjects start their own files through the TypeScript loader of Node. Thus the cost of the loader is the same on the two sides of a pair, and the difference is the cost of the runner.
- The modules keep each module of the imports (`treeShaking: false`), as Node loads an installed package. Thus the code in memory is the code of the program and its packages.
- The version of each package comes from the lockfile of this repository. Thus a change of the runner is a change of the lockfile. The push of that change to `main` starts the lab again.
- The lab makes the modules one time in a process, in approximately 0.1 to 0.3 s.

The first run of the plan `overhead` started the service subject as one bundle. That bundle started with no TypeScript loader. Thus the bare side had approximately 7 MiB more memory at 100 requests each second. The loader of Node holds approximately 3.5 MiB of heap and 3.6 MiB of external memory.

The second run (45061643369) started the two sides through the loader. Its 5 jobs are values of one run, not laws:

- The memory overhead was 1.0 to 1.4 MiB at 100 requests each second, and 7.8 to 15.5 MiB at the other rates.
- The median CPU overhead was 109 to 174 µs for each request. The bare side used 37 to 418 µs for each request.
- On 3 of the 5 machines, the median latency overhead stayed below 2.2 ms up to 8000 requests each second. On the 2 slower machines, it was more than 10 ms from 3000 or 4000 requests each second.

The fourth run (45066776472) gave 7 more jobs at the same commit of the subjects. The Laws run 45069050798 fits the laws of the overhead from the runs 2, 3 and 4. Nine of their jobs were on the Intel Xeon 6975P-C. The README of the package `capacity` gives the laws and the compositions of layer 2. On that CPU model, the runner uses approximately 1.5 to 2 times the CPU of the bare server from 1000 requests each second.
