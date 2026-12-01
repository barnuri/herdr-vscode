import { test } from "node:test";
import assert from "node:assert/strict";
import { prunedMap, pruneByAddress, pruneExpired } from "../shared/prune-core.js";

test("pruneByAddress keeps only open terminals (W-F4: a reused address gets no old name)", () => {
  assert.deepEqual(pruneByAddress({ "w1-1": "build", "w1-2": "dev" }, ["w1-2", "w1-3"]), { "w1-2": "dev" });
  assert.deepEqual(pruneByAddress({ "w1-1": "build", "w1-2": undefined }, ["w1-1", "w1-2"]), { "w1-1": "build" });
});

test("pruneByAddress: nothing to drop, or no terminals reported yet, writes nothing", () => {
  assert.equal(pruneByAddress({ "w1-1": "build" }, ["w1-1"]), null);
  assert.equal(pruneByAddress({ "w1-1": "build" }, []), null);
  assert.equal(pruneByAddress(undefined, ["w1-1"]), null);
});

test("pruneExpired drops time stamps ttl ms or older (C-F13)", () => {
  assert.deepEqual(pruneExpired({ a: 1000, b: 9000, c: "x" }, 10000, 5000), { b: 9000 });
  assert.equal(pruneExpired({ b: 9000 }, 10000, 5000), null);
  assert.equal(pruneExpired(null, 10000, 5000), null);
});

test("prunedMap returns null when every key stays", () => {
  assert.equal(prunedMap({ a: 1 }, () => true), null);
  assert.deepEqual(prunedMap({ a: 1, b: 2 }, (key) => key === "b"), { b: 2 });
});
