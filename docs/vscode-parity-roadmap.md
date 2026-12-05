# VS Code parity roadmap

Owner: herdr-vscode. Written 2026-12-01 from the gap audit in
`agent-spec/2026-11-30-vscode-gap-audit/` (vscode-inventory.md: 303 VS Code features; herdr-inventory.md:
169 features we have, the Herdr API map and the upstream PRs; report-audit.md and area-*.md: the bug
and gap codes N-, S-, W-, C-).

Lookup tool for every row: the `skills/vscode-parity/` skill and `node tools/vscode-parity.mjs <id or
command>`. It gives the VS Code command ids, default keys, settings and menu places for a feature. Use it
before you start an item, so that names, keys and settings match VS Code.

## 1. Status

**303 features: Done 202, Partial 14, Not Done 1, Blocked by API 86.**
**Must (110): Done 83 (75%), Partial 4, Not Done 0, Blocked 23. Done or Partial: 87 (79%).
Highest Must coverage the current API allows: 87 of 110 (79%).** (2026-12-05, recounted from the rows in section 2: `tests/roadmap-status.test.mjs` fails when the numbers drift.)

Status values:

- **Done**: works like VS Code for daily use.
- **Partial**: a part works. The evidence column says what is missing.
- **Missing**: not there, and the current Herdr API is enough to build it.
- **Not Done**: not there, and no Herdr API makes it possible or useful. The evidence column says why.
- **Blocked**: needs a Herdr API that does not exist yet. Section 5 names the upstream PR or issue.

Phase values: `P0`..`P5` (section 3), `Later` (feasible, low value, no phase yet), `-` (done).

## 2. Gap matrix

Paths are under `mods/` unless they start with `shared/` or `tools/`. "Herdr" means the Herdr app
gives the feature, not our mods.

