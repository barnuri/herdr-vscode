import test from "node:test";
import assert from "node:assert/strict";
import {
  parseConflicts, hasConflicts, resolution, resolveConflict, resolveAll, conflictIndexAt, conflictIndexAtLine,
  stepConflict, conflictForOffset, lineOfOffset, CURRENT, INCOMING, BOTH,
} from "../shared/conflict-core.js";

const TWO = [
  "top",
  "<<<<<<< HEAD",
  "ours 1",
  "=======",
  "theirs 1",
  ">>>>>>> feature",
  "middle",
  "<<<<<<< HEAD",
  "ours 2a",
  "ours 2b",
  "=======",
  "theirs 2",
  ">>>>>>> feature",
  "bottom",
  "",
].join("\n");

const DIFF3 = [
  "<<<<<<< ours",
  "a",
  "||||||| base",
  "o",
  "=======",
  "b",
  ">>>>>>> theirs",
  "",
].join("\n");

test("parses two blocks with headers, lines and contents", () => {
  const conflicts = parseConflicts(TWO);
  assert.equal(conflicts.length, 2);
  const [first, second] = conflicts;
  assert.equal(first.startLine, 2);
  assert.equal(first.splitterLine, 4);
  assert.equal(first.endLine, 6);
  assert.equal(first.current.header, "HEAD");
  assert.equal(first.incoming.header, "feature");
  assert.equal(first.current.content, "ours 1\n");
  assert.equal(first.incoming.content, "theirs 1\n");
  assert.deepEqual(first.base, []);
  assert.equal(TWO.slice(first.start, first.end), "<<<<<<< HEAD\nours 1\n=======\ntheirs 1\n>>>>>>> feature\n");
  assert.equal(second.current.content, "ours 2a\nours 2b\n");
  assert.equal(second.startLine, 8);
  assert.equal(second.endLine, 13);
});

test("diff3 base sections are parsed and left out of every choice", () => {
  const [conflict] = parseConflicts(DIFF3);
  assert.equal(conflict.base.length, 1);
  assert.equal(conflict.base[0].header, "base");
  assert.equal(conflict.base[0].content, "o\n");
  assert.equal(conflict.current.content, "a\n");
  assert.equal(resolveConflict(DIFF3, conflict, CURRENT), "a\n");
  assert.equal(resolveConflict(DIFF3, conflict, INCOMING), "b\n");
  assert.equal(resolveConflict(DIFF3, conflict, BOTH), "a\nb\n");
});

test("accept current, incoming and both on one block keeps the rest", () => {
  const conflicts = parseConflicts(TWO);
  assert.equal(resolveConflict(TWO, conflicts[1], INCOMING), TWO.replace("<<<<<<< HEAD\nours 2a\nours 2b\n=======\ntheirs 2\n>>>>>>> feature\n", "theirs 2\n"));
  const both = resolveConflict(TWO, conflicts[0], BOTH);
  assert.ok(both.startsWith("top\nours 1\ntheirs 1\nmiddle\n"));
  assert.equal(parseConflicts(both).length, 1);
});

test("accept all", () => {
  assert.deepEqual(resolveAll(TWO, CURRENT), { text: "top\nours 1\nmiddle\nours 2a\nours 2b\nbottom\n", count: 2 });
  assert.deepEqual(resolveAll(TWO, INCOMING), { text: "top\ntheirs 1\nmiddle\ntheirs 2\nbottom\n", count: 2 });
  assert.deepEqual(resolveAll("plain\n", BOTH), { text: "plain\n", count: 0 });
});

test("CRLF line endings are kept", () => {
  const text = "x\r\n<<<<<<< HEAD\r\nours\r\n=======\r\ntheirs\r\n>>>>>>> b\r\ny\r\n";
  const [conflict] = parseConflicts(text);
  assert.ok(conflict);
  assert.equal(resolveConflict(text, conflict, INCOMING), "x\r\ntheirs\r\ny\r\n");
});

