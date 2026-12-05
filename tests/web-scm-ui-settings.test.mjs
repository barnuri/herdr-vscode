// The web Source Control view draws the vm's tree view, split divider, fetch, force push, ignore whitespace and disabled primary.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createVm } from "../shared/vm-scm-web.js";
import { actionIds, diffView, headerActions, scmView } from "../web/client/scm/view-core.js";
import { clampTreeIndent, treeRows } from "../web/client/scm/tree.js";

/** @param {any} node @param {(node: any) => boolean} match @returns {any[]} */
function find(node, match) {
  if (typeof node === "string") {
    return [];
  }
  return [...(match(node) ? [node] : []), ...(node.children ?? []).flatMap((/** @type {any} */ child) => find(child, match))];
}
/** @param {any} node @returns {string} */
const text = (node) => (typeof node === "string" ? node : (node.children ?? []).map(text).join(""));

/** @param {Record<string, Record<string, unknown>>} [values] @param {string} [entries] */
function fake(values = {}, entries = " M src/lib/a.js\0 M src/lib/b.js\0 M src/c.js\0 M top.js\0") {
  const host = /** @type {any} */ ({
    exec: async (/** @type {string} */ _command, /** @type {string[]} */ args) => ({ code: 0, stdout: args.includes("status") ? `## main...origin/main\0${entries}` : "", stderr: "" }),
    settings: {
      get: (/** @type {string} */ section, /** @type {string} */ key, /** @type {unknown} */ fallback) => values[section]?.[key] ?? fallback,
      set: async () => {},
      whenReady: async () => {},
    },
  });
  return createVm(host, { repo: "/repo" });
}

const classOf = (/** @type {any} */ node) => node.attrs?.class ?? "";

test("treeRows lists folders first, folds single-child chains and gives each row its depth", () => {
  const rows = treeRows([{ path: "src/lib/a.js" }, { path: "src/lib/b.js" }, { path: "src/c.js" }, { path: "top.js" }, { path: "x/y/z/d.js" }]);
  assert.deepEqual(rows.map((row) => (row.kind === "dir" ? `dir ${row.label}@${row.depth}` : `file ${row.file.path}@${row.depth}`)), [
    "dir src@0", "dir lib@1", "file src/lib/a.js@2", "file src/lib/b.js@2", "file src/c.js@1",
    "dir x/y/z@0", "file x/y/z/d.js@1", "file top.js@0",
  ]);
});

test("clampTreeIndent keeps explorer.indent in 0 to 40 and falls back to 16", () => {
  assert.deepEqual([-5, 0, 16, 40, 99, "x", undefined].map(clampTreeIndent), [0, 0, 16, 40, 40, 16, 16]);
});

test("View as Tree draws folder rows with a depth, and the flat list draws none", async () => {
  const vm = fake();
  await vm.refresh();
  const flat = scmView(vm.rows(vm.state));
  assert.equal(find(flat, (node) => classOf(node).includes("tree-dir")).length, 0);
  assert.ok(find(flat, (node) => classOf(node) === "file").length >= 4);
  await vm.actions.setView("tree");
  const tree = scmView(vm.rows(vm.state), [], { indent: 24 });
  const dirs = find(tree, (node) => classOf(node) === "tree-dir");
  assert.deepEqual(dirs.map((node) => node.attrs.style), ["--depth:0", "--depth:1"]);
  const files = find(tree, (node) => classOf(node) === "file tree-file");
  assert.deepEqual(files.map((node) => node.attrs.style), ["--depth:2", "--depth:2", "--depth:1", "--depth:0"]);
  assert.match(String(find(tree, (node) => classOf(node).startsWith("scm"))[0].attrs.style), /--indent:24px/);
  assert.ok(files.every((node) => find(node, (child) => classOf(child) === "dir").length === 0), "tree rows drop the folder text");
});

test("the list and tree toggle and the menu entries use vm actions", async () => {
  const vm = fake();
  await vm.refresh();
  const flat = headerActions(vm.rows(vm.state));
  assert.equal(flat.toggle?.title, "View as Tree");
  assert.deepEqual(flat.toggle?.args, ["tree"]);
  assert.deepEqual(flat.menu.map((entry) => entry.label), ["Fetch", "Push (Force)…", "View as List", "View as Tree"]);
  assert.deepEqual(flat.menu.filter((entry) => entry.checked).map((entry) => entry.label), ["View as List"]);
  await vm.actions.setView("tree");
  const tree = headerActions(vm.rows(vm.state));
  assert.equal(tree.toggle?.title, "View as List");
  assert.deepEqual(tree.menu.filter((entry) => entry.checked).map((entry) => entry.label), ["View as Tree"]);
  for (const entry of tree.menu) {
    assert.equal(typeof vm.actions[entry.id], "function", entry.id);
  }
});

