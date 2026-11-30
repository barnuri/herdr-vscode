import { test } from "node:test";
import assert from "node:assert/strict";
import { treeKeyAction, compactChain, globToRegExp, excludeMatcher } from "../shared/tree-core.js";

const rows = [
  { key: "src", dir: true, open: true, parent: null },
  { key: "src/a.js", dir: false, open: false, parent: "src" },
  { key: "lib", dir: true, open: false, parent: null },
  { key: "README.md", dir: false, open: false, parent: null },
];

test("tree keys: up and down move the selection and stop at the ends", () => {
  assert.deepEqual(treeKeyAction(rows, null, "down"), { select: "src" });
  assert.deepEqual(treeKeyAction(rows, "src", "down"), { select: "src/a.js" });
  assert.deepEqual(treeKeyAction(rows, "README.md", "down"), { select: "README.md" });
  assert.deepEqual(treeKeyAction(rows, "src", "up"), { select: "src" });
  assert.deepEqual(treeKeyAction(rows, null, "up"), { select: "README.md" });
  assert.deepEqual(treeKeyAction(rows, "lib", "home"), { select: "src" });
  assert.deepEqual(treeKeyAction(rows, "lib", "end"), { select: "README.md" });
});

test("tree keys: right opens a folder, then moves to its first child", () => {
  assert.deepEqual(treeKeyAction(rows, "lib", "right"), { toggle: "lib" });
  assert.deepEqual(treeKeyAction(rows, "src", "right"), { select: "src/a.js" });
  assert.equal(treeKeyAction(rows, "README.md", "right"), null);
});

test("tree keys: left closes an open folder, else goes to the parent", () => {
  assert.deepEqual(treeKeyAction(rows, "src", "left"), { toggle: "src" });
  assert.deepEqual(treeKeyAction(rows, "src/a.js", "left"), { select: "src" });
  assert.equal(treeKeyAction(rows, "README.md", "left"), null);
});

test("tree keys: enter and space open a file or toggle a folder", () => {
  assert.deepEqual(treeKeyAction(rows, "src/a.js", "enter"), { open: "src/a.js" });
  assert.deepEqual(treeKeyAction(rows, "lib", "space"), { toggle: "lib" });
  assert.equal(treeKeyAction(rows, null, "enter"), null);
  assert.equal(treeKeyAction(rows, "src", "x"), null);
  assert.equal(treeKeyAction([], null, "down"), null);
});

test("compact folders: a chain of single-folder folders becomes one row", () => {
  /** @type {Record<string, {name: string, dir: boolean}[]>} */
  const tree = { "": [{ name: "src", dir: true }, { name: "a", dir: false }], src: [{ name: "main", dir: true }], "src/main": [{ name: "java", dir: true }], "src/main/java": [{ name: "A.java", dir: false }, { name: "B.java", dir: false }] };
  const listing = (/** @type {string} */ rel) => tree[rel];
  assert.equal(compactChain("src", listing), "src/main/java");
  assert.equal(compactChain("", listing), "");
  assert.equal(compactChain("unloaded", listing), "unloaded");
});

test("files.exclude: VS Code globs", () => {
  assert.ok(globToRegExp("**/node_modules").test("node_modules"));
  assert.ok(globToRegExp("**/node_modules").test("a/b/node_modules"));
  assert.ok(globToRegExp("*.{log,tmp}").test("x.tmp"));
  assert.ok(!globToRegExp("*.log").test("a/x.log"));
  const excluded = excludeMatcher({ "**/.git": true, "*.log": true, "dist/": true, "keep": false });
  assert.ok(excluded(".git"));
  assert.ok(excluded("sub/x.log"));
  assert.ok(excluded("dist"));
  assert.ok(!excluded("keep"));
  assert.ok(!excluded("src/a.js"));
  assert.ok(!excludeMatcher(null)("a"));
});
