---
"@mark1russell7/capacity": minor
---

`observationOf` and `liveMeasures` give the mean over time of a gauge: the weight of a reading is the time around it. Before, each reading had the same weight, thus a missed reading moved the mean. The value of a gauge that changes in the window can thus differ from the value of an earlier version.
