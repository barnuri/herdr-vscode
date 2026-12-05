import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The mods import herdr and gpui-base, which Node cannot load. These tests read the palette
// entries and the command handlers from source.
const modFile = (mod, file) => readFileSync(new URL(`../mods/${mod}/${file}`, import.meta.url), "utf8");

test("Workbench keys: ⇧⌘M opens Problems, ⇧⌘U opens Output, ⌃G goes to line", async () => {
  const { LAYOUT_CARDS } = await import("../tools/cards.mjs");
  const keys = LAYOUT_CARDS["herdr-vscode"].keys["layout:herdr-vscode"];
  assert.equal(keys["cmd-shift-m"], "herdr-vscode-activity.problems");
  assert.equal(keys["cmd-shift-u"], "herdr-vscode-activity.output");
  assert.equal(keys["ctrl-g"], "herdr-vscode-titlebar.line");
});

test("Output is a bottom panel view: the activity mod accepts the output command", () => {
  const source = modFile("herdr-vscode-activity", "main.js");
  assert.match(source, /static PANEL_VIEWS = \[[^\]]*"output"[^\]]*\];/u);
});

test("Palette names VS Code's zoom, theme, welcome, release notes and Output commands", () => {
  const source = modFile("herdr-vscode-titlebar", "quickopen.js");
  const entries = [
    ["app.zoom_in", "View: Zoom In"],
    ["app.zoom_out", "View: Zoom Out"],
    ["app.zoom_reset", "View: Reset Zoom"],
    ["app.settings:look", "Preferences: Color Theme"],
    ["app.welcome", "Help: Welcome"],
    ["app.whats_new", "Help: Release Notes"],
    ["herdr-vscode-activity.output", "View: Show Output"],
    ["herdr-vscode-activity.problems", "View: Show Problems"],
    ["herdr-vscode-titlebar.line", "Go to Line…"],
  ];
  for (const [action, title] of entries) {
    assert.ok(source.includes(`["${action}", "${title}"]`), `palette has ${title} → ${action}`);
  }
});
