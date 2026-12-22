---
"@mark1russell7/capacity": patch
---

fix: the share `binds` of a limit counts each replicate. A replicate that no limit breaks in the search counts for the limit with the largest use at the end of the search. Thus the shares of the limits add to 1.
