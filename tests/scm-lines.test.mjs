import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { splitHunks, linesPatch, lineKey, rowLineKeys, pickLines } from "../shared/scm-core.js";
import { diffRows, splitRows } from "../shared/git-core.js";

const HEAD = ["diff --git a/f b/f", "index 1..2 100644", "--- a/f", "+++ b/f"];

test("lineKey: removed and added rows, null for context", () => {
  assert.equal(lineKey({ kind: "-", old: 4 }), "-4");
  assert.equal(lineKey({ kind: "+", next: 7 }), "+7");
  assert.equal(lineKey({ kind: " ", old: 1, next: 1 }), null);
  assert.equal(lineKey(null), null);
  const rows = diffRows(["@@ -3,2 +3,2 @@", " a", "-b", "+c"]);
  assert.deepEqual(rows.map(lineKey), [null, null, "-4", "+4"]);
});

test("rowLineKeys + pickLines: toggle a row, shift-click a range, pairs pick both sides", () => {
  const rows = diffRows(["@@ -1,3 +1,3 @@", " a", "-b", "-c", "+B", "+C", " d"]);
  let picked = pickLines(new Set(), rows, 2, null, false);
  assert.deepEqual([...picked], ["-2"]);
  picked = pickLines(picked, rows, 2, 2, false);
  assert.deepEqual([...picked], []);
  picked = pickLines(new Set(), rows, 5, 2, true);
  assert.deepEqual([...picked].sort(), ["+2", "+3", "-2", "-3"]);
  assert.deepEqual([...pickLines(new Set(), rows, 1, null, false)], []);
  const pairs = splitRows(rows);
  assert.deepEqual(rowLineKeys(pairs[2]), ["-2", "+2"]);
  assert.deepEqual([...pickLines(new Set(), pairs, 3, null, false)], ["-3", "+3"]);
});

test("linesPatch stage: an unselected add is dropped, an unselected removal becomes context", () => {
  const hunk = ["@@ -1,3 +1,3 @@ fn", " a", "-b", "-c", "+B", "+C"];
  const patch = linesPatch(HEAD, [hunk], ["-2", "+2"]);
  assert.equal(patch, `${HEAD.join("\n")}\n@@ -1,3 +1,3 @@ fn\n a\n-b\n c\n+B\n`);
});

test("linesPatch unstage or discard (reverse): an unselected add becomes context, an unselected removal is dropped", () => {
  const hunk = ["@@ -1,3 +1,3 @@", " a", "-b", "-c", "+B", "+C"];
  const patch = linesPatch(HEAD, [hunk], ["+3"], true);
  assert.equal(patch, `${HEAD.join("\n")}\n@@ -1,2 +1,3 @@\n a\n B\n+C\n`);
});

test("linesPatch: hunks without a selected line are left out, later hunks follow the shift", () => {
  const first = ["@@ -1,2 +1,4 @@", " a", "+x", "+y", " b"];
  const second = ["@@ -10,2 +12,2 @@", " k", "-l", "+L"];
  assert.equal(linesPatch(HEAD, [first, second], []), null);
  assert.equal(linesPatch(HEAD, [first, second], ["-11"]), `${HEAD.join("\n")}\n@@ -10,2 +10,1 @@\n k\n-l\n`);
  // Stage one of two adds in the first hunk: the second hunk's new start moves by 1, not 2.
  const both = linesPatch(HEAD, [first, second], ["+2", "+13"]);
  assert.match(both, /@@ -1,2 \+1,3 @@\n a\n\+x\n b\n@@ -10,2 \+11,3 @@\n k\n l\n\+L\n$/);
});

test("linesPatch: a pure insertion keeps git's zero-count numbering", () => {
  const hunk = ["@@ -5,0 +6,2 @@", "+x", "+y"];
  assert.equal(linesPatch(HEAD, [hunk], ["+7"]), `${HEAD.join("\n")}\n@@ -5,0 +6,1 @@\n+y\n`);
  const removal = ["@@ -5,2 +4,0 @@", "-x", "-y"];
  assert.equal(linesPatch(HEAD, [removal], ["-6"]), `${HEAD.join("\n")}\n@@ -5,2 +5,1 @@\n x\n-y\n`);
});