test("without a vm view there is no toggle and no menu", () => {
  assert.deepEqual(headerActions({}), { toggle: null, menu: [] });
});

test("the standalone header shows the toggle, Fetch and Push (Force), and every action id is a vm action", async () => {
  const vm = fake();
  await vm.refresh();
  const ids = actionIds(scmView(vm.rows(vm.state), [{ id: "refresh", title: "Refresh" }]));
  for (const id of ["refresh", "setView", "fetch", "pushForce"]) {
    assert.ok(ids.has(id), id);
  }
  for (const id of ids) {
    assert.equal(typeof vm.actions[id], "function", id);
  }
});

test("a disabled primary button is disabled and shows the tip", async () => {
  const vm = fake({ git: { enableSmartCommit: false } });
  await vm.refresh();
  const rows = vm.rows(vm.state);
  assert.equal(rows.primary.disabled, true);
  assert.ok(rows.primary.tip);
  const view = scmView(rows);
  const [button] = find(view, (node) => classOf(node) === "primary");
  assert.equal(button.attrs.disabled, "");
  assert.equal(button.attrs.title, rows.primary.tip);
  assert.deepEqual(find(view, (node) => classOf(node) === "primary-tip").map(text), [rows.primary.tip]);
});

test("an enabled primary button has no disabled attribute and no tip line", async () => {
  const vm = fake({}, "M  a.js\0");
  await vm.refresh();
  const view = scmView(vm.rows(vm.state));
  const [button] = find(view, (node) => classOf(node) === "primary");
  assert.equal(button.attrs.disabled, undefined);
  assert.equal(find(view, (node) => classOf(node) === "primary-tip").length, 0);
});

const DIFF_ROWS = { path: "a.js", staged: false, layout: "split", rows: [], pairs: [], hunkActions: [] };

test("the split diff has a divider with the ratio, clamped to 15 to 85 percent", () => {
  const cases = [[0.3, "--split:0.3"], [0.01, "--split:0.15"], [0.99, "--split:0.85"], [undefined, "--split:0.5"]];
  for (const [ratio, style] of cases) {
    const view = diffView({ ...DIFF_ROWS, splitRatio: ratio });
    const [wrap] = find(view, (node) => classOf(node) === "split-wrap");
    assert.equal(wrap.attrs.style, style);
    const [divider] = find(view, (node) => node.attrs?.["data-split-divider"] === "1");
    assert.equal(divider.attrs.role, "separator");
    assert.equal(divider.attrs["aria-valuemin"], "15");
    assert.equal(divider.attrs["aria-valuemax"], "85");
  }
});

test("the inline diff has no divider", () => {
  const view = diffView({ ...DIFF_ROWS, layout: "inline", splitRatio: 0.4 });
  assert.equal(find(view, (node) => node.attrs?.["data-split-divider"] === "1").length, 0);
});

test("the vm clamps setSplitRatio and the rendered ratio follows it", async () => {
  const vm = fake();
  await vm.refresh();
  await vm.actions.setSplitRatio(0.99);
  assert.equal(vm.rows(vm.state).splitRatio, 0.85);
  await vm.actions.setSplitRatio(0.02);
  assert.equal(vm.rows(vm.state).splitRatio, 0.15);
});

test("the ignore whitespace button shows its state and runs toggleIgnoreTrimWhitespace", () => {
  for (const on of [false, true]) {
    const view = diffView({ ...DIFF_ROWS, ignoreTrimWhitespace: on });
    const [button] = find(view, (node) => node.attrs?.["data-action"] === "toggleIgnoreTrimWhitespace");
    assert.equal(button.attrs["aria-pressed"], String(on));
    assert.equal(classOf(button).includes(" on"), on);
  }
  assert.equal(find(diffView(DIFF_ROWS), (node) => node.attrs?.["data-action"] === "toggleIgnoreTrimWhitespace").length, 0);
});

test("Push (Force) asks the vm to confirm before it pushes", async () => {
  const vm = fake();
  await vm.refresh();
  await vm.actions.pushForce();
  const rows = vm.rows(vm.state);
  assert.match(rows.confirm.text, /Force push/);
  assert.match(text(scmView(rows)), /Force Push/);
});
