# @mark1russell7/capacity

## 0.3.2

### Patch Changes

- 1b02b43: feat: `fitLaw` takes the option `intervals`. With `true`, a form with a constant that has no interval does not win the fit. An example is a hinge with its knee at the same load in each replicate. The next form wins, and the list `ranks` tells the reason. Thus `readLaw` finds no problem in the constants, the replicates and the residuals of the law. With no such form, or with too few measured points, `fitLaw` gives an error. PATCH: a new optional option before 1.0.0, and its default changes no fit.

## 0.3.1

### Patch Changes

- 4cc992a: The README tells the law of the median latency of the bare server: the form `queue` with the knee 12750. It also tells the new fit of the memory laws of the runner. No export changes.

## 0.3.0

### Minor Changes

- 92e1640: `observationOf` and `liveMeasures` give the mean over time of a gauge: the weight of a reading is the time around it. Before, each reading had the same weight, thus a missed reading moved the mean. The value of a gauge that changes in the window can thus differ from the value of an earlier version.

### Patch Changes

- 2330fc2: The new file `limits/alerts-burst.reach.json` asks which burst of events alerts holds on a machine with 1 GB of memory. Its list `needs` asks for the memory and the used heap at 34.7 events each second, the highest minute of the live load. The lists `answers` and `amounts` are empty until the lab measures the plan.

## 0.2.14

### Patch Changes

- a47ac7b: The package has the law of a page start: `pageStart` gives the round trips, the network time and the CPU time of a page on a device, and `pageStartKnees` gives the count of files and the bytes where a different part sets the cost.

## 0.2.13

### Patch Changes

- 04f0276: feat: `fitLaw` takes the option `atLeast`. It marks each point that is only a lower bound of the measure, for example a start that failed at its heap limit. A fit of only the starts that finished is too low near the limit, and a fit with the bounds is not. A law keeps its lower bounds in the new optional field `bounds`, and `checkLaw`, `readLaw` and `runFits` read them. PATCH: a new optional option and a new optional field before 1.0.0.
- 04f0276: fix: a form with a shape at an end of its search does not win the fit of a law. That shape is a limit of the search, not a measured value. The next form wins, and the rank of the form tells the reason. `fitLaw` gives an error when the interval of the winner cannot leave out each replicate at an end.

## 0.2.12

### Patch Changes

- 6aa73c7: feat: a class of HTTP in the contract of an app can have a `content`, the format of its body as data. `bodyMaker` makes the body of each request at an exact count of bytes, `smallestBody` gives the bytes of a body with one item, and `contentFaults` gives what is not correct. The id of a live series can have the attributes of its metric, for example `app.requests{app.class="read"}`.
- 6aa73c7: `requestCost` gives the cost of one request in money from the laws and the price of an instance. `instanceCosts` ranks the instance types of a price list by this cost. `readPrices` of the entry `/schema` reads a price list (`capacity-prices/1`).
- 6aa73c7: fix: a fit does not copy the keys of its list of points at each read. Before, a fit was approximately 11 % slower in a process that had read a law with a longer list.
- 6aa73c7: `retryFactor` gives the factor of the load of a client that retries. `lawChange` gives the change of a law between two load points, with the interval of its replicates.
- 6aa73c7: feat: the file `limits/alerts-fold.reach.json` asks for the events of the log where a full fold of alerts passes 60 minutes, the memory of the machine and the heap limit. Its answers come from the laws of the plan `alerts-fold`, and the list is empty until the plan has laws.
- 6aa73c7: `heldOutCheck` compares a composition with points that move all the load variables together. `pairLaw` gives the term of the two variables that the composition misses. `variableRanking` tells which variables matter, and `ladderComposition` makes the composition of some ladders.

## 0.2.11

### Patch Changes

- baf93ee: The package comes from a build with newer versions of the build tools. Its API does not change.

## 0.2.10

### Patch Changes

- 023ba25: perf: a scale query reads each law fewer times. The search of a limit takes the load of a straight line between two loads, and it searches the top of a row only when the row can break there. The weight of a law is calculated one time for each query. The results do not change.
- 023ba25: feat: a composition adds the idle base of a net law. A law term has the new optional field `idle`: the name of an idle measure of its law. The term adds that amount one time for each instance. A composition that reads a net law and adds no idle measure is a problem, because its value is too low. PATCH: a new optional field before 1.0.0.
- 023ba25: feat: `scaleLadder` takes a level or a class in `options.whole`. The demand on one instance then depends on the load and on the count, thus the ladder keeps one search for each count. Before, a name in `whole` gave a problem.
- 023ba25: A law file can keep its history: the constants of its form for each run, in the new optional field `history`. `runFits`, `lawHistory` and `withHistory` give the history, and `checkLaw` examines it. The problem code `history` is new.
- 023ba25: The option `spread: "load"` of `lawValue` and `lawGate` gives the run range of a law at one load. `lawDrift` tells if a law of the process age has a steady change, with its rate. `cpuFactor` and `moveLaw` move a law to a different CPU model.
- 023ba25: feat: `liveCheck` reads the laws at the live load of a service: the instances that the load needs now, the headroom, and the load of the next step. `liveDrift` raises a flag when a law does not agree with the live values of many windows. `liveMeasures` gives the live value of each measure from the readings of an app, and `ratesAsLevels` gives the rate of each class as a level. `observationOf` has the new option `without`.
- 023ba25: feat: the file `limits/alerts-scale.line.json` gives the persons, the feeds and the open incidents that one copy of alerts holds on each instance. Each hold has its estimate and the limit that binds first.
- 023ba25: feat: `scalePolicy` gives the scale rule of a service as a file that infrastructure code reads: the size of an instance, the lowest and the highest count, and each metric with the threshold that adds an instance. The entry `./schema` has `readScalePolicy`, and the file `limits/alerts.scale.json` is the first policy.
- 023ba25: fix: the share `binds` of a limit counts each replicate. A replicate that no limit breaks in the search counts for the limit with the largest use at the end of the search. Thus the shares of the limits add to 1.
