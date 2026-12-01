import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("running rows keep row actions outside the row button", async () => {
  const source = await readFile(new URL("../web/client/views/running.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /item\.append\(button\(/u);
  assert.match(source, /item\.append\(main, actions\)/u);
});

test("sidebar mounts into a detached target before publishing", async () => {
  const source = await readFile(new URL("../web/client/shell.js", import.meta.url), "utf8");
  assert.match(source, /const target = document\.createElement\("div"\)/u);
  assert.match(source, /replaceChildren\(target\)/u);
  assert.match(source, /version !== mountVersion/u);
});
