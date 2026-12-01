# Prepared blocked Herdr API contracts

These contracts describe the smallest assumed host API that lets a prepared feature switch on without changing its pure logic. Adapters in `shared/caps-*.js` return `null` until the named methods exist.

## Editor selections

- Rows: ED-01, ED-02, ED-03, ED-38
- Toggle: `features.multiCursor`
- Adapter: `shared/caps-editor-selections.js`
- Pure logic: `shared/editor-capabilities-core.js`
- Assumed host: `selectedRanges(editor): Range[]` and `setSelectedRanges(editor, ranges: Range[]): void`, where each range is `{start, end}` in UTF-16 offsets.
- Upstream: herdrdev/herdr-app#1398.

## Editor decorations and drawing

- Rows: ED-11, ED-12, ED-13, ED-33, ED-35, ED-39
- Toggle: `features.editorDecorations`
- Adapter: `shared/caps-editor-decorations.js`
- Pure logic: `shared/editor-capabilities-core.js`
- Assumed host: `setEditorDecorations(editor, decorations)` and `clearEditorDecorations(editor)`. Decorations carry `{kind, range, ...style}` with UTF-16 ranges.
- Upstream: herdrdev/herdr-app#1239; caret-driven ED-11 also depends on #1411.

## Editor viewport

- Rows: ED-14
- Toggle: `features.editorViewport`
- Adapter: `shared/caps-editor-viewport.js`
- Pure logic: `shared/editor-capabilities-core.js`
- Assumed host: `visibleRange(editor): Range` and `onVisibleRangeChange(editor, listener): () => void`, with offsets in UTF-16.
- Upstream: herdrdev/herdr-app#1315 and #1239.

## Editor options and modes

- Rows: ED-16, ED-27, ED-33
- Toggle: `features.editorOptions`
- Adapter: `shared/caps-editor-options.js`
- Pure logic: `shared/editor-capabilities-core.js`
- Assumed host: `setEditorOptions(editor, options)` accepting `minimap`, `overtype`, `renderWhitespace`, and `rulers` properties.
- Upstream: no dedicated issue is known for ED-16, ED-27 or ED-33.

## Caret popup

- Rows: ED-31, ED-32
- Toggle: `features.caretCompletions`
- Adapter: `shared/caps-editor-caret.js`
- Pure logic: `shared/editor-capabilities-core.js`
- Assumed host: `showCaretPopup(editor, content)` and `closeCaretPopup(editor)`. Popup content is a serializable list of snippet or action items.
- Upstream: herdrdev/herdr-app#1411 and #1583.

## Clipboard images

- Rows: MD-05
- Toggle: `features.markdownPasteImages`
- Adapter: `shared/caps-clipboard-image.js`
- Pure logic: `shared/clipboard-render-core.js`
- Assumed host: `readClipboardImage(): Promise<{bytes: Uint8Array, type: string, name?: string}|null>`.
- Upstream: herdrdev/herdr-app#1386.

## Rich clipboard and editor drops

- Rows: ED-40
- Toggle: `features.richCopyDrop`
- Adapter: `shared/caps-clipboard-rich.js`
- Pure logic: `shared/clipboard-render-core.js`
- Assumed host: `writeClipboardRich({text, html, plain})` plus optional `readDroppedPaths(drop)` for native drop events.
- Upstream: herdrdev/herdr-app#1585.

## Embedded webview

- Rows: MD-07
- Toggle: `features.markdownExtendedPreview`
- Adapter: `shared/caps-webview.js`
- Pure logic: `shared/clipboard-render-core.js`
- Assumed host: `renderEmbeddedHtml(container, html, options)` with a sandboxed container and no Node API access.
- Upstream: herdrdev/herdr-app#1082.

# Blocked API contracts

## Language service byte stream

Prepared rows: LI-01, LI-02, LI-03, LI-04, LI-05, LI-07, LI-14, LI-15, LI-16, LI-21, LI-22, PB-05.
Adapter: `shared/caps-language-service.js`.

