import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MENU_CONTEXT, menuAction, menuBindings, moveSelection, installBindings } from "../shared/keymap-core.js";

// G75: mod keys are actions bound in a key context, so they do not fire while focus is in another view.

test("every menu chord is bound to a namespaced action inside the menu context", () => {
  const bindings = menuBindings();
  assert.deepEqual(bindings.map((b) => b.keystroke), ["down", "up", "enter", "escape"]);
  assert.ok(bindings.every((b) => b.context === MENU_CONTEXT), "an unscoped binding would fire in every view");
  assert.deepEqual(bindings.map((b) => b.action), ["next", "prev", "choose", "dismiss"].map(menuAction));
  assert.ok(bindings.every((b) => b.action.startsWith("herdr-vscode.")));
});

test("moveSelection clamps to the list and survives an empty one", () => {
  assert.equal(moveSelection(0, 3, 1), 1);
  assert.equal(moveSelection(2, 3, 1), 2);
  assert.equal(moveSelection(0, 3, -1), 0);
  assert.equal(moveSelection(0, 0, 1), 0);
});

test("installBindings binds once per id and tolerates a host without bind_keys", () => {
  const calls = [];
  const cx = { bind_keys: (list) => calls.push(list) };
  const installed = new Set();
  assert.equal(installBindings(cx, "menu", menuBindings(), installed), true);
  assert.equal(installBindings(cx, "menu", menuBindings(), installed), false);
  assert.equal(calls.length, 1);
  assert.equal(installBindings({}, "other", [], new Set()), false);
});

test("the shared context menu declares the key context and no hand-written key handler", () => {
  const source = readFileSync(new URL("../shared/context-menu.js", import.meta.url), "utf8");
  assert.match(source, /\.key_context\(MENU_CONTEXT\)/);
  assert.match(source, /\.on_action\(menuAction\("choose"\)/);
  assert.doesNotMatch(source, /on_key_down/);
});
