# Upstream watch

Tracks which herdr-app and herdr-core (`hc`) features herdr-vscode uses. After each Herdr update:

1. Run `node tools/upstream-check.mjs`. It prints the changelog sections newer than `docs/upstream.json`.
2. For each new mod-facing feature, update the table below (Adopted, Planned or Skipped, with a reason).
3. Run `node tools/upstream-check.mjs --accept` and commit `docs/` with the changes the review led to.

`git log -- docs/` is the review history.

## Feature status (reviewed against herdr-app 0.1.18, hc 0.1.22)

| Since | Feature | Status | Note |
| --- | --- | --- | --- |
| 0.1.18 | `"palette"` entries in `mod.json` | Planned | Quick Open, Find, Run Script, Open Settings |
| 0.1.18 | `pickFiles` | Planned | Add Folder / Open Workspace may use it where a file is needed |
| 0.1.18 | Text view `on_selection_change` | Planned | "Send selection to terminal" |
| 0.1.18 | Editor soft wrap and tab width | Adopted | `soft_wrap: codeWrap()` in `files/preview.js`. Tab width: check `editor.tabSize` is applied |
| 0.1.18 | Markdown colors, `blur()`, click line and column (#1237, from barnuri) | Check | Verify the preview uses them |
| 0.1.18 | `agent.select` | Skipped | No agent list in herdr-vscode |
| 0.1.17 | `link_handlers` / `handleLink` | Check | `shared/links.js` has its own link parsing. Compare with the app handler |
| 0.1.16 | `drag_paths` (drag files into a terminal) | Planned | Explorer and Files trees |
| 0.1.16 | `setBadge` (Dock badge) | Planned | Count of running terminals or CI failures |
| 0.1.16 | `terminal.select`, `terminal.adjust_selection` | Skipped | No copy mode planned |
| 0.1.16 | `on_pinch` | Skipped | No zoomable view |
| 0.1.16 | Window title setter | Check | Titlebar mod |
| 0.1.16 | `checking()` guard | Adopted | 18 mods |
| 0.1.15 | `exec` `timeout` option | Adopted | `actions.js`, `log.js` |
| 0.1.15 | `ScrollHandle.scroll_to_item` | Adopted | 1 mod |
| 0.1.15 | `knownAgents()` | Skipped | Not an agent launcher |
| hc 0.1.22 | `hc events` (filter by terminal, parent, label) | Planned | Running mod polls `hc ls`. Measure first |
| hc 0.1.22 | `hc schema`, `hc connect` | Skipped | No use found |
