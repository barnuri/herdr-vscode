import { test } from "node:test";
import assert from "node:assert/strict";
import { createTextHistory, historyKeyAction } from "../shared/text-history-core.js";

/** Type `text` one character at a time after `base`, `step` ms apart. */
function type(history, base, text, step = 10, from = 0) {
  let value = base;
  [...text].forEach((char, index) => {
    value += char;
    history.edit(value, value.length, value.length, from + index * step);
  });
  return value;
}

test("one burst of typing undoes in one step and redoes", () => {
  const history = createTextHistory({ value: "abc\n" });
  const typed = type(history, "abc\n", "ZZQ");
  assert.equal(typed, "abc\nZZQ");
  assert.equal(history.undo()?.value, "abc\n");
  assert.equal(history.undo(), null);
  assert.equal(history.redo()?.value, "abc\nZZQ");
  assert.equal(history.redo(), null);
});

test("undo restores the caret", () => {
  const history = createTextHistory({ value: "ab", start: 1, end: 1 });
  history.edit("aXb", 2, 2, 0);
  assert.deepEqual(history.undo(), { value: "ab", start: 1, end: 1 });
  assert.deepEqual(history.redo(), { value: "aXb", start: 2, end: 2 });
});

test("a pause starts a new undo step", () => {
  const history = createTextHistory({ value: "" }, { groupMs: 500 });
  type(history, "", "ab", 10, 0);
  type(history, "ab", "cd", 10, 5000);
  assert.equal(history.undo()?.value, "ab");
  assert.equal(history.undo()?.value, "");
});

test("switching between typing and deleting starts a new step", () => {
  const history = createTextHistory({ value: "" });
  history.edit("ab", 2, 2, 0);
  history.edit("a", 1, 1, 10);
  history.edit("", 0, 0, 20);
  assert.equal(history.undo()?.value, "ab");
  assert.equal(history.undo()?.value, "");
});

test("a jump of the caret starts a new step", () => {
  const history = createTextHistory({ value: "ab" });
  history.edit("abX", 3, 3, 0);
  history.edit("YabX", 1, 1, 10);
  assert.equal(history.undo()?.value, "abX");
  assert.equal(history.undo()?.value, "ab");
});

test("a new edit after undo clears redo", () => {
  const history = createTextHistory({ value: "a" });
  history.edit("ab", 2, 2, 0);
  history.undo();
  assert.equal(history.canRedo, true);
  history.edit("ac", 2, 2, 10);
  assert.equal(history.canRedo, false);
  assert.equal(history.undo()?.value, "a");
});

test("typing after undo works and undoes alone", () => {
  const history = createTextHistory({ value: "a\n" });
  type(history, "a\n", "ZZQ", 10, 0);
  assert.equal(history.undo()?.value, "a\n");
  type(history, "a\n", "NEW", 10, 100);
  assert.equal(history.undo()?.value, "a\n");
});

test("reset forgets the history", () => {
  const history = createTextHistory({ value: "a" });
  history.edit("ab", 2, 2, 0);
  history.reset("loaded");
  assert.equal(history.canUndo, false);
  assert.equal(history.canRedo, false);
  assert.equal(history.current.value, "loaded");
});

test("the undo stack is capped", () => {
  const history = createTextHistory({ value: "" }, { limit: 3 });
  for (let index = 1; index <= 6; index += 1) {
    history.edit("x".repeat(index), index, index, index * 10_000);
  }
  let steps = 0;
  while (history.undo()) {
    steps += 1;
  }
  assert.equal(steps, 3);
});

test("a selection replaced by text is its own step", () => {
  const history = createTextHistory({ value: "abc", start: 0, end: 3 });
  history.edit("x", 1, 1, 0);
  assert.equal(history.undo()?.value, "abc");
});

test("historyKeyAction maps the editor keys", () => {
  assert.equal(historyKeyAction({ key: "z", metaKey: true }), "undo");
  assert.equal(historyKeyAction({ key: "z", ctrlKey: true }), "undo");
  assert.equal(historyKeyAction({ key: "Z", metaKey: true, shiftKey: true }), "redo");
  assert.equal(historyKeyAction({ key: "y", ctrlKey: true }), "redo");
  assert.equal(historyKeyAction({ key: "y", metaKey: true }), null);
  assert.equal(historyKeyAction({ key: "z" }), null);
  assert.equal(historyKeyAction({ key: "z", metaKey: true, altKey: true }), null);
});
