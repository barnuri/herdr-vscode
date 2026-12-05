import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const repoRoot = new URL("..", import.meta.url).pathname;

// Handlers whose command has no palette entry and no other caller. They are deleted, not kept dead (G90).
const DELETED = [
  { file: "mods/herdr-vscode-panel/main.js", command: "quickFix" },
  { file: "mods/herdr-vscode-files/edit.js", command: "completeMarkdownPath" },
];

for (const { file, command } of DELETED) {
  test(`${command} handler is deleted from ${file}`, () => {
    const source = fs.readFileSync(`${repoRoot}${file}`, "utf8");
    assert.equal(source.includes(`"${command}"`), false);
  });
}
