import { test } from "node:test";
import assert from "node:assert/strict";
import { VSCODE_SYNTAX } from "../shared/vscode-syntax-core.js";

test("VSCODE_SYNTAX: one token map per supported theme background", () => {
  assert.deepEqual(Object.keys(VSCODE_SYNTAX).toSorted(), ["#1e1e1e", "#1f1f1f", "#ffffff"]);
});

test("VSCODE_SYNTAX: every theme carries the same token set", () => {
  const themes = Object.keys(VSCODE_SYNTAX);
  const reference = Object.keys(VSCODE_SYNTAX[themes[0]]).toSorted();
  assert.equal(reference.length, 30);
  for (const theme of themes) {
    assert.deepEqual(Object.keys(VSCODE_SYNTAX[theme]).toSorted(), reference, `${theme} token set differs`);
  }
});

test("VSCODE_SYNTAX: every token colour is a #rrggbb hex", () => {
  for (const [theme, tokens] of Object.entries(VSCODE_SYNTAX)) {
    for (const [token, color] of Object.entries(tokens)) {
      assert.match(color, /^#[0-9a-f]{6}$/u, `${theme} ${token} = ${color}`);
    }
  }
});
