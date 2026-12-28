# herdr-vscode

**Turn [Herdr Desktop](https://herdr.dev) into a VS Code-style workspace for your terminals and agents.**

![herdr-vscode: Explorer, Source Control, history and Running](docs/media/hero.gif)

A multi-root Explorer, Search across every repo, GitLens-style git, GitLab and GitHub CI, a commit
graph, file preview and editing with auto save, a package-script runner, a Running view of every
terminal and agent, and a bottom panel with Problems, Terminal and Ports. Every panel follows one
**active repo**: the one you pick, else the repo your terminal is in.

Based on [herdr-vx](https://github.com/sardar099/herdr-vx) by sardar099 (MIT), with the AI features
removed, vscode-icons in place of Material icons, and many views added.

Two layouts:

- **`herdr-vscode`**: the whole window laid out like the current VS Code: title bar with a command
  center, activity bar, side bar, editor and bottom panel as rounded cards, and a status bar. Ships
  the **One Monokai** theme. See [herdr-vscode/RECIPE.md](herdr-vscode/RECIPE.md).
- **`herdr-vscode-classic`**: Herdr's own window with the herdr-vscode panels on the right. See
  [RECIPE.md](RECIPE.md).

## Features

### Explorer and Search

Every root of your `.code-workspace` (or a folder of repos) with its file tree, git colours and a
filter across all roots. Search runs `git grep` over every repo.

![Explorer and Search](docs/media/explorer.gif)

### Source Control and history

Stage, unstage and discard per file or per hunk; Commit, Commit & Push, Amend; pull, push, sync,
stash, branches, tags, and GitLens-style Commits with graph lanes.

![Source Control](docs/media/scm.gif)

### Quick Open and tab switcher

⌘P opens files of every repo (`:` line, `@` symbol, `>` commands, `%` text); ⌘E switches tabs in
recent order.

![Quick Open](docs/media/quickopen.gif)

### Running, Projects and the bottom panel

Every terminal and agent grouped by repo with a git line per repo; your projects list; Problems,
Terminal and Ports below.

![Running and Projects](docs/media/running.gif)

### CI

GitLab pipelines (`glab`) and GitHub Actions (`gh`): runs, jobs by stage, retry, cancel, run a
pipeline, dispatch a workflow, download artifacts. Every action asks first.

![Changes and a diff](docs/changes.png)

## What's in it

| Mod | Where | What |
|---|---|---|
| **herdr-vscode-workspace** | Explorer | The Explorer: every root of the workspace (vscode-icons root-folder icons, branch, status dot) with its file tree, git colours, ignored folders dimmed and a filter across all roots. Add / remove / rename / drag-reorder roots (written to the `.code-workspace` the way VS Code writes it); Open, Recent, New, Save As and Close workspace. |
| **herdr-vscode-changes** | Source Control | VS Code's Source Control: a commit box with Commit All, Commit & Push / Sync and Amend; staged / unstaged / merge changes with stage, unstage and discard per file (hover or right-click) and **per hunk** in the diff tab; pull, push, publish, sync, fetch, stash and new branch. Plus GitLens-style Commits (graph lanes, authors, branch and tag pills, incoming / outgoing), Branches (switch, delete), Remotes (check out), Stashes (apply, pop, drop), Tags, and Search & Compare. |
| **herdr-vscode-ci** | CI panel (⌘⌥C) | GitLab pipelines (via `glab`) and GitHub Actions runs (via `gh`): runs, jobs by stage, retry, cancel, run a pipeline or dispatch a workflow, download artifacts. |
| **herdr-vscode-graph** | centre tab | Commit Graph: branch lanes, branch and tag labels, commit details and their diffs. |
| **herdr-vscode-files** | centre tab | File preview: syntax colours, Markdown, images, GitLens blame with an age heatmap, file and line history, and **Edit** (Herdr's code editor, ⌘S saves). Also the Timeline side-bar section. |
| **herdr-vscode-tabs** | tab bar | Tabs with icons and repo context, italic preview tabs (double-click keeps one), pinned tabs, a right-click menu (Keep Open, Pin, Rename, Close Others / to the Right, Put Away), drag to reorder, all-tabs list and ⌘E switcher in recent order, a dot for unsaved edits, the package-script runner; in herdr-vscode also the breadcrumbs. |
| **herdr-vscode-scripts** | popup | Every `package.json` script (workspace packages too), run in a new tab or beside you, with npm / pnpm / yarn / bun detected and switchable. Also the NPM Scripts side-bar section. |
| **herdr-vscode-status** | bottom bar | Repo, branch, ↑↓ with fetch / pull / push, changes, conflicts, stashes; in herdr-vscode also `✕ errors ⚠ warnings` (opens Problems), the listening-port count (opens Ports) and the repo's last pipeline. |
| **herdr-vscode-search** | side bar (herdr-vscode) | Search across every repo of the workspace (`git grep`): Match Case, Whole Word, Regex, files to include; a match opens the file at its line. |
| **herdr-vscode-panel** | bottom panel (herdr-vscode) | Problems (conflicts, failing pipelines, branches behind, and **Run checks**: the repo's typecheck / lint scripts as file:line rows), Terminal (shells that never become tabs), Ports (listening programs: open, or stop after asking). |
| **herdr-vscode-running** | side bar (herdr-vscode) | Running: every terminal and agent grouped by its repo or folder, like herdr-folders: status (orch work shows as a magenta spinner), a git line per repo (`main ↑1 ?2 ±3`, `=` when clean), two-row or one-row items, card backgrounds; click to focus, right-click for Focus / New tab here / Show git changes / Close, close asks first. |
| **herdr-vscode-projects** | side bar (herdr-vscode) | Projects, like herdr-project-manager and its `projects.json` (globs, excludes, pinned projects): fuzzy filter, Enter or click opens a space, right-click for Open in new tab, Open repository, Copy path, Remove; the gear edits `projects.json` in herdr-vscode-files. |
| **herdr-vscode-updates** | side bar (herdr-vscode), an extension | Auto-update for the app and herdr-core, like herdr-auto-update and its `config.json`: versions, what's ready, release notes, toggles, Check now / Update core / Restart to update; restarts only when no agent is working. |
| **herdr-vscode-activity** | activity bar (herdr-vscode) | Explorer, Search, Source Control, CI, Running, Projects, Spaces, Agents with badges, then any [extension](docs/extensions.md) views; Graph and Settings. Also the side bar's title. |
| **herdr-vscode-titlebar** | title bar (herdr-vscode) | `app <ver> · core <ver>` at the top right (`↑ <ver>` when an update waits; click for Updates). Workspace name, ← → through visited tabs, the command center and **Quick Open** like VS Code's: files of every repo with the matched letters highlighted (recently opened first, `name:42` opens at a line), `:` go to line, `@` go to symbol, `>` every Herdr and herdr-vscode command with its key, `%` search text, `?` help; ⌘Enter opens to the side. Layout toggles. |
| **herdr-vscode-icons** | assets | [vscode-icons](https://github.com/vscode-icons/vscode-icons) icons (MIT, v13.0.0) and the UI icons. |

Changes, CI and Graph each have a `repo ▾` switcher in their header.

## Install

### With your agent

Ask the coding agent in a Herdr terminal:

> Add the herdr-vscode layout from https://github.com/barnuri/herdr-vscode

It follows Herdr's "Layouts and mods other people made" steps: reads [RECIPE.md](RECIPE.md), copies
`layouts/` and `mods/`, merges the keys, checks each mod and switches to the layout.

### With sync.sh

Needs Node 18+ and Herdr's `herdr-app` command (both only for installing).

```sh
git clone https://github.com/barnuri/herdr-vscode
cd herdr-vscode
./sync.sh --layout herdr-vscode           # every mod (checked first), the One Monokai theme, the layout
node tools/add-keys.mjs herdr-vscode      # the keys below; keys you already set win
herdr-app do layout.switch '{"name":"herdr-vscode"}'
```

`sync.sh` installs into `~/.config/herdr-app` (or `$HERDR_APP_HOME`). For the other layout:
`./sync.sh --layout herdr-vscode-classic`. An install from before the rename (`vx-*` mods, the
`vx-code` layout) is migrated by `./sync.sh`: it installs the new names with the old layout's clicks
and keys, shows the new layout if the old one was shown, and moves the old files to the Trash. Your own layout stays as it was: `ctrl-shift-l` (⌘⇧L on macOS) switches
between layouts.

**Just one piece?** Each folder at the top of this repo is its own gallery entry with its own
recipe: `herdr-vscode-workspace/` (Explorer + preview tab), `herdr-vscode-changes/` (+ Commit Graph), `herdr-vscode-ci/`,
`herdr-vscode-tabs/` (+ script runner), `herdr-vscode-status/`, `herdr-vscode-running/`, and `herdr-vscode-icons/` (the icon pack every herdr-vscode mod needs).
`herdr-vscode/` is the VS Code layout with every mod it uses.

### Theme

The herdr-vscode layout uses VS Code's own themes: **VS Code Dark Modern** in dark mode and **VS Code
Light Modern** in light mode (`themes/herdr-vscode-dark-modern.json`, `herdr-vscode-light-modern.json`;
**VS Code Dark+** is there too). They are built from the installed VS Code's theme files with
`node tools/build-vscode-themes.mjs`, which also writes VS Code's token colors for code views
(`shared/vscode-syntax-core.js`). One Monokai is in Settings › Look as well. herdr-vscode works with any
theme, light ones too. A `colors` override in Herdr's `settings.json` (for example `accent`) still wins
over the theme.

**Import your VS Code settings** once: `node tools/import-vscode-settings.mjs` writes the editor font,
size, line height, tab size, word wrap, Source Control view mode, diff layout and auto save into
`~/.config/herdr-vscode/settings.json`. Add `--herdr` to also set Herdr's terminal font
(`font`, `font_size`, `terminal_line_height`, `font_ligatures` in `~/.config/herdr-app/settings.json`);
`--dry-run` only prints. It reads only the keys it maps, never tokens or secrets.

### Keys (herdr-vscode)

| Key | Does |
|---|---|
| ⌘P | Quick Open: files; `:` line, `@` symbol, `>` commands, `%` text, `?` help |
| ⌘⇧O | Go to Symbol in the open file |
| ⌘⇧F | Search |
| ⌘⇧E / ⌘⇧G / ⌘⇧R | Explorer / Source Control / Running |
| ⌘J or `` ctrl-` `` | Show or hide the bottom panel |
| ⌘E | Switch tab (recent first) |
| ⌘\ | Split right |
| ⌘S | Save the file you're editing |
| ⌘/ ⇧⌥A ⌥↑ ⌥↓ ⇧⌥↑ ⇧⌥↓ ⇧⌘K ⌃J ⌘] ⌘[ ⌃⇧⌘→ ⌃⇧⌘← ⇧⌥F | In the file editor: toggle line / block comment, move / copy / delete / join lines, indent / outdent, expand / shrink selection, Format Document (`mod:herdr-vscode-files` section) |
| ⌘W | Close the tab (the last one leaves an empty editor; an unsaved Untitled asks first) |
| ⌘B | Show or hide the side bar (Herdr's) |
| ⌘, | Settings (the gear › Keyboard Shortcuts lists every key) |

They live in the `layout:herdr-vscode` section of `~/.config/herdr-app/keys.json`, so other layouts keep
Herdr's keys (⌘P stays Herdr's picker there). Optional, any layout: `"cmd-alt-c": "mod.open:herdr-vscode-ci"`
toggles CI.

## Settings

Your choices (activity bar order and hidden icons, Source Control view and diff layout, auto save,
blame, editor font/size/line height/tab size/insert spaces/detect indentation/word wrap, the side-by-side divider position, hidden files, tree indent and indent guides, search options (including ignored files) and the file find bar options, Git History branches, CI filters, panel tab, terminals in the panel (`terminal.inPanel`, `terminal.scope`), Pending Repos)
are saved in `~/.config/herdr-vscode/settings.json`, one section per feature. Edit them in the
Settings editor (⌘, or the gear › Settings: search, grouped by section, changes apply at once), or
by hand with **Preferences: Open User Settings (JSON)**. Every key:

<!-- settings-docs:start (generated by tools/settings-docs.mjs from shared/settings-schema.js) -->
| Section.key | Default | What |
| --- | --- | --- |
| `activity.order` | `[]` (built-in order) | Activity bar icon order |
| `activity.hidden` | `[]` | Hidden activity bar icons |
| `activity.explorerSections` | layout default | Explorer sections shown (`timeline`, `npm`) |
| `scm.view` | `"flat"` | Source Control "View as List" (`"flat"`) or "View as Tree" (`"tree"`) |
| `scm.diffLayout` | `"inline"` | Diff layout: `"split"` (side by side) or `"inline"` |
| `scm.splitRatio` | `0.5` | Side by side: the left side's share of the width (0.15–0.85), set by dragging the divider |
| `scm.editButton` | `true` | Split diff header Edit button: swaps the right side for the whole working file in an editor (not aligned with the left). Temporary until herdr-app#1239 lands; off hides the button |
| `git.autofetch` | `false` | Source Control fetches the current repo's remote in the background every `git.autofetchPeriod` seconds (checked on the Source Control refresh, so a hidden window does not fetch) |
| `git.autofetchPeriod` | `180` | Seconds between autofetches (minimum 30) |
| `git.enableSmartCommit` | `true` | Smart Commit: with nothing staged, the primary button is "Commit All" (stages every change, then commits). Off: nothing staged means nothing to commit |
| `git.postCommitCommand` | `"none"` | Run after every commit made in Source Control: `"push"` or `"sync"` (asks to confirm as for a manual one). Not after an amend |
| `git.autoStash` | `false` | Pull and Sync run `git pull --autostash`: stash local changes before the pull, restore them after |
| `git.pruneOnFetch` | `true` | Fetch and autofetch run with `--prune`: drop remote branches that no longer exist |
| `git.followTagsWhenSync` | `false` | Push and Sync run `git push --follow-tags`: annotated tags reachable from the pushed commits go along |
| `git.alwaysSignOff` | `false` | Commit and Amend run with `--signoff`: add a Signed-off-by line |
| `git.useForcePushWithLease` | `true` | "Push (Force)" runs `--force-with-lease`: it fails when the remote branch has commits you have not fetched. Off: plain `--force` |
| `git.branchPrefix` | `""` | Prefix for the name of a new branch, e.g. `"feat/"`, added unless the name already starts with it |
| `files.autoSave` | `"afterDelay"` | Save after a delay, when the editor loses focus, when the window deactivates, or never |
| `files.autoSaveDelay` | `1000` | Auto Save delay in milliseconds |
| `files.eol` | `"auto"` | Default line ending for files without line breaks: auto (LF), LF or CRLF |
| `files.encoding` | `"utf8"` | Encoding files are read and saved in: UTF-8, UTF-8 with BOM, Latin-1, Windows 1252 or ASCII. File: Reopen with Encoding and Save with Encoding change it for one open file |
| `files.formatOnSave` | `false` | Format on Save: ⌘S runs the file's formatter (prettier, ruff or black, gofmt, rustfmt) before writing; delayed saves do not format |
| `files.codeActionsOnSave` | `{}` | Source actions run on ⌘S before Format on Save, e.g. `{"source.organizeImports": "explicit"}`: the kind maps to `true`, `"always"` or `"explicit"`. Auto save does not run them. Needs the language server (features.lsp) |
| `files.trimTrailingWhitespace` | `false` | Save: remove trailing whitespace at the end of each line in the file editor |
| `files.insertFinalNewline` | `false` | Save: end the file with one newline in the file editor |
| `files.trimFinalNewlines` | `false` | Save: remove extra blank lines at the end of the file in the file editor |
| `files.blame` | `false` | Blame column in the file viewer |
| `files.exclude` | `{}` | Folder-aware glob patterns hidden from Explorer, Files and Quick Open, inherited by Search |
| `files.associations` | `{}` | File patterns mapped to the language (an extension, such as `"html"`) whose formatter and comment style they use, e.g. `{"*.tpl": "html"}`. `*` and `?` match within a name; a pattern with `/` matches the path |
| `explorer.showHidden` | `true` | Show hidden (dot) files in the Explorer and Files trees |
| `explorer.sortOrder` | `"default"` | Explorer order: `"default"` (folders first), `"mixed"` (folders and files together) or `"filesFirst"`. Applies to folders loaded after the change |
| `explorer.excludeGitIgnore` | `false` | Hide the files and folders git ignores in the Explorer (off: dimmed) |
| `explorer.indent` | `16` | Tree indent per level in px (0–40), Explorer, Files and Source Control trees |
| `explorer.restoreWorkspace` | `false` | Reopen the last opened workspace after a restart; off = one-folder mode (the focused repo) |
| `explorer.indentGuides` | `"always"` | Tree indent guides: `"always"`, `"onHover"` or `"none"` |
| `explorer.autoReveal` | `true` | Reveal the active file in the Explorer when the active tab changes: expand its folders and select it |
| `explorer.confirmDelete` | `true` | Ask before Explorer items move to the Trash |
| `explorer.confirmDragAndDrop` | `true` | Ask before an Explorer drag or a Finder drop moves or copies items |
| `icons.theme` | `"vscode-icons"` | File and folder icons: `"vscode-icons"` (colored) or `"plain"` (the mods' outline glyphs). Mods read it when a view loads, so a reopened view shows the new theme |
| `editor.fontFamily` | Herdr's font | Code view font (preview, editor, diff, blame, hashes) |
| `editor.fontSize` | Herdr's size | Code view font size |
| `editor.lineHeight` | `1.55` | Code row height as a multiple of the font size |
| `editor.tabSize` | `4` | Spaces per tab in previews and diffs |
| `editor.insertSpaces` | `true` | File editor: Tab inserts spaces when the file's indentation is not detected |
| `editor.detectIndentation` | `true` | File editor: detect each file's tabs or spaces and size (status bar "Spaces: N" / "Tab Size: N") |
| `editor.wordWrap` | `false` | Soft wrap in the file editor |
| `editor.lineNumbers` | `"on"` | Line numbers in the file editor: `"on"` or `"off"`. `"relative"` and `"interval"` show absolute numbers. Applies when a file opens in the editor |
| `editor.defaultFormatter` | `"auto"` | Formatter for every file (Format Document, Format on Save): `"auto"` picks it by file language, `"python"` is ruff or black. Set `"prettier"`, `"gofmt"` or `"rustfmt"` to force one |
| `editor.formatOnPaste` | `false` | Imported from VS Code; not applied because editor change events do not identify paste input |
| `editor.formatOnType` | `false` | Imported from VS Code; not applied because editor change events do not identify typed characters |
| `editor.fontLigatures`, `editor.renderWhitespace`, `editor.cursorStyle`, `editor.cursorBlink`, `editor.minimap` | VS Code's | Imported from VS Code; not applied (gpui's editor has no such options) |
| `tabs.sizing` | `"fit"` | Editor tab width: fit, shrink, or fixed |
| `tabs.wrap` | `false` | Wrap editor tabs across up to three visible rows. Scroll for more rows |
| `tabs.preview` | `true` | Allow reusable preview editor tabs |
| `tabs.previewFromQuickOpen` | `false` | Allow Quick Open to reuse a preview when editor previews are enabled |
| `search.caseSensitive` | `false` | Search: match case |
| `search.word` | `false` | Search: whole word |
| `search.regex` | `false` | Search: regular expression |
| `search.ignoreFiles` | `true` | Search: use exclude settings and ignore files (`.gitignore`) |
| `search.exclude` | `{}` (built-in rules apply) | Search and Quick Open: folder-aware glob overrides for `files.exclude`, including `false` to disable a rule |
| `ports.visible` | `[]` (all ports) | Ports: show ports matching these port numbers, ranges or process-name fragments |
| `find.caseSensitive`, `find.word`, `find.regex` | `false` | File find bar (⌘F): match case, whole word, regular expression |
| `graph.allBranches` | `true` | Git History: all branches (`false`: current branch) |
| `ci.filter` | `"all"` | CI / CD: run filter |
| `ci.mine` | `true` | CI / CD: only the current branch's runs |
| `ci.onlyMe` | `false` | CI / CD: only runs started by the signed-in GitHub or GitLab account |
| `panel.view` | `"terminal"` | Bottom panel tab: `"problems"`, `"terminal"`, `"ports"` or `"output"` |
| `panel.outputChannel` | `"git"` | Output tab channel: `"git"`, `"all"` or `"web"` |
| `panel.visible` | `true` | Bottom panel shown (⌘J / ⌃` toggle it) |
| `panel.height` | `260` | Bottom panel height in px (drag its top edge) |
| `panel.position` | `"bottom"` | Last View: Move Panel Left / Right / To Bottom choice (`"bottom"`, `"left"`, `"right"`) |
| `terminal.inPanel` | `true` | Terminals live in the bottom panel: terminal tabs are hidden from the editor tab bar, and the panel lists and shows every terminal (`false`: only the panel's own shells, terminal tabs in the tab bar) |
| `terminal.scope` | `"space"` | Terminals the panel lists: the active space's (`"space"`) or every space's (`"all"`) |
| `terminal.tabs.location` | `"left"` | Side of the panel's terminal list (shown with 2+ terminals): `"left"` or `"right"` |
| `terminal.tabs.width` | `170` | Width of that list in px (drag its edge; narrow shows icons only) |
| `projects.globs` | `[]` | Glob patterns used to discover projects |
| `projects.excludes` | `[]` | Glob patterns excluded from project discovery |
| `projects.projects` | `[]` | Pinned project entries with `name` and `path` |
| `projects.autoOpen` | `true` | Open a newly added project automatically |
| `updates.autoUpdateMajors` | `true` | Automatically apply major updates |
| `updates.autoUpdateMinors` | `true` | Automatically apply minor updates |
| `updates.autoUpdatePatches` | `true` | Automatically apply patch updates |
| `updates.checkIntervalMinutes` | `360` | Minutes between update checks |
| `updates.autoUpdateApp` | `true` | Automatically restart into app updates |
| `updates.autoUpdateCore` | `true` | Automatically install herdr-core updates |
| `pending.auditScript` | `""` (bundled script) | Pending Repos audit script; falls back to its mod.json `settings` |
| `pending.root` | `""` (effective root) | Pending Repos folder to scan. Precedence: trimmed explicit setting, trimmed mod fallback, then the first existing `~/code` or `~/sandbox`. A configured missing path is an error; if neither default exists, set `pending.root` to an existing folder. |
| `quickOpen.position` | `"top"` | Command palette position |
| `workbench.layoutControl` | `true` | Show the title bar layout toolbar controls |
| `workbench.colorCustomizations` | `{}` | Theme color overrides keyed by Herdr theme color name |
| `web.url` | `""` (Tailscale DNS name) | Web base URL override for phone links; empty uses the current Tailscale DNS name |
| `profiles.active` | `""` | Active settings profile name |
| `profiles.items` | `{}` | Named settings profiles stored as section objects |
| `languages.javascript` | `{}` | Language-specific overrides for JavaScript files |
| `languages.typescript` | `{}` | Language-specific overrides for TypeScript files |
| `languages.python` | `{}` | Language-specific overrides for Python files |
| `extensions.disabled` | `[]` | Extension ids disabled for the next restart by Extension Bisect |
| `security.trustedFolders` | `[]` | Workspace roots that may run workspace-provided tasks and commands |
| `settingsSync.repo` | `""` | Git repository path used for settings sync |
| `features.activityBar` | `true` | Show and update the Activity Bar |
| `features.explorer` | `true` | Enable the Explorer view and its file, watcher and decoration updates |
| `features.search` | `true` | Enable the Search view and file link checks |
| `features.sourceControl` | `true` | Enable Source Control views, repository polling and SCM integrations |
| `features.gitHistory` | `true` | Enable Git History views and refreshes |
| `features.commitMessageEditor` | `true` | Enable the commit message editor buffer |
| `features.resolveConflictWithAi` | `true` | Enable Resolve with AI for merge-conflicted files |
| `features.statusBlame` | `true` | Enable the current-line blame summary in the file view |
| `features.graphTools` | `true` | Enable Git graph compare, rebase and worktree tools |
| `features.terminalMouseActions` | `true` | Enable terminal selection, copy, scrolling and right-click actions in the panel menu |
| `features.ci` | `true` | Enable CI / CD views and provider subprocess polling |
| `features.running` | `true` | Enable the Running view, agent probes and repository status polling |
| `features.projects` | `true` | Enable Projects discovery and refresh |
| `features.pendingRepos` | `true` | Enable Pending Repos audits and badge updates |
| `features.scripts` | `true` | Enable NPM Scripts, task detection and task integrations |
| `features.testing` | `true` | Enable Testing view commands, runners and workspace watching |
| `features.debug` | `true` | Enable debugging features when a Herdr debug adapter API is available |
| `features.editorIntegrations` | `true` | Enable editor gutter, inline widget and caret integrations when Herdr exposes them |
| `features.notebooks` | `true` | Enable notebook features when Herdr kernel and rich output APIs are available |
| `features.problems` | `true` | Enable Problems collection, task matchers and checks |
| `features.ports` | `true` | Enable Ports collection and listening-process subprocesses |
| `features.output` | `true` | Enable Output log reads and refresh |
| `features.statusBar` | `true` | Enable status bar items and repository polling |
| `features.updates` | `true` | Enable update checks and background update worker |
| `features.extensions` | `true` | Enable extension discovery and mod-folder watching |
| `features.workspaceTrust` | `true` | Require workspace trust before workspace-provided tasks run |
| `features.settingsSync` | `true` | Enable explicit Git-backed settings sync commands |
| `features.extensionBisect` | `true` | Enable extension bisect commands and restart preparation |
| `features.portForwarding` | `true` | Enable SSH port-forwarding command actions |
| `features.lsp` | `false` | Enable language-server bridge subprocesses and diagnostics |
| `features.languageIntelligence` | `true` | Enable prepared language-intelligence UI when Herdr provides the required editor capability |
| `features.editorInlineUi` | `true` | Enable prepared inline widgets, decorations and ghost text when Herdr provides the required editor capability |
| `features.reviewDecorations` | `true` | Enable prepared pull-request review decorations when Herdr provides the editor decoration capability |
| `features.inlineAi` | `true` | Enable prepared inline AI and next-edit UI when Herdr provides the required editor capabilities |
| `features.ai` | `true` | Enable agent, AI and tool integrations in terminals and views |
| `ai.harness` | `"opencode"` | Agent harness used for new Chat and Quick Chat sessions |
| `ai.model` | `""` (harness default) | Model passed to a new agent session when the selected harness supports it |
| `features.fileLinks` | `true` | Enable clickable file-link detection and existence subprocesses |
| `features.autoClosingPairs` | `true` | Insert matching brackets and braces while typing in the file editor |
| `features.editorFolding` | `true` | Show folding controls for brace-delimited code in the file editor |
| `features.cursorPosition` | `true` | Show the active editor line, column and selection length in the status bar |
| `features.taskSounds` | `true` | Play success and failure sounds when a tracked task ends |
| `features.notifications` | `true` | Enable notifications, notification badges and progress decoration |
| `features.markdownDiff` | `true` | Show rendered before and after previews for Markdown diffs |
| `features.multiCursor` | `true` | Enable multi-cursor, occurrence and column selection when Herdr exposes editor selections |
| `features.editorDecorations` | `true` | Enable bracket, occurrence, whitespace, unicode and indent decorations when Herdr supports them |
| `features.editorViewport` | `true` | Enable sticky scroll and viewport-driven editor features when Herdr exposes visible ranges |
| `features.editorOptions` | `true` | Enable minimap, rulers, render whitespace and overtype options when Herdr exposes editor options |
| `features.caretCompletions` | `true` | Enable snippets and Emmet insertion when Herdr exposes a caret popup |
| `features.markdownPasteImages` | `true` | Enable Markdown image paste when Herdr exposes clipboard images |
| `features.richCopyDrop` | `true` | Enable rich clipboard copy and editor drops when Herdr exposes them |
| `features.markdownExtendedPreview` | `true` | Enable Mermaid and math rendering when Herdr exposes an embedded webview |
| `features.blockedEditorDecorations` | `true` | Enable editor decorations when Herdr exposes the capability |
| `features.blockedMergeEditor` | `true` | Enable prepared merge-editor features when Herdr exposes editor groups and scroll sync |
| `features.blockedTerminalEvents` | `true` | Enable terminal marks, sticky scroll, IntelliSense and quick fixes when Herdr exposes terminal events |
| `features.blockedExtensionLifecycle` | `true` | Enable extension marketplace, lifecycle and package features when Herdr exposes extension APIs |
| `features.blockedWorkbenchLayout` | `true` | Enable floating windows and shared editor groups when Herdr exposes layout APIs |
| `features.blockedAccessibility` | `true` | Enable screen-reader and renderer accessibility features when Herdr exposes accessibility APIs |
| `features.blockedProductIcons` | `true` | Enable product icon themes when Herdr exposes an icon-theme API |
| `features.blockedModalInput` | `true` | Enable keymap extensions when Herdr exposes a modal editor input API |
| `features.blockedPartialEditor` | `true` | Enable prepared editor events, formatting, links, overview and blame integrations when Herdr exposes them |
| `features.blockedSettingsSync` | `true` | Enable provider settings sync and conflict merge when Herdr exposes authenticated storage |
| `features.blockedKeybindings` | `true` | Enable keybinding mutation, when clauses and conflict resolution when Herdr exposes them |
| `features.blockedEditorGroups` | `true` | Enable persistent editor-group grid operations when Herdr exposes group layout APIs |
| `features.blockedPathCompletion` | `true` | Enable editor path completion when Herdr exposes text-at-caret completion |
| `features.blockedAccessibilitySignals` | `true` | Enable accessibility event signals when Herdr exposes accessibility events |
| `features.blockedRebaseLaunchpad` | `true` | Enable interactive rebase launchpad and todo edits when Herdr exposes terminal process events |
| `polling.activityMs` | `1500` | Activity Bar badge refresh interval in milliseconds |
| `polling.ciMs` | `30000` | CI / CD list refresh interval in milliseconds |
| `polling.sourceControlMs` | `10000` | Source Control refresh interval in milliseconds |
| `polling.statusMs` | `8000` | Status bar Git refresh interval in milliseconds |
| `polling.runningMs` | `2000` | Running view refresh interval in milliseconds |
| `polling.projectsMs` | `300000` | Projects discovery interval in milliseconds |
| `polling.pendingMs` | `300000` | Pending Repos audit interval in milliseconds |
| `polling.scriptsMs` | `15000` | Script and task detection interval in milliseconds |
| `polling.portsMs` | `3000` | Ports refresh interval in milliseconds |
| `polling.outputMs` | `2000` | Output log refresh interval in milliseconds |
| `polling.appearanceMs` | `3000` | macOS appearance detection interval in milliseconds |
| `polling.linksMs` | `300` | File-link existence check interval in milliseconds |
| `browser.enabled` | `true` | Web Browser: stream a Chromium browser in the web workbench. Off closes active browser sessions |
| `browser.favPages` | 3 starter favorites | Browser favorites `{id, name, url}`. Edited in the Browser view, not in the Settings editor; a direct edit of settings.json counts as an external change |
| `browser.tailnetPeers` | `[]` (every peer on the tailnet) | Web Browser: Tailscale IPs or MagicDNS names allowed to open the Browser over the tailnet. Empty allows every peer. Edited in settings.json only |
| `diffEditor.ignoreTrimWhitespace` | `false` | Diffs hide leading/trailing whitespace changes (¶ button in the diff header); hunk staging is off while on |
| `window.title` | `""` | Native window title template. Use VS Code variables like `${activeEditorShort}`, `${separator}`, and `${rootName}`. Empty uses the Herdr default. |
| `window.titleSeparator` | `" — "` on macOS, `" - "` elsewhere | Text for `${separator}` between nonempty parts of the window title |
| `window.autoDetectColorScheme` | `false` | Switch theme when the macOS appearance changes (polls `defaults read -g AppleInterfaceStyle`) |
| `window.preferredLightColorTheme` | `""` (`herdr-vscode-light-modern`) | Theme for light appearance |
| `window.preferredDarkColorTheme` | `""` (`herdr-vscode-dark-modern`) | Theme for dark appearance |
<!-- settings-docs:end -->

- **Auto save**: on by default (after a short delay), like VS Code. Turn it off or on from the tab
  right-click menu (Auto Save) or the status bar. Off, ⌘S saves.
- **Format on save**: `files.formatOnSave` (default `false`). On, ⌘S formats the file first with
  prettier (the repo's `node_modules/.bin/prettier`, else the one on PATH), ruff or black, gofmt or
  rustfmt. Auto save after a delay does not format, like VS Code. Format Document (⇧⌥F) runs the
  same formatter by hand.
- **Whitespace on save**: `files.trimTrailingWhitespace`, `files.insertFinalNewline` and
  `files.trimFinalNewlines` (VS Code's names, off by default) fix the text when the file editor saves.
- **Diff whitespace**: `diffEditor.ignoreTrimWhitespace` (off by default) hides leading and trailing
  whitespace changes in diffs. Toggle it with the ¶ button in the diff header. While it is on, hunks
  cannot be staged from the diff.
- **Shared configs**: herdr-vscode reads the same files as the Herdr plugins, so one config drives
  both:
  - Running shares herdr-folders' `~/.local/state/herdr-folders/state.json` (view settings).
  - Projects reads herdr-project-manager's
    `~/.config/herdr/plugins/config/barnuri.project-manager/projects.json` (globs, excludes, pinned).
  - Updates reads herdr-auto-update's `~/.config/herdr/plugins/config/barnuri.auto-update/config.json`.
- **Pending Repos** (an extension view): `pending.root` (the folder to scan, default `~/code`) and
  `pending.auditScript` (default: the bundled `repo_pending_audit.py`) in `settings.json`. The
  `settings` in its installed `~/.config/herdr-app/mods/herdr-vscode-pending/mod.json` are still read
  as a fallback.
- **Logs**: every mod writes its actions (git actions, file operations, tab closes, updates) and
  errors to `~/Library/Logs/herdr-vscode/herdr-vscode.log`; errors also to `herdr-vscode-error.log`.

## Extensions

Any mod can add its own activity-bar view with a `herdr-vscode-extension.json` file (the older name
`vx-extension.json` still works). See [docs/extensions.md](docs/extensions.md) and
`examples/hello-extension/`. Pending Repos and Updates are built this way.

### Update and remove

Update: `git pull && ./sync.sh` (unchanged mods aren't touched; Herdr reloads the rest). Remove:
switch to another layout, then delete `layouts/herdr-vscode.json` and `.svg`, the `mods/herdr-vscode-*` folders,
`themes/one-monokai.json` and the `layout:herdr-vscode` section of `keys.json` in `~/.config/herdr-app/`.

## Needs

- **git**. **glab** (logged in) for GitLab CI, **gh** (logged in) for GitHub CI. SSH host aliases in
  `~/.ssh/config` (e.g. `Host work-github`) are resolved to their real host.
- Run checks uses your repo's own `typecheck` / `lint` scripts (and its package manager); Ports uses
  `lsof` (built into macOS).
- macOS is tested. Folder listings use `sh`, so Linux should work; Windows isn't supported.

## Safety

Reads use `git --no-optional-locks -c core.fsmonitor=false`, so nothing writes under `.git` behind
your back. Programs get argument lists, never shell strings built from file names or API data.
Anything that changes a repo or CI asks first and shows the commands it will run: push, pull,
sync, publish, fetch, retry, cancel, run pipeline, dispatch, switch or delete branch (`branch -d`,
which refuses unmerged work), apply / pop / drop stash, and **discard**. Discard puts edited files
back to their last staged or committed copy and moves new files to the macOS Trash (staged changes
stay). Stage and unstage (also per hunk) touch only the index; commit is a button; new branch and
stash are dialogs you fill in. Nothing is sent to an AI service.

What herdr-vscode adds: **Edit** writes the file you're editing only when you press Save (⌘S), and
refuses if the file changed on disk since you opened it. **Run checks** runs the repo's own
`typecheck` / `lint` scripts from `package.json` when you click it. **Ports** lists listening
programs with `lsof`; Stop sends SIGTERM and asks first. Search is read-only (`git grep`).

## Troubleshooting

- **Missing tools.** CI needs `glab` (GitLab, logged in) or `gh` (GitHub, logged in); Ports uses `lsof` (built into macOS). Install and log in to the tool you use.
- **Stale install or layout.** Run `./sync.sh` (it builds, checks and installs atomically and skips unchanged mods; Herdr reloads the rest), then switch layouts with `ctrl-shift-l` (⌘⇧L on macOS). If it still looks old, switch to another layout and back.
- **Platform or bug report.** macOS is tested; folder listings use `sh`, so Linux should work; Windows isn't supported. For a bug, include the Herdr and herdr-vscode versions, `herdr-app status` output and the action or command that failed.

## Development

`shared/` holds the code every mod uses; `tools/build.mjs` copies it into each mod folder (a Herdr mod
can only import from its own folder, and people install a mod by copying it). `*-core.js` files are
pure and tested under node.

```sh
npm install    # install dependencies
npm test       # node --test tests/
./sync.sh      # build, herdr-app check, install mods + themes + our installed layouts (atomic; unchanged skipped)
node tools/add-keys.mjs herdr-vscode   # merge a layout card's keys
```

How it's put together, for an agent rebuilding it: [RECIPE.md](RECIPE.md). The demo GIFs are
recorded from fake repos by [skills/herdr-vscode-demo](skills/herdr-vscode-demo/SKILL.md).

## Troubleshooting

- **Mods not updating in Herdr / `herdr-app status` shows errors:** run `./sync.sh` (it builds, checks, and installs), then confirm `herdr-app status` reports `errors: []`.
- **Edits not taking effect or tests fail on a fresh build:** run `node tools/build.mjs` after changing `shared/` or `mods/<mod>/` (never edit the generated `mods/*/` or gallery card copies directly), then run `npm test`.
- **Web service not showing the latest `master`:** check `tools/web-service.sh status` (deployed SHA should match `master`) and inspect `~/Library/Logs/herdr-vscode-web.log`; run `tools/web-service.sh update` to deploy at once.

## Credits and licences

MIT, see [LICENSE](LICENSE). Based on [herdr-vx](https://github.com/sardar099/herdr-vx) (MIT). The
vscode-icons icons in `mods/herdr-vscode-icons/icons/` are MIT; their licence is in
`mods/herdr-vscode-icons/LICENSE-vscode-icons.txt`. To rebuild them from a vscode-icons release:
`node tools/build-icons.mjs <unpacked .vsix extension folder> <vscode-icons src/iconsManifest/languages.ts>`
(it skips SVGs with active content and refuses a non-empty `icons/` folder).

## Troubleshooting

- Run `./sync.sh` after any change to rebuild and install; verify `herdr-app status` shows no errors.
- Edit files only in `shared/` or `mods/<mod>/` (not in generated copies) and run `node tools/build.mjs` then `npm test`.
- Check `tools/web-service.sh status`; if the deployed SHA is outdated, run `tools/web-service.sh update` and inspect logs in `~/Library/Logs/herdr-vscode-web.log`.
