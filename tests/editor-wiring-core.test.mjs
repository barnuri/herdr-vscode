import test from "node:test";
import assert from "node:assert/strict";
import { applyEditorWiringCommand, editorCommandTitles } from "../shared/editor-wiring-core.js";
import { installEditorCapabilityHost, activeEditorCapability } from "../shared/editor-capability-runtime.js";

function editor(text, range = { start: 0, end: 0 }) {
  let value = text;
  let selected = range;
  return {
    value: () => value,
    selected_range: () => selected,
    set_selected_range: (next) => { selected = next; },
    replace: (insert) => { value = value.slice(0, selected.start) + insert + value.slice(selected.end); },
  };
}

function fakeCapabilities() {
  const calls = [];
  let ranges = [];
  return {
    calls,
    capabilities: {
      selections: {
        selectedRanges: () => ranges,
        setSelectedRanges: (_editor, next) => { ranges = next; calls.push(["selections", next]); },
      },
      decorations: {
        setEditorDecorations: (_editor, next) => calls.push(["decorations", next]),
        clearEditorDecorations: () => calls.push(["clearDecorations"]),
      },
      viewport: {
        visibleRange: () => ({ start: 0, end: 20 }),
        onVisibleRangeChange: (_editor, listener) => { calls.push(["viewport"]); listener(); return () => {}; },
      },
      options: { setEditorOptions: (_editor, next) => calls.push(["options", next]) },
      caret: {
        showCaretPopup: (_editor, next) => calls.push(["caret", next]),
        closeCaretPopup: () => calls.push(["closeCaret"]),
      },
      clipboardImage: { readClipboardImage: async () => ({ type: "image/png", name: "screen", bytes: new Uint8Array([1]) }) },
      clipboardRich: {
        writeClipboardRich: (next) => calls.push(["clipboard", next]),
        readDroppedPaths: () => ["src/a.js", "src/b.js"],
      },
      webview: { renderEmbeddedHtml: (_container, html, options) => { calls.push(["webview", html, options]); return { close() {} }; } },
    },
  };
}

test("all wired commands register only when their capability exists", () => {
  const real = editorCommandTitles({});
  assert.deepEqual(real, []);
  const fake = fakeCapabilities();
  assert.equal(editorCommandTitles(fake.capabilities).length, 20);
});

test("fake future selection and decoration API switches on and applies edits", () => {
  const fake = fakeCapabilities();
  const target = editor("one one", { start: 0, end: 3 });
  applyEditorWiringCommand(fake.capabilities, target, "addCursorsToAllMatches");
  applyEditorWiringCommand(fake.capabilities, target, "occurrenceHighlight");
  assert.deepEqual(fake.calls[0], ["selections", [{ anchor: 0, active: 3 }, { anchor: 4, active: 7 }]]);
  assert.equal(fake.calls[1][0], "decorations");
  const edit = applyEditorWiringCommand(fake.capabilities, target, "linkedEditing", { text: "two" });
  assert.equal(edit.text, "two two");
});

test("fake future viewport, options, caret, clipboard and webview APIs activate", async () => {
  const fake = fakeCapabilities();
  const target = editor("```mermaid\ngraph TD\nA-->B\n```", { start: 0, end: 3 });
  assert.equal(applyEditorWiringCommand(fake.capabilities, target, "stickyScroll").context.length, 3);
  assert.ok(applyEditorWiringCommand(fake.capabilities, target, "toggleMinimap", { width: 40, height: 10, lineHeight: 2 }).options.minimap);
  assert.equal(applyEditorWiringCommand(fake.capabilities, target, "toggleOvertype", { insert: "X" }).text, "Xmermaid\ngraph TD\nA-->B\n```");
  assert.ok(applyEditorWiringCommand(fake.capabilities, target, "insertSnippet", { snippet: "for ($1) {}" }).popup.text);
  applyEditorWiringCommand(fake.capabilities, target, "copyWithFormatting");
  const dropped = applyEditorWiringCommand(fake.capabilities, target, "dropIntoEditor", { drop: {} });
  assert.equal(dropped.text.startsWith("src/a.js"), true);
  const pasted = await applyEditorWiringCommand(fake.capabilities, target, "pasteMarkdownImage");
  assert.equal(pasted.markdown.targetPath, "images/screen.png");
  const rendered = applyEditorWiringCommand(fake.capabilities, target, "renderMarkdownExtensions", { container: {} });
  assert.equal(rendered.blocks[0].type, "mermaid");
  assert.ok(fake.calls.some(([name]) => name === "webview"));
});

test("real null adapters register nothing and execute nothing", () => {
  const names = ["editorSelections", "editorDecorations", "editorViewport", "editorOptions", "editorCaret", "clipboardImage", "clipboardRich", "webview"];
  for (const name of names) {
    installEditorCapabilityHost(name, undefined);
    assert.equal(activeEditorCapability(name, () => true), null);
  }
  assert.deepEqual(editorCommandTitles({}), []);
  assert.equal(applyEditorWiringCommand({}, editor("abc"), "addCursorsToAllMatches"), null);
});
