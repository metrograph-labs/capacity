---
"@mark1russell7/capacity": patch
---

feat: `fitLaw` takes the option `atLeast`. It marks each point that is only a lower bound of the measure, for example a start that failed at its heap limit. A fit of only the starts that finished is too low near the limit, and a fit with the bounds is not. A law keeps its lower bounds in the new optional field `bounds`, and `checkLaw`, `readLaw` and `runFits` read them. PATCH: a new optional option and a new optional field before 1.0.0.
