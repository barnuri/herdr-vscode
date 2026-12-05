import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { themeCssVars, themeCss } from "../shared/web-theme-core.js";
import { buildWebThemeCss, themeFiles, OUT_FILE } from "../tools/build-web-theme.mjs";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (name) => JSON.parse(fs.readFileSync(path.join(repoRoot, "themes", `${name}.json`), "utf8"));

const EXPECTED_KEYS = [
  "--bg", "--fg", "--side", "--activity", "--tab", "--tab-active", "--status", "--border",
  "--muted", "--accent", "--accent-fg", "--selected", "--hover", "--input", "--raised",
  "--popover", "--selection", "--cursor", "--danger",
  ...Array.from({ length: 16 }, (_, i) => `--ansi${i}`),
];

test("dark-modern maps --bg to its background", () => {
  const theme = load("herdr-vscode-dark-modern");
  assert.equal(themeCssVars(theme)["--bg"], theme.background);
  assert.equal(themeCssVars(theme)["--bg"], "#1f1f1f");
});

test("dark theme sets color-scheme dark, light-modern sets light", () => {
  assert.match(themeCss("herdr-vscode-dark-modern", load("herdr-vscode-dark-modern")), /color-scheme: dark;/);
  const light = themeCss("herdr-vscode-light-modern", load("herdr-vscode-light-modern"));
  assert.match(light, /^\[data-theme="herdr-vscode-light-modern"\] \{/);
  assert.match(light, /color-scheme: light;/);
});

test("every theme file maps all keys to non-empty values", () => {
  const files = themeFiles();
  assert.ok(files.length >= 4, `expected at least 4 themes, got ${files.length}`);
  for (const file of files) {
    const vars = themeCssVars(JSON.parse(fs.readFileSync(file, "utf8")));
    assert.deepEqual(Object.keys(vars), EXPECTED_KEYS, path.basename(file));
    for (const [key, value] of Object.entries(vars)) {
      assert.match(value, /^#[0-9a-fA-F]{6}$/, `${path.basename(file)} ${key}`);
    }
  }
});

test("web/client/theme.css equals the tool output", () => {
  assert.equal(fs.readFileSync(OUT_FILE, "utf8"), buildWebThemeCss());
});
