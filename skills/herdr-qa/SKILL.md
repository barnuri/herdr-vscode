---
name: herdr-qa
description: Run evidence-based QA on the Herdr VS Code mods in an isolated browser, or in one run-owned space of the user's running Herdr app. Record bugs and recheck them. Triggers include "qa the web version", "qa the app", "smoke test herdr", "recheck the qa bugs", and "herdr-qa".
compatibility: macOS, Node 22.4+, Git, GNU timeout, trash, installed repository dependencies; playwright-cli and Chromium for web; running Herdr and Accessibility permission for native.
---

# Herdr QA

Run cases and record results. Do not fix product bugs or edit source files during a QA run.

| Request | Runbook |
| --- | --- |
| Web, browser, port 3333 | [Web](runbooks/web.md). Test a local copy, not the service on port 3333. |
| Native, app, Herdr window | [Native](runbooks/app.md). Drive only the run's own space. |
| Recheck an earlier `bugs.json` | Use **Recheck** below. |

If no surface is named, run web first, then native. Use smoke by default. Full runs include smoke cases.

## Start

1. Change to `skills/herdr-qa` in the checkout. Check `pwd` ends in `/skills/herdr-qa`.
2. Run `node scripts/qa.mjs selftest`. Check `44/44` and zero failed Node tests.
3. Run `node scripts/qa.mjs start --surface web --tag smoke --by '<model name>'`. Check `OK session web at` and the case count. Replace `web` with `app` for native. Omit `--tag smoke` for all cases. Add `--area NAME` to run one area only (`node scripts/qa.mjs areas --surface web` prints the names).
4. Export `QA_OUT` as the absolute path after `at` on the first output line. Check `test -f "$QA_OUT/session.json"`.
5. Export `QA_FIXTURE="$QA_OUT/fixture"`. Check `printf '%s\n' "$QA_FIXTURE"` ends in `/fixture` and starts with `QA_OUT`.
6. Follow the surface runbook from **Set up**.

Use one writer per run. Do not rely on the CLI's latest-session pointer when multiple runs exist.
Use `--out PATH` for a new output directory outside the source tree. The default is `~/.cache/herdr-qa/runs/`.

## Run cases

1. Run `node scripts/qa.mjs todo`. Use the first listed ID. Stop the loop when it prints `0 of N cases not recorded`.
2. Run `node scripts/qa.mjs show ID`. Check the printed ID. The first `show` of an ID starts its 180-second clock. A later `show` prints the seconds left or that the clock expired. It does not reset the clock.
3. Check the runbook's blocked conditions for this ID before running any commands. If one applies, record `blocked` and skip to the next ID.
4. Run each `setup` line in order. Check the `OK` line after each helper. Follow prose lines as instructions, not shell commands.
5. Prefer label-based input from the newest screenshot. `app-click.sh label TEXT [NTH|last] [DX DY]` clicks OCR text. `app-click.sh drag label FROM_TEXT TO_TEXT` drags between OCR text targets.
6. Run each `steps` line in order. Check each helper result and open the saved evidence, not just its preview.
7. Apply `judge` to the evidence. Use `blocked` for missing prerequisites, missing evidence or the time limit. Use `fail` only when evidence shows an unmet expectation. Compare visible text case-insensitively: views upper-case titles with CSS.

Record the result with one of these commands. Substitute the actual case ID and file name. Add all relevant files after `--evidence`. Repeat the flag or list several files after it: `--evidence evidence/ID.txt evidence/ID.png`.

```sh
node scripts/qa.mjs record ID pass --note 'what the evidence shows' --evidence evidence/ID.txt
node scripts/qa.mjs record ID fail --note 'what the evidence shows' --actual 'observed result' --evidence evidence/ID.png
node scripts/qa.mjs record ID blocked --note 'specific missing prerequisite, evidence or time limit'
```

For `web-parity-01`, run only against an active loopback sandbox started with `QA_PARITY=1` and `QA_PARITY_PENDING_DEFAULT=1`; never use port 3333, the live web service, screenshots, or native actions. Measure at `1280x800` and `390x844`, preserve both `evidence/parity-parity-WIDTH.json` files, and record the case pass with those files as evidence. Replay either file with `node scripts/parity.mjs report --area parity --width WIDTH --output report --input evidence/parity-parity-WIDTH.json`. Verify regression detection once by adding a single `--threshold KEY=NUMBER` override and a separate `--output regression`; the command must exit 1 and report exactly one `fail` row. Then run `node scripts/qa.mjs report` and `node scripts/qa.mjs diff OLD NEW` when comparing a prior QA bug report.

Check `OK ID STATUS`. Add `--same-as FIRST_ID` only for the same demonstrated defect. The first ID must be a primary failure in this run.

Run the case's `cleanup` lines in order. Check each result. Do not continue from a dirty fixture if cleanup fails. Use the runbook recovery procedure.

If the runbook cannot set up safely, record each ID from `todo` as `blocked` with the reason. Do not run its case steps.

## Resume

1. Export the existing run's `QA_OUT` and `QA_FIXTURE` as in **Start**. Check `session.json` exists. Do not run `start`.
2. Follow the surface runbook's **Resume** instructions. The last recorded case may not have completed cleanup.
3. Run `todo`. Start the first unrecorded case from its setup. Do not record a case twice.

## Recheck

1. Run `node scripts/qa.mjs recheck /absolute/old/bugs.json --by '<model name>'`. Check `OK session` and the recheck case count. A merged bugs file has no top-level `surface`: add `--surface web|app` to keep only that surface's bugs. `diff` then ignores the other surface's old bugs.
2. Export the new `QA_OUT` and `QA_FIXTURE` as in **Start**. Check the new `session.json` exists.
3. Follow **Set up** in the runbook for the surface printed by `recheck`. Do not run `start`.
4. Follow **Run cases**. Check `todo` lists zero cases.
5. Run `node scripts/qa.mjs report`. Check it prints both report paths.
6. Run `node scripts/qa.mjs diff /absolute/old/bugs.json "$QA_OUT/bugs.json"`. Check fixed, still open, new and not rechecked counts.
   A bug in the old file with `status` `blocked_api`, `accepted` or `fixed_unit_tested` and a `status_reason` is listed only under `accepted (not counted)`, never as still open or not rechecked, even when its case fails.
   A bug in the new file with a new fingerprint on a case of such an old bug is also listed under `accepted (not counted)` with the note `same case as <old id>`, not under `new`.
7. Follow the surface runbook's **Clean up**. Keep the run output.

Slices: `recheck OLD --cases id1,id2` runs only those cases (an unknown or unlisted id is refused). Run one slice at a time, report each,
then `diff OLD NEW1 NEW2 ...` merges them: a later file overrides an earlier record of the same case.

If `recheck` refuses a retired case ID, keep the old report intact. Start a new run on the same surface and record the replacement case if one exists. Do not call the old defect fixed from that result alone.

## Report

Run `node scripts/qa.mjs report`. Check that `bugs.md` and `bugs.json` exist. Follow **Clean up** in the surface runbook.

Report the surface, depth, counts, and absolute `bugs.md` path. List up to 5 bugs in report order.
State any blocked or unrecorded cases. For a recheck, include the four classifications from `diff`.
