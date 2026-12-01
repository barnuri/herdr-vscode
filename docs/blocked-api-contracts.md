# Blocked Herdr API contracts

These contracts describe the smallest APIs needed to activate prepared parity features. Every adapter returns `null` until the complete capability exists. Upstream numbers come from the parity roadmap.

## b4: editor decorations

Prepared IDs: SC-07, MC-01.

Adapter: `shared/caps-blocked-editor.js`. Assumed host API: `setEditorDecorations(editor, ranges) -> null`. A range is `{ kind, start, end }`, with UTF-16 offsets. Upstream: herdr-app#1239.

## b4: merge editor and scroll sync

Prepared IDs: MC-04, MC-05.

Adapter: `shared/caps-blocked-merge.js`. Assumed host API: `editorGroups() -> Group[]` and `setEditorGroupLayout(groupId, spec) -> null`. A group supports shared editor buffers, stable group ids and synchronized scroll. Upstream: herdr-app#1239 and herdr-app#1315.

## b4: terminal events and renderer

Prepared IDs: TM-11, TM-14, TM-15, TM-16.

Adapter: `shared/caps-blocked-terminal.js`. Assumed host API: `watchTerminal(terminal, onEvent) -> { cancel() }`. Events use `{ type, terminal, command?, code?, text? }`. Supported types are `commandStart`, `commandEnd`, `exitCode` and `output`. Upstream: herdr-app#1597. Renderer support for sticky scroll and IntelliSense is part of the same capability boundary and has no known upstream issue.

## b4: workbench groups and floating windows

Prepared IDs: WB-12, WB-13, WB-14.

Adapter: `shared/caps-blocked-workbench.js`. Assumed host API: `windows.open(spec)`, `editorGroups() -> Group[]` and `setEditorGroupState(id, state) -> null`. Group state includes `{ locked }`. Upstream issue and PR are unknown.

## b4: extension marketplace and lifecycle

Prepared IDs: ST-11, XT-01, XT-02, XT-04.

Adapter: `shared/caps-blocked-extensions.js`. Assumed namespace: `herdr.extensions`. It provides `query(query)`, `install(id)`, `uninstall(id)`, `setEnabled(id, enabled)` and `importPackage(spec)`. Query results contain `id`, `name`, `description`, `version` and `prerelease`. Upstream issue and PR are unknown.

## b4: accessibility renderer

Prepared IDs: AC-02, AC-03, AC-05.

Adapter: `shared/caps-blocked-accessibility.js`. Assumed host API: `accessibility() -> { screenReader, dimUnfocused }` and `accessibleView(items) -> null`. Upstream issue and PR are unknown.

## b4: product icon themes

Prepared ID: TH-05.

Adapter: `shared/caps-blocked-icons.js`. Assumed host API: `productIconTheme() -> Record<string, string>`. Upstream issue and PR is unknown.

## b4: modal editor input

Prepared ID: ST-09.

Adapter: `shared/caps-blocked-editor.js` through the editor capability boundary. The modal-input API is assumed to arrive with the editor input/decorations extension. Upstream: herdr-app#1398.

## b4: activation rule

Every prepared feature has a `features.*` setting that defaults to `true`. The wiring calls only the matching adapter. It performs no render, poll, process spawn or host call until both the setting and the complete capability are available.
