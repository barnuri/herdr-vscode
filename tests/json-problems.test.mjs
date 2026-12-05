import { test } from "node:test";
import assert from "node:assert/strict";
import { jsonProblems, jsonDiagnostics, jsonSyntaxError, lineColumn, mergeDiagnostics, allowsJsonc } from "../shared/json-problems-core.js";

test("broken JSON gives one error with its line and column", () => {
  const items = jsonProblems('{ "a": ,\n', "one/bad.json");
  assert.equal(items.length, 1);
  assert.deepEqual(
    { rel: items[0].rel, line: items[0].line, col: items[0].col, level: items[0].level, message: items[0].message },
    { rel: "one/bad.json", line: 1, col: 8, level: "error", message: "Value expected" },
  );
});

test("valid JSON and an empty file give no problem", () => {
  assert.deepEqual(jsonProblems('{ "a": 1 }\n', "bad.json"), []);
  assert.deepEqual(jsonProblems("", "bad.json"), []);
  assert.deepEqual(jsonProblems("  \n", "bad.json"), []);
});

test("a missing comma reports the line of the token that breaks the grammar", () => {
  const items = jsonProblems('{\n  "a": 1\n  "b": 2\n}\n', "x.json");
  assert.deepEqual([items[0].line, items[0].col, items[0].message], [3, 3, "',' or '}' expected"]);
});

test("a trailing comma and comments are errors in .json, allowed in .jsonc and .vscode files", () => {
  const text = '{ // note\n  "a": 1,\n}\n';
  assert.equal(jsonSyntaxError(text, { jsonc: false }).message, "Comments are not allowed in JSON");
  assert.equal(jsonProblems('{ "a": 1, }', "x.json")[0].message, "Property name expected");
  assert.deepEqual(jsonProblems(text, "x.jsonc"), []);
  assert.deepEqual(jsonProblems(text, "app/.vscode/settings.json"), []);
  assert.deepEqual(jsonProblems('[1, 2,]', "x.code-workspace"), []);
  assert.equal(allowsJsonc("x.json"), false);
});

test("unterminated strings and unknown characters report their position", () => {
  const newline = jsonProblems('{"a": "x\n}', "x.json")[0];
  assert.deepEqual([newline.line, newline.col, newline.message], [1, 9, "Invalid character in string"]);
  assert.equal(jsonProblems('{"a": "x', "x.json")[0].message, "Unterminated string");
  assert.equal(jsonProblems('{"a": @}', "x.json")[0].message, "Value expected");
  assert.equal(jsonProblems('{"a": 1} 2', "x.json")[0].message, "Unexpected content after the JSON value");
});

test("lineColumn counts lines from 1 and handles CRLF", () => {
  assert.deepEqual(lineColumn("ab\r\ncd", 4), { line: 2, col: 1 });
  assert.deepEqual(lineColumn("ab\r\ncd", 0), { line: 1, col: 1 });
});

test("jsonDiagnostics keeps only the files that do not parse, keyed by root and file", () => {
  const diagnostics = jsonDiagnostics([
    { root: "/r", rel: "bad.json", text: '{ "a": ,\n' },
    { root: "/r", rel: "good.json", text: "{}" },
    { root: "/r", rel: "notes.md", text: "{" },
  ]);
  assert.deepEqual(Object.keys(diagnostics), ["/r"]);
  assert.deepEqual(Object.keys(diagnostics["/r"]), ["bad.json"]);
  assert.equal(diagnostics["/r"]["bad.json"][0].rule, "json");
});

test("mergeDiagnostics joins sources per root and file", () => {
  const merged = mergeDiagnostics({ "/r": { "a.ts": [{ line: 1 }] } }, { "/r": { "b.json": [{ line: 2 }] }, "/s": {} });
  assert.deepEqual(merged, { "/r": { "a.ts": [{ line: 1 }], "b.json": [{ line: 2 }] }, "/s": {} });
});
