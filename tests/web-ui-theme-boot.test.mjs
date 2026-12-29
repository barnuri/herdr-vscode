// The workbench paints the right theme before the module script runs: a small head script reads the
// cached resolved theme (or the OS scheme on a first visit), and the page declares color-scheme.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LAYOUT_THEME } from "../shared/web-theme-core.js";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = fs.readFileSync(path.join(repoRoot, "web/client/index.html"), "utf8");
const shell = fs.readFileSync(path.join(repoRoot, "web/client/shell.js"), "utf8");

test("index.html declares both colour schemes", () => {
  assert.match(html, /<meta name="color-scheme" content="dark light">/u);
});

test("the theme is applied in the head, before the stylesheets and the module", () => {
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gu)].map((match) => match[0]);
  assert.equal(scripts.length, 1, "one inline head script");
  const script = scripts[0];
  assert.ok(html.indexOf(script) < html.indexOf("<link rel=\"stylesheet\""), "the theme script runs before the stylesheets");
  assert.ok(html.indexOf(script) < html.indexOf("type=\"module\""), "the theme script runs before the module");
  assert.match(script, /localStorage\.getItem/u);
  assert.match(script, /prefers-color-scheme/u);
  assert.match(script, /dataset\.theme/u);
});

test("the pre-paint fallbacks are the layout's own theme names", () => {
  const names = [...html.matchAll(/herdr-vscode-(?:dark|light)-modern/gu)].map((match) => match[0]);
  assert.ok(names.includes(LAYOUT_THEME.dark), "the dark fallback is LAYOUT_THEME.dark");
  assert.ok(names.includes(LAYOUT_THEME.light), "the light fallback is LAYOUT_THEME.light");
});

test("the shell caches the resolved theme for the next first paint", () => {
  assert.match(shell, /localStorage\.setItem\(\s*"herdr-vscode\.theme"/u);
});
