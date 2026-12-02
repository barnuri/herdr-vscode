import { test } from "node:test";
import assert from "node:assert/strict";
import { primaryAction, discardPlan, addGitIgnore, gitIgnorePattern, splitHunks, hunkPatch, initials, statBlocks, subjectInfo, commitUrl, badBranchName, commitSearchArgs, hasConflictMarkers, commitKeyAction, ratioFromPointer } from "../shared/scm-core.js";
import { parseNameStatus } from "../shared/git-core.js";

const base = { amend: false, staged: 0, unstaged: 0, conflicts: 0, ahead: 0, behind: 0, upstream: "origin/main", branch: "main", head: "abc", message: "" };

test("primaryAction: commit, commit all, amend, sync, publish, nothing", () => {
  assert.deepEqual([primaryAction({ ...base, staged: 2, message: "x" }).kind, primaryAction({ ...base, staged: 2, message: "x" }).enabled], ["commit", true]);
  assert.equal(primaryAction({ ...base, staged: 2 }).enabled, false);
  assert.equal(primaryAction({ ...base, unstaged: 3, message: "x" }).kind, "commitAll");
  assert.equal(primaryAction({ ...base, amend: true, message: "x" }).kind, "amend");
  assert.equal(primaryAction({ ...base, ahead: 2, behind: 1 }).kind, "sync");
  assert.equal(primaryAction({ ...base, upstream: null }).kind, "publish");
  assert.equal(primaryAction({ ...base, upstream: null, head: null }).enabled, false);
  assert.equal(primaryAction(base).enabled, false);
  assert.equal(primaryAction({ ...base, staged: 1, conflicts: 1, message: "x" }).enabled, false);
});

test("primaryAction: a merge with every conflict resolved commits even with nothing staged", () => {
  assert.deepEqual([primaryAction({ ...base, merging: true, message: "x" }).kind, primaryAction({ ...base, merging: true, message: "x" }).enabled], ["commit", true]);
  assert.equal(primaryAction({ ...base, merging: true }).enabled, false);
  assert.equal(primaryAction({ ...base, merging: true, conflicts: 1, message: "x" }).enabled, false);
  assert.equal(primaryAction({ ...base, merging: true, unstaged: 2, message: "x" }).kind, "commitAll");
});

test("discardPlan: tracked files restored, new files trashed, conflicts kept", () => {
  const files = [
    { path: "a", unstaged: true }, { path: "b", untracked: true, unstaged: true },
    { path: "c", conflict: true, unstaged: true }, { path: "d", staged: true, unstaged: false },
  ];
  assert.deepEqual(discardPlan(files), { restore: ["a"], trash: ["b"] });
});

test("addGitIgnore: anchors files and folders without duplicates", () => {
  assert.equal(gitIgnorePattern("src/cache files/item[1].txt"), "/src/cache\\ files/item\\[1\\].txt");
  assert.equal(gitIgnorePattern("src/generated/", true), "/src/generated/");
  assert.equal(addGitIgnore(".env\n", "dist", true), ".env\n/dist/\n");
  assert.equal(addGitIgnore(".env", "dist", true), ".env\n/dist/\n");
  assert.equal(addGitIgnore(".env\r\n/dist/\r\n", "dist", true), ".env\r\n/dist/\r\n");
});

test("splitHunks + hunkPatch: one hunk as an applicable patch", () => {
  const lines = ["diff --git a/x b/x", "index 1..2 100644", "--- a/x", "+++ b/x", "@@ -1,2 +1,2 @@", " a", "-b", "+c", "@@ -9 +9 @@", "-y", "+z", "\\ No newline at end of file"];
  const { head, hunks } = splitHunks(lines);
  assert.equal(head.length, 4);
  assert.equal(hunks.length, 2);
  assert.equal(hunkPatch(head, hunks[1]), "diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n@@ -9 +9 @@\n-y\n+z\n\\ No newline at end of file\n");
});

test("initials, statBlocks, subjectInfo", () => {
  assert.equal(initials("Maya Chen"), "MC");
  assert.equal(initials("leo"), "LE");
  assert.equal(initials("sam.rivera"), "SR");
  assert.equal(initials(""), "?");
  assert.deepEqual(statBlocks(0, 0), [" ", " ", " ", " ", " "]);
  assert.deepEqual(statBlocks(3, 0), ["+", " ", " ", " ", " "]);
  const big = statBlocks(400, 400);
  assert.equal(big.filter((block) => block === "+").length + big.filter((block) => block === "-").length, 5);
  assert.ok(statBlocks(1, 1).includes("-"));
  assert.deepEqual(subjectInfo("fix: short"), { len: 10, level: "ok" });
  assert.equal(subjectInfo("x".repeat(60)).level, "long");
  assert.equal(subjectInfo(`${"x".repeat(80)}\nbody`).level, "over");
});

test("commitUrl and badBranchName", () => {
  assert.equal(commitUrl({ host: "github.com", path: "o/r" }, "abc"), "https://github.com/o/r/commit/abc");
  assert.equal(commitUrl({ host: "gitlab.com", path: "g/r" }, "abc"), "https://gitlab.com/g/r/-/commit/abc");
  assert.equal(commitUrl({ host: "example.org", path: "r" }, "abc"), null);
  assert.equal(badBranchName("feat/x-1"), null);
  assert.ok(badBranchName("a b"));
  assert.ok(badBranchName("a..b"));
  assert.ok(badBranchName("x.lock"));
  for (const name of ["a/.b", ".a", "@", "a.lock/b", "a\u0001b", "a\u007fb"]) {
    assert.ok(badBranchName(name), name);
  }
  for (const name of ["a@b", "a/b.c", "a.locker", "@a"]) {
    assert.equal(badBranchName(name), null, name);
  }
  assert.ok(badBranchName(""));
});

