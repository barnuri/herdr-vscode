import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeSelections,
  applyMultiSelectionEdit,
  occurrenceRanges,
  boxSelectionRanges,
  bracketPairAt,
  bracketDecorationDescriptors,
  occurrenceDecorationDescriptors,
  unicodeDecorationDescriptors,
  indentGuideDescriptors,
  stickyScrollContext,
  minimapModel,
  applyOvertype,
  parseSnippet,
  expandSnippet,
  parseEmmetAbbreviation,
  expandEmmetAbbreviation,
  whitespaceMarkDescriptors,
  rulerGuideLocations,
} from "../shared/editor-capabilities-core.js";

const range = (start, end = start) => ({ start, end });
const selection = (anchor, active = anchor) => ({ anchor, active });

test("normalizes and applies overlapping multi selections in UTF-16 order", () => {
  assert.deepEqual(normalizeSelections([selection(8, 6), range(-2, 2), selection(2), selection(20)], 10), [
    selection(0, 2),
    selection(8, 6),
    selection(10),
  ]);
  const edited = applyMultiSelectionEdit("abc xyz", [selection(7), selection(0, 3), selection(1)], "Q");
  assert.equal(edited.text, "Q xyzQ");
  assert.deepEqual(edited.selections, [selection(1), selection(6)]);
});

test("finds overlapping occurrences with word and case options", () => {
  assert.deepEqual(occurrenceRanges("aaa", "aa"), [range(0, 2)]);
  assert.deepEqual(occurrenceRanges("cat Cat scatter", "cat", { caseSensitive: false, wholeWord: true }), [range(0, 3), range(4, 7)]);
  assert.deepEqual(occurrenceRanges("😀😀😀", "😀"), [range(0, 2), range(2, 4), range(4, 6)]);
  assert.deepEqual(occurrenceRanges("x", ""), []);
});

test("box selections clamp each line and retain UTF-16 columns with CRLF", () => {
  assert.deepEqual(boxSelectionRanges("abcd\r\nef\r\n😀x", { line: 0, column: 2 }, { line: 2, column: 4 }), [range(2, 4), range(8, 8), range(12, 13)]);
  assert.deepEqual(boxSelectionRanges("a\nlong\nxy", { line: 2, column: 9 }, { line: 0, column: 1 }), [range(1, 1), range(3, 6), range(8, 9)]);
});

test("matches nested and adjacent brackets without matching unrelated closers", () => {
  const text = "a([😀]) b]";
  assert.deepEqual(bracketPairAt(text, 1), { open: 1, close: 6, depth: 0, inner: range(2, 6), outer: range(1, 7) });
  assert.deepEqual(bracketPairAt(text, 6), { open: 1, close: 6, depth: 0, inner: range(2, 6), outer: range(1, 7) });
  assert.equal(bracketPairAt(text, 9), null);
  assert.deepEqual(bracketDecorationDescriptors("([{}])"), [
    { kind: "bracket-pair", range: range(0, 1), depth: 0 },
    { kind: "bracket-pair", range: range(1, 2), depth: 1 },
    { kind: "bracket-pair", range: range(2, 3), depth: 2 },
    { kind: "bracket-pair", range: range(3, 4), depth: 2 },
    { kind: "bracket-pair", range: range(4, 5), depth: 1 },
    { kind: "bracket-pair", range: range(5, 6), depth: 0 },
  ]);
});

test("builds occurrence and Unicode decoration descriptors", () => {
  assert.deepEqual(occurrenceDecorationDescriptors("one one", "one", { activeRange: range(4, 7) }), [
    { kind: "occurrence", range: range(0, 3), active: false },
    { kind: "occurrence", range: range(4, 7), active: true },
  ]);
  assert.deepEqual(unicodeDecorationDescriptors("aé\u0000😀"), [
    { kind: "unicode", range: range(1, 2), codePoint: 233, value: "é" },
    { kind: "unicode", range: range(2, 3), codePoint: 0, value: "\u0000" },
    { kind: "unicode", range: range(3, 5), codePoint: 0x1f600, value: "😀" },
  ]);
});

