import { test } from "node:test";
import assert from "node:assert/strict";
import { clampIndent, guideMode, rowPadding, guideX, guideLevels, activeGuideLevel, excludeMatcher, visibleTreeEntries, treeTransferPath, treePathDrag, treeFileReferenceItem, sortTreeEntries } from "../shared/tree-core.js";
import { shellQuote } from "../shared/terminal-core.js";

test("explorer.sortOrder: default lists folders first, mixed interleaves, filesFirst lists files first", () => {
  const entries = [{ name: "b.txt", dir: false }, { name: "src", dir: true }, { name: "a.txt", dir: false }, { name: "lib", dir: true }, { name: "10.md", dir: false }, { name: "2.md", dir: false }];
  const names = (order) => sortTreeEntries(entries, order).map((entry) => entry.name);
  assert.deepEqual(names("default"), ["lib", "src", "2.md", "10.md", "a.txt", "b.txt"]);
  assert.deepEqual(names("mixed"), ["2.md", "10.md", "a.txt", "b.txt", "lib", "src"]);
  assert.deepEqual(names("filesFirst"), ["2.md", "10.md", "a.txt", "b.txt", "lib", "src"]);
  assert.deepEqual(names("unknown"), names("default"));
  assert.equal(entries[0].name, "b.txt", "the input array is not reordered");
});

test("explorer.sortOrder mixed puts folders among files by name", () => {
  const entries = [{ name: "zeta", dir: true }, { name: "alpha.txt", dir: false }, { name: "mid", dir: true }];
  assert.deepEqual(sortTreeEntries(entries, "mixed").map((entry) => entry.name), ["alpha.txt", "mid", "zeta"]);
  assert.deepEqual(sortTreeEntries(entries, "filesFirst").map((entry) => entry.name), ["alpha.txt", "mid", "zeta"]);
});

test("native tree drags preserve the source machine and raw absolute paths", () => {
  const paths = [treeTransferPath("/work tree/", "file name.txt"), treeTransferPath("/", "second.txt")];
  assert.deepEqual(treePathDrag(paths, "devbox"), { paths: ["/work tree/file name.txt", "/second.txt"], options: { on: "devbox" } });
  assert.deepEqual(treePathDrag(paths), { paths, options: { on: null } });
  assert.equal(treePathDrag(["relative.txt"]), null);
  assert.equal(treePathDrag([]), null);
});

test("tree transfers reject control characters and line separators", () => {
  for (const character of ["\0", "\n", "\r", "\t", "\u001b", "\u007f", "\u0085", "\u2028", "\u2029"]) {
    const rel = `name${character}.txt`;
    assert.equal(treeTransferPath("/work", rel), null);
    assert.equal(treePathDrag(["/work/ok.txt", `/work/${rel}`], "devbox"), null);
    assert.equal(treeFileReferenceItem("/work", rel, shellQuote), null);
  }
  assert.equal(treeTransferPath("work", "file.txt"), null);
  assert.equal(treeTransferPath("/work", "/file.txt"), null);
});

test("Copy @file reference has no side effect before selection and only writes the clipboard", () => {
  const calls = [];
  const item = treeFileReferenceItem("/work tree", "file.txt", shellQuote);
  assert.equal(item.label, "Copy @file reference");
  assert.deepEqual(calls, []);
  item.run({ write_to_clipboard: (text) => calls.push(text) });
  assert.deepEqual(calls, ["@'/work tree/file.txt' "]);
});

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

test("tree git-ignored entries are dropped only when an ignored check is given", () => {
  const entries = [{ name: "build", dir: true }, { name: "src", dir: true }, { name: "a.log", dir: false }, { name: "x.log", dir: false }];
  const none = excludeMatcher({});
  const ignored = (rel) => rel === "sub/build" || rel === "sub/x.log";
  assert.deepEqual(visibleTreeEntries(none, "sub", entries, true, ignored).map(({ name }) => name), ["src", "a.log"]);
  assert.deepEqual(visibleTreeEntries(none, "sub", entries, true).map(({ name }) => name), entries.map(({ name }) => name));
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