test("linesPatch: a no-newline marker follows its line, a split end of file throws", () => {
  const hunk = ["@@ -1,2 +1,2 @@", " a", "-b", "\\ No newline at end of file", "+c", "\\ No newline at end of file"];
  assert.equal(linesPatch(HEAD, [hunk], ["-2", "+2"]), `${HEAD.join("\n")}\n${hunk.join("\n")}\n`);
  // Staging only the add would keep "b" (no newline) as context before "+c": not a valid patch.
  assert.throws(() => linesPatch(HEAD, [hunk], ["+2"]), /no newline/);
  // Staging only the removal drops "+c" and its marker.
  assert.equal(linesPatch(HEAD, [hunk], ["-2"]), `${HEAD.join("\n")}\n@@ -1,2 +1,1 @@\n a\n-b\n\\ No newline at end of file\n`);
});

// Round trips through real git: the patch must apply and leave exactly the selected change.
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "scm-lines-"));
  const git = (...args) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd: dir, env: ENV, encoding: "utf8" });
  const apply = (patch, ...args) => execFileSync("git", ["apply", ...args, "-"], { cwd: dir, env: ENV, input: patch, encoding: "utf8" });
  git("init", "-q");
  const lines = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`);
  writeFileSync(join(dir, "f"), `${lines.join("\n")}\n`);
  git("add", "f");
  git("commit", "-q", "-m", "base");
  return { dir, git, apply, lines };
}

/** @param {string} raw */
function parts(raw) {
  return splitHunks(raw.replace(/\n$/, "").split("\n"));
}

test("git round trip: stage, unstage and discard selected lines", () => {
  const { dir, git, apply, lines } = repo();
  const work = [...lines];
  work[2] = "line 3 changed";
  work.splice(4, 1);
  work.splice(9, 0, "new a", "new b");
  writeFileSync(join(dir, "f"), `${work.join("\n")}\n`);

  // Stage only "+new b" (new line 11) and the removal of line 5.
  const unstaged = parts(git("diff", "--no-color", "--", "f"));
  apply(linesPatch(unstaged.head, unstaged.hunks, ["+11", "-5"]), "--cached");
  const index = [...lines];
  index.splice(4, 1);
  index.splice(9, 0, "new b");
  assert.equal(git("show", ":f"), `${index.join("\n")}\n`);
  assert.equal(readFileSync(join(dir, "f"), "utf8"), `${work.join("\n")}\n`);

  // Unstage the removal of line 5 again: the index keeps "new b" only.
  const staged = parts(git("diff", "--cached", "--no-color", "--", "f"));
  apply(linesPatch(staged.head, staged.hunks, ["-5"], true), "--cached", "--reverse");
  const index2 = [...lines];
  index2.splice(10, 0, "new b");
  assert.equal(git("show", ":f"), `${index2.join("\n")}\n`);

  // Discard "line 3 changed" from the working tree; the other edits stay.
  const left = parts(git("diff", "--no-color", "--", "f"));
  apply(linesPatch(left.head, left.hunks, ["-3", "+3"], true), "--reverse");
  const work2 = [...work];
  work2[2] = "line 3";
  assert.equal(readFileSync(join(dir, "f"), "utf8"), `${work2.join("\n")}\n`);
});

test("git round trip: stage one added line of a new hunk at the end of the file", () => {
  const { dir, git, apply, lines } = repo();
  writeFileSync(join(dir, "f"), `${[...lines, "tail 1", "tail 2", "tail 3"].join("\n")}\n`);
  const unstaged = parts(git("diff", "--no-color", "--", "f"));
  apply(linesPatch(unstaged.head, unstaged.hunks, ["+14"]), "--cached");
  assert.equal(git("show", ":f"), `${[...lines, "tail 2"].join("\n")}\n`);
});

import { wheelSide } from "../shared/scm-core.js";
import fs from "node:fs";

test("wheelSide: left of the divider is the left side, the rest the right side", () => {
  assert.equal(wheelSide(100, 1000, 0.5), "left");
  assert.equal(wheelSide(600, 1000, 0.5), "right");
  assert.equal(wheelSide(undefined, 1000, 0.5), "right");
});

// Regression: an on_scroll_wheel on a side pane (a row of the virtual list) left the whole side by side diff blank in the Herdr app.
test("split diff: the wheel handler is on the diff body, not on the per-row side panes", () => {
  const source = fs.readFileSync(new URL("../mods/herdr-vscode-changes/diff.js", import.meta.url), "utf8");
  const pane = source.slice(source.indexOf("  sidePane("), source.indexOf("  scrollSide("));
  assert.ok(!pane.includes("on_scroll_wheel"), "sidePane must not register on_scroll_wheel");
  assert.match(source, /id\("d-body"\)[\s\S]{0,600}on_scroll_wheel/);
});
