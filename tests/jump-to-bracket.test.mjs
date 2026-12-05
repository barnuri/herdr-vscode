import test from "node:test";
import assert from "node:assert/strict";
import { LAYOUT_CARDS } from "../tools/cards.mjs";
import { applyEditorWiringCommand } from "../shared/editor-wiring-core.js";

// ⇧⌘\ jumps between a bracket and its match while the file viewer has focus.
test("shift-cmd-backslash is bound to jump to bracket in the files mod", () => {
  const keys = LAYOUT_CARDS["herdr-vscode"].keys["mod:herdr-vscode-files"];
  assert.equal(keys["cmd-shift-\\"], "herdr-vscode-files.jumpToBracket");
});

function editor(text, range) {
  let selected = range;
  return {
    value: () => text,
    selected_range: () => selected,
    set_selected_range: (next) => { selected = next; },
    get selected() { return selected; },
  };
}

const decorations = { setEditorDecorations() {}, clearEditorDecorations() {} };

test("jump to bracket moves the caret from an opener to its closer and back", () => {
  const capabilities = { decorations };
  const text = "f(a, [b])";
  const target = editor(text, { start: 1, end: 1 });
  const jumped = applyEditorWiringCommand(capabilities, target, "jumpToBracket");
  assert.deepEqual(jumped, { selections: [{ anchor: 8, active: 8 }] });
  assert.deepEqual(target.selected, { start: 8, end: 8 });
  applyEditorWiringCommand(capabilities, target, "jumpToBracket");
  assert.deepEqual(target.selected, { start: 1, end: 1 });
});

test("jump to bracket from just after a closer returns to its opener and does nothing off a bracket", () => {
  const capabilities = { decorations };
  const target = editor("f(a, [b])", { start: 9, end: 9 });
  assert.deepEqual(applyEditorWiringCommand(capabilities, target, "jumpToBracket").selections, [{ anchor: 1, active: 1 }]);
  const plain = editor("abc", { start: 1, end: 1 });
  assert.equal(applyEditorWiringCommand(capabilities, plain, "jumpToBracket"), null);
  assert.deepEqual(plain.selected, { start: 1, end: 1 });
});
