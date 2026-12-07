# Native QA

Run in the user's running Herdr app. The run opens ONE space of its own (`qa-<id>`, on `$QA_FIXTURE/one`) and a fixture workspace. Drive only that space. Never select, type into or close another space, terminal or file.
`scripts/app-space.sh open` saves the active space, the layout theme, the user-scope files (below) and the Output log (`~/Library/Logs/herdr-vscode/herdr-vscode.log`) before it makes the space. It then replaces the Output log with `$QA_FIXTURE/output.log`. `scripts/app-space.sh close` restores them, compares the SHA-256 of every user-scope file with the saved one, and selects the saved space again. The Output log gets the saved lines back, followed by any line the app appended during the run.

## Set up

| Step | Action | Check |
| --- | --- | --- |
| 1 | Run `command -v timeout swiftc herdr-app osascript sips trash`. | It prints 6 paths. |
| 2 | Run `timeout 8 herdr-app ls`. | It returns JSON. It lists the user's spaces. Do not change them. |
| 3 | Run `scripts/fixture-create.sh`. | It prints `OK fixture created` or `OK fixture exists`. |
| 4 | Run `scripts/app-space.sh open`. | It prints the owned space ID and `$QA_FIXTURE/one`. |
| 5 | Run `scripts/app-do.sh layout.select --stack sidebar-views --child explorer`. | It prints `OK layout.select`. |
| 6 | Run `scripts/app-workspace.sh open`. | It saves `evidence/workspace-action.png`. This does not open a workspace. |
| 7 | Follow **Workspace actions** for `open`. | The last screenshot shows `qa (Workspace)`, `one` and `two`. In one-folder mode (`explorer.restoreWorkspace` off) it shows only the root `one`: see **One-folder mode** below. |

Continue with **Run cases** in `SKILL.md`. Never start, quit or restart Herdr. Never send input to a terminal the run did not create.

## User-scope files

The app has no setting or environment variable for another config folder, so the run guards the real files with `scripts/app-guard.sh`: `~/.config/herdr-vscode/settings.json`, `~/.config/herdr-vscode/settings-export.json`, `~/.config/herdr-app/settings.json`, `~/.config/herdr-app/keys.json`, the Projects config `~/.config/herdr/plugins/config/barnuri.project-manager/projects.json` and the Projects cache `~/.config/herdr/plugins/state/barnuri.project-manager/projects-cache.json`.

- `app-space.sh open` runs `app-guard.sh save run`. `close` runs `app-guard.sh restore run`: it copies back every changed file (a file the user did not have goes to the Trash), compares the SHA-256 of every file again and fails on a difference. A `FAIL` at close leaves the backup in `$QA_OUT/native/guard-run`: copy the files back by hand and compare them before you go on.
- A case that opens or writes one of these files runs `app-guard.sh save <case id>` in setup and `app-guard.sh restore <case id>` in cleanup: `app-key-02`, `app-set-05`, `app-set-06`, `app-set-08`, `app-set-10`, `app-prt-08`, `app-prj-01`, `app-prj-02`, `app-pen-01`, `app-pen-02`. A `FAIL` from the restore means record the case `blocked`.
- `app-space.sh open` and `close` run `app-guard.sh leaks`. It fails and names every guard a case saved and never restored (an interrupted node). Run `app-guard.sh restore TAG` for each, then retry.
- `app-guard.sh check <tag>` lists the files that changed since `save <tag>`.
- Never edit these files by hand during a run. A case that needs a setting changes it through the UI, then restores.

## Output log

The Output view reads `~/Library/Logs/herdr-vscode/herdr-vscode.log` and has no path setting. `fixture-create.sh` writes `$QA_FIXTURE/output.log` (80 lines dated `2000-01-01`, each with `qa-fixture-log`, even lines are Git channel lines). `app-space.sh open` installs it as that log, so the Output cases read no user line.

