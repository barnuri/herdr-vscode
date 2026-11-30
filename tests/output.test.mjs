import { test } from "node:test";
import assert from "node:assert/strict";
import { isGitLine, channelLines } from "../shared/output-core.js";

const LOG = [
  "2026-12-01T00:00:00.000Z INFO [actions] Merging: git merge dev",
  "2026-12-01T00:00:01.000Z INFO [herdr-vscode-files] Saved a.js",
  "2026-12-01T00:00:02.000Z ERROR [actions] Checking out PR failed: gh pr checkout 12 {\"code\":1}",
  "2026-12-01T00:00:03.000Z INFO [herdr-vscode-changes] git commit -m x",
  "",
].join("\n");

test("isGitLine: git and gh calls, changes and graph mods", () => {
  assert.equal(isGitLine("2026 INFO [actions] Merging: git merge dev"), true);
  assert.equal(isGitLine("2026 INFO [herdr-vscode-files] Saved a.js"), false);
  assert.equal(isGitLine("2026 INFO [herdr-vscode-graph] anything"), true);
});

test("channelLines: git filter, all, max", () => {
  assert.equal(channelLines(LOG, "git").length, 3);
  assert.equal(channelLines(LOG, "all").length, 4);
  assert.deepEqual(channelLines(LOG, "all", 1), [LOG.split("\n")[3]]);
  assert.deepEqual(channelLines("", "git"), []);
});