Assumed API:

```js
herdr.languageService.create({ root, server, onMessage })
```

The result exposes `ready`, `send(message)`, and `close()`. `send` accepts an LSP JSON-RPC object. The client emits response and notification objects through `onMessage`.

The installed Herdr API has only one-shot `exec` and no persistent writable byte stream. Upstream references: herdr #723 and #1411.

## Language editor UI

Prepared rows: LI-01, LI-02, LI-03, LI-04, LI-05, LI-10, LI-14, LI-15, LI-16, LI-18, LI-20, LI-21, LI-22, LI-25, PR-07, AI-02, AI-03.
Adapter: `shared/caps-language-ui.js`.

Assumed API:

```js
editor.capabilities
editor.bindPopup(owner, slot)
editor.showPopup(model)
editor.showInline(range, content)
editor.decorate(spans)
editor.ghost(range, text)
```

`editor.capabilities` contains `popup`, `hover`, `inlineWidget`, `decoration`, or `ghostText`. Every range uses UTF-16 offsets. The adapter performs only shape detection and returns `null` with the installed API.

Upstream references: herdr #1411, #1398, #1583, #868, and #1239.

## Editor navigation and review UI

Prepared rows: LI-10, PR-04, AI-02.
Adapter: `shared/caps-editor-navigation.js`.

Assumed API:

```js
editor.navigation.showPeek(items)
editor.navigation.showInlineChat(model)
editor.navigation.showReview(items)
```

Items use the pure models exported by `shared/editor-cap-core.js`. Upstream references: herdr #1398, #1239, and #1411.

# Blocked API contracts

## Debug adapter stream and DAP (#723, #1411)

Prepared rows: DB-01, DB-02, DB-05, DB-06, DB-07, DB-08, DB-09, DB-10, DB-11, DB-12, DB-13, DB-14, DB-15, DB-16, DB-17, DB-18, XT-06.

Adapter: `shared/caps-debug.js`. Assumed API: `herdr.openDebugAdapter(options)` returns `{ send(message), receive(), close() }`. `receive()` yields byte or text chunks containing Content-Length framed DAP messages. The adapter currently returns `null`.

Toggle: `features.debug`.

## Editor decorations and caret events (#1239, #1398, #1411)

Prepared rows: DB-03, DB-04, DB-11, DB-12, TS-02, TS-04, TS-06.

Adapter: `shared/caps-editor-integrations.js`. Assumed API: `herdr.editor.onDidChangeSelection(handler)`, `herdr.editor.positionOf(editor)`, and `herdr.editor.setDecorations(editor, decorations)`. A selection has `{ editor, path, line, column }`. A decoration has `{ kind, line, text?, className? }` and `kind` is `gutter` or `inline`. The adapter currently returns `null`.

Toggle: `features.editorIntegrations`.

## Notebook kernel and rich output (#723, #1082)

Prepared rows: NB-01, NB-02, NB-03, NB-04.

Adapter: `shared/caps-notebooks.js`. Assumed API: `herdr.notebooks.openKernel(spec)` opens a long-lived kernel stream. `herdr.webview.render(html, sandbox)` renders sandboxed output. The adapter currently returns `null` until both functions exist.

Toggle: `features.notebooks`.

# Blocked Herdr API contracts

These contracts describe the smallest APIs needed to activate prepared parity features. Every adapter returns `null` until the complete capability exists. Upstream numbers come from the parity roadmap.

## b4: editor decorations

Prepared IDs: SC-07, MC-01.

Adapter: `shared/caps-blocked-editor.js`. Assumed host API: `setEditorDecorations(editor, ranges) -> null`. A range is `{ kind, start, end }`, with UTF-16 offsets. Wiring: `mods/herdr-vscode-files/preview.js` through `shared/blocked-features.js`. Upstream: herdr-app#1239.

