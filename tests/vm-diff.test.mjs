import test from "node:test";
import assert from "node:assert/strict";
import { createFakeHost } from "./fake-host.mjs";
import { createVm, diffArgs, untrackedDiff, trackedDiff, buildDiffView, stepHunk, hunkFirstLine, targetKey, applyHunkArgs, diffTabName, baseDiffArgs, scopeLabel, headCompareable } from "../shared/vm-diff.js";

test("diffTabName: the diff tab names its side, so it differs from the file tab", () => {
  assert.equal(diffTabName("src/util.js", { scope: "unstaged" }), "util.js (Working Tree)");
  assert.equal(diffTabName("src/util.js", { scope: "staged" }), "util.js (Index)");
  assert.equal(diffTabName("new.txt", { scope: "unstaged", untracked: true }), "new.txt (Working Tree)");
  assert.notEqual(diffTabName("src/util.js", { scope: "staged" }), "util.js");
});

const DIFF = ["diff --git a/a.txt b/a.txt", "index 1..2 100644", "--- a/a.txt", "+++ b/a.txt", "@@ -1,2 +1,2 @@", " keep", "-old", "+new", "@@ -10,1 +10,2 @@", " ten", "+eleven", ""].join("\n");

test("diffArgs adds the context flag before the pathspec", () => {
  const target = { scope: "staged", root: "/r", path: "a.txt" };
  assert.deepEqual(diffArgs(target).slice(0, 3), ["--literal-pathspecs", "diff", "--cached"]);
  const args = diffArgs(target, 5);
  assert.equal(args[args.indexOf("--") - 1], "-U5");
});

test("untrackedDiff turns a new file into added lines, and reports binary or missing files", () => {
  assert.deepEqual(untrackedDiff("a\nb\n").lines, ["@@ -0,0 +1,2 @@ new file", "+a", "+b"]);
  assert.equal(untrackedDiff(null).problem, "This file is gone, too large, or unreadable.");
  assert.equal(untrackedDiff("x\0y").problem, "Binary file.");
});

test("trackedDiff keeps hunks only for stageable scopes", () => {
  const unstaged = trackedDiff({ scope: "unstaged", root: "/r", path: "a.txt" }, DIFF);
  assert.equal(unstaged.lines?.[0], "@@ -1,2 +1,2 @@");
  assert.equal(unstaged.hunks?.hunks.length, 2);
  assert.equal(trackedDiff({ scope: "commit", sha: "abc", root: "/r", path: "a.txt" }, DIFF).hunks, null);
  assert.equal(trackedDiff({ scope: "unstaged", root: "/r", path: "a.txt" }, "Binary files a and b differ\n").problem, "Binary file changed.");
});

test("buildDiffView numbers hunks and counts changes", () => {
  const view = buildDiffView(/** @type {string[]} */ (trackedDiff({ scope: "unstaged", root: "/r", path: "a" }, DIFF).lines), null, { hunk: 9 });
  assert.equal(view.hunkCount, 2);
  assert.equal(view.hunk, 1);
  assert.equal(view.adds, 2);
  assert.equal(view.dels, 1);
  const moved = stepHunk({ hunk: 1, count: 2, items: view.lines }, 1);
  assert.equal(moved?.hunk, 0);
  assert.equal(view.lines[moved?.index ?? -1].kind, "@");
  assert.equal(stepHunk({ hunk: 0, count: 0, items: [] }, 1), null);
  assert.equal(hunkFirstLine(["@@ -10,1 +12,2 @@"]), 12);
});

test("targetKey changes with the scope and path", () => {
  assert.notEqual(targetKey({ root: "/r", path: "a", scope: "staged" }), targetKey({ root: "/r", path: "a", scope: "unstaged" }));
});

test("createVm loads a diff through the host and stages a hunk", async () => {
  const host = createFakeHost({ exec: (command, args) => (command === "git" && args.includes("diff") ? { stdout: DIFF } : {}) });
  const vm = createVm(host);
  let notified = 0;
  vm.subscribe(() => notified++);
  await vm.actions.open({ scope: "unstaged", root: "/r", path: "a.txt" });
  assert.equal(vm.state.adds, 2);
  assert.ok(vm.rows(vm.state).length > 0);
  assert.ok(notified > 0);
  assert.equal(vm.actions.goHunk(1)?.hunk, 1);
  assert.equal(await vm.actions.applyHunk(), true);
  const apply = host.calls.find((call) => call.type === "exec" && call.args[0] === "sh");
  const shArgs = /** @type {string[]} */ (apply?.args[1]);
  assert.deepEqual(shArgs.slice(-3), ["apply", "--cached", "--whitespace=nowarn"]);
  const hunks = /** @type {any} */ (vm.state.hunks);
  assert.ok(applyHunkArgs(hunks, hunks.hunks[0], true).includes("--reverse"));
});

test("createVm reads an untracked file from the host", async () => {
  const vm = createVm(createFakeHost({ files: { "/r/new.txt": "one\n" } }));
  await vm.actions.open({ scope: "unstaged", untracked: true, root: "/r", path: "new.txt" });
  assert.equal(vm.state.adds, 1);
  assert.equal(vm.state.problem, null);
});

test("baseDiffArgs compares a working-tree file with HEAD", () => {
  assert.deepEqual(baseDiffArgs({ scope: "head", root: "/r", path: "src/a.txt" }), ["--literal-pathspecs", "diff", "--no-ext-diff", "--no-textconv", "--no-color", "HEAD", "--", "src/a.txt"]);
  assert.equal(scopeLabel({ scope: "head", root: "/r", path: "a.txt" }), "HEAD");
  assert.equal(diffTabName("src/a.txt", { scope: "head" }), "a.txt (HEAD)");
});

test("headCompareable offers Compare with HEAD for tracked working-tree and index files only", () => {
  assert.equal(headCompareable({ scope: "unstaged", root: "/r", path: "a.txt" }), true);
  assert.equal(headCompareable({ scope: "staged", root: "/r", path: "a.txt" }), true);
  assert.equal(headCompareable({ scope: "unstaged", root: "/r", path: "a.txt", untracked: true }), false);
  assert.equal(headCompareable({ scope: "commit", root: "/r", path: "a.txt", sha: "abc" }), false);
  assert.equal(headCompareable({ scope: "head", root: "/r", path: "a.txt" }), false);
});
