# @mark1russell7/capacity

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
