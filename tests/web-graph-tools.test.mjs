// Web Git History tools on the selected commit: checkout, branch, tag, cherry-pick, revert, worktree, compare.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNodeHost } from "../web/server/host-node.js";
import { createVm, graphToolArgs, GRAPH_TOOLS } from "../shared/vm-graph.js";

function scratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "graph-tools-"));
  const repo = fs.realpathSync(dir);
  const git = (/** @type {string[]} */ ...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "Test");
  const commit = (/** @type {string} */ file, /** @type {string} */ message) => {
    fs.writeFileSync(path.join(repo, file), `${message}\n`);
    git("add", ".");
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  const vm = createVm(createNodeHost({ settingsPath: path.join(repo, ".test-settings.json") }), { repo });
  return { repo, git, commit, vm };
}

test("graphToolArgs builds the git arguments and rejects a bad name", () => {
  assert.deepEqual(graphToolArgs("checkout", "abc"), ["switch", "--detach", "abc"]);
  assert.deepEqual(graphToolArgs("branchHere", "abc", { name: "feat/x" }), ["switch", "-c", "feat/x", "abc"]);
  assert.deepEqual(graphToolArgs("tagHere", "abc", { name: "v1" }), ["tag", "v1", "abc"]);
  assert.deepEqual(graphToolArgs("revert", "abc"), ["revert", "--no-edit", "abc"]);
  assert.deepEqual(graphToolArgs("worktreeHere", "1234567890", { repo: "/r" }), ["worktree", "add", "--detach", "/r-worktrees/12345678", "1234567890"]);
  assert.equal(graphToolArgs("nope", "abc"), null);
  assert.throws(() => graphToolArgs("tagHere", "abc", { name: "bad name" }), /No spaces/);
  assert.ok(GRAPH_TOOLS.every((tool) => tool.id === "markCompare" || graphToolArgs(tool.id, "abc", { name: "n" })));
});

test("branch here, tag here and checkout work on the selected commit", async () => {
  const { git, commit, vm } = scratch();
  const first = commit("a.txt", "one");
  commit("b.txt", "two");
  await vm.refresh();
  await vm.actions.select(first);
  vm.actions.setToolName("old");
  await vm.actions.tool("branchHere");
  assert.equal(vm.state.error, null);
  assert.equal(git("branch", "--show-current"), "old");
  assert.equal(git("rev-parse", "HEAD"), first);
  vm.actions.setToolName("v1");
  await vm.actions.tool("tagHere");
  assert.equal(git("rev-parse", "v1^{commit}"), first);
  await vm.actions.tool("checkout");
  assert.equal(git("branch", "--show-current"), "");
  vm.actions.setToolName("");
  await vm.actions.tool("tagHere");
  assert.match(String(vm.state.error), /Type a name/);
});

test("revert and cherry-pick ask first; cancel changes nothing", async () => {
  const { git, commit, vm } = scratch();
  commit("a.txt", "one");
  const second = commit("b.txt", "two");
  await vm.refresh();
  await vm.actions.select(second);
  await vm.actions.tool("revert");
  assert.equal(vm.rows(vm.state).pending.tool, "revert");
  vm.actions.cancelTool();
  assert.equal(git("rev-list", "--count", "HEAD"), "2");
  await vm.actions.tool("revert");
  await vm.actions.confirmTool();
  assert.equal(vm.state.error, null);
  assert.equal(git("rev-list", "--count", "HEAD"), "3");
  assert.ok(!fs.existsSync(path.join(git("rev-parse", "--show-toplevel"), "b.txt")));
  // cherry-pick the original change back
  await vm.actions.tool("cherryPick");
  await vm.actions.confirmTool();
  assert.equal(vm.state.error, null);
  assert.equal(git("rev-list", "--count", "HEAD"), "4");
});

test("worktree here adds a detached worktree at the commit", async () => {
  const { repo, git, commit, vm } = scratch();
  const first = commit("a.txt", "one");
  commit("b.txt", "two");
  await vm.refresh();
  await vm.actions.select(first);
  await vm.actions.tool("worktreeHere");
  assert.equal(vm.state.error, null);
  const tree = `${repo}-worktrees/${first.slice(0, 8)}`;
  assert.equal(execFileSync("git", ["rev-parse", "HEAD"], { cwd: tree, encoding: "utf8" }).trim(), first);
  assert.match(git("worktree", "list"), /worktrees/);
});

test("compare lists the files that differ between two commits", async () => {
  const { commit, vm } = scratch();
  const first = commit("a.txt", "one");
  commit("b.txt", "two");
  const third = commit("c.txt", "three");
  await vm.refresh();
  await vm.actions.select(first);
  assert.equal(vm.rows(vm.state).canCompare, false);
  await vm.actions.tool("markCompare");
  await vm.actions.select(third);
  assert.equal(vm.rows(vm.state).canCompare, true);
  await vm.actions.compareSelected();
  assert.deepEqual(vm.rows(vm.state).compare.files.map((file) => file.path), ["b.txt", "c.txt"]);
  vm.actions.clearCompare();
  assert.equal(vm.rows(vm.state).compare, null);
});