test("a block at the end of a file without a final line break", () => {
  const text = "<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> b";
  const [conflict] = parseConflicts(text);
  assert.equal(conflict.end, text.length);
  assert.equal(resolution(text, conflict, CURRENT), "ours");
  assert.equal(resolveConflict(text, conflict, BOTH), "ours\ntheirs");
});

test("empty sides resolve to nothing", () => {
  const text = "<<<<<<< HEAD\n=======\nnew\n>>>>>>> b\n";
  const [conflict] = parseConflicts(text);
  assert.equal(resolveConflict(text, conflict, CURRENT), "");
  assert.equal(resolveConflict(text, conflict, INCOMING), "new\n");
});

test("incomplete or broken blocks are skipped like VS Code", () => {
  assert.equal(parseConflicts("<<<<<<< a\nx\n>>>>>>> b\n").length, 0, "no splitter");
  assert.equal(parseConflicts("<<<<<<< a\nx\n=======\ny\n").length, 0, "no end");
  assert.equal(parseConflicts("=======\n>>>>>>> b\n").length, 0, "no start");
  assert.equal(parseConflicts("<<<<<<< a\nx\n======= not\ny\n>>>>>>> b\n").length, 0, "splitter must be exact");
  // A start marker inside an open block stops the scan; blocks before it stay.
  const nested = `${TWO}<<<<<<< a\n<<<<<<< b\n=======\n>>>>>>> c\n`;
  assert.equal(parseConflicts(nested).length, 2);
  assert.equal(hasConflicts("no markers"), false);
  assert.equal(hasConflicts(TWO), true);
  assert.throws(() => resolution(TWO, parseConflicts(TWO)[0], "nope"));
});

test("block at an offset or line", () => {
  const conflicts = parseConflicts(TWO);
  assert.equal(conflictIndexAt(conflicts, 0), -1);
  assert.equal(conflictIndexAt(conflicts, conflicts[0].start), 0);
  assert.equal(conflictIndexAt(conflicts, conflicts[0].end - 1), 0);
  assert.equal(conflictIndexAt(conflicts, conflicts[0].end), -1);
  assert.equal(conflictIndexAtLine(conflicts, 6), 0);
  assert.equal(conflictIndexAtLine(conflicts, 7), -1);
  assert.equal(conflictIndexAtLine(conflicts, 9), 1);
  assert.equal(conflictForOffset(conflicts, 0), 0);
  assert.equal(conflictForOffset(conflicts, conflicts[0].end), 1);
  assert.equal(conflictForOffset(conflicts, TWO.length), 1);
  assert.equal(conflictForOffset([], 0), -1);
});

test("next and previous wrap around", () => {
  const conflicts = parseConflicts(TWO);
  assert.equal(stepConflict(conflicts, 0), 0);
  assert.equal(stepConflict(conflicts, conflicts[0].start), 1, "inside the first block, next is the second");
  assert.equal(stepConflict(conflicts, conflicts[1].start), 0, "wraps to the first");
  assert.equal(stepConflict(conflicts, conflicts[1].start, { backward: true }), 0);
  assert.equal(stepConflict(conflicts, conflicts[0].start, { backward: true }), 1, "wraps to the last");
  assert.equal(stepConflict(conflicts, 1, { lines: true }), 0);
  assert.equal(stepConflict(conflicts, 2, { lines: true }), 1);
  assert.equal(stepConflict(conflicts, 8, { lines: true, backward: true }), 0);
  assert.equal(stepConflict([], 0), -1);
});

test("line of an offset", () => {
  assert.equal(lineOfOffset("a\nb\nc", 0), 1);
  assert.equal(lineOfOffset("a\nb\nc", 2), 2);
  assert.equal(lineOfOffset("a\nb\nc", 4), 3);
  const conflicts = parseConflicts(TWO);
  assert.equal(lineOfOffset(TWO, conflicts[1].start), conflicts[1].startLine);
});
