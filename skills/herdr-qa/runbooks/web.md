# Runbook: web QA

Test the web version at http://127.0.0.1:3333 in one visible playwright-cli browser.
Run every command from the skill folder `skills/herdr-qa`. Each helper prints one line that
starts with `OK` or `FAIL`.

## Steps

1. Go to the skill folder and check the service:
   ```sh
   cd ~/sandbox/private/herdr-vscode/skills/herdr-qa
   scripts/web-up.sh
   ```
2. Make the disposable fixture and point the web root at it:
   ```sh
   scripts/fixture-create.sh
   node scripts/web-root.mjs both
   ```
3. Start the session. Use `--tag smoke` for a smoke run, no `--tag` for the full run. Then export
   the folder it prints (the case steps use `$QA_OUT` and `$QA_FIXTURE`):
   ```sh
   node scripts/qa.mjs start --surface web --tag smoke --by "<your model name>"
   export QA_OUT="<the folder after 'OK session web at'>"
   export QA_FIXTURE="${TMPDIR%/}/herdr-qa-fixture"
   ```
4. Open the browser:
   ```sh
   scripts/web-do.sh open
   scripts/web-do.sh reload
   ```
5. Print the cases left to run:
   ```sh
   node scripts/qa.mjs todo
   ```
6. For each case id in the list, in order:
   1. `node scripts/qa.mjs show <case-id>`. This starts the 3-minute clock for the case.
   2. Run each `setup` line, then each `steps` line, exactly as printed.
   3. Read the evidence files the steps wrote (`$QA_OUT/evidence/<case-id>.txt` or `.png`).
      Compare them with `expect` and apply the `judge` rule.
   4. Record the result (see "Record" below).
   5. Run each `cleanup` line.
7. Repeat step 5 until `todo` prints `0 of N cases not recorded`.
8. Write the report:
   ```sh
   node scripts/qa.mjs report
   ```
9. Clean up:
   ```sh
   node scripts/web-root.mjs clear
   scripts/web-do.sh close
   scripts/fixture-reset.sh --remove
   ```

## Record

- Pass: `node scripts/qa.mjs record <id> pass --note "<what you saw>" --evidence evidence/<id>.txt`
- Fail:
  ```sh
  node scripts/qa.mjs record <id> fail --note "<one line>" \
    --actual "<what happened>" --expected "<expect text>" \
    --steps "<step 1> | <step 2>" --evidence evidence/<id>.png
  ```
  Add `--same-as <other-id>` when the defect is the same one you already recorded for another case.
- Blocked: `node scripts/qa.mjs record <id> blocked --note "<reason>"`

## If X then Y

| If | Then |
| --- | --- |
| `web-up.sh` prints `FAIL web service down` | Wait 60 s and run it again (the updater restarts the server). Still down: record every case `blocked` with note `web service down` and run `report`. Never start, install or restart the service yourself. |
| A `web-do.sh` line prints `FAIL ... timeout` or the browser stops answering (session stuck) | Run `scripts/web-do.sh close`, then `scripts/web-do.sh open`, then run the case again from its `setup`. Stuck twice in one case: record it `blocked`. |
| A selector is not found (`FAIL click ... not found`) | Take `scripts/web-shot.sh <id>`. If the element is truly missing, the case fails: record `fail` with the screenshot. |
| `web-shot.sh` prints `FAIL screenshot too small` or the image is black | Run `scripts/web-do.sh reload`, take it again. Still bad: record `blocked`. |
| The Explorer shows real repos instead of `one` and `two` | Run `node scripts/web-root.mjs both`, then `scripts/web-do.sh reload`. |
| A case runs over 3 minutes | `record` refuses pass and fail. Record it `blocked` with the reason. |
| A step asks you to read X Y or a value | Read it from the evidence file the step before wrote. Never guess. |

## Do not

- Do not type into, close or kill a terminal you did not make with `#term-new`.
- Do not click actions in Running, Projects or Pending Repos rows. They act on real work.
- Do not edit any file in the repo, and do not fix bugs.
