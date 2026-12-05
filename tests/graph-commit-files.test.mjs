// Web Git History: the diff of one file of a commit (pure part in shared/graph-core.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { commitFileDiff, commitFileDiffArgs } from "../shared/graph-core.js";

test("commitFileDiffArgs reads one path of one commit against the first parent", () => {
  const args = commitFileDiffArgs("abc123", "src/util.js");
  assert.deepEqual(args.slice(args.indexOf("show")), ["show", "--no-ext-diff", "--no-textconv", "--no-color", "--format=", "-m", "--first-parent", "--no-renames", "abc123", "--", "src/util.js"]);
});

test("commitFileDiff turns git show output into numbered rows", () => {
  const out = "diff --git a/f b/f\nindex 1..2 100644\n--- a/f\n+++ b/f\n@@ -1,2 +1,2 @@\n keep\n-old\n+new\n";
  const { binary, rows } = commitFileDiff(out);
  assert.equal(binary, false);
  assert.deepEqual(rows.map((row) => row.kind), ["@", " ", "-", "+"]);
  assert.deepEqual(rows[2], { kind: "-", old: 2, text: "old" });
  assert.deepEqual(rows[3], { kind: "+", next: 2, text: "new" });
});

test("commitFileDiff flags a binary file and an empty output", () => {
  assert.equal(commitFileDiff("diff --git a/x b/x\nBinary files a/x and b/x differ\n").binary, true);
  assert.deepEqual(commitFileDiff(""), { binary: false, rows: [] });
});

test("the arguments give the real diff of a root commit and a later commit", () => {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "graph-commit-files-")));
  const git = (/** @type {string[]} */ ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: repo, encoding: "utf8" });
  try {
    git("init", "-q", "-b", "main");
    fs.writeFileSync(path.join(repo, "a.txt"), "one\n");
    git("add", ".");
    git("commit", "-q", "-m", "first");
    const first = git("rev-parse", "HEAD").trim();
    fs.writeFileSync(path.join(repo, "a.txt"), "one\ntwo\n");
    git("commit", "-q", "-am", "second");
    const second = git("rev-parse", "HEAD").trim();
    assert.deepEqual(commitFileDiff(git(...commitFileDiffArgs(first, "a.txt"))).rows.map((row) => row.kind === "@" ? row.text : row.kind + row.text), ["@@ -0,0 +1 @@", "+one"]);
    assert.deepEqual(commitFileDiff(git(...commitFileDiffArgs(second, "a.txt"))).rows.map((row) => row.kind === "@" ? row.text : row.kind + row.text), ["@@ -1 +1,2 @@", " one", "+two"]);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});
