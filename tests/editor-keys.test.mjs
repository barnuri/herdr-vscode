import { test } from "node:test";
import assert from "node:assert/strict";
import { LAYOUT_CARDS } from "../tools/cards.mjs";

// G52: ⌃1-9 open the editor tab at that index (⌃9 the last one), next and previous editor cycle the tabs.
const layoutKeys = LAYOUT_CARDS["herdr-vscode"].keys["layout:herdr-vscode"];

test("ctrl-1 to ctrl-9 open the editor tab at that index", () => {
  for (let n = 1; n <= 9; n += 1) {
    assert.equal(layoutKeys[`ctrl-${n}`], `herdr-vscode-tabs.openEditor${n}`);
  }
});

test("cmd-alt-right and cmd-alt-left open the next and previous editor", () => {
  assert.equal(layoutKeys["cmd-alt-right"], "herdr-vscode-tabs.nextEditor");
  assert.equal(layoutKeys["cmd-alt-left"], "herdr-vscode-tabs.prevEditor");
});
