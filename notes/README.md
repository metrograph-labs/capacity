# Patches that wait

This folder holds changes that are ready, but that are not active. They change `.github/workflows`, and the token that made the pull request has no access to workflow files. A person or a session with that access applies them.

Apply them from the root of the repository. Each patch changes other files, thus the order has no effect.

```sh
git apply --3way notes/*.patch
```

| Patch | What it does |
| --- | --- |
| `start-pin.patch` | It adds `start-pin.yml`. The workflow moves the pin of this repository in each app after a change of the start limits. |
| `runner-load.patch` | It adds `runner-load.yml`. The workflow refreshes the measured runs each week. A peak above the share opens no pull request and gives a warning. |
| `gate-records.patch` | It adds the shared action `gate-record` around each gate step of `lab.yml` and `start-law-gate.yml`. The gates already write their records into `GATE_RECORD_DIR`, and the action keeps them as an artifact. |
| `laws-pull-request.patch` | It adds the job `pull` to `laws.yml`. The job opens a draft pull request with the new law files and compositions. |
| `bench-limits.patch` | It adds `bench-limits.yml`. The workflow gives the noise cap of the bench again from named Lab runs, as a draft pull request. |

The test `workflow-scripts.test.ts` of the lab applies the patches to a copy of the workflows. Then it runs the scripts of their steps with false programs. Thus a change of a workflow that breaks a patch fails the test.

In the change that applies a patch, remove the patch and its row in the table. If not, that test fails. The last change removes the folder.
