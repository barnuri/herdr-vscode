# Upstream watch

Tracks which herdr-app and herdr-core (`hc`) features herdr-vscode uses. After each Herdr update:

1. Run `node tools/upstream-check.mjs`. It prints the changelog sections newer than `docs/upstream.json`.
2. For each new mod-facing feature, update the table below (Adopted, Planned or Skipped, with a reason).
3. Run `node tools/upstream-check.mjs --accept` and commit `docs/` with the changes the review led to.

`git log -- docs/` is the review history.

## Feature status (reviewed against herdr-app 0.1.18, hc 0.1.22)

| Since | Feature | Status | Note |
| --- | --- | --- | --- |
| 0.1.18 | `"palette"` entries in `mod.json` | Adopted | Quick Open, Find in Files, Open Settings, Source Control view (Tree/List), Git History, Pending Repos refresh, CI / CD; entries in titlebar, changes, pending, updates and ci mod.json
| 0.1.18 | `pickFiles` | Planned | Add Folder / Open Workspace may use it where a file is needed |
| 0.1.18 | Text view `on_selection_change` | Planned | "Send selection to terminal" |
| 0.1.18 | Editor soft wrap and tab width | Adopted | Soft wrap is `soft_wrap: codeWrap()` in `files/preview.js:627`; native `tab_size` exists in `gpui-kit.d.ts:21615` and `EditorState.set_tab_size()` at :21584, but the Files editor does not set it, so `editor.tabSize` remains used only by preview/diff tab expansion (`shared/ui.js:36`, `preview.js:346`). |
| 0.1.18 | Markdown colors, `blur()`, click line and column (#1237, from barnuri) | Planned | Native Markdown syntax colors and `blur()` are available (`AGENTS.md:1174-1187`; `gpui-kit.d.ts:21582-21594`), and rendered Markdown already uses selectable text plus `on_link_click` (`preview.js:802-803`) but not `on_selection_change` or line/column link coordinates; those need follow-up wiring. |
| 0.1.18 | `agent.select` | Skipped | No agent list in herdr-vscode |
| 0.1.17 | `link_handlers` / `handleLink` | Planned | The app handler parses terminal `:line:column` and file/URL targets in native click handling (`AGENTS.md:988-1005`); `shared/links.js:108-125` duplicates Markdown/local-file parsing and `links.js:51-57` verifies plain-text paths, so adoption could replace custom link resolution and gain native line/column coordinates, but it needs a standalone `link.js` plus `mod.json` rule and a local-file handler (`AGENTS.md:974-1005`). |
| 0.1.16 | `drag_paths` (drag files into a terminal) | Planned | Explorer and Files trees |
| 0.1.16 | `setBadge` (Dock badge) | Planned | Count of running terminals or CI failures |
| 0.1.16 | `terminal.select`, `terminal.adjust_selection` | Skipped | No copy mode planned |
| 0.1.16 | `on_pinch` | Skipped | No zoomable view |
| 0.1.16 | Window title setter | Skipped | The titlebar mod only reads and renders workspace/tab labels and never changes the OS title (`main.js:140-174`); `setWindowTitle()` exists (`herdr.d.ts:322`, `AGENTS.md:1268-1270`), but Herdr's title content is already one label and no workspace/active-tab title change requirement is implemented. |
| 0.1.16 | `checking()` guard | Adopted | 18 mods |
| 0.1.15 | `exec` `timeout` option | Adopted | `actions.js`, `log.js` |
| 0.1.15 | `ScrollHandle.scroll_to_item` | Adopted | 1 mod |
| 0.1.15 | `knownAgents()` | Skipped | Not an agent launcher |
| hc 0.1.22 | `hc events` (filter by terminal, parent, label) | Planned | Running mod polls `hc ls`. Measure first |
| hc 0.1.22 | `hc schema`, `hc connect` | Skipped | No use found |