## b4: merge editor and scroll sync

Prepared IDs: MC-04, MC-05.

Adapter: `shared/caps-blocked-merge.js`. Assumed host API: `editorGroups() -> Group[]` and `setEditorGroupLayout(groupId, spec) -> null`. A group supports shared editor buffers, stable group ids and synchronized scroll. Wiring: `mods/herdr-vscode-changes/main.js` through `shared/blocked-features.js`. Upstream: herdr-app#1239 and herdr-app#1315.

## b4: terminal events and renderer

Prepared IDs: TM-11, TM-14, TM-15, TM-16.

Adapter: `shared/caps-blocked-terminal.js`. Assumed host API: `watchTerminal(terminal, onEvent) -> { cancel() }`. Events use `{ type, terminal, command?, code?, text? }`. Supported types are `commandStart`, `commandEnd`, `exitCode` and `output`. Wiring: `mods/herdr-vscode-panel/main.js` through `shared/blocked-features.js`. Upstream: herdr-app#1597. Renderer support for sticky scroll and IntelliSense is part of the same capability boundary and has no known upstream issue.

## b4: workbench groups and floating windows

Prepared IDs: WB-12, WB-13, WB-14.

Adapter: `shared/caps-blocked-workbench.js`. Assumed host API: `windows.open(spec)`, `editorGroups() -> Group[]` and `setEditorGroupState(id, state) -> null`. Group state includes `{ locked }`. Wiring: `mods/herdr-vscode-tabs/main.js` through `shared/blocked-features.js`. Upstream issue and PR are unknown.

## b4: extension marketplace and lifecycle

Prepared IDs: ST-11, XT-01, XT-02, XT-04.

Adapter: `shared/caps-blocked-extensions.js`. Assumed namespace: `herdr.extensions`. It provides `query(query)`, `install(id)`, `uninstall(id)`, `setEnabled(id, enabled)` and `importPackage(spec)`. Query results contain `id`, `name`, `description`, `version` and `prerelease`. Wiring: `mods/herdr-vscode-activity/main.js` through `shared/blocked-features.js`. Upstream issue and PR are unknown.

## b4: accessibility renderer

Prepared IDs: AC-02, AC-03, AC-05.

Adapter: `shared/caps-blocked-accessibility.js`. Assumed host API: `accessibility() -> { screenReader, dimUnfocused }` and `accessibleView(items) -> null`. Wiring: `mods/herdr-vscode-activity/main.js` through `shared/blocked-features.js`. Upstream issue and PR are unknown.

## b4: product icon themes

Prepared ID: TH-05.

Adapter: `shared/caps-blocked-icons.js`. Assumed host API: `productIconTheme() -> Record<string, string>`. Wiring: `mods/herdr-vscode-icons/main.js` through `shared/blocked-features.js`. Upstream issue and PR is unknown.

## b4: modal editor input

Prepared ID: ST-09.

Adapter: `shared/caps-blocked-modal-input.js`. Assumed host API: `modalInputState() -> ModalState` and `modalInput(state, text) -> result`. Wiring: `mods/herdr-vscode-files/preview.js` through `shared/blocked-features.js`. Upstream: herdr-app#1398.

## b4: activation rule

Every prepared feature has a `features.*` setting that defaults to `true`. The wiring calls only the matching adapter. It performs no render, poll, process spawn or host call until both the setting and the complete capability are available.

## parity4/w1: editor and Markdown wiring

Prepared IDs: ED-01, ED-02, ED-03, ED-11, ED-12, ED-13, ED-14, ED-16, ED-27, ED-31, ED-32, ED-33, ED-35, ED-38, ED-39, ED-40, MD-05, MD-07.

Owner: `mods/herdr-vscode-files/`. Shared wiring: `shared/editor-wiring-core.js`. The mod resolves all capabilities once during view initialization through `shared/editor-capability-runtime.js`, then registers context-menu commands and renders editor or Markdown integrations only for non-null, enabled capabilities. The real adapters return `null`, so initialization performs no host call, process spawn, render, polling, command registration or visible control.

