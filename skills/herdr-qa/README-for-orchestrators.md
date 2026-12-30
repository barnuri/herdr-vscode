# herdr-qa for orchestrators

Use this file to start a herdr-qa run as an orch node, read its output, and chain a recheck.

## Node prompt

Give the node this prompt. Replace `SURFACE` with `web` or `app`, `DEPTH` with `--tag smoke` or nothing (full), and `OUT` with an absolute folder in the node out dir. A haiku node can run it.

```text
Load the skill skills/herdr-qa/SKILL.md in /Users/barnu/sandbox/private/herdr-vscode and follow it exactly.
Surface: SURFACE. Depth: DEPTH. Model name for --by: <your model name>.
Start with: node scripts/qa.mjs start --surface SURFACE DEPTH --by '<your model name>' --out OUT
Run every case from `todo` until it prints 0 is not recorded. Record each case within 180 seconds of its first `show`.
Open every screenshot before you judge it. Record blocked, never pass, when the evidence is missing.
Do not pick a browser session name: `web-sandbox.mjs start` sets it (`herdr-qa-<12 hex>`, the only form `lib.sh` accepts).
Do not edit source files, do not fix bugs, do not restart herdr-app, do not stash, reset or checkout.
For app: drive only the run's own space. Never click another space, terminal or project.
Finish with `node scripts/qa.mjs report`, then the runbook Clean up. Report every clean-up line that prints FAIL.
Your last message: surface, depth, pass/fail/blocked counts, the absolute bugs.md path, and any clean-up failure.
```

Run web and app in separate nodes, one after the other. Two app runs at the same time share one Herdr window and break each other.

## Output files

All files are in `OUT`:

| File | Content |
| --- | --- |
| `session.json` | Surface, tag, case list, model name, recheck source |
| `results.jsonl` | One line per recorded case: `case_id`, `status`, `note`, `actual` (fail only), `evidence`, `at`, `elapsed_s`, `by` |
| `bugs.json` | Machine report: `checked_cases`, `passed_cases`, bugs with id, case, severity, evidence |
| `bugs.md` | Human report of the same bugs |
| `evidence/` | Text and PNG evidence named by case ID |
| `native/` | App only: `space-id.closed` and `restore.done.<epoch>` after a clean close. A `space-id` or `restore/` file left there means clean up did not finish |

Check `node scripts/qa.mjs report` in the node log prints `0 not recorded`. Check `OUT/native/restore/` is absent after an app run.

## Chain a recheck

After a fix lands, start a new node with this prompt. `OLD` is the earlier run's `bugs.json`.

```text
Load skills/herdr-qa/SKILL.md in /Users/barnu/sandbox/private/herdr-vscode and follow its Recheck section.
Run: node scripts/qa.mjs recheck OLD --by '<your model name>' --out NEW_OUT
Then run every case, report, and: node scripts/qa.mjs diff OLD NEW_OUT/bugs.json
Your last message: the fixed, still open, new and not rechecked counts and the new bugs.md path.
```

`recheck` runs only the cases of the old bugs. `diff` counts a bug as fixed only when every case of the bug passed in the new run. A case left blocked counts as not rechecked.

## Case counts

`node scripts/qa.mjs list` prints the counts per surface. `node scripts/qa.mjs areas --surface web` prints the area names for `--area`.