- Every Output case that reads the log runs `scripts/app-output-log.sh check` in its setup. `FAIL` means the log is not the fixture log: record `blocked` and do not open the Output tab. `OK` is the only blocked-or-not test: the check proves the log starts with the 80 fixture lines, so the user's own lines are never in it (they sit in the saved backup until `app-space.sh close`).
- Judge only the lines that carry `qa-fixture-log`. A line without that marker was appended by the app during the run (for example `ERROR [herdr-vscode-changes] ... cannot run git`, dated the day of the run). It is not a user line and it never blocks a case. Ignore it and keep judging the marker lines. Do not record `blocked` for it, and do not infer "user line" from a date.
- `scripts/app-output-log.sh summary` prints `OK fixture=80 appended=N`: the marker lines and the lines the app appended. Use it as evidence when the shot shows unmarked lines.
- Never select the **Web server** channel. It reads the real `~/Library/Logs/herdr-vscode-web.log`, which is not swapped.
- `scripts/app-output-log.sh lines` prints the log's line count, for before and after evidence.

## Ports listener

`fixture-create.sh` starts a listener for the Ports cases: a Node TCP server on `127.0.0.1` and a free port picked by the OS. Its pid and port are the lines `listener_pid=` and `listener_port=` in `$QA_FIXTURE/.herdr-qa-fixture`.

- `scripts/fixture-port.sh port` prints the port. `stop` and `start` stop and restart the listener (a restart picks a new port).
- `stop` kills only the pid in the marker, and only while its command line is still this fixture's listener. `fixture-reset.sh` runs it before it trashes the fixture, so step 4 of **Clean up** also stops the listener.
- Never start another listener, never type into a terminal to start one, and never kill a process by port.
- `app-prt-04` stops the listener and restarts it in its cleanup. If a case was interrupted, run `scripts/fixture-port.sh start` (it does nothing when the listener runs).

## Bottom panel height

The user's bottom panel can be as short as 103 px (`panel.height` in `~/.config/herdr-vscode/settings.json`, kept from the last drag). Then Ports shows one row and Problems shows only its first group row, so a case that reads either table sees no fixture port and no bad.json. This is the panel size, not a product bug: at 300 px and more both tables show their rows and the Problems group lists bad.json.

- `scripts/app-panel-size.sh grow [PX]` saves the height once, then resizes the bottom panel to PX (200 to 600, default 360). The Ports cases grow it to 520 px.
- `scripts/app-panel-size.sh restore` resizes back to the saved height. Every case that grows the panel restores it in its cleanup. After an interrupted run, run `restore` before `app-space.sh close`.

## Projects and Pending Repos sources

Both views scan the user's real folders by default (Projects: the globs in `projects.json`, Pending Repos: `~/code`). The `app-prj` and `app-pen` cases read only fixture data.

- `fixture-create.sh` makes `$QA_FIXTURE/pending-root/qa-pending`: a repo with one pushed commit and one unpushed commit (`↑1`), origin `$QA_FIXTURE/pending-remote.git`. It is the only repo under `pending-root`.
- The case setup runs `scripts/app-guard.sh save <case id>`, then `scripts/app-sources.sh install <case id>`. The script refuses when the guard is not saved. It writes `projects.json` with the one project `qa-fixture-one` (`$QA_FIXTURE/one`, no globs), the same one-project cache, and `pending.root` and `pending.auditScript` into `~/.config/herdr-vscode/settings.json` (other keys stay).
- Case cleanup runs `scripts/app-guard.sh restore <case id>`: it copies back every file byte for byte, compares the SHA-256 and fails on a difference. Then it refreshes the view again so the view shows the user's data. A `FAIL` from the restore means record the case `blocked` and follow **User-scope files**.
- The `app-prj` setup first switches the sidebar to Explorer, so an already-mounted Projects view does not keep the user's 73 projects in memory. If `app-prj-01.png` still lists other projects, record `blocked` and check the view instance first; the cause is not confirmed from code.
- Pending Repos opens from the palette (`Pending Repos: Open`), not from a layout child. No layout change is needed.

## Case flags

