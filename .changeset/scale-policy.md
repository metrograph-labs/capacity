---
"@mark1russell7/capacity": patch
---

feat: `scalePolicy` gives the scale rule of a service as a file that infrastructure code reads: the size of an instance, the lowest and the highest count, and each metric with the threshold that adds an instance. The entry `./schema` has `readScalePolicy`, and the file `limits/alerts.scale.json` is the first policy.
