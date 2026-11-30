// Runs the interim SCM vm over the node host on a scratch repo with a bare remote: stage, commit, push.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNodeHost } from "../web/interim/host-node.js";
import { createVm } from "../web/interim/vm-scm.js";
import { actionIds, scmView } from "../web/client/scm/view-core.js";

function scratch() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "scm-web-"));
  const remote = path.join(base, "remote.git");
  const repo = path.join(base, "repo");
  const git = (/** @type {string[]} */ ...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
  execFileSync("git", ["init", "-q", "--bare", remote]);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "Test");
  git("remote", "add", "origin", remote);
  fs.writeFileSync(path.join(repo, "a.txt"), "one\n");
  git("add", ".");
  git("commit", "-q", "-m", "init");
  git("push", "-q", "-u", "origin", "main");
  return { repo, remote, git };
}

test("stage, commit and push through the vm", async () => {
  const { repo, remote, git } = scratch();
  const vm = createVm(/** @type {any} */ (createNodeHost({ repo })), { repo });
  fs.writeFileSync(path.join(repo, "a.txt"), "one\ntwo\n");
  fs.writeFileSync(path.join(repo, "b.txt"), "new\n");
  await vm.refresh();
  let rows = vm.rows(vm.state);
  assert.deepEqual(rows.groups[1].files.map((/** @type {any} */ file) => file.path), ["a.txt", "b.txt"]);

  await vm.actions.stage("a.txt");
  rows = vm.rows(vm.state);
  assert.deepEqual(rows.groups[0].files.map((/** @type {any} */ file) => file.path), ["a.txt"]);

  await vm.actions.openDiff("a.txt", true);
  assert.deepEqual(vm.state.diff.rows.filter((/** @type {any} */ row) => row.kind === "+").map((/** @type {any} */ row) => row.text), ["two"]);
  vm.actions.setDiffLayout("split");
  assert.equal(vm.rows(vm.state).diff.layout, "split");

  vm.actions.setMessage("add two");
  await vm.actions.commit();
  assert.equal(vm.state.error, null);
  assert.equal(git("log", "-1", "--format=%s").trim(), "add two");
  assert.equal(git("show", "--name-only", "--format=", "HEAD").trim(), "a.txt");
  assert.equal(vm.rows(vm.state).groups[1].files.length, 1);

  await vm.actions.stageAll();
  vm.actions.setMessage("add b");
  await vm.actions.commit();
  assert.equal(vm.rows(vm.state).primary?.action, "push");
  await vm.actions.push();
  assert.equal(vm.state.error, null);
  assert.equal(execFileSync("git", ["--git-dir", remote, "log", "-1", "--format=%s", "main"], { encoding: "utf8" }).trim(), "add b");
});

test("commit without a message reports an error and keeps the files", async () => {
  const { repo } = scratch();
  const vm = createVm(/** @type {any} */ (createNodeHost({ repo })), { repo });
  fs.writeFileSync(path.join(repo, "c.txt"), "x\n");
  await vm.refresh();
  await vm.actions.commit();
  assert.match(String(vm.state.error), /commit message/);
  assert.equal(vm.rows(vm.state).groups[1].files.length, 1);
});

test("every action the view wires exists in vm.actions", async () => {
  const { repo } = scratch();
  const vm = createVm(/** @type {any} */ (createNodeHost({ repo })), { repo });
  fs.writeFileSync(path.join(repo, "a.txt"), "changed\n");
  await vm.refresh();
  await vm.actions.stage("a.txt");
  fs.writeFileSync(path.join(repo, "d.txt"), "d\n");
  await vm.actions.openDiff("a.txt", true);
  const ids = actionIds(scmView(vm.rows(vm.state), [{ id: "refresh", title: "Refresh" }, { id: "pull", title: "Pull" }, { id: "push", title: "Push" }]));
  for (const id of ids) {
    assert.equal(typeof (/** @type {any} */ (vm.actions))[id], "function", id);
  }
});

test("the node host runs only git inside the repo", async () => {
  const { repo } = scratch();
  const host = createNodeHost({ repo });
  assert.equal((await host.exec("ls", [])).code, 126);
  assert.equal((await host.exec("git", ["status"], { cwd: "/" })).code, 126);
});
