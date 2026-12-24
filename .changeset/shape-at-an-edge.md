---
"@mark1russell7/capacity": patch
---

fix: a form with a shape at an end of its search does not win the fit of a law. That shape is a limit of the search, not a measured value. The next form wins, and the rank of the form tells the reason. `fitLaw` gives an error when the interval of the winner cannot leave out each replicate at an end.