test("creates indent guides for tabs and spaces", () => {
  assert.deepEqual(indentGuideDescriptors("\t  x\n        y\nz", 4), [
    { kind: "indent-guide", line: 0, start: 0, column: 4, depth: 1 },
    { kind: "indent-guide", line: 1, start: 5, column: 4, depth: 1 },
    { kind: "indent-guide", line: 1, start: 5, column: 8, depth: 2 },
  ]);
});

test("derives sticky context and a bounded minimap model", () => {
  assert.deepEqual(stickyScrollContext("class A {\r\n  method() {\r\n  }\r\n}\r\n", range(0, 24), 2), [
    { line: 0, range: range(0, 10), text: "class A {" },
    { line: 1, range: range(11, 24), text: "  method() {" },
  ]);
  assert.deepEqual(minimapModel("abc\n x \n\n", { width: 40, height: 5, lineHeight: 2 }), {
    width: 40,
    height: 5,
    lineHeight: 2,
    totalLines: 4,
    visibleLines: 2,
    rows: [{ line: 0, density: 1 }, { line: 1, density: 1 / 3 }],
  });
});

test("overtype replaces only the current line and honors selections", () => {
  assert.deepEqual(applyOvertype("abcdef\r\ngh", range(2), "XYZ"), { text: "abXYZf\r\ngh", start: 5, end: 5 });
  assert.deepEqual(applyOvertype("abc", range(1), "1234"), { text: "a1234", start: 5, end: 5 });
  assert.deepEqual(applyOvertype("abc", range(0, 2), "x"), { text: "xc", start: 1, end: 1 });
});

test("parses, expands, and orders snippet tabstops", () => {
  assert.deepEqual(parseSnippet("for ($1) { ${2:item} } $0"), [
    { type: "text", value: "for (" },
    { type: "tabstop", index: 1, value: "" },
    { type: "text", value: ") { " },
    { type: "tabstop", index: 2, value: "item" },
    { type: "text", value: " } " },
    { type: "tabstop", index: 0, value: "" },
  ]);
  assert.deepEqual(expandSnippet("hi ${2:there} $1 $0", { 2: "😀" }), {
    text: "hi 😀  ",
    tabstops: [
      { index: 1, start: 6, end: 6, text: "" },
      { index: 2, start: 3, end: 5, text: "😀" },
      { index: 0, start: 7, end: 7, text: "" },
    ],
  });
});

test("parses and expands a small Emmet subset", () => {
  assert.deepEqual(parseEmmetAbbreviation("button#save.primary.wide{Save}"), {
    tag: "button", id: "save", classes: ["primary", "wide"], text: "Save", repeat: 1,
  });
  assert.deepEqual(expandEmmetAbbreviation("li.item*2").tabstops.map(({ index, start }) => ({ index, start })), [
    { index: 1, start: 17 },
    { index: 1, start: 39 },
  ]);
  assert.throws(() => parseEmmetAbbreviation("ul>li"), /Invalid Emmet abbreviation/);
});

test("marks spaces, tabs, CRLF, and rulers without double-counting", () => {
  assert.deepEqual(whitespaceMarkDescriptors(" \t\r\n", { spaces: "S", tabs: "T", lineEnd: "E" }), [
    { kind: "whitespace", type: "space", mark: "S", range: range(0, 1) },
    { kind: "whitespace", type: "tab", mark: "T", range: range(1, 2) },
    { kind: "whitespace", type: "line-end", mark: "E", range: range(2, 4) },
  ]);
  assert.deepEqual(whitespaceMarkDescriptors(" ", { enabled: false }), []);
  assert.deepEqual(rulerGuideLocations({ width: 7.5, tabSize: 4, rulers: [0, 2, 81, 4.8] }), [
    { column: 2, x: 15, tabSize: 4 },
    { column: 81, x: 607.5, tabSize: 4 },
    { column: 4, x: 30, tabSize: 4 },
  ]);
});
