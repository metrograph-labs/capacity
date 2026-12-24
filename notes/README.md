# Patches that wait

This folder holds changes that are ready, but that are not active. They change `.github/workflows`, and the token that made the pull request has no access to workflow files. A person or a session with that access applies them.

Apply them in this order, from the root of the repository:

```sh
git apply --3way notes/start-pin.patch
git apply --3way notes/runner-load.patch
git apply --3way notes/gate-records.patch
```

| Patch | What it does |
| --- | --- |
| `start-pin.patch` | It adds `start-pin.yml`. The workflow moves the pin of this repository in each app after a change of the start limits. |
| `runner-load.patch` | It adds `runner-load.yml`, and it changes the reason of the rule `runner-peak`. The workflow refreshes the measured runs each week. |
| `gate-records.patch` | It adds the shared action `gate-record` around each gate step of `lab.yml` and `start-law-gate.yml`. The gates already write their records into `GATE_RECORD_DIR`, and the action keeps them as an artifact. |

Remove a patch from this folder in the change that applies it. The last change removes the folder.
