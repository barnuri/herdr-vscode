# herdr-vscode

VS Code-style mods for the Herdr desktop app, in plain JavaScript (gpui-kit). The Herdr API is in
`~/.config/herdr-app/AGENTS.md` and `herdr.d.ts`.

## Build

- Shared code: edit `shared/*.js`. Mod-only code: edit `mods/<mod>/*.js` (for example
  `mods/herdr-vscode-running/running-core.js`). Never edit `shared/` copies inside `mods/*/`.
- Never edit the gallery card copies `herdr-vscode-running/mods/` and `herdr-vscode/mods/`. The build
  overwrites them from `mods/`, so an edit there is lost on the next build.
- After any edit, run `node tools/build.mjs`. It copies `shared/`, then refreshes the card copies
  from `mods/`. Run it before `npm test`: a stale card fails `tests/build.test.mjs`.
- Verify in order: `npm test` (all pass), `herdr-app check mods/<mod>/` for each changed mod,
  `./sync.sh`, `herdr-app status` (errors must be `[]`).
- Add a unit test for pure logic in `running-core.js`-style modules under `tests/`. Keep DOM and
  `herdr` imports out of tested modules.
- Commit only the files you changed, with a pathspec (`git commit -- <paths>`). Other sessions may
  have uncommitted changes in this repo.

## User settings

Every user-facing setting, preference or toggle is stored with `shared/settings.js` in
`~/.config/herdr-vscode/settings.json`, one section per feature.

- Read with `getSetting(section, key, default)`. It is synchronous and reads a cache.
- Write with `setSetting(section, key, value)` or `setSettings(section, values)`. They update the
  cache and write the file. They do not write during `herdr-app check`.
- In a view's `init`, call `whenSettings(cx, (cx) => ...)` to apply the values once the file is read.
- Never keep a setting only in `shared()`, `localStorage` or layout state. Those are for runtime
  state: badges, leases, clipboard, MRU, command channels, dirty flags, open folders, caches.
- When you add a setting, add it to the table below and to the README "Settings" section.

