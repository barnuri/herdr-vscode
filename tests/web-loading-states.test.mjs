import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), "utf8");
const VIEWS = ["web/client/views/graph.js", "web/client/views/ci.js", "web/client/views/search.js"];

test("a loading list is skeleton rows with the real row height, not a bare Loading line", () => {
  for (const file of VIEWS) {
    const source = read(file);
    assert.match(source, /skeletonRows\(/u, `${file} draws skeleton rows`);
    assert.doesNotMatch(source, /"Loading…"|"Searching…"|">Loading|Loading&hellip;/u, `${file} has no bare loading line`);
  }
  const helper = read("web/client/views/shared-dom.js");
  assert.match(helper, /export function skeletonRows/u);
  assert.match(helper, /role", "status"/u, "the skeleton is announced as a status");
  const css = read("web/client/views/views.css");
  assert.match(css, /\.skeleton-row\s*\{[^}]*min-height:\s*44px/u, "a skeleton row is as tall as the real row");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*\.skeleton-bar[^}]*animation:\s*none/u, "the pulse stops under reduced motion");
});

test("a slow load names the case and offers a retry", () => {
  for (const file of VIEWS) {
    assert.match(read(file), /noteWhenSlow\(/u, `${file} notes a slow load`);
  }
  const helper = read("web/client/views/shared-dom.js");
  assert.match(helper, /export const SLOW_MS = 8000/u);
  assert.match(helper, /export function slowNote/u);
  assert.match(helper, /Still loading\. The server is slow or busy\./u);
  assert.match(helper, /textContent = "Retry"|button\("Retry"/u, "the note has a Retry");
});

test("an empty result names what to change", () => {
  const search = read("web/client/views/search.js");
  assert.doesNotMatch(search, /"No results\."/u);
  assert.match(search, /No matches for/u, "the empty search names the query");
  assert.match(search, /Match Case|include/u, "the empty search names the fix");
  assert.match(read("web/client/views/ci.js"), /No runs/u);
  assert.match(read("web/client/views/graph.js"), /No commits/u);
});
