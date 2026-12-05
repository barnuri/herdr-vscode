import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("features.search and features.gitHistory hide their built-in views", () => {
  const source = read("mods/herdr-vscode-activity/main.js");
  assert.match(source, /static VIEW_FEATURES = \/\*\* @type \{Record<string, string>\} \*\/ \(\{ search: "search", history: "gitHistory" \}\)/);
  assert.match(source, /HerdrVscodeActivity\.VIEWS\.filter\(\(view\) => HerdrVscodeActivity\.viewEnabled\(view\.id\)\)/);
  assert.match(source, /return !feature \|\| featureEnabled\(feature\);/);
});

test("the search mod skips the file-link watcher when features.search is off", () => {
  const source = read("mods/herdr-vscode-search/main.js");
  assert.match(source, /if \(getSetting\("features", "search", true\) !== false\) \{\s*watchLinks\(cx\);/);
});

test("the graph mod follows the repo only when features.gitHistory is on", () => {
  const source = read("mods/herdr-vscode-graph/main.js");
  assert.match(source, /if \(featureEnabled\("gitHistory"\)\) \{\s*this\.follow\(cx\);/);
});

test("panel.position is applied at start after settings load", () => {
  const source = read("mods/herdr-vscode-activity/main.js");
  assert.match(source, /static restorePanel\(\) \{\s*const position = getSetting\("panel", "position", null\);/);
  assert.match(source, /await HerdrVscodeActivity\.loadConfig\(\);\s*HerdrVscodeActivity\.restorePanel\(\);/);
});
