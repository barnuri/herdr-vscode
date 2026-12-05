import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { resolveIconTheme } from "../shared/icons-core.js";

test("icons.theme resolves to plain only for \"plain\"", () => {
  assert.equal(resolveIconTheme("plain"), "plain");
  assert.equal(resolveIconTheme("vscode-icons"), "vscode-icons");
  assert.equal(resolveIconTheme(undefined), "vscode-icons");
  assert.equal(resolveIconTheme(""), "vscode-icons");
  assert.equal(resolveIconTheme("Plain"), "vscode-icons");
});

test("native and web file icons both read the icons.theme setting", async () => {
  const loader = await readFile(new URL("../shared/icons.js", import.meta.url), "utf8");
  assert.match(loader, /getSetting\("icons", "theme", "vscode-icons"\)/u);
  const web = await readFile(new URL("../web/client/icons.js", import.meta.url), "utf8");
  assert.match(web, /resolveIconTheme\(iconThemeSource\(\)\) === "plain"/u);
  const shell = await readFile(new URL("../web/client/shell.js", import.meta.url), "utf8");
  assert.match(shell, /setIconThemeSource\(\(\) => host\.settings\.get\("icons", "theme", "vscode-icons"\)\)/u);
});