test("commitSearchArgs: typed text never becomes a git option or glob syntax", () => {
  assert.deepEqual(commitSearchArgs("sha", "AbC1234", 100), ["-n", "1", "AbC1234"]);
  assert.equal(commitSearchArgs("sha", "--output=/tmp/x", 100), null);
  assert.equal(commitSearchArgs("sha", "-p", 100), null);
  assert.equal(commitSearchArgs("sha", "abc", 100), null);
  assert.deepEqual(commitSearchArgs("message", "-p", 100), ["-n", "100", "--all", "-i", "--grep=-p"]);
  assert.deepEqual(commitSearchArgs("author", "--output=/tmp/x", 5), ["-n", "5", "--all", "-i", "--author=--output=/tmp/x"]);
  assert.deepEqual(commitSearchArgs("file", "a*b?[c]\\d", 5), ["-n", "5", "--all", "--", ":(glob,icase)**/*a\\*b\\?\\[c\\]\\\\d*"]);
});

test("hasConflictMarkers: only whole marker lines count", () => {
  assert.equal(hasConflictMarkers("a\n<<<<<<< HEAD\nb\n=======\nc\n>>>>>>> other\n"), true);
  assert.equal(hasConflictMarkers(">>>>>>>\n"), true);
  assert.equal(hasConflictMarkers("x <<<<<<< y\n<<<<<<<<\n=======\n"), false);
  assert.equal(hasConflictMarkers(null), false);
});

test("parseNameStatus: -z records with accents, spaces, quotes, tabs, newlines and renames", () => {
  const out = "A\0é.txt\0M\0dir/sp ace.txt\0D\0a\"b.txt\0A\0tab\there.txt\0M\0new\nline\0R100\0old name.txt\0nouveau é.txt\0C075\0src.js\0copy.js\0";
  assert.deepEqual(parseNameStatus(out), [
    { status: "A", path: "é.txt" },
    { status: "M", path: "dir/sp ace.txt" },
    { status: "D", path: "a\"b.txt" },
    { status: "A", path: "tab\there.txt" },
    { status: "M", path: "new\nline" },
    { status: "R", path: "nouveau é.txt", from: "old name.txt" },
    { status: "C", path: "copy.js", from: "src.js" },
  ]);
  assert.deepEqual(parseNameStatus("\nM\0a.txt\0"), [{ status: "M", path: "a.txt" }]);
  assert.deepEqual(parseNameStatus(""), []);
  assert.deepEqual(parseNameStatus(null), []);
  assert.deepEqual(parseNameStatus("M\0"), []);
});

import { bodyInfo, bodyWarning, repoRows } from "../shared/scm-core.js";

test("bodyInfo/bodyWarning: blank line 2 and body lines over 72 (S-G11)", () => {
  assert.equal(bodyWarning("Subject only"), null);
  assert.equal(bodyWarning("Subject\n\nShort body"), null);
  assert.deepEqual(bodyInfo("Subject\nbody"), { blankMissing: true, long: [] });
  assert.equal(bodyWarning("Subject\nbody"), "Leave line 2 empty");
  const long = "x".repeat(80);
  assert.equal(bodyWarning(`S\n\n${long}`), "Line 3 has 80 characters (limit 72)");
  assert.equal(bodyWarning(`S\n\n${long}\nok\n${long}`), "Lines 3, 5 are over 72 characters");
  assert.equal(bodyWarning(`S\n\n${"y".repeat(72)}   `), null);
});

test("repoRows: one row per workspace root with git status (SC-16)", () => {
  const rows = repoRows([{ name: "a", path: "/a" }, { name: "b", path: "/b", on: "box" }], { "/a": { branch: "main", ahead: 2, changed: 3 } }, "/b");
  assert.deepEqual(rows[0], { name: "a", path: "/a", on: null, active: false, error: null, branch: "main", ahead: 2, behind: 0, changed: 3, conflicts: 0 });
  assert.equal(rows[1].active, true);
  assert.equal(rows[1].on, "box");
  assert.deepEqual(repoRows(null, null, null), []);
});

test("commitKeyAction: Enter commits, Alt/Ctrl/Shift+Enter newline", () => {
  assert.equal(commitKeyAction({ key: "enter" }), "commit");
  assert.equal(commitKeyAction({ key: "enter", modifiers: { alt: true } }), "newline");
  assert.equal(commitKeyAction({ key: "enter", modifiers: { control: true } }), "newline");
  assert.equal(commitKeyAction({ key: "enter", modifiers: { shift: true } }), "newline");
  assert.equal(commitKeyAction({ key: "enter", modifiers: { platform: true } }), null);
  assert.equal(commitKeyAction({ key: "a" }), null);
});

test("ratioFromPointer clamps and rejects bad width", () => {
  assert.equal(ratioFromPointer(50, 100), 0.5);
  assert.equal(ratioFromPointer(1, 100), 0.15);
  assert.equal(ratioFromPointer(99, 100), 0.85);
  assert.equal(ratioFromPointer(5, 0), null);
});

import { enterNewlineUndone } from "../shared/scm-core.js";
test("enterNewlineUndone detects one inserted newline", () => {
  assert.equal(enterNewlineUndone("nice", "nice\n"), "nice");
  assert.equal(enterNewlineUndone("ni", "n\ni"), "ni");
  assert.equal(enterNewlineUndone("nice", "nicex"), null);
  assert.equal(enterNewlineUndone("a", "a\n\n"), null);
});
