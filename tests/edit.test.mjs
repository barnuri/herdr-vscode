import test from "node:test";
import assert from "node:assert/strict";
import {
  toggleLineComment, toggleBlockComment, moveLines, copyLines, deleteLines, joinLines, indentLines, transformCase, sortLines,
  expandRange, expandSelection, shrinkSelection, diffSpan, autoCloseEdit, commentTokensFor, formatterFor, formatResult, FORMAT_MISSING,
  trackEditorChanges,
  expandLineSelection, insertLine, deleteDuplicateLines, reverseLines, transposeCharacters, deleteAllSide, duplicateSelection,
  transformWords, trimTrailingWhitespace,
} from "../shared/edit-core.js";

test("programmatic edits suppress synchronous and deferred changes and rebase subsequent typing", () => {
  const changes = trackEditorChanges("disk");
  assert.equal(changes.apply(() => {
    assert.equal(changes.consume("disk("), null);
    return "disk(";
  }), "disk(");
  assert.equal(changes.consume("disk("), null);
  assert.equal(changes.consume("disk(x"), "disk(");
  assert.equal(changes.apply(() => "draft{"), "draft{");
  assert.equal(changes.consume("draft{"), null);
  assert.equal(changes.consume("draft{y"), "draft{");
});

const at = (start, end = start) => ({ start, end });
// Applies an edit the way the editor does: replace the diff span, so the result must equal the full text.
const viaSpan = (before, edit) => {
  const span = diffSpan(before, edit.text);
  return before.slice(0, span.start) + span.insert + before.slice(span.end);
};

test("autoCloseEdit adds a matching closer and puts the cursor inside", () => {
  assert.deepEqual(autoCloseEdit("call", "call("), { text: "call()", start: 5, end: 5 });
  assert.equal(autoCloseEdit("call(", "call()"), null);
  assert.equal(autoCloseEdit("let x =", "let x = 42"), null);
});

test("comment tokens and formatters by extension", () => {
  assert.equal(commentTokensFor("src/a.ts").line, "//");
  assert.equal(commentTokensFor("a.py").line, "#");
  assert.equal(commentTokensFor("q.sql").line, "--");
  assert.deepEqual(commentTokensFor("s.css").block, ["/*", "*/"]);
  assert.equal(commentTokensFor("s.css").line, null);
  assert.equal(commentTokensFor("Dockerfile").line, "#");
  assert.equal(commentTokensFor("data.json").line, null);
  assert.equal(formatterFor("a/b.tsx").name, "prettier");
  assert.equal(formatterFor("x.py").name, "ruff or black");
  assert.equal(formatterFor("main.go").name, "gofmt");
  assert.equal(formatterFor("lib.rs").name, "rustfmt");
  assert.equal(formatterFor("notes.txt"), null);
});

test("toggle line comment adds at the common indent and removes again", () => {
  const text = "  a\n    b\n\n  c";
  const on = toggleLineComment(text, at(2, text.length), "//");
  assert.equal(on.text, "  // a\n  //   b\n\n  // c");
  assert.equal(on.start, 5);
  const off = toggleLineComment(on.text, at(0, on.text.length), "//");
  assert.equal(off.text, text);
  assert.equal(viaSpan(text, on), on.text);
});

test("toggle line comment keeps CRLF and tabs, comments when only some lines are", () => {
  const text = "\tx = 1\r\n\t# y\r\n";
  const result = toggleLineComment(text, at(0, text.length - 1), "#");
  assert.equal(result.text, "\t# x = 1\r\n\t# # y\r\n");
  assert.equal(toggleLineComment(result.text, at(0, result.text.length - 1), "#").text, text);
});

test("toggle line comment moves the cursor with the text", () => {
  const result = toggleLineComment("foo()", at(3), "//");
  assert.equal(result.text, "// foo()");
  assert.equal(result.start, 6);
  const back = toggleLineComment(result.text, at(1), "//");
  assert.equal(back.text, "foo()");
  assert.equal(back.start, 0);
});

test("toggle block comment wraps and unwraps the selection", () => {
  const on = toggleBlockComment("a bc d", at(2, 4), ["/*", "*/"]);
  assert.equal(on.text, "a /* bc */ d");
  assert.deepEqual([on.start, on.end], [5, 7]);
  const off = toggleBlockComment(on.text, at(2, 10), ["/*", "*/"]);
  assert.equal(off.text, "a bc d");
  assert.deepEqual([off.start, off.end], [2, 4]);
  const empty = toggleBlockComment("x", at(1), ["<!--", "-->"]);
  assert.equal(empty.text, "x<!--  -->");
  assert.equal(empty.start, 6);
});

