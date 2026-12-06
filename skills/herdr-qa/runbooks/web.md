# Web QA

Use an authenticated loopback copy of the checkout. It has its own settings, home and browser session. It uses a stand-in `hc`, not Herdr Core. This is a test fixture, not an operating-system sandbox.

## Set up

| Step | Action | Check |
| --- | --- | --- |
| 1 | Run `node -p 'typeof WebSocket'`. | It prints `function`. |
| 2 | Run `command -v playwright-cli timeout trash`. | It prints 3 paths. |
| 3 | Run `node -e 'require.resolve("ws")'`. | It exits 0. If not, stop and record setup blocked. |
| 4 | Run `scripts/fixture-create.sh`. | It prints `OK fixture created` or `OK fixture exists` with `$QA_FIXTURE`. |
| 5 | Run `node scripts/web-sandbox.mjs start`. | It prints `OK sandbox http://127.0.0.1:PORT http=200`. The port is not 3333. |
| 6 | Run `node scripts/web-root.mjs both`. | It prints `OK web root both` with both fixture paths. |
| 7 | Run `scripts/web-do.sh open`, then `scripts/web-do.sh viewport 1280 800`. | It prints `OK session herdr-qa-…` and opens a visible browser at the sandbox URL. The viewport prints `OK viewport 1280 x 800`. |
| 8 | Run `scripts/web-do.sh text '#sidebar-body' baseline`. | `evidence/baseline.txt` lists `one`, `two` and fixture files. |

Continue with **Run cases** in `SKILL.md`. Do not use `web-up.sh` as setup. It only checks the live service.

## Missing dependencies and recovery

| Condition | Action | Check |
| --- | --- | --- |
| Action cannot find a selector | Run `scripts/web-shot.sh ID` once. | If the screenshot proves the expected control is absent, record `fail`. Otherwise record `blocked` with the helper error. |
| Browser stops answering | Follow **Resume** once. | If baseline still fails, record the remaining cases `blocked` and report. |
| An action would open an external URL, start an update, or act on a non-fixture repo or process | Omit the action and record `blocked` with the reason. | `record` prints `OK ID blocked`. |

The sandbox `hc` is `$QA_OUT/fixture/bin/hc`, a stand-in (`scripts/fake-hc.mjs`) with its own terminal list in `fixture/hc-state.json`. It starts empty. It never reaches Herdr Core or a real terminal.

For source-backed parity, export `QA_PARITY=1` and `QA_PARITY_PENDING_DEFAULT=1` before starting the sandbox. Seed the stand-in terminal state with `node scripts/fake-hc.mjs --qa seed`, then run the `parity` case at both `1280x800` and `390x844`. Use `node scripts/parity.mjs measure --area parity --width WIDTH` for live browser measurement. The sandbox URL must remain loopback-only and its port must not be `3333`; never substitute the live service or open the native app.

Keep the measured JSON as the record input. Run `node scripts/parity.mjs report --area parity --width WIDTH --output report --input evidence/parity-parity-WIDTH.json` to replay it without browser measurement. Test the diff path with one explicit threshold override, for example `node scripts/parity.mjs report --area parity --width 1280 --output regression --threshold 'activity.explorerButton.idle.widthPx=47' --input evidence/parity-parity-1280.json`; that command must exit 1 and the regression report must contain exactly one `fail` row. Use a distinct `--output` name so a diagnostic or regression report cannot overwrite the measured record. `web-run-02`, `05`, `06` and `08` seed one `qa-fixture` row with `node scripts/fake-hc.mjs --qa seed` and clear it in cleanup. `web-ter-02` to `04` use `#term-new` on the stand-in. Projects lists `one` and `two`. Pending Repos audits the fixture with `fixture/audit.py`. A run started with `QA_NO_AUDIT=1` has no audit script: set it before `node scripts/web-sandbox.mjs start`, then run `node scripts/qa.mjs start --surface web --area "Pending repos without audit" --by '<model name>'` (case web-pen-09). Its first setup line blocks the case in a run with an audit. Do not mix the two in one run. Apply the case judge to the specified evidence.

`web-do.sh text` and `count` use CSS selectors. `web-do.sh value SELECTOR NAME` saves the `.value` of an input or textarea (typed text is not in `innerText`). `click` and `fill` also accept Playwright selectors such as `:has-text()`. `web-do.sh hasclass SELECTOR CLASS` prints `= yes` or `= no` for the first match, and fails when no element matches. `web-do.sh viewport W H` resizes the window (200 to 4000 px). Phone cases use 390 x 844 and restore 1280 x 800 in cleanup. `web-shot.sh` only takes a screenshot, so it keeps the viewport the run set. A screenshot command saves evidence but does not judge it.

## Resume

1. Run `scripts/web-do.sh close` if `$QA_OUT/web.json` exists. Check the named browser closes. If it fails, do not close unrelated browsers.
2. Run `node scripts/web-sandbox.mjs stop`. Check it prints `OK sandbox stopped`.
3. Run `scripts/fixture-reset.sh`. Check it prints `OK fixture reset`. If it refuses, stop and record the remaining cases `blocked`.
4. Follow **Set up**. Check the baseline before returning to `todo`.

## Clean up

1. Run `scripts/web-do.sh close` if `$QA_OUT/web.json` exists. Check it prints `OK session … closed`.
2. Run `node scripts/web-sandbox.mjs stop`. Check it prints `OK sandbox stopped` even if no sandbox was started.
3. Run `scripts/fixture-reset.sh --remove`. Check `test ! -e "$QA_FIXTURE"`. Keep `evidence/`, `results.jsonl` and the reports.
