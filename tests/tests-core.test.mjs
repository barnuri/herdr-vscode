import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  continuousChanges,
  detectRunners,
  failedTests,
  filterTests,
  mergeResults,
  parseJestJson,
  parseJunit,
  parseTestOutput,
  summarize,
  testCommand,
  testTree,
} from "../shared/tests-core.js";

const fixture = (name) => readFileSync(new URL(`./fixtures/test-output/${name}`, import.meta.url), "utf8");

test("detect runners from package.json and python files", () => {
  assert.deepEqual(detectRunners({ pkg: { scripts: { test: "node --test tests/*.mjs" } } }), ["node"]);
  assert.deepEqual(detectRunners({ pkg: { devDependencies: { vitest: "3" } } }), ["vitest"]);
  assert.deepEqual(detectRunners({ pkg: { scripts: { test: "jest --ci" } } }), ["jest"]);
  assert.deepEqual(detectRunners({ files: ["conftest.py"] }), ["pytest"]);
  assert.deepEqual(detectRunners({ pyproject: "[tool.pytest.ini_options]\n" }), ["pytest"]);
  assert.deepEqual(detectRunners({}), []);
});

test("node --test junit output (recorded)", () => {
  const results = parseJunit(fixture("node-junit.xml"), { root: "/repo" });
  assert.deepEqual(
    results.map((item) => [item.suite.join("/"), item.name, item.status, item.file]),
    [
      ["math", "adds", "passed", "math.test.mjs"],
      ["math", "fails", "failed", "math.test.mjs"],
      ["math", "skipped", "skipped", "math.test.mjs"],
      ["", "top level", "passed", "math.test.mjs"],
    ],
  );
  assert.match(results[1].message, /2 !== 3/);
  assert.equal(results[1].line, 5);
  assert.deepEqual(summarize(results), { total: 4, passed: 2, failed: 1, skipped: 1, duration: 1 });
});

test("pytest junit output", () => {
  const results = parseTestOutput("pytest", fixture("pytest-junit.xml"));
  assert.deepEqual(
    results.map((item) => [item.id, item.status, item.line]),
    [
      ["tests/test_math.py::TestMath::test_add", "passed", 0],
      ["tests/test_math.py::test_fail", "failed", 9],
      ["tests/test_math.py::test_skip", "skipped", 0],
    ],
  );
  assert.match(results[1].message, /assert 2 == 3/);
});

test("jest and vitest json output", () => {
  const jest = parseJestJson(fixture("jest.json"), { root: "/repo" });
  assert.deepEqual(
    jest.map((item) => [item.file, item.name, item.status, item.line]),
    [
      ["src/sum.test.js", "adds", "passed", 3],
      ["src/sum.test.js", "fails", "failed", 6],
      ["src/sum.test.js", "todo", "skipped", 0],
    ],
  );
  const vitest = parseTestOutput("vitest", fixture("vitest.json"), { root: "/repo" });
  assert.deepEqual(vitest.map((item) => item.suite), [["util"], ["util", "nested"]]);
  assert.equal(failedTests(vitest).length, 1);
  assert.deepEqual(parseJestJson("not json"), []);
});

test("commands with reporters and run-failed filters", () => {
  assert.deepEqual(testCommand("node"), ["node", "--test", "--test-reporter=junit"]);
  const failed = failedTests(parseJunit(fixture("node-junit.xml"), { root: "/repo" }));
  assert.deepEqual(testCommand("node", { only: failed }), ["node", "--test", "--test-reporter=junit", "--test-name-pattern", "^(fails)$", "math.test.mjs"]);
  const vitest = failedTests(parseJestJson(fixture("vitest.json"), { root: "/repo" }));
  assert.deepEqual(testCommand("vitest", { only: vitest }), ["npx", "vitest", "run", "--reporter=json", "-t", "^(util nested breaks)$", "src/util.test.ts"]);
  assert.deepEqual(testCommand("jest", { pm: "pnpm" }), ["pnpm", "jest", "--json"]);
  const pytest = failedTests(parseJunit(fixture("pytest-junit.xml"), { runner: "pytest" }));
  assert.deepEqual(testCommand("pytest", { only: pytest, report: "/tmp/r.xml" }), ["python3", "-m", "pytest", "-q", "--junitxml=/tmp/r.xml", "tests/test_math.py::test_fail"]);
});

test("merge a partial run and build the tree", () => {
  const all = parseJunit(fixture("node-junit.xml"), { root: "/repo" });
  const fixed = [{ ...all[1], status: "passed", message: "" }];
  const merged = mergeResults(all, fixed);
  assert.equal(summarize(merged).failed, 0);
  const tree = testTree(all);
  assert.equal(tree.length, 1);
  assert.equal(tree[0].label, "math.test.mjs");
  assert.equal(tree[0].status, "failed");
  assert.deepEqual(tree[0].children.map((node) => [node.label, node.status]), [["math", "failed"], ["top level", "passed"]]);
  assert.equal(testTree(merged)[0].status, "passed");
});

test("filter tests by text and status and report continuous-run transitions", () => {
  const all = parseJunit(fixture("node-junit.xml"), { root: "/repo" });
  assert.deepEqual(filterTests(all, { text: "math fails", status: "failed" }).map((item) => item.name), ["fails"]);
  assert.equal(filterTests(all, { status: "skipped" }).length, 1);
  const next = all.map((item) => item.name === "fails" ? { ...item, status: "passed" } : item);
  assert.deepEqual(continuousChanges(all, next).map((item) => [item.name, item.status]), [["fails", "passed"]]);
});
