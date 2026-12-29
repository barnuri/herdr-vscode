import { test } from "node:test";
import assert from "node:assert/strict";
import { hashName, colorSlot, PALETTE } from "../shared/colors-core.js";

test("hashName: FNV-1a basis for empty and missing names", () => {
  // The offset basis itself, so a name is never confused with "no name".
  assert.equal(hashName(""), 2166136261);
  assert.equal(hashName(undefined), 2166136261);
  assert.equal(hashName(null), 2166136261);
});

test("hashName: stable 32-bit value for a known name", () => {
  assert.equal(hashName("herdr"), 125755518);
  assert.equal(hashName("herdr"), hashName("herdr"), "same name hashes the same every call");
  assert.notEqual(hashName("herdr"), hashName("herdr2"));
});

test("hashName: always an unsigned 32-bit integer", () => {
  for (const name of ["", "a", "herdr", "repo-a", "a-very-long-repository-name-with-dashes", "日本語"]) {
    const hash = hashName(name);
    assert.ok(Number.isInteger(hash) && hash >= 0 && hash <= 0xffffffff, `${name} -> ${hash}`);
  }
});

test("colorSlot: same name maps to the same palette slot, always a real palette entry", () => {
  for (const name of ["herdr", "repo-a", "repo-b", "", "x", "some repo name"]) {
    assert.ok(PALETTE.includes(colorSlot(name)), `${name} -> ${colorSlot(name)} not in PALETTE`);
    assert.equal(colorSlot(name), colorSlot(name), "same name, same slot");
  }
  // Different names are allowed to collide, but these known ones do not.
  assert.equal(new Set(["herdr", "repo-a", "repo-b"].map(colorSlot)).size, 3);
});

test("colorSlot: pinned values so a palette reorder cannot silently repaint every repo", () => {
  assert.equal(colorSlot("herdr"), "ansi13");
  assert.equal(colorSlot("repo-a"), "ansi10");
  assert.equal(colorSlot("repo-b"), "ansi12");
});