### ED - Editor core

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| ED-01 | Multi-cursor | Must | Blocked | `EditorState` has one `selected_range` (kit:21578); evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: `shared/editor-capabilities-core.js`; wired: mods/herdr-vscode-files/ | P4 (#1398) |
| ED-02 | Add next / all occurrences | Must | Blocked | needs multi-cursor; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: `shared/editor-capabilities-core.js`; wired: mods/herdr-vscode-files/ | P4 (#1398) |
| ED-03 | Column (box) selection | Should | Blocked | needs multi-cursor; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: `shared/editor-capabilities-core.js`; wired: mods/herdr-vscode-files/ | P4 (#1398) |
| ED-04 | Expand / shrink selection | Should | Done | edit selection levels in `edit.js` / `shared/edit-core.js`; evidence: `mods/herdr-vscode-files/edit.js:6` | - |
| ED-05 | Undo / redo, cursor undo | Must | Done | editor undo and redo work; all file-editor programmatic changes now use one `replace` span so the native history remains intact; evidence: `mods/herdr-vscode-files/edit.js:123` | - |
| ED-06 | Line operations | Must | Done | line move/copy/delete/join implemented in `edit.js` and `shared/edit-core.js`; evidence: `mods/herdr-vscode-files/edit.js:6` | - |
| ED-07 | Toggle comment | Must | Done | toggle line comments by language is implemented in `shared/edit-core.js`; evidence: `shared/edit-core.js:109` | - |
| ED-08 | Indent / outdent | Must | Done | indent/outdent selection is implemented in `shared/edit-core.js`; evidence: `shared/edit-core.js:63` | - |
| ED-09 | Indentation detection and conversion | Must | Done | indent detection and conversion are implemented in `shared/editor-status-core.js` and wired in `files/preview.js`; evidence: `shared/editor-status-core.js:57` | - |
| ED-10 | Auto-closing pairs | Must | Done | matching brackets and braces close from the editor change event; live toggle: `features.autoClosingPairs`; evidence: `shared/edit-core.js:442` | - |
| ED-11 | Bracket matching and jump | Must | Blocked | no decorations, no caret event; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: `shared/editor-capabilities-core.js`; wired: mods/herdr-vscode-files/ | P4 (#1239, #1411) |
| ED-12 | Bracket pair colours and guides | Should | Blocked | no decorations; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: `shared/editor-capabilities-core.js`; wired: mods/herdr-vscode-files/ | P4 (#1239) |
| ED-13 | Indent guides | Should | Blocked | `EditorState` in `gpui-kit.d.ts` has no decoration or drawing method and no host provides `setEditorDecorations` (`shared/caps-editor-decorations.js:8`), so the guides cannot draw; `indentGuides` is wired to start when the capability appears (`mods/herdr-vscode-files/preview.js:1152`, `shared/editor-wiring-core.js:159`); not verified visually: it needs the upstream API first; prepared: `shared/editor-capabilities-core.js` | P4 (#1239) |
| ED-14 | Sticky Scroll | Should | Blocked | no scroll / visible range; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: `shared/editor-capabilities-core.js`; wired: mods/herdr-vscode-files/ | P4 (#1315, #1239) |
| ED-15 | Code folding | Must | Done | native brace folding is enabled in the editor and applies live through `features.editorFolding`; evidence: `mods/herdr-vscode-files/preview.js:769` | - |
| ED-16 | Minimap | Nice | Blocked | no editor API; `editor.minimap` stored, not applied; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: `shared/editor-capabilities-core.js`; wired: mods/herdr-vscode-files/ | P4 |
| ED-17 | Overview ruler | Should | Partial | diff view has one; the file editor still lacks a decoration or scroll-position drawing API for an overview ruler; evidence: `mods/herdr-vscode-changes/diff.js:1` | P4 (#1239) |
| ED-18 | Word wrap | Must | Done | `editor.wordWrap` is applied with `set_soft_wrap` in `files/preview.js`; evidence: `mods/herdr-vscode-files/preview.js:286` | - |
| ED-19 | Find widget | Must | Done | files/find.js, shared/find-core.js; no find-in-selection; evidence: `mods/herdr-vscode-files/preview.js:19` | - |
| ED-20 | Replace in file | Must | Done | preserve case and case operators are implemented in `shared/text-core.js` and wired to find replace; evidence: `shared/text-core.js:40` | - |
| ED-21 | Go to line | Must | Done | `:` and `name:42` in titlebar/quickopen.js; evidence: `mods/herdr-vscode-files/preview.js:19` | - |
| ED-22 | Format document / selection | Must | Done | formatter detection and document/selection formatting are implemented in `shared/edit-core.js`; evidence: `shared/edit-core.js:178` | - |
| ED-23 | Format on save / paste / type | Must | Partial | format on save, Format Document, and one-step formatted edits are implemented; paste/type formatting remains blocked because `EditorState` change events identify neither input kind nor changed range; evidence: `mods/herdr-vscode-files/edit.js:144`; wired: `mods/herdr-vscode-files/edit.js` | P4 (#1411) |
| ED-24 | Whitespace on save | Should | Done | trim trailing whitespace and final-newline options are applied in the save path; evidence: `mods/herdr-vscode-files/preview.js:785` | - |
| ED-25 | Auto Save and Hot Exit | Must | Done | auto save and local buffer recovery preserve dirty edits across restarts; evidence: `mods/herdr-vscode-files/preview.js:399` | - |
| ED-26 | Encoding and line endings | Should | Done | EOL display and conversion are implemented in `shared/text-core.js` and the file save path; evidence: `shared/text-core.js:78` | - |
| ED-27 | Overtype mode | Nice | Blocked | no editor mode API; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: `shared/editor-capabilities-core.js`; wired: mods/herdr-vscode-files/ | P4 |
| ED-28 | Diff editor | Must | Done | changes/diff.js, split / inline, editable right side; evidence: `mods/herdr-vscode-files/preview.js:2` | - |
| ED-29 | Diff navigation and options | Should | Done | next/previous hunks and ignore-trim-whitespace are implemented in `changes/diff.js` and settings; evidence: `mods/herdr-vscode-changes/diff.js:196` | - |
| ED-30 | Compare files | Should | Done | compare files is implemented through `git diff --no-index` and the diff tab; evidence: `tools/hv:3` | - |
| ED-31 | Snippets | Must | Blocked | needs a popup at the caret; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: `shared/editor-capabilities-core.js`; wired: mods/herdr-vscode-files/ | P4 (#1411, #1583) |
| ED-32 | Emmet | Should | Blocked | same as ED-31; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: `shared/editor-capabilities-core.js`; wired: mods/herdr-vscode-files/ | P4 (#1583) |
| ED-33 | Render whitespace, rulers | Nice | Blocked | no editor option; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: `shared/editor-capabilities-core.js`; wired: mods/herdr-vscode-files/ | P4 |
| ED-34 | Line number modes | Should | Done | line-number modes are applied in the file view; relative mode remains unavailable on the editor API; evidence: `mods/herdr-vscode-files/preview.js:286` | - |
| ED-35 | Occurrence highlight | Must | Blocked | no decorations; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: `shared/editor-capabilities-core.js`; wired: mods/herdr-vscode-files/ | P4 (#1239) |
| ED-36 | Navigation history | Must | Done | line-aware navigation history is implemented in `shared/nav-core.js` and wired by files/tabs; evidence: `shared/nav-core.js:29` | - |
| ED-37 | Transform and sort | Nice | Done | selection case, sort and transform commands are implemented in `shared/edit-core.js`; evidence: `shared/edit-core.js:1` | - |
| ED-38 | Linked editing | Nice | Blocked | needs multi-cursor; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: `shared/editor-capabilities-core.js`; wired: mods/herdr-vscode-files/ | P4 |
| ED-39 | Unicode highlight | Nice | Blocked | no decorations; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: `shared/editor-capabilities-core.js`; wired: mods/herdr-vscode-files/ | P4 (#1239) |
| ED-40 | Copy with formatting, drop into editor | Nice | Blocked | no HTML clipboard (#1585); evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: `shared/clipboard-render-core.js`; wired: mods/herdr-vscode-files/ | P4 (#1585) |

### LI - Language intelligence

All LSP features need a long-lived process with a byte stream (`exec` is one-shot, #723) and editor
glue (#1411). The P4 LSP spike tests a workaround first.

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| LI-01 | Completion | Must | Blocked | no popup at caret; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/lsp-feature-core.js via shared/caps-language-ui.js; wired: mods/herdr-vscode-files/main.js | P4 (#1411, #1583) |
| LI-02 | Completion details | Should | Blocked | after LI-01; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/lsp-feature-core.js via shared/caps-language-ui.js; wired: mods/herdr-vscode-files/main.js | P4 (#1411) |
| LI-03 | Completion tuning | Nice | Blocked | after LI-01; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/lsp-feature-core.js via shared/caps-language-ui.js; wired: mods/herdr-vscode-files/main.js | P4 (#1411) |
| LI-04 | Signature help | Must | Blocked | no caret position; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/lsp-feature-core.js via shared/caps-language-ui.js; wired: mods/herdr-vscode-files/main.js | P4 (#1411) |
| LI-05 | Hover | Must | Blocked | no text-range hover in the editor; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/lsp-feature-core.js via shared/caps-language-ui.js; wired: mods/herdr-vscode-files/main.js | P4 (#1411) |
| LI-06 | Go to Definition | Must | Done | the LSP client resolves locations, opens the target file and moves to its line; zero-config servers use the existing `npx` fallback; evidence: `mods/herdr-vscode-files/lsp.js:220` | - |
| LI-07 | Go to Type Definition | Should | Blocked | needs LSP; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/lsp-feature-core.js via shared/caps-language-service.js; wired: mods/herdr-vscode-files/main.js | P4 (spike) |
| LI-08 | Go to Implementation | Must | Done | the LSP client resolves implementation locations, opens the target file and moves to its line; evidence: `mods/herdr-vscode-files/lsp.js:241` | - |
| LI-09 | Find All References | Must | Done | the LSP client returns references into a navigable result list; evidence: `mods/herdr-vscode-files/lsp.js:245` | - |
| LI-10 | Peek | Should | Blocked | no inline widgets; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/editor-cap-core.js via shared/caps-editor-navigation.js; wired: mods/herdr-vscode-files/main.js | P4 (#1398) |
| LI-11 | Go to Symbol in Editor | Must | Done | document symbols use `symbolsOf` with language-aware parsing in `shared/quickopen-core.js`; evidence: `shared/quickopen-core.js:27` | - |
| LI-12 | Go to Symbol in Workspace | Must | Done | `#` workspace symbols use regex symbol extraction over tracked files; evidence: `mods/herdr-vscode-titlebar/quickopen.js:203` | - |
| LI-13 | Rename Symbol | Must | Done | the LSP rename command edits all returned workspace files and refreshes the active views; evidence: `mods/herdr-vscode-files/lsp.js:253` | - |
| LI-14 | Code Actions / Quick Fix | Must | Blocked | needs LSP and a caret popup; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/lsp-feature-core.js via shared/caps-language-ui.js; wired: mods/herdr-vscode-files/main.js | P4 (#1411) |
| LI-15 | Refactorings | Should | Blocked | needs LSP; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/lsp-feature-core.js via shared/caps-language-ui.js; wired: mods/herdr-vscode-files/main.js | P4 (#1411) |
| LI-16 | Code actions on save | Should | Blocked | needs LSP; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/lsp-feature-core.js via shared/caps-language-ui.js; wired: mods/herdr-vscode-files/main.js | P4 (spike) |
| LI-17 | Diagnostics | Must | Done | language-server diagnostics flow into Problems and navigate to source locations; editor squiggles are a separate decoration feature; evidence: `shared/lsp-core.js:203` | - |
| LI-18 | Inlay hints | Should | Blocked | no inline widgets; evidence: `~/.config/herdr-app/herdr.d.ts:1`; wired: mods/herdr-vscode-files/main.js | P4 (#1398) |
| LI-19 | Semantic highlighting | Should | Blocked | no custom token API (#868); evidence: `~/.config/herdr-app/herdr.d.ts:1`; wired: mods/herdr-vscode-files/main.js | P4 (#868) |
| LI-20 | CodeLens | Should | Blocked | no inline widgets; evidence: `~/.config/herdr-app/herdr.d.ts:1`; wired: mods/herdr-vscode-files/main.js | P4 (#1398) |
| LI-21 | Call hierarchy | Should | Blocked | needs LSP; evidence: `~/.config/herdr-app/herdr.d.ts:1`; wired: mods/herdr-vscode-files/main.js | P4 (spike) |
| LI-22 | Type hierarchy | Nice | Blocked | needs LSP; evidence: `~/.config/herdr-app/herdr.d.ts:1`; wired: mods/herdr-vscode-files/main.js | P4 (spike) |
| LI-23 | Document links | Should | Partial | preview links are clickable and validated; edit-mode links remain blocked because `EditorState` exposes no link hit-testing or decorations; evidence: `shared/links.js:1` | P4 (#1239) |
| LI-24 | Language mode | Must | Done | language-mode picker, overrides and 43 language ids are wired in the files/status mods; evidence: `shared/editor-status-core.js:1` | - |
| LI-25 | Inline ghost text | Should | Blocked | no ghost text; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/editor-cap-core.js via shared/caps-language-ui.js; wired: mods/herdr-vscode-files/main.js | P4 (#1583) |

### EX - Explorer and files

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| EX-01 | File tree with file ops | Must | Done | workspace/explorer.js, menus.js, shared/fileops-core.js; evidence: `mods/herdr-vscode-workspace/explorer.js:13` | - |
| EX-02 | Move, copy, paste, duplicate | Must | Done | multi-file clipboard, copy/move/paste, Finder drop and undo are implemented; evidence: `mods/herdr-vscode-workspace/explorer.js:278` | - |
| EX-03 | Multi-selection | Must | Done | multi-select and bulk menus cover delete, copy, cut and paste; stale selection is pruned; evidence: `mods/herdr-vscode-workspace/menus.js:35` | - |
| EX-04 | Keyboard navigation and filter | Should | Done | Explorer filter and keyboard navigation are implemented; evidence: `shared/tree-ui.js:1` | - |
| EX-05 | Open Editors section | Should | Done | Open Editors is an Explorer section over active editor tabs; evidence: `mods/herdr-vscode-files/open-editors.js:1` | - |
| EX-06 | File nesting | Nice | Done | file nesting is implemented by `tree-core` and consumed by the Explorer; evidence: `shared/tree-core.js:91` | - |
| EX-07 | Auto reveal active file | Must | Done | workspace/reveal.js; evidence: `mods/herdr-vscode-workspace/explorer.js:4` | - |
| EX-08 | Compact folders | Nice | Done | compact folders are rendered as a single combined path row; evidence: `mods/herdr-vscode-workspace/explorer.js:604` | - |
| EX-09 | SCM and problem decorations | Must | Done | SCM and Problems/LSP decorations are shown on Explorer and Files rows; evidence: `mods/herdr-vscode-workspace/explorer.js:630` | - |
| EX-10 | Excluded and hidden files | Must | Done | `files.exclude` glob filtering is implemented alongside hidden-file control; evidence: `mods/herdr-vscode-workspace/explorer.js:9` | - |
| EX-11 | Path and OS actions | Must | Done | workspace/menus.js; evidence: `mods/herdr-vscode-workspace/explorer.js:13` | - |
| EX-12 | File watching, save conflicts | Must | Done | file watching, stale-write refusal, recovery files and an overwrite conflict flow are implemented; evidence: `mods/herdr-vscode-files/preview.js:906` | - |
| EX-13 | Open folder, file, recent | Must | Done | workspace/main.js `pickFolder`, recent workspaces; evidence: `mods/herdr-vscode-workspace/explorer.js:19` | - |
| EX-14 | Untitled files | Must | Done | files/untitled.js, shared/untitled-core.js; evidence: `mods/herdr-vscode-workspace/explorer.js:11` | - |
| EX-15 | Image and binary preview | Should | Done | files/preview.js:48; evidence: `mods/herdr-vscode-workspace/explorer.js:13` | - |
| EX-16 | Multi-root workspaces | Should | Done | `.code-workspace` roots (shared/ws.js); evidence: `mods/herdr-vscode-workspace/explorer.js:526` | - |
| EX-17 | Workspace Trust | Should | Done | trusted root settings gate workspace task execution; palette commands trust or untrust the active workspace; evidence: `shared/scripts.js:219`, `mods/herdr-vscode-workspace/main.js:559` | - |

### SR - Search

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| SR-01 | Search across files | Must | Done | search/main.js (`git grep`); evidence: `mods/herdr-vscode-search/main.js:5` | - |
| SR-02 | Match options | Must | Done | `search.*`; evidence: `mods/herdr-vscode-search/main.js:5` | - |
| SR-03 | Include / exclude globs | Must | Done | search/main.js, `search.ignoreFiles`; evidence: `mods/herdr-vscode-search/main.js:64` | - |
| SR-04 | Replace across files | Must | Done | replace across files includes preview, result dismiss and refusal guards; evidence: `mods/herdr-vscode-search/main.js:473` | - |
| SR-05 | Results view | Should | Done | tree/list results, dismiss and open-to-side are implemented; evidence: `mods/herdr-vscode-search/main.js:639` | - |
| SR-06 | Find in Folder | Should | Done | Find in Folder sets the Search include glob from the Explorer menu; evidence: `mods/herdr-vscode-workspace/menus.js:35` | - |
| SR-07 | Search only open editors | Nice | Done | Search Only Open Editors scopes the query to active editor paths; evidence: `mods/herdr-vscode-search/main.js:225` | - |
| SR-08 | Multiline search | Should | Done | multiline matches use ripgrep multiline mode and result offsets are translated; evidence: `mods/herdr-vscode-search/main.js:312` | - |
| SR-09 | Search history | Should | Done | recent searches are retained, recalled with arrow keys and reopened from the Search history button; evidence: `mods/herdr-vscode-search/main.js:702` | - |
| SR-10 | Search Editor | Nice | Done | search results can be opened as a persistent `.code-search` editor document; evidence: `mods/herdr-vscode-search/main.js:660` | - |
| SR-11 | Quick text search | Nice | Done | `%` in Quick Open; evidence: `mods/herdr-vscode-search/main.js:5` | - |

### QO - Quick Open and Command Palette

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| QO-01 | Quick Open files | Must | Done | Quick Open lists files inside and outside Git repositories with bounded top-k matching; evidence: `mods/herdr-vscode-titlebar/quickopen.js:20` | - |
| QO-02 | Command Palette | Must | Done | `>` with keys (titlebar/quickopen.js); coverage gap W-G12 in P2c; evidence: `mods/herdr-vscode-titlebar/quickopen.js:3` | - |
| QO-03 | Recently used commands | Should | Done | Command Palette MRU ordering is stored in shared state; evidence: `mods/herdr-vscode-titlebar/quickopen.js:112` | - |
| QO-04 | Quick Open prefixes | Should | Done | Quick Open prefixes include `> @ # : % ?` and route to their dedicated providers; evidence: `mods/herdr-vscode-titlebar/quickopen.js:100` | - |
| QO-05 | Open to the side | Should | Done | ⌘Enter; evidence: `mods/herdr-vscode-titlebar/quickopen.js:12` | - |
| QO-06 | Editor switcher | Must | Done | ⌘E in recent order (tabs/popups.js); evidence: `mods/herdr-vscode-titlebar/quickopen.js:67` | - |
| QO-07 | Open Recent | Must | Done | recent workspaces (workspace/menus.js); evidence: `mods/herdr-vscode-titlebar/quickopen.js:7` | - |
| QO-08 | Palette position | Nice | Done | Quick Open has a `quickOpen.position` top/center setting; evidence: `mods/herdr-vscode-titlebar/main.js:80` | - |

### SC - Source Control

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| SC-01 | Changes view | Must | Done | changes/panel.js; evidence: `mods/herdr-vscode-changes/panel.js:25` | - |
| SC-02 | Stage / unstage | Must | Done | changes/panel.js; evidence: `mods/herdr-vscode-changes/panel.js:6` | - |
| SC-03 | Stage selected lines | Must | Done | selected-line stage/unstage/revert uses `linesPatch` against diff hunks; evidence: `shared/scm-core.js:223` | - |
| SC-04 | Commit | Must | Done | Commit, All, & Push, & Sync, Amend; evidence: `mods/herdr-vscode-changes/panel.js:26` | - |
| SC-05 | Amend and undo commit | Should | Done | Amend and Undo Last Commit are implemented with graph actions; evidence: `mods/herdr-vscode-changes/panel.js:6` | - |
| SC-06 | Discard changes | Must | Done | file, all, hunk; new files to Trash; evidence: `mods/herdr-vscode-changes/panel.js:6` | - |
| SC-07 | Gutter indicators, quick diff | Must | Blocked | no line decorations (S-G6); evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/blocked-editor-core.js; wired: mods/herdr-vscode-files/preview.js | P4 (#1239) |
| SC-08 | Open change diff | Must | Done | changes/diff.js; evidence: `mods/herdr-vscode-changes/panel.js:4` | - |
| SC-09 | Tree / list | Should | Done | `scm.view`; evidence: `mods/herdr-vscode-changes/panel.js:21` | - |
| SC-10 | Branches | Must | Done | branch create, checkout, rename, safe/force delete and remote delete are implemented; evidence: `shared/gitops-core.js:1` | - |
| SC-11 | Merge and rebase | Should | Done | Merge/Rebase Branch picker and abort/continue operations are implemented; evidence: `mods/herdr-vscode-changes/scm-popups.js:5` | - |
| SC-12 | Sync with remotes | Must | Done | pull, push, sync, fetch, publish; evidence: `mods/herdr-vscode-changes/panel.js:21` | - |
| SC-13 | Status bar branch and sync | Must | Done | status/main.js; evidence: `mods/herdr-vscode-changes/panel.js:4` | - |
| SC-14 | Stashes | Should | Done | stash list/apply/drop and per-file apply/open are implemented; evidence: `mods/herdr-vscode-changes/panel.js:6` | - |
| SC-15 | Worktrees | Should | Done | worktree list, add and remove are implemented in Source Control; evidence: `mods/herdr-vscode-changes/panel.js:6` | - |
| SC-16 | Multiple repositories | Should | Done | repository group and picker show multiple discovered repositories in Source Control; evidence: `mods/herdr-vscode-changes/sections.js:183` | - |
| SC-17 | Clone, init, remotes | Should | Done | Clone Repository and Initialize Repository are implemented in the empty SCM view; evidence: `mods/herdr-vscode-changes/panel.js:6` | - |
| SC-18 | Commit message editor | Nice | Done | the current message is saved to `.git/COMMIT_EDITMSG`, opened in the editor, and returned to the commit flow; live toggle: `features.commitMessageEditor`; evidence: `mods/herdr-vscode-changes/panel.js:276` | - |
| SC-19 | AI commit message | Nice | Done | Generate Message with AI hands the staged diff to the focused agent terminal; evidence: `mods/herdr-vscode-changes/panel.js:276` | - |
| SC-20 | Tags, cherry-pick, revert | Nice | Done | graph actions implement cherry-pick, revert, reset, branch and tag actions; evidence: `shared/gitops-core.js:1` | - |
| SC-21 | Git output log | Nice | Done | Git commands and errors are written to the Output Log channel; evidence: `shared/output-core.js:1` | - |

### MC - Merge conflicts

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| MC-01 | Conflict marker highlight | Must | Blocked | own tokenizer can colour markers in the read-only preview; edit mode needs decorations; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/blocked-editor-core.js; wired: mods/herdr-vscode-files/preview.js | P4 (#1239) |
| MC-02 | Accept Current / Incoming / Both | Must | Done | per-block conflict parser accepts Current/Incoming/Both and whole-file actions exist; evidence: `shared/conflict-core.js:71` | - |
| MC-03 | Next / previous conflict | Should | Done | next/previous conflict navigation is implemented in files and diff conflict bars; evidence: `mods/herdr-vscode-files/conflicts.js:76` | - |
| MC-04 | 3-way merge editor | Should | Blocked | needs decorations and scroll sync; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/blocked-merge-core.js; wired: mods/herdr-vscode-changes/main.js | P4 (#1239, #1315) |
| MC-05 | Manual edits and layouts | Nice | Blocked | after MC-04; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/blocked-merge-core.js; wired: mods/herdr-vscode-changes/main.js | P4 |
| MC-06 | Complete or abort | Must | Done | resolved, continue and abort commands are wired in Source Control; evidence: `mods/herdr-vscode-changes/panel.js:6` | - |
| MC-07 | Resolve with AI | Nice | Done | conflicted files can be handed to the focused agent terminal without granting mutation commands; live toggle: `features.resolveConflictWithAi`; evidence: `mods/herdr-vscode-changes/panel.js:276` | - |

### GH - Git history, timeline and blame

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| GH-01 | Source Control Graph | Should | Done | graph/main.js, changes/sections.js; evidence: `mods/herdr-vscode-graph/main.js:6` | - |
| GH-02 | Inspect a commit | Should | Done | graph commit details; evidence: `mods/herdr-vscode-graph/main.js:18` | - |
| GH-03 | Compare with branch or tag | Nice | Done | Compare With Selected works across branches, remotes, tags and commits; evidence: `mods/herdr-vscode-graph/main.js:16` | - |
| GH-04 | Timeline view | Should | Done | Timeline includes file Git history and local save history; evidence: `mods/herdr-vscode-files/timeline.js:4` | - |
| GH-05 | Local history restore | Should | Done | local history copies are saved and can be restored from Timeline; evidence: `shared/local-history.js:39` | - |
| GH-06 | Inline and status bar blame | Should | Partial | blame column and current-line status summary work with live toggle `features.statusBlame`; attaching true inline blame to the edited line still needs editor decorations and caret-change APIs; evidence: `mods/herdr-vscode-files/preview.js:1012`; wired: `mods/herdr-vscode-files/preview.js` | P4 (#1239, #1411) |
| GH-07 | Blame hover | Nice | Done | blame-column hover shows author, date, sha and message; evidence: `mods/herdr-vscode-files/preview.js:286` | - |
| GH-08 | File and line history | Nice | Done | files/preview.js, file-menu.js; evidence: `mods/herdr-vscode-graph/main.js:16` | - |
| GH-09 | GitLens Commit Graph | Nice | Done | commit search, compare-with-HEAD, terminal interactive rebase controls, and detached worktree actions are implemented behind live toggle `features.graphTools`; evidence: `mods/herdr-vscode-graph/main.js:284` | - |
| GH-10 | Launchpad, interactive rebase | Nice | Partial | selected commits start `git rebase -i --rebase-merges --update-refs`, and todo/continue/abort controls are exposed; a visual Launchpad and graphical todo editor still need a terminal process/address event stream plus editor orchestration and confirmation APIs; live toggle: `features.graphTools`; evidence: `mods/herdr-vscode-graph/main.js:297`; wired: `mods/herdr-vscode-graph/main.js` | P4 |
| GH-11 | Compare and worktree views | Nice | Done | Search & Compare exists, graph commits compare with HEAD, and selected commits create detached worktrees with a live `features.graphTools` toggle; evidence: `mods/herdr-vscode-graph/main.js:284` | - |
| GH-12 | Open on remote | Should | Done | shared/remote-url.js; evidence: `mods/herdr-vscode-graph/main.js:65` | - |

### PR - GitHub pull requests

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| PR-01 | PR list and queries | Should | Done | Pull Requests section lists PRs with `gh pr list --json` and query filters; evidence: `mods/herdr-vscode-changes/sections.js:864` | - |
| PR-02 | Create pull request | Should | Done | Create Pull Request opens the `gh pr create` dialog from Source Control; evidence: `mods/herdr-vscode-changes/sections.js:889` | - |
| PR-03 | Check out a PR | Should | Done | Pull Request checkout runs through `gh pr checkout`; evidence: `mods/herdr-vscode-changes/sections.js:899` | - |
| PR-04 | Review in the editor | Should | Blocked | line comments need decorations; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/editor-cap-core.js via shared/caps-editor-navigation.js; wired: mods/herdr-vscode-changes/main.js | P4 (#1239) |
| PR-05 | PR overview and checks | Should | Done | PR rows link to overview, checks and changed files through the Checks view; evidence: `mods/herdr-vscode-changes/panel.js:6` | - |
| PR-06 | Issues | Nice | Done | Source Control lists GitHub issues with query filters and actions; evidence: `mods/herdr-vscode-changes/sections.js:194` | - |
| PR-07 | Mentions and references | Nice | Blocked | needs completion; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/lsp-feature-core.js via shared/caps-language-ui.js; wired: mods/herdr-vscode-files/main.js | P4 (#1583) |
| PR-08 | AI for PRs | Nice | Done | PR and commit AI actions hand off focused work to the active agent terminal; evidence: `mods/herdr-vscode-changes/sections.js:1002` | - |

### TM - Terminal

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| TM-01 | Integrated terminal | Must | Done | Herdr + panel/main.js; evidence: `mods/herdr-vscode-panel/main.js:3` | - |
| TM-02 | Multiple terminals | Must | Done | panel list with rename, kill; evidence: `mods/herdr-vscode-panel/main.js:3` | - |
| TM-03 | Split terminals | Should | Done | Split Terminal (panel/main.js); evidence: `mods/herdr-vscode-panel/main.js:3` | - |
| TM-04 | Terminal in editor area | Should | Done | `terminal.inPanel: false`; evidence: `mods/herdr-vscode-panel/main.js:3` | - |
| TM-05 | Maximize terminal | Should | Done | panel Maximize; evidence: `mods/herdr-vscode-panel/main.js:3` | - |
| TM-06 | Persistent sessions | Should | Done | Herdr keeps terminals across restarts; evidence: `mods/herdr-vscode-panel/main.js:23` | - |
| TM-07 | Link detection | Must | Done | Native Cmd-click opens verified local text files at the reported line and column via `mods/herdr-vscode-files/link.js`. Unsupported paths pass to Herdr. Custom links and `tools/hv` forward file coordinates. | Exact rendered Markdown anchor scrolling needs a Herdr API. |
| TM-08 | Copy, paste, select all | Must | Done | Herdr; evidence: `mods/herdr-vscode-panel/main.js:27` | - |
| TM-09 | Find in terminal | Must | Done | the panel's find bar reads the scrollback with `terminalRows` and selects the current match with `terminal.select` `at`/`to`/`mode`; evidence: `mods/herdr-vscode-panel/main.js:966-991`, `shared/terminal-find-core.js:152`, `tests/terminal-find-core.test.mjs` | - |
| TM-10 | Run selected text / file | Should | Done | Run Active File and Run Selected Text submit to the targeted terminal through `hc send`. Run Selected Text reads only the invoking editor's selection on request. Both wait for protected drafts. | - |
| TM-11 | Shell integration marks | Should | Blocked | no output events (#1597); evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/blocked-terminal-core.js; wired: mods/herdr-vscode-panel/main.js | P4 (#1597) |
| TM-12 | Run recent command / directory | Should | Done | Run Recent Terminal Command reads shell history and sends the selected command; evidence: `shared/terminal-core.js:35` | - |
| TM-13 | CWD detection | Should | Done | terminal creation uses the focused split/repository CWD and reports pane folders; evidence: `mods/herdr-vscode-panel/main.js:349` | - |
| TM-14 | Terminal sticky scroll | Nice | Blocked | Herdr renderer; evidence: `~/.config/herdr-app/herdr.d.ts:59`; prepared: shared/blocked-terminal-core.js; wired: mods/herdr-vscode-panel/main.js | P4 |
| TM-15 | Terminal IntelliSense | Nice | Blocked | Herdr renderer; evidence: `~/.config/herdr-app/herdr.d.ts:59`; prepared: shared/blocked-terminal-core.js; wired: mods/herdr-vscode-panel/main.js | P4 |
| TM-16 | Terminal quick fixes | Nice | Blocked | no output events (#1597); evidence: `~/.config/herdr-app/herdr.d.ts:59`; prepared: shared/blocked-terminal-core.js; wired: mods/herdr-vscode-panel/main.js | P4 (#1597) |
| TM-17 | Drop paths into terminal | Should | Done | Explorer and Files use Herdr `drag_paths` with the source machine. Terminal drops paste paths without Enter. | - |
| TM-18 | Keybinding passthrough | Should | Done | terminal select/copy/clear, mouse-menu and scroll commands target the shown terminal; evidence: `shared/terminal-core.js:45` | - |
| TM-19 | Clear, kill, restart | Must | Partial | Kill targets the selected terminal. Restart and Duplicate preserve the executable and arguments of supported idle local panel shells. Clear sends Ctrl+L to the terminal and does not clear scrollback. | Native clear-scrollback and safe restart of other processes are unavailable. |
| TM-20 | Rendering and Unicode | Nice | Done | Herdr; evidence: `mods/herdr-vscode-panel/main.js:23` | - |
| TM-21 | Mouse features | Nice | Done | terminal list right-click actions route select/copy, scroll, split, and right-click mode commands through Herdr with live toggle `features.terminalMouseActions`; terminal canvas mouse input remains provided by Herdr; evidence: `mods/herdr-vscode-panel/main.js:1336` | - |

### TK - Tasks

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| TK-01 | Run Task picker | Must | Done | Run Task picker reads package scripts, make, cargo, Go, just and task files; evidence: `mods/herdr-vscode-scripts/tasks-picker.js:1` | - |
| TK-02 | Run Build / Test Task | Must | Done | Run Build Task and Run Test Task select the matching defaults and run them; evidence: `mods/herdr-vscode-scripts/main.js:58` | - |
| TK-03 | Task auto-detection | Must | Done | task auto-detection covers npm, pnpm, yarn, bun, make, cargo, just and Go; evidence: `shared/tasks-core.js:1` | - |
| TK-04 | NPM scripts view | Should | Done | shared/side-sections.js; evidence: `mods/herdr-vscode-scripts/main.js:7` | - |
| TK-05 | tasks.json | Should | Done | JSONC `tasks.json` parsing and task execution are implemented; evidence: `shared/tasksjson-core.js:1` | - |
| TK-06 | Compound tasks | Should | Done | sequence and parallel dependency graphs are parsed, displayed and executed in stage order; evidence: `shared/tasksjson-core.js:299` | - |
| TK-07 | Problem matchers | Should | Done | problem matchers parse task output into Problems rows; evidence: `shared/tasksjson-core.js:1` | - |
| TK-08 | Background / watch tasks | Should | Done | background/watch tasks expose watch cycles and task lifecycle state; evidence: `shared/tasksjson-core.js:1` | - |
| TK-09 | Output presentation | Nice | Done | task reveal, clear, echo, focus and panel reuse policies apply to workspace and detected tasks; evidence: `shared/tasks-core.js:253` | - |
| TK-10 | Terminate / restart task | Should | Done | Running tasks can be killed/restarted through the task manager; evidence: `mods/herdr-vscode-scripts/main.js:58` | - |
| TK-11 | Variable substitution | Should | Done | VS Code task variables are expanded by `shared/tasksjson-core.js`; evidence: `shared/tasksjson-core.js:1` | - |
| TK-12 | Run on open, task keys | Nice | Done | folder-open tasks run once per opened root; task commands and the default build key honor explicit default groups; evidence: `shared/scripts.js:171` | - |

### DB - Debugging

Every row is blocked: a debug adapter needs a long-lived stdio stream (#723) and gutter breakpoints
need decorations (#1239). Adapters that speak DAP over TCP (js-debug, debugpy) fit the P4 spike.

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| DB-01 | Run and Debug view | Must | Blocked | no DAP transport; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-debug.js; wired: mods/herdr-vscode-activity/main.js, mods/herdr-vscode-panel/main.js, mods/herdr-vscode-status/main.js | P4 (#723, spike) |
| DB-02 | Launch config generation | Should | Blocked | after DB-01; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-debug.js; wired: mods/herdr-vscode-activity/main.js, mods/herdr-vscode-panel/main.js | P4 |
| DB-03 | Breakpoints | Must | Blocked | no gutter; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-editor-integrations.js; wired: mods/herdr-vscode-files/main.js, mods/herdr-vscode-status/main.js | P4 (#1239) |
| DB-04 | Conditional breakpoints, logpoints | Should | Blocked | after DB-03; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-editor-integrations.js; wired: mods/herdr-vscode-files/main.js | P4 |
| DB-05 | Function / data / exception breakpoints | Should | Blocked | after DB-01; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-debug.js; wired: mods/herdr-vscode-panel/main.js | P4 |
| DB-06 | Debug toolbar | Must | Blocked | after DB-01; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-debug.js; wired: mods/herdr-vscode-panel/main.js, mods/herdr-vscode-status/main.js | P4 (spike) |
| DB-07 | Variables view | Must | Blocked | after DB-01; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-debug.js; wired: mods/herdr-vscode-panel/main.js | P4 (spike) |
| DB-08 | Watch expressions | Must | Blocked | after DB-01; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-debug.js; wired: mods/herdr-vscode-panel/main.js | P4 (spike) |
| DB-09 | Call stack | Must | Blocked | after DB-01; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-debug.js; wired: mods/herdr-vscode-panel/main.js | P4 (spike) |
| DB-10 | Debug console | Must | Blocked | after DB-01; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-debug.js; wired: mods/herdr-vscode-panel/main.js | P4 (spike) |
| DB-11 | Inline values, hover evaluate | Should | Blocked | no inline widgets; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-debug.js, shared/caps-editor-integrations.js; wired: mods/herdr-vscode-files/main.js, mods/herdr-vscode-panel/main.js | P4 (#1398) |
| DB-12 | Run to cursor | Should | Blocked | no caret event; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-debug.js, shared/caps-editor-integrations.js; wired: mods/herdr-vscode-files/main.js, mods/herdr-vscode-panel/main.js | P4 (#1411) |
| DB-13 | Attach to process | Should | Blocked | after DB-01; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-debug.js; wired: mods/herdr-vscode-panel/main.js | P4 |
| DB-14 | Multi-target debugging | Nice | Blocked | after DB-01; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-debug.js; wired: mods/herdr-vscode-panel/main.js | P4 |
| DB-15 | Pre-launch tasks | Should | Blocked | after DB-01 and TK-05; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-debug.js; wired: mods/herdr-vscode-activity/main.js, mods/herdr-vscode-panel/main.js | P4 |
| DB-16 | Debug adapters (DAP) | Must | Blocked | #723 streaming stdio; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-debug.js; wired: mods/herdr-vscode-panel/main.js | P4 (#723) |
| DB-17 | JS debug terminal | Should | Blocked | after DB-01; evidence: `~/.config/herdr-app/herdr.d.ts:59`; prepared: shared/caps-debug.js; wired: mods/herdr-vscode-panel/main.js | P4 |
| DB-18 | Loaded scripts, disassembly | Nice | Blocked | after DB-01; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-debug.js; wired: mods/herdr-vscode-panel/main.js | P4 |

### TS - Testing

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| TS-01 | Test Explorer | Must | Done | Testing view detects common runners and creates a test tree from JSON/JUnit reports; evidence: `mods/herdr-vscode-panel/testing.js:36` | - |
| TS-02 | Gutter run / debug | Must | Blocked | no gutter; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-editor-integrations.js; wired: mods/herdr-vscode-files/main.js | P4 (#1239) |
| TS-03 | Run all / failed / last | Must | Done | run all, failed and last-test actions are implemented in the Testing view; evidence: `mods/herdr-vscode-panel/testing.js:1` | - |
| TS-04 | Failure peek | Should | Blocked | no inline widgets; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-editor-integrations.js; wired: mods/herdr-vscode-files/main.js, mods/herdr-vscode-panel/main.js | P4 (#1398) |
| TS-05 | Test results view | Should | Done | test results and failure locations are displayed in the Testing view; evidence: `mods/herdr-vscode-panel/testing.js:1` | - |
| TS-06 | Test coverage | Should | Blocked | line marks need decorations; per-file % is feasible; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-editor-integrations.js; wired: mods/herdr-vscode-files/main.js, mods/herdr-vscode-status/main.js | P4 (#1239) |
| TS-07 | Continuous run | Nice | Done | Watch Tests reruns on workspace changes and reports result transitions; evidence: `mods/herdr-vscode-panel/testing.js:108` | - |
| TS-08 | Filter tests | Nice | Done | Testing filters by text and passed/failed/skipped status; evidence: `mods/herdr-vscode-panel/testing.js:188` | - |
| TS-09 | Test task integration | Nice | Done | the panel task runner and Testing view share test detection and execution; evidence: `shared/tests-core.js:1` | - |

### PB - Problems panel

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| PB-01 | Problems list | Must | Done | Problems combines tsc/lint checks and live LSP diagnostics; evidence: `mods/herdr-vscode-panel/main.js:154` | - |
| PB-02 | Filters | Should | Done | Problems support text and severity filtering; evidence: `shared/problem-filter-core.js:1` | - |
| PB-03 | Next / previous problem | Must | Done | F8 walks the Problems rows and opens file:line; evidence: `mods/herdr-vscode-panel/main.js:6` | - |
| PB-04 | Status bar counts | Must | Done | status/main.js; evidence: `mods/herdr-vscode-panel/main.js:432` | - |
| PB-05 | Quick fix from panel | Should | Blocked | needs LSP code actions; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/lsp-feature-core.js via shared/caps-language-service.js; wired: mods/herdr-vscode-panel/main.js | P4 (#1411) |
| PB-06 | Tree or table view | Nice | Done | Problems switches between grouped tree and compact table layouts; evidence: `mods/herdr-vscode-panel/main.js:1163` | - |

### OP - Output panel

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| OP-01 | Output channels | Should | Done | Output tab provides Git and application Log channels; evidence: `shared/output-core.js:1` | - |
| OP-02 | Logs and levels | Nice | Done | log levels and file-backed app logs are shown in the Output channels; evidence: `shared/output-core.js:1` | - |
| OP-03 | Filter, clear, scroll lock | Nice | Done | Output supports channel filtering, Clear and Follow/scroll-lock controls; evidence: `mods/herdr-vscode-panel/main.js:1093` | - |

### RM - Ports and remote

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| RM-01 | Ports view | Should | Done | lsof list, open, stop, and SSH forwarding command generation; evidence: `mods/herdr-vscode-panel/main.js:1035` | - |
| RM-02 | Port settings | Nice | Done | `ports.visible` filters the Ports view by port, range or process name; evidence: `shared/ports-core.js:1` | - |
| RM-03 | Remote - SSH | Should | Done | remote machines are available in Explorer, file operations and repository targeting; evidence: `shared/ws.js:2` | - |
| RM-04 | Dev Containers | Should | Blocked | Docker discovery cannot attach or target an existing terminal because Herdr exposes no Docker or remote command-target lifecycle API; a local `docker` CLI can list containers only, not reopen the workspace through that target; exact missing API: remote workspace target plus terminal attach/session creation; evidence: `shared/parity-workarounds.js:47` | Later |
| RM-05 | WSL | Nice | Blocked | Herdr 0.1.19 runs terminals, agents and file operations in the selected WSL distro on Windows hosts (see `docs/upstream-watch.md`). This macOS host has no WSL, so nothing can be tested here, and Herdr exposes no API for a mod to target a distro from another host; exact missing API: remote machine selection and command/terminal attach for `wsl.exe`; evidence: `shared/parity-workarounds.js:52` | Later |
| RM-06 | Remote tunnels and web | Nice | Done | SSH forwarding command support plus the authenticated tokenized web workbench, terminal host, and WebSocket RPC server cover remote web use; evidence: `mods/herdr-vscode-panel/main.js:1051`, `web/server/server.js:31`, `web/client/shell.js:13` | - |
| RM-07 | Remote indicator | Nice | Done | machine name in status/main.js; evidence: `mods/herdr-vscode-panel/main.js:23` | - |

### ST - Settings, profiles, keybindings

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| ST-01 | Settings editor | Must | Done | schema-driven Settings editor and Open Settings (JSON) are implemented; evidence: `mods/herdr-vscode-activity/settings-editor.js:110` | - |
| ST-02 | settings.json and scopes | Must | Done | user settings layer with workspace and folder settings from `.code-workspace`/`.vscode`; evidence: `shared/settings.js:54` | - |
| ST-03 | Language-specific settings | Should | Done | language-specific settings are layered by the active editor language; evidence: `shared/settings.js:80` | - |
| ST-04 | Modified indicators, reset | Should | Done | modified indicators and reset-to-default actions are implemented in the Settings editor; evidence: `mods/herdr-vscode-activity/settings-editor.js:110` | - |
| ST-05 | Settings Sync | Should | Partial | profile export/import plus explicit Git pull/push sync through `settingsSync.repo`; provider-managed cloud sync and conflict merge remain blocked because no authenticated storage or merge API exists; evidence: `mods/herdr-vscode-activity/settings-editor.js:53`; wired: `mods/herdr-vscode-activity/settings-editor.js` | P4 |
| ST-06 | Profiles | Nice | Done | named settings profiles can be stored and selected at runtime; evidence: `shared/settings.js:80` | - |
| ST-07 | Keyboard Shortcuts editor | Must | Done | Keyboard Shortcuts view is searchable and grouped from `keys.json`; evidence: `mods/herdr-vscode-activity/keybindings-editor.js:38` | - |
| ST-08 | keybindings.json | Must | Partial | the shortcut viewer reads Herdr and mod bindings, displays object-form app-command arguments and readable section contexts; VS Code-compatible authoring still lacks a `when` predicate evaluator, mod-command argument dispatch, conflict resolution, and a keybinding mutation/write API; evidence: `mods/herdr-vscode-activity/keybindings-editor.js:12` | P4 (#835) |
| ST-09 | Keymap extensions (Vim) | Should | Blocked | editor has no modal input hook; evidence: `~/.config/herdr-app/herdr.d.ts:1`; wired: mods/herdr-vscode-files/preview.js | P4 (#1398) |
| ST-10 | Command line | Must | Done | `hv` supports path:line, `--diff` and `--wait`; evidence: `tools/hv:3` | - |
| ST-11 | Extension recommendations | Nice | Not Done | no recommendation UI: Herdr exposes no catalog or recommendation-source API from which a mod can list uninstalled extensions, and `extensions.ignoredRecommendations` was removed because nothing read it; `recommendedExtensions` in `shared/extensions-core.js:114` has no caller; evidence: `shared/extensions.js:7` | Later |

### TH - Themes and icons

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| TH-01 | Color themes | Must | Done | themes/, Herdr `app.theme` picker; evidence: `shared/theme-core.js:1` | - |
| TH-02 | Follow OS light / dark | Should | Done | macOS appearance polling switches the configured light/dark theme; evidence: `mods/herdr-vscode-activity/main.js:240` | - |
| TH-03 | Color customization | Nice | Done | workbench color customizations validate and apply supported theme overrides; evidence: `mods/herdr-vscode-activity/main.js:210` | - |
| TH-04 | File icon themes | Should | Done | herdr-vscode-icons; evidence: `shared/theme-core.js:4` | - |
| TH-05 | Product icon themes | Nice | Blocked | Herdr UI icons; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/blocked-icons-core.js; wired: mods/herdr-vscode-icons/main.js | Later |
| TH-06 | Fonts | Must | Done | `editor.font*`, Herdr font settings; evidence: `shared/theme-core.js:4` | - |
| TH-07 | Window zoom | Must | Done | Herdr's own `app.zoom_in`, `app.zoom_out` and `app.zoom_reset` commands; the palette lists them as View: Zoom In / Zoom Out / Reset Zoom; evidence: `mods/herdr-vscode-titlebar/quickopen.js:119-121` | - |

### WB - Workbench layout

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| WB-01 | Activity Bar | Must | Done | activity/main.js; evidence: `shared/layout-core.js:255` | - |
| WB-02 | Primary Side Bar | Must | Done | layout + activity toggle; evidence: `shared/layout-core.js:239` | - |
| WB-03 | Secondary Side Bar | Should | Done | secondary side bar visibility and layout are implemented; evidence: `shared/layout-core.js:118` | - |
| WB-04 | Panel | Must | Done | panel toggle, resize and bottom/left/right positions are implemented; evidence: `shared/layout-core.js:152` | - |
| WB-05 | Drag views between bars | Should | Done | view icons reorder inside a bar and window-level mouse-up state moves a dragged view between primary and secondary side-bar stacks; evidence: `mods/herdr-vscode-activity/main.js:606` | - |
| WB-06 | Editor groups and grid | Must | Partial | split, focus-neighbor, swap-left/right, and move-to-split commands work on Herdr panes; a persistent VS Code-style group grid still needs pane-to-group identity, group-specific mutation, close/resize, and layout-read APIs; evidence: `mods/herdr-vscode-tabs/main.js:171`; wired: `mods/herdr-vscode-tabs/main.js` | P4 |
| WB-07 | Tabs | Must | Done | tabs/main.js, popups.js; evidence: `shared/layout-core.js:1` | - |
| WB-08 | Tab drag and drop | Must | Done | tabs reorder within the bar with live before/after drop markers and exact insertion indexes; pane split targets remain available through existing split actions; evidence: `mods/herdr-vscode-tabs/main.js:689` | - |
| WB-09 | Pinned tabs | Should | Done | tabs/main.js; evidence: `shared/layout-core.js:1` | - |
| WB-10 | Wrapped tabs, sizing | Nice | Done | `tabs.sizing` and wrap settings are applied by the tab renderer; evidence: `mods/herdr-vscode-tabs/main.js:1` | - |
| WB-11 | Maximize group | Should | Done | Herdr `pane.zoom`; evidence: `shared/layout-core.js:1` | - |
| WB-12 | Split in group | Nice | Blocked | one `EditorState` per buffer, no shared model; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/blocked-workbench-core.js; wired: mods/herdr-vscode-tabs/main.js | P4 |
| WB-13 | Floating windows | Nice | Blocked | no extra window API; evidence: `~/.config/herdr-app/herdr.d.ts:270`; prepared: shared/blocked-workbench-core.js; wired: mods/herdr-vscode-tabs/main.js | P4 |
| WB-14 | Locked groups | Nice | Blocked | Herdr exposes no editor-group object or group-level locked state, so a mod cannot preserve a tab while other groups accept opens; evidence: `~/.config/herdr-app/herdr.d.ts:210`; prepared: shared/blocked-workbench-core.js; wired: mods/herdr-vscode-tabs/main.js | P4 |
| WB-15 | Zen and centered layout | Nice | Done | Zen Mode hides and restores the activity, side bar, panel and status regions; evidence: `shared/layout-core.js:210` | - |
| WB-16 | Status bar | Must | Done | status shows line, column, selection length, language, indentation, EOL, branch and counts; live toggle: `features.cursorPosition`; evidence: `mods/herdr-vscode-status/main.js:126` | - |
| WB-17 | Breadcrumbs | Should | Done | breadcrumbs include path and current symbol names from the editor parser; evidence: `mods/herdr-vscode-files/preview.js:286` | - |
| WB-18 | Reopen closed editor | Must | Done | closed-tab stack in tabs/main.js (W-G13); evidence: `shared/layout-core.js:131` | - |
| WB-19 | Session restore | Must | Done | Herdr restores tabs; `explorer.restoreWorkspace`; evidence: `shared/layout-core.js:1` | - |
| WB-20 | Command Center | Nice | Done | titlebar/main.js; evidence: `shared/layout-core.js:1` | - |
| WB-21 | Toolbar customization | Nice | Done | the workbench layout toolbar can be shown or hidden by setting; evidence: `mods/herdr-vscode-titlebar/main.js:153` | - |
| WB-22 | Welcome page | Nice | Done | herdr-vscode-empty; evidence: `shared/layout-core.js:1` | - |

### NT - Notifications

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| NT-01 | Toasts | Must | Done | `notify` (shared/actions.js); evidence: `shared/notify-core.js:1` | - |
| NT-02 | Notification center | Should | Done | notification history/center is implemented with status-bar access; evidence: `shared/notify-core.js:1` | - |
| NT-03 | Do Not Disturb | Nice | Done | Do Not Disturb is available in notification preferences; evidence: `shared/notify-core.js:1` | - |
| NT-04 | Progress indicators | Should | Done | view busy state and progress are surfaced in notifications/status UI; evidence: `mods/herdr-vscode-status/main.js:17` | - |

### XT - Extensions

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| XT-01 | Marketplace | Must | Blocked | installed extension views are discovered from `herdr-vscode-extension.json`; marketplace search, feeds and acquisition are blocked because mods have no gallery catalog/query or install API; evidence: `~/.config/herdr-app/herdr.d.ts:1`; wired: mods/herdr-vscode-activity/main.js | P4 |
| XT-02 | Manage extensions | Must | Blocked | mods can scan installed manifests, but cannot install, uninstall, enable or disable a mod at runtime because Herdr exposes no mod lifecycle commands; evidence: `~/.config/herdr-app/herdr.d.ts:55`; wired: mods/herdr-vscode-activity/main.js | P4 |
| XT-03 | Extension details | Nice | Partial | installed manifest details are shown from local extension metadata; Marketplace/gallery item details remain blocked by the missing extension gallery metadata query API; evidence: `mods/herdr-vscode-activity/main.js:218` | P4 |
| XT-04 | VSIX, pre-release | Nice | Blocked | Herdr has a folder/mod package model, not a VSIX import/package query API, and exposes no pre-release channel metadata; evidence: `~/.config/herdr-app/herdr.d.ts:1`; wired: mods/herdr-vscode-activity/main.js | P4 |
| XT-05 | Extension bisect | Nice | Partial | command computes stable halves and persists the disabled complement for the next restart, but full automated bisect remains blocked because Herdr lacks a mod enable/disable/restart lifecycle API; evidence: `mods/herdr-vscode-activity/main.js:222`, `shared/parity-workarounds.js:20` | P4 |
| XT-06 | Language and debug extensibility | Must | Blocked | no LSP / DAP transport; evidence: `~/.config/herdr-app/herdr.d.ts:1`; wired: mods/herdr-vscode-activity/main.js, mods/herdr-vscode-panel/main.js | P4 (#723, #1411) |

### MD - Markdown

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| MD-01 | Markdown preview | Must | Done | Markdown has rendered/code mode and a side preview with synchronization; evidence: `mods/herdr-vscode-files/preview.js:759` | - |
| MD-02 | Preview locking | Nice | Done | Markdown preview exposes Lock/Unlock Preview for a stable target; evidence: `mods/herdr-vscode-files/preview.js:190` | - |
| MD-03 | Outline, header navigation | Should | Done | Markdown headings are exposed through symbol navigation and outline breadcrumbs; evidence: `shared/quickopen-core.js:27` | - |
| MD-04 | Path completion, link check | Should | Partial | link checking is implemented for previews; path completion still lacks an editor text-at-caret or completion-provider API; evidence: `shared/links.js:1` | P4 (#1583) |
| MD-05 | Paste / drop images | Nice | Blocked | no image clipboard (#1386); evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: `shared/clipboard-render-core.js`; wired: mods/herdr-vscode-files/ | P4 (#1386) |
| MD-06 | Rename headers, update links | Nice | Done | renaming a Markdown heading updates same-file fragment links; evidence: `shared/text-core.js:10` | - |
| MD-07 | Mermaid and math | Nice | Blocked | no webview (#1082); evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: `shared/clipboard-render-core.js`; wired: mods/herdr-vscode-files/ | P4 (#1082) |
| MD-08 | Markdown in diff | Nice | Done | Markdown diffs render complete before and after previews behind the live `features.markdownDiff` toggle; evidence: `mods/herdr-vscode-changes/diff.js:800` | - |

### NB - Notebooks

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| NB-01 | Notebook editor | Nice | Blocked | kernel needs streaming stdio (#723); outputs need HTML (#1082); evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-notebooks.js; wired: mods/herdr-vscode-activity/main.js, mods/herdr-vscode-files/main.js | P4 |
| NB-02 | Kernel picker | Nice | Blocked | as NB-01; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-notebooks.js; wired: mods/herdr-vscode-activity/main.js, mods/herdr-vscode-workspace/main.js | P4 |
| NB-03 | Variables viewer | Nice | Blocked | as NB-01; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-notebooks.js; wired: mods/herdr-vscode-files/main.js, mods/herdr-vscode-status/main.js | P4 |
| NB-04 | Notebook diff, outline | Nice | Blocked | as NB-01; evidence: `~/.config/herdr-app/herdr.d.ts:1`; prepared: shared/caps-notebooks.js; wired: mods/herdr-vscode-files/main.js, mods/herdr-vscode-activity/main.js | P4 |

### AC - Accessibility

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| AC-01 | Keyboard-only operation | Must | Done | Explorer and SCM trees use shared tree-key navigation and row actions; evidence: `shared/tree-core.js:191` | - |
| AC-02 | Screen reader mode | Should | Blocked | gpui accessibility is Herdr's; evidence: `~/.config/herdr-app/herdr.d.ts:1`; wired: mods/herdr-vscode-activity/main.js | P4 |
| AC-03 | Accessible View | Nice | Blocked | as AC-02; evidence: `~/.config/herdr-app/herdr.d.ts:1`; wired: mods/herdr-vscode-activity/main.js | P4 |
| AC-04 | Accessibility signals | Nice | Partial | tracked non-background tasks play Herdr success and failure sounds at end; live toggle: `features.taskSounds`; other accessibility signals still need event hooks; evidence: `mods/herdr-vscode-panel/main.js:934` | Later |
| AC-05 | Dim unfocused | Nice | Blocked | Herdr renderer; evidence: `~/.config/herdr-app/herdr.d.ts:1`; wired: mods/herdr-vscode-activity/main.js | P4 |
| AC-06 | Accessible diff viewer | Nice | Done | the diff header copies a text-oriented unified form for assistive tools; evidence: `mods/herdr-vscode-changes/diff.js:687` | - |

### AI - AI and chat

| ID | Feature | Imp | Status | Evidence | Phase |
| --- | --- | --- | --- | --- | --- |
| AI-01 | Chat view | Should | Done | desktop: an agent runs in a terminal, and Running lists the sessions and Quick Chat opens or focuses one (AI-06, AI-07); web: the Chat view in the activity bar lists terminal-backed agent sessions and shows the live transcript; no native hosted-chat transcript API is required; evidence: `web/client/shell.js:20,469`, `shared/web-shell-core.js:28` | - |
| AI-02 | Inline chat | Should | Blocked | no inline widget at the caret; evidence: `~/.config/herdr-app/herdr.d.ts:1`; wired: mods/herdr-vscode-files/main.js | P4 (#1411) |
| AI-03 | Next edit suggestions | Nice | Blocked | no ghost text (#1583); evidence: `~/.config/herdr-app/herdr.d.ts:1`; wired: mods/herdr-vscode-files/main.js | P4 (#1583) |
| AI-04 | Context attachment | Should | Partial | Files offers **Copy @file reference** for manual paste. Herdr's paste command targets the focused terminal, so no direct insert is offered. | Addressed paste without Enter |
| AI-05 | Review AI edits | Should | Done | Running agent actions send a scoped review prompt to the active terminal; evidence: `mods/herdr-vscode-running/running-menu.js:114` | - |
| AI-06 | Terminal inline chat | Nice | Done | terminal-backed Quick Chat opens configured agents and sends model, session, tool and review commands; evidence: `mods/herdr-vscode-panel/main.js:747` | - |
| AI-07 | Quick Chat | Nice | Done | Chat: Open Quick Chat focuses an existing agent terminal or opens one; evidence: `mods/herdr-vscode-panel/main.js:741` | - |
| AI-08 | Model picker | Nice | Done | Running and web Chat send the harness model command and persist the launch model in `ai.model`; evidence: `shared/ai-core.js:43` | - |
| AI-09 | Agents, tools, MCP | Nice | Done | agent menus and web Chat open the harness Tools/MCP command; evidence: `mods/herdr-vscode-running/running-menu.js:133` | - |
| AI-10 | Chat sessions, history | Nice | Done | Running lists sessions and web Chat reads the active terminal transcript through the host; evidence: `web/client/shell.js:111` | - |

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

Files: `shared/host.js` (the type, JSDoc), `shared/prepared/host-herdr.js` (desktop), `web/server/host-node.js`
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
| W0 | `shared/host.js` + `host-herdr.js`; a fake host for tests; move Source Control logic (changes/panel.js 1197 lines, sections.js 920, diff.js 830) into `shared/vm-scm.js` + `shared/vm-diff.js`. The mod keeps only rendering | 2-3 sessions | desktop works as before; new vm tests pass; measure lines left in the mod vs moved (target: 60% or more moved) |

W0 sharing finding (2026-12-01, current `master`): about 35-40% of Source Control panel logic is
shared in `shared/vm-scm.js`, while about 55-60% of pure diff logic is shared in
`shared/vm-diff.js`. The remainder stays in the desktop renderer or in host integration.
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
