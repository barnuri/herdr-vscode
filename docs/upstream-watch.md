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
| 0.1.19 | `terminalRows(terminal, from, count)` | Adopted | `mods/herdr-vscode-panel/main.js:969,991` reads rows on demand (up to 128 per call) for Find in terminal, using `shared/terminal-find-core.js`. It does not provide output events or command marks, so quick fixes (TM-16) and shell integration marks (TM-11) stay blocked on #1597. |
| 0.1.19 | Exact ranges in `terminal.select` (`at`, `to`, `mode`) | Adopted | Find in terminal selects a match with `at: match.start, to: match.end, mode: "cell"` (`shared/terminal-find-core.js:152`). The keyboard selection commands still start at the cursor and extend by direction (`shared/terminal-core.js:233`). Selecting to a previous command needs command marks. |
| 0.1.19 | Live terminal selection in `focused()` and `terminals()` | Adopted | `mods/herdr-vscode-panel/main.js` reads the focused or targeted terminal's selection before extending it. Copy and clear uses the focused selection. |
| 0.1.19 | `terminal.send_key` | Adopted | Clear Terminal in `mods/herdr-vscode-panel/main.js` sends `keys: "ctrl+l"` to the attached terminal using the app command. |
| 0.1.19 | `AgentInfo.since` | Adopted | `mods/herdr-vscode-running/main.js` shows status age using `formatStatusAge` in `shared/running-web-core.js`. Missing timestamps leave the age blank. |
| 0.1.19 | `TabInfo.changed_at` | Adopted | `mods/herdr-vscode-tabs/main.js:853` passes it to the tab tooltip (`tabTooltip`). |
| 0.1.19 | Live agent tab program names (#1447) | Adopted | App fix. `mods/herdr-vscode-tabs/main.js` reads `pane.program` live to distinguish program and shell panes. |
| hc 0.1.23 | CLI commands and flags used by the mods | Adopted | Verified `run --bg --json --keep --no-parent --outlive-parent --cwd --label --on --name`, `ls --label`, `get`, `send`, `keys`, `read --lines`, `wait`, and `events`. `send` pastes, presses Enter, and waits for an unfinished draft (`draft_wait`). |
| 0.1.18 | `"palette"` entries in `mod.json` | Adopted | 13 of 19 mods declare palette entries: activity, browser, changes, ci, files, panel, pending, scripts, status, tabs, titlebar, updates, workspace. `files` declares most of them. |
| 0.1.18 | `pickFiles` | Adopted | File: Open File… in `mods/herdr-vscode-files/link.js:9` (multiple selection, opens each file in a kept tab). Add Folder / Open Workspace use `pickFolder` (`mods/herdr-vscode-workspace/main.js:559`). |
| 0.1.18 | Text view `on_selection_change` | Skipped | Titlebar's Run Selected Text requests the current Files editor selection on demand. `mods/herdr-vscode-files/preview.js` reads the range via `shared/terminal-core.js` and sends the selected text. No text-view selection callback is wired. |
| 0.1.18 | Editor soft wrap and tab width | Adopted | Soft wrap is `soft_wrap: codeWrap(context)` in `mods/herdr-vscode-files/preview.js:1177`. Tab width: `editorIndentOptions()` passes `tab_size` and `hard_tabs` to the editor (`mods/herdr-vscode-files/editor-mode.js:73`), and `editor.set_tab_size()` applies a change to an open editor (`editor-mode.js:146`). The size comes from the detected indentation or the `editor.tabSize` setting. Preview and diff tab expansion use `editor.tabSize` too (`shared/ui.js:41`). |
| 0.1.18 | Markdown colors, `blur()`, click line and column (#1237, from barnuri) | Planned | Native Markdown syntax colors and `blur()` are available. Rendered Markdown uses selectable text and `on_link_click` in `mods/herdr-vscode-files/preview.js`. Line and column link coordinates still need wiring. |
| 0.1.18 | `agent.select` | Skipped | No mod calls it. The Running view sets the navigation order with `setAgentOrder()` (`mods/herdr-vscode-running/main.js:161`), so Herdr's `agent.next`, `agent.prev` and `agent.select` follow the Running view order. |
| 0.1.17 | `link_handlers` / `handleLink` | Adopted | `mods/herdr-vscode-files/mod.json:5` declares `{ "kind": "file", "pattern": ".*" }`. `handleLink` in `mods/herdr-vscode-files/link.js:16` takes absolute local source and Markdown files from native terminal clicks (with line and column from `nativeFileTarget`, `shared/links-core.js:38`), opens them in the Files editor, and returns `pass` for everything else (binary, missing, remote, or `features.fileLinks` off). Plain-text paths in rendered views still use `shared/links.js`. |
| 0.1.16 | `drag_paths` (drag files into a terminal) | Adopted | Explorer and Files tree rows call it in `mods/herdr-vscode-workspace/explorer.js` and `mods/herdr-vscode-files/tree.js`. |
| 0.1.16 | `setBadge` (Dock badge) | Adopted | `mods/herdr-vscode-running/main.js:166` sets the attention badge (`attentionBadge` in `shared/ai-core.js`). |
| 0.1.16 | `terminal.select`, `terminal.adjust_selection` | Adopted | `shared/terminal-core.js` starts at the cursor when needed and extends the selection for the panel's keyboard commands. Exact `to` and `mode` arguments are tracked in the 0.1.19 row above. |
| 0.1.16 | `on_pinch` | Skipped | No zoomable view |
| 0.1.16 | Window title setter | Adopted | `updateNativeTitle()` in `mods/herdr-vscode-titlebar/main.js:151-170` calls `setWindowTitle()` from the `window.title` template (`shared/window-title-core.js`). An empty template sets `null`, which restores Herdr's default title. |
| 0.1.16 | `checking()` guard | Adopted | All 18 mods. 16 guard their own `main.js`, and every mod guards the shared `settings.js` writes. |
| 0.1.15 | `exec` `timeout` option | Adopted | `actions.js`, `log.js` |
| 0.1.15 | `ScrollHandle.scroll_to_item` | Adopted | 7 mods: activity, changes, ci, files, panel, tabs, workspace. |
| 0.1.15 | `knownAgents()` | Adopted | `mods/herdr-vscode-panel/main.js:1049` lists the installed agents for the Quick Chat picker (`installedAgents` in `shared/ai-core.js`). |
| hc 0.1.22 | `hc events` (filter by terminal, parent, label) | Planned | Running mod polls `hc ls`. Measure first |
| hc 0.1.22 | `hc schema`, `hc connect` | Skipped | No use found |
