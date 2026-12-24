# Patches that wait

This folder holds changes that are ready, but that are not active. They change `.github/workflows`, and the token that made the pull request has no access to workflow files. A person or a session with that access applies them.

Apply them from the root of the repository:

```sh
git apply --3way notes/runner-load.patch
```

| Patch | What it does |
| --- | --- |
| `runner-load.patch` | It adds `runner-load.yml`, and it changes the reason of the rule `runner-peak`. The workflow refreshes the measured runs each week. |

Remove a patch from this folder in the change that applies it. The last change removes the folder.
