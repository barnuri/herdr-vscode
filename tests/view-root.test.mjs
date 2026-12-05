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
  ["mods/herdr-vscode-empty/main.js", 'viewRoot("herdr-vscode-empty", "Welcome")'],
  ["mods/herdr-vscode-icons/main.js", 'viewRoot("herdr-vscode-icons", "Icon theme")'],
  ["mods/herdr-vscode-updates/main.js", 'viewRoot(HerdrVscodeUpdates.MOD, "Updates")'],
  ["mods/herdr-vscode-titlebar/main.js", 'viewRoot("herdr-vscode-titlebar", "Title bar", "region", h_flex)'],
  ["mods/herdr-vscode-pending/main.js", 'viewRoot(HerdrVscodePending.MOD, "Pending Repos")'],
  ["mods/herdr-vscode-projects/main.js", 'viewRoot(HerdrVscodeProjects.MOD, "Projects")'],
  ["mods/herdr-vscode-status/main.js", 'viewRoot(HerdrVscodeStatus.MOD, "Status bar", "region", h_flex)'],
  ["mods/herdr-vscode-ci/main.js", 'viewRoot(HerdrVscodeCi.MOD, "CI / CD")'],
  ["mods/herdr-vscode-graph/main.js", 'viewRoot(HerdrVscodeGraph.MOD, "Git History")'],
  ["mods/herdr-vscode-scripts/main.js", 'viewRoot(HerdrVscodeScripts.MOD, "NPM Scripts", "region", h_flex)'],
  ["mods/herdr-vscode-activity/main.js", 'viewRoot("herdr-vscode-activity", "Activity Bar")'],
];

for (const [path, call] of roots) {
  test(`${path} sets its view root through viewRoot`, () => {
    const source = read(path);
    assert.ok(source.includes(call), `missing ${call}`);
    assert.match(source, /import \{[^}]*\bviewRoot\b[^}]*\} from "\.\/ui\.js";/);
  });
}
