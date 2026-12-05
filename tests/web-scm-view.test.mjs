import { test } from "node:test";
import assert from "node:assert/strict";
import { actionIds, diffView, inlineDiff, scmView, splitDiff } from "../web/client/scm/view-core.js";
import { diffRows, splitRows } from "../shared/git-core.js";

const ROWS = {
  repo: "demo", branch: "main", ahead: 1, behind: 0, busy: false, error: null, message: "fix",
  primary: { action: "commit", label: "Commit" },
  groups: [
    { id: "index", label: "Staged Changes", actions: [{ id: "unstageAll", title: "Unstage All Changes" }],
      files: [{ path: "src/a.js", name: "a.js", dir: "src", letter: "M", color: "modified", actions: [{ id: "openDiff", title: "Open Changes", args: ["src/a.js", true] }, { id: "unstage", title: "Unstage Changes", args: ["src/a.js"] }] }] },
    { id: "workingTree", label: "Changes", actions: [], files: [] },
  ],
  diff: null,
};

/** @param {any} node @returns {string} */
const text = (node) => (typeof node === "string" ? node : (node.children ?? []).map(text).join(""));

test("scmView shows groups with files and hides empty groups", () => {
  const tree = scmView(ROWS);
  const all = text(tree);
  assert.match(all, /Staged Changes/);
  assert.equal((JSON.stringify(tree).match(/"data-group"/g) ?? []).length, 1);
  assert.match(all, /demo · main ↑1/);
});

test("actionIds lists every wired vm action, including the commit box and primary button", () => {
  const ids = actionIds(scmView(ROWS, [{ id: "refresh", title: "Refresh" }]));
  assert.deepEqual([...ids].sort(), ["commit", "openDiff", "refresh", "setMessage", "unstage", "unstageAll"]);
});

test("scmView with title false draws no inner header, so the shell sidebar title is the only one", () => {
  const embedded = JSON.stringify(scmView(ROWS, [{ id: "refresh", title: "Refresh" }], { title: false }));
  assert.doesNotMatch(embedded, /SOURCE CONTROL/);
  assert.doesNotMatch(embedded, /"class":"title"/);
  assert.match(JSON.stringify(scmView(ROWS, [{ id: "refresh", title: "Refresh" }])), /SOURCE CONTROL/);
});

const DIFF = ["@@ -1,2 +1,2 @@", " keep", "-old", "+new", "+more"];

test("inlineDiff numbers old and new lines", () => {
  const table = inlineDiff(diffRows(DIFF));
  assert.equal(table.children?.length, 5);
  assert.equal(text(/** @type {any} */ (table.children?.[2])), "2old");
  assert.equal(text(/** @type {any} */ (table.children?.[3])), "2new");
});

test("splitDiff pairs removals with additions and pads the short side", () => {
  const table = splitDiff(splitRows(diffRows(DIFF)));
  // hunk, keep, old|new, |more
  assert.equal(table.children?.length, 4);
  assert.equal(text(/** @type {any} */ (table.children?.[2])), "2old2new");
  assert.equal(text(/** @type {any} */ (table.children?.[3])), "3more");
});

test("diffView toggles to the other layout and can close", () => {
  const view = diffView({ path: "a.js", staged: false, layout: "inline", rows: diffRows(DIFF) });
  assert.deepEqual([...actionIds(view)].sort(), ["closeDiff", "setDiffLayout"]);
  assert.match(JSON.stringify(view), /"data-args":"\[\\"split\\"\]"/);
});

test("hunk headers carry the hunk actions with the file path and hunk index, inline and split", () => {
  const actions = [{ id: "stageHunk", title: "Stage Hunk", icon: "+" }];
  const lines = ["@@ -1,1 +1,1 @@", "-a", "+b", "@@ -9,1 +9,1 @@", "-c", "+d"];
  for (const table of [inlineDiff(diffRows(lines), actions, "x.js"), splitDiff(splitRows(diffRows(lines)), actions, "x.js")]) {
    const buttons = JSON.stringify(table).match(/"data-args":"\[\\"x\.js\\",\d\]"/g);
    assert.deepEqual(buttons, ['"data-args":"[\\"x.js\\",0]"', '"data-args":"[\\"x.js\\",1]"']);
  }
});
