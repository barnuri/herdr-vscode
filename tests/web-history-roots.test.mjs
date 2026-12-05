// Web Git History with two open roots: the picker lists both and switches the shown history.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNodeHost } from "../web/server/host-node.js";
import { createVm, graphRoots } from "../shared/vm-graph.js";

const WORKSPACE_KEY = "herdr-vscode.workspace";

function repoWith(base, name, message) {
  const dir = path.join(base, name);
  fs.mkdirSync(dir);
  const git = (/** @type {string[]} */ ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "Test");
  fs.writeFileSync(path.join(dir, "f.txt"), `${message}\n`);
  git("add", ".");
  git("commit", "-q", "-m", message);
  return dir;
}

function twoRoots() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "history-roots-")));
  const one = repoWith(base, "one", "qa: one initial");
  const two = repoWith(base, "two", "qa: two initial");
  const host = createNodeHost({ settingsPath: path.join(base, ".settings.json") });
  host.shared.set(WORKSPACE_KEY, { roots: [{ name: "one", path: one, on: null }, { name: "two", path: two, on: null }] });
  return { one, two, host, vm: createVm(host, { repo: one }) };
}

test("graphRoots marks the shown repository, or the picked folder, and skips remote folders", () => {
  const roots = [{ name: "one", path: "/w/one" }, { name: "two", path: "/w/two" }, { name: "far", path: "/w/far", on: "box" }];
  assert.deepEqual(graphRoots(roots, "/w/two").map((root) => [root.name, root.active]), [["one", false], ["two", true]]);
  assert.deepEqual(graphRoots(roots, "/w/two", "/w/one").map((root) => [root.name, root.active]), [["one", true], ["two", false]]);
  assert.deepEqual(graphRoots(roots, "/w/two", "/w/gone").map((root) => root.active), [false, true]);
  assert.deepEqual(graphRoots(roots, "/w/one/sub").map((root) => root.active), [true, false]);
  assert.deepEqual(graphRoots(roots, "/w").map((root) => root.active), [true, false]);
  assert.deepEqual(graphRoots([{ path: "/w/x" }], "").map((root) => [root.name, root.active]), [["x", false]]);
  assert.deepEqual(graphRoots(null, "/w/one"), []);
});

test("the model lists both open roots with the first repo active", async () => {
  const { one, vm } = twoRoots();
  await vm.refresh();
  const model = vm.rows(vm.state);
  assert.deepEqual(model.roots.map((root) => [root.name, root.active]), [["one", true], ["two", false]]);
  assert.equal(model.repo, "one");
  assert.deepEqual(model.commits.map((commit) => commit.subject), ["qa: one initial"]);
  assert.equal(vm.state.repo, one);
});

test("setRoot shows the history of the second root and back", async () => {
  const { one, two, vm } = twoRoots();
  await vm.refresh();
  await vm.actions.select(vm.state.commits[0].hash);
  assert.ok(vm.state.selected);
  await vm.actions.setRoot(two);
  let model = vm.rows(vm.state);
  assert.deepEqual(model.roots.map((root) => [root.name, root.active]), [["one", false], ["two", true]]);
  assert.equal(model.repo, "two");
  assert.deepEqual(model.commits.map((commit) => commit.subject), ["qa: two initial"]);
  assert.equal(model.selected, null);
  await vm.actions.setRoot(one);
  model = vm.rows(vm.state);
  assert.equal(model.repo, "one");
  assert.deepEqual(model.commits.map((commit) => commit.subject), ["qa: one initial"]);
});

test("a graph tool after setRoot runs in the second repository", async () => {
  const { two, vm } = twoRoots();
  await vm.actions.setRoot(two);
  await vm.actions.select(vm.state.commits[0].hash);
  vm.actions.setToolName("from-two");
  await vm.actions.tool("tagHere");
  assert.equal(execFileSync("git", ["tag"], { cwd: two, encoding: "utf8" }).trim(), "from-two");
});

test("setRoot on a subfolder shows the repository that holds it", async () => {
  const { two, host, vm } = twoRoots();
  const sub = path.join(two, "sub");
  fs.mkdirSync(sub);
  host.shared.set(WORKSPACE_KEY, { roots: [{ name: "sub", path: sub, on: null }, { name: "two", path: two, on: null }] });
  await vm.actions.setRoot(sub);
  assert.equal(vm.state.repo, two);
  assert.deepEqual(vm.rows(vm.state).roots.map((root) => root.active), [true, false]);
});
