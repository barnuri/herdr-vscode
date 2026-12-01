import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { findNode, panelPosition, withPanelAt, withViewMoved, withViewMovedTo, stackOf, tabDropSide, tabDropTarget, SECONDARY } from "../shared/layout-core.js";
import { treeKey } from "../shared/tree-core.js";

const layout = JSON.parse(readFileSync(new URL("../layouts/herdr-vscode.json", import.meta.url), "utf8"));
const ids = (node) => (node?.children ?? []).map((child) => child.id);
const SIDE = { primaryStack: "sidebar-views", primaryColumn: "sidebar" };

test("WB-04 panel position: bottom -> right -> left -> bottom", () => {
  assert.equal(panelPosition(layout), "bottom");
  const right = withPanelAt(layout, "right");
  assert.deepEqual(ids(findNode(right, "body")), ["activity", "sidebar", "work", "bottom"]);
  assert.deepEqual(ids(findNode(right, "work")), ["editor"]);
  assert.equal(panelPosition(right), "right");
  const left = withPanelAt(right, "left");
  assert.deepEqual(ids(findNode(left, "body")), ["activity", "sidebar", "bottom", "work"]);
  assert.equal(panelPosition(left), "left");
  const back = withPanelAt(left, "bottom");
  assert.deepEqual(ids(findNode(back, "work")), ["editor", "bottom"]);
  assert.deepEqual(ids(findNode(back, "body")), ["activity", "sidebar", "work"]);
  assert.equal(withPanelAt(layout, "bottom"), null, "already there");
  assert.equal(withPanelAt({ id: "root", children: [] }, "left"), null, "no panel");
  assert.deepEqual(findNode(back, "term-row"), findNode(layout, "term-row"), "panel content kept");
});

test("WB-03 secondary side bar: move a view there and back", () => {
  const moved = withViewMoved(layout, "search", SIDE);
  assert.equal(ids(findNode(moved, "body")).at(-1), SECONDARY.column);
  assert.deepEqual(ids(findNode(moved, SECONDARY.stack)), ["search"]);
  assert.equal(findNode(moved, SECONDARY.stack).active, "search");
  assert.ok(!ids(findNode(moved, "sidebar-views")).includes("search"));
  assert.equal(stackOf(moved, "search", "sidebar-views"), SECONDARY.stack);
  assert.equal(findNode(moved, SECONDARY.title).content.props.stack, SECONDARY.stack);
  const two = withViewMoved(moved, "scm", SIDE);
  assert.deepEqual(ids(findNode(two, SECONDARY.stack)), ["search", "scm"]);
  assert.equal(findNode(two, SECONDARY.stack).active, "scm");
  const back = withViewMoved(withViewMoved(two, "scm", SIDE), "search", SIDE);
  assert.equal(findNode(back, SECONDARY.column), null, "an empty secondary side bar goes away");
  assert.ok(ids(findNode(back, "sidebar-views")).includes("search"));
  assert.equal(findNode(back, "sidebar-views").active, "search");
  assert.equal(withViewMoved(layout, "nope", SIDE), null);
});

test("WB-03: the active view of the primary side bar moves and the next one shows", () => {
  const moved = withViewMoved(layout, "explorer", SIDE);
  assert.equal(findNode(layout, "sidebar-views").active, "explorer");
  assert.equal(findNode(moved, "sidebar-views").active, "search");
});

test("WB-05: a drag target moves a view only into the target side bar", () => {
  const moved = withViewMovedTo(layout, "search", SIDE, SECONDARY.stack);
  assert.equal(stackOf(moved, "search", SIDE.primaryStack), SECONDARY.stack);
  const same = withViewMovedTo(moved, "search", SIDE, SECONDARY.stack);
  assert.equal(same, moved);
  const back = withViewMovedTo(moved, "search", SIDE, SIDE.primaryStack);
  assert.equal(stackOf(back, "search", SIDE.primaryStack), SIDE.primaryStack);
  assert.equal(withViewMovedTo(layout, "search", SIDE, "unknown"), null);
});

test("WB-08 tab drop marker and destination", () => {
  assert.equal(tabDropSide(null, 2), null);
  assert.equal(tabDropTarget(2, 2, "before"), null);
  assert.equal(tabDropTarget(2, 2, "after"), null);
  assert.deepEqual(tabDropTarget(3, 1, "before"), { index: 1, side: "before" });
  assert.deepEqual(tabDropTarget(1, 3, "after"), { index: 3, side: "after" });
  assert.deepEqual(tabDropTarget(3, 1, "after"), { index: 2, side: "after" });
  assert.deepEqual(tabDropTarget(1, 3, "before"), { index: 2, side: "before" });
});

test("AC-01 tree keys: move, expand, collapse, open", () => {
  const order = ["a", "a/x", "a/y", "b", "c.txt"];
  const dirs = new Set(["a", "b"]);
  const open = new Set(["a"]);
  const base = { order, isDir: (k) => dirs.has(k), isOpen: (k) => open.has(k), parentOf: (k) => (k.includes("/") ? k.slice(0, k.lastIndexOf("/")) : null) };
  assert.deepEqual(treeKey({ ...base, key: "down", selected: null }), { select: "a" });
  assert.deepEqual(treeKey({ ...base, key: "down", selected: "a" }), { select: "a/x" });
  assert.equal(treeKey({ ...base, key: "up", selected: "a" }), null);
  assert.deepEqual(treeKey({ ...base, key: "end", selected: "a" }), { select: "c.txt" });
  assert.deepEqual(treeKey({ ...base, key: "right", selected: "a" }), { select: "a/x" });
  assert.deepEqual(treeKey({ ...base, key: "right", selected: "b" }), { toggle: "b" });
  assert.deepEqual(treeKey({ ...base, key: "left", selected: "a" }), { toggle: "a" });
  assert.deepEqual(treeKey({ ...base, key: "left", selected: "a/y" }), { select: "a" });
  assert.deepEqual(treeKey({ ...base, key: "enter", selected: "c.txt" }), { open: "c.txt" });
  assert.deepEqual(treeKey({ ...base, key: "space", selected: "b" }), { toggle: "b" });
  assert.equal(treeKey({ ...base, key: "x", selected: "b" }), null);
});
