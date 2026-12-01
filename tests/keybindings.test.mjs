import { test } from "node:test";
import assert from "node:assert/strict";
import { shortcutRows, filterShortcuts, paletteAction, actionSource, parseManifests, HERDR_SOURCE } from "../shared/keybindings-core.js";

const commands = [
  { name: "app.palette", description: "Opens the command palette", args: [] },
  { name: "tab.select", description: "Selects a tab", args: [{ name: "index", required: true }] },
  { name: "app.settings", description: "Opens settings", args: [] },
];
const bindings = [
  { section: "global", keys: "cmd-shift-p", action: "app.palette" },
  { section: "global", keys: "cmd-1", action: "tab.select:1" },
  { section: "layout:herdr-vscode", keys: "cmd-p", action: "herdr-vscode-titlebar.goto" },
  { section: "layout:herdr-vscode", keys: "ctrl-`", action: "herdr-vscode-activity.panel" },
  { section: "layout:herdr-vscode", keys: "cmd-j", action: "herdr-vscode-activity.panel" },
];
const palettes = [
  { mod: "herdr-vscode-titlebar", entries: [{ title: "Quick Open: Go to File", command: "herdr-vscode-titlebar.goto", args: {}, words: "quick open" }] },
  { mod: "herdr-vscode-activity", entries: [{ title: "Preferences: Open Settings (UI)", command: "herdr-vscode-activity.settings" }] },
];

test("paletteAction: no args, one plain arg, else JSON", () => {
  assert.equal(paletteAction({ command: "x.y", args: {} }), "x.y");
  assert.equal(paletteAction({ command: "mod.open", args: { name: "ci" } }), "mod.open:ci");
  assert.equal(paletteAction({ command: "a.b", args: { x: 1, y: 2 } }), '{"command":"a.b","args":{"x":1,"y":2}}');
});

test("actionSource: Herdr, the mod, or the action kind", () => {
  const names = new Set(["tab.select"]);
  assert.equal(actionSource("tab.select:2", names), HERDR_SOURCE);
  assert.equal(actionSource("herdr-vscode-files.save", names), "herdr-vscode-files");
  assert.equal(actionSource("send:\u001bb", names), "send");
  assert.equal(actionSource("terminal", names), "terminal");
});

test("shortcutRows: one row per binding, then every command without a key", () => {
  const rows = shortcutRows({ commands, bindings, palettes });
  const goto = rows.find((row) => row.action === "herdr-vscode-titlebar.goto");
  assert.deepEqual(goto, { title: "Quick Open: Go to File", action: "herdr-vscode-titlebar.goto", keys: "cmd-p", when: "layout herdr-vscode", source: "herdr-vscode-titlebar", words: "quick open" });
  assert.equal(rows.filter((row) => row.action === "herdr-vscode-activity.panel").length, 2);
  const settings = rows.find((row) => row.action === "herdr-vscode-activity.settings");
  assert.equal(settings.keys, null);
  assert.equal(settings.source, "herdr-vscode-activity");
  assert.ok(rows.some((row) => row.action === "app.settings" && row.keys === null && row.source === HERDR_SOURCE));
  assert.ok(!rows.some((row) => row.action === "app.palette" && row.keys === null), "a bound command gets no extra unbound row");
  assert.equal(rows.find((row) => row.action === "tab.select:1").title, "Tab: Select (1)");
  const titles = rows.map((row) => row.title);
  assert.deepEqual(titles, [...titles].sort((a, b) => a.localeCompare(b)));
});

test("filterShortcuts: words match title, command, when, source and key in any spelling", () => {
  const rows = shortcutRows({ commands, bindings, palettes });
  const actions = (query) => filterShortcuts(rows, query).map((row) => row.action);
  assert.deepEqual(actions("go to file"), ["herdr-vscode-titlebar.goto"]);
  assert.deepEqual(actions("cmd+shift+p"), ["app.palette"]);
  assert.deepEqual(actions("⇧⌘p"), ["app.palette"]);
  assert.deepEqual(actions("cmd-1"), ["tab.select:1"]);
  assert.ok(actions("layout herdr-vscode").includes("herdr-vscode-activity.panel"));
  assert.equal(filterShortcuts(rows, "  ").length, rows.length);
});

test("parseManifests: collects palettes and mod keys, and skips broken files", () => {
  const parsed = parseManifests([
    { mod: "a", text: '{"palette":[{"title":"A","command":"a.x"}],"keys":{"layout:x":{"cmd-a":"a.x"}}}' },
    { mod: "b", text: '{"place":"none"}' },
    { mod: "object", text: '{"keys":{"terminal":{"cmd-x":{"command":"pane.close","args":{"pane":"p1"}}}}}' },
    { mod: "c", text: "{oops" },
    { mod: "d", text: null },
  ]);
  assert.deepEqual(parsed, {
    palettes: [{ mod: "a", entries: [{ title: "A", command: "a.x" }] }],
    bindings: [
      { section: "layout:x", keys: "cmd-a", action: "a.x" },
      { section: "terminal", keys: "cmd-x", action: { command: "pane.close", args: { pane: "p1" } } },
    ],
  });
});
