import test from "node:test";
import assert from "node:assert/strict";
import { compareArgs, compareFilesTarget, convertEol, detectEol, diffOptionArgs, eolLabel, expandCaseTemplate, lineNumbersOn, preserveCase, saveTransform } from "../shared/text-core.js";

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
