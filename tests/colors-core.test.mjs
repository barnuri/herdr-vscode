import { test } from "node:test";
import assert from "node:assert/strict";
import { PALETTE, colorSlot, hashName } from "../shared/colors-core.js";

test("PALETTE is the ten stable ANSI slots", () => {
  assert.equal(PALETTE.length, 10);
  for (const name of PALETTE) {
    assert.match(name, /^ansi\d+$/);
  }
  assert.equal(new Set(PALETTE).size, PALETTE.length);
});

test("hashName falls back to the FNV offset basis for empty or missing names", () => {
  assert.equal(hashName(""), 2166136261);
  assert.equal(hashName(null), 2166136261);
  assert.equal(hashName(undefined), 2166136261);
});

test("hashName pins known names (FNV-1a, 32-bit unsigned)", () => {
  assert.equal(hashName("a"), 3826002220);
  assert.equal(hashName("abc"), 440920331);
  assert.equal(hashName("hello"), 1335831723);
});

test("hashName always returns a 32-bit unsigned integer", () => {
  for (const name of ["", "a", "herdr-vscode", "🎉x", "x".repeat(200)]) {
    const hash = hashName(name);
    assert.ok(Number.isInteger(hash));
    assert.ok(hash >= 0 && hash <= 0xffffffff, `${name} -> ${hash}`);
  }
});

test("colorSlot is stable per name and always a palette slot", () => {
  assert.equal(colorSlot("a/b"), colorSlot("a/b"));
  assert.equal(colorSlot("a/b"), "ansi1");
  assert.equal(colorSlot("herdr-vscode"), "ansi10");
  for (const name of ["", "a", "abc", "🎉x", "repo-1", "repo-2"]) {
    assert.ok(PALETTE.includes(colorSlot(name)), name);
  }
});

test("distinct names spread across more than one slot", () => {
  const slots = new Set();
  for (let i = 0; i < 50; i++) {
    slots.add(colorSlot(`repo-${i}`));
  }
  assert.ok(slots.size > 1, `all names collapsed to ${[...slots].join(",")}`);
});
