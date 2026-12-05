import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LAYOUT_CARDS } from "../tools/cards.mjs";

// ⌥Z toggles editor.wordWrap. The files mod handles the command and lists it in the palette.
test("alt-z is bound to the toggle word wrap command in the files mod", () => {
  const keys = LAYOUT_CARDS["herdr-vscode"].keys["mod:herdr-vscode-files"];
  assert.equal(keys["alt-z"], "herdr-vscode-files.toggleWordWrap");
});

test("toggle word wrap is in the files palette", () => {
  const mod = JSON.parse(readFileSync("mods/herdr-vscode-files/mod.json", "utf8"));
  assert.ok(mod.palette.some((item) => item.command === "herdr-vscode-files.toggleWordWrap"));
});

test("toggle word wrap flips editor.wordWrap through setSetting", () => {
  const main = readFileSync("mods/herdr-vscode-files/main.js", "utf8");
  assert.match(main, /command === "toggleWordWrap"\) \{\s*setSetting\("editor", "wordWrap", getSetting\("editor", "wordWrap", false\) !== true\);/);
});
