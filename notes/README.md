# Patches that wait

This folder holds changes that are ready, but that are not active. Most of them change `.github/workflows`, and the token that made the pull request has no access to workflow files. A person or a session with that access applies them.

Apply them in this order, from the root of the repository:

```sh
git apply --3way notes/start-pin.patch
git apply --3way notes/runner-load.patch
git apply --3way notes/bench-last-try.patch
```

| Patch | What it does |
| --- | --- |
| `start-pin.patch` | It adds `start-pin.yml`. The workflow moves the pin of this repository in each app after a change of the start limits. |
| `runner-load.patch` | It adds `runner-load.yml`, and it changes the reason of the rule `runner-peak`. The workflow refreshes the measured runs each week. |
| `bench-last-try.patch` | It changes `lab.yml`, its tests and the README of the lab. A bench case with no read at 24 rounds gets a third try up to 48 rounds. Without the patch, the gate never uses its last look. |
| `fit-shape-at-an-edge.patch` | It changes `packages/capacity/src/fit.ts` and its test. It waits for a release of `@mark1russell7/rigor-statistics` with <https://github.com/mark1russell7/rigor/pull/531>. |

Remove a patch from this folder in the change that applies it. The last change removes the folder.
