import { test } from "node:test";
import assert from "node:assert/strict";
import { canSplitPanel } from "../shared/panel-core.js";
import { killTarget } from "../mods/herdr-vscode-panel/split-focus-core.js";

test("split capacity rejects replacing the second visible terminal", () => {
  assert.equal(canSplitPanel({ shown: "t1", split: "t2" }), false);
  assert.equal(canSplitPanel({ shown: "t1", split: null }), true);
  assert.equal(canSplitPanel({ shown: "t1", split: "t1" }), true);
});

test("killTarget: with a split, kills the focused terminal of the two shown", () => {
  const state = { shown: "t1", split: "t2" };
  assert.equal(killTarget(state, "t2"), "t2");
  assert.equal(killTarget(state, "t1"), "t1");
});

test("killTarget: a focused terminal that is not shown falls back to the main one", () => {
  assert.equal(killTarget({ shown: "t1", split: "t2" }, "t9"), "t1");
  assert.equal(killTarget({ shown: "t1", split: "t2" }, null), "t1");
});

test("killTarget: without a split, kills the main terminal", () => {
  assert.equal(killTarget({ shown: "t1", split: null }, "t1"), "t1");
  assert.equal(killTarget({ shown: "t1", split: null }, null), "t1");
});

test("killTarget: no shown terminal gives null", () => {
  assert.equal(killTarget({ shown: null, split: null }, null), null);
  assert.equal(killTarget(null, "t1"), null);
});
