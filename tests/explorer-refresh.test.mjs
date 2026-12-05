import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Refresh must only re-read folders the user has open. A forced reveal of the active file adds
// its ancestor folders (including the root "") to the open set, so a collapsed root re-expands.
const workspace = "../mods/herdr-vscode-workspace";
const main = readFileSync(new URL(`${workspace}/main.js`, import.meta.url), "utf8");
const reveal = readFileSync(new URL(`${workspace}/reveal.js`, import.meta.url), "utf8");

test("Refresh does not force-reveal the active file, so collapsed roots stay collapsed", () => {
  const body = main.slice(main.indexOf("refreshEverything(/** @type {any} */ cx) {"));
  const refresh = body.slice(0, body.indexOf("\n  }\n"));
  assert.match(refresh, /reloadOpen\(cx\)/);
  assert.doesNotMatch(refresh, /followActiveFile\(cx,\s*true\)/);
});

test("followActiveFile reveals only when the active file changed", () => {
  assert.doesNotMatch(reveal, /followActiveFile\(cx,\s*force\s*=\s*false\)/);
  assert.match(reveal, /followActiveFile\(cx\) \{/);
});
