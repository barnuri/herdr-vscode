import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const registry = async () => {
  const source = await readFile(new URL("../web/client/views/index.js", import.meta.url), "utf8");
  return [...source.matchAll(/icon: "([^"]+)"/gu)].map((match) => match[1]);
};

test("every web registry icon has an SVG definition", async () => {
  const source = await readFile(new URL("../web/client/icons.js", import.meta.url), "utf8");
  const iconNames = [...source.matchAll(/^  "?([a-z][a-z-]*)"?: "/gmu)].map((match) => match[1]);
  const ids = await registry();
  assert.ok(ids.length > 0);
  for (const id of ids) {
    assert.ok(iconNames.includes(id), `missing icon ${id}`);
  }
});

test("every SVG icon uses a 16 by 16 codicon-style viewBox", async () => {
  const source = await readFile(new URL("../web/client/icons.js", import.meta.url), "utf8");
  assert.match(source, /viewBox", "0 0 16 16"/u);
  assert.match(source, /stroke", "currentColor"/u);
  assert.match(source, /image\.loading = "lazy"/u);
});

test("file icon helper is wired to the shared iconFor resolver", async () => {
  const source = await readFile(new URL("../web/client/icons.js", import.meta.url), "utf8");
  assert.match(source, /import \{ iconFor(, resolveIconTheme)? \} from "\/shared\/icons-core\.js"/u);
  assert.match(source, /iconFor\(table, path/u);
  for (const view of ["workspace", "files", "search", "quick-open", "tabs"]) {
    const viewSource = await readFile(new URL(`../web/client/views/${view}.js`, import.meta.url), "utf8");
    assert.match(viewSource, /fileIcon\(/u, `${view} does not render a file icon`);
  }
});
