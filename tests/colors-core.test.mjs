import test from "node:test";
import assert from "node:assert/strict";
import { PALETTE, hashName, colorSlot } from "../shared/colors-core.js";

test("hashName is deterministic for same input", () => {
  assert.equal(hashName("foo"), hashName("foo"));
});

test("hashName differs for different inputs", () => {
  assert.notEqual(hashName("foo"), hashName("bar"));
});

test("hashName handles null/undefined as empty string", () => {
  assert.equal(hashName(null), hashName(undefined));
  assert.equal(hashName(null), hashName(""));
});

test("colorSlot returns a palette entry", () => {
  assert.ok(PALETTE.includes(colorSlot("repo-a")));
});

test("colorSlot is deterministic", () => {
  assert.equal(colorSlot("repo-a"), colorSlot("repo-a"));
});

test("PALETTE has 10 slots", () => {
  assert.equal(PALETTE.length, 10);
});
