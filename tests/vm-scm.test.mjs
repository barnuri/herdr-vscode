import test from "node:test";
import assert from "node:assert/strict";
import { createFakeHost } from "./fake-host.mjs";
import { createVm, indexArgs, stashArgs, discardSteps, groupsOf, buildTree, foldSingleChildren, tidyRefs, branchSub, loadBranches, sectionCount } from "../shared/vm-scm.js";

const STATUS = "## main...origin/main [ahead 1]\0M  a.txt\0 M b.txt\0?? c.txt\0";

test("indexArgs stages with add and unstages with reset, or rm --cached on an unborn branch", () => {
  assert.deepEqual(indexArgs("stage", ["a"], null), ["--literal-pathspecs", "add", "--", "a"]);
  assert.equal(indexArgs("unstage", ["a"], "abc")[1], "reset");
  assert.equal(indexArgs("unstage", ["a"], null)[1], "rm");
});

test("stashArgs and discardSteps build the git commands", () => {
  assert.deepEqual(stashArgs({ staged: true, value: "wip" }), ["stash", "push", "--staged", "-m", "wip"]);
  assert.deepEqual(discardSteps(["a"], ["b"]).map((step) => step.cmd), ["git", "trash"]);
  assert.deepEqual(discardSteps([], []), []);
});

test("buildTree folds single-child folders", () => {
  const tree = buildTree([{ path: "src/lib/a.js" }, { path: "src/lib/b.js" }]);
  assert.equal(foldSingleChildren("src", tree.dirs.get("src")).label, "src/lib");
});

test("tidyRefs folds a remote branch into its local twin", () => {
  const refs = tidyRefs([{ kind: "remote", name: "origin/main" }, { kind: "head", name: "main" }, { kind: "tag", name: "v1" }]);
  assert.deepEqual(refs.map((ref) => ref.name), ["main", "v1"]);
  assert.equal(refs[0].synced, true);
});

test("branch helpers", async () => {
  assert.equal(branchSub({ name: "x", at: 0, upstream: "origin/x", ahead: 2, behind: 0 }), "↑2 → origin/x");
  const branches = await loadBranches(async () => ({ code: 0, stderr: "", stdout: "main\0origin/main\0ahead 3\x00100\x00*\0hi\n" }));
  assert.equal(branches[0].ahead, 3);
  assert.equal(branches[0].current, true);
  assert.equal(sectionCount("branches", branches), 1);
});

test("createVm reads status through the host, groups files and stages", async () => {
  const host = createFakeHost({ exec: (command, args) => (command === "git" && args.includes("status") ? { stdout: STATUS } : {}) });
  const vm = createVm(host);
  let notified = 0;
  vm.subscribe(() => notified++);
  await vm.actions.refresh("/repo");
  assert.equal(vm.state.branch, "main");
  assert.equal(vm.state.ahead, 1);
  const groups = groupsOf(vm.state.files);
  assert.equal(groups.staged.length, 1);
  assert.equal(groups.unstaged.length, 2);
  const rows = vm.rows(vm.state);
  assert.deepEqual(rows.filter((row) => row.type === "group").map((row) => row.id), ["staged", "unstaged"]);
  assert.equal(rows.find((row) => row.path === "c.txt")?.letter, "U");
  await vm.actions.stageAll();
  const add = host.calls.find((call) => call.type === "exec" && /** @type {string[]} */ (call.args[1]).includes("add"));
  assert.deepEqual(/** @type {string[]} */ (add ? add.args[1] : []).slice(-2), ["b.txt", "c.txt"]);
  assert.ok(notified >= 3);
  vm.actions.setView("tree");
  assert.equal(host.settings.get("scm", "view"), "tree");
});