The selections adapter assumes `selectedRanges(editor)` and `setSelectedRanges(editor, ranges)`. The decorations adapter assumes `setEditorDecorations(editor, decorations)` and `clearEditorDecorations(editor)`. The viewport adapter assumes `visibleRange(editor)` and `onVisibleRangeChange(editor, listener)`. The options adapter assumes `setEditorOptions(editor, options)`. The caret adapter assumes `showCaretPopup(editor, content)` and `closeCaretPopup(editor)`. The clipboard-image adapter assumes `readClipboardImage()`. The rich-clipboard adapter assumes `writeClipboardRich(data)` and optional `readDroppedPaths(drop)`. The webview adapter assumes `renderEmbeddedHtml(container, html, options)`.

Toggles: `features.multiCursor`, `features.editorDecorations`, `features.editorViewport`, `features.editorOptions`, `features.caretCompletions`, `features.richCopyDrop`, `features.markdownPasteImages`, and `features.markdownExtendedPreview`.

Upstream: herdrdev/herdr-app#1398, #1239, #1411, #1315, #1583, #1585, #1386, #1082, plus the table below for dedicated editor option and selection issues.
## parity4/w2: language intelligence wiring

- Rows: LI-01, LI-02, LI-03, LI-04, LI-05, LI-07, LI-10, LI-14, LI-15, LI-16, LI-18, LI-19, LI-20, LI-21, LI-22, LI-25, PR-04, PR-07, PB-05, AI-02, AI-03.
- Owners: `mods/herdr-vscode-files/main.js`, `mods/herdr-vscode-changes/main.js`, and `mods/herdr-vscode-panel/main.js`.
- Facade: `shared/blocked-features.js` and `shared/blocked-feature-wiring.js`.
- Assumed semantic API: `editor.capabilities` includes `semanticTokens`, and `editor.setSemanticTokens(spans)` applies normalized token spans.
- Upstream: herdrdev/herdr-app#868 for LI-19; #723, #1398, #1411, #1583, #1239, and #1358 cover the remaining rows listed above.
- Activation: `features.languageIntelligence`, `features.editorInlineUi`, `features.reviewDecorations`, or `features.inlineAi` plus the matching complete adapter.

# Upstream issues (herdrdev/herdr-app)

| Blocker | Issue |
| --- | --- |
| Editor options (minimap, overtype, whitespace, rulers) | #1668 (new) |
| Multiple selections | #1669 (new) |
| Extension management | #1670 (new) |
| Editor groups, shared document, lock, floating windows | #1671 (new) |
| Product icon themes | #1672 (new) |
| Modal key input hook | #1673 (new) |
| Inline widgets (peek, inlay, CodeLens) | #1674 (new) |
| Whole-line decorations, scroll | #1358, PR #1239 |
| Full editor umbrella (LSP, find, scroll, highlighting) | #1398 |
| Ghost text, completion menus | #1583 |
| Rich clipboard | #1585 |
| Webview | #1082 |
| Streaming stdin/stdout (LSP, DAP, notebook kernels) | #723 |
| Terminal event stream | #1597 |
| Port forwards | #1307 |
| Accessibility tree | #1108 |
| Undo/redo, selection, scroll on EditorState | #664 |

## w3: wired debug, editor integration, and notebook owners

