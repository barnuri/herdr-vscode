import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// X-9: the caret prompt must name a key that really starts editing.
// cmd-e is bound to herdr-vscode-tabs.switch (tools/cards.mjs), so it must not be advertised.
const lspSource = fs.readFileSync(new URL("../mods/herdr-vscode-files/lsp.js", import.meta.url), "utf8");
const cardsSource = fs.readFileSync(new URL("../tools/cards.mjs", import.meta.url), "utf8");

test("caret prompt does not advertise Cmd+E", () => {
  const prompt = lspSource.match(/Edit the file \(⌘E\)[^"]*/) ?? [];
  assert.equal(prompt.length, 0);
  assert.match(cardsSource, /"cmd-e": "herdr-vscode-tabs\.switch"/);
});

test("caret prompt names the command palette route that starts editing", () => {
  assert.match(lspSource, /Run File: Edit \/ Stop Editing \(⌘⇧P\) to place the caret/);
  assert.match(cardsSource, /"cmd-shift-p": "herdr-vscode-titlebar\.commands"/);
});
