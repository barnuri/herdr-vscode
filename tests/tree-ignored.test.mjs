import { test } from "node:test";
import assert from "node:assert/strict";
import { ignoredPath } from "../shared/tree-core.js";

test("ignoredPath: a nested ignored path does not hide its siblings", () => {
  const ignored = new Set(["x/y/z"]);
  assert.equal(ignoredPath(ignored, "x/y/z"), true);
  assert.equal(ignoredPath(ignored, "x/y/z/deep"), true);
  assert.equal(ignoredPath(ignored, "x/y"), false);
  assert.equal(ignoredPath(ignored, "x/y/other"), false);
  assert.equal(ignoredPath(ignored, "x/y/z2"), false);
  assert.equal(ignoredPath(ignored, "x/yz"), false);
});

test("ignoredPath: sees additions to the ignored set after a first lookup", () => {
  const ignored = new Set(["a"]);
  assert.equal(ignoredPath(ignored, "a/b"), true);
  ignored.add("x/y/z");
  assert.equal(ignoredPath(ignored, "x/y/z/q"), true);
  ignored.add("w/q");
  assert.equal(ignoredPath(ignored, "w/q/r"), true);
  assert.equal(ignoredPath(ignored, "w/other"), false);
});

test("ignoredPath: still hides descendants of every ignored entry", () => {
  const ignored = new Set(["a/b", "c"]);
  assert.equal(ignoredPath(ignored, "a/b/c"), true);
  assert.equal(ignoredPath(ignored, "c/d/e"), true);
  assert.equal(ignoredPath(ignored, "a/x"), false);
  assert.equal(ignoredPath(ignored, "c"), true);
});
