import { test } from "node:test";
import assert from "node:assert/strict";
import { isGitLine, channelLines, followIndex, linesAfterClear, outputPath, outputRefreshDue, OUTPUT_CHANNELS } from "../shared/output-core.js";
import { markdownAnchor, renameMarkdownHeading } from "../shared/text-core.js";

const LOG = [
  "2026-12-01T00:00:00.000Z INFO [actions] Merging: git merge dev",
  "2026-12-01T00:00:01.000Z INFO [herdr-vscode-files] Saved a.js",
  "2026-12-01T00:00:02.000Z ERROR [actions] Checking out PR failed: gh pr checkout 12 {\"code\":1}",
  "2026-12-01T00:00:03.000Z INFO [herdr-vscode-changes] git commit -m x",
  "",
].join("\n");

test("output channels name their source files", () => {
  assert.ok(OUTPUT_CHANNELS.some(([id, label]) => id === "web" && label === "Web server"));
  assert.equal(outputPath("web"), "Library/Logs/herdr-vscode-web.log");
  assert.equal(outputPath("git"), "Library/Logs/herdr-vscode/herdr-vscode.log");
});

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

test("linesAfterClear hides the cleared snapshot and keeps new lines", () => {
  assert.deepEqual(linesAfterClear(["old", "marker", "new"], "marker"), ["new"]);
  assert.deepEqual(linesAfterClear(["same", "same", "new"], "same"), ["new"]);
  assert.deepEqual(linesAfterClear(["new after tail rotation"], "rolled"), ["new after tail rotation"]);
});

test("Markdown anchors normalize punctuation and whitespace", () => {
  assert.equal(markdownAnchor("  Héllo,   VS Code!  "), "héllo-vs-code");
});

test("renameMarkdownHeading updates matching headings and fragment links", () => {
  const markdown = "# Old Heading\n\n[Jump](#old-heading)\n\n[Title](doc.md#old-heading \"Docs\")\n\n## Other";
  assert.equal(renameMarkdownHeading(markdown, "Old Heading", "New Name"), "# New Name\n\n[Jump](#new-name)\n\n[Title](doc.md#new-name \"Docs\")\n\n## Other");
});

test("renameMarkdownHeading leaves other headings and anchors unchanged", () => {
  const markdown = "# Old Heading!\n[Keep](#old-heading-extra)";
  assert.equal(renameMarkdownHeading(markdown, "Old Heading", "New Heading"), markdown);
});

test("blameHover: committed and uncommitted", async () => {
  const { blameHover } = await import("../shared/blame-core.js");
  assert.equal(blameHover({ sha: "0".repeat(40), author: "", time: 0, summary: "" }), "You · Not committed yet");
  assert.equal(blameHover({ sha: "abcdef1234567890", author: "Bar", time: 0, summary: "fix" }), "Bar\nabcdef12  fix");
  assert.match(blameHover({ sha: "abcdef1234567890", author: "Bar", time: 1764547200, summary: "fix" }), /^Bar, 2025-12-01 00:00\n/);
});

test("outputRefreshDue: a repo change after the last read asks for a new read", () => {
  assert.equal(outputRefreshDue(2000, 1000), true);
  assert.equal(outputRefreshDue(1000, 1000), false);
  assert.equal(outputRefreshDue(0, 0), false);
});

test("followIndex: Following scrolls to the newest line (last child index), never Infinity", () => {
  assert.equal(followIndex(3), 2);
  assert.equal(followIndex(1), 0);
  assert.equal(followIndex(0), 0);
  assert.equal(Number.isFinite(followIndex(500)), true);
});
