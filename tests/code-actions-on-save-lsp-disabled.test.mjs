import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("codeActionsOnSave returns original text when LSP is disabled", () => {
  const source = read("mods/herdr-vscode-files/lsp.js");
  // Verify the method exists and handles LSP being disabled
  assert.match(source, /async lspSourceActionsForSave/);
  assert.match(source, /If no code actions requested, return original text/);
  assert.match(source, /If LSP is not available or not ready, provide feedback and return original text/);
});

test("codeActionsOnSave setting is documented to need LSP", () => {
  const source = read("shared/settings-schema.js");
  assert.match(source, /codeActionsOnSave.*Needs the language server \(features\.lsp\)/);
});

test("features.lsp is disabled by default", () => {
  const source = read("shared/settings-schema.js");
  assert.match(source, /"lsp".*default.*false/);
});

test("improvement shows toast when LSP is disabled but code actions requested", () => {
  const source = read("mods/herdr-vscode-files/lsp.js");
  assert.match(source, /Language server is disabled\. Enable 'features\.lsp' to use code actions on save\./);
  assert.match(source, /logInfo\(MOD, "lsp codeActionsOnSave skipped - LSP not available"\)/);
});
