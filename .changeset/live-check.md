---
"@mark1russell7/capacity": patch
---

feat: `liveCheck` reads the laws at the live load of a service: the instances that the load needs now, the headroom, and the load of the next step. `liveDrift` raises a flag when a law does not agree with the live values of many windows. `liveMeasures` gives the live value of each measure from the readings of an app, and `ratesAsLevels` gives the rate of each class as a level. `observationOf` has the new option `without`.