- `"needs": "sync"` (app-tsk-01): the running herdr-app has an older synced copy of `herdr-vscode-scripts` without `herdr-vscode-scripts.runTask`. The orchestrator syncs the mods (`./sync.sh`) and restarts nothing; the case reruns after the sync. Record `blocked` until then.
- Pending Repos needs its view open before `herdr-vscode-pending.refresh` exists (`place: none`: the mod loads only while the view shows). `app-do.sh` before `Pending Repos: Open` prints `unknown command`. The command id is right. The palette `Pending Repos: Refresh` works the same way: with the view closed it shows only a toast and no row. Open the view first, wait 6 s, and confirm `herdr-app status` lists `herdr-vscode-pending` under `overlays`.
- The view header reads `Scanning ~/code…` until the first scan has read the settings. Before commit f62aac8 a freshly opened view stayed on that text for about 75 s (the first scan was spawned inside `init` and stalled until the 60 s watchdog restarted it); since then the row shows 2-4 s after open. A header still stuck after 30 s means the scan never started (also seen after a mod reload: `herdr-app check` logs `a reload stranded script tasks`). It does not mean `pending.root` was ignored: `settings.json` holds the fixture root. Wait 30 s, shoot again, then record `blocked`. Closing and reopening the view did not clear it. Never restart the app.
- Pending Repos reads the settings on each scan: `herdr-vscode-pending.refresh` applies them. The Projects view has no refresh command: click its refresh icon (the case reads the pixels off the screenshot).
- A row for any other repo or project means the fixture source was not applied: record `blocked`, do not judge the view.

## Missing dependencies

| Condition | Action | Check |
| --- | --- | --- |
| A case requires a setting or a diagnostic not present in the fixture | Record `blocked` with the missing prerequisite. Do not change the user's settings outside a case's own setup and cleanup, or use another repo to force the condition. | `record` prints `OK ID blocked`. |

## Clicks

- `app-click.sh X Y` takes image pixels of the last `app-shot.sh` image (0 to its width and height). It refuses a negative or screen-sized point (`FAIL ... is outside the last screenshot`) before it focuses Herdr or sends input.
- The output line shows `screen` (global screen coordinates) and `image` (the pixels you passed), for example `OK click screen -1863,412 = image 42,276 in window -1920,34 1920x990`. A negative `screen` value is normal: the Herdr window can sit on a display left of the main one. The valid test is that the screen point lies inside the `in window` frame and the image point inside the image. A label drag that prints `screen -1776,633 -> -740,280` with that window frame did drag inside the window: do not record it as off-screen.
- The tool fails with a message and sends nothing when a point is outside the image or the window, when the label is not found in the last shot (`no text ... found`), or when the window moved or resized since the last `app-shot.sh` (`run app-shot.sh again`). Take a new shot and retry. If the label is not visible, record `blocked`.
- A drag that ends with no visible effect is a product result, not a tool failure, when the screenshot after the drag shows the pointer target inside the window and the `OK drag` line carries both points. Judge it by the case's expectation.

## Terminal input

Typed text reaches a terminal only when the terminal has focus. The user's saved panel can be 103 px high: a click 100 px below the Terminal tab is then outside the image and `app-click.sh` fails.

1. `scripts/app-panel-size.sh grow`, then `scripts/app-shot.sh NAME` (the label offsets read the new layout).
2. `scripts/app-click.sh label Terminal last`: select the Terminal tab of the QA space. Take a shot and check it shows the `qa-` space and a shell prompt.
3. `scripts/app-click.sh label Terminal last 300 150`: click the terminal body (300 px right, 150 px below the tab). The grown panel is at least 250 px high, so the point is inside the image.
4. `scripts/app-key.sh type 'TEXT'`, then take a shot and check TEXT shows after the prompt. That is the focus check. If it is missing, click the body once more, type again and shoot again. Still missing: record `blocked`.
5. `scripts/app-key.sh enter`, wait 1 s, take a shot, judge the output.
6. `scripts/app-panel-size.sh restore` in cleanup.

## One-folder mode

With `explorer.restoreWorkspace` off (the default), the Explorer shows the folder of the focused space. `app-space.sh open` creates the space in `$QA_FIXTURE/one`, so the Explorer root is `one` with no workspace open. In this mode **Open Workspace…** can open 0 folder panels (RC22). Do not record the case `blocked` for that alone:

1. Run `scripts/app-workspace.sh verify`. If it prints `OK no workspace file open` and the Explorer shows the root `one`, the setup is valid. Skip the **Workspace actions** open steps.
2. Run the case on the root `one`. A case that needs the second root `two` or the title `qa (Workspace)` needs a workspace: record it `blocked` with the screenshot of the failed **Open Workspace…**.
3. Clean-up needs no **Close Workspace**. Run `scripts/app-workspace.sh verify` and check `OK`.

## Workspace actions

Complete this procedure whenever a case calls `app-workspace.sh open` or `close`.

