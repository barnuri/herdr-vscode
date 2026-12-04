# Upstream watch

Tracks which herdr-app and herdr-core (`hc`) features herdr-vscode uses. After each Herdr update:

1. Run `node tools/upstream-check.mjs`. It prints the changelog sections newer than `docs/upstream.json`.
2. For each new mod-facing feature, update the table below (Adopted, Planned or Skipped, with a reason).
3. Run `node tools/upstream-check.mjs --accept` and commit `docs/` with the changes the review led to.

`git log -- docs/` is the review history.

## Feature status (reviewed against herdr-app 0.1.20, hc 0.1.23)

| Since | Feature | Status | Note |
| --- | --- | --- | --- |
| 0.1.20 | Full-screen tab and key bar height fix | Adopted | App fix. No mod change needed. |
| 0.1.19 / 0.1.20 | WSL machines and worktree fixes | Skipped | Windows-only host support. Herdr runs terminals, agents, and file operations in the selected distro. No mod integration or macOS validation applies. |
| 0.1.19 | Layout `options` and `layoutOptions()` | Skipped | Option-owned visibility and size fields override saved changes and reject runtime toggles and resizes. Keep the sidebar, panel, and zen controls in the activity and panel mods, which use `layout.toggle` and `layout.set` with `shared/layout-core.js` helpers. |
| 0.1.19 | Pane appearance and bare Files/Changes embeds | Skipped | The layout keeps its custom pane header and terminal padding. No mod needs program-colored pane frames, rounded pane corners, or Herdr's bare Files and Changes views. |
| 0.1.19 | `terminalRows(terminal, from, count)` | Planned | Reads up to 128 rows on demand from an attached view. Polling the latest rows could prototype quick fixes (TM-16). It does not provide output events or command marks (TM-11). |
| 0.1.19 | Exact ranges in `terminal.select` (`at`, `to`, `mode`) | Planned | The panel starts selection at the cursor and extends it by direction today. It does not pass `to` or `mode`. Exact ranges could support row-based selection. Selecting to a previous command still needs command marks. |
| 0.1.19 | Live terminal selection in `focused()` and `terminals()` | Adopted | `mods/herdr-vscode-panel/main.js` reads the focused or targeted terminal's selection before extending it. Copy and clear uses the focused selection. |
| 0.1.19 | `terminal.send_key` | Adopted | Clear Terminal in `mods/herdr-vscode-panel/main.js` sends `keys: "ctrl+l"` to the attached terminal using the app command. |
| 0.1.19 | `AgentInfo.since` | Adopted | `mods/herdr-vscode-running/main.js` shows status age using `formatStatusAge` in `shared/running-web-core.js`. Missing timestamps leave the age blank. |
| 0.1.19 | `TabInfo.changed_at` | Planned | Could show when a tab last changed state. No mod reads it yet. |
| 0.1.19 | Live agent tab program names (#1447) | Adopted | App fix. `mods/herdr-vscode-tabs/main.js` reads `pane.program` live to distinguish program and shell panes. |
| hc 0.1.23 | CLI commands and flags used by the mods | Adopted | Verified `run --bg --json --keep --no-parent --outlive-parent --cwd --label --on --name`, `ls --label`, `get`, `send`, `keys`, `read --lines`, `wait`, and `events`. `send` pastes, presses Enter, and waits for an unfinished draft (`draft_wait`). |
| 0.1.18 | `"palette"` entries in `mod.json` | Adopted | Quick Open, Find in Files, Open Settings, Source Control view (Tree/List), Git History, Pending Repos refresh, CI / CD; entries in titlebar, changes, pending, updates and ci mod.json
| 0.1.18 | `pickFiles` | Planned | Add Folder / Open Workspace may use it where a file is needed |
| 0.1.18 | Text view `on_selection_change` | Skipped | Titlebar's Run Selected Text requests the current Files editor selection on demand. `mods/herdr-vscode-files/preview.js` reads the range via `shared/terminal-core.js` and sends the selected text. No text-view selection callback is wired. |
| 0.1.18 | Editor soft wrap and tab width | Adopted | Soft wrap is `soft_wrap: codeWrap()` in `files/preview.js:627`; native `tab_size` exists in `gpui-kit.d.ts:21615` and `EditorState.set_tab_size()` at :21584, but the Files editor does not set it, so `editor.tabSize` remains used only by preview/diff tab expansion (`shared/ui.js:36`, `preview.js:346`). |
| 0.1.18 | Markdown colors, `blur()`, click line and column (#1237, from barnuri) | Planned | Native Markdown syntax colors and `blur()` are available. Rendered Markdown uses selectable text and `on_link_click` in `mods/herdr-vscode-files/preview.js`. Line and column link coordinates still need wiring. |
| 0.1.18 | `agent.select` | Skipped | No agent list in herdr-vscode |
| 0.1.17 | `link_handlers` / `handleLink` | Planned | The app handler parses terminal `:line:column` and file/URL targets in native click handling (`AGENTS.md:988-1005`); `shared/links.js:108-125` duplicates Markdown/local-file parsing and `links.js:51-57` verifies plain-text paths, so adoption could replace custom link resolution and gain native line/column coordinates, but it needs a standalone `link.js` plus `mod.json` rule and a local-file handler (`AGENTS.md:974-1005`). |
| 0.1.16 | `drag_paths` (drag files into a terminal) | Adopted | Explorer and Files tree rows call it in `mods/herdr-vscode-workspace/explorer.js` and `mods/herdr-vscode-files/tree.js`. |
| 0.1.16 | `setBadge` (Dock badge) | Planned | Count of running terminals or CI failures |
| 0.1.16 | `terminal.select`, `terminal.adjust_selection` | Adopted | `shared/terminal-core.js` starts at the cursor when needed and extends the selection for the panel's keyboard commands. Exact `to` and `mode` arguments are tracked in the 0.1.19 row above. |
| 0.1.16 | `on_pinch` | Skipped | No zoomable view |
| 0.1.16 | Window title setter | Skipped | The titlebar mod only reads and renders workspace/tab labels and never changes the OS title (`main.js:140-174`); `setWindowTitle()` exists (`herdr.d.ts:322`, `AGENTS.md:1268-1270`), but Herdr's title content is already one label and no workspace/active-tab title change requirement is implemented. |
| 0.1.16 | `checking()` guard | Adopted | 18 mods |
| 0.1.15 | `exec` `timeout` option | Adopted | `actions.js`, `log.js` |
| 0.1.15 | `ScrollHandle.scroll_to_item` | Adopted | 1 mod |
| 0.1.15 | `knownAgents()` | Skipped | Not an agent launcher |
| hc 0.1.22 | `hc events` (filter by terminal, parent, label) | Planned | Running mod polls `hc ls`. Measure first |
| hc 0.1.22 | `hc schema`, `hc connect` | Skipped | No use found |
