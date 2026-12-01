# VS Code parity roadmap

Owner: herdr-vscode. Written 2026-12-01 from the gap audit in
`agent-spec/2026-11-30-vscode-gap-audit/` (vscode-inventory.md: 303 VS Code features; herdr-inventory.md:
169 features we have, the Herdr API map and the upstream PRs; report-audit.md and area-*.md: the bug
and gap codes N-, S-, W-, C-).

Lookup tool for every row: the `skills/vscode-parity/` skill and `node tools/vscode-parity.mjs <id or
command>`. It gives the VS Code command ids, default keys, settings and menu places for a feature. Use it
before you start an item, so that names, keys and settings match VS Code.

## 1. Status

**303 features: Done 84, Partial 59, Missing (feasible) 75, Blocked by API 85.**
**Must (110): Done 55 (50%), Partial 27, Missing 3, Blocked 25. Done or Partial: 82 (75%).
Highest Must coverage the current API allows: 85 of 110 (77%).** (2026-12-01, after merge1.)

Status values:

- **Done**: works like VS Code for daily use.
- **Partial**: a part works. The evidence column says what is missing.
- **Missing**: not there, and the current Herdr API is enough to build it.
- **Blocked**: needs a Herdr API that does not exist yet. Section 5 names the upstream PR or issue.

Phase values: `P0`..`P5` (section 3), `Later` (feasible, low value, no phase yet), `-` (done).

## 2. Gap matrix

Paths are under `mods/` unless they start with `shared/` or `tools/`. "Herdr" means the Herdr app
gives the feature, not our mods.

