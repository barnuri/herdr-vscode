import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

test("tab menu offers Close All and Close Saved", () => {
  const popups = read("mods/herdr-vscode-tabs/popups.js");
  assert.ok(popups.includes('label: "Close All"'), "Close All row");
  assert.ok(popups.includes('label: "Close Saved"'), "Close Saved row");
  assert.ok(popups.includes('closeTabs(tabs, "menu Close All")'), "Close All closes every visible tab");
  assert.ok(popups.includes('closeTabs(tabs, "menu Close Saved", true)'), "Close Saved skips dirty tabs");
});

test("palette has Close All and Close Saved entries that main.js handles", () => {
  const palette = JSON.parse(read("mods/herdr-vscode-tabs/mod.json")).palette.map((entry) => entry.command);
  assert.ok(palette.includes("herdr-vscode-tabs.closeAll"));
  assert.ok(palette.includes("herdr-vscode-tabs.closeSaved"));
  const main = read("mods/herdr-vscode-tabs/main.js");
  assert.ok(main.includes('command === "closeAll"'));
  assert.ok(main.includes('command === "closeSaved"'));
});
