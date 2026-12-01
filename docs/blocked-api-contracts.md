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
