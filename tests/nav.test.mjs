import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyNav, navVisit, navStep, navFileKey, restoredLine, lineAtOffset, offsetOfLine, closedPush, closedPop, closedSince, CLOSED_MAX } from "../shared/nav-core.js";

const file = (rel) => ({ root: "/repo", on: null, rel });

test("nav: back then forward returns to the same tab", () => {
  let history = emptyNav();
  for (const tab of ["a", "b", "c"]) {
    history = navVisit(history, tab);
  }
  const live = new Set(["a", "b", "c"]);
  const back = navStep(history, -1, live);
  assert.deepEqual(back, { list: ["a", "b", "c"], at: 1 });
  assert.deepEqual(navStep(back, 1, live), history);
  assert.equal(navStep(history, 1, live), null);
});

test("nav: file key matches the preview's key, also on another machine", () => {
  assert.equal(navFileKey(file("src/a.ts")), "|/repo/src/a.ts");
  assert.equal(navFileKey({ root: "/r", rel: "x", on: "box" }), "box|/r/x");
});

test("nav: a line is restored only for the file it was read from", () => {
  const record = { file: navFileKey(file("a.ts")), line: 42 };
  assert.equal(restoredLine(record, navFileKey(file("a.ts"))), 42);
  assert.equal(restoredLine(record, navFileKey(file("b.ts"))), null);
  assert.equal(restoredLine({ file: record.file, line: null }, record.file), null);
  assert.equal(restoredLine(undefined, record.file), null);
});

test("nav: line and offset convert both ways (CRLF, past the end)", () => {
  const text = "one\r\ntwo\nthree";
  assert.equal(lineAtOffset(text, 0), 1);
  assert.equal(lineAtOffset(text, 4), 1);
  assert.equal(lineAtOffset(text, 5), 2);
  assert.equal(lineAtOffset(text, text.length), 3);
  assert.equal(offsetOfLine(text, 1), 0);
  assert.equal(offsetOfLine(text, 2), 5);
  assert.equal(offsetOfLine(text, 3), 9);
  assert.equal(offsetOfLine(text, 99), 9);
  assert.equal(lineAtOffset(text, offsetOfLine(text, 3)), 3);
});

test("closed editors: reopen in reverse close order", () => {
  let stack = [];
  for (const rel of ["a", "b", "c"]) {
    stack = closedPush(stack, { value: file(rel) });
  }
  const order = [];
  for (;;) {
    const popped = closedPop(stack);
    if (!popped.entry) {
      break;
    }
    order.push(popped.entry.value.rel);
    stack = popped.stack;
  }
  assert.deepEqual(order, ["c", "b", "a"]);
  assert.deepEqual(closedPop([]), { entry: null, stack: [] });
});

test("closed editors: the stack keeps the newest CLOSED_MAX", () => {
  let stack = [];
  for (let i = 0; i < CLOSED_MAX + 5; i++) {
    stack = closedPush(stack, { n: i });
  }
  assert.equal(stack.length, CLOSED_MAX);
  assert.equal(stack[0].n, 5);
  assert.equal(stack.at(-1).n, CLOSED_MAX + 4);
});

test("closed editors: only tabs gone from every space count as closed", () => {
  const before = new Map([["t1", { value: file("a") }], ["t2", { value: file("b") }], ["t3", { value: file("c") }]]);
  assert.deepEqual(closedSince(before, new Set(["t2", "t9"])).map((entry) => entry.value.rel), ["a", "c"]);
  assert.deepEqual(closedSince(before, new Set(["t1", "t2", "t3"])), []);
});
