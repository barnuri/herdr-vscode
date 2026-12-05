import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

test("status Select Indentation has a palette entry, because handleCommand handles it", () => {
  const palette = JSON.parse(read("mods/herdr-vscode-status/mod.json")).palette.map((entry) => entry.command);
  assert.ok(palette.includes("herdr-vscode-status.selectIndentation"));
});

test("activity no longer handles terminal wrappers that no palette entry or quick-open row dispatches", () => {
  const activity = read("mods/herdr-vscode-activity/main.js");
  for (const orphan of ["runfile", "clearterm", "recentcmd", "recentdir"]) {
    assert.equal(activity.includes(`command === "${orphan}"`), false, orphan);
  }
  const panelPalette = read("mods/herdr-vscode-panel/mod.json") + read("mods/herdr-vscode-titlebar/mod.json");
  for (const target of ["herdr-vscode-panel.runFile", "herdr-vscode-panel.clear", "herdr-vscode-panel.recent", "herdr-vscode-panel.recentDir"]) {
    assert.ok(panelPalette.includes(`"${target}"`), target);
  }
});
