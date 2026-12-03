import test from "node:test";
import assert from "node:assert/strict";
import { applyDefaultEol, compareArgs, compareFilesTarget, convertEol, detectEol, diffOptionArgs, eolLabel, expandCaseTemplate, lineNumbersOn, preserveCase, saveSelection, saveTransform } from "../shared/text-core.js";

test("preserve case follows VS Code's rules", () => {
  assert.equal(preserveCase("FOO", "bar"), "BAR");
  assert.equal(preserveCase("foo", "BAR"), "bar");
  assert.equal(preserveCase("Foo", "bar"), "Bar");
  assert.equal(preserveCase("fOO", "Bar"), "bar");
  assert.equal(preserveCase("Foo-Bar", "baz-qux"), "Baz-Qux");
  assert.equal(preserveCase("FOO_bar", "baz_qux"), "BAZ_qux");
  assert.equal(preserveCase("", "x"), "x");
});

test("case operators in a regex template", () => {
  const found = /(\w+) (\w+)/.exec("hello WORLD");
  assert.equal(expandCaseTemplate("\\U$1 \\L$2", found), "HELLO world");
  assert.equal(expandCaseTemplate("\\u$1-\\l$2-$$", found), "Hello-wORLD-$");
});

test("whitespace on save", () => {
  assert.equal(saveTransform("a  \nb\t\n", { trimTrailingWhitespace: true }), "a\nb\n");
  assert.equal(saveTransform("a", { insertFinalNewline: true }), "a\n");
  assert.equal(saveTransform("a\r\nb", { insertFinalNewline: true }), "a\r\nb\r\n");
  assert.equal(saveTransform("a\n\n\n", { trimFinalNewlines: true }), "a\n");
  assert.equal(saveTransform("", { insertFinalNewline: true }), "");
  assert.equal(saveTransform("a  ", {}), "a  ");
});

test("delayed save keeps the active line and maps selection across removed whitespace", () => {
  const text = "first  \r\nsecond\t\r\n\r\n";
  const options = { trimTrailingWhitespace: true, trimFinalNewlines: true };
  const next = saveTransform(text, { ...options, activeLine: 2 });
  assert.equal(next, "first\r\nsecond\t\r\n");
  assert.deepEqual(saveSelection(text, next, { start: 10, end: 16 }), { text: next, start: 8, end: 14 });
  assert.equal(saveTransform(text, options), "first\r\nsecond\r\n");
  assert.equal(saveTransform(text, { ...options, activeLine: 4 }), "first\r\nsecond\r\n\r\n");
});

test("the EOL default applies only when the buffer has no newline", () => {
  const options = { defaultEol: "\r\n", insertFinalNewline: true };
  assert.equal(saveTransform("new", options), "new\r\n");
  assert.equal(saveTransform("one\ntwo", options), "one\ntwo\n");
  assert.equal(saveTransform("one\ntwo\r\n\n", { ...options, trimFinalNewlines: true }), "one\ntwo\r\n");
  assert.equal(applyDefaultEol("one\ntwo", "one", "CRLF"), "one\r\ntwo");
  assert.equal(applyDefaultEol("one\ntwo\r\n", "one\n", "CRLF"), "one\ntwo\r\n");
});

test("line endings", () => {
  assert.equal(detectEol("a\r\nb\r\nc\n"), "\r\n");
  assert.equal(eolLabel("a\nb"), "LF");
  assert.equal(convertEol("a\nb\r\nc", "CRLF"), "a\r\nb\r\nc");
  assert.equal(convertEol("a\r\nb", "LF"), "a\nb");
});

test("diff options, compare and line numbers", () => {
  assert.deepEqual(diffOptionArgs({}), []);
  assert.deepEqual(diffOptionArgs({ ignoreAllWhitespace: true }), ["--ignore-all-space"]);
  assert.deepEqual(compareArgs("a.txt", "b.txt", { ignoreTrimWhitespace: true }), ["git", "diff", "--no-index", "--no-color", "--no-ext-diff", "--ignore-space-at-eol", "--ignore-space-change", "--", "a.txt", "b.txt"]);
  assert.equal(lineNumbersOn("relative"), true);
  assert.equal(lineNumbersOn("off"), false);
});

test("compare with selected builds the two-file diff target (ED-30)", () => {
  assert.deepEqual(compareFilesTarget("/r/a.js", "/r", "b.js"), { scope: "files", left: "/r/a.js", root: "/r", path: "b.js" });
  assert.equal(compareFilesTarget("/r/a.js", "/r", "a.js"), null);
  assert.equal(compareFilesTarget(null, "/r", "a.js"), null);
});
