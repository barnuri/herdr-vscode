// The web theme tokens: secondary text must stay readable on every surface, and the Source Control
// stylesheet must not put its standalone dark defaults on a themed workbench page.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { themeCssVars } from "../shared/web-theme-core.js";
import { themeFiles } from "../tools/build-web-theme.mjs";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");

function luminance(hex) {
  const n = parseInt(hex.replace("#", ""), 16);
  const channel = (shift) => {
    const value = ((n >> shift) & 0xff) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
}

function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((left, right) => right - left);
  return (light + 0.05) / (dark + 0.05);
}

test("secondary text (--muted) reaches 4.5:1 on the page, the chrome and a selection", () => {
  for (const file of themeFiles()) {
    const vars = themeCssVars(JSON.parse(fs.readFileSync(file, "utf8")));
    for (const surface of ["--bg", "--side", "--selected"]) {
      const ratio = contrast(vars["--muted"], vars[surface]);
      assert.ok(ratio >= 4.5, `${path.basename(file)} --muted on ${surface} is ${ratio.toFixed(2)}:1`);
    }
  }
});

test("--dim is a themed token, not a leftover from the standalone Source Control page", () => {
  const shell = read("web/client/shell.css");
  assert.match(shell, /--dim:\s*color-mix\(in srgb, var\(--muted\)/u, "shell.css derives --dim from --muted");
  const scm = read("web/client/scm/scm.css");
  assert.doesNotMatch(scm, /:root\s*\{/u, "scm.css scopes its standalone defaults to pages without a theme");
  assert.match(scm, /:root:not\(\[data-theme\]\)\s*\{/u);
  assert.match(scm, /:root:not\(\[data-theme\]\)\s*\{[^}]*--dim:/u);
});

test("Source Control colours follow the theme tokens on the workbench page", () => {
  const shell = read("web/client/shell.css");
  for (const token of ["--line", "--add", "--del", "--green", "--yellow", "--red"]) {
    assert.match(shell, new RegExp(`${token}:\\s*(var\\(|color-mix\\(in srgb, var\\()`, "u"), `${token} is derived from a token`);
  }
});
