import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lspSource = fs.readFileSync(new URL("../mods/herdr-vscode-files/lsp.js", import.meta.url), "utf8");
const cardsSource = fs.readFileSync(new URL("../tools/cards.mjs", import.meta.url), "utf8");

test("Cmd+E starts file editing", () => {
  assert.match(cardsSource, /"cmd-e": "herdr-vscode-files\.edit"/);
  assert.doesNotMatch(cardsSource, /"cmd-e": "herdr-vscode-tabs\.switch"/);
});

test("caret prompt names the Cmd+E route that starts editing", () => {
  assert.match(lspSource, /Edit the file \(⌘E\) to place the caret/);
});
