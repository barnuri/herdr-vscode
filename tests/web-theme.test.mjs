import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LAYOUT_THEME, overrideCssVars, pickThemeName, themeCssVars, themeCss, themeFromCssVars, xtermTheme } from "../shared/web-theme-core.js";
import { buildWebThemeCss, themeFiles, OUT_FILE } from "../tools/build-web-theme.mjs";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (name) => JSON.parse(fs.readFileSync(path.join(repoRoot, "themes", `${name}.json`), "utf8"));

const EXPECTED_KEYS = [
  "--bg", "--fg", "--side", "--activity", "--tab", "--tab-active", "--status", "--border",
  "--muted", "--accent", "--accent-fg", "--selected", "--hover", "--input", "--raised",
  "--popover", "--selection", "--cursor", "--danger",
  // Text roles derived towards the body colour so every theme clears 4.5:1 (tests/web-colors.test.mjs).
  "--text-meta", "--text-link", "--status-success", "--status-failure", "--status-running",
  "--git-added", "--git-modified", "--git-deleted",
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

test("xtermTheme maps background, foreground, cursor, selection and the 16 ansi colors", () => {
  const theme = load("herdr-vscode-dark-modern");
  const xterm = xtermTheme(theme);
  assert.equal(xterm.background, "#1f1f1f");
  assert.equal(xterm.foreground, theme.foreground);
  assert.equal(xterm.cursor, theme.cursor);
  assert.equal(xterm.selectionBackground, theme.selection);
  assert.equal(xterm.black, theme.ansi[0]);
  assert.equal(xterm.red, theme.ansi[1]);
  assert.equal(xterm.white, theme.ansi[7]);
  assert.equal(xterm.brightBlack, theme.ansi[8]);
  assert.equal(xterm.brightWhite, theme.ansi[15]);
  assert.equal(Object.keys(xterm).length, 4 + 16);
});

test("themeFromCssVars reads the variables themeCssVars sets", () => {
  const theme = load("herdr-vscode-light-modern");
  const vars = themeCssVars(theme);
  assert.deepEqual(themeFromCssVars((name) => vars[name]), {
    background: theme.background, foreground: theme.foreground, selection: theme.selection, cursor: theme.cursor, ansi: theme.ansi,
  });
});

test("LAYOUT_THEME equals the layout's root theme", () => {
  const layout = JSON.parse(fs.readFileSync(path.join(repoRoot, "layouts", "herdr-vscode.json"), "utf8"));
  assert.deepEqual({ ...LAYOUT_THEME }, layout.theme);
});

test("pickThemeName: dark unless autoDetect, then the OS scheme and the preferred themes", () => {
  assert.equal(pickThemeName({}, false), LAYOUT_THEME.dark);
  assert.equal(pickThemeName({ autoDetect: false, preferredLight: "x" }, false), LAYOUT_THEME.dark);
  assert.equal(pickThemeName({ autoDetect: true }, true), LAYOUT_THEME.dark);
  assert.equal(pickThemeName({ autoDetect: true }, false), LAYOUT_THEME.light);
  assert.equal(pickThemeName({ autoDetect: true, preferredLight: "one-monokai" }, false), "one-monokai");
  assert.equal(pickThemeName({ autoDetect: true, preferredDark: "herdr-vscode-dark-plus" }, true), "herdr-vscode-dark-plus");
  assert.equal(pickThemeName({ autoDetect: true, preferredDark: "", preferredLight: 5 }, false), LAYOUT_THEME.light);
});

test("overrideCssVars maps Herdr color names to the themeCssVars variables and drops bad entries", () => {
  assert.deepEqual(overrideCssVars({ accent: "#ff0000", dim: "#112233", accent_foreground: "#000000" }), {
    "--accent": "#ff0000", "--muted": "#112233", "--accent-fg": "#000000",
  });
  const chrome = overrideCssVars({ chrome: "#101010" });
  assert.deepEqual(Object.keys(chrome), ["--side", "--activity", "--tab", "--status"]);
  assert.deepEqual(overrideCssVars({ nope: "#ffffff", accent: "red", border: "#fff" }), {});
  assert.deepEqual(overrideCssVars(null), {});
  assert.deepEqual(overrideCssVars([]), {});
});
