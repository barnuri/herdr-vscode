import { test } from "node:test";
import assert from "node:assert/strict";
import { getClipboardImageCapability } from "../shared/caps-clipboard-image.js";
import { getClipboardRichCapability } from "../shared/caps-clipboard-rich.js";
import { getEditorCaretCapability } from "../shared/caps-editor-caret.js";
import { getEditorDecorationsCapability } from "../shared/caps-editor-decorations.js";
import { getEditorOptionsCapability } from "../shared/caps-editor-options.js";
import { getEditorSelectionsCapability } from "../shared/caps-editor-selections.js";
import { getEditorViewportCapability } from "../shared/caps-editor-viewport.js";
import { getWebviewCapability } from "../shared/caps-webview.js";

const adapters = [
  getClipboardImageCapability,
  getClipboardRichCapability,
  getEditorCaretCapability,
  getEditorDecorationsCapability,
  getEditorOptionsCapability,
  getEditorSelectionsCapability,
  getEditorViewportCapability,
  getWebviewCapability,
];
const listener = () => {};

test("capabilities: absent and incomplete hosts are unsupported", () => {
  for (const adapter of adapters) {
    assert.equal(adapter(), null);
    assert.equal(adapter(null), null);
    assert.equal(adapter({}), null);
  }
  assert.equal(getEditorCaretCapability({ showCaretPopup() {} }), null);
  assert.equal(getEditorDecorationsCapability({ setEditorDecorations() {} }), null);
  assert.equal(getEditorSelectionsCapability({ selectedRanges() {} }), null);
  assert.equal(getEditorViewportCapability({ visibleRange() {} }), null);
});

test("capabilities: factories are resolved without invoking host methods", () => {
  let factoryCalls = 0;
  let methodCalls = 0;
  const host = { setEditorOptions() { methodCalls++; } };
  const capability = getEditorOptionsCapability(() => {
    factoryCalls++;
    return host;
  });
  assert.equal(factoryCalls, 1);
  assert.equal(methodCalls, 0);
  assert.ok(capability);
});

test("capabilities: editor methods stay bound to the future host", () => {
  const host = {
    id: "editor-host",
    selectedRanges(editor) { return [this.id, editor]; },
    setSelectedRanges(editor, ranges) { return [this.id, editor, ranges]; },
    setEditorDecorations(editor, decorations) { return [this.id, editor, decorations]; },
    clearEditorDecorations(editor) { return [this.id, editor]; },
    visibleRange(editor) { return [this.id, editor]; },
    onVisibleRangeChange(editor, callback) { return [this.id, editor, callback]; },
    setEditorOptions(editor, options) { return [this.id, editor, options]; },
    showCaretPopup(editor, content) { return [this.id, editor, content]; },
    closeCaretPopup(editor) { return [this.id, editor]; },
  };

  const selections = getEditorSelectionsCapability(host);
  assert.deepEqual(selections.selectedRanges("one"), [host.id, "one"]);
  assert.deepEqual(selections.setSelectedRanges("one", [1]), [host.id, "one", [1]]);

  const decorations = getEditorDecorationsCapability(host);
  assert.deepEqual(decorations.setEditorDecorations("one", [2]), [host.id, "one", [2]]);
  assert.deepEqual(decorations.clearEditorDecorations("one"), [host.id, "one"]);

  const viewport = getEditorViewportCapability(host);
  assert.deepEqual(viewport.visibleRange("one"), [host.id, "one"]);
  assert.deepEqual(viewport.onVisibleRangeChange("one", listener), [host.id, "one", listener]);

  assert.deepEqual(getEditorOptionsCapability(host).setEditorOptions("one", { wrap: true }), [host.id, "one", { wrap: true }]);
  const caret = getEditorCaretCapability(host);
  assert.deepEqual(caret.showCaretPopup("one", "help"), [host.id, "one", "help"]);
  assert.deepEqual(caret.closeCaretPopup("one"), [host.id, "one"]);
});

test("capabilities: clipboard and webview methods stay bound", async () => {
  const image = { bytes: [1, 2] };
  const host = {
    id: "clipboard-host",
    readClipboardImage() { return Promise.resolve([this.id, image]); },
    writeClipboardRich(data) { return [this.id, data]; },
    readDroppedPaths(drop) { return [this.id, drop]; },
    renderEmbeddedHtml(container, html, options) { return [this.id, container, html, options]; },
  };

  assert.deepEqual(await getClipboardImageCapability(host).readClipboardImage(), [host.id, image]);
  const rich = getClipboardRichCapability(host);
  assert.deepEqual(rich.writeClipboardRich({ text: "hello" }), [host.id, { text: "hello" }]);
  assert.deepEqual(rich.readDroppedPaths("drop"), [host.id, "drop"]);
  assert.deepEqual(getWebviewCapability(host).renderEmbeddedHtml("container", "<p>hi</p>", { height: 40 }), [host.id, "container", "<p>hi</p>", { height: 40 }]);
});

test("capabilities: dropped paths are optional", () => {
  const capability = getClipboardRichCapability({ writeClipboardRich() {} });
  assert.deepEqual(Object.keys(capability), ["writeClipboardRich"]);
  assert.equal("readDroppedPaths" in capability, false);
});