| Section.key | Default | What |
| --- | --- | --- |
| `activity.order` | `[]` (built-in order) | Activity bar icon order |
| `activity.hidden` | `[]` | Hidden activity bar icons |
| `activity.explorerSections` | layout default | Explorer sections shown (`timeline`, `npm`) |
| `scm.view` | `"flat"` | Source Control "View as List" (`"flat"`) or "View as Tree" (`"tree"`) |
| `scm.diffLayout` | `"inline"` | Diff layout: `"split"` (side by side) or `"inline"` |
| `scm.splitRatio` | `0.5` | Side by side: the left side's share of the width (0.15–0.85), set by dragging the divider |
| `scm.editButton` | `true` | Split diff header Edit button: swaps the right side for the whole working file in an editor (not aligned with the left). Temporary until herdr-app#1239 lands; off hides the button |
| `files.autoSave` | `"afterDelay"` | Auto Save: `"afterDelay"` or `"off"` |
| `files.blame` | `false` | Blame column in the file viewer |
| `explorer.showHidden` | `true` | Show hidden (dot) files in the Explorer and Files trees |
| `explorer.indent` | `16` | Tree indent per level in px (0–40), Explorer, Files and Source Control trees |
| `explorer.restoreWorkspace` | `false` | Reopen the last opened workspace after a restart; off = one-folder mode (the focused repo) |
| `explorer.indentGuides` | `"always"` | Tree indent guides: `"always"`, `"onHover"` or `"none"` |
| `editor.fontFamily` | Herdr's font | Code view font (preview, editor, diff, blame, hashes) |
| `editor.fontSize` | Herdr's size | Code view font size |
| `editor.lineHeight` | `1.55` | Code row height as a multiple of the font size |
| `editor.tabSize` | `4` | Spaces per tab in previews and diffs |
| `editor.wordWrap` | `false` | Soft wrap in the file editor |
| `editor.fontLigatures`, `editor.renderWhitespace`, `editor.cursorStyle`, `editor.cursorBlink`, `editor.minimap` | VS Code's | Imported from VS Code; not applied (gpui's editor has no such options) |
| `tabs.sizing`, `tabs.wrap`, `tabs.preview` | VS Code's | Imported from VS Code; not applied yet |
| `search.caseSensitive` | `false` | Search: match case |
| `search.word` | `false` | Search: whole word |
| `search.regex` | `false` | Search: regular expression |
| `search.ignoreFiles` | `true` | Search: skip files git ignores (`.gitignore`) |
| `find.caseSensitive`, `find.word`, `find.regex` | `false` | File find bar (⌘F): match case, whole word, regular expression |
| `graph.allBranches` | `true` | Git History: all branches (`false`: current branch) |
| `ci.filter` | `"all"` | CI / CD: run filter |
| `ci.mine` | `true` | CI / CD: only my runs |
| `panel.view` | `"terminal"` | Bottom panel tab: `"problems"`, `"terminal"` or `"ports"` |
| `panel.visible` | `true` | Bottom panel shown (⌘J / ⌃` toggle it) |
| `panel.height` | `260` | Bottom panel height in px (drag its top edge) |
| `panel.position` | `"bottom"` | Last View: Move Panel Left / Right / To Bottom choice (`"bottom"`, `"left"`, `"right"`) |
| `window.autoDetectColorScheme` | `false` | Switch theme when the macOS appearance changes (polls `defaults read -g AppleInterfaceStyle`) |
| `window.preferredLightColorTheme` | `""` (`herdr-vscode-light-modern`) | Theme for light appearance |
| `window.preferredDarkColorTheme` | `""` (`herdr-vscode-dark-modern`) | Theme for dark appearance |
| `terminal.inPanel` | `true` | Terminals live in the bottom panel: terminal tabs are hidden from the editor tab bar, and the panel lists and shows every terminal (`false`: only the panel's own shells, terminal tabs in the tab bar) |
| `terminal.scope` | `"space"` | Terminals the panel lists: the active space's (`"space"`) or every space's (`"all"`) |
| `terminal.tabs.location` | `"left"` | Side of the panel's terminal list (shown with 2+ terminals): `"left"` or `"right"` |
| `terminal.tabs.width` | `170` | Width of that list in px (drag its edge; narrow shows icons only) |
| `pending.auditScript` | `""` (bundled script) | Pending Repos audit script; falls back to its mod.json `settings` |
| `pending.root` | `""` (`~/code`) | Pending Repos folder to scan; falls back to its mod.json `settings` |

`node tools/import-vscode-settings.mjs` fills `editor`, `tabs`, `scm`, `files` and `explorer` from
the user's VS Code settings (`--herdr`: also Herdr's terminal `font`). Settings change live: the
activity mod watches the file.

## Exceptions: shared configs

These settings stay in files that the Herdr plugins share, so one config drives both:

- Running view settings (sort, grouping, spacing, confirm kill, ...):
  `~/.local/state/herdr-folders/state.json` (herdr-folders).
- Projects: `~/.config/herdr/plugins/config/barnuri.project-manager/projects.json`.
- Updates: `~/.config/herdr/plugins/config/barnuri.auto-update/config.json`.
- Terminal font, size and line height: Herdr's own `~/.config/herdr-app/settings.json`.
- Theme: the layout's root `theme` (the theme picker changes it); `themes/herdr-vscode-*.json` come
  from `node tools/build-vscode-themes.mjs`.

## Upstream

After a Herdr app or core update, use the `herdr-upstream-watch` skill (`skills/herdr-upstream-watch/SKILL.md`). It runs `node tools/upstream-check.mjs`, compares new releases with what the mods use, updates `docs/upstream-watch.md`, and commits `docs/`.

## Lint and types

- Before a commit run `node tools/autofix.mjs` (oxlint `--fix`, lint, `tsc` on `shared/` and each mod). Details and known conflicts: `docs/autofix.md`.
- `npm run lint` and `npm run typecheck` run the same checks. Use `npx tsc`, not a global `tsc`.

## Rules

- Follow `~/.config/opencode/skills/dev-guidelines/references/coding-principles.md`.
- Never restart herdr-app. Never stash, reset or checkout. Move files to the trash, never `rm`.
