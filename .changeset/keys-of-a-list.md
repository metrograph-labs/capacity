---
"@mark1russell7/capacity": patch
---

fix: a fit does not copy the keys of its list of points at each read. Before, a fit was approximately 11 % slower in a process that had read a law with a longer list.
