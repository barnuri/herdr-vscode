import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { filterProblems, filterSymbols, parseSymbols, problemFileGroups, problemLayout, SYMBOL_GREP } from "../shared/problem-filter-core.js";

const PROBLEMS = [
  { rel: "src/a.ts", message: "Type mismatch", rule: "2322", level: "error" },
  { rel: "src/b.js", message: "Unexpected console", rule: "no-console", level: "warning" },
  { rel: "test/c.js", message: "Missing semicolon", rule: "semi", level: "error" },
];

test("problem filter: text, exclude and severity", () => {
  assert.equal(filterProblems(PROBLEMS, {}).length, 3);
  assert.deepEqual(filterProblems(PROBLEMS, { text: "src" }).map((p) => p.rule), ["2322", "no-console"]);
  assert.deepEqual(filterProblems(PROBLEMS, { text: "!test" }).map((p) => p.rule), ["2322", "no-console"]);
  assert.deepEqual(filterProblems(PROBLEMS, { text: "semi, 2322" }).map((p) => p.rule), ["2322", "semi"]);
  assert.deepEqual(filterProblems(PROBLEMS, { warnings: false }).map((p) => p.level), ["error", "error"]);
  assert.deepEqual(filterProblems(PROBLEMS, { errors: false, text: "console" }).map((p) => p.rule), ["no-console"]);
});

test("workspace symbols from git grep output", () => {
  const output = [
    "src/a.ts:3:export class Store {",
    "src/a.ts:9:export interface Options {",
    "src/a.ts:12:export const makeStore = (options) => new Store(options);",
    "src/a.ts:20:  const local = 1;",
    "app.py:5:def handler(event):",
    "main.go:7:func (s *Server) Start() error {",
    "lib.rs:2:pub fn parse(input: &str) {",
    "src/a.ts:30:// a class comment",
  ].join("\n");
  const symbols = parseSymbols(output);
  assert.deepEqual(symbols.map((s) => [s.name, s.kind, s.line]), [
    ["Store", "class", 3],
    ["Options", "interface", 9],
    ["makeStore", "function", 12],
    ["handler", "function", 5],
    ["Start", "function", 7],
    ["parse", "function", 2],
  ]);
  assert.deepEqual(filterSymbols(symbols, "st").map((s) => s.name), ["Start", "Store", "makeStore"]);
  assert.deepEqual(filterSymbols(symbols, "mks").map((s) => s.name), ["makeStore"]);
});

test("problem file groups and table layout keep stable source keys", () => {
  const rows = PROBLEMS.map((problem, index) => ({ ...problem, index }));
  const groups = problemFileGroups(rows, (problem) => ({ rel: problem.rel, rootPath: "/r", source: "checks", title: "Checks" }));
  assert.equal(groups.size, 3);
  assert.equal([...groups.values()][0].items[0].index, 0);
  assert.equal(problemLayout(rows, "table")[0].compact, true);
  assert.equal(problemLayout(rows, "tree")[0].compact, false);
});

test("symbol grep runs on this repo", () => {
  const output = execFileSync(SYMBOL_GREP[0], [...SYMBOL_GREP.slice(1), "--", "shared/problem-filter-core.js"], { encoding: "utf8" });
  assert.ok(parseSymbols(output).some((s) => s.name === "filterProblems" && s.kind === "function"));
});
