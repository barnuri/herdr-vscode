import assert from "node:assert/strict";
import test from "node:test";
import { createFilesVm, createQuickOpenVm, createSearchVm, createTabsVm, createWorkspaceVm } from "../shared/web-views-core.js";
import { createFakeHost } from "./fake-host.mjs";

const root = { name: "repo", path: "/repo", on: null };
const seed = { shared: { "herdr-vscode.workspace": { roots: [root] } }, files: { "/repo/src/a.js": "one\ntwo", "/repo/src/b.md": "beta" } };

test("workspace vm loads and expands folders through the host", async () => {
  const vm = createWorkspaceVm(createFakeHost(seed));
  await vm.refresh();
  assert.deepEqual(vm.state.entries.get("/repo:"), [{ name: "src", dir: true }]);
  await vm.toggle(root, "src");
  assert.deepEqual(vm.state.entries.get("/repo:src"), [{ name: "a.js", dir: false }, { name: "b.md", dir: false }]);
  assert.equal(vm.select(root, "src/a.js", false).path, "/repo/src/a.js");
});

test("files vm opens a read-only preview and reports missing files", async () => {
  const vm = createFilesVm(createFakeHost(seed));
  await vm.open({ root, rel: "src/a.js" });
  assert.equal(vm.state.text, "one\ntwo");
  await vm.open({ root, rel: "missing.js" });
  assert.match(vm.state.error, /File not found/);
});

test("search vm groups git grep output by file", async () => {
  const host = createFakeHost({ ...seed, exec: () => ({ stdout: "src/a.js:2:1:two\nsrc/b.md:1:1:beta\n" }) });
  const vm = createSearchVm(host);
  await vm.search("t");
  assert.equal(vm.state.results.length, 2);
  assert.deepEqual(vm.state.files.map((file) => file.rel), ["src/a.js", "src/b.md"]);
});

test("quick open vm loads files and ranks the query", async () => {
  const host = createFakeHost({ ...seed, exec: () => ({ stdout: "./src/a.js\n./src/b.md\n" }) });
  const vm = createQuickOpenVm(host);
  await vm.load();
  vm.search("a.js");
  assert.equal(vm.state.results[0].rel, "src/a.js");
});

test("tabs vm opens, activates and closes persistent tabs", () => {
  const host = createFakeHost();
  const vm = createTabsVm(host);
  const first = vm.open({ root, rel: "src/a.js" });
  const second = vm.open({ root, rel: "src/b.md" });
  vm.activate(first.id);
  assert.equal(vm.state.active, first.id);
  vm.close(second.id);
  assert.equal(vm.state.tabs.length, 1);
  assert.deepEqual(host.shared.get("herdr-vscode.web.tabs").tabs.map((tab) => tab.rel), ["src/a.js"]);
});
