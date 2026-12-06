import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { configuredPollMs } from "../mods/herdr-vscode-changes/poll-core.js";

test("configuredPollMs follows polling.sourceControlMs", () => {
  assert.equal(configuredPollMs(3000, 10000), 3000);
  assert.equal(configuredPollMs("3000", 10000), 3000);
});

test("configuredPollMs clamps to the minimum and falls back when unset", () => {
  assert.equal(configuredPollMs(200, 10000), 1000);
  assert.equal(configuredPollMs(undefined, 10000), 10000);
  assert.equal(configuredPollMs(Number.NaN, 10000), 10000);
});

test("the changes mod base refresh reads polling.sourceControlMs", () => {
  const source = fs.readFileSync(new URL("../mods/herdr-vscode-changes/main.js", import.meta.url), "utf8");
  assert.match(source, /configuredMs = configuredPollMs\(getSetting\("polling", "sourceControlMs"/);
  assert.match(source, /isGitWatched\([^)]*\) \? Math\.max\(configuredMs, HerdrVscodeChanges\.WATCHED_REFRESH_MS\)/);
});
