import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The mods import herdr and gpui-base, which Node cannot load. These tests read the palette
// entries, the key bindings and the command handlers from source.
const modFile = (mod, file) => readFileSync(new URL(`../mods/${mod}/${file}`, import.meta.url), "utf8");

test("Explorer palette commands exist and each one has a handler in the workspace mod", () => {
  const mod = JSON.parse(modFile("herdr-vscode-workspace", "mod.json"));
  const source = modFile("herdr-vscode-workspace", "main.js");
  const palette = mod.palette.map((entry) => entry.command);
  for (const name of ["collapseFolders", "refresh", "newFileHere", "newFolderHere"]) {
    assert.ok(palette.includes(`herdr-vscode-workspace.${name}`), `palette has ${name}`);
    assert.match(source, new RegExp(`${name}: "command[A-Za-z]+"`), `KEY_COMMANDS maps ${name}`);
  }
  for (const method of ["commandCollapseFolders", "commandRefresh", "commandNewFileHere", "commandNewFolderHere"]) {
    assert.match(source, new RegExp(`${method}\\(`), `${method} is defined`);
  }
});

test("Reveal Active File palette command is listed as File: and handled, regardless of autoReveal", () => {
  const mod = JSON.parse(modFile("herdr-vscode-workspace", "mod.json"));
  const source = modFile("herdr-vscode-workspace", "main.js");
  const reveal = modFile("herdr-vscode-workspace", "reveal.js");
  const entry = mod.palette.find((item) => item.command === "herdr-vscode-workspace.revealActiveFile");
  assert.ok(entry, "palette has revealActiveFile");
  assert.equal(entry.title, "File: Reveal Active File in Explorer");
  assert.match(source, /revealActiveFile: "commandRevealActiveFile"/u, "KEY_COMMANDS maps revealActiveFile");
  assert.match(source, /commandRevealActiveFile\([^)]*\) \{\s*this\.revealActiveFile\(cx\);/u, "command calls revealActiveFile");
  assert.match(reveal, /revealActiveFile\(cx\) \{[\s\S]*revealPath\(active\.abs, cx, active\.on\)/u, "revealActiveFile reuses revealPath");
  assert.doesNotMatch(reveal.match(/revealActiveFile\(cx\) \{[\s\S]*?\n  \},/u)?.[0] ?? "", /autoReveal/u, "revealActiveFile ignores autoReveal");
});

test("Search keys reach the search mod: ⇧⌘H replace, F4 and ⇧F4 step through results", async () => {
  const { LAYOUT_CARDS } = await import("../tools/cards.mjs");
  const keys = LAYOUT_CARDS["herdr-vscode"].keys["layout:herdr-vscode"];
  assert.equal(keys["cmd-shift-h"], "herdr-vscode-search.replace");
  assert.equal(keys.f4, "herdr-vscode-search.nextResult");
  assert.equal(keys["shift-f4"], "herdr-vscode-search.prevResult");
});

test("Search mod handles replace, nextResult and prevResult, and only focuses the query on focus", () => {
  const source = modFile("herdr-vscode-search", "main.js");
  assert.match(source, /command === "replace"/u);
  assert.match(source, /command === "nextResult" \? 1 : -1/u);
  assert.match(source, /stepResult\(step, cx\) \{/u);
  assert.match(source, /if \(command === "focus"\) \{[\s\S]*this\.query\.focus\(\);/u);
});
