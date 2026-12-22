---
"@mark1russell7/capacity": patch
---

feat: `scaleLadder` takes a level or a class in `options.whole`. The demand on one instance then depends on the load and on the count, thus the ladder keeps one search for each count. Before, a name in `whole` gave a problem.
