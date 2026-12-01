import { test } from "node:test";
import assert from "node:assert/strict";
import { osScheme, themeForScheme, applyColorOverrides, DEFAULT_DARK, DEFAULT_LIGHT } from "../shared/theme-core.js";

const THEMES = [
  { name: "one-monokai", light: false },
  { name: DEFAULT_DARK, light: false },
  { name: DEFAULT_LIGHT, light: true },
  { name: "solarized-light", light: true },
];

test("TH-02 osScheme reads `defaults read -g AppleInterfaceStyle`", () => {
  assert.equal(osScheme({ code: 0, stdout: "Dark\n" }), "dark");
  assert.equal(osScheme({ code: 1, stdout: "" }), "light");
  assert.equal(osScheme(null), null);
});

test("TH-02 themeForScheme switches only when the lightness differs", () => {
  assert.equal(themeForScheme("dark", "one-monokai", THEMES), null, "a dark theme stays in dark mode");
  assert.equal(themeForScheme("light", "one-monokai", THEMES), DEFAULT_LIGHT);
  assert.equal(themeForScheme("light", "one-monokai", THEMES, { light: "solarized-light" }), "solarized-light");
  assert.equal(themeForScheme("dark", "solarized-light", THEMES), DEFAULT_DARK);
  assert.equal(themeForScheme("dark", "solarized-light", THEMES, { dark: "missing" }), "one-monokai", "falls back to any dark theme");
  assert.equal(themeForScheme(null, "one-monokai", THEMES), null);
  assert.equal(themeForScheme("light", "x", []), null);
});

test("TH-03 color overrides change only known valid theme colors", () => {
  const base = { background: "#111111", accent: "#222222", foreground: "#ffffff" };
  assert.deepEqual(applyColorOverrides(base, { accent: "#abcdef", background: "bad", unknown: "#333333" }), { ...base, accent: "#abcdef" });
  assert.equal(applyColorOverrides(base, null), base);
});
