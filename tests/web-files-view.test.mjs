import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// files.js imports browser-only absolute paths, so the rules are checked against the source text.
const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), "utf8");

test("file preview takes the full editor body width (BUG-005, G98)", () => {
  const css = read("web/client/views/views.css");
  const rule = css.match(/^\.file-preview \{([^}]*)\}/m)?.[1] ?? "";
  assert.match(rule, /flex:\s*1 1 0/);
  assert.match(rule, /width:\s*100%/);
});

test("search hit on line 1 places the caret at its column (G6)", () => {
  const js = read("web/client/views/files.js");
  assert.match(js, /if \(\(state\.line > 1 \|\| state\.column > 1\) && !state\.loading\)/);
});
