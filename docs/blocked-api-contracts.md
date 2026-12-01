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
