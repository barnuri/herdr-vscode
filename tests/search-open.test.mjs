import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync(new URL("../mods/herdr-vscode-search/main.js", import.meta.url), "utf8");
const matchRenderer = source.slice(source.indexOf("drawMatchRow("), source.indexOf("drawRow("));

test("search virtual rows delegate opens to list handlers", () => {
  assert.doesNotMatch(matchRenderer, /\.on_click\s*\(/);
  assert.match(source, /\.on_item_click\(\(key, cx\) => this\.clickRow\(key, cx\)\)/);
  assert.match(source, /\.on_item_secondary_click\(/);
});

test("search match context menu offers opening to the side", () => {
  assert.match(source, /label: "Open to the Side"/);
  assert.match(source, /HerdrVscodeSearch\.openResult\(action\.row, true\)/);
});
