import { test } from "node:test";
import assert from "node:assert/strict";
import { problemOpenValue, problemTargets, stepProblem } from "../mods/herdr-vscode-panel/problem-nav-core.js";

const problems = [
  { id: "a-conflict", root: { path: "/a", name: "a" }, level: "error", text: "conflict", view: "scm" },
  { id: "b-ci", root: { path: "/b", name: "b" }, level: "error", text: "ci", view: "ci" },
  { id: "a-behind", root: { path: "/a", name: "a" }, level: "warning", text: "behind", view: "scm" },
];
const checks = {
  "/a": { items: [{ rel: "x.ts", line: 3, col: 1 }, { rel: "y.ts", line: 9, col: 2 }, { rel: "x.ts", line: 7, col: 4 }] },
  "/b": { items: [], note: "No typecheck or lint script in package.json." },
};

test("problemTargets follows the panel's row order and row keys", () => {
  const targets = problemTargets(problems, checks);
  assert.deepEqual(targets.map((target) => target.key), ["pr-a-conflict", "pr-a-behind", "pr-b-ci", "ck-/a-x.ts-0", "ck-/a-x.ts-1", "ck-/a-y.ts-0"]);
  const check = /** @type {any} */ (targets[4]);
  assert.deepEqual([check.kind, check.root, check.rel, check.line, check.col], ["check", "/a", "x.ts", 7, 4]);
  assert.deepEqual(problemTargets([], {}), []);
});

test("stepProblem starts at the first (F8) or last (Shift+F8) row and wraps", () => {
  const targets = problemTargets(problems, checks);
  assert.equal(stepProblem(targets, null, 1)?.key, "pr-a-conflict");
  assert.equal(stepProblem(targets, "gone", -1)?.key, "ck-/a-y.ts-0");
  assert.equal(stepProblem(targets, "pr-a-behind", 1)?.key, "pr-b-ci");
  assert.equal(stepProblem(targets, "ck-/a-y.ts-0", 1)?.key, "pr-a-conflict");
  assert.equal(stepProblem(targets, "pr-a-conflict", -1)?.key, "ck-/a-y.ts-0");
  assert.equal(stepProblem([], null, 1), null);
});

test("a problem row opens its file at the error line and column (BUG-004)", () => {
  assert.deepEqual(problemOpenValue("/a", "bad.json", { line: 1, col: 8 }), { root: "/a", on: null, rel: "bad.json", line: 1, col: 8 });
  const check = /** @type {any} */ (problemTargets([], checks).find((target) => target.key === "ck-/a-x.ts-1"));
  assert.deepEqual(problemOpenValue(check.root, check.rel, check), { root: "/a", on: null, rel: "x.ts", line: 7, col: 4 });
});
