// Commit with nothing staged asks first. Cancel stages nothing. Runs the web vm over a scratch repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNodeHost } from "../web/interim/host-node.js";
import { createVm } from "../shared/vm-scm-web.js";

function scratch() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "scm-confirm-"));
  const git = (/** @type {string[]} */ ...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "Test");
  fs.writeFileSync(path.join(repo, "a.txt"), "one\n");
  git("add", ".");
  git("commit", "-q", "-m", "init");
  fs.writeFileSync(path.join(repo, "a.txt"), "one\ntwo\n");
  fs.writeFileSync(path.join(repo, "b.txt"), "new\n");
  return { repo, git };
}

test("commit with nothing staged asks first and makes no commit", async () => {
  const { repo, git } = scratch();
  const vm = createVm(/** @type {any} */ (createNodeHost({ repo })), { repo });
  await vm.refresh();
  vm.actions.setMessage("add two");
  await vm.actions.commit();
  assert.equal(vm.state.error, null);
  assert.equal(git("log", "-1", "--format=%s"), "init");
  assert.equal(git("diff", "--cached", "--name-only"), "");
  const rows = vm.rows(vm.state);
  assert.equal(rows.confirm.ok.action, "confirmStageAllCommit");
  assert.equal(rows.confirm.cancel.action, "cancelCommit");
  assert.equal(rows.message, "add two");
});

test("cancel stages nothing, clears the question and keeps the message", async () => {
  const { repo, git } = scratch();
  const vm = createVm(/** @type {any} */ (createNodeHost({ repo })), { repo });
  await vm.refresh();
  vm.actions.setMessage("add two");
  await vm.actions.commit();
  await vm.actions.cancelCommit();
  assert.equal(git("diff", "--cached", "--name-only"), "");
  assert.equal(git("log", "-1", "--format=%s"), "init");
  const rows = vm.rows(vm.state);
  assert.equal(rows.confirm, null);
  assert.equal(rows.message, "add two");
});

test("confirm stages all changes and commits", async () => {
  const { repo, git } = scratch();
  const vm = createVm(/** @type {any} */ (createNodeHost({ repo })), { repo });
  await vm.refresh();
  vm.actions.setMessage("add two");
  await vm.actions.commit();
  await vm.actions.confirmStageAllCommit();
  assert.equal(vm.state.error, null);
  assert.equal(git("log", "-1", "--format=%s"), "add two");
  assert.equal(git("show", "--name-only", "--format=", "HEAD"), "a.txt\nb.txt");
  assert.equal(vm.rows(vm.state).confirm, null);
});

test("commit with a staged file still commits without asking", async () => {
  const { repo, git } = scratch();
  const vm = createVm(/** @type {any} */ (createNodeHost({ repo })), { repo });
  await vm.refresh();
  await vm.actions.stage("a.txt");
  vm.actions.setMessage("add two");
  await vm.actions.commit();
  assert.equal(git("log", "-1", "--format=%s"), "add two");
  assert.equal(git("show", "--name-only", "--format=", "HEAD"), "a.txt");
  assert.equal(vm.rows(vm.state).confirm, null);
});
