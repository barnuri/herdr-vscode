import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const css = () => readFile(new URL("../web/client/views/keyboard.css", import.meta.url), "utf8");

// Returns the body of the first @media block whose query contains the given text.
const mediaBlock = (source, queryPart) => {
const blocks = source.split("@media").slice(1);
  const block = blocks.find((text) => text.split("{", 1)[0].includes(queryPart));
  assert.ok(block, `no @media block with query containing "${queryPart}"`);
  return block;
};

test("terminal key bar is hidden at width >= 900px with a fine pointer", async () => {
  const source = await css();
  const block = mediaBlock(source, "min-width: 900px");
  assert.match(block.split("{", 1)[0], /\(min-width:\s*900px\)\s*and\s*\(pointer:\s*fine\)/u);
  assert.match(block, /\.terminal-keybar\s*\{\s*display:\s*none;?\s*\}/u);
});

test("terminal key bar has exactly one hiding rule, the desktop media query", async () => {
  const source = await css();
  const hidingRule = /\.terminal-keybar\s*\{[^}]*display:\s*none/u;
  const hidingBlocks = source.split("@media").slice(1).filter((text) => hidingRule.test(text));
  assert.equal(hidingBlocks.length, 1);
});
