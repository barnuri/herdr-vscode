import test from "node:test";
import assert from "node:assert/strict";
import { LAYOUT_CARDS } from "../tools/cards.mjs";

// ⌘G and ⇧⌘G step through the find matches while the file viewer has focus.
test("find next and previous keys are bound to the files mod", () => {
  const keys = LAYOUT_CARDS["herdr-vscode"].keys["mod:herdr-vscode-files"];
  assert.equal(keys["cmd-g"], "herdr-vscode-files.findNext");
  assert.equal(keys["cmd-shift-g"], "herdr-vscode-files.findPrev");
});

// Ctrl+F finds and Ctrl+H replaces while the file viewer has focus, like VS Code on Windows and Linux.
test("ctrl-f and ctrl-h are bound to find and replace in the files mod", () => {
  const keys = LAYOUT_CARDS["herdr-vscode"].keys["mod:herdr-vscode-files"];
  assert.equal(keys["ctrl-f"], "herdr-vscode-files.find");
  assert.equal(keys["ctrl-h"], "herdr-vscode-files.replace");
});
