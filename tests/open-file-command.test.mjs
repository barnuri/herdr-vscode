import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

test("palette has File: Open File… that main.js dispatches to the picker", () => {
  const palette = JSON.parse(read("mods/herdr-vscode-files/mod.json")).palette;
  assert.ok(palette.some((entry) => entry.title === "File: Open File…" && entry.command === "herdr-vscode-files.openFile"));
  const main = read("mods/herdr-vscode-files/main.js");
  assert.ok(main.includes('import { openFilePicker } from "./link.js"'));
  assert.ok(main.includes('command === "openFile"'));
});

test("the picker calls pickFiles and opens each path in a kept tab", () => {
  const link = read("mods/herdr-vscode-files/link.js");
  assert.ok(link.includes("pickFiles({ prompt: \"Open File\", multiple: true })"));
  assert.ok(link.includes("openPath(path, null, null, null, { keep: true })"));
  const links = read("shared/links.js");
  assert.ok(links.includes("{ space: space.id, keep: options.keep }"), "openPath passes keep to showInViewer");
});
