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
