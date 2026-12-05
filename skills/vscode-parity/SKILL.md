---
name: vscode-parity
description: Look up how VS Code does a feature (command title, mac keybinding, when clause, menu group, setting name and default, and the source file that implements it) from the microsoft/vscode source, and list the VS Code commands herdr-vscode does not have yet. Use before you build or change any VS Code-like feature in this repo, and when asked about gaps or how VS Code does something. Triggers: "how does VS Code do X", "VS Code parity", "what is VS Code's shortcut for", "which VS Code features are we missing", "match VS Code behavior".
---

# VS Code parity

VS Code (MIT) is the reference for every feature in this repo. The source is a sparse clone in
`~/.cache/vscode-src` (`src/vs` and the Git extension manifest). `data/` holds tables extracted from it:

| File | One object per line |
| --- | --- |
| `data/commands.json` | `id`, `title`, `category`, `f1` (in the Command Palette), `area`, `source` (`path:line`) |
| `data/keybindings.json` | `command`, `key` (mac, VS Code `keybindings.json` form: `shift+cmd+p`), `when`, `source` |
| `data/settings.json` | `key`, `type`, `default` (or `defaultRaw`), `enum`, `description`, `area`, `source` |
| `data/menus.json` | `menu` (MenuId, such as `ExplorerContext`, `SCMResourceContext`, `EditorTitle`), `command` or `submenu`, `group`, `order`, `when`, `source` |
| `data/meta.json` | VS Code commit, date, counts, parse failures |
| `data/parity.md` | Per area: VS Code commands we likely have and the ones we miss |

## Step 1: Refresh when stale

If `data/meta.json` is missing or `extractedOn` is older than 30 days, run
`node tools/vscode-extract.mjs`. It clones or updates `~/.cache/vscode-src`, then rewrites `data/`.
`--no-fetch` extracts from the clone as it is. Then run `node tools/vscode-parity.mjs --write`.

## Step 2: Look up the feature

Search by id, title, key or setting name:

```sh
rg -i '"title":"[^"]*rename' skills/vscode-parity/data/commands.json
rg -F '"command":"renameFile"' skills/vscode-parity/data/keybindings.json skills/vscode-parity/data/menus.json
rg -F '"key":"cmd+j"' skills/vscode-parity/data/keybindings.json
rg -F '"key":"explorer.' skills/vscode-parity/data/settings.json
jq -c '.[] | select(.menu == "SCMResourceContext")' skills/vscode-parity/data/menus.json
```

## Step 3: Read the source

Open the `source` path in `~/.cache/vscode-src`. Read the handler, not only the registration: it has
the focus rules, the confirm dialogs, the multi-selection rules and the edge cases. Key files:

| Feature | File in `~/.cache/vscode-src/src/vs/` |
| --- | --- |
| Explorer tree, drag and drop, inline rename, file icons | `workbench/contrib/files/browser/views/explorerViewer.ts` |
| Explorer view, collapse, reveal, title actions | `workbench/contrib/files/browser/views/explorerView.ts` |
| Explorer commands: new, rename, delete, copy, paste | `workbench/contrib/files/browser/fileActions.ts`, `fileCommands.ts`, `fileActions.contribution.ts` (menus, keys) |
| Explorer and files settings | `workbench/contrib/files/browser/files.contribution.ts` |
| Source Control view and resource tree | `workbench/contrib/scm/browser/scmViewPane.ts`, `menus.ts` |
| Source Control graph | `workbench/contrib/scm/browser/scmHistoryViewPane.ts` |
| Search view and input | `workbench/contrib/search/browser/searchView.ts`, `searchWidget.ts` |
| Terminal commands and tabs list | `workbench/contrib/terminal/browser/terminalActions.ts`, `terminalTabsList.ts` |
| Editor tabs | `workbench/browser/parts/editor/editorTabsControl.ts`, `multiEditorTabsControl.ts` |
| Editor group commands | `workbench/browser/parts/editor/editorCommands.ts`, `editorActions.ts` |
| Quick input and Go to File | `platform/quickinput/browser/quickInput.ts`, `workbench/contrib/search/browser/anythingQuickAccess.ts` |
| Panel, activity bar, status bar | `workbench/browser/parts/panel/panelPart.ts`, `activitybar/activitybarPart.ts`, `statusbar/statusbarPart.ts` |
| Layout toggles (panel, sidebar) | `workbench/browser/actions/layoutActions.ts` |
| Problems | `workbench/contrib/markers/browser/markersView.ts` |
| Timeline | `workbench/contrib/timeline/browser/timelinePane.ts` |
| Editor find widget | `editor/contrib/find/browser/findController.ts` |
| Tree keyboard and type-to-filter | `base/browser/ui/tree/abstractTree.ts` |

Git commands (`git.*`) are in the Git extension. Only its `package.json` is checked out. To read
the code, run `git -C ~/.cache/vscode-src sparse-checkout add /extensions/git/src/` and open
`extensions/git/src/commands.ts`.

## Step 4: Mirror VS Code

- Use VS Code's command title and category for palette entries (`"<Category>: <Title>"`).
- Bind VS Code's mac key in the card `keys.json`. Respect its `when`: a key that VS Code scopes to a
  focused view must not be global here.
- Put context menu items in VS Code's order: sort by `group` (`navigation` first, then
  `1_…`, `2_…`), then by `order`. Separate groups with a divider.
- Name a new setting after VS Code's key, with VS Code's default, when the meaning is the same. Follow
  the settings rules in `CLAUDE.md`.
- If herdr-vscode must differ, say why in the plan.

## Step 5: Update the gaps

Run `node tools/vscode-parity.mjs --write` and read `data/parity.md`. The matching is heuristic: a
command counts as matched when its title is close to one of our palette titles, or when one of its
mac keys (with cmd, ctrl or alt) is bound here. A key match can be another feature on the same key.
A feature with no palette entry and no key shows as missing.

## Known extractor misses

- The extractor parses TypeScript with a small expression parser. About 110 call sites fail to
  parse (`parseFailures` in `meta.json`).
- An id or key built at run time (a loop, a function parameter, `${prefix}.${name}`) is skipped.
  Menu entries with a menu id in a variable show the variable name, such as `menuId`.
- Commands registered with `CommandsRegistry.registerCommand` have no title unless a menu or
  `MenuRegistry.addCommand` gives one. Commands from `registerTerminalAction` lack `f1`.
- `when` clauses that the parser can't rebuild keep their source text. Platform conditions resolve
  for macOS desktop (`isMacintosh`, `!isWeb`); other run-time conditions fall back to the source text.
- Only one extension (Git) is read. Built-in extensions such as Markdown, npm and the merge
  conflict UI are not included.
- `sessions` is the separate Agents window. Its commands are kept but are not part of the workbench.