- Rows: DB-01, DB-02, DB-03, DB-04, DB-05, DB-06, DB-07, DB-08, DB-09, DB-10, DB-11, DB-12, DB-13, DB-14, DB-15, DB-16, DB-17, DB-18, TS-02, TS-04, TS-06, NB-01, NB-02, NB-03, NB-04, XT-06.
- Facade: `shared/blocked-features.js`; registration model: `shared/blocked-wiring.js`.
- Debug upstream: #723 and #1411. The adapter expects `openDebugAdapter(options)` and a session with `send`, `receive`, and `close`.
- Editor upstream: #1239, #1358, #1398, and #1411. The adapter expects selection subscription, position lookup, and decoration updates.
- Notebook upstream: #723 and #1082. The adapter expects a long-lived kernel stream and sandboxed rich output rendering.
- Owners: `mods/herdr-vscode-activity/main.js`, `mods/herdr-vscode-panel/main.js`, `mods/herdr-vscode-files/main.js`, `mods/herdr-vscode-status/main.js`, and `mods/herdr-vscode-workspace/main.js`.
- Activation: the owner imports the facade, checks the `features.*` toggle, and receives null today. Null registration performs no host call, polling, spawning, rendering, command registration, or status item registration.
## p1: partial-row editor integrations

- Rows: ED-17, ED-23, LI-23, GH-06, MD-04.
- Toggle: `features.blockedPartialEditor` and `features.blockedPathCompletion`.
- Adapter: `shared/caps-partial-editor.js` and `shared/caps-partial-completion.js`.
- Pure logic: `shared/partial-feature-core.js`.
- Assumed host: `editorEvents(editor)`, `formatEditorRange(text, range)`, `editorTextAt()`, `setEditorDecorations(editor, marks)`, and `editorCompletion.complete(text, range)`.
- Upstream: herdr-app#1239 for ED-17, LI-23 and GH-06; herdr-app#1411 for ED-23 and GH-06; herdr-app#1583 for MD-04.

## p1: interactive rebase launchpad

- Row: GH-10.
- Toggle: `features.blockedRebaseLaunchpad`.
- Adapter: `shared/caps-partial-rebase.js`.
- Pure logic: `shared/partial-feature-core.js`.
- Assumed host: `rebase.openLaunchpad(spec)` and `rebase.applyTodo(spec)`.
- Upstream: no dedicated issue is known. The terminal event prerequisite is herdr-app#1597.

## p1: settings sync

- Row: ST-05.
- Toggle: `features.blockedSettingsSync`.
- Adapter: `shared/caps-partial-settings-sync.js`.
- Pure logic: `shared/partial-feature-core.js`.
- Assumed host: `settingsSync.merge(value)`, `settingsSync.push()`, and `settingsSync.pull()`.
- Upstream: no dedicated issue is known.

## p1: keybindings

- Row: ST-08.
- Toggle: `features.blockedKeybindings`.
- Adapter: `shared/caps-partial-keybindings.js`.
- Pure logic: `shared/partial-feature-core.js`.
- Assumed host: `keybindings.evaluate(binding)`, `keybindings.update(binding)`, and `keybindings.conflicts(binding)`.
- Upstream: herdr-app#835.

## p1: editor groups

- Row: WB-06.
- Toggle: `features.blockedEditorGroups`.
- Adapter: `shared/caps-partial-workbench.js`.
- Pure logic: `shared/partial-feature-core.js`.
- Assumed host: `editorGroups.read()`, `editorGroups.close(id)`, `editorGroups.resize(id, size)`, and `editorGroups.layout(spec)`.
- Upstream: herdr-app#1671.

## p1: extensions

- Rows: XT-03, XT-05.
- Toggle: `features.blockedExtensionLifecycle`.
- Adapter: `shared/caps-partial-extensions.js`.
- Pure logic: `shared/partial-feature-core.js`.
- Assumed host: `extensions.details(id?)`, `extensions.setEnabled(id, enabled)`, and `extensions.restart()`.
- Upstream: herdr-app#1670.

## p1: accessibility signals

- Row: AC-04.
- Toggle: `features.blockedAccessibilitySignals`.
- Adapter: `shared/caps-partial-accessibility.js`.
- Pure logic: `shared/partial-feature-core.js`.
- Assumed host: `accessibility.signal(event, value)` returns whether the host presented the signal.
- Upstream: herdr-app#1108.
