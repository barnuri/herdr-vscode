import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";

const iconOf = (source, id) => {
  const match = source.match(new RegExp(`IconButton\\(\\{ id: "${id}", icon: "([^"]+)"`, "u"));
  assert.ok(match, `IconButton ${id} not found`);
  return match[1];
};

test("Markdown preview lock button uses a lock icon, not the eye icon", async () => {
  const source = await readFile(new URL("../mods/herdr-vscode-files/preview.js", import.meta.url), "utf8");
  assert.equal(iconOf(source, "pv-md"), "eye");
  assert.equal(iconOf(source, "pv-lock"), "lock");
});

test("the lock preview icon has an SVG definition in the icons mod", () => {
  assert.ok(existsSync(new URL("../mods/herdr-vscode-icons/ui/lock.svg", import.meta.url)));
});
