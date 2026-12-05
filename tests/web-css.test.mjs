import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const CSS = readFileSync(new URL("../web/client/shell.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

// Splits the stylesheet into its top-level blocks. `top` is false for an at-rule such as @media.
function blocks(text) {
  const out = [];
  let depth = 0;
  let start = 0;
  let open = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "{") {
      if (depth === 0) open = i;
      depth++;
    } else if (text[i] === "}") {
      depth--;
      if (depth === 0) {
        const head = text.slice(start, open).trim();
        out.push({ head, body: text.slice(open + 1, i), top: !head.startsWith("@") });
        start = i + 1;
      }
    }
  }
  return out;
}

const all = blocks(CSS);
const topRules = all.filter((block) => block.top);
const mediaBlocks = all.filter((block) => block.head.startsWith("@media"));

test("shell.css parses into rules and media blocks", () => {
  assert.ok(topRules.length > 50);
  assert.ok(mediaBlocks.length >= 2);
});

test("no rule is defined twice at the top level of shell.css", () => {
  const seen = new Set();
  const duplicates = [];
  for (const rule of topRules) {
    const selectors = rule.head.split(",").map((part) => part.trim().replace(/\s+/g, " ")).sort().join(", ");
    if (seen.has(selectors)) duplicates.push(selectors);
    seen.add(selectors);
  }
  assert.deepEqual(duplicates, []);
});

test("min-height: 44px appears only inside a media block", () => {
  const offenders = topRules.filter((rule) => /min-height:\s*44px/.test(rule.body)).map((rule) => rule.head);
  assert.deepEqual(offenders, []);
});

test("the touch media block carries the 44px sizes", () => {
  const touch = mediaBlocks.find((block) => block.head.includes("pointer: coarse"));
  assert.ok(touch, "a (max-width: 720px), (pointer: coarse) block exists");
  assert.match(touch.head, /max-width:\s*720px/);
  assert.match(touch.body, /min-height:\s*44px/);
});

test("the status bar is one rule", () => {
  assert.equal(topRules.filter((rule) => rule.head.split(",").some((part) => part.trim() === ".statusbar")).length, 1);
});

test("shell.css has no hex colors", () => {
  assert.deepEqual(CSS.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], []);
});