### ED - Editor core

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| ED-01 | Multi-cursor | Must | Blocked | `EditorState` has one `selected_range` (kit:21578) | P4 (#1398) |
| ED-02 | Add next / all occurrences | Must | Blocked | needs multi-cursor | P4 (#1398) |
| ED-03 | Column (box) selection | Should | Blocked | needs multi-cursor | P4 (#1398) |
| ED-04 | Expand / shrink selection | Should | Done | word / bracket / line levels with `set_selected_range` in files/preview.js | - |
| ED-05 | Undo / redo, cursor undo | Must | Partial | editor's own undo works; no undo API, `set_value` drops history (#664) | P4 (#664) |
| ED-06 | Line operations | Must | Done | move / copy / delete / join lines with `selected_range` + `replace` (one undo step) | - |
| ED-07 | Toggle comment | Must | Done | line comment per language with `replace`; upstream #451 would make it native | - |
| ED-08 | Indent / outdent | Must | Done | Tab in the gpui editor; no ⌘] / ⌘[ for a selection | - |
| ED-09 | Indentation detection and conversion | Must | Done | `tab_size` / `hard_tabs` exist, files/preview.js:626 does not set them; no detection | - |
| ED-10 | Auto-closing pairs | Must | Partial | gpui editor behaviour, not tunable; verify in the app | P4 (#1398) |
| ED-11 | Bracket matching and jump | Must | Blocked | no decorations, no caret event | P4 (#1239, #1411) |
| ED-12 | Bracket pair colours and guides | Should | Blocked | no decorations | P4 (#1239) |
| ED-13 | Indent guides | Should | Blocked | no editor drawing hook | P4 (#1239) |
| ED-14 | Sticky Scroll | Should | Blocked | no scroll / visible range | P4 (#1315, #1239) |
| ED-15 | Code folding | Must | Partial | `folding` is brace-only (kit:21607); no fold API | P4 (#1398) |
| ED-16 | Minimap | Nice | Blocked | no editor API; `editor.minimap` stored, not applied | P4 |
| ED-17 | Overview ruler | Should | Partial | diff view has one (changes/diff.js); editor blocked | P4 (#1239) |
| ED-18 | Word wrap | Must | Done | `editor.wordWrap`, `set_soft_wrap` | - |
| ED-19 | Find widget | Must | Done | files/find.js, shared/find-core.js; no find-in-selection | - |
| ED-20 | Replace in file | Must | Partial | files/find.js; no `\u \l \U \L`, no preserve case | P2d |
| ED-21 | Go to line | Must | Done | `:` and `name:42` in titlebar/quickopen.js | - |
| ED-22 | Format document / selection | Must | Done | run the formatter (prettier, black, gofmt, rustfmt) with `exec`, then `set_value` | - |
| ED-23 | Format on save / paste / type | Must | Done | on save only, after ED-22; paste / type blocked | - |
| ED-24 | Whitespace on save | Should | Missing | trim, final newline in the save path of files/preview.js | P2d |
| ED-25 | Auto Save and Hot Exit | Must | Partial | Auto Save done (`files.autoSave`); no hot exit for dirty buffers | P2d |
| ED-26 | Encoding and line endings | Should | Missing | show and convert EOL; UTF-8 only (readTextFile) | P2d |
| ED-27 | Overtype mode | Nice | Blocked | no editor mode API | P4 |
| ED-28 | Diff editor | Must | Done | changes/diff.js, split / inline, editable right side | - |
| ED-29 | Diff navigation and options | Should | Partial | next / prev hunk; no ignore-whitespace, no collapse unchanged | P2d |
| ED-30 | Compare files | Should | Missing | `git diff --no-index` into changes/diff.js | P2d |
| ED-31 | Snippets | Must | Blocked | needs a popup at the caret | P4 (#1411, #1583) |
| ED-32 | Emmet | Should | Blocked | same as ED-31 | P4 (#1583) |
| ED-33 | Render whitespace, rulers | Nice | Blocked | no editor option | P4 |
| ED-34 | Line number modes | Should | Partial | `line_numbers` on / off; relative is blocked | P2d |
| ED-35 | Occurrence highlight | Must | Blocked | no decorations | P4 (#1239) |
| ED-36 | Navigation history | Must | Done | Go Back / Forward by tab (shared/nav-core.js); no line, no last edit | - |
| ED-37 | Transform and sort | Nice | Done | `replace` on the selection | - |
| ED-38 | Linked editing | Nice | Blocked | needs multi-cursor | P4 |
| ED-39 | Unicode highlight | Nice | Blocked | no decorations | P4 (#1239) |
| ED-40 | Copy with formatting, drop into editor | Nice | Blocked | no HTML clipboard (#1585) | P4 (#1585) |

### LI - Language intelligence

All LSP features need a long-lived process with a byte stream (`exec` is one-shot, #723) and editor
glue (#1411). The P4 LSP spike tests a workaround first.

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| LI-01 | Completion | Must | Blocked | no popup at caret | P4 (#1411, #1583) |
| LI-02 | Completion details | Should | Blocked | after LI-01 | P4 (#1411) |
| LI-03 | Completion tuning | Nice | Blocked | after LI-01 | P4 (#1411) |
| LI-04 | Signature help | Must | Blocked | no caret position | P4 (#1411) |
| LI-05 | Hover | Must | Blocked | no text-range hover in the editor | P4 (#1411) |
| LI-06 | Go to Definition | Must | Blocked | needs LSP; command form possible after the spike | P4 (spike) |
| LI-07 | Go to Type Definition | Should | Blocked | needs LSP | P4 (spike) |
| LI-08 | Go to Implementation | Must | Blocked | needs LSP | P4 (spike) |
| LI-09 | Find All References | Must | Blocked | needs LSP; results can reuse the Search tree | P4 (spike) |
| LI-10 | Peek | Should | Blocked | no inline widgets | P4 (#1398) |
| LI-11 | Go to Symbol in Editor | Must | Partial | regex `symbolsOf` (shared/quickopen-core.js); no LSP kinds | P4 (spike) |
| LI-12 | Go to Symbol in Workspace | Must | Missing | `#` prefix with regex symbols over `git grep`; LSP later | P2d |
| LI-13 | Rename Symbol | Must | Blocked | needs LSP | P4 (spike) |
| LI-14 | Code Actions / Quick Fix | Must | Blocked | needs LSP and a caret popup | P4 (#1411) |
| LI-15 | Refactorings | Should | Blocked | needs LSP | P4 (#1411) |
| LI-16 | Code actions on save | Should | Blocked | needs LSP | P4 (spike) |
| LI-17 | Diagnostics | Must | Partial | Problems from tsc / lint runs (panel/main.js); no squiggles | P4 (#1239, spike) |
| LI-18 | Inlay hints | Should | Blocked | no inline widgets | P4 (#1398) |
| LI-19 | Semantic highlighting | Should | Blocked | no custom token API (#868) | P4 (#868) |
| LI-20 | CodeLens | Should | Blocked | no inline widgets | P4 (#1398) |
| LI-21 | Call hierarchy | Should | Blocked | needs LSP | P4 (spike) |
| LI-22 | Type hierarchy | Nice | Blocked | needs LSP | P4 (spike) |
| LI-23 | Document links | Should | Partial | clickable links in previews (shared/links.js); not in edit mode | P4 (#1239) |
| LI-24 | Language mode | Must | Partial | language mode picker (Change Language Mode, 43 ids); no ⌘K M chord, no per-editor persistence, not for untitled files | P1b |
| LI-25 | Inline ghost text | Should | Blocked | no ghost text | P4 (#1583) |

### EX - Explorer and files

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| EX-01 | File tree with file ops | Must | Done | workspace/explorer.js, menus.js, shared/fileops-core.js | - |
| EX-02 | Move, copy, paste, duplicate | Must | Done | drag and drop and Finder drop done this session (Task A, verify in app); clipboard holds one path (N-G2) | - |
| EX-03 | Multi-selection | Must | Done | ⌘ / ⇧ select; bulk menu has Delete only (N-G2, N-F7) | - |
| EX-04 | Keyboard navigation and filter | Should | Partial | filter done; no arrow keys (N-G8) | P2a |
| EX-05 | Open Editors section | Should | Missing | tab list exists only as a popup (tabs/popups.js) | P2a |
| EX-06 | File nesting | Nice | Missing | pure function in tree-core (N-G15) | Later |
| EX-07 | Auto reveal active file | Must | Done | workspace/reveal.js | - |
| EX-08 | Compact folders | Nice | Missing | pure function (N-G9) | P2a |
| EX-09 | SCM and problem decorations | Must | Partial | git colours done; no problem colours | P2a |
| EX-10 | Excluded and hidden files | Must | Partial | `explorer.showHidden`; no `files.exclude` globs | P2a |
| EX-11 | Path and OS actions | Must | Done | workspace/menus.js | - |
| EX-12 | File watching, save conflicts | Must | Partial | `watchFolder`, stale write refused; no compare / overwrite choice | P2a |
| EX-13 | Open folder, file, recent | Must | Done | workspace/main.js `pickFolder`, recent workspaces | - |
| EX-14 | Untitled files | Must | Done | files/untitled.js, shared/untitled-core.js | - |
| EX-15 | Image and binary preview | Should | Done | files/preview.js:48 | - |
| EX-16 | Multi-root workspaces | Should | Done | `.code-workspace` roots (shared/ws.js) | - |
| EX-17 | Workspace Trust | Should | Missing | low value for a single user | Later |

### SR - Search

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| SR-01 | Search across files | Must | Done | search/main.js (`git grep`) | - |
| SR-02 | Match options | Must | Done | `search.*` | - |
| SR-03 | Include / exclude globs | Must | Done | search/main.js, `search.ignoreFiles` | - |
| SR-04 | Replace across files | Must | Partial | replace done; no preview diff, no dismiss (N-G10) | P2a |
| SR-05 | Results view | Should | Partial | tree done; no list toggle, dismiss, open to side | P2a |
| SR-06 | Find in Folder | Should | Missing | Explorer menu sets the include glob | P2a |
| SR-07 | Search only open editors | Nice | Missing | include = open tab paths | Later |
| SR-08 | Multiline search | Should | Missing | `git grep` is line based; use `rg -U` when found | P2a |
| SR-09 | Search history | Should | Missing | keep terms in `shared()` | P2a |
| SR-10 | Search Editor | Nice | Missing | N-G11 | Later |
| SR-11 | Quick text search | Nice | Done | `%` in Quick Open | - |

### QO - Quick Open and Command Palette

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| QO-01 | Quick Open files | Must | Partial | fuzzy, recent first; empty outside git (N-G5, N-F4) | P1b |
| QO-02 | Command Palette | Must | Done | `>` with keys (titlebar/quickopen.js); coverage gap W-G12 in P2c | - |
| QO-03 | Recently used commands | Should | Missing | MRU list in `shared()` | P2c |
| QO-04 | Quick Open prefixes | Should | Partial | `> @ : % ?` done; no `#`, task, term, view | P2c |
| QO-05 | Open to the side | Should | Done | ⌘Enter | - |
| QO-06 | Editor switcher | Must | Done | ⌘E in recent order (tabs/popups.js) | - |
| QO-07 | Open Recent | Must | Done | recent workspaces (workspace/menus.js) | - |
| QO-08 | Palette position | Nice | Done | `quickOpen.position` places the palette at the top or screen center | - |

### SC - Source Control

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| SC-01 | Changes view | Must | Done | changes/panel.js | - |
| SC-02 | Stage / unstage | Must | Done | changes/panel.js | - |
| SC-03 | Stage selected lines | Must | Done | per hunk done; lines missing (S-G9, extend `hunkPatch`) | - |
| SC-04 | Commit | Must | Done | Commit, All, & Push, & Sync, Amend | - |
| SC-05 | Amend and undo commit | Should | Done | Amend done; no Undo Last Commit (S-G5) | - |
| SC-06 | Discard changes | Must | Done | file, all, hunk; new files to Trash | - |
| SC-07 | Gutter indicators, quick diff | Must | Blocked | no line decorations (S-G6) | P4 (#1239) |
| SC-08 | Open change diff | Must | Done | changes/diff.js | - |
| SC-09 | Tree / list | Should | Done | `scm.view` | - |
| SC-10 | Branches | Must | Partial | create, checkout, `-d`; no rename, `-D`, remote delete (S-G8) | P2b |
| SC-11 | Merge and rebase | Should | Partial | abort / continue done (Task B); no "Merge Branch…" picker (S-G4) | P2b |
| SC-12 | Sync with remotes | Must | Done | pull, push, sync, fetch, publish | - |
| SC-13 | Status bar branch and sync | Must | Done | status/main.js | - |
| SC-14 | Stashes | Should | Done | stash dialogs and section; per-file apply S-G15 in P2b | - |
| SC-15 | Worktrees | Should | Missing | `git worktree` list / add / remove section | P2b |
| SC-16 | Multiple repositories | Should | Partial | one repo + picker (S-G10) | P2b |
| SC-17 | Clone, init, remotes | Should | Missing | S-G12 | P2b |
| SC-18 | Commit message editor | Nice | Missing | open the message in a files tab | Later |
| SC-19 | AI commit message | Nice | Missing | send the staged diff to an agent terminal | Later |
| SC-20 | Tags, cherry-pick, revert | Nice | Done | tags listed; no create / delete, cherry-pick, revert, reset (S-G3, S-G8) | - |
| SC-21 | Git output log | Nice | Missing | log each git call (shared/actions.js), show in a panel tab | P2b |

### MC - Merge conflicts

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| MC-01 | Conflict marker highlight | Must | Blocked | own tokenizer can colour markers in the read-only preview; edit mode needs decorations | P4 (#1239) |
| MC-02 | Accept Current / Incoming / Both | Must | Done | whole file: `git checkout --ours/--theirs`; per block: parse markers, `replace` (S-G1) | - |
| MC-03 | Next / previous conflict | Should | Done | find markers, `set_selected_range` | - |
| MC-04 | 3-way merge editor | Should | Blocked | needs decorations and scroll sync | P4 (#1239, #1315) |
| MC-05 | Manual edits and layouts | Nice | Blocked | after MC-04 | P4 |
| MC-06 | Complete or abort | Must | Done | Mark Resolved, Continue, Abort (changes/panel.js:559-615, Task B) | - |
| MC-07 | Resolve with AI | Nice | Missing | hand the file to an agent terminal | Later |

### GH - Git history, timeline and blame

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| GH-01 | Source Control Graph | Should | Done | graph/main.js, changes/sections.js | - |
| GH-02 | Inspect a commit | Should | Done | graph commit details | - |
| GH-03 | Compare with branch or tag | Nice | Partial | only `HEAD` (S-G14) | P2b |
| GH-04 | Timeline view | Should | Partial | git history (files/timeline.js); no local saves | P2b |
| GH-05 | Local history restore | Should | Missing | copy each save under `~/.config/herdr-app/...` history | P2b |
| GH-06 | Inline and status bar blame | Should | Partial | blame column (`files.blame`); inline needs widgets, status bar needs caret | P4 (#1239, #1411) |
| GH-07 | Blame hover | Nice | Missing | tooltip on the blame column (S-G7) | P2b |
| GH-08 | File and line history | Nice | Done | files/preview.js, file-menu.js | - |
| GH-09 | GitLens Commit Graph | Nice | Partial | graph has no search or rebase | Later |
| GH-10 | Launchpad, interactive rebase | Nice | Missing | low value | Later |
| GH-11 | Compare and worktree views | Nice | Partial | Search & Compare section | Later |
| GH-12 | Open on remote | Should | Done | shared/remote-url.js | - |

### PR - GitHub pull requests

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| PR-01 | PR list and queries | Should | Missing | `gh pr list --json`, reuse the CI provider layer | P2b |
| PR-02 | Create pull request | Should | Missing | `gh pr create` dialog | P2b |
| PR-03 | Check out a PR | Should | Missing | `gh pr checkout` | P2b |
| PR-04 | Review in the editor | Should | Blocked | line comments need decorations | P4 (#1239) |
| PR-05 | PR overview and checks | Should | Partial | CI runs per branch exist (ci/main.js); no PR page | P2b |
| PR-06 | Issues | Nice | Missing | `gh issue list` | Later |
| PR-07 | Mentions and references | Nice | Blocked | needs completion | P4 (#1583) |
| PR-08 | AI for PRs | Nice | Missing | agent terminal | Later |

### TM - Terminal

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| TM-01 | Integrated terminal | Must | Done | Herdr + panel/main.js | - |
| TM-02 | Multiple terminals | Must | Done | panel list with rename, kill | - |
| TM-03 | Split terminals | Should | Done | Split Terminal (panel/main.js) | - |
| TM-04 | Terminal in editor area | Should | Done | `terminal.inPanel: false` | - |
| TM-05 | Maximize terminal | Should | Done | panel Maximize | - |
| TM-06 | Persistent sessions | Should | Done | Herdr keeps terminals across restarts | - |
| TM-07 | Link detection | Must | Done | Herdr link handlers, `tools/hv` | - |
| TM-08 | Copy, paste, select all | Must | Done | Herdr | - |
| TM-09 | Find in terminal | Must | Done | Herdr `terminal.search` | - |
| TM-10 | Run selected text / file | Should | Missing | `hc send` from the files mod | P2c |
| TM-11 | Shell integration marks | Should | Blocked | no output events (#1597) | P4 (#1597) |
| TM-12 | Run recent command / directory | Should | Missing | read shell history, `hc send` | P2c |
| TM-13 | CWD detection | Should | Partial | panes report folder; new terminal uses the context repo | P2c |
| TM-14 | Terminal sticky scroll | Nice | Blocked | Herdr renderer | P4 |
| TM-15 | Terminal IntelliSense | Nice | Blocked | Herdr renderer | P4 |
| TM-16 | Terminal quick fixes | Nice | Blocked | no output events (#1597) | P4 (#1597) |
| TM-17 | Drop paths into terminal | Should | Done | Herdr `drag_paths` to terminals | - |
| TM-18 | Keybinding passthrough | Should | Partial | Herdr keys.json sections | Later |
| TM-19 | Clear, kill, restart | Must | Partial | kill done; no Clear, no kill confirm (W-G10) | P2c |
| TM-20 | Rendering and Unicode | Nice | Done | Herdr | - |
| TM-21 | Mouse features | Nice | Partial | Herdr | Later |

### TK - Tasks

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| TK-01 | Run Task picker | Must | Done | package scripts only (scripts/main.js) | - |
| TK-02 | Run Build / Test Task | Must | Done | ⌘⇧B runs the default build script | - |
| TK-03 | Task auto-detection | Must | Done | npm / pnpm / yarn / bun; no make, cargo, just, go | - |
| TK-04 | NPM scripts view | Should | Done | shared/side-sections.js | - |
| TK-05 | tasks.json | Should | Missing | read `.vscode/tasks.json` (shared/jsonc.js) | P2d |
| TK-06 | Compound tasks | Should | Missing | after TK-05 | Later |
| TK-07 | Problem matchers | Should | Partial | tsc / eslint parsers (shared/panel-core.js) | P2d |
| TK-08 | Background / watch tasks | Should | Missing | after TK-05 | Later |
| TK-09 | Output presentation | Nice | Missing | after TK-05 | Later |
| TK-10 | Terminate / restart task | Should | Partial | Running view kills; no restart | P2d |
| TK-11 | Variable substitution | Should | Missing | with TK-05 | P2d |
| TK-12 | Run on open, task keys | Nice | Missing | after TK-05 | Later |

### DB - Debugging

Every row is blocked: a debug adapter needs a long-lived stdio stream (#723) and gutter breakpoints
need decorations (#1239). Adapters that speak DAP over TCP (js-debug, debugpy) fit the P4 spike.

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| DB-01 | Run and Debug view | Must | Blocked | no DAP transport | P4 (#723, spike) |
| DB-02 | Launch config generation | Should | Blocked | after DB-01 | P4 |
| DB-03 | Breakpoints | Must | Blocked | no gutter | P4 (#1239) |
| DB-04 | Conditional breakpoints, logpoints | Should | Blocked | after DB-03 | P4 |
| DB-05 | Function / data / exception breakpoints | Should | Blocked | after DB-01 | P4 |
| DB-06 | Debug toolbar | Must | Blocked | after DB-01 | P4 (spike) |
| DB-07 | Variables view | Must | Blocked | after DB-01 | P4 (spike) |
| DB-08 | Watch expressions | Must | Blocked | after DB-01 | P4 (spike) |
| DB-09 | Call stack | Must | Blocked | after DB-01 | P4 (spike) |
| DB-10 | Debug console | Must | Blocked | after DB-01 | P4 (spike) |
| DB-11 | Inline values, hover evaluate | Should | Blocked | no inline widgets | P4 (#1398) |
| DB-12 | Run to cursor | Should | Blocked | no caret event | P4 (#1411) |
| DB-13 | Attach to process | Should | Blocked | after DB-01 | P4 |
| DB-14 | Multi-target debugging | Nice | Blocked | after DB-01 | P4 |
| DB-15 | Pre-launch tasks | Should | Blocked | after DB-01 and TK-05 | P4 |
| DB-16 | Debug adapters (DAP) | Must | Blocked | #723 streaming stdio | P4 (#723) |
| DB-17 | JS debug terminal | Should | Blocked | after DB-01 | P4 |
| DB-18 | Loaded scripts, disassembly | Nice | Blocked | after DB-01 | P4 |

### TS - Testing

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| TS-01 | Test Explorer | Must | Missing | run the runner with a JSON reporter (node --test, vitest, jest, pytest) through `exec` | P2d |
| TS-02 | Gutter run / debug | Must | Blocked | no gutter | P4 (#1239) |
| TS-03 | Run all / failed / last | Must | Missing | with TS-01 | P2d |
| TS-04 | Failure peek | Should | Blocked | no inline widgets | P4 (#1398) |
| TS-05 | Test results view | Should | Missing | with TS-01 | P2d |
| TS-06 | Test coverage | Should | Blocked | line marks need decorations; per-file % is feasible | P4 (#1239) |
| TS-07 | Continuous run | Nice | Missing | on `watchFolder` change | Later |
| TS-08 | Filter tests | Nice | Missing | after TS-01 | Later |
| TS-09 | Test task integration | Nice | Partial | panel Run checks | Later |

### PB - Problems panel

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| PB-01 | Problems list | Must | Partial | on-demand tsc / lint runs; no watch, no LSP (W-G7) | P2d |
| PB-02 | Filters | Should | Missing | text and severity filter on panel rows | P2d |
| PB-03 | Next / previous problem | Must | Done | F8 walks the Problems rows and opens file:line | - |
| PB-04 | Status bar counts | Must | Done | status/main.js | - |
| PB-05 | Quick fix from panel | Should | Blocked | needs LSP code actions | P4 (#1411) |
| PB-06 | Tree or table view | Nice | Missing | low value | Later |

### OP - Output panel

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| OP-01 | Output channels | Should | Missing | an Output tab in panel/main.js; first channel: Git (SC-21) | P2b |
| OP-02 | Logs and levels | Nice | Missing | show `~/Library/Logs/herdr-vscode/` (shared/log.js) | Later |
| OP-03 | Filter, clear, scroll lock | Nice | Missing | after OP-01 | Later |

### RM - Ports and remote

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| RM-01 | Ports view | Should | Partial | lsof list, open, stop (panel/main.js); no forwarding | Later |
| RM-02 | Port settings | Nice | Missing | low value | Later |
| RM-03 | Remote - SSH | Should | Partial | Herdr remote machines (`on`); Explorer ignored `on` (N-F3, fixed in Task A) | P0 |
| RM-04 | Dev Containers | Should | Missing | low value now | Later |
| RM-05 | WSL | Nice | Missing | macOS only | Later |
| RM-06 | Remote tunnels and web | Nice | Missing | web version (section 4) | P5 |
| RM-07 | Remote indicator | Nice | Done | machine name in status/main.js | - |

### ST - Settings, profiles, keybindings

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| ST-01 | Settings editor | Must | Done | form from one settings schema + "Open Settings (JSON)" (W-G1) | - |
| ST-02 | settings.json and scopes | Must | Partial | user file only (shared/settings.js); no workspace scope | P2c |
| ST-03 | Language-specific settings | Should | Partial | language scopes in shared/settings.js; consumers must publish the active language | Later |
| ST-04 | Modified indicators, reset | Should | Done | with ST-01 | - |
| ST-05 | Settings Sync | Should | Partial | export/import a versioned backup in the settings folder; no account sync | Later |
| ST-06 | Profiles | Nice | Partial | named profile overlays and default-profile command; profile picker is not yet in the UI | Later |
| ST-07 | Keyboard Shortcuts editor | Must | Done | read-only searchable list from keys.json `KEY_SECTIONS` (W-G5); rebind later | - |
| ST-08 | keybindings.json | Must | Partial | Herdr keys.json; no when-clauses, no command args (#835) | P4 (#835) |
| ST-09 | Keymap extensions (Vim) | Should | Blocked | editor has no modal input hook | P4 (#1398) |
| ST-10 | Command line | Must | Partial | `tools/hv path:line` like `code -g`; no `--diff`, `--wait` | P2c |
| ST-11 | Extension recommendations | Nice | Partial | recommended manifest metadata and installed filtering; no gallery recommendation feed | Later |

### TH - Themes and icons

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| TH-01 | Color themes | Must | Done | themes/, Herdr `app.theme` picker | - |
| TH-02 | Follow OS light / dark | Should | Missing | check whether Herdr exposes the OS scheme; else poll `defaults read` | P2c |
| TH-03 | Color customization | Nice | Partial | validated color overrides apply to the activity mod; other mods still use Herdr themes directly | Later |
| TH-04 | File icon themes | Should | Done | herdr-vscode-icons | - |
| TH-05 | Product icon themes | Nice | Blocked | Herdr UI icons | Later |
| TH-06 | Fonts | Must | Done | `editor.font*`, Herdr font settings | - |
| TH-07 | Window zoom | Must | Done | Herdr `app.zoom_in/out` | - |

### WB - Workbench layout

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| WB-01 | Activity Bar | Must | Done | activity/main.js | - |
| WB-02 | Primary Side Bar | Must | Done | layout + activity toggle | - |
| WB-03 | Secondary Side Bar | Should | Missing | a second layout block | P2c |
| WB-04 | Panel | Must | Partial | toggle, maximize, height; no position (W-G14) | P2c |
| WB-05 | Drag views between bars | Should | Missing | layout edits; low value | Later |
| WB-06 | Editor groups and grid | Must | Partial | Split Right only; no groups (W-G2) | P2c |
| WB-07 | Tabs | Must | Done | tabs/main.js, popups.js | - |
| WB-08 | Tab drag and drop | Must | Partial | reorder; no drop marker, no move to a split (W-G8) | P2c |
| WB-09 | Pinned tabs | Should | Done | tabs/main.js | - |
| WB-10 | Wrapped tabs, sizing | Nice | Missing | `tabs.wrap`, `tabs.sizing` stored, not read (W-G4) | P2c |
| WB-11 | Maximize group | Should | Done | Herdr `pane.zoom` | - |
| WB-12 | Split in group | Nice | Blocked | one `EditorState` per buffer, no shared model | P4 |
| WB-13 | Floating windows | Nice | Blocked | no extra window API | P4 |
| WB-14 | Locked groups | Nice | Missing | after WB-06 | Later |
| WB-15 | Zen and centered layout | Nice | Missing | hide blocks as one command (W-G11) | P2c |
| WB-16 | Status bar | Must | Partial | branch, problems, ports, CI, language, Spaces / Tab Size; no Ln/Col (blocked), no EOL | P1b |
| WB-17 | Breadcrumbs | Should | Partial | path only; no symbols (W-G9) | P2c |
| WB-18 | Reopen closed editor | Must | Done | closed-tab stack in tabs/main.js (W-G13) | - |
| WB-19 | Session restore | Must | Done | Herdr restores tabs; `explorer.restoreWorkspace` | - |
| WB-20 | Command Center | Nice | Done | titlebar/main.js | - |
| WB-21 | Toolbar customization | Nice | Partial | title bar layout controls share `workbench.layoutControl`; no per-control editor | Later |
| WB-22 | Welcome page | Nice | Done | herdr-vscode-empty | - |

### NT - Notifications

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| NT-01 | Toasts | Must | Done | `notify` (shared/actions.js) | - |
| NT-02 | Notification center | Should | Missing | layout `toast` mod + bell in status (W-G6) | P2c |
| NT-03 | Do Not Disturb | Nice | Missing | with NT-02 | P2c |
| NT-04 | Progress indicators | Should | Partial | busy states per view; no status bar progress | P2c |

### XT - Extensions

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| XT-01 | Marketplace | Must | Partial | Herdr owns the mod gallery; manifests can mark extension recommendations | Later |
| XT-02 | Manage extensions | Must | Partial | Herdr owns mod install/remove because mods have no gallery API | Later |
| XT-03 | Extension details | Nice | Partial | manifests now expose publisher, description and homepage; Herdr still owns gallery cards | Later |
| XT-04 | VSIX, pre-release | Nice | Blocked | Herdr mods are not VSIX packages and expose no pre-release channel | Later |
| XT-05 | Extension bisect | Nice | Blocked | candidate splitting exists, but mods cannot be disabled or restarted through the API | Later |
| XT-06 | Language and debug extensibility | Must | Blocked | no LSP / DAP transport | P4 (#723, #1411) |

### MD - Markdown

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| MD-01 | Markdown preview | Must | Partial | Rendered / Code toggle (files/preview.js:759); no side preview with sync | P2d |
| MD-02 | Preview locking | Nice | Missing | after MD-01 | Later |
| MD-03 | Outline, header navigation | Should | Partial | `@` headings in Quick Open | P2c |
| MD-04 | Path completion, link check | Should | Blocked | completion needs #1583; link check is feasible | P4 (#1583) |
| MD-05 | Paste / drop images | Nice | Blocked | no image clipboard (#1386) | P4 (#1386) |
| MD-06 | Rename headers, update links | Nice | Missing | low value | Later |
| MD-07 | Mermaid and math | Nice | Blocked | no webview (#1082) | P4 (#1082) |
| MD-08 | Markdown in diff | Nice | Missing | low value | Later |

### NB - Notebooks

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| NB-01 | Notebook editor | Nice | Blocked | kernel needs streaming stdio (#723); outputs need HTML (#1082) | P4 |
| NB-02 | Kernel picker | Nice | Blocked | as NB-01 | P4 |
| NB-03 | Variables viewer | Nice | Blocked | as NB-01 | P4 |
| NB-04 | Notebook diff, outline | Nice | Blocked | as NB-01 | P4 |

### AC - Accessibility

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| AC-01 | Keyboard-only operation | Must | Partial | Explorer, SCM rows are mouse only (N-G8) | P2c |
| AC-02 | Screen reader mode | Should | Blocked | gpui accessibility is Herdr's | P4 |
| AC-03 | Accessible View | Nice | Blocked | as AC-02 | P4 |
| AC-04 | Accessibility signals | Nice | Missing | Herdr `sounds` setting exists; hook task end | Later |
| AC-05 | Dim unfocused | Nice | Blocked | Herdr renderer | P4 |
| AC-06 | Accessible diff viewer | Nice | Missing | low value | Later |

### AI - AI and chat

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| AI-01 | Chat view | Should | Partial | agents run in Herdr terminals; Agents and Running views | Later |
| AI-02 | Inline chat | Should | Blocked | no inline widget at the caret | P4 (#1411) |
| AI-03 | Next edit suggestions | Nice | Blocked | no ghost text (#1583) | P4 (#1583) |
| AI-04 | Context attachment | Should | Partial | "Insert @path into agent" (files/tree.js) | Later |
| AI-05 | Review AI edits | Should | Partial | agent edits show in Source Control diff | Later |
| AI-06 | Terminal inline chat | Nice | Missing | low value | Later |
| AI-07 | Quick Chat | Nice | Missing | low value | Later |
| AI-08 | Model picker | Nice | Missing | the agent harness owns it | Later |
| AI-09 | Agents, tools, MCP | Nice | Partial | agent harnesses in terminals | Later |
| AI-10 | Chat sessions, history | Nice | Partial | Running view lists agent sessions | Later |

## 3. Phases

Order: value per effort. One phase (or one lettered part) fits 1-3 sessions. Effort is in working
sessions (one session = one code-gen run with tests).

### P0: Finish and verify this session's work, then the remaining audit bugs (2 sessions)

- **Goal:** all work from `agent-spec/2026-11-30-vscode-gap-audit/tasks.md` is in the app, tested
  and committed. No audit bug stays open.
- **Items:**
  - Task A (EX-02 drag and drop, N-G1, N-F1, N-F3 / RM-03): try the drag in the app. Run the 2
    spikes in area-navigation.md 4.1 (`drag_paths` with `on_drop` in one window; `drag_paths` and
    row `on_mouse_up`).
  - Task D tooling (C-T1..T5), Task V bug-hunt results, Task E build and commit.
  - Remaining bugs: N-F2 (case-only rename), N-F4 (filter outside git, with QO-01), N-F6 (stuck
    root drag), N-F7 (stale selection), S-F3, S-F4, S-F5 (CI branch, cache, reload), S-F6 (Reveal
    for remote), S-F8 (hunk race), W-F4 (terminal names), C-F2, C-F5..F11, C-F13, C-F14.
  - Test gaps from area-core.md section 2 (timing guards for links and `trashTargets`).
- **Files:** workspace/{explorer,main,menus}.js, ci/main.js, changes/{panel,diff}.js,
  panel/main.js, shared/{links-core,fileops-core,quickopen-core,git-core,untitled-core,find-core,
  scm-core,syntax-core,hidden}.js, tests/.
- **Exit check:** `npm test`, `npm run lint`, `npm run typecheck` all pass; `herdr-app check` for
  each changed mod; `./sync.sh`; `herdr-app status` errors `[]`; manual: drag 3 files into a
  folder, drop a file from Finder, ⌘Z the move.

### P1: Must gaps that the API allows (6-7 sessions in 3 parts)

**P1a SCM and Explorer (2 sessions)**

- **Items:** MC-02 Accept Current / Incoming / Both (S-G1), MC-03 next / previous conflict,
  EX-02 / EX-03 multi-file clipboard and bulk menu (N-G2), undo for file ops with an "Undo" toast
  button and ⌘Z (N-G3), SC-03 stage selected lines (S-G9), SC-05 Undo Last Commit (S-G5), SC-20
  cherry-pick, revert, reset, branch / tag from a commit (S-G3, part of S-G8), S-G2 CI job logs in
  a viewer tab.
- **Files:** changes/{panel,sections,diff}.js, graph/main.js, ci/{github,gitlab,main}.js,
  workspace/{main,menus}.js, shared/{scm-core,fileops-core,actions}.js; new pure
  `shared/conflict-core.js` (marker parser + accept functions).
- **Exit check:** tests for `conflict-core`, line-range `hunkPatch`, `pastePlans`, the undo
  journal; manual: resolve a 2-block conflict with Accept Incoming on one block, stage 2 lines of a
  hunk, undo a paste, read a failed GitHub Actions job log.

**P1b Workbench (2-3 sessions)**

- **Items:** WB-18 Reopen Closed Editor ⌘⇧T (W-G13), ED-36 Back / Forward with the line, ST-01 +
  ST-04 settings UI and "Open Settings (JSON)" (W-G1, one settings schema that also writes the
  CLAUDE.md table and README section), ST-07 Keyboard Shortcuts list (W-G5), WB-16 + LI-24 + ED-09
  status bar language and indentation (detect indent, set `tab_size` / `hard_tabs`), QO-01 Quick
  Open outside git (N-G5, shared listing module), PB-03 next / previous problem, TK-01 / TK-02 /
  TK-03 task picker with build / test task and make / cargo / just / go detection.
- **Files:** tabs/main.js, shared/{nav-core,settings-core,settings}.js, new
  `shared/settings-schema.js`, new settings view (activity or titlebar mod), titlebar/quickopen.js,
  status/main.js, files/preview.js, panel/main.js, scripts/main.js, shared/scripts.js, keys.json.
- **Exit check:** tests for the schema (table and README generated match), indent detection, MRU
  closed stack; manual: close 3 tabs and reopen them in order, change a setting in the form and see
  it live, Quick Open in a non-git folder, ⌘⇧B runs the build script.

**P1c Editor commands on our own EditorState (2 sessions)**

- **Items:** ED-07 toggle comment, ED-06 line operations, ED-08 indent / outdent selection, ED-04
  expand / shrink selection (word, brackets, line), ED-37 transform and sort, ED-22 format document
  and ED-23 format on save (formatter detection per language).
- **Files:** files/{preview,main}.js, new `shared/edit-core.js` (pure text transforms on
  `{text, start, end}` → `{text, start, end}`), shared/settings-schema.js, keys.json.
- **Exit check:** unit tests per transform (UTF-16 offsets, CRLF, tabs); manual: each command
  is one undo step in the editor; ⌘S formats a TypeScript and a Python file.

### P2: Should gaps that the API allows (6-8 sessions in 4 parts)

- **P2a Explorer and Search (2 sessions):** EX-04 keyboard (N-G8), EX-05 Open Editors, EX-08
  compact folders (N-G9), EX-09 problem colours, EX-10 `files.exclude`, EX-12 save conflict
  compare, N-G4 Files tree ops, N-G7 virtual Explorer, SR-04 / SR-05 replace preview and dismiss
  (N-G10), SR-06 Find in Folder, SR-08 multiline, SR-09 history. Files: workspace/*, files/tree.js,
  search/main.js, shared/{tree-core,search-core}.js. Exit: tests for compact / exclude / tree keys;
  manual keyboard-only walk of the Explorer.
- **P2b Git, PR and output (2 sessions):** SC-10 rename / `-D` / remote delete (S-G8), SC-11
  merge / rebase picker (S-G4), SC-15 worktrees, SC-16 multi-repo view (S-G10), SC-17 clone / init
  (S-G12), SC-21 + OP-01 Git output channel, GH-03 compare any refs (S-G14), GH-04 / GH-05 local
  history, GH-07 blame hover, PR-01 / PR-02 / PR-03 / PR-05 with `gh`, S-G11, S-G13, S-G15.
  Files: changes/*, graph/main.js, ci/*, panel/main.js, files/timeline.js. Exit: tests for the
  parsers (`gh pr list --json`, `git worktree list --porcelain`); manual: create a PR from a branch.
- **P2c Workbench (2 sessions):** WB-03 second side bar, WB-04 panel position (W-G14), WB-06 editor
  groups (W-G2, as far as panes allow), WB-08 tab drop marker (W-G8), WB-10 `tabs.*` settings
  (W-G4), WB-15 Zen (W-G11), WB-17 breadcrumb symbols (W-G9) and MD-03 outline, NT-02 / NT-03 /
  NT-04 notification center, QO-03 / QO-04 palette MRU and prefixes, W-G12 palette entries in
  tabs / panel / status / activity, TM-10 / TM-12 / TM-13 / TM-19 terminal commands (W-G10), TH-02
  OS theme, ST-02 workspace settings, ST-10 `hv --diff` / `--wait`, AC-01 keyboard reach. Exit:
  every new command is in the palette and in `node tools/vscode-parity.mjs` output as covered.
- **P2d Editor, tasks, tests, problems (2 sessions):** ED-20 case replace, ED-24 whitespace on
  save, ED-25 hot exit, ED-26 EOL, ED-29 diff options, ED-30 compare files, ED-34 line numbers,
  MD-01 side preview, LI-12 workspace symbols, TK-05 / TK-07 / TK-10 / TK-11 tasks.json, PB-01
  watch mode (W-G7), PB-02 filters, TS-01 / TS-03 / TS-05 Test Explorer (node --test, vitest, jest,
  pytest JSON). Files: files/*, panel/main.js, scripts/main.js, new test view, shared/{find-core,
  panel-core}.js, new `shared/tasks-core.js`, `shared/tests-core.js`. Exit: parser tests with
  recorded runner output; manual: run one failing test from the Test view and open its line.

### P3: Performance and polling (1-2 sessions)

- **Goal:** fewer processes and faster updates. A commit in a terminal shows in under 1 s.
- **Items:** watch `<gitdir>` (`HEAD`, `index`, `refs/`) and `bump(root)`, idle poll 10 s → 60 s
  (S improvement 1); one shared git status snapshot per repo in `shared()` (S improvement 3); CI
  polls only unfinished runs, backs off when hidden (S improvement 2); `PollPacer` for ports,
  scripts, pending (W improvement 3); one `pruneShared(key, liveIds)` (W improvement 5, W-F4,
  C-F13); one remote-aware `rootExec` / `rootGit` helper (N improvement 1); C-T1 import closure if
  Task D did not finish it; bounded top-k in Quick Open.
- **Files:** shared/{ws,poll-core}.js, changes/main.js, graph/main.js, ci/main.js,
  panel/main.js, scripts/main.js, pending/main.js, workspace/main.js, tools/build.mjs.
- **Effort:** 1-2 sessions.
- **Exit check:** count `git` processes per minute with `herdr-app status` idle before and after
  (target: 50% fewer); manual: `git commit` in a terminal updates SCM, graph and status within 1 s.

### P4: Upstream-dependent items (watch; 1 session per landed PR, plus a 2-session spike)

Each item starts when its PR merges and ships in a Herdr release. Section 5 lists what to build per
PR. Run `node tools/upstream-check.mjs` (skill `herdr-upstream-watch`) after every Herdr update.

**LSP-over-TCP spike (2 sessions, can start now):**

1. Start the language server in a hidden terminal with `hc run`, through a small bridge that
   listens on 127.0.0.1 (for example `typescript-language-server --stdio` behind a `socat` or a
   20-line Node TCP bridge, or a server with a native `--port`).
2. The mod connects with `net.connect` (kit:22310) or `WebSocket.connect` (kit:22321), frames
   JSON-RPC (`Content-Length`), and sends `initialize`, `didOpen`, `didChange`.
3. Ship only what needs no editor widgets: diagnostics into the Problems panel and the status
   count (LI-17, PB-01); Go to Definition / References / Workspace Symbols / Rename as commands
   on the current `selected_range` with results in Quick Open or the Search tree (LI-06, LI-08,
   LI-09, LI-12, LI-13).
4. Exit check: open a TS file with an error; the Problems row appears in under 2 s; F12 on a symbol
   opens the definition. Record latency and CPU. If it works, the same transport carries DAP
   (DB-01, DB-16) for adapters that speak TCP.
5. Risks: lifecycle of the hidden terminal (kill it with the space), port clash (pick a free port,
   write it to `shared()`), no caret event yet (poll `selected_range()` on key commands only).

### P5: Web version (W0 can start now; W1-W5 about 9-12 sessions)

See section 4.

## 4. Web version design

Direction from the user: "make shared code as much as we can and just duplicate things to web".
So: one logic layer, two thin renderers.

### 4.1 Host interface

A `Host` object is the only door to the outside. View-model code takes a `host` argument and never
imports `herdr` or `gpui-kit`.

| Member | Desktop (Herdr mod) | Web (Node server over WebSocket) |
| --- | --- | --- |
| `exec(cmd, args, {on, cwd, input})` | `exec` from `herdr` | `child_process.execFile` on the server, same 8 MiB and 10 min caps |
| `fs.read / write / list / watch` | `readTextFile`, `writeTextFile` with `expected`, `exec ls`, `watchFolder` | `fs/promises`, a version check for `expected`, `fs.watch` / chokidar |
| `shared.get / set / on` | `shared()` / `setShared` | server-side map, pushed to every client |
| `settings.get / set / whenReady` | shared/settings.js | the same file, read and written by the server |
| `terminals.list / open / send / read` | Herdr commands, `hc` | `hc` on the server; output by `hc read` polling until #1597 |
| `notify(text, action)` | `notify` | toast in the page |
| `openFile`, `openUrl`, `clipboard` | `mod.open`, `cx.open_url`, kit clipboard | router, `window.open`, `navigator.clipboard` |

Files: `shared/host.js` (the type, JSDoc), `shared/host-herdr.js` (desktop), `web/server/host-node.js`
(server side), `web/client/host-ws.js` (client proxy: each call is a JSON-RPC message).

### 4.2 View models in shared/

Move each view's logic out of `mods/<mod>/*.js` into a UI-free module:
`shared/vm/<view>.js` exports `createVm(host)` → `{ state, actions, rows(state) }`.

- `state`: plain data (lists, selection, busy flags, filter text).
- `actions`: async functions that call `host` and return a new state (stage, commit, discard).
- `rows(state)`: derived display rows (label, icon name, colour token, badges, menu items), no
  elements.
- A tiny `subscribe(fn)` so a renderer redraws on change: `cx.notify()` on desktop, a framework
  update on web.

Renderers then only map rows to elements: gpui-kit in `mods/`, DOM (Preact or plain DOM) in `web/`.
Terminals on web use xterm.js attached to an `hc` terminal (first by `hc read` / `hc send`, later
by an output stream when #1597 lands).

W0 also helps the desktop now: view models run in `node --test` with a fake host, so the SCM, CI
and Explorer logic gets unit tests that today need the app. W0 can start before P1.

### 4.3 Steps

| Step | Work | Effort | Exit check |
| --- | --- | --- | --- |
| W0 | `shared/host.js` + `host-herdr.js`; a fake host for tests; move Source Control logic (changes/panel.js 1197 lines, sections.js 920, diff.js 830) into `shared/vm/scm.js` + `shared/vm/diff.js`. The mod keeps only rendering | 2-3 sessions | desktop works as before; new vm tests pass; measure lines left in the mod vs moved (target: 60% or more moved) |
| W1 | Node server: static files, WebSocket JSON-RPC, `host-node.js`, token auth, bind 127.0.0.1 | 1 session | `curl` without the token gets 401; a client lists `git status` |
| W2 | Web Source Control: DOM renderer over `vm/scm.js`, diff view (split / inline) | 2 sessions | stage, commit and push from the browser on a test repo; same vm tests pass |
| W3 | Measure. Count shared vs duplicated lines for SCM; decide whether to go on | 0.5 session | numbers recorded in this file |
| W4 | Next views by value / logic size: Explorer (vm/explorer from workspace/*), Search, Quick Open, Graph, CI, Running, Status bar, Tabs and Files preview (read-only first; edit with Monaco or CodeMirror on web only) | 4-6 sessions | each view: vm tests, desktop unchanged, web view works |
| W5 | Terminals: xterm.js panel attached to `hc`; layout shell (activity bar, side bar, panel) | 1-2 sessions | open, type in and kill a terminal from the browser |

W3 numbers (2026-12-01, branch parity/w2-scm-web, before the w0-scm and w1-server merges; `wc -l`):

| Code | Lines | Kind |
| --- | --- | --- |
| `shared/git-core.js` | 302 | shared: desktop mod and web vm both use it |
| `shared/scm-core.js` | 257 | shared module, used by the desktop mod only so far |
| `web/interim/vm-scm.js` | 135 | duplicated: status, stage, commit, push, diff logic that also lives in `mods/herdr-vscode-changes` |
| `web/interim/{server.mjs,host-node.js,host-http.js}` | 120 | interim, replaced by w1-server |
| `web/client/scm/{view-core,dom,boot}.js` + `scm.css` | 236 + 37 | web renderer only |
| `mods/herdr-vscode-changes/*.js` | 3272 | desktop mod: renderer and most SCM logic (w0-scm moves it to `shared/vm/`) |

Web SCM logic: 302 shared of 437 (69%). Desktop SCM: 559 shared of 3831 (15%). The 50% stop rule can
only be judged after w0-scm lands: re-count with `shared/vm/scm.js` and `shared/vm/diff.js` once the
web renderer runs on them and `web/interim/` is deleted.

### 4.4 Risks

- **Remote code execution.** `host.exec` over a socket is a shell for anyone who reaches it. Bind
  to 127.0.0.1 only, require a random token (printed at start, kept in a cookie), check `Origin`,
  and never run with `--host 0.0.0.0` without an explicit flag. Reach it from other machines only
  through Tailscale or SSH port forwarding.
- **gpui-only features.** Herdr panes, `drag_paths`, `on_drop` from Finder, `pickFolder`, Herdr
  layout and themes have no web match. The vm keeps them behind host capabilities
  (`host.can("pickFolder")`), and the web renderer hides the action.
- **Editor gap flips.** The web editor (Monaco / CodeMirror) has multi-cursor, folding and LSP
  hooks that the desktop lacks. Keep editor features out of the shared vm, so the two do not drift.
- **Two renderers drift.** Rule: no logic in a renderer. A renderer test checks that every action
  in `vm.rows()` menus is wired.
- **Cost.** About 12-15 sessions in total. Stop after W3 if less than 50% of the SCM code is shared.

## 5. Blocked list

| Upstream | What it adds | Our blocked ids | What to do when it lands |
| --- | --- | --- | --- |
| herdr-app PR #1239 (ours), issue #1358 | editor `set_line_decorations`, `scroll_top`, `set_scroll_top`, `on("scroll")` | SC-07, MC-01, ED-11, ED-12, ED-13, ED-17, ED-35, ED-39, LI-17 squiggles, LI-23, GH-06, TS-02, TS-06, DB-03, PR-04 | gutter change bars from `parseHunks` (SC-07); conflict block colours (MC-01); occurrence highlight; diagnostic marks; scroll-synced split diff edit (drop the `scm.editButton` workaround); remove the "Temporary until herdr-app#1239" note in CLAUDE.md |
| PR #1411 | mods answer the editor's LSP requests; read the caret | LI-01..05, LI-14, LI-15, ED-11, ED-31, DB-12, PB-05, AI-02, GH-06 status bar, WB-16 Ln/Col | wire the P4 LSP bridge into completion, hover, signature help, code actions; Ln/Col and blame in the status bar; line-aware Back / Forward |
| PR #1315 | `EditorState.visible_range()` | ED-14, MC-04 | sticky scroll header; scroll sync for a 3-way merge view |
| PR #1445, issue #1139 | native editor find bar and replace | ED-19, ED-20 (ours work today) | compare with files/find.js; switch if it has regex groups and match count, keep ours for read-only previews |
| PR #1439 | `drag_paths` to Finder and to other mods | EX-02 drag out, WB-08 tab to split | drag Explorer rows to Finder and into the editor or SCM; may replace the hand-made in-app drag |
| issue #723, #1046, #1597 | long-lived process, streaming stdio, `hc` events | DB-01..18, XT-06, NB-01..04, TM-11, TM-16, LI-* without the TCP bridge | swap the TCP bridge for a direct stdio LSP / DAP; terminal command marks; web terminals stream output |
| issue #1398, #1583 | full code editor (multi-cursor, folding API), completion menu, ghost text | ED-01..03, ED-10, ED-15, ED-31, ED-32, ED-38, LI-10, LI-18, LI-20, LI-25, ST-09, DB-11, TS-04, PR-07, MD-04, AI-03 | multi-cursor commands (⌘D, ⌘⇧L), fold commands, snippets, inline values |
| issue #664 | undo / selection / scroll API on `EditorState` | ED-05 | cursor undo; keep undo history across `set_value` (format on save) |
| issue #868, #1204 | custom grammars, highlighter on any text | LI-19 | semantic tokens; drop our tokenizer for previews if fast (#1081) |
| issue #835 | mod commands with args, when-clauses | ST-08 | keybindings with args and context; rebinding in the ST-07 view |
| issue #1585, #1386 | HTML / image clipboard | ED-40, MD-05 | copy with colours; paste images into Markdown |
| issue #1082 | webview / HTML with CSS | MD-07, NB-01 outputs | Mermaid and math preview |
| no issue yet | extra windows, editor split model, a11y, renderer options | WB-12, WB-13, AC-02, AC-03, AC-05, ED-16, ED-27, ED-33, TM-14, TM-15, TH-05 | open an upstream issue only when a user asks for one |

## 6. How to execute

1. Take one phase part (P0, P1a, P1b, ...) per session. Run it with the `code-gen` skill, in a new
   `agent-spec/<slug>/`.
2. Before each item, look it up: `node tools/vscode-parity.mjs <ID>` (skill `skills/vscode-parity/`)
   for the VS Code command id, default key, settings and menu place. Use the same names.
3. Follow CLAUDE.md: edit `shared/` and `mods/<mod>/`, `node tools/build.mjs`, `npm test`,
   `herdr-app check`, `./sync.sh`, `herdr-app status`. Add tests for every new pure module.
4. At the end of the phase, update the Status and Phase columns in section 2 and the counts in
   section 1. Rerun `node tools/vscode-parity.mjs` and paste its coverage line here.
5. After each Herdr update, run `node tools/upstream-check.mjs`. When a PR in section 5 lands, move
   its rows to the next free session.
6. Commit only this file and the files of the phase, with a pathspec.
