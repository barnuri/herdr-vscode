# Web QA

Use an authenticated loopback copy of the checkout. It has its own settings, home and browser session. It cannot reach Herdr Core through `hc`. This is a test fixture, not an operating-system sandbox.

## Set up

| Step | Action | Check |
| --- | --- | --- |
| 1 | Run `node -p 'typeof WebSocket'`. | It prints `function`. |
| 2 | Run `command -v playwright-cli timeout trash`. | It prints 3 paths. |
| 3 | Run `node -e 'require.resolve("ws")'`. | It exits 0. If not, stop and record setup blocked. |
| 4 | Run `scripts/fixture-create.sh`. | It prints `OK fixture created` or `OK fixture exists` with `$QA_FIXTURE`. |
| 5 | Run `node scripts/web-sandbox.mjs start`. | It prints `OK sandbox http://127.0.0.1:PORT http=200`. The port is not 3333. |
| 6 | Run `node scripts/web-root.mjs both`. | It prints `OK web root both` with both fixture paths. |
| 7 | Run `scripts/web-do.sh open`. | It prints `OK session herdr-qa-…` and opens a visible browser at the sandbox URL. |
| 8 | Run `scripts/web-do.sh text '#sidebar-body' baseline`. | `evidence/baseline.txt` lists `one`, `two` and fixture files. |

Continue with **Run cases** in `SKILL.md`. Do not use `web-up.sh` as setup. It only checks the live service.

## Missing dependencies and recovery

| Condition | Action | Check |
| --- | --- | --- |
| Case needs Core terminals or agents: `web-ter-02` through `04`, `web-run-02`, `05`, `06`, `08` | Record `blocked` with note `isolated web server has no Herdr Core`. Do not run those steps. | `record` prints `OK ID blocked`. |
| Case needs Projects rows: `web-prj-01` through `04`, `06` through `08` | Record `blocked` with note `sandbox has no project entries`. Do not run those steps. | `record` prints `OK ID blocked`. |
| Case needs a Pending Repos audit: `web-pen-02`, `04`, `06` through `08` | Record `blocked` with note `sandbox has no fixture audit script`. Do not run those steps. | `record` prints `OK ID blocked`. |
| Action cannot find a selector | Run `scripts/web-shot.sh ID` once. | If the screenshot proves the expected control is absent, record `fail`. Otherwise record `blocked` with the helper error. |
| Browser stops answering | Follow **Resume** once. | If baseline still fails, record the remaining cases `blocked` and report. |
| An action would open an external URL, start an update, or act on a non-fixture repo or process | Omit the action and record `blocked` with the reason. | `record` prints `OK ID blocked`. |

The sandbox disables `hc`. The status bar can show `hc exited with code 1`; do not count that message as a product failure. Apply the case judge to the specified evidence.

`web-do.sh text` and `count` use CSS selectors. `click` and `fill` also accept Playwright selectors such as `:has-text()`. A screenshot command saves evidence but does not judge it.

## Resume

1. Run `scripts/web-do.sh close` if `$QA_OUT/web.json` exists. Check the named browser closes. If it fails, do not close unrelated browsers.
2. Run `node scripts/web-sandbox.mjs stop`. Check it prints `OK sandbox stopped`.
3. Run `scripts/fixture-reset.sh`. Check it prints `OK fixture reset`. If it refuses, stop and record the remaining cases `blocked`.
4. Follow **Set up**. Check the baseline before returning to `todo`.

## Clean up

1. Run `scripts/web-do.sh close` if `$QA_OUT/web.json` exists. Check it prints `OK session … closed`.
2. Run `node scripts/web-sandbox.mjs stop`. Check it prints `OK sandbox stopped` even if no sandbox was started.
3. Run `scripts/fixture-reset.sh --remove`. Check `test ! -e "$QA_FIXTURE"`. Keep `evidence/`, `results.jsonl` and the reports.
