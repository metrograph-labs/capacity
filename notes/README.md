# Patches that wait

This folder holds a change of `.github/workflows` that is ready, but that is not active. A person with access to the workflow files applies it from the root of the repository:

```sh
git apply --3way notes/bench-noisy-case.patch
```

| Patch | What it does |
| --- | --- |
| `bench-noisy-case.patch` | It gives a job of `bench-last` 75 minutes, not 45. A slot with two noisy jobs measures 48 rounds there, and the case `fit` takes approximately 41 minutes for them on a slow runner. It also corrects the comments of `lab.yml`. |

Without the patch, such a job can stop at its time limit. Then the noisy job stays in the read, and the gate is red.

The change that applies the patch removes this folder.
