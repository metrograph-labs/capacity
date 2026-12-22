# Patches that wait

This folder holds changes that are ready, but that are not active. Most of them change `.github/workflows`, and the token that made the pull request has no access to workflow files. A person or a session with that access applies them.

Apply them in this order, from the root of the repository:

```sh
git apply --3way notes/start-pin.patch notes/start-law-gate.patch
git apply --3way notes/lab-gate-ends-early.patch
git apply --3way notes/lab-merge-parents.patch
git apply --3way notes/runner-load.patch
git apply --3way notes/lab-cloud-runner.patch
```

| Patch | What it does |
| --- | --- |
| `start-pin.patch` | It adds `start-pin.yml`. The workflow moves the pin of this repository in each app after a change of the start limits. |
| `start-law-gate.patch` | It adds `start-law-gate.yml`. Each week, the workflow measures the start laws of the persons and the feeds at the head of the app, and it compares them. |
| `lab-gate-ends-early.patch` | It changes `lab.yml`. The gate reads the records of earlier jobs, so a plan can stop when its result is clear. |
| `lab-merge-parents.patch` | It changes `lab.yml` and one test. The two bench jobs of a pull request take their base from the shared action `merge-parents`. |
| `runner-load.patch` | It adds `runner-load.yml`, and it changes the reason of the rule `runner-peak`. The workflow refreshes the measured runs each week. |
| `lab-cloud-runner.patch` | It changes `lab.yml`. A dispatch can name the runner of the timed runs, for example a cloud machine. |
| `fit-shape-at-an-edge.patch` | It changes `packages/capacity/src/fit.ts` and its test. It waits for a release of `@mark1russell7/rigor-statistics` with <https://github.com/mark1russell7/rigor/pull/531>. |

Remove a patch from this folder in the change that applies it. The last change removes the folder.