test("move lines up and down with the selection", () => {
  const text = "a\nb\nc\n";
  const down = moveLines(text, at(0), 1);
  assert.equal(down.text, "b\na\nc\n");
  assert.equal(down.start, 2);
  const up = moveLines(text, at(4, 5), -1);
  assert.equal(up.text, "a\nc\nb\n");
  assert.deepEqual([up.start, up.end], [2, 3]);
  assert.equal(moveLines(text, at(4), 1).text, text, "last real line stays above the final newline");
  assert.equal(moveLines(text, at(0), -1).text, text);
  const block = moveLines(text, at(0, 3), 1);
  assert.equal(block.text, "c\na\nb\n");
});

test("move lines keeps CRLF line endings", () => {
  assert.equal(moveLines("a\r\nb\r\n", at(0), 1).text, "b\r\na\r\n");
});

test("copy lines puts the selection on the copy", () => {
  const down = copyLines("a\nb", at(1), 1);
  assert.equal(down.text, "a\na\nb");
  assert.equal(down.start, 3);
  const up = copyLines("a\nb", at(3), -1);
  assert.equal(up.text, "a\nb\nb");
  assert.equal(up.start, 3);
});

test("delete lines keeps the final newline", () => {
  assert.deepEqual(deleteLines("a\nb\nc", at(2)), { text: "a\nc", start: 2, end: 2 });
  assert.equal(deleteLines("a\nb\n", at(4)).text, "a\n");
  assert.equal(deleteLines("a\nb\n", at(2)).text, "a\n");
  assert.equal(deleteLines("x\n", at(0)).text, "");
  assert.equal(deleteLines("a\nb\nc", at(0, 4)).text, "c");
});

test("join lines trims and joins with one space", () => {
  const result = joinLines("foo  \n   bar\nbaz", at(1));
  assert.equal(result.text, "foo bar\nbaz");
  assert.equal(result.start, 4);
  assert.equal(joinLines("a\r\nb\r\nc\r\n", at(0, 7)).text, "a b c\r\n");
  assert.equal(joinLines("a\n", at(0)).text, "a\n", "nothing to join before the final newline");
  assert.equal(joinLines("a\n\nb", at(0)).text, "a\nb");
});

test("indent and outdent selected lines, with tabs and spaces", () => {
  const text = "a\n  b\n";
  const right = indentLines(text, at(0, 5), "  ", 1);
  assert.equal(right.text, "  a\n    b\n");
  assert.deepEqual([right.start, right.end], [2, 9]);
  const left = indentLines(right.text, at(0, 9), "  ", -1);
  assert.equal(left.text, text);
  assert.equal(indentLines("\t\tx", at(0), "    ", -1).text, "\tx");
  assert.equal(indentLines("   x", at(3), "    ", -1).text, "x");
  assert.equal(indentLines("x\r\n", at(0), "\t", 1).text, "\tx\r\n");
  assert.equal(indentLines("a\nb", at(0, 2), "  ", 1).text, "  a\nb", "a selection ending at a line start leaves that line out");
});

test("transform case and title case", () => {
  assert.equal(transformCase("say hello", at(4, 9), "upper").text, "say HELLO");
  assert.equal(transformCase("ABC", at(0, 3), "lower").text, "abc");
  assert.equal(transformCase("don't stop (now)", at(0, 16), "title").text, "Don't Stop (Now)");
  const sharp = transformCase("ß", at(0, 1), "upper");
  assert.deepEqual(sharp, { text: "SS", start: 0, end: 2 });
  assert.equal(transformCase("abc", at(1), "upper").text, "abc");
});

test("sort lines ascending and descending", () => {
  assert.equal(sortLines("c\na\nB\n", at(0, 5)).text, "B\na\nc\n");
  assert.equal(sortLines("c\na\nB\n", at(0, 5), true).text, "c\na\nB\n");
  assert.equal(sortLines("b\r\na\r\n", at(0, 4)).text, "a\r\nb\r\n");
  assert.equal(sortLines("b\na", at(0)).text, "b\na", "one line: nothing to sort");
});

