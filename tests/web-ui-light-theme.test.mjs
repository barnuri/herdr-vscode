// Views take their colours from the theme tokens. Fixed dark colours made the light theme unreadable:
// a selected graph row put dark text on a dark blue fill, and the current find match did the same.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const css = fs.readFileSync(path.join(repoRoot, "web/client/views/views.css"), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");

const rules = new Map();
for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
  for (const selector of match[1].split(",").map((part) => part.trim().replace(/\s+/gu, " "))) {
    rules.set(selector, [...(rules.get(selector) ?? []), match[2]]);
  }
}

function declarations(selector) {
  const bodies = rules.get(selector);
  assert.ok(bodies, `views.css declares ${selector}`);
  return bodies.join("\n");
}

// A raw colour is any hex or rgb() outside the fallback of a var().
function withoutVarFallbacks(text) {
  return text.replace(/var\([^)]*\)/gu, "");
}

test("a selected graph row and a hovered CI run use the selection token", () => {
  for (const selector of [".graph-row.active", ".ci-run:hover"]) {
    const body = declarations(selector);
    assert.match(body, /background:\s*var\(--selected\)/u);
    assert.doesNotMatch(withoutVarFallbacks(body), /#[0-9a-fA-F]{3,8}\b|rgba?\(/u);
  }
});

test("the current find match and the editor selection follow the theme", () => {
  assert.match(declarations(".find-current"), /background:\s*var\(--selection\)/u);
  assert.match(declarations(".file-editor::selection"), /background:\s*color-mix\(in srgb, var\(--selection\)/u);
  assert.doesNotMatch(withoutVarFallbacks(declarations(".find-current")), /#[0-9a-fA-F]{3,8}\b|rgba?\(/u);
});

test("Markdown links and code blocks use theme colours", () => {
  const link = declarations(".markdown-preview a");
  assert.match(link, /color-mix\(in srgb, var\(--accent\)/u);
  assert.doesNotMatch(withoutVarFallbacks(link), /#[0-9a-fA-F]{3,8}\b|rgba?\(/u);
  assert.match(declarations(".markdown-preview code"), /color-mix\(in srgb, var\(--fg\)/u);
  assert.match(declarations(".markdown-preview pre.md-code"), /color-mix\(in srgb, var\(--fg\)/u);
});

test("CI status glyphs use the ANSI tokens", () => {
  assert.match(declarations(".ci-run.success .run-glyph"), /var\(--ansi2\)/u);
  assert.match(declarations(".ci-run.failure .run-glyph"), /var\(--ansi1\)/u);
  assert.match(declarations(".ci-run.running .run-glyph"), /var\(--ansi4\)/u);
});

test("diff tints, the active chip and floating shadows use tokens", () => {
  assert.match(declarations(".search-diff del"), /var\(--ansi1\)/u);
  assert.match(declarations(".search-diff ins"), /var\(--ansi2\)/u);
  assert.match(declarations(".view-chip.active"), /var\(--accent-fg\)/u);
  assert.match(declarations(".quick-open-view"), /var\(--shadow-color\)/u);
  assert.match(declarations(".find-bar"), /var\(--shadow-color\)/u);
});
