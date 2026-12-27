# QA note (2026-12-27, iceman-free)

## Task
Add a `## Troubleshooting` section (3 bullets) to `README.md` immediately before `## Credits and licences`.

## Fix applied
- `README.md`: inserted `## Troubleshooting` with 3 bullets before `## Credits and licences`.

## Unfixed findings / notes
- **No PR opened / cannot push:** `origin` points to a local bundle (`/data/workspaces/af1605f9-0e03-56bb-9581-605fef913574-1/repo.bundle`), not a GitHub remote, and `gh` is not installed/authenticated in this environment. The commit exists locally on branch `agent/af1605f9-0e03-56bb-9581-605fef913574/af1605f9-0e03-56bb-9581-605fef913574-1` but was not pushed.
- **Test run observation (not caused by this change):** `npm test` (after the README edit) reported failures in `tests/dap-bridge.test.mjs` (`ERR_MODULE_NOT_FOUND` / cancelled subtests). The README change is documentation-only; these failures appear environment/module-related and were not fixed as part of this task.
