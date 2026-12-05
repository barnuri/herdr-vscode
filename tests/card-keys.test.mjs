import { test } from "node:test";
import assert from "node:assert/strict";
import { LAYOUT_CARDS } from "../tools/cards.mjs";

// BUG-012: Ctrl+Shift+G must open Source Control, Cmd+Shift+P must open the herdr-vscode command list (titlebar.commands, the action F1 runs).
const layoutKeys = LAYOUT_CARDS["herdr-vscode"].keys["layout:herdr-vscode"];

test("ctrl-shift-g opens Source Control inside the herdr-vscode layout", () => {
  assert.equal(layoutKeys["ctrl-shift-g"], "herdr-vscode-activity.scm");
});

test("cmd-shift-p opens the herdr-vscode command list inside the herdr-vscode layout", () => {
  assert.equal(layoutKeys["cmd-shift-p"], "herdr-vscode-titlebar.commands");
});

// Change navigation: F7 and ⌥F5 step to the next or previous change in the diff view.
test("f7 and alt-f5 step through the changes of the diff view", () => {
  assert.equal(layoutKeys["f7"], "herdr-vscode-changes.nextChange");
  assert.equal(layoutKeys["shift-f7"], "herdr-vscode-changes.prevChange");
  assert.equal(layoutKeys["alt-f5"], "herdr-vscode-changes.nextChange");
  assert.equal(layoutKeys["shift-alt-f5"], "herdr-vscode-changes.prevChange");
});