1. Open `$QA_OUT/evidence/workspace-action.png`. Check the Explorer header. Never accept the name `qa (Workspace)` as proof: every run's workspace has that name and an earlier run can leave one open with its fixture deleted. Run `scripts/app-workspace.sh verify`.
   - `OK`: the open workspace is this run's, or none is open. If the requested state is already present, finish the action.
   - `FAIL stale workspace open: PATH`: it is another run's workspace. Run the `close` steps (4 and 5) on it first, then `scripts/app-workspace.sh verify` again and check `OK`. Then do the requested action. If it still fails after one retry, record `blocked`.
   - Any other workspace in the Explorer header (not `qa (Workspace)`): stop.
2. For `open`, click **Open Workspace…**. If it is in the Explorer `…` menu, open the menu and take a new screenshot first. Check `timeout 12 osascript -l JavaScript scripts/app-panel.js count` prints `1`.
3. For `open`, run `timeout 12 osascript -l JavaScript scripts/app-panel.js choose "$QA_FIXTURE"`. Check it prints `OK chose`. Take a new screenshot and check the title and roots from setup step 7.
4. For `close`, open the Explorer `…` menu. Take a new screenshot and check it shows **Close Workspace** under the fixture title.
5. For `close`, click **Close Workspace**. Take a new screenshot and check for **No workspace open**. Then run `scripts/app-workspace.sh verify` and check `OK`.

Use `scripts/app-shot.sh NAME` for screenshots. Prefer `scripts/app-click.sh label TEXT [NTH|last] [DX DY]`, which finds text with OCR in the newest shot. Use `scripts/app-click.sh drag label FROM_TEXT TO_TEXT` for text-to-text drags. Use a coordinate only for a visible unnamed control that OCR cannot identify. Inspect the latest shot before that click. If a target is not visible, record `blocked`. Do not guess.

## Resume

1. Run `scripts/app-space.sh show`. Check the active space ID matches `$QA_OUT/native/space-id`.
2. Run `timeout 12 osascript -l JavaScript scripts/app-panel.js cancel`. Check it prints `OK no folder panel open`.
3. Take a screenshot. Check for a palette, menu, changed setting or pending editor operation left by the interrupted case.
4. Apply the interrupted case's cleanup only if the screenshot proves the cleanup is safe. If you cannot establish a clean fixture, record the remaining cases `blocked`.

A black screenshot or Accessibility failure is a blocked case, not a product failure. If none of the remaining cases can use the window, record all of them `blocked` and report.

## Clean up

1. Cancel the run's open folder panel, if any. Check `app-panel.js count` prints `0`.
2. Run `scripts/app-workspace.sh close` if a workspace is open. Follow **Workspace actions** and check the screenshot shows **No workspace open**. Then run `scripts/app-workspace.sh verify`. If **No workspace open** is not confirmed (an open workspace in the screenshot, or `verify` prints `FAIL`), record `clean-up failed: workspace still open: PATH` and report it. Do not continue silently.
3. Run `scripts/app-space.sh close`. Check it prints `OK space … closed, restored …, shown …`. It closes only the run's space, restores the changed settings files, the Output log and the layout theme, and selects the space that was active at `open`.
4. Run `scripts/fixture-reset.sh --remove`. Check `test ! -e "$QA_FIXTURE"`. It stops the fixture listener first.

If a clean-up line prints `FAIL`:

| Failure | Action |
| --- | --- |
| Step 1 or 2 | Take a screenshot. Press `scripts/app-key.sh escape` once and retry the step once. If it fails again, continue with step 3 and report the open panel or workspace. |
| Step 3, `space.close` or `still listed` | Do not close the space with another tool. Report the space ID from `$QA_OUT/native/space-id` as left open. Continue with step 4 only if the error shows the space is gone. |
| Step 3, `cannot restore` or `theme … expected` | The backup stays in `$QA_OUT/native/restore/`. Run `scripts/app-space.sh close` once more. If it fails again, report the backup path and the message. For a theme error, tell the user to pick the saved theme (`theme.json`) in the theme menu. |
| Step 4 refuses | Read the message. It refuses while the web session or the QA space is still recorded. Fix that step first, then retry. |

Report every clean-up line that still fails. Never delete `$QA_OUT/native/restore/` by hand.
