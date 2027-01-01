---
"@mark1russell7/capacity": patch
---

feat: `fitLaw` takes the option `intervals`. With `true`, a form with a constant that has no interval does not win the fit. An example is a hinge with its knee at the same load in each replicate. The next form wins, and the list `ranks` tells the reason. Thus `readLaw` finds no problem in the constants, the replicates and the residuals of the law. With no such form, or with too few measured points, `fitLaw` gives an error. PATCH: a new optional option before 1.0.0, and its default changes no fit.
