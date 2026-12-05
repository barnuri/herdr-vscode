import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The editors import gpui-base and herdr, which Node cannot load. This test reads their init
// methods from source: each must focus its search box on open, and again after the first render.
const read = (file) => readFileSync(new URL(`../mods/herdr-vscode-activity/${file}`, import.meta.url), "utf8");

/** @param {string} source @param {string} method */
function initBody(source, method) {
  const start = source.indexOf(`${method}(cx) {`);
  assert.notEqual(start, -1, `${method} not found`);
  const end = source.indexOf("\n  },", start);
  return source.slice(start, end);
}

for (const [file, method] of [["keybindings-editor.js", "initKeybindingsEditor"], ["settings-editor.js", "initSettingsEditor"]]) {
  test(`${method}: focuses the search box on open and retries after the first render`, () => {
    const source = read(file);
    const body = initBody(source, method);
    assert.match(body, /this\.query\.focus\(\);/u);
    assert.match(body, /cx\.timer\.after\(QUERY_FOCUS_RETRY_MS, \(\) => this\.query\.focus\(\)\);/u);
    assert.match(source, /const QUERY_FOCUS_RETRY_MS = 300;/u);
  });
}
