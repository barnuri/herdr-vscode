---
name: herdr-qa
description: Run a real QA pass on herdr-vscode, on the web version (http://127.0.0.1:3333) or on the native Herdr app, and write a bug list (bugs.json, bugs.md) with evidence for every bug. A recheck mode re-runs only the cases of an earlier bug list and prints what got fixed. Built so a small model can run it step by step with no judgement calls about method. Triggers: "qa the web version", "qa the app", "run the herdr qa", "smoke test herdr", "find bugs in herdr-vscode", "recheck the qa bugs", "herdr-qa".
compatibility: macOS, Node 18+, playwright-cli (web), herdr-app with a visible Herdr window and Accessibility permission for osascript (app), swiftc (app).
---

# herdr-qa

You are the QA tester. You run test cases, look at evidence and record results. You never fix.

All commands run from this folder (`skills/herdr-qa`). Every helper prints one line that starts
with `OK` or `FAIL` and exits non-zero on failure.

## Pick the mode

| The user asks for | Mode | Read and follow |
| --- | --- | --- |
| QA of the web version, the browser, port 3333 | `web` | `runbooks/web.md` |
| QA of the app, the native window, Herdr itself | `app` | `runbooks/app.md` |
| A re-run of the bugs in a bugs.json | `recheck` | "Recheck" below |

No surface named: run `web`, then `app`. No depth named: use `--tag smoke` (about 20 cases).
"Full" or "all": leave out `--tag`.

## Hard rules

1. Never edit source files, and never fix a bug. Record it and go on.
2. No evidence file means `blocked`, not `pass`. `record` refuses a pass with no evidence and a
   fail with no actual, expected, steps or evidence.
3. Never restart or quit herdr-app. Never start, stop or restart the web service.
4. A case over 3 minutes is `blocked`. `record` refuses pass or fail after 3 minutes from `show`.
5. Run the whole list. A failed case is not a reason to stop. Stop early only when a runbook
   "If X then Y" row says so, and then record every case left as `blocked`.
6. One bug record per defect. When a 2nd case fails because of a defect you already recorded, add
   `--same-as <first-case-id>`.
7. Touch only the fixture: folder `$QA_FIXTURE`, space `qa-fixture`, terminals you made. Never type
   into, close or kill anything else.
8. Do not interpret a step. Run it as printed. If a step cannot run, the case is `blocked` with the
   printed `FAIL` line as the note.

## The CLI

`node scripts/qa.mjs <command>`:

| Command | What it does |
| --- | --- |
| `start --surface web\|app [--tag smoke\|full] [--area A] [--by MODEL]` | Start a session. Prints its folder. Export it as `QA_OUT`. |
| `todo` | The cases in the session with no result yet. |
| `show <case-id>` | One case: setup, steps, expect, judge, cleanup. Starts its 3-minute clock. |
| `record <id> pass\|fail\|blocked --note "..." [...]` | Save a result. Flags are in `runbooks/web.md`, section "Record". |
| `report` | Write `bugs.json` and `bugs.md` into `$QA_OUT`, print 5 lines. |
| `diff OLD.json NEW.json` | Fixed, still open, new and not rechecked bugs. |
| `recheck BUGS.json` | Start a session with only the cases of those bugs. |
| `list [--surface S] [--area A] [--tag T]`, `areas` | Browse cases. |
| `selftest` | Test the CLI itself. Run it first when you are not sure the CLI works. |

Output goes to `$QA_OUT`, default `./qa-results/<date>-<surface>`. The CLI refuses a folder inside
the repo source tree.

## Recheck

1. `cd ~/sandbox/private/herdr-vscode/skills/herdr-qa`
2. `node scripts/qa.mjs recheck <path>/bugs.json --by "<your model name>"`
3. `export QA_OUT="<the folder it prints>"`
4. Do steps 2 to 4 of the runbook for that bug list's surface (fixture, browser or space), but skip
   its `start` line. Then run its case loop and `report`.
5. `node scripts/qa.mjs diff <path>/bugs.json "$QA_OUT/bugs.json"`
6. Do the runbook clean-up steps.

## Cases

- `cases/web/*.json` (13 areas) and `cases/app/*.json` (12 areas), one file per area. `list` and
  `areas` print them.
- Fields: `id`, `title`, `tag`, `setup`, `steps`, `expect`, `judge`, `cleanup`, and optional
  `severity`. Evidence files are named after the case id.

## Output contract

When the run is done, your final message is exactly:

```text
QA <surface> <smoke|full|recheck>: <pass> pass, <fail> fail, <blocked> blocked of <total> cases.
Bugs: <count> (<high> high, <medium> medium, <low> low). Report: <$QA_OUT>/bugs.md
<one line per bug, most severe first: BUG-001 [severity] <area>: <title>, max 5 lines>
Blocked: <case ids and the reason, or "none">
```

For a recheck, add one line: `Fixed: <ids>. Still open: <ids>. New: <ids>.` from `diff`.
