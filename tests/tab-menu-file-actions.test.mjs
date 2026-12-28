import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

test("tab menu offers Copy Path, Reveal in Finder and Split Down for file tabs", () => {
  const popups = read("mods/herdr-vscode-tabs/popups.js");
  assert.ok(popups.includes('label: "Copy Path"'), "Copy Path row");
  assert.ok(popups.includes('label: "Reveal in Finder"'), "Reveal in Finder row");
  assert.ok(popups.includes('label: "Split Down"'), "Split Down row");
  assert.ok(popups.includes('exec("open", ["-R", "--", filePath])'), "Reveal selects the file in Finder");
  assert.ok(popups.includes('splitEditor("down")'), "Split Down reuses splitEditor");
});

test("Copy Path writes the absolute file path to the clipboard", () => {
  const popups = read("mods/herdr-vscode-tabs/popups.js");
  assert.ok(popups.includes("cx.write_to_clipboard(item.copy)"), "clickMenuItem copies item.copy");
  assert.ok(popups.includes("`${described.value.root}/${described.value.rel ?? described.value.path}`"), "path is root plus relative file");
});

test("Copy Path and Reveal in Finder are omitted when no filePath", () => {
  const popups = read("mods/herdr-vscode-tabs/popups.js");
  const hasCopyPath = popups.includes('id: "copyPath"');
  const hasReveal = popups.includes('id: "reveal"');
  assert.ok(!hasCopyPath, "Copy Path menu item should not be added when no filePath");
  assert.ok(!hasReveal, "Reveal in Finder menu item should not be added when no filePath");
});
