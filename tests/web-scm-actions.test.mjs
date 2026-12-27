// Web Source Control: hunk stage/unstage/discard, discard, amend, stash, sync and branches, over scratch repos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNodeHost } from "../web/server/host-node.js";
import { createVm } from "../shared/vm-scm-web.js";
import { actionIds, scmView } from "../web/client/scm/view-core.js";

const LINES = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`);

function scratch() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "scm-actions-"));
  const git = (/** @type {string[]} */ ...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "Test");
  fs.writeFileSync(path.join(repo, "a.txt"), `${LINES.join("\n")}\n`);
  git("add", ".");
  git("commit", "-q", "-m", "init");
  const vm = createVm(createNodeHost({ settingsPath: path.join(repo, ".test-settings.json") }), { repo });
  return { repo, git, vm };
}

// Two edits 28 lines apart: git diff gives two hunks.
function editTwoHunks(/** @type {string} */ repo) {
  const edited = [...LINES];
  edited[1] = "EDIT near top";
  edited[28] = "EDIT near bottom";
  fs.writeFileSync(path.join(repo, "a.txt"), `${edited.join("\n")}\n`);
}

test("stageHunk stages one hunk, unstageHunk takes it back", async () => {
  const { repo, git, vm } = scratch();
  editTwoHunks(repo);
  await vm.refresh();
  await vm.actions.openDiff("a.txt", false);
  assert.equal(vm.state.diff.hunks.hunks.length, 2);
  assert.deepEqual(vm.rows(vm.state).diff.hunkActions.map((action) => action.id), ["stageHunk", "discardHunk"]);
  await vm.actions.stageHunk("a.txt", 1);
  assert.equal(vm.state.error, null);
  const staged = git("diff", "--cached");
  assert.match(staged, /EDIT near bottom/);
  assert.doesNotMatch(staged, /EDIT near top/);
  await vm.actions.openDiff("a.txt", true);
  assert.deepEqual(vm.rows(vm.state).diff.hunkActions.map((action) => action.id), ["unstageHunk"]);
  await vm.actions.unstageHunk("a.txt", 0);
  assert.equal(vm.state.error, null);
  assert.equal(git("diff", "--cached"), "");
});

test("discardHunk asks first, then reverts only that hunk in the working tree", async () => {
  const { repo, git, vm } = scratch();
  editTwoHunks(repo);
  await vm.refresh();
  await vm.actions.openDiff("a.txt", false);
  await vm.actions.discardHunk("a.txt", 0);
  assert.match(fs.readFileSync(path.join(repo, "a.txt"), "utf8"), /EDIT near top/);
  assert.equal(vm.rows(vm.state).confirm.ok.action, "confirmPending");
  await vm.actions.confirmPending();
  assert.equal(vm.state.error, null);
  const text = fs.readFileSync(path.join(repo, "a.txt"), "utf8");
  assert.doesNotMatch(text, /EDIT near top/);
  assert.match(text, /EDIT near bottom/);
  assert.equal(git("diff", "--cached"), "");
});

test("discard asks first, cancel keeps the edit, confirm restores the file", async () => {
  const { repo, vm } = scratch();
  editTwoHunks(repo);
  await vm.refresh();
  const row = vm.rows(vm.state).groups[1].files[0];
  assert.ok(row.actions.some((action) => action.id === "discard"));
  vm.actions.discard("a.txt");
  assert.match(vm.rows(vm.state).confirm.text, /back to the last staged or committed version/);
  vm.actions.cancelCommit();
  assert.equal(vm.rows(vm.state).confirm, null);
  assert.match(fs.readFileSync(path.join(repo, "a.txt"), "utf8"), /EDIT near top/);
  vm.actions.discard("a.txt");
  await vm.actions.confirmPending();
  assert.equal(vm.state.error, null);
  assert.equal(fs.readFileSync(path.join(repo, "a.txt"), "utf8"), `${LINES.join("\n")}\n`);
});

test("amend rewrites the last commit with the staged change and a new message", async () => {
  const { repo, git, vm } = scratch();
  fs.writeFileSync(path.join(repo, "b.txt"), "b\n");
  await vm.refresh();
  await vm.actions.stage("b.txt");
  vm.actions.setMessage("init plus b");
  await vm.actions.amend();
  assert.equal(vm.state.error, null);
  assert.equal(git("rev-list", "--count", "HEAD"), "1");
  assert.equal(git("log", "-1", "--format=%s"), "init plus b");
  assert.equal(git("show", "--name-only", "--format=", "HEAD"), "a.txt\nb.txt");
});

test("stash saves tracked and untracked changes, the Stashes group lists it, pop restores it", async () => {
  const { repo, git, vm } = scratch();
  editTwoHunks(repo);
  fs.writeFileSync(path.join(repo, "c.txt"), "new\n");
  await vm.refresh();
  vm.actions.setMessage("wip");
  await vm.actions.stash();
  assert.equal(vm.state.error, null);
  assert.equal(git("status", "--porcelain"), "");
  const group = vm.rows(vm.state).groups.find((entry) => entry.id === "stashes");
  assert.equal(group.files.length, 1);
  assert.match(group.files[0].name, /wip/);
  await vm.actions.stashPop(group.files[0].path);
  assert.equal(vm.state.error, null);
  assert.ok(fs.existsSync(path.join(repo, "c.txt")));
  assert.equal(vm.rows(vm.state).groups.find((entry) => entry.id === "stashes").files.length, 0);
});

test("sync pulls then pushes to the upstream", async () => {
  const { repo, git, vm } = scratch();
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), "scm-remote-"));
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
  git("remote", "add", "origin", remote);
  git("push", "-q", "-u", "origin", "main");
  fs.writeFileSync(path.join(repo, "d.txt"), "d\n");
  git("add", ".");
  git("commit", "-q", "-m", "second");
  await vm.refresh();
  assert.equal(vm.rows(vm.state).primary.action, "sync");
  await vm.actions.sync();
  assert.equal(vm.state.error, null);
  assert.equal(execFileSync("git", ["-c", "safe.bareRepository=all", "log", "-1", "--format=%s", "main"], { cwd: remote, encoding: "utf8" }).trim(), "second");
});

test("branches: toggle lists them, createBranch switches to a new one, checkout goes back", async () => {
  const { git, vm } = scratch();
  await vm.refresh();
  assert.equal(vm.rows(vm.state).branches, null);
  await vm.actions.toggleBranches();
  assert.deepEqual(vm.rows(vm.state).branches.map((branch) => branch.name), ["main"]);
  vm.actions.setBranchName("feature/x");
  await vm.actions.createBranch();
  assert.equal(vm.state.error, null);
  assert.equal(git("branch", "--show-current"), "feature/x");
  const branches = vm.rows(vm.state).branches;
  assert.equal(branches.find((branch) => branch.name === "main").actions[0].id, "checkout");
  await vm.actions.checkout("main");
  assert.equal(git("branch", "--show-current"), "main");
  await vm.actions.createBranch();
  assert.equal(vm.state.error, "Type a branch name first.");
});

test("every action the SCM view draws exists in the vm", async () => {
  const { repo, vm } = scratch();
  editTwoHunks(repo);
  await vm.refresh();
  await vm.actions.toggleBranches();
  await vm.actions.openDiff("a.txt", false);
  vm.actions.discard("a.txt");
  const ids = actionIds(scmView(vm.rows(vm.state)));
  for (const id of ids) {
    assert.equal(typeof vm.actions[id], "function", id);
  }
  for (const id of ["discard", "discardAll", "amend", "stash", "toggleBranches", "createBranch", "stageHunk", "discardHunk", "confirmPending"]) {
    assert.ok(ids.has(id), `${id} is drawn`);
  }
});