test("expand selection: word, brackets, line, whole text; shrink walks back", () => {
  const text = "x\nfoo(bar, baz)\ny";
  const cursor = at(7);
  let step = expandSelection(text, cursor);
  assert.deepEqual(step.range, { start: 6, end: 9 });
  step = expandSelection(text, step.range, step.state);
  assert.deepEqual(step.range, { start: 6, end: 14 });
  step = expandSelection(text, step.range, step.state);
  assert.deepEqual(step.range, { start: 2, end: 15 });
  step = expandSelection(text, step.range, step.state);
  assert.deepEqual(step.range, { start: 2, end: 16 });
  step = expandSelection(text, step.range, step.state);
  assert.deepEqual(step.range, { start: 0, end: text.length });
  assert.equal(expandRange(text, step.range), null);
  step = shrinkSelection(text, step.range, step.state);
  assert.deepEqual(step.range, { start: 2, end: 16 });
  step = shrinkSelection(text, step.range, step.state);
  step = shrinkSelection(text, step.range, step.state);
  step = shrinkSelection(text, step.range, step.state);
  step = shrinkSelection(text, step.range, step.state);
  assert.deepEqual(step.range, cursor);
  assert.deepEqual(shrinkSelection(text, at(1), step.state).range, at(1), "a moved selection does not shrink");
});

test("expand selection counts UTF-16 units and skips the CR", () => {
  const text = "😀 héllo\r\nx";
  assert.deepEqual(expandRange(text, at(5)), { start: 3, end: 8 });
  assert.deepEqual(expandRange(text, { start: 3, end: 8 }), { start: 0, end: 8 });
});

test("diff span is one minimal replace and keeps surrogate pairs whole", () => {
  assert.deepEqual(diffSpan("abcdef", "abXdef"), { start: 2, end: 3, insert: "X" });
  assert.deepEqual(diffSpan("abc", "abc"), { start: 3, end: 3, insert: "" });
  const span = diffSpan("a😀b", "a😁b");
  assert.deepEqual(span, { start: 1, end: 3, insert: "😁" });
  const before = "a\r\nb\r\nc";
  const edit = moveLines(before, at(0), 1);
  assert.equal(viaSpan(before, edit), edit.text);
});

test("formatter results", () => {
  assert.deepEqual(formatResult({ code: 0, stdout: "x\n", stderr: "" }, "x", "gofmt"), { status: "ok", text: "x\n" });
  assert.deepEqual(formatResult({ code: FORMAT_MISSING, stdout: "", stderr: "" }, "x", "gofmt"), { status: "missing" });
  assert.equal(formatResult({ code: 2, stdout: "", stderr: "bad syntax\n" }, "x", "gofmt").error, "bad syntax");
  assert.equal(formatResult({ code: 0, stdout: "", stderr: "" }, "x", "gofmt").status, "error", "empty output for a non-empty file is an error");
  assert.equal(formatResult({ code: 0, stdout: "", stderr: "" }, "", "gofmt").status, "ok");
  assert.equal(formatResult(null, "x", "gofmt").status, "error");
});

test("expandLineSelection selects whole lines and adds the next line when repeated", () => {
  assert.deepEqual(expandLineSelection("one\ntwo\nthree", at(1)), { text: "one\ntwo\nthree", start: 0, end: 4 });
  assert.deepEqual(expandLineSelection("one\ntwo\nthree", at(0, 4)), { text: "one\ntwo\nthree", start: 0, end: 8 });
});

test("insertLine adds a line below or above that keeps the indent and holds the cursor", () => {
  const below = insertLine("  a\nb", at(1), 1);
  assert.deepEqual(below, { text: "  a\n  \nb", start: 6, end: 6 });
  const above = insertLine("  a\nb", at(4), -1);
  assert.deepEqual(above, { text: "  a\n\nb", start: 4, end: 4 });
});

test("deleteDuplicateLines keeps the first copy of each line in the selection, or in the file", () => {
  assert.deepEqual(deleteDuplicateLines("a\nb\na\nc\nb", at(0, 9)), { text: "a\nb\nc", start: 0, end: 0 });
  assert.deepEqual(deleteDuplicateLines("a\na", at(0)), { text: "a", start: 0, end: 0 });
  assert.deepEqual(deleteDuplicateLines("a\nb", at(0)), { text: "a\nb", start: 0, end: 0 });
});

test("reverseLines reverses the selected lines only", () => {
  assert.equal(reverseLines("1\n2\n3\n4", at(0, 5)).text, "3\n2\n1\n4");
  assert.equal(reverseLines("1\n2\n3", at(0)).text, "1\n2\n3");
});

