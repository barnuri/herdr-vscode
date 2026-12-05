import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const repoRoot = new URL("..", import.meta.url).pathname;
const read = (path) => fs.readFileSync(`${repoRoot}${path}`, "utf8");

test("shared/ui.js exports viewRoot with a region role default", () => {
  assert.match(read("shared/ui.js"), /export function viewRoot\(id, label, role = "region", box = v_flex\)/);
});

const roots = [
  ["mods/herdr-vscode-workspace/main.js", 'viewRoot(HerdrVscodeWorkspace.MOD, "Explorer")'],
  ["mods/herdr-vscode-changes/panel.js", 'viewRoot(MOD, "Source Control")'],
  ["mods/herdr-vscode-search/main.js", 'viewRoot("herdr-vscode-search", "Search")'],
  ["mods/herdr-vscode-running/main.js", 'viewRoot(HerdrVscodeRunning.MOD, "Running")'],
  ["mods/herdr-vscode-panel/main.js", 'viewRoot("herdr-vscode-panel", "Panel", "region", h_flex)'],
  ["mods/herdr-vscode-tabs/main.js", 'viewRoot("herdr-vscode-tabs", "Tabs", "region", h_flex)'],
];

for (const [path, call] of roots) {
  test(`${path} sets its view root through viewRoot`, () => {
    const source = read(path);
    assert.ok(source.includes(call), `missing ${call}`);
    assert.match(source, /import \{[^}]*\bviewRoot\b[^}]*\} from "\.\/ui\.js";/);
  });
}
