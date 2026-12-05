import { test } from "node:test";
import assert from "node:assert/strict";
import { logicalLines, findMatches, findPattern, readAllRows, stepIndex, selectMatchCommand, ROWS_PER_READ } from "../shared/terminal-find-core.js";

const row = (text, wrapped = false, width = text.length) => {
  const cells = [...text].map((ch) => ({ text: ch, wide: /[\u4e00-\u9fff]/.test(ch) }));
  while (cells.reduce((n, cell) => n + (cell.wide ? 2 : 1), 0) < width) {
    cells.push({ text: "", wide: false });
  }
  return { cells, wrapped };
};

test("a match inside one row maps to its cells", () => {
  const [match] = findMatches([row("hello world", false, 20)], "world");
  assert.deepEqual(match, { start: { row: 0, col: 6 }, end: { row: 0, col: 10 } });
});

test("a match across a soft wrap spans both rows", () => {
  const rows = [row("abc fo", true), row("o bar", false, 10)];
  const [match] = findMatches(rows, "foo");
  assert.deepEqual(match, { start: { row: 0, col: 4 }, end: { row: 1, col: 0 } });
});

test("a hard line break does not join rows", () => {
  assert.deepEqual(findMatches([row("abc fo", false), row("o bar", false)], "foo"), []);
});

test("columns count a wide character as two cells", () => {
  const [match] = findMatches([row("a世界b", false, 10)], "b");
  assert.deepEqual(match.start, { row: 0, col: 5 });
  const [wide] = findMatches([row("a世界b", false, 10)], "世");
  assert.deepEqual(wide, { start: { row: 0, col: 1 }, end: { row: 0, col: 2 } });
});

test("a match ending on a wide character ends on its second column", () => {
  const [match] = findMatches([row("x世界", false, 10)], "世界");
  assert.deepEqual(match, { start: { row: 0, col: 1 }, end: { row: 0, col: 4 } });
});

test("wide characters across a wrap keep row numbers", () => {
  const rows = [row("世界", true, 5), row("ab", false, 5)];
  // Row 0 holds 4 columns of text and one empty cell, which joins as a space.
  const [match] = findMatches(rows, "界 a", {}, 10);
  assert.deepEqual(match, { start: { row: 10, col: 2 }, end: { row: 11, col: 0 } });
});

test("trailing empty cells of an unwrapped row are not text", () => {
  const [line] = logicalLines([row("ab", false, 8)]);
  assert.equal(line.text, "ab");
});

test("options: case, whole word, regex, invalid regex", () => {
  const rows = [row("Foo foobar foo", false, 20)];
  assert.equal(findMatches(rows, "foo").length, 3);
  assert.equal(findMatches(rows, "foo", { caseSensitive: true }).length, 2);
  assert.equal(findMatches(rows, "foo", { wholeWord: true }).length, 2);
  assert.equal(findMatches(rows, "fo+b", { regex: true }).length, 1);
  assert.equal(findPattern("(", { regex: true }), null);
  assert.deepEqual(findMatches(rows, "a.c"), []);
  assert.deepEqual(findMatches(rows, ""), []);
});

test("readAllRows reads in batches of 128 and offsets the first row", () => {
  const total = 300;
  const calls = [];
  const read = (from, count) => {
    calls.push([from, count]);
    return { total, rows: Array.from({ length: Math.min(count, total - from) }, (_, i) => row(`r${from + i}`)) };
  };
  const all = readAllRows(read, 200);
  assert.equal(all.firstRow, 100);
  assert.equal(all.rows.length, 200);
  assert.ok(calls.slice(1).every(([, count]) => count <= ROWS_PER_READ));
  const [match] = findMatches(all.rows, "r150", {}, all.firstRow);
  assert.equal(match.start.row, 150);
  assert.equal(readAllRows(() => null), null);
});

test("stepIndex wraps both ways", () => {
  assert.equal(stepIndex(0, -1, 1), -1);
  assert.equal(stepIndex(3, -1, 1), 0);
  assert.equal(stepIndex(3, -1, -1), 2);
  assert.equal(stepIndex(3, 2, 1), 0);
  assert.equal(stepIndex(3, 0, -1), 2);
});

test("selectMatchCommand selects the cells of the match", () => {
  const match = { start: { row: 1, col: 2 }, end: { row: 2, col: 0 } };
  assert.deepEqual(selectMatchCommand("t1", match), { name: "terminal.select", args: { terminal: "t1", at: match.start, to: match.end, mode: "cell" } });
});