test("transposeCharacters swaps around the cursor, or the last two at the line end", () => {
  assert.deepEqual(transposeCharacters("abcd", at(2)), { text: "acbd", start: 3, end: 3 });
  assert.deepEqual(transposeCharacters("abcd", at(4)), { text: "abdc", start: 4, end: 4 });
  assert.deepEqual(transposeCharacters("abcd", at(0)), { text: "abcd", start: 0, end: 0 });
});

test("transposeCharacters swaps a surrogate pair whole and never splits it", () => {
  assert.deepEqual(transposeCharacters("😀", at(2)), { text: "😀", start: 2, end: 2 }, "one character: nothing to swap");
  assert.deepEqual(transposeCharacters("ab😀", at(4)), { text: "a😀b", start: 4, end: 4 }, "the two code points at the line end");
  const { text } = transposeCharacters("a😀", at(1));
  assert.equal(text, "😀a");
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text), "no lone surrogate");
});

test("deleteAllSide removes to the line start or end, and joins lines at the edge", () => {
  assert.deepEqual(deleteAllSide("hello world", at(5), -1), { text: " world", start: 0, end: 0 });
  assert.deepEqual(deleteAllSide("hello world", at(5), 1), { text: "hello", start: 5, end: 5 });
  assert.deepEqual(deleteAllSide("a\nb", at(1), 1), { text: "ab", start: 1, end: 1 });
  assert.deepEqual(deleteAllSide("hello world", { start: 2, end: 5 }, -1), { text: "he world", start: 2, end: 2 });
});

test("deleteAllSide joining the line above drops the whole break, the CR too in a CRLF file", () => {
  assert.deepEqual(deleteAllSide("a\r\nb", at(3), -1), { text: "ab", start: 1, end: 1 });
  assert.deepEqual(deleteAllSide("a\r\n", at(3), -1), { text: "a", start: 1, end: 1 });
  assert.deepEqual(deleteAllSide("a\nb", at(2), -1), { text: "ab", start: 1, end: 1 }, "an LF file still joins");
});

test("duplicateSelection copies the selection after itself and selects the copy", () => {
  assert.deepEqual(duplicateSelection("abc", { start: 0, end: 1 }), { text: "aabc", start: 1, end: 2 });
  assert.equal(duplicateSelection("x\ny", at(0)).text, "x\nx\ny");
});

test("transformWords rewrites the word or selection as snake, kebab and camel case", () => {
  assert.equal(transformWords("helloWorld", at(3), "snake").text, "hello_world");
  assert.equal(transformWords("helloWorld", at(3), "kebab").text, "hello-world");
  assert.equal(transformWords("hello_world", at(3), "camel").text, "helloWorld");
  assert.equal(transformWords("HTTPServer", { start: 0, end: 10 }, "snake").text, "http_server");
  assert.equal(transformWords("a b", at(1), "camel").text, "a b");
});

test("trimTrailingWhitespace removes spaces and tabs at each line end and keeps CRLF", () => {
  assert.equal(trimTrailingWhitespace("a  \nb\t\n  c \r\n", at(0)).text, "a\nb\n  c\r\n");
  assert.deepEqual(trimTrailingWhitespace("a\nb", at(1)), { text: "a\nb", start: 1, end: 1 });
});

test("editor.defaultFormatter and files.associations pick the formatter and comment language", () => {
  assert.equal(formatterFor("a.py").name, "ruff or black");
  assert.equal(formatterFor("a.py", { defaultFormatter: "prettier" }).name, "prettier");
  assert.equal(formatterFor("a.py", { defaultFormatter: "auto" }).name, "ruff or black");
  assert.equal(formatterFor("site/page.tpl", { associations: { "*.tpl": "md" } }).name, "prettier");
  assert.equal(formatterFor("a/b.tpl", { associations: { "a/*.tpl": "go" } }).name, "gofmt");
  assert.equal(formatterFor("b/b.tpl", { associations: { "a/*.tpl": "go" } }), null);
  assert.equal(formatterFor("x.tpl", { associations: { "*.tpl": "py", "x.tpl": "go" } }).name, "ruff or black");
  assert.equal(commentTokensFor("x.tpl").line, null);
  assert.equal(commentTokensFor("x.tpl", { associations: { "*.tpl": "py" } }).line, "#");
  assert.equal(commentTokensFor("Dockerfile").line, "#");
});
