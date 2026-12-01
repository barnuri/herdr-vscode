import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const REQUIRED_VIEWS = [
  "activity", "browser", "changes", "ci", "empty", "files", "graph", "icons", "panel",
  "pending", "projects", "running", "scripts", "search", "status", "tabs", "titlebar",
  "updates", "workspace",
];
const AREAS = ["activity", "panel", "status", "editor"];

test("web registry uses one mount contract for every required view", async () => {
  const source = await readFile(new URL("../web/client/views/index.js", import.meta.url), "utf8");
  for (const id of REQUIRED_VIEWS) {
    const row = new RegExp(`\\{ id: "${id}", title: "[^"]+", icon: "[^"]+", area: "(${AREAS.join("|")})", mount: [^}]+ \\}`, "u");
    assert.match(source, row, `missing ${id} registry contract`);
  }
});

test("every mod from mods has a visible web entry and browser is registered", async () => {
  const { readdir } = await import("node:fs/promises");
  const modNames = (await readdir(new URL("../mods/", import.meta.url), { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name.replace(/^herdr-vscode-/u, ""));
  const source = await readFile(new URL("../web/client/views/index.js", import.meta.url), "utf8");
  for (const name of modNames) {
    assert.match(source, new RegExp(`id: "${name}"`, "u"), `missing web entry for mod ${name}`);
  }
  assert.match(source, /id: "browser"/u);
});
