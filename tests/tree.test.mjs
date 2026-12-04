import { test } from "node:test";
import assert from "node:assert/strict";
import { clampIndent, guideMode, rowPadding, guideX, guideLevels, activeGuideLevel, excludeMatcher, visibleTreeEntries } from "../shared/tree-core.js";

test("tree exclusions prune directories and check siblings before filtering entries", () => {
  const entries = [
    { name: "build", dir: true }, { name: "build-old", dir: true }, { name: "Bin", dir: true },
    { name: ".env", dir: false }, { name: "pair.js", dir: false }, { name: "pair.ts", dir: false },
    { name: "solo.js", dir: false }, { name: "file4.txt", dir: false }, { name: "file8.txt", dir: false },
  ];
  const matches = excludeMatcher({ "**/build/**": true, "**/[Bb]in": true, "**/*.js": { when: "$(basename).ts" }, "**/*.ts": true, "**/file[1-5].txt": true });
  const names = (matcher, showHidden) => visibleTreeEntries(matcher, "sub", entries, showHidden).map(({ name }) => name);
  assert.deepEqual(names(matches, false), ["build-old", "solo.js", "file8.txt"]);
  assert.deepEqual(names(excludeMatcher({ "**/build/**": false }), true), entries.map(({ name }) => name));
  assert.equal(matches("sub/build"), false);
  assert.equal(excludeMatcher({ "**/[z-a]": true, "**/[!a].txt": true })("b.txt"), true);
});

test("tree indent: VS Code range 0-40, default 16", () => {
  assert.equal(clampIndent(undefined), 16);
  assert.equal(clampIndent("x"), 16);
  assert.equal(clampIndent(-3), 0);
  assert.equal(clampIndent(99), 40);
  assert.equal(clampIndent(12.4), 12);
});

test("tree guides: unknown modes fall back to always", () => {
  assert.equal(guideMode("onHover"), "onHover");
  assert.equal(guideMode("none"), "none");
  assert.equal(guideMode("sometimes"), "always");
});

test("tree layout: padding per level and guides under each ancestor twistie", () => {
  assert.equal(rowPadding(0, 16), 8);
  assert.equal(rowPadding(2, 16), 40);
  assert.equal(guideX(0, 16), 16);
  assert.equal(guideX(1, 16), 32);
  assert.deepEqual(guideLevels(3), [0, 1, 2]);
  assert.deepEqual(guideLevels(3, 1), [1, 2]);
  assert.deepEqual(guideLevels(0), []);
});

test("tree guides: the selected folder's guide is active for rows inside it", () => {
  assert.equal(activeGuideLevel("src/a/b.js", "src/a", 2), 2);
  assert.equal(activeGuideLevel("src/ab.js", "src/a", 2), null);
  assert.equal(activeGuideLevel("src/a/b.js", null, 2), null);
});

import { withChildAt } from "../shared/layout-core.js";

test("withChildAt: moves the terminal list left or right, null when already there", () => {
  const tree = { id: "root", children: [{ id: "row", children: [{ id: "term" }, { id: "split" }, { id: "list" }] }] };
  assert.deepEqual(withChildAt(tree, "row", "list", "left").children[0].children.map((c) => c.id), ["list", "term", "split"]);
  assert.equal(withChildAt(tree, "row", "list", "right"), null);
  assert.equal(withChildAt(tree, "row", "nope", "left"), null);
  assert.deepEqual(tree.children[0].children.map((c) => c.id), ["term", "split", "list"]);
});

test("withChildAfter inserts a node after its sibling, once", async () => {
  const { withChildAfter } = await import("../shared/layout-core.js");
  const tree = { id: "root", children: [{ id: "row", children: [{ id: "list" }, { id: "term" }] }] };
  const next = withChildAfter(tree, "term", { id: "split" });
  assert.deepEqual(next.children[0].children.map((child) => child.id), ["list", "term", "split"]);
  assert.equal(withChildAfter(next, "term", { id: "split" }), null);
  assert.equal(withChildAfter(tree, "missing", { id: "split" }), null);
});

test("withChildFirst puts a node first in its parent, once", async () => {
  const { withChildFirst } = await import("../shared/layout-core.js");
  const tree = { id: "root", children: [{ id: "row", children: [{ id: "list" }] }] };
  const next = withChildFirst(tree, "row", { id: "term" });
  assert.deepEqual(next.children[0].children.map((child) => child.id), ["term", "list"]);
  assert.equal(withChildFirst(next, "row", { id: "term" }), null);
  assert.equal(withChildFirst(tree, "missing", { id: "term" }), null);
  assert.deepEqual(tree.children[0].children.map((child) => child.id), ["list"]);
});

test("zenToggle hides shown blocks, then shows only those", async () => {
  const { zenToggle } = await import("../shared/layout-core.js");
  const tree = { id: "root", children: [{ id: "activity" }, { id: "sidebar", hidden: true }, { id: "bottom" }, { id: "status" }] };
  const on = zenToggle(tree, null, ["activity", "sidebar", "bottom", "status", "missing"]);
  assert.deepEqual(on, { hide: ["activity", "bottom", "status"], show: [], saved: ["activity", "bottom", "status"] });
  assert.deepEqual(zenToggle(tree, on.saved, []), { hide: [], show: ["activity", "bottom", "status"], saved: null });
});

test("tabSizing maps tabs.sizing to label rules", async () => {
  const { tabSizing } = await import("../shared/layout-core.js");
  assert.deepEqual(tabSizing("fit"), { labelMax: 170, shrink: false, width: null });
  assert.deepEqual(tabSizing(undefined), tabSizing("fit"));
  assert.equal(tabSizing("shrink").shrink, true);
  assert.equal(tabSizing("fixed").width, 160);
});
