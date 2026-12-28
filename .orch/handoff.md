# Plan

## Goal

Reuse issue 47's Stabilize and QA scope for issue 52: establish a clean baseline, find a real reproducible defect or test gap, fix proven small defects with a failing-before-fix test, run repository and live QA checks, and leave an issue for any finding that cannot be fixed safely in this run.

## Files to change

- Exact source files are selected after the baseline and audit identify a real defect.
- Candidate source areas: `shared/*.js`, `shared/prepared/*.js`, `web/client/**/*.js`, `web/server/**/*.js`, and `tools/*.mjs`.
- `tests/*.test.mjs` for each proven regression.
- `package.json` or `package-lock.json` only for a reproducible dependency/test compatibility issue.
- `skills/herdr-qa/**` only for an actual harness or fixture defect.
- Do not edit gallery card copies under `herdr-vscode*/mods/`; refresh them through `node tools/build.mjs` from `mods/` and `shared/`.

## Steps in order

1. Inspect the worktree and branch; preserve unrelated work; read issues 47 and 52.
2. Run `node tools/build.mjs`, then `npm test`; capture exact failures/flakes without retries or skips.
3. Isolate each failure; patch the root cause and add a regression test that fails before the fix.
4. Audit `shared/`, `web/client/`, `web/server/`, and `tools/` for unhandled errors, null access, malformed input, races, and leaked listeners/timers; prove candidates before editing.
5. Make only small, proven fixes; keep pure logic in shared/core modules and avoid unrelated cleanup.
6. Rebuild after source edits so card copies and outputs match `mods/` and `shared/`.
7. Run `npm test`, `npm run lint`, and `npm run typecheck`.
8. Run `herdr-app check mods/<changed-mod>/` for each changed mod.
9. Run `./sync.sh`, then `herdr-app status`; require `errors: []`.
10. If supported, run headless `herdr-qa` web smoke and native app smoke in isolated fixtures; preserve evidence and clean teardown.
11. For unsafe-to-fix findings, search open issues, open a duplicate-free issue with reproduction and expected/actual behavior plus file:line, and omit the sandbox-matrix line.
12. Review the final diff and summarize fixes and verification.

## Checks

- `node tools/build.mjs`
- `npm test`
- `npm run lint`
- `npm run typecheck`
- `herdr-app check mods/<mod>/` for every changed mod
- `./sync.sh`
- `herdr-app status` with `errors: []`
- Headless `herdr-qa` web smoke if available
- Native `herdr-qa` app smoke if available
- Clean QA teardown with no owned browser, sandbox, fixture, panel, workspace, or native space left behind

## Exit criteria

- Every failing test has a root-cause fix or exact evidence for its blocker.
- Every shipped fix has a regression test that fails without it.
- No skips or retries hide flakes.
- Repository and available live checks pass, or exact blockers are identified.
