import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clipPaths, pastePlans, journalEntries, journalPush, journalTop, journalPop, undoLabel, parseTrashMoves, newPathChain,
  undoDropSteps, UNDO_JOURNAL_MAX,
} from "../shared/fileops-core.js";

test("clipPaths reads the multi-path and the older one-path clipboard", () => {
  assert.deepEqual(clipPaths({ paths: ["/r/a", "", "/r/b"] }), ["/r/a", "/r/b"]);
  assert.deepEqual(clipPaths({ path: "/r/a" }), ["/r/a"]);
  assert.deepEqual(clipPaths(null), []);
});

test("pastePlans copies many items, names copies in their own folder, and flags conflicts", () => {
  const plan = pastePlans({ paths: ["/r/a.txt", "/r/b", "/s/c"] }, "/r", ["a.txt", "b", "c"]);
  assert.deepEqual(plan.moves, [
    { from: "/r/a.txt", to: "/r/a copy.txt", conflict: false },
    { from: "/r/b", to: "/r/b copy", conflict: false },
    { from: "/s/c", to: "/r/c", conflict: true },
  ]);
  assert.equal(plan.move, false);
  assert.deepEqual(plan.conflicts.map((move) => move.to), ["/r/c"]);
});

test("pastePlans: two copies of one file in its folder get distinct names", () => {
  const plan = pastePlans({ paths: ["/r/a.txt"] }, "/r", ["a.txt", "a copy.txt"]);
  assert.deepEqual(plan.moves, [{ from: "/r/a.txt", to: "/r/a copy 2.txt", conflict: false }]);
});

test("pastePlans cut: skips what is already there, a folder into itself, and duplicate names", () => {
  const plan = pastePlans({ paths: ["/r/d", "/r/d/x", "/r/a", "/s/a", "/r/e/f"], cut: true }, "/r/e", ["f"]);
  assert.equal(plan.move, true);
  assert.deepEqual(plan.moves, [
    { from: "/r/a", to: "/r/e/a", conflict: false },
    { from: "/r/d", to: "/r/e/d", conflict: false },
  ]);
  assert.deepEqual(plan.rejected, [
    { from: "/r/e/f", reason: "already there" },
    { from: "/s/a", reason: "another pasted item is named a" },
  ]);
});

test("pastePlans with an older one-path clipboard or none", () => {
  assert.deepEqual(pastePlans({ path: "/r/a", cut: true }, "/s", []).moves, [{ from: "/r/a", to: "/s/a", conflict: false }]);
  assert.deepEqual(pastePlans(null, "/s", []), { moves: [], rejected: [], conflicts: [], move: false });
});

test("journalPush keeps the newest entries and ignores empty ones", () => {
  const entry = (/** @type {number} */ n) => ({ label: "Move", moves: [{ from: `/a${n}`, to: `/b${n}` }] });
  let journal = journalPush(null, entry(1));
  journal = journalPush(journal, { label: "Paste", moves: [] });
  assert.equal(journal.length, 1);
  for (let n = 2; n <= UNDO_JOURNAL_MAX + 3; n++) {
    journal = journalPush(journal, entry(n));
  }
  assert.equal(journal.length, UNDO_JOURNAL_MAX);
  assert.equal(journal[0].moves[0].from, "/a4");
  assert.equal(journalTop(journal)?.moves[0].from, `/a${UNDO_JOURNAL_MAX + 3}`);
  assert.equal(journalPop(journal).length, UNDO_JOURNAL_MAX - 1);
  assert.equal(journalTop([]), null);
  assert.deepEqual(journalPop(null), []);
});

test("journalEntries treats an older single drop record as a journal of one", () => {
  const record = { moves: [{ from: "/a", to: "/b" }], copy: false };
  assert.deepEqual(journalEntries(record), [record]);
  assert.deepEqual(journalEntries({ moves: [] }), []);
  assert.deepEqual(journalPush(record, { label: "Rename", moves: [{ from: "/c", to: "/d" }] }).length, 2);
});

test("undoLabel names the newest entry", () => {
  assert.equal(undoLabel({ label: "Rename", moves: [] }), "Undo Rename");
  assert.equal(undoLabel({ moves: [], copy: true }), "Undo Copy");
  assert.equal(undoLabel({ moves: [] }), "Undo Move");
  assert.equal(undoLabel(null), "Undo");
});

test("undoDropSteps reverses each journal kind", () => {
  const rename = { label: "Rename", moves: [{ from: "/r/a", to: "/r/b" }] };
  assert.deepEqual(undoDropSteps(rename), [{ cmd: "mv", args: ["-n", "/r/b", "/r/a"] }]);
  const created = { label: "New File", copy: true, moves: [{ to: "/r/new" }] };
  assert.deepEqual(undoDropSteps(created), [{ cmd: "trash", args: ["/r/new"] }]);
  const deleted = { label: "Delete", moves: [{ from: "/r/a", to: "/Users/u/.Trash/a" }] };
  assert.deepEqual(undoDropSteps(deleted), [{ cmd: "mv", args: ["-n", "/Users/u/.Trash/a", "/r/a"] }]);
});

test("parseTrashMoves pairs trash -v output with the given paths", () => {
  const stdout = [
    '# Moved "/Users/u/r/a.txt" to "/Users/u/.Trash/a.txt"',
    '# Moved "/private/var/t/b" to "/Users/u/.Trash/b 00-27-56-713"',
    '# Moved "/Users/u/r/q"uo te" to "/Users/u/.Trash/q"uo te"',
    "",
  ].join("\n");
  assert.deepEqual(parseTrashMoves(stdout, ["/Users/u/r/a.txt", "/var/t/b", "/Users/u/r/q\"uo te", "/Users/u/r/gone"]), [
    { from: "/Users/u/r/a.txt", to: "/Users/u/.Trash/a.txt" },
    { from: "/var/t/b", to: "/Users/u/.Trash/b 00-27-56-713" },
    { from: "/Users/u/r/q\"uo te", to: "/Users/u/.Trash/q\"uo te" },
  ]);
  assert.deepEqual(parseTrashMoves("", ["/a"]), []);
  assert.deepEqual(parseTrashMoves(null, ["/a"]), []);
});

test("newPathChain lists each folder a New File may create, then the file", () => {
  assert.deepEqual(newPathChain("/r", "a/b/c.ts"), ["/r/a", "/r/a/b", "/r/a/b/c.ts"]);
  assert.deepEqual(newPathChain("/r", "c.ts"), ["/r/c.ts"]);
});
