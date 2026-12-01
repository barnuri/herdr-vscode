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
