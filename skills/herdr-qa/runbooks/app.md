# Runbook: app QA

Test the native Herdr app (GPUI, no DOM). You see it only through screenshots and drive it only
through the helpers below. Run every command from the skill folder `skills/herdr-qa`. Each helper
prints one line that starts with `OK` or `FAIL`.

## Input method (proven)

- See: `scripts/app-shot.sh NAME` writes `$QA_OUT/evidence/NAME.png`, scaled to 1400 px wide.
  Read X Y off that image. They are the X Y that `app-click.sh` takes.
- Click: `scripts/app-click.sh X Y`, `app-click.sh double X Y`, `right X Y`, `move X Y`,
  `drag X1 Y1 X2 Y2`, `scroll X Y LINES`.
- Keys: `scripts/app-key.sh f1`, `app-key.sh cmd-p`, `app-key.sh escape`, `app-key.sh type 'text'`.
- Commands: `scripts/app-do.sh <command> [--arg value]` runs one `herdr-app do` command. Prefer it
  over clicks, for example `scripts/app-do.sh layout.select --stack sidebar-views --child scm`.
- Folder panels: `osascript -l JavaScript scripts/app-panel.js count|cancel|choose PATH`.

## Fixture

All app cases work in a disposable fixture, never in real work files:

- Folder `$QA_FIXTURE` (default `$TMPDIR/herdr-qa-fixture`) with git repos `one` and `two` and
  `qa.code-workspace`. `fixture-create.sh` makes it and saves a copy of
  `~/.config/herdr-vscode/settings.json`. `fixture-reset.sh` restores that copy.
- Herdr space `qa-fixture` (its terminal starts in `$QA_FIXTURE/one`). `app-space.sh` makes, shows
  and closes only this space. Type only in this space's terminal.
- Explorer workspace `qa (Workspace)` with roots one and two (`app-workspace.sh open|close`).

## Steps

1. Go to the skill folder and make the fixture:
   ```sh
   cd ~/sandbox/private/herdr-vscode/skills/herdr-qa
   scripts/fixture-create.sh
   export QA_FIXTURE="${TMPDIR%/}/herdr-qa-fixture"
   ```
2. Start the session and export the folder it prints:
   ```sh
   node scripts/qa.mjs start --surface app --tag smoke --by "<your model name>"
   export QA_OUT="<the folder after 'OK session app at'>"
   ```
3. Open the fixture space and the fixture workspace, then take a first shot:
   ```sh
   scripts/app-space.sh open
   scripts/app-workspace.sh open
   scripts/app-shot.sh start
   ```
   Check `evidence/start.png`: the Explorer title reads `qa (Workspace)`.
4. Print the cases left to run:
   ```sh
   node scripts/qa.mjs todo
   ```
5. For each case id in the list, in order:
   1. `node scripts/qa.mjs show <case-id>`. This starts the 3-minute clock for the case.
   2. Run each `setup` line, then each `steps` line, exactly as printed. A line that starts with
      "Read ... X Y off" asks you to open that screenshot, find the item and use its X Y.
   3. Look at the evidence files (`$QA_OUT/evidence/<case-id>.png` or `.txt`). Compare them with
      `expect` and apply the `judge` rule.
   4. Record the result: the "Record" section of `runbooks/web.md` has the exact commands.
   5. Run each `cleanup` line.
6. Repeat step 4 until `todo` prints `0 of N cases not recorded`.
7. Write the report:
   ```sh
   node scripts/qa.mjs report
   ```
8. Clean up, in this order:
   ```sh
   osascript -l JavaScript scripts/app-panel.js cancel
   scripts/app-workspace.sh close
   scripts/app-space.sh close
   scripts/fixture-reset.sh --remove
   ```

## If X then Y

| If | Then |
| --- | --- |
| A helper prints `FAIL Herdr is not running` | Record every case left `blocked` with note `herdr-app not running`, run `report`, stop. Never start or restart herdr-app. |
| `app-shot.sh` prints `FAIL herdr-app shot failed` or `no screenshot` (window not found) | Run `scripts/app-space.sh show`, wait 2 s, take the shot again. Still failing: record the case `blocked`. |
| `app-shot.sh` prints `FAIL screenshot black` | The screen is locked or asleep. Wait 30 s, take it again. Still black: record every case left `blocked` with note `screen black`. |
| The shot shows a palette, menu or dialog left over (session stuck) | Run `scripts/app-key.sh escape` twice and `osascript -l JavaScript scripts/app-panel.js cancel`, then run the case again from its `setup`. |
| The shot shows another space, not the fixture (terminal not in `herdr-qa-fixture/one`) | Run `scripts/app-space.sh show` before you click or type anything. |
| The Explorer shows a real repo, not `qa (Workspace)` | Run `scripts/app-workspace.sh open`. |
| `app-key.sh` prints `FAIL keystroke failed` | Accessibility permission is missing. Record every key case `blocked` with that note. |
| An `app-do.sh` command prints `FAIL ... unknown command` | That is a finding: record the case `fail` with the printed line as `--actual` and save it with `> "$QA_OUT/evidence/<id>.txt"`. |
| A case runs over 3 minutes | `record` refuses pass and fail. Record it `blocked` with the reason. |

## Do not

- Do not type into, close or kill any terminal or space other than `qa-fixture`.
- Do not click actions in Running, Projects or Pending Repos rows. They act on real work.
- Do not run `herdr-app` quit or restart (`app-do.sh` refuses them).
- Do not edit any file in the repo, and do not fix bugs.
