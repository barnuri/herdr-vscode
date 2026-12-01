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

test("blameHover: committed and uncommitted", async () => {
  const { blameHover } = await import("../shared/blame-core.js");
  assert.equal(blameHover({ sha: "0".repeat(40), author: "", time: 0, summary: "" }), "You · Not committed yet");
  assert.equal(blameHover({ sha: "abcdef1234567890", author: "Bar", time: 0, summary: "fix" }), "Bar\nabcdef12  fix");
  assert.match(blameHover({ sha: "abcdef1234567890", author: "Bar", time: 1764547200, summary: "fix" }), /^Bar, 2025-12-01 00:00\n/);
});
