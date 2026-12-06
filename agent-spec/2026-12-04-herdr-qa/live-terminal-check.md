# T5 live terminal check

## Verdict: blocked

The isolated web server at `http://127.0.0.1:3397` loaded successfully (HTTP 200), but the terminal panel could not be exercised after creating a terminal. Playwright session `T5` created exactly one terminal, `t29m`. Selecting **New Terminal in the context repo** immediately collapsed the panel. Reopening it threw twice from the panel renderer:

```text
TypeError: Cannot set properties of null (setting 'hidden')
    at renderPanel (http://127.0.0.1:3397/views/panel.js:36:18)
    at async renderPanel (http://127.0.0.1:3397/shell.js:485:18)
    at async Promise.all (index 1)
    at async render (http://127.0.0.1:3397/shell.js:578:3)
```

`web/client/views/panel.js:35-36` dereferences `document.querySelector("#panel .panel-actions")` without checking it. After the New Terminal action, that selector returned no node, so `renderPanel` stopped before restoring the terminal UI. No command could be entered, and the required echo, completion, history, interrupt, alternate-screen, resize, mobile-key, and PNG-upload checks were not reachable. No product source was changed by this QA node.

## Evidence

- Browser: Playwright `T5`, page title `herdr-vscode web`, URL `http://127.0.0.1:3397/`.
- Server: `curl http://127.0.0.1:3397` returned `200`; server then exited `143 (SIGTERM)` during cleanup.
- New terminal: `hc ls --json` showed newly-created `t29m` with agent `zsh`, cwd `/Users/barnu/sandbox/private/herdr-vscode` and `state: live`. Pre-existing `t1qh`, `t28y`, `t29b`, and `t29k` were not interacted with.
- Console evidence: two identical `TypeError` entries at `views/panel.js:36` and `shell.js:485`.
- Screenshots: none could be saved after the failure because the Playwright CLI screenshot invocation used an invalid target; this report quotes the captured DOM snapshot and console output instead. The panel was absent from the post-failure snapshot, while the rest of the web shell and status bar remained rendered.

## Cleanup

- Playwright session `T5` was closed.
- `t29m` was killed with `hc kill t29m`, then removed with `hc rm t29m`.
- Final `hc ls --json` contained only the four pre-existing terminals listed above; `t29m` was absent.
- Server PID 51948 on port 3397 was terminated. The shell result reported exit 143 (SIGTERM).
- `git status --short` showed only unrelated pre-existing/unowned changes under `skills/herdr-qa/`; this task changed only this report.
