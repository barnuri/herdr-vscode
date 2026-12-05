import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("running rows are flat view rows with their actions outside the row button", async () => {
  const source = await readFile(new URL("../web/client/views/running.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /view-card/u);
  assert.match(source, /viewRow\(/u);
  const helper = await readFile(new URL("../web/client/views/view-row.js", import.meta.url), "utf8");
  assert.match(helper, /row\.append\(box\)/u);
  assert.doesNotMatch(helper, /main\.append\(box\)/u);
});

test("sidebar mounts into a detached target before publishing", async () => {
  const source = await readFile(new URL("../web/client/shell.js", import.meta.url), "utf8");
  assert.match(source, /const target = document\.createElement\("div"\)/u);
  assert.match(source, /replaceChildren\(target\)/u);
  assert.match(source, /version !== mountVersion/u);
});
