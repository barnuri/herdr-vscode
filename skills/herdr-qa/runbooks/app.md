# Native QA

Run in the user's running Herdr app. The run opens ONE space of its own (`qa-<id>`, on `$QA_FIXTURE/one`) and a fixture workspace. Drive only that space. Never select, type into or close another space, terminal or file.
`scripts/app-space.sh open` saves the active space, the layout theme and both settings files (`~/.config/herdr-vscode/settings.json`, `~/.config/herdr-app/settings.json`) before it makes the space. `scripts/app-space.sh close` restores them and selects the saved space again.

## Set up

| Step | Action | Check |
| --- | --- | --- |
| 1 | Run `command -v timeout swiftc herdr-app osascript sips trash`. | It prints 6 paths. |
| 2 | Run `timeout 8 herdr-app ls`. | It returns JSON. It lists the user's spaces. Do not change them. |
| 3 | Run `scripts/fixture-create.sh`. | It prints `OK fixture created` or `OK fixture exists`. |
| 4 | Run `scripts/app-space.sh open`. | It prints the owned space ID and `$QA_FIXTURE/one`. |
| 5 | Run `scripts/app-do.sh layout.select --stack sidebar-views --child explorer`. | It prints `OK layout.select`. |
| 6 | Run `scripts/app-workspace.sh open`. | It saves `evidence/workspace-action.png`. This does not open a workspace. |
| 7 | Follow **Workspace actions** for `open`. | The last screenshot shows `qa (Workspace)`, `one` and `two`. |

Continue with **Run cases** in `SKILL.md`. Never start, quit or restart Herdr. Never send input to a terminal the run did not create.

## Missing dependencies

| Condition | Action | Check |
| --- | --- | --- |
| `app-prt-03` or `app-prt-04` | Record `blocked`. These cases need a run-owned loopback listener with a reserved port. Do not start a listener on all interfaces or send Ctrl+C to an unverified terminal. | `record` prints `OK ID blocked`. |
| A case requires a setting or a diagnostic not present in the fixture | Record `blocked` with the missing prerequisite. Do not change the user's settings outside a case's own setup and cleanup, or use another repo to force the condition. | `record` prints `OK ID blocked`. |

## Workspace actions

Complete this procedure whenever a case calls `app-workspace.sh open` or `close`.

1. Open `$QA_OUT/evidence/workspace-action.png`. Check the Explorer header. If the requested state is already present, finish the action. Stop if it shows another workspace.
2. For `open`, click **Open Workspace…**. If it is in the Explorer `…` menu, open the menu and take a new screenshot first. Check `timeout 12 osascript -l JavaScript scripts/app-panel.js count` prints `1`.
3. For `open`, run `timeout 12 osascript -l JavaScript scripts/app-panel.js choose "$QA_FIXTURE"`. Check it prints `OK chose`. Take a new screenshot and check the title and roots from setup step 7.
4. For `close`, open the Explorer `…` menu. Take a new screenshot and check it shows **Close Workspace** under the fixture title.
5. For `close`, click **Close Workspace**. Take a new screenshot and check for **No workspace open**.

Use `scripts/app-shot.sh NAME` for screenshots. Use the pixels in the newest 1400-pixel-wide screenshot with `scripts/app-click.sh X Y`. When a case lists fixed coordinates, locate the named target in the latest screenshot before clicking. Apply the same rule to drag sources and destinations. If a target is not named or visible, record `blocked`. Do not guess.

## Resume

1. Run `scripts/app-space.sh show`. Check the active space ID matches `$QA_OUT/native/space-id`.
2. Run `timeout 12 osascript -l JavaScript scripts/app-panel.js cancel`. Check it prints `OK no folder panel open`.
3. Take a screenshot. Check for a palette, menu, changed setting or pending editor operation left by the interrupted case.
4. Apply the interrupted case's cleanup only if the screenshot proves the cleanup is safe. If you cannot establish a clean fixture, record the remaining cases `blocked`.

A black screenshot or Accessibility failure is a blocked case, not a product failure. If none of the remaining cases can use the window, record all of them `blocked` and report.

## Clean up

1. Cancel the run's open folder panel, if any. Check `app-panel.js count` prints `0`.
2. Run `scripts/app-workspace.sh close` if the fixture workspace is open. Follow **Workspace actions** and check the title.
3. Run `scripts/app-space.sh close`. Check it prints `OK space … closed, restored …, shown …`. It closes only the run's space, restores the changed settings files and the layout theme, and selects the space that was active at `open`.
4. Run `scripts/fixture-reset.sh --remove`. Check `test ! -e "$QA_FIXTURE"`.

If a clean-up line prints `FAIL`:

| Failure | Action |
| --- | --- |
| Step 1 or 2 | Take a screenshot. Press `scripts/app-key.sh escape` once and retry the step once. If it fails again, continue with step 3 and report the open panel or workspace. |
| Step 3, `space.close` or `still listed` | Do not close the space with another tool. Report the space ID from `$QA_OUT/native/space-id` as left open. Continue with step 4 only if the error shows the space is gone. |
| Step 3, `cannot restore` or `theme … expected` | The backup stays in `$QA_OUT/native/restore/`. Run `scripts/app-space.sh close` once more. If it fails again, report the backup path and the message. For a theme error, tell the user to pick the saved theme (`theme.json`) in the theme menu. |
| Step 4 refuses | Read the message. It refuses while the web session or the QA space is still recorded. Fix that step first, then retry. |

Report every clean-up line that still fails. Never delete `$QA_OUT/native/restore/` by hand.
